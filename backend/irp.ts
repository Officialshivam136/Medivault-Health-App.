import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { transact } from "./billing.js";
import { render, type Snapshot } from "./gst.js";
const irnFormat = z
  .string()
  .regex(/^[a-f0-9]{64}$/i)
  .toLowerCase();
const locality = z
  .object({
    city: z
      .string()
      .trim()
      .min(3)
      .max(50)
      .regex(/^[ -~]+$/),
    pin: z.string().regex(/^[1-9][0-9]{5}$/),
  })
  .strict();
export const irpInput = z
  .object({ seller: locality, buyer: locality })
  .strict();
export const irpLookup = z.object({ irn: irnFormat.optional() }).strict();
const jwt = z
  .string()
  .max(48000)
  .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
const response = z.object({
  Success: z.literal("Y"),
  Irn: irnFormat,
  AckNo: z
    .union([z.string().regex(/^\d+$/), z.number().int().safe().positive()])
    .transform(String),
  AckDt: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
  Status: z.enum(["ACT", "CNL"]),
  SignedQRCode: jwt.max(2000),
  SignedInvoice: jwt,
});
type Payload = ReturnType<typeof invoicePayload>;
type Mode = "mock" | "sandbox" | "production";
type Registration = {
  mode: Mode;
  status: string;
  payload: Payload;
  irn: string | null;
  error: string | null;
};
const date = (s: string) => s.split("-").reverse().join("/");
const rupees = (n: number) => n / 100;
function invoicePayload(s: Snapshot, input: z.infer<typeof irpInput>) {
  const party = (p: Snapshot["recipient"], loc: z.infer<typeof locality>) => {
    const cut =
      p.address.length <= 100
        ? p.address.length
        : p.address.lastIndexOf(" ", 100);
    const first = p.address.slice(0, cut > 0 ? cut : 100);
    const second = p.address.slice(first.length).trim();
    if (first.length < 3 || second.length > 100)
      throw new ConflictException(
        "IRP street address must fit two 100-character fields.",
      );
    return {
      Gstin: p.gstin,
      LglNm: p.name,
      Addr1: first,
      ...(second && { Addr2: second }),
      Loc: loc.city,
      Pin: Number(loc.pin),
      Stcd: p.gstin.slice(0, 2),
    };
  };
  const a = s.amounts;
  if (s.supplier.sac.length !== 6)
    throw new ConflictException(
      "A six-digit service classification is required for IRP submission.",
    );
  const taxes = {
    IgstAmt: rupees(a.igst),
    CgstAmt: rupees(a.cgst),
    SgstAmt: rupees(a.local),
  };
  return {
    Version: "1.1",
    TranDtls: { TaxSch: "GST", SupTyp: "B2B", RegRev: "N", IgstOnIntra: "N" },
    DocDtls: {
      Typ: s.original ? "CRN" : "INV",
      No: s.number,
      Dt: date(s.issued_on),
    },
    SellerDtls: party(s.supplier, input.seller),
    BuyerDtls: {
      ...party(s.recipient, input.buyer),
      Pos: s.recipient.gstin.slice(0, 2),
    },
    ItemList: [
      {
        SlNo: "1",
        PrdDesc: s.description,
        IsServc: "Y",
        HsnCd: s.supplier.sac,
        Qty: 1,
        Unit: "OTH",
        UnitPrice: rupees(a.taxable),
        TotAmt: rupees(a.taxable),
        AssAmt: rupees(a.taxable),
        GstRt: s.supplier.rate_bps / 100,
        ...taxes,
        TotItemVal: rupees(a.gross),
      },
    ],
    ValDtls: {
      AssVal: rupees(a.taxable),
      CgstVal: taxes.CgstAmt,
      SgstVal: taxes.SgstAmt,
      IgstVal: taxes.IgstAmt,
      TotInvVal: rupees(a.gross),
    },
    ...(s.original
      ? {
          RefDtls: {
            PrecDocDtls: [
              { InvNo: s.original.number, InvDt: date(s.original.date) },
            ],
          },
        }
      : {}),
  };
}
function settings() {
  const mode = process.env.IRP_MODE as Mode;
  if (mode === "mock" && process.env.NODE_ENV !== "production") return { mode };
  const token = process.env.IRP_CLEARTAX_TOKEN?.trim(),
    key = process.env.IRP_SIGNING_PUBLIC_KEY?.replace(/\\n/g, "\n");
  if (
    !["sandbox", "production"].includes(mode) ||
    !token ||
    (mode === "production" && !key)
  )
    throw new ServiceUnavailableException(
      "Configure the IRP environment, credentials and production signing public key.",
    );
  return { mode, token, key };
}
let keys: ReturnType<typeof createMockKeys> | undefined;
function createMockKeys() {
  return generateKeyPairSync("rsa", { modulusLength: 2048 });
}
function mockSign(value: unknown) {
  keys ??= createMockKeys();
  const encoded = [
    { alg: "RS256" },
    { data: JSON.stringify(value), iss: "MEDIVAULT-TEST" },
  ]
    .map((v) => Buffer.from(JSON.stringify(v)).toString("base64url"))
    .join(".");
  return (
    encoded +
    "." +
    sign("RSA-SHA256", Buffer.from(encoded), keys.privateKey).toString(
      "base64url",
    )
  );
}
function mockResult(p: Payload) {
  const id = createHash("sha256")
    .update("medivault-test/" + JSON.stringify(p.DocDtls) + p.SellerDtls.Gstin)
    .digest("hex");
  return {
    Success: "Y",
    Status: "ACT",
    Irn: id,
    AckNo: "100000000000001",
    AckDt: "2026-01-01 00:00:00",
    SignedInvoice: mockSign({ ...p, Irn: id }),
    SignedQRCode: mockSign({
      SellerGstin: p.SellerDtls.Gstin,
      BuyerGstin: p.BuyerDtls.Gstin,
      DocNo: p.DocDtls.No,
      DocTyp: p.DocDtls.Typ,
      DocDt: p.DocDtls.Dt,
      TotInvVal: p.ValDtls.TotInvVal,
      Irn: id,
    }),
  };
}
function decoded(
  token: string,
  key?: string | ReturnType<typeof createMockKeys>["publicKey"],
) {
  const [h, p, s] = token.split(".");
  if (
    JSON.parse(Buffer.from(h, "base64url").toString()).alg !== "RS256" ||
    (key &&
      !verify(
        "RSA-SHA256",
        Buffer.from(h + "." + p),
        key,
        Buffer.from(s, "base64url"),
      ))
  )
    throw Error("Invalid signature");
  const { data } = JSON.parse(Buffer.from(p, "base64url").toString());
  return typeof data === "string" ? JSON.parse(data) : data;
}
async function request(
  cfg: ReturnType<typeof settings>,
  p: Payload,
  lookup?: string,
) {
  if (cfg.mode === "mock") {
    const actual = mockResult(p);
    return !lookup || actual.Irn === lookup
      ? actual
      : { Success: "N", ErrorDetails: [{ error_code: "2148" }] };
  }
  const host =
    cfg.mode === "sandbox"
      ? "https://api-sandbox.clear.in"
      : "https://api.clear.in";
  const res = await fetch(
    host + "/einv/v1/govt/api/Invoice/" + (lookup ? "irn/" + lookup : ""),
    {
      method: lookup ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        "x-cleartax-auth-token": cfg.token!,
        "x-cleartax-product": "EInvoice",
        gstin: p.SellerDtls.Gstin,
      },
      body: lookup ? undefined : JSON.stringify(p),
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    },
  );
  if (res.status >= 500) throw Error("IRP unavailable");
  return res.json() as Promise<unknown>;
}
export async function registerIrp(
  db: Pool,
  clinic: string,
  id: string,
  admin: string,
  addresses?: z.infer<typeof irpInput>,
  lookup?: string,
  retry = false,
) {
  const cfg = settings();
  const reserved = await transact(db, clinic, async (c) => {
    const {
      rows: [d],
    } = await c.query(
      "select snapshot,invoice_id,refund_id from gst_documents where clinic_id=$1 and id=$2",
      [clinic, id],
    );
    if (!d) throw new NotFoundException("GST document unavailable");
    const snapshot = d.snapshot as Snapshot;
    const {
      rows: [old],
    } = await c.query<Registration>(
      "select mode,status,payload,irn,error from gst_irp_registrations where document_id=$1",
      [id],
    );
    if (old && old.mode !== cfg.mode)
      throw new ConflictException(
        "This document is tied to another IRP environment.",
      );
    if (old && old.status === "Cancelled")
      return { done: old.status, irn: old.irn };
    if (old && old.status === "Registered" && addresses)
      return { done: old.status, irn: old.irn };
    if (retry && old?.status !== "Unconfirmed")
      throw new ConflictException("No unconfirmed submission to retry.");
    if (!old && !addresses)
      throw new ConflictException(
        "Submit the document before reconciling its IRN.",
      );
    if (!retry && !addresses && !lookup && !old?.irn)
      throw new ConflictException(
        "Enter the IRN from the IRP portal to reconcile.",
      );
    let payload = old?.payload;
    if (addresses && (!old || old.status === "Rejected")) {
      if (
        d.refund_id &&
        !(
          await c.query(
            "select 1 from gst_documents orig join gst_irp_registrations r on r.document_id=orig.id where orig.invoice_id=$1 and orig.refund_id is null and r.status='Registered' and r.mode=$2",
            [d.invoice_id, cfg.mode],
          )
        ).rowCount
      )
        throw new ConflictException(
          "Register the original invoice with this IRP environment before submitting its credit note.",
        );
      payload = invoicePayload(snapshot, addresses);
      await c.query(
        "insert into gst_irp_registrations(document_id,mode,status,payload,submitted_by) values($1,$2,'Unconfirmed',$3,$4) on conflict(document_id) do update set status='Unconfirmed',payload=excluded.payload,submitted_by=excluded.submitted_by,error=null,updated_at=now()",
        [id, cfg.mode, payload, admin],
      );
    }
    return {
      snapshot,
      payload: payload!,
      refresh:
        addresses || retry ? undefined : (lookup ?? old?.irn ?? undefined),
    };
  });
  if ("done" in reserved) return { status: reserved.done, irn: reserved.irn };
  return transact(db, clinic, async (c) => {
    const {
      rows: [current],
    } = await c.query<Registration>(
      "select mode,status,payload,irn,error from gst_irp_registrations where document_id=$1",
      [id],
    );
    if (
      current.status === "Cancelled" ||
      (current.status === "Registered" && !reserved.refresh)
    )
      return { status: current.status, irn: current.irn };
    const p = current.payload;
    const updateError = async (status: string, error: string) => {
      const effective = current.status === "Registered" ? "Registered" : status;
      await c.query(
        "update gst_irp_registrations set status=$2,error=$3,updated_at=now() where document_id=$1",
        [id, effective, error],
      );
      return { status: effective, error };
    };
    try {
      const raw = await request(cfg, p, reserved.refresh),
        parsed = response.safeParse(raw);
      if (!parsed.success) {
        const rejected = z
          .object({
            Success: z.literal("N"),
            ErrorDetails: z
              .array(
                z.object({ error_code: z.union([z.string(), z.number()]) }),
              )
              .max(20),
          })
          .safeParse(raw);
        if (!rejected.success) throw Error("Unrecognized response");
        const codes = rejected.data.ErrorDetails.map((e) =>
          String(e.error_code)
            .replace(/[^a-zA-Z0-9_-]/g, "")
            .slice(0, 30),
        ).filter(Boolean);
        return updateError(
          reserved.refresh || codes.includes("2150")
            ? "Unconfirmed"
            : "Rejected",
          "IRP response: " +
            (codes.join(", ") || "rejected") +
            ". Check the provider portal.",
        );
      }
      const result = parsed.data;
      const key = cfg.mode === "mock" ? keys?.publicKey : cfg.key;
      const inv = decoded(result.SignedInvoice, key),
        qr = decoded(result.SignedQRCode, key);
      if (
        (reserved.refresh && result.Irn !== reserved.refresh) ||
        (current.irn && result.Irn !== current.irn) ||
        inv.Irn !== result.Irn ||
        qr.Irn !== result.Irn ||
        inv.DocDtls.No !== p.DocDtls.No ||
        inv.DocDtls.Typ !== p.DocDtls.Typ ||
        inv.DocDtls.Dt !== p.DocDtls.Dt ||
        inv.SellerDtls.Gstin !== p.SellerDtls.Gstin ||
        inv.BuyerDtls.Gstin !== p.BuyerDtls.Gstin ||
        Number(inv.ValDtls.TotInvVal) !== p.ValDtls.TotInvVal ||
        qr.DocNo !== p.DocDtls.No ||
        qr.DocTyp !== p.DocDtls.Typ ||
        ![p.DocDtls.Dt, reserved.snapshot.issued_on].includes(qr.DocDt) ||
        qr.SellerGstin !== p.SellerDtls.Gstin ||
        qr.BuyerGstin !== p.BuyerDtls.Gstin ||
        Number(qr.TotInvVal) !== p.ValDtls.TotInvVal
      )
        throw Error("Document mismatch");
      const status = result.Status === "CNL" ? "Cancelled" : "Registered";
      const pdf =
        status === "Registered"
          ? Buffer.from(
              await render(reserved.snapshot, {
                irn: result.Irn,
                ackNo: result.AckNo,
                ackDate: result.AckDt,
                signedQr: result.SignedQRCode,
                mode: cfg.mode,
              }),
            )
          : null;
      await c.query(
        "update gst_irp_registrations set status=$2,irn=$3,ack_no=$4,ack_date=$5,signed_invoice=$6,signed_qr=$7,registered_pdf=coalesce(registered_pdf,$8),error=null,updated_at=now() where document_id=$1",
        [
          id,
          status,
          result.Irn,
          result.AckNo,
          result.AckDt,
          result.SignedInvoice,
          result.SignedQRCode,
          pdf,
        ],
      );
      return { status, irn: result.Irn };
    } catch {
      return updateError(
        "Unconfirmed",
        "IRP response could not be confirmed. Reconcile using the portal IRN, or retry the same document.",
      );
    }
  });
}

import QRCode from "qrcode";
import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Pool, PoolClient } from "pg";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { z } from "zod";
import { authorized, transact } from "./billing.js";
const ascii = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[ -~]+$/);
const gstin = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^(0[1-9]|[1-3][0-9]|97|99)[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/);
export const gstProfile = z
  .object({ name: ascii(120), gstin, address: ascii(240), state: ascii(60) })
  .strict();
const supplierProfile = gstProfile
  .extend({
    sac: z.string().regex(/^\d{4}(\d{2})?$/),
    rate_bps: z.number().int().min(1).max(4000),
    local_tax: z.enum(["SGST", "UTGST"]),
    reverse_charge: z.literal(false),
  })
  .strict();
type Party = z.infer<typeof gstProfile>;
type Amounts = {
  gross: number;
  taxable: number;
  cgst: number;
  local: number;
  igst: number;
};
export type Snapshot = {
  number: string;
  issued_on: string;
  supplier: z.infer<typeof supplierProfile>;
  recipient: Party;
  amounts: Amounts;
  description: string;
  period: string;
  original?: { number: string; date: string };
  payment: string | null;
};
type Actor = { id: string; role: string };
const money = (n: number) => (n / 100).toFixed(2);
function supplier() {
  try {
    return supplierProfile.parse(
      JSON.parse(process.env.GST_SUPPLIER_PROFILE || ""),
    );
  } catch {
    throw new ServiceUnavailableException(
      "Configure the GST supplier profile before issuing documents.",
    );
  }
}
function allocate(gross: number, source: Amounts): Amounts {
  const ratio = (v: number) =>
    Number(
      (BigInt(gross) * BigInt(v) * 2n + BigInt(source.gross)) /
        (2n * BigInt(source.gross)),
    );
  const cgst = ratio(source.cgst),
    local = ratio(source.local),
    igst = ratio(source.igst);
  return { gross, cgst, local, igst, taxable: gross - cgst - local - igst };
}
function split(gross: number, rate: number, intra: boolean): Amounts {
  const taxable = Math.round((gross * 10000) / (10000 + rate)),
    tax = gross - taxable;
  const cgst = intra ? Math.floor(tax / 2) : 0,
    local = intra ? tax - cgst : 0,
    igst = intra ? 0 : tax;
  return { gross, taxable, cgst, local, igst };
}
export async function gstList(db: Pool, clinic: string, actor: Actor) {
  await authorized(db, clinic, actor);
  const profiles = await db.query(
    "select details from clinic_gst_profiles where clinic_id=$1",
    [clinic],
  );
  const documents = await db.query(
    "select d.id,d.invoice_id,d.refund_id,d.number,d.issued_on::text,coalesce(r.status,'Not submitted') as irp_status,r.mode as irp_mode,r.irn,r.ack_no,r.ack_date,r.error as irp_error from gst_documents d left join gst_irp_registrations r on r.document_id=d.id where d.clinic_id=$1 order by d.issued_on desc,d.number desc",
    [clinic],
  );
  return {
    profile: profiles.rows[0]?.details ?? null,
    documents: documents.rows,
  };
}
export async function saveGstProfile(
  db: Pool,
  clinic: string,
  actor: string,
  details: Party,
) {
  return transact(db, clinic, async (c) => {
    await c.query(
      "insert into clinic_gst_profiles(clinic_id,details,updated_by) values($1,$2,$3) on conflict(clinic_id) do update set details=excluded.details,updated_by=excluded.updated_by,updated_at=now()",
      [clinic, details, actor],
    );
    return details;
  });
}
const documentCols = "id,invoice_id,refund_id,number,issued_on::text";
export async function issueGst(
  db: Pool,
  clinic: string,
  invoice: string,
  actor: string,
  refund?: string,
) {
  return transact(db, clinic, async (c) => {
    const {
      rows: [invoiceRow],
    } = await c.query(
      "select i.id,i.amount_minor,i.period_start::text,i.period_end::text,i.payment_id,p.name from subscription_invoices i join clinic_subscriptions s on s.id=i.subscription_id join subscription_plans p on p.id=s.plan_id where i.id=$1 and s.organization_id=$2 and i.status in ('Open','Paid')",
      [invoice, clinic],
    );
    if (!invoiceRow)
      throw new NotFoundException("Subscription invoice is unavailable.");
    const {
      rows: [found],
    } = await c.query(
      "select " +
        documentCols +
        " from gst_documents where invoice_id=$1 and refund_id is not distinct from $2::uuid",
      [invoice, refund ?? null],
    );
    if (found) return found;
    const issued_on = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const [year, month] = issued_on.split("-").map(Number),
      fy = month >= 4 ? year : year - 1;
    const series = refund ? "CN" : "INV";
    const details = refund
      ? await credit(c, invoice, refund)
      : await original(c, clinic, invoiceRow.amount_minor, invoiceRow.name);
    const {
      rows: [seq],
    } = await c.query(
      "insert into gst_sequences(supplier_gstin,fiscal_year,series,serial) values($1,$2,$3,1) on conflict(supplier_gstin,fiscal_year,series) do update set serial=gst_sequences.serial+1 returning serial",
      [details.supplier.gstin, fy, series],
    );
    const number =
      series +
      "-" +
      String(fy).slice(-2) +
      String(fy + 1).slice(-2) +
      "-" +
      String(seq.serial).padStart(7, "0");
    const snapshot: Snapshot = {
      ...details,
      number,
      issued_on,
      period: invoiceRow.period_start + " to " + invoiceRow.period_end,
      payment: invoiceRow.payment_id,
    };
    const pdf = Buffer.from(await render(snapshot));
    return (
      await c.query(
        "insert into gst_documents(clinic_id,invoice_id,refund_id,number,issued_on,supplier_gstin,fiscal_year,snapshot,pdf,issued_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning " +
          documentCols,
        [
          clinic,
          invoice,
          refund ?? null,
          number,
          issued_on,
          details.supplier.gstin,
          fy,
          snapshot,
          pdf,
          actor,
        ],
      )
    ).rows[0];
  });
}
async function original(
  c: PoolClient,
  clinic: string,
  gross: number,
  plan: string,
) {
  const {
    rows: [profile],
  } = await c.query(
    "select details from clinic_gst_profiles where clinic_id=$1",
    [clinic],
  );
  if (!profile)
    throw new ConflictException("Save the clinic's GST billing details first.");
  const seller = supplier(),
    recipient = gstProfile.parse(profile.details);
  const intra = seller.gstin.slice(0, 2) === recipient.gstin.slice(0, 2);
  return {
    supplier: seller,
    recipient,
    amounts: split(gross, seller.rate_bps, intra),
    description:
      "Clinic subscription - " + plan.replace(/[^ -~]/g, " ").slice(0, 120),
  };
}
async function credit(c: PoolClient, invoice: string, refund: string) {
  const {
    rows: [r],
  } = await c.query(
    "select amount_minor from subscription_refunds where id=$1 and invoice_id=$2 and status='Processed'",
    [refund, invoice],
  );
  if (!r) throw new ConflictException("A processed refund is required.");
  const {
    rows: [doc],
  } = await c.query(
    "select snapshot from gst_documents where invoice_id=$1 and refund_id is null",
    [invoice],
  );
  if (!doc)
    throw new ConflictException("Issue the original GST invoice first.");
  const source = doc.snapshot as Snapshot;
  const {
    rows: [sum],
  } = await c.query(
    "select coalesce(sum((snapshot->'amounts'->>'gross')::int),0)::int as gross from gst_documents where invoice_id=$1 and refund_id is not null",
    [invoice],
  );
  if (sum.gross + r.amount_minor > source.amounts.gross)
    throw new ConflictException("Credits exceed the original invoice.");
  const before = allocate(sum.gross, source.amounts),
    after = allocate(sum.gross + r.amount_minor, source.amounts);
  return {
    supplier: source.supplier,
    recipient: source.recipient,
    description: source.description,
    original: { number: source.number, date: source.issued_on },
    amounts: {
      gross: r.amount_minor,
      taxable: after.taxable - before.taxable,
      cgst: after.cgst - before.cgst,
      local: after.local - before.local,
      igst: after.igst - before.igst,
    },
  };
}
export async function gstPdf(
  db: Pool,
  clinic: string,
  id: string,
  actor: Actor,
  registered = false,
) {
  await authorized(db, clinic, actor);
  const {
    rows: [document],
  } = await db.query(
    registered
      ? "select d.number||'-IRP' as number,r.registered_pdf as pdf from gst_documents d join gst_irp_registrations r on r.document_id=d.id where d.clinic_id=$1 and d.id=$2 and r.status='Registered' and r.registered_pdf is not null"
      : "select number,pdf from gst_documents where clinic_id=$1 and id=$2",
    [clinic, id],
  );
  if (!document) throw new NotFoundException("GST document unavailable");
  return document as { number: string; pdf: Buffer };
}
export async function render(
  v: Snapshot,
  irp?: {
    irn: string;
    ackNo: string;
    ackDate: string;
    signedQr: string;
    mode: string;
  },
) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]),
    regular = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.13, 0.21, 0.19),
    muted = rgb(0.33, 0.41, 0.38),
    green = rgb(0.12, 0.32, 0.25),
    light = rgb(0.92, 0.96, 0.94);
  const title = v.original ? "GST credit note" : "GST tax invoice";
  doc.setTitle(title + " " + v.number);
  const draw = (
    text: string,
    x: number,
    y: number,
    size = 11,
    strong = false,
    color = ink,
  ) =>
    page.drawText(text, { x, y, size, font: strong ? bold : regular, color });
  const wrap = (
    text: string,
    x: number,
    y: number,
    width: number,
    size = 11,
    strong = false,
  ) => {
    const font = strong ? bold : regular;
    let row = "";
    const flush = () => {
      draw(row, x, y, size, strong);
      y -= 15;
      row = "";
    };
    for (const word of text.split(/\s+/)) {
      const next = row ? row + " " + word : word;
      if (font.widthOfTextAtSize(next, size) <= width) {
        row = next;
        continue;
      }
      if (row) flush();
      for (const char of word) {
        if (row && font.widthOfTextAtSize(row + char, size) > width) flush();
        row += char;
      }
    }
    if (row) {
      draw(row, x, y, size, strong);
      y -= 15;
    }
    return y;
  };
  page.drawRectangle({ x: 0, y: 714, width: 595, height: 128, color: green });
  draw("MEDIVAULT BILLING", 42, 794, 10, true, light);
  draw(title, 42, 753, 29, true, light);
  draw(v.number, 369, 791, 13, true, light);
  draw("Issued " + v.issued_on, 369, 769, 11, false, light);
  const party = (p: Party, x: number, label: string) => {
    draw(label, x, 679, 10, true, muted);
    let y = wrap(p.name, x, 655, 230, 12, true);
    y = wrap(p.address, x, y - 3, 230);
    y = wrap(p.state + " | State code " + p.gstin.slice(0, 2), x, y - 3, 230);
    draw("GSTIN " + p.gstin, x, y - 4, 11, true);
    return y - 9;
  };
  let y =
    Math.min(
      party(v.supplier, 42, "SUPPLIER"),
      party(v.recipient, 310, "BILL TO"),
    ) - 26;
  const line = (a: string, b: string) => {
    draw(a, 42, y, 11);
    draw(b, 420, y, 11, true);
    y -= 21;
  };
  y =
    wrap(
      "Place of supply: " +
        v.recipient.state +
        " (" +
        v.recipient.gstin.slice(0, 2) +
        ")",
      42,
      y,
      511,
    ) - 6;
  if (v.original)
    y =
      wrap(
        "Original invoice: " + v.original.number + " dated " + v.original.date,
        42,
        y,
        511,
      ) - 6;
  page.drawRectangle({
    x: 42,
    y: y - 14,
    width: 511,
    height: 31,
    color: light,
  });
  draw("SUBSCRIPTION", 53, y, 10, true, green);
  draw("AMOUNT (INR)", 420, y, 10, true, green);
  y -= 37;
  y = wrap(v.description, 42, y, 511, 12, true) - 3;
  y =
    wrap("SAC " + v.supplier.sac + "  |  Period " + v.period, 42, y, 511, 10) -
    13;
  line("Taxable value", money(v.amounts.taxable));
  if (v.supplier.gstin.slice(0, 2) !== v.recipient.gstin.slice(0, 2))
    line("IGST " + v.supplier.rate_bps / 100 + "%", money(v.amounts.igst));
  else {
    line("CGST " + v.supplier.rate_bps / 200 + "%", money(v.amounts.cgst));
    line(
      v.supplier.local_tax + " " + v.supplier.rate_bps / 200 + "%",
      money(v.amounts.local),
    );
  }
  page.drawLine({
    start: { x: 42, y: y + 8 },
    end: { x: 553, y: y + 8 },
    thickness: 1,
    color: green,
  });
  y -= 10;
  line(
    v.original ? "Total credit (INR)" : "Invoice total (INR)",
    money(v.amounts.gross),
  );
  draw("Reverse charge: No", 42, y - 11, 10, false, muted);
  if (v.payment) wrap("Payment reference: " + v.payment, 42, y - 29, 510, 9);

  if (irp) {
    const separate = y < 250,
      target = separate ? doc.addPage([595, 842]) : page,
      top = separate ? 780 : 211;
    const annotate = (
      text: string,
      x: number,
      at: number,
      size = 10,
      strong = false,
    ) =>
      target.drawText(text, {
        x,
        y: at,
        size,
        font: strong ? bold : regular,
        color: ink,
      });
    const qr = await doc.embedPng(
      await QRCode.toBuffer(irp.signedQr, {
        errorCorrectionLevel: "M",
        margin: 4,
        scale: 5,
      }),
    );
    target.drawImage(qr, { x: 382, y: top - 154, width: 160, height: 160 });
    annotate(
      irp.mode === "production"
        ? "IRP registration"
        : "Test IRP registration - not for tax use",
      42,
      top,
      14,
      true,
    );
    annotate(v.number, 42, top - 21);
    annotate("Invoice Reference Number", 42, top - 43, 10, true);
    annotate(irp.irn.slice(0, 32), 42, top - 60);
    annotate(irp.irn.slice(32), 42, top - 75);
    annotate("Acknowledgement " + irp.ackNo, 42, top - 98);
    annotate(irp.ackDate + " (IST)", 42, top - 116);
    annotate(
      irp.mode === "mock" ? "Simulated signed QR" : "IRP-signed QR code",
      382,
      top - 166,
      9,
    );
    if (separate) annotate("Generated by MediVault  |  2 / 2", 42, 34, 9);
    draw(
      "Generated by MediVault  |  1 / " + (separate ? "2" : "1"),
      42,
      34,
      9,
      false,
      muted,
    );
  } else draw("Generated by MediVault  |  1 / 1", 42, 34, 9, false, muted);
  return doc.save();
}

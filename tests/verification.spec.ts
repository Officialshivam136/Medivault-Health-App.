import { writeFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
const { TOTP, Secret } = createRequire(path.resolve("backend/package.json"))(
  "otpauth",
);
test("doctor applies, admin rejects and reviews corrected credentials, approved doctor prescribes with patient consent", async ({
  page,
  browser,
  request,
}) => {
  const phone = () => String(randomInt(1000000000, 9999999999)),
    adminPhone = phone(),
    doctorPhone = phone(),
    password = randomBytes(16).toString("hex"),
    license = randomUUID(),
    secret = new Secret({ size: 20 }).base32,
    name = "Applicant " + license.slice(0, 8);
  execFileSync(process.execPath, ["--import", "tsx", "provision-admin.ts"], {
    cwd: path.resolve("backend"),
    env: {
      ...process.env,
      ADMIN_NAME: "Synthetic reviewer",
      ADMIN_PHONE: adminPhone,
      ADMIN_PASSWORD: password,
      ADMIN_TOTP_SECRET: secret,
    },
  });
  const patient = await request.post("/api/v1/auth/register", {
    headers: { "x-client": "mobile" },
    data: { name: "Synthetic patient", phone: phone(), password },
  });
  const patientHeaders = {
      Authorization: "Bearer " + (await patient.json()).access_token,
    },
    health = (
      await (
        await request.get("/api/v1/me", { headers: patientHeaders })
      ).json()
    ).health_id;
  await page.goto("/");
  await page.getByRole("link", { name: "Apply as a doctor" }).click();
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Mobile number").fill(doctorPhone);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  async function fillApplication() {
    for (const [k, v] of Object.entries({
      Specialization: "General medicine",
      "Registration council": "Sample council",
      "Registration number": license,
      "Clinic or organization": "Test clinic",
    }))
      await page.getByLabel(k, { exact: true }).fill(v);
    await page.locator("input[type=file]").setInputFiles({
      name: "proof.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4DwYMEAoAU7oL9W/sIDEAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await page.getByRole("button", { name: "Submit for review" }).click();
  }
  await fillApplication();
  await expect(page.getByText("Pending", { exact: true })).toBeVisible();
  const consent = {
    health_id: health,
    purpose: "Synthetic care",
    categories: ["Consultation", "Prescription"],
    allow_treatment: true,
    from: "2025-01-01",
    until: "2026-12-31",
    expiry: "2099-01-01",
  };
  const consultation = {
    submission_id: randomUUID(),
    date: "2026-01-01",
    complaint: "Sample visit",
    diagnosis: "Sample finding",
    notes: "",
    observations: "",
    items: [
      {
        medicine: "Synthetic item",
        strength: "Sample",
        dose: "Sample",
        frequency: "Sample",
        route: "Sample",
        duration: "Sample",
        instructions: "",
      },
    ],
  };
  async function blocked() {
    expect(
      (await page.request.post("/api/v1/consents", { data: consent })).status(),
    ).toBe(403);
    expect(
      (
        await page.request.post(
          "/api/v1/consents/" + randomUUID() + "/consultations",
          { data: consultation },
        )
      ).status(),
    ).toBe(403);
  }
  await blocked();
  const own = await (
    await page.request.get("/api/v1/doctors/application")
  ).json();
  expect(
    (await page.request.get("/api/v1/admin/doctor-applications")).status(),
  ).toBe(403);
  expect(
    (
      await request.get(
        "/api/v1/admin/doctor-applications/" + own.id + "/document",
        { headers: patientHeaders },
      )
    ).status(),
  ).toBe(403);
  expect(
    (
      await request.post("/api/v1/auth/login", {
        data: { phone: adminPhone, password },
      })
    ).status(),
  ).toBe(401);
  const admin = await browser.newPage();
  await admin.goto("/");
  await admin.getByLabel("Mobile number").fill(adminPhone);
  await admin.getByLabel("Password", { exact: true }).fill(password);
  await admin.getByText("Administrator sign-in", { exact: true }).click();
  await admin
    .getByLabel("Authenticator code")
    .fill(new TOTP({ secret }).generate());
  await admin.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    admin.getByRole("heading", { name: "Doctor verification queue" }),
  ).toBeVisible();
  expect((await admin.request.get("/api/v1/records")).status()).toBe(403);
  if (process.env.MV_TEST_DB_PASSWORD) {
    const privacy = (action: string) => request.post("/api/v1/patients/me/privacy", {
      headers: patientHeaders, data: { action, password },
    });
    const queue = admin.locator("section").filter({
      has: admin.getByRole("heading", { name: "Account deletion requests" }),
    });
    expect((await privacy("request-deletion")).status()).toBe(201);
    await queue.getByRole("button", { name: "Refresh requests" }).click();
    await expect(queue.getByText(health, { exact: false })).toBeVisible();
    expect((await privacy("cancel-deletion")).status()).toBe(201);
    await queue.getByRole("button", { name: "Refresh requests" }).click();
    await expect(queue.getByText(health, { exact: false })).toHaveCount(0);
  }
  async function review(status: string) {
    const row = admin.locator("details").filter({
      has: admin.locator("summary", { hasText: name + " · Pending" }),
    });
    await row.locator("summary").click();
    expect(
      (
        await admin.request.get(
          (await row.getByRole("link").getAttribute("href"))!,
        )
      ).status(),
    ).toBe(200);
    await row
      .getByLabel("Verification finding")
      .fill(
        status === "Rejected"
          ? "Please resubmit proof"
          : "Checked synthetic council registration",
      );
    await row.getByLabel("Decision", { exact: true }).selectOption(status);
    await row.getByRole("button", { name: "Save decision" }).click();
    await expect(
      admin.locator("summary", { hasText: name + " · " + status }),
    ).toBeVisible();
  }
  await review("Rejected");
  expect(
    (
      await admin.request.post(
        "/api/v1/admin/doctor-applications/" + own.id + "/decision",
        { data: { status: "Approved", note: "Stale review" } },
      )
    ).status(),
  ).toBe(409);
  await page.getByRole("button", { name: "Refresh status" }).click();
  await expect(page.getByText("Please resubmit proof")).toBeVisible();
  await blocked();
  await fillApplication();
  await expect(page.getByText("Pending", { exact: true })).toBeVisible();
  await admin.getByRole("button", { name: "Refresh queue" }).click();
  await review("Approved");
  await page.getByRole("button", { name: "Refresh status" }).click();
  await expect(
    page.getByRole("button", { name: "Request access", exact: true }),
  ).toBeVisible();

  const clinic = "Clinic " + license.slice(0, 8);
  const orgs = "/api/v1/admin/organizations";
  expect(
    (
      await page.request.post(orgs, { data: { name: clinic, city: "Pune" } })
    ).status(),
  ).toBe(403);
  await admin.getByLabel("Clinic name").fill(clinic);
  await admin.getByLabel("City", { exact: true }).fill("Pune");
  await admin.getByRole("button", { name: "Create clinic" }).click();
  await admin
    .getByLabel("Approved doctor")
    .selectOption({ label: name + " · " + license });
  await admin.getByRole("button", { name: "Add membership" }).click();
  await expect(admin.getByText("Active member", { exact: true })).toBeVisible();
  const membershipRoute = "/api/v1/organizations/memberships";
  const [membership] = await (await page.request.get(membershipRoute)).json();
  expect(membership.name).toBe(clinic);
  expect(
    (
      await page.request.post("/api/v1/consents", {
        data: { ...consent, membership_id: randomUUID() },
      })
    ).status(),
  ).toBe(403);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page
    .getByRole("button", { name: "Request access", exact: true })
    .click();
  await page
    .getByLabel("Clinic affiliation")
    .selectOption({ label: clinic + " · Pune" });
  const data = { ...consent, membership_id: membership.id };
  const g = await page.request.post("/api/v1/consents", { data });

  expect(g.ok()).toBeTruthy();
  const id = (await g.json()).id,
    endpoint = "/api/v1/consents/" + id + "/consultations";
  expect(
    (await page.request.post(endpoint, { data: consultation })).status(),
  ).toBe(403);
  await request.post("/api/v1/consents/" + id + "/decision", {
    headers: patientHeaders,
    data: { status: "Approved" },
  });
  expect(
    (await page.request.post(endpoint, { data: consultation })).ok(),
  ).toBeTruthy();
  const records = await (
    await request.get("/api/v1/records", { headers: patientHeaders })
  ).json();
  expect(
    records.find((r: { category: string }) => r.category === "Prescription")
      .clinical.registration_number,
  ).toBe(license);

  expect(
    records.find((r: { category: string }) => r.category === "Prescription")
      .clinical.clinic,
  ).toBe(clinic);
  const scoped = "/api/v1/consents/" + id + "/records";
  expect((await page.request.get(scoped)).ok()).toBeTruthy();
  const second = await page.request.post("/api/v1/consents", { data });
  expect(second.ok()).toBeTruthy();
  const pendingId = (await second.json()).id;
  await admin.getByRole("button", { name: "Remove membership" }).click();
  await expect(
    admin.getByText("Membership ended", { exact: true }),
  ).toBeVisible();
  expect((await page.request.get(scoped)).status()).toBe(403);
  expect(
    (
      await page.request.post(endpoint, {
        data: { ...consultation, submission_id: randomUUID() },
      })
    ).status(),
  ).toBe(403);
  expect((await page.request.post("/api/v1/consents", { data })).status()).toBe(
    403,
  );
  expect(
    (
      await request.post("/api/v1/consents/" + pendingId + "/decision", {
        headers: patientHeaders,
        data: { status: "Approved" },
      })
    ).status(),
  ).toBe(409);
  await admin
    .getByLabel("Approved doctor")
    .selectOption({ label: name + " · " + license });
  await admin.getByRole("button", { name: "Add membership" }).click();
  await expect(admin.getByText("Active member", { exact: true })).toBeVisible();
  expect((await page.request.get(scoped)).status()).toBe(403);
  expect(
    await (
      await request.get("/api/v1/records", { headers: patientHeaders })
    ).json(),
  ).toHaveLength(2);

  const planName = "Plan " + license.slice(0, 8);
  await admin.getByRole("button", { name: "Refresh subscriptions" }).click();
  await admin.getByLabel("Plan name").fill(planName);
  await admin.getByLabel("Price per term (INR)").fill("499.50");
  await admin.getByLabel("Term in months").fill("1");
  await admin.getByRole("button", { name: "Create plan" }).click();
  await admin
    .getByLabel("Subscription clinic")
    .selectOption({ label: clinic + " · Pune" });
  await admin.getByLabel("Subscription plan").selectOption({ label: planName });
  await admin.getByRole("button", { name: "Assign plan" }).click();
  const subscriptions =
    orgs + "/" + membership.organization_id + "/subscriptions";
  await expect(
    admin.getByRole("button", { name: "Renew one term" }),
  ).toBeVisible();
  const [assigned] = await (await admin.request.get(subscriptions)).json();
  expect(assigned).toMatchObject({
    price_minor: 49950,
    status: "Active",
    revision: 1,
  });
  expect((await page.request.get(subscriptions)).status()).toBe(403);
  expect(
    (
      await admin.request.post(subscriptions, {
        data: { plan_id: assigned.plan_id },
      })
    ).status(),
  ).toBe(409);
  if (process.env.PAYMENT_MODE === "mock") {
    const membershipUrl =
      orgs + "/" + membership.organization_id + "/memberships";
    const [withoutBilling] = await (
      await page.request.get(membershipRoute)
    ).json();
    const billing = "/api/v1/billing/" + membership.organization_id;
    expect((await page.request.get(billing + "/invoices")).status()).toBe(403);
    await admin.request.post(
      membershipUrl + "/" + withoutBilling.id + "/remove",
      { data: {} },
    );
    await admin.getByRole("button", { name: "Refresh clinics" }).click();
    await admin
      .getByLabel("Approved doctor")
      .selectOption({ label: name + " · " + license });
    await admin.getByLabel("Allow clinic billing").check();
    await admin.getByRole("button", { name: "Add membership" }).click();
    await expect(
      admin.getByText("Active member", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.getByRole("button", { name: "Billing", exact: true }).click();
    await page.getByRole("button", { name: "Pay invoice" }).click();
    await expect(
      page.getByRole("heading", { name: "Test checkout" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Complete test payment" }).click();
    await page.getByRole("button", { name: "Billing", exact: true }).click();
    await expect(page.getByText("Paid", { exact: true })).toBeVisible();
    const [initial] = await (
      await page.request.get(billing + "/invoices")
    ).json();
    expect(initial).toMatchObject({
      kind: "Initial",
      amount_minor: 49950,
      status: "Paid",
    });
    const dueDate = execFileSync(
      process.execPath,
      ["--import", "tsx", "billing-test-fixture.ts", assigned.id],
      { cwd: path.resolve("backend"), encoding: "utf8" },
    ).trim();
    const generated = await (
      await page.request.get(billing + "/invoices")
    ).json();
    expect(
      generated.filter((i: { kind: string }) => i.kind === "Renewal"),
    ).toEqual([
      expect.objectContaining({ status: "Open", period_start: dueDate }),
    ]);
    await page.getByRole("button", { name: "Refresh invoices" }).click();
    await page.getByRole("button", { name: "Pay invoice" }).click();
    await expect(
      page.getByRole("heading", { name: "Test checkout" }),
    ).toBeVisible();
    const [invoice] = await (
      await page.request.get(billing + "/invoices")
    ).json();
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (secret) {
      const payload = JSON.stringify({
        event: "payment_link.paid",
        payload: {
          payment_link: {
            entity: {
              id: "mock_" + invoice.id,
              reference_id: invoice.id,
              status: "paid",
              currency: "INR",
              amount: 49950,
              amount_paid: 49950,
            },
          },
          payment: {
            entity: {
              id: "synthetic_" + invoice.id,
              status: "captured",
              currency: "INR",
              amount: 49950,
            },
          },
        },
      });
      const webhook = "/api/v1/billing/razorpay/webhook";
      const headers = {
        "Content-Type": "application/json",
        "X-Razorpay-Signature": createHmac("sha256", secret)
          .update(payload)
          .digest("hex"),
      };
      expect(
        (
          await request.post(webhook, {
            headers: { ...headers, "X-Razorpay-Signature": "0".repeat(64) },
            data: payload,
          })
        ).status(),
      ).toBe(403);
      for (let i = 0; i < 2; i++)
        expect(
          (await request.post(webhook, { headers, data: payload })).ok(),
        ).toBeTruthy();
    } else
      await page.getByRole("button", { name: "Complete test payment" }).click();
    await expect
      .poll(
        async () =>
          (await (await admin.request.get(subscriptions)).json())[0].revision,
      )
      .toBe(2);
    const [paid] = await (await admin.request.get(subscriptions)).json();
    expect(paid.revision).toBe(2);
    expect(paid.ends_on > dueDate).toBeTruthy();
    await admin.getByRole("button", { name: "Refresh invoices" }).click();
    await expect(admin.getByText("Paid", { exact: true })).toHaveCount(2);
    if (secret) {
      await page.goto("/");
      await page.getByRole("button", { name: "Billing", exact: true }).click();
      await page.getByRole("button", { name: "Authorize autopay" }).click();
      await expect(
        page.getByRole("heading", { name: "Test mandate authorization" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Approve test mandate" }).click();
      await page.getByRole("button", { name: "Billing", exact: true }).click();
      await expect(
        page.getByText(planName + " · Authorized", { exact: true }),
      ).toBeVisible();
      const {
        mandates: [mandate],
      } = await (await page.request.get(billing + "/autopay")).json();
      expect(
        (
          await request.get(billing + "/autopay", { headers: patientHeaders })
        ).status(),
      ).toBe(403);
      const start = Date.parse(paid.ends_on + "T00:00:00Z") / 1000,
        end = start + 31 * 86400;
      const time = Math.floor(Date.now() / 1000);
      async function event(kind: string, seq: number, eventTime: number) {
        const payment = {
          id: "attempt_" + mandate.id + "_" + seq,
          amount: 49950,
          currency: "INR",
          status: kind === "charged" ? "captured" : "failed",
          error_code: kind === "charged" ? null : "BAD_REQUEST_ERROR",
        };
        const body = JSON.stringify({
          event: "subscription." + kind,
          created_at: eventTime,
          payload: {
            subscription: {
              entity: {
                id: "sub_mock_" + mandate.id,
                current_start: start,
                current_end: end,
                charge_at: time + 86400,
              },
            },
            payment: { entity: payment },
          },
        });
        const response = await request.post(
          "/api/v1/billing/razorpay/webhook",
          {
            data: body,
            headers: {
              "Content-Type": "application/json",
              "X-Razorpay-Event-Id": mandate.id + "-" + seq,
              "X-Razorpay-Signature": createHmac("sha256", secret!)
                .update(body)
                .digest("hex"),
            },
          },
        );
        expect(response.ok()).toBeTruthy();
      }
      await event("pending", 1, time + 1);
      await event("pending", 2, time + 2);
      await admin.getByRole("button", { name: "Refresh autopay" }).click();
      await expect(
        admin.getByText("Charge failed · Retrying", { exact: true }),
      ).toHaveCount(2);
      await event("halted", 3, time + 3);
      await admin.getByRole("button", { name: "Refresh autopay" }).click();
      await expect(
        admin.getByText(planName + " · Retries exhausted", { exact: true }),
      ).toBeVisible();
      await event("charged", 4, time + 4);
      await event("charged", 4, time + 4);
      await event("pending", 5, time + 1);
      const [extended] = await (await admin.request.get(subscriptions)).json();
      expect(extended.revision).toBe(3);
      expect(extended.ends_on).toBe(
        new Date(end * 1000).toISOString().slice(0, 10),
      );
      await page.getByRole("button", { name: "Refresh autopay" }).click();
      await expect(
        page.getByText(planName + " · Active", { exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Cancel autopay", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Confirm autopay cancellation" })
        .click();
      await expect(
        page.getByText("Last mandate · Cancelled", { exact: true }),
      ).toBeVisible();
    }
    if (secret) {
      await admin.getByRole("button", { name: "Refresh invoices" }).click();
      const initialRow = admin
        .locator("article")
        .filter({ hasText: "Invoice " + initial.id });
      await initialRow.getByRole("button", { name: "Issue refund" }).click();
      await initialRow.getByLabel("Refund amount (INR)").fill("100.00");
      await initialRow
        .getByLabel("Refund reason")
        .fill("Synthetic partial credit");
      await initialRow.getByRole("button", { name: "Review refund" }).click();
      await initialRow.getByRole("button", { name: "Confirm refund" }).click();
      await expect(initialRow.getByText(/Refund pending/)).toBeVisible();
      const refunds =
        "/api/v1/admin/billing/" +
        membership.organization_id +
        "/invoices/" +
        initial.id +
        "/refunds";
      const invoices = async () =>
        await (await admin.request.get(billing + "/invoices")).json();
      const partial = (await invoices()).find(
        (i: { id: string }) => i.id === initial.id,
      ).refunds[0];
      const partialInput = {
        request_id: partial.id,
        amount_minor: 10000,
        reason: "Synthetic partial credit",
      };
      expect(
        (await admin.request.post(refunds, { data: partialInput })).ok(),
      ).toBeTruthy();
      expect(
        (
          await admin.request.post(refunds, {
            data: { ...partialInput, amount_minor: 10001 },
          })
        ).status(),
      ).toBe(409);
      expect(
        (
          await admin.request.post(refunds, {
            data: {
              ...partialInput,
              request_id: randomUUID(),
              amount_minor: 39951,
            },
          })
        ).status(),
      ).toBe(409);
      expect(
        (await page.request.post(refunds, { data: partialInput })).status(),
      ).toBe(403);
      async function refundEvent(
        invoice: { payment_id: string },
        refund: { id: string; provider_id: string; amount_minor: number },
        state: string,
      ) {
        const data = JSON.stringify({
          event: "refund." + state,
          payload: {
            refund: {
              entity: {
                id: refund.provider_id,
                payment_id: invoice.payment_id,
                amount: refund.amount_minor,
                currency: "INR",
                receipt: refund.id,
                status: state,
              },
            },
          },
        });
        const headers = {
          "Content-Type": "application/json",
          "X-Razorpay-Signature": createHmac("sha256", secret!)
            .update(data)
            .digest("hex"),
        };
        expect(
          (
            await request.post("/api/v1/billing/razorpay/webhook", {
              data,
              headers,
            })
          ).ok(),
        ).toBeTruthy();
      }
      await refundEvent(initial, partial, "processed");
      await refundEvent(initial, partial, "processed");
      await page.getByRole("button", { name: "Refresh invoices" }).click();
      await expect(page.getByText(/Partially refunded/)).toBeVisible();
      const renewalInvoice = (await invoices()).find(
        (i: { kind: string; status: string }) =>
          i.kind === "Renewal" && i.status === "Paid",
      );
      const renewalRow = admin
        .locator("article")
        .filter({ hasText: "Invoice " + renewalInvoice.id });
      await renewalRow.getByRole("button", { name: "Issue refund" }).click();
      await renewalRow
        .getByLabel("Refund reason")
        .fill("Synthetic full credit");
      await renewalRow.getByRole("button", { name: "Review refund" }).click();
      await renewalRow.getByRole("button", { name: "Confirm refund" }).click();
      await expect(renewalRow.getByText(/Refund pending/)).toBeVisible();
      const full = (await invoices()).find(
        (i: { id: string }) => i.id === renewalInvoice.id,
      ).refunds[0];
      expect(full.amount_minor).toBe(49950);
      await refundEvent(renewalInvoice, full, "failed");
      await admin.getByRole("button", { name: "Refresh invoices" }).click();
      await expect(renewalRow.getByText(/Refund failed/)).toBeVisible();
      const result = await admin.request.post(
        "/api/v1/admin/billing/" +
          membership.organization_id +
          "/invoices/" +
          renewalInvoice.id +
          "/refunds",
        {
          data: {
            request_id: randomUUID(),
            reason: "Retry synthetic full credit",
            amount_minor: 49950,
          },
        },
      );
      expect(result.ok()).toBeTruthy();
      const retry = (await invoices())
        .find((i: { id: string }) => i.id === renewalInvoice.id)
        .refunds.find((r: { id: string }) => r.id !== full.id);
      await refundEvent(renewalInvoice, retry, "processed");
      await page.getByRole("button", { name: "Refresh invoices" }).click();
      await expect(page.getByText(/Fully refunded/)).toBeVisible();
      if (process.env.GST_SUPPLIER_PROFILE) {
        const tax = "/api/v1/billing/" + membership.organization_id + "/gst",
          write = "/api/v1/admin/billing/" + membership.organization_id;
        const issuePath = write + "/invoices/" + initial.id + "/gst";
        expect(
          (await admin.request.post(issuePath, { data: {} })).status(),
        ).toBe(409);
        await admin.getByRole("button", { name: "Set GST recipient" }).click();
        await admin
          .getByLabel("Recipient legal name")
          .fill("Synthetic Clinic Private Limited");
        await admin.getByLabel("Recipient GSTIN").fill("29AAACC1234A1Z2");
        await admin
          .getByLabel("Registered address")
          .fill("24 Sample Main Road, Bengaluru 560001");
        await admin.getByLabel("Place of supply state").fill("Karnataka");
        await admin.getByRole("button", { name: "Save GST recipient" }).click();
        await expect(
          admin.getByText(
            "Synthetic Clinic Private Limited · 29AAACC1234A1Z2 · Karnataka",
          ),
        ).toBeVisible();
        const taxResponse = admin.waitForResponse(
          (r) => r.url().endsWith(issuePath) && r.request().method() === "POST",
        );
        const taxPanel = admin.locator("section").filter({
          has: admin.getByRole("heading", {
            name: "GST documents",
            exact: true,
          }),
        });
        const taxRow = taxPanel
          .locator("article")
          .filter({ hasText: "Invoice " + initial.id });
        await taxRow
          .getByRole("button", { name: "Issue GST invoice", exact: true })
          .click();
        await taxRow.getByRole("button", { name: "Confirm issuance" }).click();
        const issued = await (await taxResponse).json();
        expect(issued.number).toMatch(/^INV-\d{4}-\d{7}$/);
        const repeat = await admin.request.post(issuePath, { data: {} });
        expect((await repeat.json()).id).toBe(issued.id);
        await taxRow
          .getByRole("button", { name: "Issue GST credit note" })
          .click();
        await taxRow.getByRole("button", { name: "Confirm issuance" }).click();
        await expect(taxPanel.getByText(/GST credit note · CN-/)).toBeVisible();
        expect(
          (await page.request.post(issuePath, { data: {} })).status(),
        ).toBe(403);
        expect(
          (
            await request.get(tax + "/" + issued.id + "/pdf", {
              headers: patientHeaders,
            })
          ).status(),
        ).toBe(403);
        await page
          .getByRole("button", { name: "Refresh GST documents" })
          .click();
        await expect(
          page.getByRole("link", { name: "View " + issued.number }),
        ).toBeVisible();
        const docs = (await (await page.request.get(tax)).json()).documents;
        expect(docs).toHaveLength(2);
        if (process.env.IRP_MODE === "mock") {
          const original = docs.find(
              (d: { refund_id: string | null }) => !d.refund_id,
            ),
            credit = docs.find(
              (d: { refund_id: string | null }) => d.refund_id,
            );
          const args = {
            seller: { city: "Pune", pin: "411001" },
            buyer: { city: "Bengaluru", pin: "560001" },
          };
          const base = write + "/gst/";
          expect(
            (
              await admin.request.post(base + credit.id + "/irp", {
                data: args,
              })
            ).status(),
          ).toBe(409);
          expect(
            (
              await page.request.post(base + original.id + "/irp", {
                data: args,
              })
            ).status(),
          ).toBe(403);
          const unavailable = await page.request.get(
            tax + "/" + original.id + "/pdf?variant=irp",
          );
          expect(unavailable.status()).toBe(404);
          async function submit(d: { id: string; number: string }) {
            const row = taxPanel
              .locator("article")
              .filter({ hasText: d.number });
            await row.getByRole("button", { name: "Submit to IRP" }).click();
            await row.getByLabel("Seller city").fill(args.seller.city);
            await row.getByLabel("Seller PIN").fill(args.seller.pin);
            await row.getByLabel("Buyer city").fill(args.buyer.city);
            await row.getByLabel("Buyer PIN").fill(args.buyer.pin);
            await row
              .getByRole("button", { name: "Confirm IRP submission" })
              .click();
            await expect(
              row.getByText("Registered", { exact: true }),
            ).toBeVisible();
            await expect(row.getByText(/Simulated/)).toBeVisible();
          }
          await submit(original);
          await submit(credit);
          await page
            .getByRole("button", { name: "Refresh GST documents" })
            .click();
          const registered = (await (await page.request.get(tax)).json())
            .documents;
          expect(
            registered.every(
              (d: { irp_status: string; irn: string }) =>
                d.irp_status === "Registered" && /^[a-f0-9]{64}$/.test(d.irn),
            ),
          ).toBeTruthy();
          const repeat = await admin.request.post(base + original.id + "/irp", {
            data: args,
          });
          expect((await repeat.json()).irn).toBe(
            registered.find((d: { id: string }) => d.id === original.id).irn,
          );
          const checked = await admin.request.post(
            base + original.id + "/irp/reconcile",
            { data: {} },
          );
          expect((await checked.json()).status).toBe("Registered");
          for (const d of registered) {
            const download = await page.request.get(
              tax + "/" + d.id + "/pdf?variant=irp&download=1",
            );
            expect(download.ok()).toBeTruthy();
            expect(download.headers()["content-disposition"]).toContain(
              "-IRP.pdf",
            );
            const bytes = await download.body();
            expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
            expect(bytes).not.toEqual(
              await (await page.request.get(tax + "/" + d.id + "/pdf")).body(),
            );
            if (process.env.GST_TEST_ARTIFACTS)
              writeFileSync(
                path.join(
                  "backend",
                  ".local",
                  d.refund_id ? "irp-test-credit.pdf" : "irp-test-invoice.pdf",
                ),
                bytes,
              );
          }
        }
        for (const d of docs) {
          const preview = await page.request.get(tax + "/" + d.id + "/pdf");
          expect(preview.headers()["content-disposition"]).toContain("inline");
          const download = await page.request.get(
            tax + "/" + d.id + "/pdf?download=1",
          );
          expect(download.headers()["content-disposition"]).toContain(
            "attachment",
          );
          const bytes = await download.body();
          expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
          expect(bytes).toEqual(await preview.body());
          if (process.env.GST_TEST_ARTIFACTS)
            writeFileSync(
              path.join(
                "backend",
                ".local",
                d.refund_id ? "gst-test-credit.pdf" : "gst-test-invoice.pdf",
              ),
              bytes,
            );
        }
      }
    }
    await admin.getByRole("button", { name: "Refresh subscriptions" }).click();
    await admin.getByRole("button", { name: "Cancel at term end" }).click();
    await admin
      .getByRole("button", { name: "Confirm end-of-term cancellation" })
      .click();
    await expect(
      admin.getByText("Cancellation scheduled", { exact: true }),
    ).toBeVisible();
    await admin.close();
    return;
  }
  const renewal = admin.waitForResponse(
    (r) => r.url().endsWith("/renew") && r.request().method() === "POST",
  );
  await admin.getByRole("button", { name: "Renew one term" }).click();
  expect((await renewal).ok()).toBeTruthy();
  const [renewed] = await (await admin.request.get(subscriptions)).json();
  expect(renewed.revision).toBe(2);
  expect(renewed.ends_on > assigned.ends_on).toBeTruthy();
  expect(
    (
      await admin.request.post(subscriptions + "/" + assigned.id + "/renew", {
        data: { revision: 1 },
      })
    ).status(),
  ).toBe(409);
  await admin.getByRole("button", { name: "Cancel at term end" }).click();
  await admin
    .getByRole("button", { name: "Confirm end-of-term cancellation" })
    .click();
  await expect(
    admin.getByText("Cancellation scheduled", { exact: true }),
  ).toBeVisible();
  const [cancelled] = await (await admin.request.get(subscriptions)).json();
  expect(cancelled).toMatchObject({
    ends_on: renewed.ends_on,
    revision: 3,
    status: "Cancellation scheduled",
  });
  expect(
    (
      await admin.request.post(subscriptions + "/" + assigned.id + "/renew", {
        data: { revision: 3 },
      })
    ).status(),
  ).toBe(409);
  await admin.close();
});

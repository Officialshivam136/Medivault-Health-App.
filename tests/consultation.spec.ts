import { test, expect } from "@playwright/test";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";

test("patient authorizes treatment, doctor completes consultation and issues prescription, patient retrieves both", async ({
  page,
  browser,
  request,
}) => {
  const password = randomBytes(16).toString("hex"),
    phone = () => String(randomInt(1000000000, 9999999999)),
    patient = phone(),
    doctor = phone();
  const registration = await page.request.post("/api/v1/auth/register", {
    data: { name: "Sample patient", phone: patient, password },
  });
  expect(registration.ok()).toBeTruthy();
  const account = await (await page.request.get("/api/v1/me")).json();
  execFileSync(process.execPath, ["--import", "tsx", "provision-doctor.ts"], {
    cwd: path.resolve("backend"),
    env: {
      ...process.env,
      DOCTOR_PHONE: doctor,
      DOCTOR_NAME: "Sample physician",
      DOCTOR_REGISTRATION_NUMBER: "SYNTHETIC-01",
      DOCTOR_CLINIC: "Sample clinic",
      DOCTOR_PASSWORD: password,
    },
  });
  const clinician = await browser.newPage();
  await clinician.goto("/");
  await clinician.getByLabel("Mobile number").fill(doctor);
  await clinician.getByLabel("Password").fill(password);
  await clinician.getByRole("button", { name: "Sign in", exact: true }).click();
  await clinician
    .getByRole("button", { name: "Request access", exact: true })
    .click();
  await clinician.getByLabel("Patient health ID").fill(account.health_id);
  await clinician.getByLabel("Clinical purpose").fill("Synthetic follow-up");
  await clinician.getByLabel("Consultation", { exact: true }).check();
  await clinician.getByLabel("Prescription", { exact: true }).check();
  await clinician.getByLabel("Request permission to record").check();
  await clinician.getByLabel("Records from").fill("2025-01-01");
  await clinician.getByLabel("Records through").fill("2026-12-31");
  await clinician.getByLabel("Access expires").fill("2099-01-01");
  await clinician.getByRole("button", { name: "Send request" }).click();
  await expect(clinician.getByText("Pending", { exact: true })).toBeVisible();
  const grant = (await (await page.request.get("/api/v1/consents")).json())[0];
  const endpoint = "/api/v1/consents/" + grant.id + "/consultations";
  const login = await request.post("/api/v1/auth/login", {
      headers: { "x-client": "mobile" },
      data: { phone: doctor, password },
    }),
    headers = { Authorization: "Bearer " + (await login.json()).access_token };
  const draft = {
    submission_id: randomUUID(),
    date: "2026-01-01",
    complaint: "Synthetic consultation",
    diagnosis: "Sample finding",
    notes: "Sample note",
    observations: "Sample observation",
    items: [],
  };
  expect(
    (await request.post(endpoint, { headers, data: draft })).status(),
  ).toBe(403);
  await page.goto("/");
  await page.getByRole("button", { name: "Sharing", exact: true }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("Approved", { exact: true })).toBeVisible();
  expect((await page.request.post(endpoint, { data: draft })).status()).toBe(
    403,
  );
  await clinician.getByRole("button", { name: "Refresh" }).click();
  await clinician.getByRole("button", { name: "Start consultation" }).click();
  await clinician.getByLabel("Consultation date").fill(draft.date);
  await clinician.getByLabel("Chief complaint").fill(draft.complaint);
  await clinician.getByLabel("Diagnosis").fill(draft.diagnosis);
  await clinician.getByLabel("Clinical notes").fill(draft.notes);
  await clinician.getByLabel("Observations").fill(draft.observations);
  await clinician
    .getByRole("button", { name: "Add prescription item" })
    .click();
  for (const [key, value] of Object.entries({
    Medicine: "Synthetic medicine",
    Strength: "Sample strength",
    Dose: "Sample dose",
    Frequency: "Sample frequency",
    Route: "Sample route",
    Duration: "Sample duration",
    Instructions: "Sample instructions",
  }))
    await clinician.getByLabel(key, { exact: true }).fill(value);
  const outgoing = clinician.waitForRequest((r) => r.url().endsWith(endpoint));
  await clinician
    .getByRole("button", {
      name: "Complete consultation and issue prescription",
    })
    .click();
  const payload = (await outgoing).postDataJSON();
  await expect(
    clinician.getByText("Consultation saved to the patient wallet."),
  ).toBeVisible();
  expect(
    (await request.post(endpoint, { headers, data: payload })).ok(),
  ).toBeTruthy();
  expect(
    (
      await request.post(endpoint, {
        headers,
        data: { ...payload, diagnosis: "Changed" },
      })
    ).status(),
  ).toBe(409);
  await page.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(page.getByText("Revoked", { exact: true })).toBeVisible();
  expect(
    (await request.post(endpoint, { headers, data: draft })).status(),
  ).toBe(403);
  await page.reload();
  await page
    .getByText("Prescription · Synthetic consultation", { exact: true })
    .click();
  await expect(
    page.getByText("Synthetic medicine", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Sample instructions", { exact: true }),
  ).toBeVisible();
  await page.getByText("Synthetic consultation", { exact: true }).click();
  await expect(page.getByText("Sample note", { exact: true })).toBeVisible();
  const records = await (await page.request.get("/api/v1/records")).json();
  expect(records).toHaveLength(2);
  expect(
    records.find((x: { category: string }) => x.category === "Prescription")
      .clinical.registration_number,
  ).toBe("SYNTHETIC-01");
  expect(await (await page.request.get("/api/v1/medications")).json()).toEqual(
    [],
  );
  await clinician.close();
});

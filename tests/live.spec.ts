import { test, expect } from "@playwright/test";
import { randomBytes, randomInt } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
test("registration, record persistence and scoped clinician access through NestJS and PostgreSQL", async ({
  page,
  request,
  browser,
}) => {
  const password = randomBytes(16).toString("hex"),
    phone = () => String(randomInt(1000000000, 9999999999)),
    patient = phone(),
    doctor = phone();
  await page.goto("/");
  await page
    .getByRole("button", { name: "New patient? Create an account" })
    .click();
  await page.getByLabel("Full name").fill("Synthetic patient");
  await page.getByLabel("Mobile number").fill(patient);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await expect(page.getByRole("heading",{name:"Health overview"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Health snapshot"})).toBeVisible();
  const id = await page.locator(".idcard > div").last().innerText();
  await page.getByRole("button", { name: "Add record" }).click();
  await page.getByLabel("Record title").fill("Synthetic lab result");
  await page.getByLabel("Provider").fill("Test clinic");
  await page.getByLabel("Record date").fill("2026-01-01");
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4DwYMEAoAU7oL9W/sIDEAAAAASUVORK5CYII=",
    "base64",
  );
  await page
    .locator("input[type=file]")
    .setInputFiles({ name: "report.png", mimeType: "image/png", buffer: png });
  await page.getByRole("button", { name: "Save record" }).click();
  await expect(page.getByText("Synthetic lab result")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Synthetic lab result")).toBeVisible();
  const records = await (await page.request.get("/api/v1/records")).json();
  const recordId = records[0].id;
  expect(
    await (
      await page.request.get("/api/v1/records/" + recordId + "/document")
    ).body(),
  ).toEqual(png);
  await page.getByRole("button",{name:"Profile",exact:true}).click();
  await page.getByLabel("Full name").fill("Updated synthetic patient");
  await page.getByLabel("Date of birth").fill("1990-05-03");
  await page.getByLabel("Blood group").selectOption("O+");
  await page.getByRole("button",{name:"Add allergy"}).click();
  await page.getByLabel("Allergen").fill("Synthetic allergen");
  await page.getByLabel("Reaction").fill("Sample rash");
  await page.getByLabel("Severity").selectOption("Mild");
  await page.getByRole("button",{name:"Save profile"}).click();
  await expect(page.getByRole("status")).toHaveText("Profile saved.");
  await page.reload();
  await expect(page.getByRole("heading",{name:"Hello, Updated."})).toBeVisible();
  await expect(page.getByRole("button",{name:/1 Recorded allergies/})).toBeVisible();
  await page.getByRole("button",{name:"Profile",exact:true}).click();
  await expect(page.getByLabel("Reaction")).toHaveValue("Sample rash");
  await expect(page.getByLabel("Date of birth")).toHaveValue("1990-05-03");
  await expect(page.getByLabel("Blood group")).toHaveValue("O+");
  await page.getByRole("button",{name:"Remove allergy 1"}).click();
  await page.getByRole("button",{name:"Save profile"}).click();
  await expect(page.getByRole("status")).toHaveText("Profile saved.");
  expect((await(await page.request.get("/api/v1/patients/me/profile")).json()).allergies).toEqual([]);
  await page.getByRole("button", { name: "Medications", exact: true }).click();
  await page.getByRole("button", { name: "Add medication" }).click();
  await page.getByLabel("Medicine name").fill("Synthetic medication");
  await page.getByLabel("Strength").fill("5 mg");
  await page.getByLabel("Frequency").fill("Once daily");
  await page.getByLabel("Start date").fill("2026-02-01");
  await page.getByLabel("Medication status").selectOption("true");
  await page.getByRole("button", { name: "Save medication" }).click();
  await page.getByRole("button", { name: "Mark as previous" }).click();
  await expect(
    page.getByRole("button", { name: "Mark as current" }),
  ).toBeVisible();
  execFileSync(process.execPath, ["--import", "tsx", "provision-doctor.ts"], {
    cwd: path.resolve("backend"),
    env: {
      ...process.env,
      DOCTOR_NAME: "Synthetic clinician",
      DOCTOR_CLINIC: "Test clinic",
      DOCTOR_PHONE: doctor,
      DOCTOR_PASSWORD: password,
    },
  });
  const clinician = await browser.newPage();
  await clinician.goto("/");
  await clinician.getByLabel("Mobile number").fill(doctor);
  await clinician.getByLabel("Password", { exact: true }).fill(password);
  await clinician.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    clinician.getByText("Synthetic clinician", { exact: true }),
  ).toBeVisible();
  const login = await request.post("/api/v1/auth/login", {
    headers: { "x-client": "mobile" },
    data: { phone: doctor, password },
  });
  expect(login.ok()).toBeTruthy();
  const headers = {
    Authorization: "Bearer " + (await login.json()).access_token,
  };
  const grant = await request.post("/api/v1/consents", {
    headers,
    data: {
      health_id: id,
      purpose: "Synthetic review",
      categories: ["Lab report"],
      from: "2026-01-01",
      until: "2026-12-31",
      expiry: "2099-01-01",
    },
  });
  expect(grant.ok()).toBeTruthy();
  const grantId = (await grant.json()).id;
  const url = "/api/v1/consents/" + grantId + "/records";
  const excluded = await page.request.post("/api/v1/records", {
    data: {
      title: "Excluded category",
      provider: "Test clinic",
      category: "Prescription",
      attachment: {
        filename: "prescription.png",
        base64: png.toString("base64"),
      },
      date: "2026-01-01",
    },
  });
  expect(excluded.ok()).toBeTruthy();
  const prescriptionId = (await excluded.json()).id;
  await page.reload();
  await page.getByRole("button",{name:"Records",exact:true}).click();
  await page.getByLabel("Search records").fill("clinic");
  await page.getByLabel("Filter record category").selectOption("Prescription");
  await expect(page.getByText("Excluded category")).toBeVisible();
  await expect(page.getByText("Synthetic lab result")).toHaveCount(0);
  await page.getByLabel("Search records").fill("No match");
  await expect(page.getByText("No matching records.")).toBeVisible();
  await page.getByRole("button",{name:"Clear filters"}).click();
  await expect(page.getByText("Synthetic lab result")).toBeVisible();
  const outside = await page.request.post("/api/v1/records", {
    data: {
      title: "Outside date range",
      provider: "Test clinic",
      category: "Lab report",
      date: "2025-01-01",
    },
  });
  expect(outside.ok()).toBeTruthy();
  expect((await request.get("/api/v1/records", { headers })).status()).toBe(
    403,
  );
  const stranger = await request.post("/api/v1/auth/register", {
    headers: { "x-client": "mobile" },
    data: { phone: phone(), name: "Synthetic other patient", password },
  });
  const other = {
    Authorization: "Bearer " + (await stranger.json()).access_token,
  };
  expect(
    await (await request.get("/api/v1/records", { headers: other })).json(),
  ).toEqual([]);
  expect(
    (
      await request.post("/api/v1/consents/" + grantId + "/decision", {
        headers: other,
        data: { status: "Approved" },
      })
    ).status(),
  ).toBe(409);
  expect((await request.get(url, { headers })).status()).toBe(403);
  expect((await request.get("/api/v1/patients/me/profile",{headers})).status()).toBe(403);
  expect((await(await request.get("/api/v1/patients/me/profile",{headers:other})).json()).name).toBe("Synthetic other patient");
  await page.getByRole("button",{name:"Overview",exact:true}).click();
  await page.getByRole("button",{name:"Refresh dashboard"}).click();
  const pendingPanel=page.getByRole("heading",{name:"Pending access requests"}).locator("../..");
  await expect(pendingPanel.getByText("Synthetic review")).toBeVisible();
  await pendingPanel.getByRole("button",{name:"Review requests"}).click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("Approved", { exact: true })).toBeVisible();
  expect(
    (await (await request.get(url, { headers })).json()).map(
      (r: { title: string }) => r.title,
    ),
  ).toEqual(["Synthetic lab result"]);
  await clinician.getByRole("button", { name: "Refresh" }).click();
  await clinician
    .getByRole("button", { name: "View authorized records" })
    .click();
  await clinician.getByText("Synthetic lab result", { exact: true }).click();
  const downloaded = clinician.waitForEvent("download");
  await clinician.getByRole("link", { name: "Download report.png" }).click();
  expect((await downloaded).suggestedFilename()).toBe("report.png");
  const fileUrl = url + "/" + recordId + "/document";
  expect(await (await request.get(fileUrl, { headers })).body()).toEqual(png);
  expect(
    (
      await request.get(url + "/" + prescriptionId + "/document", { headers })
    ).status(),
  ).toBe(404);
  expect(
    (
      await request.get("/api/v1/records/" + recordId + "/document", {
        headers: other,
      })
    ).status(),
  ).toBe(404);
  expect(
    (
      await request.get("/api/v1/consents/" + grantId + "/medications", {
        headers,
      })
    ).status(),
  ).toBe(403);
  await page.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(page.getByText("Revoked", { exact: true })).toBeVisible();
  expect((await request.get(url, { headers })).status()).toBe(403);
  expect((await request.get(fileUrl, { headers })).status()).toBe(403);
  const medGrant = await request.post("/api/v1/consents", {
    headers,
    data: {
      health_id: id,
      purpose: "Medication review",
      categories: ["Medication"],
      from: "2026-01-01",
      until: "2026-12-31",
      expiry: "2099-01-01",
    },
  });
  const mid = (await medGrant.json()).id,
    medUrl = "/api/v1/consents/" + mid + "/medications";
  expect((await request.get(medUrl, { headers })).status()).toBe(403);
  await page.getByRole("button", { name: "Refresh" }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("Approved", { exact: true })).toBeVisible();
  await clinician.getByRole("button", { name: "Refresh" }).click();
  await clinician
    .getByRole("button", { name: "View authorized records" })
    .click();
  await expect(
    clinician.getByText("Synthetic medication · 5 mg"),
  ).toBeVisible();
  expect(await (await request.get(medUrl, { headers })).json()).toEqual([
    expect.objectContaining({ name: "Synthetic medication", active: false }),
  ]);
  expect(
    await (
      await request.get("/api/v1/consents/" + mid + "/records", { headers })
    ).json(),
  ).toEqual([]);
  await page.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(page.getByText("Revoked", { exact: true })).toHaveCount(2);
  expect((await request.get(medUrl, { headers })).status()).toBe(403);
  await expect(clinician.getByText("Synthetic medication · 5 mg")).toHaveCount(
    0,
    { timeout: 10000 },
  );
  await clinician.close();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByLabel("Mobile number").fill(patient);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Synthetic lab result")).toBeVisible();
});

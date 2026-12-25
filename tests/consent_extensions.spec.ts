import { test, expect } from "@playwright/test";
import { randomBytes, randomInt } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";

test("patient controls clinician access to allergies and conditions through the API", async ({
  page,
  request,
}) => {
  const emailConfig = await (await page.request.get("/api/v1/auth/email/config")).json();
  test.skip(emailConfig.required, "Run against an isolated local API without Gmail verification.");
  const password = randomBytes(16).toString("hex");
  const phone = () => String(randomInt(1000000000, 9999999999));
  const patientPhone = phone();
  const doctorPhone = phone();
  const registered = await page.request.post("/api/v1/auth/register", {
    data: { name: "Synthetic consent patient", phone: patientPhone, password },
  });
  expect(registered.status()).toBe(201);
  const patient = await (await page.request.get("/api/v1/me")).json();
  execFileSync(process.execPath, ["--import", "tsx", "provision-doctor.ts"], {
    cwd: path.resolve("backend"),
    env: {
      ...process.env,
      DOCTOR_PHONE: doctorPhone,
      DOCTOR_NAME: "Synthetic consent clinician",
      DOCTOR_CLINIC: "Synthetic clinic",
      DOCTOR_PASSWORD: password,
    },
  });
  const login = await request.post("/api/v1/auth/login", {
    headers: { "x-client": "mobile" },
    data: { phone: doctorPhone, password },
  });
  expect(login.status()).toBe(201);
  const headers = { Authorization: "Bearer " + (await login.json()).access_token };

  const profile = await page.request.post("/api/v1/patients/me/profile", {
    data: {
      name: "Synthetic consent patient",
      birth_date: null,
      blood_group: null,
      allergies: [{ name: "Synthetic pollen", reaction: "Sneezing", severity: "Mild" }],
    },
  });
  expect(profile.status()).toBe(201);
  const onset = new Date().toISOString().slice(0, 10);
  const created = await page.request.post("/api/v1/conditions", {
    data: { name: "Synthetic condition", onset_date: onset, note: "Synthetic only" },
  });
  expect(created.status()).toBe(201);
  const condition = await created.json();
  const resolved = await page.request.post(`/api/v1/conditions/${condition.id}/status`, {
    data: { status: "Resolved", resolved_date: onset },
  });
  expect(resolved.status()).toBe(201);

  const requestGrant = async (categories: string[]) => {
    const response = await request.post("/api/v1/consents", {
      headers,
      data: {
        health_id: patient.health_id,
        purpose: "Synthetic care review",
        categories,
        from: "2000-01-01",
        until: "2099-01-01",
        expiry: "2099-01-01",
      },
    });
    expect(response.status()).toBe(201);
    return (await response.json()).id as string;
  };
  const decide = (id: string, status: string) =>
    page.request.post(`/api/v1/consents/${id}/decision`, { data: { status } });

  const limited = await requestGrant(["Lab report"]);
  expect((await decide(limited, "Approved")).status()).toBe(201);
  expect((await request.get(`/api/v1/consents/${limited}/allergies`, { headers })).status()).toBe(403);
  expect((await request.get(`/api/v1/consents/${limited}/conditions`, { headers })).status()).toBe(403);
  expect((await decide(limited, "Revoked")).status()).toBe(201);

  const scoped = await requestGrant(["Allergy", "Condition"]);
  expect((await request.get(`/api/v1/consents/${scoped}/allergies`, { headers })).status()).toBe(403);
  expect((await decide(scoped, "Approved")).status()).toBe(201);
  const access = await request.get(`/api/v1/consents/${scoped}/access-status`, { headers });
  expect(access.status()).toBe(200);
  const allergies = await request.get(`/api/v1/consents/${scoped}/allergies`, { headers });
  const conditions = await request.get(`/api/v1/consents/${scoped}/conditions`, { headers });
  expect((await allergies.json())[0].name).toBe("Synthetic pollen");
  expect((await conditions.json())[0].status).toBe("Resolved");
  const history = await page.request.get("/api/v1/patients/me/access-history");
  const events = (await history.json()).events as { event: string }[];
  expect(events.map((entry) => entry.event)).toEqual(
    expect.arrayContaining(["Viewed allergies", "Viewed conditions"]),
  );
  expect((await request.get("/api/v1/patients/me/access-history", { headers })).status()).toBe(403);
  expect((await decide(scoped, "Revoked")).status()).toBe(201);
  expect((await request.get(`/api/v1/consents/${scoped}/conditions`, { headers })).status()).toBe(403);
  expect((await request.get(`/api/v1/consents/${scoped}/access-status`, { headers })).status()).toBe(403);

});

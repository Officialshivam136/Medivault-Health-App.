import { test, expect } from "@playwright/test";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";

test("only the author with current treatment scope may correct a record", async ({ page, request }) => {
  const root = "/api/v1/";
  test.skip((await (await request.get(root + "auth/email/config")).json()).required,
    "Use an isolated local API without outbound email.");
  const password = randomBytes(18).toString("hex");
  const phone = () => String(randomInt(1000000000, 9999999999));
  const patient = page.request;
  expect((await patient.post(root + "auth/register", {
    data: { phone: phone(), password, name: "Synthetic patient" },
  })).status()).toBe(201);
  const { health_id } = await (await patient.get(root + "me")).json();
  async function doctor() {
    const number = phone();
    execFileSync(process.execPath, ["--import", "tsx", "provision-doctor.ts"], {
      cwd: path.resolve("backend"),
      env: { ...process.env, DOCTOR_NAME: "Synthetic physician", DOCTOR_PHONE: number,
        DOCTOR_PASSWORD: password, DOCTOR_CLINIC: "Sample clinic", DOCTOR_REGISTRATION_NUMBER: randomUUID() },
    });
    const login = await request.post(root + "auth/login", {
      headers: { "x-client": "mobile" }, data: { phone: number, password },
    });
    return { Authorization: "Bearer " + (await login.json()).access_token };
  }
  const author = await doctor(), other = await doctor();
  async function approve(headers: typeof author, options = {}) {
    const result = await request.post(root + "consents", { headers, data: {
      health_id, purpose: "Synthetic review", categories: ["Consultation", "Prescription"],
      from: "2000-01-01", until: "2099-01-01", expiry: "2099-01-01", allow_treatment: true, ...options,
    } });
    const url = root + "consents/" + (await result.json()).id;
    expect((await patient.post(url + "/decision", { data: { status: "Approved" } })).status()).toBe(201);
    return url;
  }
  const treatment = await approve(author);
  const visit = { complaint: "Example", diagnosis: "Initial", notes: "", observations: "" };
  const created = await request.post(treatment + "/consultations", {
    headers: author, data: { ...visit, date: "2024-02-01", submission_id: randomUUID() },
  });
  const id = (await created.json()).id;
  const suffix = "/records/" + id + "/amendments";
  const data = { ...visit, category: "Consultation", diagnosis: "Correction",
    reason: "Fixed a transcription error", expected_revision: 1 };
  for (const [grant, headers, read, write] of [
    [await approve(other), other, 200, 404],
    [await approve(author, { allow_treatment: false }), author, 200, 403],
    [await approve(author, { from: "2025-01-01" }), author, 404, 403],
    [await approve(author, { categories: ["Lab report"], allow_treatment: false }), author, 404, 403],
  ] as const) {
    expect((await request.get(grant + suffix, { headers })).status()).toBe(read);
    expect((await request.post(grant + suffix, { headers, data })).status()).toBe(write);
  }
  const concurrent = await Promise.all(["First", "Second"].map(diagnosis =>
    request.post(treatment + suffix, { headers: author, data: { ...data, diagnosis } })));
  expect(concurrent.map(r => r.status()).sort()).toEqual([201, 409]);
  const history = await (await patient.get("/api/v1" + suffix)).json();
  expect(history).toHaveLength(1);
  expect(history[0].previous.clinical.diagnosis).toBe("Initial");
  const events = await (await patient.get(root + "patients/me/access-history")).json();
  expect(events.events.filter((event: { event: string }) => event.event === "Amended clinical record")).toHaveLength(1);
  const stranger = await request.post(root + "auth/register", {
    headers: { "x-client": "mobile" }, data: { phone: phone(), password, name: "Another patient" },
  });
  expect((await request.get("/api/v1" + suffix, {
    headers: { Authorization: "Bearer " + (await stranger.json()).access_token },
  })).status()).toBe(404);
});

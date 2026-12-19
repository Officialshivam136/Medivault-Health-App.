import { test } from "node:test";
import assert from "node:assert/strict";
import { consentStatus } from "./consent.mjs";
test("consent remains valid through its expiry date", () =>
  assert.equal(
    consentStatus({ status: "Approved", expiry: "2026-12-18" }, "2026-12-18"),
    "Approved",
  ));
test("expired requests cannot be approved", () =>
  assert.equal(
    consentStatus({ status: "Pending", expiry: "2026-12-17" }, "2026-12-18"),
    "Expired",
  ));
test("revocation survives expiry", () =>
  assert.equal(
    consentStatus({ status: "Revoked", expiry: "2026-12-17" }, "2026-12-18"),
    "Revoked",
  ));
import { permitted } from "./consent.mjs";
const grant = {
  doctor: "Sample doctor",
  purpose: "Review",
  categories: ["Consultation"],
  from: "2026-01-01",
  until: "2026-12-31",
  expiry: "2027-01-18",
  status: "Approved",
};
const record = { date: "2026-08-03", category: "Consultation" };
test("demo record selector requires clinician, purpose, date range, category and active grant", () => {
  const allowed = (
    extra = {},
    r = record,
    doctor = grant.doctor,
    purpose = grant.purpose,
  ) => permitted([{ ...grant, ...extra }], doctor, r, purpose, "2026-12-18");
  assert.equal(allowed(), true);
  for (const extra of [
    { status: "Revoked" },
    { status: "Pending" },
    { expiry: "2026-12-17" },
    { categories: [] },
    { from: "2026-12-01" },
    { until: "2026-01-01" },
  ])
    assert.equal(allowed(extra), false);
  assert.equal(allowed({}, record, "Other"), false);
  assert.equal(allowed({}, record, grant.doctor, "Other"), false);
});

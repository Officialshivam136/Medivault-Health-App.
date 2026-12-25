import assert from "node:assert/strict";
import test from "node:test";
import { validateProductionConfig } from "./production-config.js";

const valid = {
  NODE_ENV: "production",
  DATABASE_URL: "postgres://example.invalid/medivault",
  GMAIL_SMTP_USER: "sender@example.invalid",
  GMAIL_SMTP_APP_PASSWORD: "app-password-for-test-only",
  ADMIN_MFA_KEY: "a".repeat(32),
};

test("local development does not require production secrets", () => {
  assert.doesNotThrow(() => validateProductionConfig({ NODE_ENV: "development" }));
});

test("production rejects incomplete identity and database configuration", () => {
  assert.throws(() => validateProductionConfig({ NODE_ENV: "production" }), /DATABASE_URL/);
  assert.throws(() => validateProductionConfig({ ...valid, ADMIN_MFA_KEY: "short" }), /ADMIN_MFA_KEY/);
});

test("production rejects mock providers and partial credentials", () => {
  assert.throws(() => validateProductionConfig({ ...valid, PAYMENT_MODE: "mock" }), /Mock/);
  assert.throws(() => validateProductionConfig({ ...valid, IRP_MODE: "mock" }), /Mock/);
  assert.throws(() => validateProductionConfig({ ...valid, RAZORPAY_KEY_ID: "rzp_test_example" }), /Razorpay/);
  assert.throws(() => validateProductionConfig({ ...valid, IRP_MODE: "sandbox" }), /IRP token/);
});

test("complete production configuration passes", () => {
  assert.doesNotThrow(() => validateProductionConfig(valid));
});

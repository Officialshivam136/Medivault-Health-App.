import assert from "node:assert/strict";
import test from "node:test";
import { validateProductionConfig } from "./production-config.js";

const valid = {
  NODE_ENV: "production",
  PUBLIC_WEB_ORIGIN: "https://medivault.example.invalid",
  DATABASE_URL: "postgres://example.invalid/medivault?sslmode=verify-full",
  GMAIL_SMTP_USER: "sender@example.invalid",
  GMAIL_SMTP_APP_PASSWORD: "app-password-for-test-only",
  ADMIN_MFA_KEY: "a".repeat(32),
  DOCUMENT_KEY_HEX: "b".repeat(64),
  DOCUMENT_BUCKET: "synthetic-documents",
  AWS_REGION: "ap-south-1",
  CLAMD_HOST: "scanner.invalid",
};

test("local development does not require production secrets", () => {
  assert.doesNotThrow(() => validateProductionConfig({ NODE_ENV: "development" }));
});

test("production rejects incomplete identity and database configuration", () => {
  assert.throws(() => validateProductionConfig({ NODE_ENV: "production" }), /DATABASE_URL/);
  assert.throws(() => validateProductionConfig({ ...valid, ADMIN_MFA_KEY: "short" }), /ADMIN_MFA_KEY/);
});

test("production rejects mock providers and partial credentials", () => {
  assert.throws(() => validateProductionConfig({ ...valid, PUSH_PROVIDER: "local" }), /PUSH_PROVIDER/);
  assert.throws(() => validateProductionConfig({ ...valid, PUSH_PROVIDER: "fcm" }), /FIREBASE_PROJECT_ID/);
  assert.throws(() => validateProductionConfig({ ...valid, PAYMENT_MODE: "mock" }), /Mock/);
  assert.throws(() => validateProductionConfig({ ...valid, IRP_MODE: "mock" }), /Mock/);
  assert.throws(
    () => validateProductionConfig({ ...valid, RAZORPAY_KEY_ID: "rzp_test_example" }),
    /Razorpay/,
  );
  assert.throws(() => validateProductionConfig({ ...valid, IRP_MODE: "sandbox" }), /IRP token/);
});

test("complete production configuration passes", () => {
  assert.doesNotThrow(() => validateProductionConfig(valid));
  for (const url of ["http://example.org", "https://example.org/path", "https://user@example.org"])
    assert.throws(() => validateProductionConfig({ ...valid, PUBLIC_WEB_ORIGIN: url }), /PUBLIC_WEB_ORIGIN/);
  for (const url of [
    "postgres://db/mv",
    "postgres://db/mv?sslmode=disable",
    "postgres://db/mv?sslmode=verify-full&ssl=false",
  ])
    assert.throws(() => validateProductionConfig({ ...valid, DATABASE_URL: url }), /DATABASE_URL/);
  assert.throws(
    () =>
      validateProductionConfig({
        ...valid,
        RAZORPAY_KEY_ID: "rzp_test_bad",
        RAZORPAY_KEY_SECRET: "test",
        RAZORPAY_WEBHOOK_SECRET: "test",
      }),
    /live key/,
  );
});

test("production requires a private store, encryption key and scanner", () => {
  for (const name of ["DOCUMENT_KEY_HEX", "DOCUMENT_BUCKET", "AWS_REGION", "CLAMD_HOST"])
    assert.throws(() => validateProductionConfig({ ...valid, [name]: "" }), new RegExp(name));
  assert.throws(() => validateProductionConfig({ ...valid, DOCUMENT_KEY_HEX: "bad" }), /DOCUMENT_KEY_HEX/);
  assert.throws(() => validateProductionConfig({ ...valid, CLAMD_PORT: "65536" }), /CLAMD_PORT/);
});

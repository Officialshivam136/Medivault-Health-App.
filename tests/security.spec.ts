import { test, expect } from "@playwright/test";
import { randomBytes, randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";

test("profile export, review requests, browser origin and session revocation", async ({ page, request }) => {
  test.skip(!process.env.MV_TEST_DB_PASSWORD, "Run with npm run verify on a fresh synthetic database.");
  const phone = String(randomInt(1000000000, 9999999999)),
    password = randomBytes(18).toString("hex");
  const auth = { phone, password };
  const path = "/api/v1/patients/me/privacy";
  const signUp = await page.request.post("/api/v1/auth/register", {
    data: { ...auth, name: "Synthetic privacy patient" },
  });
  expect(signUp.status()).toBe(201);
  const authResponse = await request.post("/api/v1/auth/login", {
    headers: { "X-Client": "mobile" },
    data: auth,
  });
  const headers = { Authorization: "Bearer " + (await authResponse.json()).access_token };
  const before = await request.get("/api/v1/me", { headers });
  expect(before.status()).toBe(200);
  expect(before.headers()["cache-control"]).toContain("no-store");
  expect(before.headers()["x-request-id"]).toHaveLength(36);
  expect(
    (
      await page.request.post(path, {
        headers: { origin: "https://unknown.invalid" },
        data: { password, action: "export" },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await request.post(path, { headers, data: { password: password + "wrong", action: "export" } })
    ).status(),
  ).toBe(401);
  expect((await request.get("/api/v1/admin/deletion-requests", { headers })).status()).toBe(403);
  await page.goto("/");
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  const input = page.getByLabel("Current password");
  await input.fill(password);
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download wallet" }).click();
  const json = await readFile(await (await downloading).path(), "utf8");
  expect(JSON.parse(json).account.phone).toBe(phone);
  expect(json).not.toMatch(/password|mfa_secret|document_ref|access_token/);
  await input.fill(password);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Request account deletion" }).click();
  const cancel = page.getByRole("button", { name: "Withdraw deletion request" });
  await expect(cancel).toBeVisible();
  expect((await (await request.get(path, { headers })).json()).deletion_requested_at).toBeTruthy();
  await input.fill(password);
  await cancel.click();
  await expect(page.getByText("Request withdrawn.")).toBeVisible();
  expect((await (await request.get(path, { headers })).json()).deletion_requested_at).toBeNull();
  await input.fill(password);
  const revoked = page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === "POST");
  await page.getByRole("button", { name: "Sign out everywhere" }).click();
  expect((await revoked).status()).toBe(201);
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  expect((await request.get("/api/v1/me", { headers })).status()).toBe(401);
  expect((await page.request.get("/api/v1/me")).status()).toBe(401);
});

import { test, expect } from "@playwright/test";
test("patient can attach, find and retrieve a synthetic record after reload", async ({
  page,
}) => {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Add record", exact: true }).click();
  await page.getByLabel("Record title").fill("Sample annual review");
  await page.getByLabel("Doctor or provider").fill("Sample clinic");
  await page
    .locator("input[type=file]")
    .setInputFiles({
      name: "sample.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\nsynthetic test\n%%EOF"),
    });
  await page.getByRole("button", { name: "Save record" }).click();
  await page.getByRole("button", { name: "Records", exact: true }).click();
  await page.reload();
  await page.getByLabel("Search records").fill("annual review");
  await page.getByRole("button", { name: /Sample annual review/ }).click();
  await expect(page.getByRole("link", { name: "sample.pdf" })).toHaveAttribute(
    "download",
    "sample.pdf",
  );
});
test("patient can approve then revoke a request", async ({ page }) => {
  await page.goto("/demo#sharing");
  await page.getByRole("button", { name: "Approve access" }).click();
  await page.getByRole("button", { name: "Revoke access" }).click();
  await page.reload();
  await expect(page.getByText("Revoked", { exact: true })).toBeVisible();
  await expect(page.getByText(/Approved access for/)).toBeVisible();
});
test("mobile navigation and medication status changes work", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/demo");
  await expect(
    page.getByRole("heading", { name: "Health overview" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Medications", exact: true }).click();
  await page.getByRole("button", { name: /Vitamin D3/ }).click();
  await page.getByRole("button", { name: "Mark as previous" }).click();
  await expect(
    page
      .getByRole("heading", { name: "Previous medications" })
      .locator("../..")
      .getByText("Vitamin D3", { exact: false }),
  ).toBeVisible();
});
test("clinician request, patient approval, scoped viewing and withdrawal across tabs", async ({
  context,
  page,
}) => {
  await page.goto("/clinic");
  await page
    .getByRole("button", { name: "Request access", exact: true })
    .click();
  await page.getByLabel("Patient MediVault ID").fill("MV-8432-1096");
  await page.getByLabel("Clinical purpose").fill("Sample imaging review");
  await page.getByLabel("Imaging", { exact: true }).check();
  await page.getByLabel("Records from").fill("2026-12-01");
  await page.getByLabel("Records through").fill("2026-12-18");
  await page.getByLabel("Access expires").fill("2099-12-31");
  await page.getByRole("button", { name: "Send request" }).click();
  const patient = await context.newPage();
  await patient.goto("/demo#sharing");
  const request = patient
    .locator(".grant")
    .filter({ hasText: "Sample imaging review" });
  await request.getByRole("button", { name: "Approve access" }).click();
  await page.getByRole("button", { name: "View authorized records" }).click();
  await expect(
    page.getByRole("heading", { name: "Chest X-Ray" }),
  ).toBeVisible();
  await expect(page.getByText("Complete Blood Count")).toHaveCount(0);
  await request.getByRole("button", { name: "Revoke access" }).click();
  await expect(page.getByRole("heading", { name: "Chest X-Ray" })).toHaveCount(
    0,
  );
});


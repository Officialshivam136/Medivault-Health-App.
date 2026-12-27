import { expect, test, type APIRequestContext } from "@playwright/test";
import { randomBytes, randomInt, scryptSync } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";

const backend = createRequire(path.resolve("backend/package.json"));
const { Pool } = backend("pg");
const prefix = "/api/v1/";
const day = new Date().toISOString().slice(0, 10);
const post = async (c: APIRequestContext, route: string, data: object, code = 201) => {
  const r = await c.post(prefix + route, { data });
  expect(r.status(), route + " " + (r.ok() ? "" : await r.text())).toBe(code);
  return r.json();
};

test("patient family consent, reminder scheduling, report highlights and limited emergency access", async ({
  page,
  baseURL,
  playwright,
}) => {
  test.setTimeout(120000);
  if (
    !baseURL ||
    !["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname) ||
    process.env.DATABASE_URL ||
    process.env.NODE_ENV === "production"
  )
    throw Error("Only test the local API with embedded PostgreSQL.");
  const db = new Pool({
    host: "127.0.0.1",
    port: process.env.MV_TEST_DB_PASSWORD ? 55439 : 55432,
    user: "postgres",
    database: "postgres",
    password: process.env.MV_TEST_DB_PASSWORD || readFileSync("backend/.local/key", "utf8"),
  });
  const password = randomBytes(18).toString("hex");
  async function person() {
    const salt = randomBytes(16).toString("hex");
    return (
      await db.query(
        `insert into accounts(name,phone,password) values('Synthetic viewer',$1,$2) returning phone,id,health_id`,
        [
          String(randomInt(1000000000, 9999999999)),
          salt + ":" + scryptSync(password, salt, 64).toString("hex"),
        ],
      )
    ).rows[0];
  }
  const other = await playwright.request.newContext({ baseURL });
  const guest = await playwright.request.newContext({ baseURL });
  const p = page.request;
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  try {
    const a = await person(),
      b = await person();
    await post(p, "auth/login", { phone: a.phone, password });
    await post(other, "auth/login", { phone: b.phone, password });
    const med = await post(p, "medications", {
      name: "Synthetic medicine",
      strength: "Test",
      frequency: "Sample",
      active: true,
      start_date: day,
    });
    await post(other, "medications/" + med.id + "/reminders", { times: ["09:00"] }, 404);
    await post(p, "medications/" + med.id + "/reminders", { times: ["24:02"] }, 400);
    await page.goto("/");
    await button("हिन्दी").click();
    await expect(button("परिवार")).toBeVisible();
    await button("English").click();
    await button("Family").click();
    await page.getByLabel("Dependent name").fill("Sample child");
    await page.getByLabel("Relationship").fill("Child");
    await page.getByLabel("I am authorized").check();
    await button("Create profile").click();
    await button("Open profile").click();
    await page.getByLabel("Entry title").fill("Sample visit");
    await page.getByLabel("Entry date").fill(day);
    await button("Save entry").click();
    await expect(page.getByText("Sample visit", { exact: true })).toBeVisible();
    const [dep] = await (await p.get(prefix + "family")).json();
    expect((await other.get(prefix + "family/" + dep.id + "/records")).status()).toBe(404);
    const link = await post(other, "family", {
      type: "request",
      relationship: "Parent",
      health_id: a.health_id,
    });
    const route = "family/" + link.id;
    expect((await other.get(prefix + route + "/records")).status()).toBe(404);
    await post(other, route + "/decision", { action: "approve" }, 404);
    await page.reload();
    await button("Family").click();
    await button("Approve for 30 days").click();
    await expect(button("Revoke access")).toBeVisible();
    const shared = await (await other.get(prefix + route + "/records")).json();
    expect(shared).toEqual([expect.objectContaining({ title: "Synthetic medicine" })]);
    page.once("dialog", (d) => d.accept());
    await button("Revoke access").click();
    await expect(button("Revoke access")).toHaveCount(0);
    expect((await other.get(prefix + route + "/records")).status()).toBe(404);
    await button("Medications").click();
    await page.getByText("Daily reminders").click();
    await page.getByLabel("Reminder time").fill("09:00");
    await button("Add reminder").click();
    await expect(button("09:00 · Remove")).toBeVisible();
    const active = async () =>
      (
        await db.query(
          "select available_at from notifications where medication_id=$1 and retired_at is null",
          [med.id],
        )
      ).rows;
    expect((await active()).length).toBeGreaterThan(0);
    const times = await active();
    await post(p, "medications/" + med.id + "/reminders", { times: ["09:00", "09:00"] });
    expect(await active()).toHaveLength(times.length);
    await db.query(
      `update notifications set available_at=now()-interval '1 minute' where id in
      (select id from notifications where medication_id=$1 and retired_at is null limit 1)`,
      [med.id],
    );
    const inbox = async () => (await (await p.get(prefix + "notifications")).json()).items;
    expect(await inbox()).toContainEqual(expect.objectContaining({ target: "Medications" }));
    await post(p, "notifications/preferences", { reminders_enabled: false });
    expect(await inbox()).not.toContainEqual(expect.objectContaining({ target: "Medications" }));
    await post(p, "notifications/preferences", { reminders_enabled: true });
    await post(p, "medications/" + med.id + "/status", { active: false });
    expect(await active()).toHaveLength(0);
    await button("Overview").click();
    await button("Emergency QR").click();
    await page.getByLabel("Emergency contact").fill("Synthetic contact");
    await page.getByLabel("Anyone with this code").check();
    await button("Generate QR card").click();
    const linkNode = page.getByRole("link", { name: "Preview card" });
    await expect(linkNode).toBeVisible();
    const url = new URL((await linkNode.getAttribute("href"))!);
    const token = url.hash.slice(1);
    expect((await post(guest, "emergency/view", { token })).snapshot).toEqual({
      contact: "Synthetic contact",
    });
    const preview = await page.context().browser()!.newPage({ baseURL });
    try {
      await preview.goto(url.pathname + url.hash);
      await preview.getByRole("button", { name: "View shared details" }).click();
      await expect(preview.getByText("Synthetic contact", { exact: false })).toBeVisible();
    } finally {
      await preview.close();
    }
    await button("Revoke card").click();
    await expect(linkNode).toHaveCount(0);
    await post(guest, "emergency/view", { token }, 404);
    const { PDFDocument } = backend("pdf-lib");
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText("Findings: Synthetic sample text.");
    const add = (filename: string, base64: string) =>
      post(p, "records", {
        title: filename,
        category: "Lab report",
        provider: "Sample clinic",
        date: day,
        attachment: { filename, base64 },
      });
    const record = await add("test.pdf", await pdf.saveAsBase64());
    const summary = "records/" + record.id + "/summary";
    await post(other, summary, {}, 404);
    expect((await post(p, summary, {})).quotes.join(" ")).toContain("Synthetic sample");
    const png = await backend("sharp")(
      Buffer.from(
        '<svg width="900" height="160"><rect width="900" height="160" fill="white"/><text x="50" y="88" font-size="52" font-family="Arial">Synthetic sample report</text></svg>',
      ),
    )
      .png()
      .toBuffer();
    const photo = await add("test.png", png.toString("base64"));
    expect((await post(p, "records/" + photo.id + "/summary", {})).quotes.join(" ")).toMatch(/sample/i);
    await page.reload();
    await button("Records").click();
    await page.getByText("test.pdf", { exact: false }).first().click();
    await button("Summarize report").first().click();
    await expect(page.getByText("Report highlights", { exact: false })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await button("Overview").click();
    await button("Family").click();
    await expect(page.getByLabel("Dependent name")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    await Promise.all([other.dispose(), guest.dispose(), db.end()]);
  }
});

import { expect, test, type Page, type APIRequestContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { randomBytes, randomInt, scryptSync } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";

const backend = createRequire(path.resolve("backend/package.json"));
const { Pool } = backend("pg");
const { TOTP, Secret } = backend("otpauth");
const api = "/api/v1/";
const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const ist = (offset: number, time: string) => day(offset) + "T" + time + ":00+05:30";
const read = async (client: APIRequestContext, url: string) => {
  const response = await client.get(api + url);
  expect(response.status(), url).toBe(200);
  return response.json();
};
const post = async (client: APIRequestContext, url: string, data: object, status = 201) => {
  const response = await client.post(api + url, { data });
  expect(response.status(), url + " " + (response.ok() ? "" : await response.text())).toBe(status);
  return response.json();
};

test("patients book, reschedule and follow up with a verified doctor through the live calendar and inbox", async ({
  page, browser, playwright, baseURL,
}) => {
  test.setTimeout(120000);
  if (process.env.DATABASE_URL || process.env.NODE_ENV === "production" ||
      !baseURL || !["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname))
    throw Error("Use the embedded local development database for appointments.");
  const db = new Pool({
    host: "127.0.0.1", port: process.env.MV_TEST_DB_PASSWORD ? 55439 : 55432, database: "postgres", user: "postgres",
    password: process.env.MV_TEST_DB_PASSWORD || readFileSync("backend/.local/key", "utf8"),
  });
  // Seed synthetic users directly so this workflow never sends a verification email.
  const tag = randomBytes(4).toString("hex");
  const password = randomBytes(20).toString("hex");
  async function person(role: string, verified = false) {
    const salt = randomBytes(12).toString("hex");
    return (await db.query(
      `insert into accounts(name,phone,password,role,verified,clinic,registration_number)
       values($1,$2,$3,$4,$5,$6,$7) returning id,phone,name,health_id`,
      [role + " " + tag, String(randomInt(1000000000, 9999999999)),
        salt + ":" + scryptSync(password, salt, 64).toString("hex"), role, verified,
        verified ? "Synthetic clinic " + tag : null, verified ? tag : null],
    )).rows[0];
  }
  const patient = await person("patient"), doctor = await person("doctor", true);
  const clinician = await browser.newPage({ baseURL });
  const other = await playwright.request.newContext({ baseURL });
  const applicant = await playwright.request.newContext({ baseURL });
  const admin = await playwright.request.newContext({ baseURL });
  const p = page.request, d = clinician.request;
  async function login(view: Page, phone: string) {
    await view.goto("/");
    await view.getByLabel("Mobile number").fill(phone);
    await view.getByLabel("Password", { exact: true }).fill(password);
    await view.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(view.getByRole("button", { name: "Sign out" })).toBeVisible();
  }
  const button = (view: Page, name: string) => view.getByRole("button", { name, exact: true });
  const notices = (view: Page) => view.getByRole("button", { name: /^Notifications,/ });
  try {
    await login(clinician, doctor.phone);
    await login(page, patient.phone);
    await post(other, "auth/login", { phone: (await person("patient")).phone, password });
    await post(applicant, "auth/login", { phone: (await person("doctor")).phone, password });
    expect((await applicant.get(api + "appointments")).status()).toBe(403);
    expect((await applicant.get(api + "notifications")).status()).toBe(403);
    const availability = { starts_at: ist(6, "09:00"), count: 4 };
    await post(applicant, "appointments/slots", availability, 403);
    await post(p, "appointments/slots", availability, 403);
    await post(d, "appointments/slots", { starts_at: ist(-1, "12:00") }, 400);
    await post(d, "appointments/slots", { starts_at: ist(6, "11:07") }, 400);
    await button(clinician, "Appointments").click();
    await clinician.getByLabel("Visit date").fill(day(6));
    await clinician.getByLabel("Start time (IST)").fill("09:00");
    await clinician.getByLabel("Consecutive 30-minute slots").selectOption("4");
    await button(clinician, "Publish slots").click();
    await expect(clinician.getByText("Open slots · 4")).toBeVisible();
    await post(d, "appointments/slots", availability, 409);
    const slots = (await read(d, "appointments")).slots;
    expect(slots).toHaveLength(4);
    await button(page, "Book a visit").click();
    const search = page.getByPlaceholder("Name, specialty, city or clinic");
    await search.fill("no-match-"+tag);
    await expect(page.getByText("No matches. Try a different name, specialty or city.")).toBeVisible();
    await search.fill(doctor.name);
    await expect(page.getByLabel("Doctor and clinic").locator("option")).toHaveCount(1);
    await search.clear();
    await page.getByLabel("Doctor and clinic").selectOption(doctor.id + "/individual");
    const times = page.locator(".visit-times button");
    await expect(times).toHaveCount(4);
    await times.first().click();
    await button(page, "Confirm booking").click();
    await expect(page.getByText("Confirmed", { exact: true })).toBeVisible();
    await expect(page.getByText(doctor.name, { exact: true })).toBeVisible();
    const first = (await read(p, "appointments")).appointments[0];
    await post(other, "appointments", { slot_id: slots[0].id }, 409);
    await post(other, "appointments/" + first.id + "/cancel", {}, 404);
    expect((await read(other, "appointments")).appointments).toEqual([]);
    expect((await read(other, "notifications")).items).toEqual([]);
    await post(d, "appointments/" + first.id + "/complete", {}, 409);
    await post(d, "appointments/slots/" + slots[0].id + "/withdraw", {}, 409);
    expect(await read(d, "consents")).toHaveLength(0);
    await post(d, "appointments", { slot_id: slots[1].id }, 403);
    await button(page, "Reschedule").click();
    await times.first().click();
    await button(page, "Confirm new time").click();
    await expect(page.getByRole("status")).toContainText("Rescheduled for");
    const second = (await read(p, "appointments")).appointments[0];
    expect(second.id).not.toBe(first.id);
    const reminders = await db.query(
      "select reminder_for from notifications where recipient=$1 and retired_at is null and reminder_for is not null",
      [patient.id]);
    expect(reminders.rows).toEqual([{ reminder_for: second.id }]);
    await button(clinician, "Refresh schedule").click();
    await expect(clinician.getByText(patient.name, { exact: true })).toBeVisible();
    await notices(clinician).click();
    await expect(clinician.getByText("Appointment rescheduled", { exact: true })).toBeVisible();
    await button(clinician, "Mark all read").click();
    await expect(button(clinician, "Unread (0)")).toBeVisible();
    await button(clinician, "Close notifications").click();
    await button(clinician, "Request record access").click();
    await expect(clinician.getByLabel("Patient health ID")).toHaveValue(patient.health_id);
    await clinician.getByLabel("Clinical purpose").fill("Synthetic review");
    await clinician.getByLabel("Consultation", { exact: true }).check();
    await clinician.getByLabel("Request permission to record").check();
    await clinician.getByLabel("Records from").fill(day(-3));
    await clinician.getByLabel("Records through").fill(day(20));
    await clinician.getByLabel("Access expires").fill(day(30));
    await button(clinician, "Send request").click();
    await expect(clinician.getByText("Pending", { exact: true })).toBeVisible();
    await notices(page).click();
    const incoming = page.locator(".inbox-item").filter({ hasText: "Access requested" });
    await incoming.getByRole("button", { name: "Open sharing" }).click();
    await button(page, "Approve").click();
    await expect(page.getByText("Approved", { exact: true })).toBeVisible();
    await button(clinician, "Refresh").click();
    await button(clinician, "Start consultation").click();
    await clinician.getByLabel("Consultation date").fill(day(-1));
    await clinician.getByLabel("Chief complaint").fill("Synthetic visit");
    await clinician.getByLabel("Diagnosis", { exact: true }).fill("Example");
    await clinician.getByLabel("Follow-up date (optional)").fill(day(6));
    const submitted = clinician.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/consultations"));
    await button(clinician, "Complete consultation").click();
    await expect(clinician.getByText("Consultation saved to the patient wallet.")).toBeVisible();
    const request = await submitted;
    await post(d, request.url().split(api)[1], request.postDataJSON());
    expect((await read(p, "appointments")).follow_ups).toHaveLength(1);
    expect((await read(p, "notifications")).items.filter((n:{kind:string}) => n.kind === "Follow-up recommended")).toHaveLength(1);
    await button(page, "Overview").click();
    await expect(page.getByText("Next visit", { exact: true })).toBeVisible();
    await expect(page.getByText("Follow-up", { exact: true })).toBeVisible();
    await notices(page).click();
    await page.locator(".inbox-item").filter({ hasText: "Follow-up recommended" })
      .getByRole("button", { name: "Open appointments" }).click();
    const follow = (await read(p, "appointments")).follow_ups[0];
    expect(follow.consultation_id).toBeTruthy();
    await post(other, "follow-ups/" + follow.id + "/status", { status: "Done" }, 404);
    await button(page, "Book follow-up").click();
    await times.first().click();
    await button(page, "Confirm booking").click();
    await expect(page.getByText("Follow-up", { exact: true })).toBeVisible();
    const followVisit = page.locator(".visit-card").filter({ hasText: "Follow-up" });
    await followVisit.getByRole("button", { name: "Reschedule" }).click();
    await expect(page.getByRole("heading", { name: "Reschedule visit" })).toBeVisible();
    await followVisit.getByRole("button", { name: "Cancel visit" }).click();
    await button(page, "Confirm cancellation").click();
    await expect(page.getByRole("heading", { name: "Book a visit" })).toBeVisible();
    await expect(button(page, "Book follow-up")).toBeVisible();
    expect((await read(p, "appointments")).follow_ups[0].status).toBe("Open");
    await button(page, "Mark done").click();
    await expect(button(page, "Book follow-up")).toHaveCount(0);
    await page.getByLabel("Remind me on (IST)").fill(day(5) + "T13:00");
    await button(page, "Add reminder").click();
    await expect(page.getByText("Personal reminder", { exact: true })).toBeVisible();
    await button(page, "Dismiss").click();
    await expect(page.getByText("Personal reminder", { exact: true })).toHaveCount(0);
    const due = await post(p, "follow-ups", { due_at: new Date(Date.now() + 4000).toISOString() });
    const alerts = async () => (await read(p, "notifications")).items.filter((n: {kind:string}) => n.kind === "Follow-up reminder");
    expect(await alerts()).toHaveLength(0);
    await expect.poll(async () => (await alerts()).length, { timeout: 12000 }).toBe(1);
    const alert = (await alerts())[0];
    await post(other, "notifications/" + alert.id + "/read", {}, 404);
    await notices(page).click();
    const reminder = page.locator(".inbox-item").filter({ hasText: "Follow-up reminder" });
    await expect(reminder).toHaveCount(1);
    await page.getByLabel("Show appointment and follow-up reminders").uncheck();
    await expect(reminder).toHaveCount(0);
    await page.getByLabel("Show appointment and follow-up reminders").check();
    await reminder.getByRole("button", { name: "Mark read" }).click();
    await expect(reminder).toHaveAttribute("data-unread", "false");
    await button(page, "Mark all read").click();
    await button(page, "Unread (0)").click();
    await expect(page.getByText("You’re all caught up.")).toBeVisible();
    await button(page, "Close notifications").click();
    await page.reload();
    await expect(notices(page)).toHaveAccessibleName("Notifications, 0 unread");
    await post(p, "follow-ups/" + due.id + "/status", { status: "Done" });
    await post(d, "appointments/" + second.id + "/cancel", {});
    const outcome = await Promise.all([p, other].map(client => client.post(api + "appointments", {
      data: { slot_id: slots[2].id },
    })));
    expect(outcome.map(v => v.status()).sort()).toEqual([201, 409]);
    const winning = await outcome.find(v => v.status() === 201)!.json();
    await post(d, "appointments/" + winning.id + "/cancel", {});
    await post(d, "appointments/slots/" + slots[3].id + "/withdraw", {});
    expect((await read(p, "appointments")).slots.some((s:{id:string}) => s.id === slots[3].id)).toBeFalsy();
    const past = (await db.query(
      `with slot as (
        insert into appointment_slots(doctor,clinic,starts_at) values($1,'Synthetic',$3) returning *
      ) insert into appointments(slot_id,patient,doctor,starts_at)
        select id,$2,doctor,starts_at from slot returning id`, [doctor.id, patient.id, ist(-1, "11:00")],
    )).rows[0];
    await post(p, "appointments/" + past.id + "/complete", {}, 403);
    await post(d, "appointments/" + past.id + "/complete", {});
    await post(d, "appointments/" + past.id + "/complete", {}, 409);
    expect((await read(p, "appointments")).appointments.find((v:{id:string}) => v.id === past.id).status).toBe("Completed");
    expect((await read(p, "notifications?unread=1")).items[0].kind).toBe("Visit completed");
    // A removed membership must free the doctor's time, cancel bookings and reopen linked follow-ups.
    const phone = String(randomInt(1000000000, 9999999999)), secret = new Secret({ size: 20 }).base32;
    execFileSync(process.execPath, ["--import", "tsx", "provision-admin.ts"], {
      cwd: path.resolve("backend"),
      env: { ...process.env, ADMIN_NAME: "Schedule test " + tag, ADMIN_PHONE: phone,
        ADMIN_PASSWORD: password, ADMIN_TOTP_SECRET: secret },
    });
    await post(admin, "auth/login", { phone, password, code: new TOTP({ secret }).generate() });
    const clinic = await post(admin, "admin/organizations", { name: "Schedule test " + tag, city: "Delhi" });
    const members = "admin/organizations/" + clinic.id + "/memberships";
    const member = await post(admin, members, { doctor_id: doctor.id });
    const start = ist(9, "13:00");
    const clinicSlots = await post(d, "appointments/slots", { starts_at: start, membership_id: member.id, count: 2 });
    const linked = await post(p, "follow-ups", { due_at: start });
    const booked = await post(p, "appointments", { slot_id: clinicSlots[0].id, follow_up_id: linked.id });
    await post(admin, members + "/" + member.id + "/remove", {});
    const after = await read(p, "appointments");
    expect(after.appointments.find((v:{id:string}) => v.id === booked.id).status).toBe("Cancelled");
    expect(after.follow_ups.find((v:{id:string}) => v.id === linked.id).status).toBe("Open");
    expect(after.slots.some((s:{membership_id:string}) => s.membership_id === member.id)).toBeFalsy();
    expect((await read(p, "notifications?unread=1")).items[0].kind).toBe("Appointment cancelled");
    await post(p, "appointments", { slot_id: clinicSlots[1].id }, 409);
    await post(d, "appointments/slots", { starts_at: start, membership_id: member.id }, 403);
    await post(d, "appointments/slots", { starts_at: start, count: 2 });
    await post(admin, "auth/logout", {});
    // A page boundary can fall between notifications with the exact same delivery timestamp.
    await db.query(`insert into notifications(recipient,kind,message,target)
      select $1,'Synthetic','Inbox page ' || i,'Appointments' from generate_series(1,33) i`, [patient.id]);
    const recent = await read(p, "notifications");
    expect(recent.items).toHaveLength(30);
    const earlier = await read(p, "notifications?before=" + recent.next_cursor);
    expect(earlier.items.filter((n:{kind:string}) => n.kind === "Synthetic")).toHaveLength(3);
    expect((await read(other, "notifications?before=" + recent.next_cursor)).items).toHaveLength(0);
    await page.setViewportSize({ width: 375, height: 760 });
    await button(page, "Visits").click();
    await expect(page.getByRole("heading", { name: "Book a visit" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  } finally {
    await db.query("update appointment_slots set withdrawn_at=now() where doctor=$1 and withdrawn_at is null", [doctor.id]);
    await db.end();
    await Promise.all([clinician.close(), other.dispose(), applicant.dispose(), admin.dispose()]);
  }
});

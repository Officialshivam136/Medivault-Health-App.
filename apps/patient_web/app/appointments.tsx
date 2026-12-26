"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, BellRing, CalendarCheck, CalendarDays, CalendarPlus, Clock3, MapPin, RefreshCw } from "lucide-react";
import { api } from "../lib/live-api";

type Slot = {
  id: string; doctor_id: string; doctor: string; clinic: string; starts_at: string;
  membership_id: string | null; specialization?: string; city?: string;
};
type Visit = Slot & {
  status: "Booked" | "Completed" | "Cancelled" | "Rescheduled";
  patient?: string; health_id?: string; follow_up_id?: string;
};
type FollowUp = {
  id: string; doctor_id: string | null; doctor: string | null; due_at: string;
  status: "Open" | "Booked" | "Dismissed" | "Done";
};
type Schedule = { appointments: Visit[]; slots: Slot[]; follow_ups: FollowUp[] };
type Membership = { id: string; name: string; city: string };
const dateKey = (value: string) => new Date(value).toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
const day = (value: string) => new Date(value).toLocaleDateString("en-IN", {
  timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", year: "numeric",
});
const time = (value: string) => new Date(value).toLocaleTimeString("en-IN", {
  timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true,
});
const when = (value: string) => day(value) + " · " + time(value);
const practice = (slot: Slot) => slot.doctor_id + "/" + (slot.membership_id ?? "individual");
const today = () => dateKey(new Date().toISOString());
const upcoming = (schedule: Schedule) => schedule.appointments.filter(v => v.status === "Booked");

export function VisitPreview({ open }: { open: () => void }) {
  const [next, setNext] = useState<Schedule>();
  useEffect(() => {
    let active = true;
    api("appointments?summary=1").then(s => { if (active) setNext(s); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const visit = next && upcoming(next)[0], follow = next?.follow_ups[0];
  if (!visit && !follow) return null;
  return (
    <button className="visit-preview panel" onClick={open}>
      <span className="iconbox teal"><CalendarCheck size={20} /></span>
      <span>
        {visit && <span><b>Next visit</b> · {visit.doctor} · {when(visit.starts_at)} IST</span>}
        {follow && <span><b>Follow-up</b> · {follow.doctor || "Personal reminder"} · {when(follow.due_at)} IST</span>}
      </span>
      <ArrowRight size={18} />
    </button>
  );
}

type Intent = { visit?: Visit; follow?: FollowUp };
type Change = (path: string, data: object, message: string) => Promise<boolean>;

function Booking({ slots, intent, change, reset, busy }: {
  slots: Slot[]; intent: Intent; change: Change; reset: () => void; busy: boolean;
}) {
  const { visit, follow } = intent;
  const [doctor, setDoctor] = useState("");
  const [date, setDate] = useState("");
  const [chosen, setChosen] = useState("");
  const [search,filter]=useState("");
  const matching = slots.filter(s => search.toLowerCase().trim().split(/\s+/).every(w=>[s.doctor,s.clinic,s.city,s.specialization].join(" ").toLowerCase().includes(w)) && (!visit || practice(s) === practice(visit)) &&
    (!follow?.doctor_id || s.doctor_id === follow.doctor_id));
  const doctors = Array.from(new Map(matching.map(s => [practice(s), s])).values());
  const selected = doctors.find(s => practice(s) === doctor) ?? doctors[0];
  const available = matching.filter(s => selected && practice(s) === practice(selected));
  const dates = [...new Set(available.map(s => dateKey(s.starts_at)))];
  const selectedDate = dates.includes(date) ? date : dates[0];
  const times = available.filter(s => dateKey(s.starts_at) === selectedDate);
  const choice = times.find(s => s.id === chosen);
  async function book() {
    if (!choice) return;
    const saved = await change(visit ? "appointments/" + visit.id + "/reschedule" : "appointments",
      { slot_id: choice.id, follow_up_id: follow?.id },
      (visit ? "Rescheduled for " : "Booked for ") + when(choice.starts_at) + " IST.");
    if (saved) { setChosen(""); reset(); }
  }
  return (
    <section className="panel visit-panel">
      <h2><CalendarPlus size={20} />{visit ? "Reschedule visit" : follow ? "Book follow-up" : "Book a visit"}</h2>
      {visit && <p>Current visit · {when(visit.starts_at)}</p>}
      {follow && <p>Follow-up due · {when(follow.due_at)}</p>}
      {!visit && <label>Find a doctor
        <input type="search" placeholder="Name, specialty, city or clinic" value={search}
          onChange={e=>{filter(e.target.value);setChosen("");setDate("");setDoctor("");}}/>
        <small>{doctors.length} matching practices with availability</small>
      </label>}
      {selected ? (
        <>
          <label>Doctor and clinic
            <select value={practice(selected)} onChange={e => {
              setDoctor(e.target.value); setDate(""); setChosen("");
            }}>
              {doctors.map(s => (
                <option key={practice(s)} value={practice(s)}>
                  {s.doctor}{s.specialization ? " · " + s.specialization : ""} · {s.clinic}
                </option>
              ))}
            </select>
          </label>
          <label>Available date
            <select value={selectedDate} onChange={e => { setDate(e.target.value); setChosen(""); }}>
              {dates.map(d => <option key={d} value={d}>{day(d + "T12:00:00+05:30")}</option>)}
            </select>
          </label>
          <h3>Choose a time · IST</h3>
          <div className="visit-times">
            {times.map(s => <button key={s.id} aria-pressed={chosen === s.id} onClick={() => setChosen(s.id)}>
              {time(s.starts_at)}
            </button>)}
          </div>
          <p>30 minutes at {selected.clinic}. The doctor sees your name and Health ID. Sharing records requires separate approval.</p>
          <button className="primary" disabled={!choice || busy} onClick={book}>
            {visit ? "Confirm new time" : "Confirm booking"}
          </button>
        </>
      ) : <p>{search ? "No matches. Try a different name, specialty or city." : visit || follow?.doctor_id ? "This doctor has no other available times." :
        "No times are available yet. Verified doctors publish their availability here."}</p>}
      {(visit || follow) && <button className="textbtn" onClick={reset}>Back to all slots</button>}
    </section>
  );
}

function Availability({ memberships, change, slots, busy }: {
  memberships: Membership[]; slots: Slot[]; change: Change; busy: boolean;
}) {
  async function publish(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    await change("appointments/slots", {
      starts_at: form.get("date") + "T" + form.get("time") + ":00+05:30",
      count: Number(form.get("count")), membership_id: form.get("membership") || undefined,
    }, "Availability published. Patients can book these times now.");
  }
  return (
    <section className="panel visit-panel">
      <h2><Clock3 size={20} />Publish availability</h2>
      <form onSubmit={publish}>
        <label>Practice
          <select name="membership">
            <option value="">Individual practice</option>
            {memberships.map(m => <option key={m.id} value={m.id}>{m.name} · {m.city}</option>)}
          </select>
        </label>
        <div className="visit-fields">
          <label>Visit date<input type="date" required name="date" min={today()} /></label>
          <label>Start time (IST)<input type="time" name="time" step={1800} required /></label>
        </div>
        <label>Consecutive 30-minute slots
          <select name="count">{Array.from({ length: 16 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select>
        </label>
        <button disabled={busy} className="primary">Publish slots</button>
      </form>
      <h3>Open slots · {slots.length}</h3>
      {slots.length === 0 && <p>No open slots.</p>}
      {slots.map(s => (
        <div className="open-slot" key={s.id}>
          <span>{when(s.starts_at)}<small>{s.clinic}</small></span>
          <button className="textbtn" disabled={busy}
            onClick={() => change("appointments/slots/" + s.id + "/withdraw", {}, "Slot withdrawn.")}>Withdraw</button>
        </div>
      ))}
    </section>
  );
}

export function Appointments({ doctor, memberships, requestAccess, changed }: {
  doctor: boolean; memberships: Membership[];
  requestAccess: (health: string, membership: string | null) => void;
  changed: () => void;
}) {
  const [schedule, setSchedule] = useState<Schedule>();
  const [asOf, setAsOf] = useState(0);
  const [intent, setIntent] = useState<Intent>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [cancelling, cancel] = useState("");
  const booking = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const index = ++generation.current;
    try {
      const result = await api("appointments");
      if (index === generation.current) {
        setSchedule(result);
        setAsOf(Date.now());
      }
    } catch (e) {
      if (index === generation.current) setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void Promise.resolve().then(refresh);
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 30000);
    return () => clearInterval(timer);
  }, [refresh]);
  const change: Change = async (path, data, success) => {
    setBusy(true); setMessage(""); setError("");
    try {
      await api(path, data);
      setMessage(success);
      cancel("");
      changed();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      await refresh();
      setBusy(false);
    }
  };
  function choose(next: Intent) {
    setIntent(next); setError(""); setMessage("");
    booking.current?.scrollIntoView({ block: "start" });
  }
  async function remind(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const due = new FormData(form).get("due");
    if (await change("follow-ups", { due_at: due + ":00+05:30" }, "Follow-up reminder saved."))
      form.reset();
  }
  const visits = schedule ? upcoming(schedule) : [];
  const past = schedule?.appointments.filter(v => v.status !== "Booked") ?? [];
  const followUps = schedule?.follow_ups.filter(f => f.status === "Open") ?? [];
  const activeIntent: Intent = (intent.visit && !visits.some(v => v.id === intent.visit?.id && Date.parse(v.starts_at) > asOf))
    || (intent.follow && !followUps.some(f => f.id === intent.follow?.id)) ? {} : intent;
  const resolved = schedule?.follow_ups.filter(f => ["Done","Dismissed"].includes(f.status)) ?? [];
  return (
    <div className="visit-workspace">
      <div className="visit-toolbar">
        <span>All times in India Standard Time (IST)</span>
        <button className="textbtn" onClick={() => { setMessage(""); setError(""); void refresh(); }}>
          <RefreshCw size={15} />Refresh schedule
        </button>
      </div>
      {message && <p role="status" className="visit-feedback">{message}</p>}
      {error && <p role="alert" className="visit-feedback">{error}</p>}
      {!schedule && !error && <p role="status">Loading appointments…</p>}
      {schedule && (
        <div className="visit-layout">
          <div className="visit-column">
            <section className="panel visit-panel">
              <h2><CalendarDays size={20} />Upcoming visits <small>{visits.length}</small></h2>
              {!visits.length && <p>No visits booked. {doctor ? "Publish slots for patients to choose from." : "Choose a doctor and an available time to get started."}</p>}
              {visits.map(v => {
                const future = Date.parse(v.starts_at) > asOf;
                return (
                  <article className="visit-card" key={v.id}>
                    <div className="visit-title"><b>{doctor ? v.patient : v.doctor}</b>
                      <span className="chip teal">{v.follow_up_id ? "Follow-up" : "Confirmed"}</span></div>
                    <strong>{when(v.starts_at)}</strong>
                    <p><MapPin size={15} />{v.clinic}</p>
                    <div className="btnrow">
                      {doctor && v.health_id && <button className="secondary"
                        onClick={() => requestAccess(v.health_id!, v.membership_id)}>Request record access</button>}
                      {!doctor && future && <button className="secondary" onClick={() => choose({ visit: v })}>Reschedule</button>}
                      {future && cancelling !== v.id && <button className="textbtn" onClick={() => cancel(v.id)}>Cancel visit</button>}
                      {!future && doctor && <button className="primary" disabled={busy}
                        onClick={() => change("appointments/" + v.id + "/complete", {}, "Visit completed.")}>Complete visit</button>}
                    </div>
                    {cancelling === v.id && (
                      <div className="visit-confirm">
                        <p>Cancel this visit? {doctor ? "This time will be withdrawn." : "The slot will become available again."}</p>
                        <div className="btnrow">
                          <button className="secondary" disabled={busy} onClick={() =>
                            change("appointments/" + v.id + "/cancel", {}, "Appointment cancelled.")}>Confirm cancellation</button>
                          <button className="textbtn" onClick={() => cancel("")}>Keep visit</button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </section>
            {!doctor && <section className="panel visit-panel">
              <h2><BellRing size={20} />Follow-up reminders</h2>
              {followUps.map(f => (
                <article className="visit-card" key={f.id}>
                  <div className="visit-title"><b>{f.doctor || "Personal reminder"}</b>
                    <span className="chip amber">{Date.parse(f.due_at) <= asOf ? "Due" : "Scheduled"}</span></div>
                  <strong>{when(f.due_at)}</strong>
                  <div className="btnrow">
                    <button className="secondary" onClick={() => choose({ follow: f })}>Book follow-up</button>
                    {(["Done", "Dismissed"] as const).map(status => (
                      <button className="textbtn" key={status} disabled={busy} onClick={async () => {
                        if (await change("follow-ups/" + f.id + "/status", { status }, "Follow-up updated.") &&
                            f.id === intent.follow?.id) setIntent({});
                      }}>{status === "Done" ? "Mark done" : "Dismiss"}</button>
                    ))}
                  </div>
                </article>
              ))}
              <form onSubmit={remind}>
                <label>Remind me on (IST)<input type="datetime-local" name="due" min={today() + "T00:00"} required /></label>
                <button className="secondary" disabled={busy}>Add reminder</button>
                <small>Alerts appear in Notifications when reminders are enabled.</small>
              </form>
            </section>}
            {(past.length + resolved.length > 0) && <details className="panel visit-panel">
              <summary>Visit and reminder history</summary>
              {past.map(v => <p key={v.id}>{v.status} · {doctor ? v.patient : v.doctor} · {when(v.starts_at)}</p>)}
              {resolved.map(f => <p key={f.id}>{f.status} · {f.doctor || "Personal reminder"} · {when(f.due_at)}</p>)}
            </details>}
          </div>
          <div ref={booking}>
            {doctor ? <Availability memberships={memberships} change={change} slots={schedule.slots} busy={busy} />
              : <Booking key={activeIntent.visit?.id || activeIntent.follow?.id || "new"} intent={activeIntent} change={change}
                  slots={schedule.slots} busy={busy} reset={() => setIntent({})} />}
          </div>
        </div>
      )}
    </div>
  );
}

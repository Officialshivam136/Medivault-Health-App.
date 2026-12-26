"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pill, UsersRound, ArrowRight, Bell, CalendarDays, CheckCheck, FileText, ShieldCheck, X } from "lucide-react";
import { api } from "../lib/live-api";

type Notice = {
  id: string;
  kind: string;
  message: string;
  target: "Medications" | "Family" | "Appointments" | "Records" | "Sharing";
  available_at: string;
  read_at: string | null;
};
type Feed = {
  items: Notice[];
  next_cursor: string | null;
  unread_count: number;
  reminders_enabled: boolean;
};
const icons = { Family:UsersRound, Medications:Pill, Appointments: CalendarDays, Sharing: ShieldCheck, Records: FileText };

export function NotificationCentre({ patient, version, navigate }: {
  patient: boolean; version: number; navigate: (section: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [feed, setFeed] = useState<Feed>();
  const [unread, setUnread] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const load = useCallback(async (before?: string) => {
    const current = ++sequence.current;
    const query = new URLSearchParams();
    if (unread) query.set("unread", "1");
    if (before) query.set("before", before);
    try {
      const page: Feed = await api("notifications?" + query);
      if (current !== sequence.current) return;
      setFeed(previous => before && previous ? { ...page, items: [...previous.items, ...page.items] } : page);
      setError("");
    } catch (e) {
      if (current === sequence.current) setError((e as Error).message);
    }
  }, [unread]);
  useEffect(() => {
    void Promise.resolve().then(() => load());
    const poll = () => {
      if (!document.hidden && (!dialog.current?.open || dialog.current.scrollTop === 0)) void load();
    };
    const timer = setInterval(poll, 15000);
    window.addEventListener("focus", poll);
    return () => { window.removeEventListener("focus", poll); clearInterval(timer); };
  }, [load, version]);
  async function change(path: string, data = {}, target?: string) {
    setBusy(true);
    try {
      await api("notifications/" + path, data);
      if (target) {
        dialog.current?.close();
        navigate(target);
      }
      await load();
    } catch (e) {
      if (path === "preferences") setFeed(feed);
      setError((e as Error).message);
    } finally { setBusy(false); }
  }
  const count = feed?.unread_count ?? 0;
  return (
    <>
      <button className="inbox-bell" aria-label={"Notifications, " + count + " unread"} onClick={() => {
        dialog.current?.showModal();
        void load();
      }}>
        <Bell size={20} />
        {count > 0 && <span>{count > 99 ? "99+" : count}</span>}
      </button>
      <dialog className="inbox-modal" ref={dialog} aria-labelledby="inbox-title">
        <div className="modalhead">
          <h2 id="inbox-title">Notifications</h2>
          <button aria-label="Close notifications" onClick={() => dialog.current?.close()}><X size={20} /></button>
        </div>
        <div className="inbox-tools btnrow">
          <button aria-pressed={!unread} onClick={() => setUnread(false)}>All</button>
          <button aria-pressed={unread} onClick={() => setUnread(true)}>Unread ({count})</button>
          <button className="textbtn" disabled={!count || busy} onClick={() => change("read-all")}>
            <CheckCheck size={16} /> Mark all read
          </button>
        </div>
        {patient && feed && <label className="check inbox-setting">
          <input type="checkbox" checked={feed.reminders_enabled} disabled={busy}
            onChange={e => {
              const reminders_enabled = e.target.checked;
              ++sequence.current;
              setFeed({ ...feed, reminders_enabled });
              void change("preferences", { reminders_enabled });
            }} />
          Show appointment and follow-up reminders, including medicine alerts
        </label>}
        {error && <p className="inside" role="alert">{error} <button className="textbtn" onClick={() => load()}>Retry</button></p>}
        {!feed && !error && <p className="inside">Loading notifications…</p>}
        {feed?.items.length === 0 && <p className="inside">{unread ? "You’re all caught up." : "No notifications yet."}</p>}
        {feed?.items.map(n => {
          const Icon = icons[n.target];
          return (
            <article key={n.id} className="inbox-item" data-unread={!n.read_at}>
              <span className="iconbox teal"><Icon size={17} /></span>
              <div>
                <strong>{n.kind}</strong>
                <p>{n.message}</p>
                <time dateTime={n.available_at}>{new Date(n.available_at).toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short",
                })} IST</time>
                <div className="btnrow">
                  <button className="textbtn" disabled={busy} onClick={() => change(n.id + "/read", {}, n.target)}>
                    Open {n.target.toLowerCase()} <ArrowRight size={14} />
                  </button>
                  {!n.read_at && <button className="textbtn" disabled={busy} onClick={() => change(n.id + "/read")}>Mark read</button>}
                </div>
              </div>
            </article>
          );
        })}
        {feed?.next_cursor && <button className="secondary" disabled={busy}
          onClick={() => load(feed.next_cursor!)}>Load earlier notifications</button>}
      </dialog>
    </>
  );
}

"use client";

import { useEffect, useState } from "react";
import { api } from "../lib/live-api";

type Summary = {
  days: number;
  events: { event: string; count: number; last_at: string }[];
  daily: { day: string; count: number }[];
};

export function AuditSummary() {
  const [days, setDays] = useState(30);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api("admin/audit/summary?days=" + days)
      .then((value: Summary) => {
        if (active) {
          setSummary(value);
          setError("");
        }
      })
      .catch((failure: Error) => {
        if (active) setError(failure.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [days]);

  return (
    <section className="panel">
      <div className="panelhead">
        <h2>Security activity</h2>
        <label>
          Period
          <select value={days} onChange={(e) => {
            setLoading(true);
            setDays(Number(e.target.value));
          }}>
            <option value={7}>7 days</option>
            <option value={30}>30 days</option>
            <option value={90}>90 days</option>
          </select>
        </label>
      </div>
      <p className="inside">Aggregate consent and clinical access events. Patient record contents are excluded.</p>
      {error && <p className="inside" role="alert">{error}</p>}
      {loading && <p className="inside">Loading activity…</p>}
      {!loading && summary && (
        summary.events.length ? (
          <div className="audit-summary-grid">
            <div>
              <h3>Events</h3>
              {summary.events.map((row) => (
                <div className="audit-summary-row" key={row.event}>
                  <span>{row.event}</span><strong>{row.count}</strong>
                </div>
              ))}
            </div>
            <div>
              <h3>Daily activity</h3>
              {summary.daily.map((row) => (
                <div className="audit-summary-row" key={row.day}>
                  <span>{row.day}</span><strong>{row.count}</strong>
                </div>
              ))}
            </div>
          </div>
        ) : <p className="inside">No activity in this period.</p>
      )}
    </section>
  );
}

"use client";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api } from "../lib/live-api";
type Clinic = { id: string; name: string; city: string };
type Doctor = { id: string; name: string; registration_number: string | null };
type Member = Doctor & { doctor_id: string; removed_at: string | null };
export function ClinicManagement() {
  const [clinics, setClinics] = useState<Clinic[]>([]),
    [doctors, setDoctors] = useState<Doctor[]>([]),
    [selected, select] = useState(""),
    [members, setMembers] = useState<Member[]>([]),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  useEffect(() => {
    Promise.all([
      api("admin/organizations"),
      api("admin/organizations/eligible-doctors"),
    ])
      .then(([c, d]) => {
        setClinics(c);
        setDoctors(d);
      })
      .catch((e) => fail(e.message));
  }, []);
  const url = "admin/organizations/" + selected + "/memberships";
  useEffect(() => {
    let active = true;
    if (selected)
      api(url)
        .then((m) => {
          if (active) setMembers(m);
        })
        .catch((e) => {
          if (active) fail(e.message);
        });
    return () => {
      active = false;
    };
  }, [selected, url]);
  async function run(fn: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>, create: boolean) {
    e.preventDefault();
    const form = e.currentTarget,
      body = Object.fromEntries(new FormData(form));
    void run(async () => {
      if (create) {
        const c = await api("admin/organizations", body);
        setClinics(await api("admin/organizations"));
        setDoctors(await api("admin/organizations/eligible-doctors"));
        setMembers([]);
        select(c.id);
      } else {
        await api(url, {
          doctor_id: body.doctor_id,
          can_manage_billing: body.can_manage_billing === "on",
        });
        setMembers(await api(url));
      }
      form.reset();
    });
  }
  const available = doctors.filter(
    (d) => !members.some((m) => m.doctor_id === d.id && !m.removed_at),
  );
  return (
    <section className="panel clinicform">
      <div className="panelhead">
        <h2>Clinic management</h2>
        <button
          className="textbtn"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const [c, d] = await Promise.all([
                api("admin/organizations"),
                api("admin/organizations/eligible-doctors"),
              ]);
              setClinics(c);
              setDoctors(d);
              if (selected) setMembers(await api(url));
            })
          }
        >
          Refresh clinics
        </button>
      </div>
      <div className="twocol detail">
        <div className="profile">
          <form onSubmit={(e) => submit(e, true)}>
            <label>
              Clinic name
              <input name="name" required maxLength={200} />
            </label>
            <label>
              City
              <input name="city" required maxLength={200} />
            </label>
            <button className="primary" disabled={busy}>
              Create clinic
            </button>
          </form>
        </div>
        <div className="profile">
          <form onSubmit={(e) => submit(e, false)}>
            <label>
              Manage clinic
              <select
                aria-label="Manage clinic"
                value={selected}
                disabled={busy}
                onChange={(e) => {
                  setMembers([]);
                  select(e.target.value);
                }}
              >
                <option value="">Select a clinic</option>
                {clinics.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.city}
                  </option>
                ))}
              </select>
            </label>
            {selected && (
              <>
                <label>
                  Approved doctor
                  <select
                    aria-label="Approved doctor"
                    name="doctor_id"
                    required
                    defaultValue=""
                  >
                    <option value="">Select a doctor</option>
                    {available.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                        {d.registration_number
                          ? " · " + d.registration_number
                          : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="check">
                  <input name="can_manage_billing" type="checkbox" />
                  Allow clinic billing
                </label>
                <button
                  className="primary"
                  disabled={busy || !available.length}
                >
                  Add membership
                </button>
              </>
            )}
          </form>
          {selected &&
            members.map((m) => (
              <article className="grant" key={m.id}>
                <strong>{m.name}</strong>
                <p>{m.removed_at ? "Membership ended" : "Active member"}</p>
                {!m.removed_at && <small>Removing this membership cancels its upcoming visits and withdraws open slots.</small>}
                {!m.removed_at && (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await api(url + "/" + m.id + "/remove", {});
                        setMembers(await api(url));
                      })
                    }
                  >
                    Remove membership
                  </button>
                )}
              </article>
            ))}
        </div>
      </div>
      {error && (
        <p className="inside" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

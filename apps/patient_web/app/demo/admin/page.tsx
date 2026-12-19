"use client";
import Link from "next/link";
import { Activity, ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { readWallet } from "../../../lib/demo-wallet";
export default function Admin() {
  const [summary, setSummary] = useState({
    requests: 0,
    events: [] as string[],
  });
  useEffect(() => {
    const load = () =>
      readWallet().then((w) =>
        setSummary({ requests: w.grants.length, events: w.history }),
      );
    load();
    window.addEventListener("storage", load);
    return () => window.removeEventListener("storage", load);
  }, []);
  return (
    <>
      <header>
        <div className="headerinner">
          <Link className="logo" href="/demo">
            <span className="logomark">
              <Activity />
            </span>
            MediVault
          </Link>
          <Link className="textbtn" href="/demo">
            <ArrowLeft size={15} />
            Patient wallet
          </Link>
        </div>
      </header>
      <main>
        <div className="crumb">Administration</div>
        <div className="titlebar">
          <div>
            <h1>Workspace activity</h1>
            <p>
              Organization details and consent activity for the demo workspace.
            </p>
          </div>
        </div>
        <div className="twocol">
          <section className="panel">
            <div className="panelhead">
              <h2>Organization</h2>
            </div>
            <div className="detail">
              <h3>City Care Clinic</h3>
              <dl>
                <dt>Demo clinician</dt>
                <dd>Dr. Meera Iyer</dd>
                <dt>Patient accounts</dt>
                <dd>1</dd>
                <dt>Access requests</dt>
                <dd>{summary.requests}</dd>
              </dl>
            </div>
          </section>
          <section className="panel">
            <div className="panelhead">
              <h2>Consent activity</h2>
            </div>
            {summary.events.length ? (
              summary.events.map((e, i) => (
                <p className="inside" key={i}>
                  {e}
                </p>
              ))
            ) : (
              <p className="inside">No consent decisions recorded yet.</p>
            )}
          </section>
        </div>
        <footer>Demo workspace · Synthetic health data</footer>
      </main>
    </>
  );
}



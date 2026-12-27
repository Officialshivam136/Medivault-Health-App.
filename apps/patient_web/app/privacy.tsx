"use client";

import { useState, useEffect } from "react";
import { api } from "../lib/live-api";
import { useLanguage } from "./language";

type RequestRow = { id: string; health_id: string; requested_at: string };
export function DeletionRequests() {
  const [rows, setRows] = useState<RequestRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  function refresh() {
    setFailed(false);
    api("admin/deletion-requests")
      .then(setRows)
      .catch(() => setFailed(true));
  }
  useEffect(() => {
    void api("admin/deletion-requests")
      .then(setRows)
      .catch(() => setFailed(true));
  }, []);
  return (
    <section className="panel">
      <div className="panelhead">
        <h2>Account deletion requests</h2>
        <button className="secondary" onClick={refresh}>
          Refresh requests
        </button>
      </div>
      {failed ? (
        <p role="alert">Could not load requests. Try again.</p>
      ) : !rows ? (
        <p>Loading…</p>
      ) : rows.length === 0 ? (
        <p>No requests awaiting review.</p>
      ) : (
        <>
          <p>
            Confirm identity and review record retention before taking action. Patients can withdraw requests
            in Profile.
          </p>
          {rows.map((row) => (
            <p key={row.id}>
              {row.health_id} · {new Date(row.requested_at).toLocaleDateString()}
            </p>
          ))}
        </>
      )}
    </section>
  );
}

export function PrivacySettings() {
  const { t } = useLanguage();
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    api("patients/me/privacy")
      .then((result) => setPending(Boolean(result.deletion_requested_at)))
      .catch(() => setMessage("Could not load privacy settings. Refresh and try again."));
  }, []);

  async function change(action: string) {
    if (
      action === "request-deletion" &&
      !window.confirm(
        t(
          "Send a deletion request for review? Your account will stay active during review.",
          "क्या आप खाता हटाने का अनुरोध भेजना चाहते हैं? समीक्षा के दौरान खाता चालू रहेगा।",
        ),
      )
    )
      return;
    setBusy(true);
    setMessage("");
    try {
      const data = await api("patients/me/privacy", { action, password });
      if (action === "logout-all") return location.reload();
      if (action === "export") {
        const a = document.createElement("a");
        a.download = "medivault-wallet.json";
        a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        setMessage(
          t(
            "Your export contains private health data. Store it securely.",
            "इस फ़ाइल में निजी स्वास्थ्य जानकारी है। इसे सुरक्षित रखें।",
          ),
        );
      } else {
        setPending(action === "request-deletion");
        setMessage(
          action === "request-deletion"
            ? t(
                "Deletion requested. Your account remains active during review.",
                "अनुरोध भेज दिया गया है। समीक्षा के दौरान खाता चालू रहेगा।",
              )
            : t("Request withdrawn.", "अनुरोध वापस ले लिया गया।"),
        );
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Try again.");
    } finally {
      setBusy(false);
      setPassword("");
    }
  }

  const disabled = busy || !password || pending === null;
  return (
    <section className="panel profile patient-settings">
      <div className="panelhead">
        <h2>{t("Data and privacy", "डेटा और गोपनीयता")}</h2>
      </div>
      <p>
        {t(
          "Download your wallet as JSON. Download original attachments separately from Records. Account deletion requests go to an administrator for review.",
          "वॉलेट JSON में डाउनलोड करें। मूल फ़ाइलें रिकॉर्ड से अलग से डाउनलोड करें। खाता हटाने का अनुरोध समीक्षा के लिए एडमिन को भेजा जाएगा।",
        )}
      </p>
      <label>
        {t("Current password", "वर्तमान पासवर्ड")}
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 16 }}>
        <button className="primary" disabled={disabled} onClick={() => change("export")}>
          {t("Download wallet", "वॉलेट डाउनलोड करें")}
        </button>
        <button className="secondary" disabled={disabled} onClick={() => change("logout-all")}>
          {t("Sign out everywhere", "सभी डिवाइस से लॉग आउट करें")}
        </button>
        <button
          className="textbtn"
          disabled={disabled}
          onClick={() => change(pending ? "cancel-deletion" : "request-deletion")}
        >
          {pending
            ? t("Withdraw deletion request", "अनुरोध वापस लें")
            : t("Request account deletion", "खाता हटाने का अनुरोध करें")}
        </button>
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}

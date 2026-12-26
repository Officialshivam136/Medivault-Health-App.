"use client";
import { useState, type ComponentProps } from "react";
import { CardView } from "../patient-tools";
import { useLanguage } from "../language";
import { api } from "../../lib/live-api";
export default function EmergencyPage() {
  const { hi, t, toggle } = useLanguage();
  const [card, set] = useState<ComponentProps<typeof CardView>["card"]>(),
    [error, fail] = useState(false),
    [loading, busy] = useState(false);
  async function open() {
    busy(true);
    try {
      const data = await api("emergency/view", { token: window.location.hash.slice(1) });
      set(data);
      window.setTimeout(
        () => set(undefined),
        Math.max(0, Math.min(60000, Date.parse(data.expires_at) - Date.now())),
      );
    } catch {
      fail(true);
    } finally {
      busy(false);
    }
  }
  return (
    <main lang={hi ? "hi" : "en"} className="mv-public">
      <section className="panel mv-box">
        <button className="textbtn" onClick={toggle}>
          {t("हिन्दी", "English")}
        </button>
        <strong>MediVault</strong>
        <h1>{t("Emergency card", "आपातकालीन कार्ड")}</h1>
        <p>
          {t(
            "Patient-reported information. Verify details independently.",
            "मरीज़ द्वारा दी गई जानकारी। विवरण की पुष्टि करें।",
          )}
        </p>
        {card ? (
          <CardView card={card} />
        ) : error ? (
          <p role="alert">
            {t("This card is invalid, expired or revoked.", "कार्ड अमान्य है या अब सक्रिय नहीं है।")}
          </p>
        ) : (
          <button disabled={loading} className="primary" onClick={open}>
            {t("View shared details", "साझा जानकारी देखें")}
          </button>
        )}
      </section>
    </main>
  );
}

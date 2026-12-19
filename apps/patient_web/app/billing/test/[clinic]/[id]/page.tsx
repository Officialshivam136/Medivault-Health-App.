"use client";
import { useParams } from "next/navigation";
import { useState } from "react";
import Link from "next/link";
import { useHydrated } from "../../../../../lib/use-hydrated";
import { api } from "../../../../../lib/live-api";
export default function TestCheckout() {
  const hydrated = useHydrated();
  const { clinic, id } = useParams<{ clinic: string; id: string }>();
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  return (
    <main>
      <h1>Test checkout</h1>
      <p>Simulate a payment for local development.</p>
      <Link href="/">Back to workspace</Link>
      <p>
        <button
          className="primary"
          disabled={busy || !hydrated}
          onClick={async () => {
            wait(true);
            try {
              await api(
                "billing/" + clinic + "/invoices/" + id + "/test-payment",
                {},
              );
              window.location.replace("/");
            } catch (e) {
              fail((e as Error).message);
              wait(false);
            }
          }}
        >
          Complete test payment
        </button>
      </p>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}

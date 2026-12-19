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
      <h1>Test mandate authorization</h1>
      <p>Simulate mandate authorization for local development.</p>
      <Link href="/">Back to workspace</Link>
      <p>
        <button
          className="primary"
          disabled={busy || !hydrated}
          onClick={async () => {
            wait(true);
            try {
              await api(
                "billing/" + clinic + "/autopay/" + id + "/test-authorize",
                {},
              );
              window.location.replace("/");
            } catch (e) {
              fail((e as Error).message);
              wait(false);
            }
          }}
        >
          Approve test mandate
        </button>
      </p>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}

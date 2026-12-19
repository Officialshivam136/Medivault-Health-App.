"use client";
import Link from "next/link";
import { DoctorForm } from "../verification";
export default function Apply() {
  return (
    <main>
      <Link href="/" className="textbtn">
        ← Back to sign in
      </Link>
      <div className="titlebar">
        <div>
          <h1>Doctor registration</h1>
          <p>Submit your professional credentials for review.</p>
        </div>
      </div>
      <DoctorForm done={() => window.location.replace("/")} />
    </main>
  );
}

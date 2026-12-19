"use client";
import Link from "next/link";
import { Stethoscope, ShieldCheck, FileText, Check } from "lucide-react";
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
      <div className="doctor-onboarding">
        <div className="doctor-form-stage">
          <DoctorForm done={() => window.location.replace("/")} />
        </div>
        <aside className="doctor-stage" aria-label="Doctor onboarding overview">
          <span className="doctor-stage-icon"><Stethoscope size={30} /></span>
          <p className="auth-eyebrow">MediVault for clinicians</p>
          <h2>Care starts with trust.</h2>
          <p>Submit your registration for review. Once approved, you can request patient access and document consultations.</p>
          <div className="doctor-stage-card">
            <span><FileText size={20} /> Registration details <Check size={16} /></span>
            <span><ShieldCheck size={20} /> Admin verification <Check size={16} /></span>
            <span><Stethoscope size={20} /> Patient-approved care <Check size={16} /></span>
          </div>
        </aside>
      </div>
    </main>
  );
}

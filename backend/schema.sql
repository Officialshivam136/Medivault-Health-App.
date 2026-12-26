CREATE TABLE IF NOT EXISTS accounts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), health_id text UNIQUE NOT NULL DEFAULT ('MV-' || upper(replace(gen_random_uuid()::text,'-',''))), name text NOT NULL, phone text UNIQUE NOT NULL, password text NOT NULL, role text NOT NULL DEFAULT 'patient' CHECK(role IN ('patient','doctor')), verified boolean NOT NULL DEFAULT false, clinic text);
CREATE TABLE IF NOT EXISTS sessions(token text PRIMARY KEY, account uuid NOT NULL REFERENCES accounts, expires timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS auth_login_attempts(phone text PRIMARY KEY, failures integer NOT NULL DEFAULT 0, blocked_until timestamptz);
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS email text, ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_unique ON accounts(lower(email)) WHERE email IS NOT NULL;
CREATE TABLE IF NOT EXISTS email_verifications(email text PRIMARY KEY, code_hash text NOT NULL, proof_hash text, expires timestamptz NOT NULL, attempts integer NOT NULL DEFAULT 0, sent_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE email_verifications ADD COLUMN IF NOT EXISTS sent_at timestamptz NOT NULL DEFAULT now();
CREATE TABLE IF NOT EXISTS records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), patient uuid NOT NULL REFERENCES accounts, title text NOT NULL, category text NOT NULL, provider text NOT NULL, date date NOT NULL, note text NOT NULL DEFAULT '', source text NOT NULL DEFAULT 'Patient-reported');
CREATE TABLE IF NOT EXISTS grants(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),patient uuid NOT NULL REFERENCES accounts,doctor uuid NOT NULL REFERENCES accounts,purpose text NOT NULL,categories text[] NOT NULL,start_date date NOT NULL,end_date date NOT NULL,expiry date NOT NULL,status text NOT NULL DEFAULT 'Pending');
CREATE TABLE IF NOT EXISTS audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor uuid NOT NULL REFERENCES accounts,grant_id uuid REFERENCES grants,event text NOT NULL,at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS audit_grant_id_desc ON audit(grant_id,id DESC);
CREATE INDEX IF NOT EXISTS records_patient_date ON records(patient,date);
CREATE INDEX IF NOT EXISTS grants_patient ON grants(patient);
CREATE INDEX IF NOT EXISTS grants_doctor ON grants(doctor);
ALTER TABLE records ADD COLUMN IF NOT EXISTS filename text, ADD COLUMN IF NOT EXISTS mime text, ADD COLUMN IF NOT EXISTS content bytea;
CREATE TABLE IF NOT EXISTS medications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),patient uuid NOT NULL REFERENCES accounts,name text NOT NULL,strength text NOT NULL,frequency text NOT NULL,start_date date NOT NULL,active boolean NOT NULL);
CREATE INDEX IF NOT EXISTS medications_patient_date ON medications(patient,start_date);
ALTER TABLE grants ADD COLUMN IF NOT EXISTS allow_treatment boolean NOT NULL DEFAULT false;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS registration_number text;
ALTER TABLE records ADD COLUMN IF NOT EXISTS clinical jsonb;
ALTER TABLE records ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;
ALTER TABLE records ADD COLUMN IF NOT EXISTS document_ref jsonb;
CREATE TABLE IF NOT EXISTS record_amendments (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 record_id uuid NOT NULL REFERENCES records(id),
 revision integer NOT NULL CHECK(revision >= 2),
 actor uuid NOT NULL REFERENCES accounts(id),
 reason text NOT NULL,
 previous jsonb NOT NULL,
 current jsonb NOT NULL,
 amended_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(record_id,revision)
);
CREATE INDEX IF NOT EXISTS record_amendments_record ON record_amendments(record_id,revision DESC);
CREATE OR REPLACE FUNCTION reject_record_amendment_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Clinical amendment history is append-only'; END $$;
DROP TRIGGER IF EXISTS record_amendments_immutable ON record_amendments;
CREATE TRIGGER record_amendments_immutable BEFORE UPDATE OR DELETE ON record_amendments
FOR EACH ROW EXECUTE FUNCTION reject_record_amendment_change();
CREATE TABLE IF NOT EXISTS consultations(
 id uuid PRIMARY KEY REFERENCES records(id), grant_id uuid NOT NULL REFERENCES grants(id),
 submission_id uuid NOT NULL, payload_hash text NOT NULL, prescription_id uuid REFERENCES records(id),
 UNIQUE(grant_id,submission_id)
);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='accounts'::regclass AND conname='accounts_workspace_role') THEN
 ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_role_check;
 ALTER TABLE accounts ADD CONSTRAINT accounts_workspace_role CHECK(role IN ('patient','doctor','admin'));
 END IF;
END $$;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS mfa_secret text, ADD COLUMN IF NOT EXISTS last_mfa_step bigint;
CREATE TABLE IF NOT EXISTS doctor_applications(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),doctor uuid NOT NULL REFERENCES accounts(id),
 specialization text NOT NULL,council text NOT NULL,registration_number text NOT NULL,clinic text NOT NULL,
 filename text NOT NULL,mime text NOT NULL,content bytea NOT NULL,
 status text NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending','Approved','Rejected')),
 submitted_at timestamptz NOT NULL DEFAULT now(),reviewer uuid REFERENCES accounts(id),reviewed_at timestamptz,review_note text);
CREATE UNIQUE INDEX IF NOT EXISTS doctor_active_application ON doctor_applications(doctor) WHERE status IN ('Pending','Approved');
ALTER TABLE doctor_applications ADD COLUMN IF NOT EXISTS document_ref jsonb, ALTER COLUMN content DROP NOT NULL;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='doctor_applications'::regclass AND conname='doctor_evidence_present') THEN
 ALTER TABLE doctor_applications ADD CONSTRAINT doctor_evidence_present CHECK (num_nonnulls(document_ref,content)=1);
 END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS doctor_approved_license ON doctor_applications(lower(council),lower(registration_number)) WHERE status='Approved';
CREATE TABLE IF NOT EXISTS organizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL, city text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS organization_name_city ON organizations(lower(name),lower(city));
CREATE TABLE IF NOT EXISTS organization_memberships (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization uuid NOT NULL REFERENCES organizations(id),
 doctor uuid NOT NULL REFERENCES accounts(id),
 added_by uuid NOT NULL REFERENCES accounts(id),
 added_at timestamptz NOT NULL DEFAULT now(),
 removed_by uuid REFERENCES accounts(id), removed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS organization_active_membership ON organization_memberships(organization,doctor) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS organization_membership_doctor ON organization_memberships(doctor);
ALTER TABLE grants ADD COLUMN IF NOT EXISTS membership_id uuid REFERENCES organization_memberships(id);
CREATE TABLE IF NOT EXISTS subscription_plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
 price_minor integer NOT NULL CHECK(price_minor>=0), term_months integer NOT NULL CHECK(term_months BETWEEN 1 AND 36),
 created_by uuid NOT NULL REFERENCES accounts(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS subscription_plan_name ON subscription_plans(lower(name));
CREATE TABLE IF NOT EXISTS clinic_subscriptions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES organizations(id),
 plan_id uuid NOT NULL REFERENCES subscription_plans(id),
 starts_on date NOT NULL, ends_on date NOT NULL CHECK(ends_on>starts_on),
 cancel_at_end boolean NOT NULL DEFAULT false, revision integer NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS clinic_subscription_org ON clinic_subscriptions(organization_id,ends_on DESC);
CREATE TABLE IF NOT EXISTS subscription_events (
 subscription_id uuid NOT NULL REFERENCES clinic_subscriptions(id),
 revision integer NOT NULL, actor uuid NOT NULL REFERENCES accounts(id), action text NOT NULL,
 ends_on date NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(subscription_id,revision)
);
ALTER TABLE organization_memberships ADD COLUMN IF NOT EXISTS can_manage_billing boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS subscription_invoices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subscription_id uuid NOT NULL REFERENCES clinic_subscriptions(id),
 period_start date NOT NULL, period_end date NOT NULL,
 kind text NOT NULL CHECK(kind IN ('Initial','Renewal')),
 amount_minor integer NOT NULL CHECK(amount_minor>0),
 status text NOT NULL DEFAULT 'Open' CHECK(status IN ('Open','Paid','Void')),
 issued_at timestamptz NOT NULL DEFAULT now(), paid_at timestamptz,
 checkout_id text UNIQUE, checkout_url text, payment_id text UNIQUE,
 UNIQUE(subscription_id,period_start,kind)
);
ALTER TABLE subscription_invoices ADD COLUMN IF NOT EXISTS checkout_started boolean NOT NULL DEFAULT false;
ALTER TABLE subscription_events ALTER COLUMN actor DROP NOT NULL;
CREATE TABLE IF NOT EXISTS clinic_autopay (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), subscription_id uuid NOT NULL REFERENCES clinic_subscriptions(id),
 authorized_by uuid NOT NULL REFERENCES accounts(id), amount_minor integer NOT NULL, term_months integer NOT NULL,
 first_charge_on date NOT NULL, provider_id text UNIQUE, checkout_url text,
 status text NOT NULL DEFAULT 'Creating', event_time bigint NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS clinic_autopay_current ON clinic_autopay(subscription_id) WHERE status NOT IN ('Cancelled','Completed','Expired');
CREATE TABLE IF NOT EXISTS clinic_autopay_events (
 id text PRIMARY KEY, mandate_id uuid NOT NULL REFERENCES clinic_autopay(id), event text NOT NULL,
 provider_time timestamptz NOT NULL, payment_id text, detail text, next_attempt_at timestamptz
);
ALTER TABLE subscription_invoices ADD COLUMN IF NOT EXISTS autopay_id uuid REFERENCES clinic_autopay(id);
CREATE TABLE IF NOT EXISTS subscription_refunds (
 id uuid PRIMARY KEY, invoice_id uuid NOT NULL REFERENCES subscription_invoices(id),
 amount_minor integer NOT NULL CHECK(amount_minor>0), reason text NOT NULL,
 requested_by uuid NOT NULL REFERENCES accounts(id), provider_id text UNIQUE,
 status text NOT NULL DEFAULT 'Submitting' CHECK(status IN ('Submitting','Pending','Processed','Failed')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS subscription_refund_invoice ON subscription_refunds(invoice_id);
CREATE TABLE IF NOT EXISTS clinic_gst_profiles (
 clinic_id uuid PRIMARY KEY REFERENCES organizations(id), details jsonb NOT NULL,
 updated_by uuid NOT NULL REFERENCES accounts(id), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS gst_sequences (
 supplier_gstin text NOT NULL, fiscal_year integer NOT NULL, series text NOT NULL,
 serial integer NOT NULL CHECK(serial BETWEEN 1 AND 9999999),
 PRIMARY KEY(supplier_gstin,fiscal_year,series)
);
CREATE TABLE IF NOT EXISTS gst_documents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clinic_id uuid NOT NULL REFERENCES organizations(id),
 invoice_id uuid NOT NULL REFERENCES subscription_invoices(id), refund_id uuid UNIQUE REFERENCES subscription_refunds(id),
 number text NOT NULL, issued_on date NOT NULL, supplier_gstin text NOT NULL, fiscal_year integer NOT NULL,
 snapshot jsonb NOT NULL, pdf bytea NOT NULL, issued_by uuid NOT NULL REFERENCES accounts(id),
 UNIQUE(supplier_gstin,fiscal_year,number)
);
CREATE UNIQUE INDEX IF NOT EXISTS gst_original_invoice ON gst_documents(invoice_id) WHERE refund_id IS NULL;
CREATE INDEX IF NOT EXISTS gst_clinic_documents ON gst_documents(clinic_id,issued_on DESC);
CREATE TABLE IF NOT EXISTS gst_irp_registrations (
 document_id uuid PRIMARY KEY REFERENCES gst_documents(id),
 mode text NOT NULL CHECK(mode IN ('mock','sandbox','production')),
 status text NOT NULL CHECK(status IN ('Unconfirmed','Rejected','Registered','Cancelled')),
 payload jsonb NOT NULL, submitted_by uuid NOT NULL REFERENCES accounts(id),
 irn text UNIQUE, ack_no text, ack_date text, signed_invoice text, signed_qr text,
 registered_pdf bytea, error text, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS patient_profiles (
 patient_id uuid PRIMARY KEY REFERENCES accounts(id),
 birth_date date,
 blood_group text,
 allergies jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(allergies)='array'),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS conditions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 patient uuid NOT NULL REFERENCES accounts(id),
 name text NOT NULL,
 status text NOT NULL CHECK(status IN ('Active','Resolved')),
 onset_date date NOT NULL,
 resolved_date date,
 note text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((status='Active' AND resolved_date IS NULL) OR (status='Resolved' AND resolved_date IS NOT NULL AND resolved_date>=onset_date))
);
CREATE INDEX IF NOT EXISTS conditions_patient_onset ON conditions(patient,onset_date DESC);

CREATE TABLE IF NOT EXISTS appointment_slots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 doctor uuid NOT NULL REFERENCES accounts,
 membership_id uuid REFERENCES organization_memberships,
 clinic text NOT NULL,
 starts_at timestamptz NOT NULL CHECK(mod(extract(epoch FROM starts_at),1800)=0),
 withdrawn_at timestamptz,
 UNIQUE (id,doctor,starts_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS open_doctor_time ON appointment_slots(doctor,starts_at) WHERE withdrawn_at IS NULL;
CREATE INDEX IF NOT EXISTS slot_calendar ON appointment_slots(starts_at) WHERE withdrawn_at IS NULL;
CREATE TABLE IF NOT EXISTS follow_ups (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 patient uuid NOT NULL REFERENCES accounts,
 doctor uuid REFERENCES accounts,
 consultation_id uuid UNIQUE REFERENCES consultations,
 due_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'Open' CHECK(status IN ('Open','Booked','Done','Dismissed')),
 UNIQUE(id,patient)
);
CREATE INDEX IF NOT EXISTS patient_follow_ups ON follow_ups(patient,due_at);
CREATE TABLE IF NOT EXISTS appointments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 slot_id uuid NOT NULL,
 patient uuid NOT NULL REFERENCES accounts,
 doctor uuid NOT NULL,
 starts_at timestamptz NOT NULL,
 follow_up_id uuid,
 status text NOT NULL DEFAULT 'Booked' CHECK(status IN ('Booked','Cancelled','Completed','Rescheduled')),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(slot_id,doctor,starts_at) REFERENCES appointment_slots(id,doctor,starts_at),
 FOREIGN KEY(follow_up_id,patient) REFERENCES follow_ups(id,patient)
);
CREATE UNIQUE INDEX IF NOT EXISTS occupied_slot ON appointments(slot_id) WHERE status='Booked';
CREATE UNIQUE INDEX IF NOT EXISTS occupied_patient ON appointments(patient,starts_at) WHERE status='Booked';
CREATE UNIQUE INDEX IF NOT EXISTS booked_follow_up ON appointments(follow_up_id) WHERE status='Booked';
CREATE INDEX IF NOT EXISTS patient_calendar ON appointments(patient,starts_at);
CREATE INDEX IF NOT EXISTS doctor_calendar ON appointments(doctor,starts_at);

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS reminders_enabled boolean NOT NULL DEFAULT true;
CREATE TABLE IF NOT EXISTS notifications (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 recipient uuid NOT NULL REFERENCES accounts,
 kind text NOT NULL,
 message text NOT NULL,
 target text NOT NULL CHECK(target IN ('Appointments','Sharing','Records')),
 available_at timestamptz NOT NULL DEFAULT now(),
 read_at timestamptz,
 retired_at timestamptz,
 reminder_for uuid,
 expires_at timestamptz
);
CREATE INDEX IF NOT EXISTS notification_feed ON notifications(recipient,available_at DESC,id DESC) WHERE retired_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS scheduled_alert ON notifications(recipient,reminder_for) WHERE retired_at IS NULL;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS grant_id uuid REFERENCES grants;

CREATE TABLE IF NOT EXISTS push_devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 patient uuid NOT NULL REFERENCES accounts,
 installation text NOT NULL UNIQUE,
 token text NOT NULL UNIQUE,
 platform text NOT NULL CHECK(platform IN ('android','ios')),
 project text NOT NULL,
 session_digest text NOT NULL,
 enrolled_at timestamptz NOT NULL DEFAULT now(),
 refreshed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_device_patient ON push_devices(patient);
CREATE INDEX IF NOT EXISTS push_device_session ON push_devices(session_digest);
CREATE TABLE IF NOT EXISTS push_deliveries (
 notification bigint NOT NULL REFERENCES notifications ON DELETE CASCADE,
 device uuid NOT NULL REFERENCES push_devices ON DELETE CASCADE,
 attempts integer NOT NULL DEFAULT 1,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','failed','simulated')),
 next_attempt timestamptz NOT NULL,
 last_error text,
 finished_at timestamptz,
 PRIMARY KEY(notification,device)
);
CREATE INDEX IF NOT EXISTS push_candidates ON notifications(available_at,recipient)
 WHERE read_at IS NULL AND retired_at IS NULL;

ALTER TABLE medications ADD COLUMN IF NOT EXISTS reminder_times text[] NOT NULL DEFAULT '{}';
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS medication_id uuid REFERENCES medications;
CREATE UNIQUE INDEX IF NOT EXISTS dose_notification ON notifications(medication_id,available_at)
 WHERE retired_at IS NULL AND medication_id IS NOT NULL;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='notifications'::regclass AND conname='notification_destination') THEN
 ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_target_check;
 ALTER TABLE notifications ADD CONSTRAINT notification_destination CHECK(target IN ('Appointments','Sharing','Records','Medications','Family'));
 END IF;
END $$;

CREATE TABLE IF NOT EXISTS family_profiles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 caregiver uuid NOT NULL REFERENCES accounts,
 patient uuid REFERENCES accounts,
 nickname text,
 relationship text NOT NULL,
 status text NOT NULL CHECK(status IN ('Managed','Pending','Approved','Closed')),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz,
 CHECK(patient IS DISTINCT FROM caregiver),
 CHECK((patient IS NULL AND nickname IS NOT NULL AND status IN ('Managed','Closed')) OR
       (patient IS NOT NULL AND nickname IS NULL AND status<>'Managed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS family_link ON family_profiles(caregiver,patient)
 WHERE patient IS NOT NULL AND status IN ('Pending','Approved');
CREATE INDEX IF NOT EXISTS family_patient ON family_profiles(patient);
CREATE TABLE IF NOT EXISTS family_notes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 profile uuid NOT NULL REFERENCES family_profiles,
 kind text NOT NULL CHECK(kind IN ('Report','Medication','Visit')),
 title text NOT NULL, note text NOT NULL, recorded_on date NOT NULL
);
CREATE TABLE IF NOT EXISTS emergency_cards (
 patient uuid PRIMARY KEY REFERENCES accounts,
 digest text UNIQUE NOT NULL,
 snapshot jsonb NOT NULL,
 expires_at timestamptz NOT NULL,
 views integer NOT NULL DEFAULT 0
);

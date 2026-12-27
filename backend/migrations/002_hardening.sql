CREATE TABLE request_windows (
  fingerprint text PRIMARY KEY,
  requests integer NOT NULL,
  expires timestamptz NOT NULL
);
CREATE INDEX request_window_expiry ON request_windows(expires);
ALTER TABLE auth_login_attempts ADD COLUMN last_attempt timestamptz NOT NULL DEFAULT now();
CREATE INDEX session_expiry ON sessions(expires);
CREATE INDEX account_sessions ON sessions(account);
CREATE INDEX patient_medications ON medications(patient, active);
CREATE INDEX patient_grants ON grants(patient, status);
CREATE INDEX doctor_grants ON grants(doctor, status);

CREATE TABLE account_closures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient uuid NOT NULL REFERENCES accounts,
  requested_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz
);
CREATE UNIQUE INDEX open_closure ON account_closures(patient) WHERE cancelled_at IS NULL;

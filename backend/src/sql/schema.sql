-- Safe to run on every start (IF NOT EXISTS everywhere).

CREATE TABLE IF NOT EXISTS clinics (
  id   SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS doctors (
  id            SERIAL PRIMARY KEY,
  clinic_id     INT  NOT NULL REFERENCES clinics(id),
  name          TEXT NOT NULL,
  slot_minutes  INT  NOT NULL DEFAULT 15,
  day_start     TIME NOT NULL DEFAULT '09:00',
  day_end       TIME NOT NULL DEFAULT '13:00',
  max_overbook  INT  NOT NULL DEFAULT 0,   -- 0 = never overbook. Only the doctor's choice can raise it.
  delay_minutes INT  NOT NULL DEFAULT 0,   -- set automatically when a consultation starts late
  delay_day     DATE                       -- the day delay_minutes was measured. It counts on that day only.
);
ALTER TABLE doctors ADD COLUMN IF NOT EXISTS delay_day DATE; -- for databases created before delay_day existed

CREATE TABLE IF NOT EXISTS patients (
  id           SERIAL PRIMARY KEY,
  name         TEXT NOT NULL,
  phone        TEXT NOT NULL,              -- NOT unique: families often share one phone
  has_whatsapp BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE INDEX IF NOT EXISTS patients_phone ON patients (phone text_pattern_ops); -- fast "starts with" search

CREATE TABLE IF NOT EXISTS appointments (
  id              SERIAL PRIMARY KEY,
  clinic_id       INT  NOT NULL REFERENCES clinics(id),
  doctor_id       INT  NOT NULL REFERENCES doctors(id),
  patient_id      INT  NOT NULL REFERENCES patients(id),
  day             DATE NOT NULL,             -- clinic local date (IST)
  start_time      TIME NOT NULL,
  seat            INT  NOT NULL DEFAULT 1,   -- 1 = normal booking, 2+ = overbooked seat
  status          TEXT NOT NULL DEFAULT 'booked' CHECK (status IN
                  ('booked','confirmed','checked_in','in_consultation','done','no_show','cancelled')),
  cancelled_by    TEXT CHECK (cancelled_by IN ('patient','clinic')),
  reason          TEXT,                      -- staff only. Never sent in a link or a message.
  source          TEXT NOT NULL DEFAULT 'phone' CHECK (source IN ('phone','app','walk_in')),
  idempotency_key TEXT UNIQUE,               -- a retried request on bad network can't book twice
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  checked_in_at   TIMESTAMPTZ,
  started_at      TIMESTAMPTZ
);

-- THE double-booking guard. At most ONE active appointment per (doctor, day, time, seat).
-- Cancelled / done / no-show rows fall out of the index, so a cancelled slot is free again instantly.
CREATE UNIQUE INDEX IF NOT EXISTS one_active_booking_per_seat
  ON appointments (doctor_id, day, start_time, seat)
  WHERE status IN ('booked','confirmed','checked_in','in_consultation');

CREATE INDEX IF NOT EXISTS appointments_clinic_day ON appointments (clinic_id, day);
CREATE INDEX IF NOT EXISTS appointments_unconfirmed ON appointments (day) WHERE status = 'booked';

-- Outbox: a message row is written in the SAME transaction as the booking, then a worker sends it.
CREATE TABLE IF NOT EXISTS messages (
  id             SERIAL PRIMARY KEY,
  appointment_id INT  NOT NULL REFERENCES appointments(id),
  kind           TEXT NOT NULL,              -- booking | reminder | cancelled (only when the clinic cancels)
  channel        TEXT NOT NULL,              -- whatsapp | sms
  cost_paise     INT  NOT NULL,
  body           TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'queued', -- queued | sent
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (appointment_id, kind)              -- each kind is sent at most once
);

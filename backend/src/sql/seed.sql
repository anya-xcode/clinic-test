-- Small sample data. Runs only when the database is empty.

INSERT INTO clinics (name) VALUES ('City Care Clinic, Bengaluru'), ('Arogya Health Centre, Pune');

INSERT INTO doctors (clinic_id, name, slot_minutes, day_start, day_end, max_overbook) VALUES
  (1, 'Dr. Rahul Sharma', 15, '09:00', '13:00', 0),  -- never overbooks
  (1, 'Dr. Ananya Nair',  15, '09:00', '13:00', 1),  -- allows 1 extra patient per slot
  (2, 'Dr. Vikram Joshi', 20, '10:00', '14:00', 0);

INSERT INTO patients (name, phone, has_whatsapp) VALUES
  ('Amit Kumar',   '9876543210', TRUE),
  ('Priya Singh',  '9876543211', TRUE),
  ('Ramesh Yadav', '9876543212', FALSE),  -- basic phone: gets SMS instead of WhatsApp
  ('Sneha Patel',  '9876543213', TRUE),
  ('Meera Iyer',   '9876543214', TRUE);

-- 200 callers for the "200 people grab the same freed slot" demo.
INSERT INTO patients (name, phone)
SELECT 'Caller ' || n, '90000' || lpad(n::text, 5, '0') FROM generate_series(1, 200) AS n;

-- A few of today's appointments so the screen is not empty.
INSERT INTO appointments (clinic_id, doctor_id, patient_id, day, start_time, status, reason, checked_in_at)
SELECT 1, v.doctor_id, v.patient_id, (now() AT TIME ZONE 'Asia/Kolkata')::date, v.t::time, v.status, v.reason,
       CASE WHEN v.status = 'checked_in' THEN now() END
FROM (VALUES
  (1, 1, '09:00', 'checked_in', 'Diabetes follow-up'),
  (1, 2, '09:15', 'confirmed',  NULL),
  (1, 3, '09:30', 'booked',     NULL),
  (2, 4, '09:00', 'booked',     'Child vaccination')
) AS v(doctor_id, patient_id, t, status, reason);

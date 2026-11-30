// API for the receptionist screen (the single source of truth).
const router = require("express").Router();
const { pool, tx, notify, httpError } = require("../db");
const { bookSlot } = require("../booking");
const { queueMessage } = require("../messages");
const { patientLink } = require("../token");
const { openStream } = require("../events");

const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

// Which statuses each new status may come from. Nothing comes back from "cancelled".
const ALLOWED_FROM = {
  confirmed: ["booked"],
  checked_in: ["booked", "confirmed"],
  in_consultation: ["checked_in"],
  done: ["in_consultation"],
  no_show: ["booked", "confirmed"],
  cancelled: ["booked", "confirmed", "checked_in"],
};

// Everything the screen needs for one day, in one request.
router.get("/day", async (req, res) => {
  const clinicId = Number(req.query.clinicId) || 1;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : todayIST();
  const q = (sql, params = [clinicId, day]) => pool.query(sql, params).then((r) => r.rows);

  const [clinics, doctors, appointments, [stats]] = await Promise.all([
    q("SELECT id, name FROM clinics ORDER BY id", []),
    q(`SELECT id, name, slot_minutes, max_overbook,
              CASE WHEN delay_day = $2 THEN delay_minutes ELSE 0 END AS delay_minutes, -- yesterday's delay is not today's
              to_char(day_start, 'HH24:MI') AS day_start, to_char(day_end, 'HH24:MI') AS day_end
       FROM doctors WHERE clinic_id = $1 ORDER BY id`),
    q(`SELECT a.id, a.doctor_id, to_char(a.start_time, 'HH24:MI') AS time, a.seat, a.status, a.reason,
              p.name AS patient, p.phone
       FROM appointments a JOIN patients p ON p.id = a.patient_id
       WHERE a.clinic_id = $1 AND a.day = $2 AND a.status <> 'cancelled'
       ORDER BY a.start_time, a.seat`),
    // The goals, measured live: no-shows, wait time, clinic cancellations, messaging cost.
    q(`SELECT count(*) FILTER (WHERE status <> 'cancelled')::int                   AS appointments,
              count(*) FILTER (WHERE status = 'confirmed')::int                    AS confirmed,
              count(*) FILTER (WHERE status = 'no_show')::int                      AS no_shows,
              count(*) FILTER (WHERE cancelled_by = 'clinic')::int                 AS clinic_cancels,
              round(avg(extract(epoch FROM started_at - checked_in_at) / 60))::int AS avg_wait_minutes,
              (SELECT sum(cost_paise) / count(DISTINCT appointment_id) FROM messages
               WHERE appointment_id IN (SELECT id FROM appointments WHERE clinic_id = $1 AND day = $2))::int
                                                                                  AS msg_paise_per_appt
       FROM appointments WHERE clinic_id = $1 AND day = $2`),
  ]);
  res.json({ day, clinics, doctors, appointments, stats });
});

// Phone booking: find the caller by the start of their number.
router.get("/patients", async (req, res) => {
  const phone = String(req.query.phone || "").replace(/\D/g, "");
  if (phone.length < 4) return res.json([]);
  const { rows } = await pool.query("SELECT id, name, phone FROM patients WHERE phone LIKE $1 || '%' LIMIT 10", [phone]);
  res.json(rows);
});

router.post("/patients", async (req, res) => {
  const name = String(req.body.name || "").trim();
  const phone = String(req.body.phone || "").replace(/\D/g, "").slice(-10);
  if (name.length < 2 || phone.length !== 10) throw httpError(400, "Enter a name and a 10-digit mobile number");
  const { rows } = await pool.query(
    "INSERT INTO patients (name, phone, has_whatsapp) VALUES ($1, $2, $3) RETURNING id, name, phone",
    [name, phone, req.body.hasWhatsapp !== false]);
  res.status(201).json(rows[0]);
});

router.post("/appointments", async (req, res) => {
  const { doctorId, patientId, day, startTime, overbook, reason, source } = req.body;
  if (!Number.isInteger(doctorId) || !Number.isInteger(patientId) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(startTime)) {
    throw httpError(400, "doctorId, patientId, day (YYYY-MM-DD) and startTime (HH:MM) are required");
  }
  const result = await bookSlot({
    doctorId, patientId, day, startTime,
    overbook: overbook === true,
    reason: reason || null,
    source: source || "phone",
    idempotencyKey: req.get("Idempotency-Key") || null,
  });
  res.status(result.replay ? 200 : 201).json({ ...result, link: patientLink(result.appointment.id) });
});

// Confirm, check in, send in, done, no-show, cancel.
router.patch("/appointments/:id", async (req, res) => {
  const { status, by } = req.body;
  if (!ALLOWED_FROM[status]) throw httpError(400, "Unknown status");

  const appointment = await tx(async (db) => {
    const { rows: [a] } = await db.query(
      `UPDATE appointments SET status = $1,
         cancelled_by  = CASE WHEN $1 = 'cancelled' THEN $4 END,
         checked_in_at = CASE WHEN $1 = 'checked_in' THEN now() ELSE checked_in_at END,
         started_at    = CASE WHEN $1 = 'in_consultation' THEN now() ELSE started_at END
       WHERE id = $2 AND status = ANY($3) RETURNING *`,
      [status, req.params.id, ALLOWED_FROM[status], by === "clinic" ? "clinic" : "patient"]);
    if (!a) throw httpError(409, `Can't change this appointment to "${status}" now`);

    // The clinic cancelled, so the patient must be told, or they travel for nothing. (If the patient cancelled, they know.)
    if (a.cancelled_by === "clinic") await queueMessage(db, a.id, "cancelled");

    // No extra staff work: "Send in" tells us how late the doctor is. Patients see it on their link.
    // Only today's visits count, and the delay is stamped with today's date so it never carries over to tomorrow.
    if (status === "in_consultation") {
      await db.query(
        `UPDATE doctors SET delay_day = $2,
           delay_minutes = GREATEST(0, extract(epoch FROM (now() AT TIME ZONE 'Asia/Kolkata') - ($2::date + $3::time)) / 60)
         WHERE id = $1 AND $2::date = (now() AT TIME ZONE 'Asia/Kolkata')::date`, [a.doctor_id, a.day, a.start_time]);
    }
    await notify(db, a.clinic_id);
    return a;
  });
  res.json(appointment);
});

// Overbooking is the doctor's choice: 0 = off, or 1-2 extra patients per slot.
router.patch("/doctors/:id", async (req, res) => {
  const maxOverbook = Number(req.body.maxOverbook);
  if (![0, 1, 2].includes(maxOverbook)) throw httpError(400, "maxOverbook must be 0, 1 or 2");
  await tx(async (db) => {
    const { rows: [d] } = await db.query("UPDATE doctors SET max_overbook = $1 WHERE id = $2 RETURNING clinic_id", [maxOverbook, req.params.id]);
    if (!d) throw httpError(404, "Doctor not found");
    await notify(db, d.clinic_id);
  });
  res.json({ ok: true });
});

router.get("/events", openStream);

module.exports = router;

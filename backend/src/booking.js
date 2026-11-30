// The tricky part: a slot is NEVER double-booked, even when 200 people try at the same moment.
const { pool, tx, notify, httpError } = require("./db");
const { queueMessage } = require("./messages");

const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const nowIST = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 16); // 'YYYY-MM-DD HH:MM'

async function bookSlot({ doctorId, patientId, day, startTime, overbook, reason, source, idempotencyKey }) {
  // Same request retried on a bad network? Return the first result instead of booking again.
  if (idempotencyKey) {
    const { rows } = await pool.query("SELECT * FROM appointments WHERE idempotency_key = $1", [idempotencyKey]);
    if (rows[0]) return { appointment: rows[0], replay: true };
  }

  const { rows: [doctor] } = await pool.query("SELECT * FROM doctors WHERE id = $1", [doctorId]);
  if (!doctor) throw httpError(404, "Doctor not found");
  const t = minutes(startTime), from = minutes(doctor.day_start);
  if (t < from || t + doctor.slot_minutes > minutes(doctor.day_end) || (t - from) % doctor.slot_minutes) {
    throw httpError(400, "Not a valid slot for this doctor");
  }
  if (`${day} ${startTime}` < nowIST()) throw httpError(400, "This slot is in the past");
  if (overbook && !doctor.max_overbook) throw httpError(403, "This doctor has not allowed overbooking");

  // Seat 1 = normal booking. Seats 2..(1 + max_overbook) exist only if the doctor allows overbooking.
  const lastSeat = overbook ? 1 + doctor.max_overbook : 1;

  return tx(async (db) => {
    for (let seat = 1; seat <= lastSeat; seat++) {
      // The unique index allows ONE active row per (doctor, day, time, seat). When many requests race,
      // Postgres lets exactly one insert win; the others "DO NOTHING" and get no row back.
      const { rows: [appointment] } = await db.query(
        `INSERT INTO appointments (clinic_id, doctor_id, patient_id, day, start_time, seat, reason, source, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT DO NOTHING RETURNING *`,
        [doctor.clinic_id, doctorId, patientId, day, startTime, seat, reason, source, idempotencyKey]);

      if (appointment) {
        await queueMessage(db, appointment.id, "booking"); // same transaction: booking + message, or neither
        await notify(db, doctor.clinic_id);                // live update for receptionist screens
        return { appointment };
      }
    }
    throw httpError(409, "Sorry, this slot was just taken");
  });
}

module.exports = { bookSlot, nowIST };

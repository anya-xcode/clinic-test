// WhatsApp/SMS under ₹1 per appointment, by construction:
// only 3 kinds of message (booking link, one reminder, and a notice if the CLINIC cancels), and
// UNIQUE(appointment_id, kind) means each is sent at most once. Worst case 3 × ₹0.15 = ₹0.45.
// Delay updates are free: they are shown on the link instead.
const { pool } = require("./db");
const { patientLink } = require("./token");

const COST_PAISE = { whatsapp: 12, sms: 15 }; // approx. Indian WhatsApp utility template / DLT transactional SMS

// `db` can be a transaction, so a booking and its message commit together (outbox pattern).
async function queueMessage(db, appointmentId, kind) {
  const { rows: [a] } = await db.query(
    `SELECT a.id, a.day, to_char(a.start_time, 'HH24:MI') AS time, p.has_whatsapp, c.name AS clinic, d.name AS doctor
     FROM appointments a
     JOIN patients p ON p.id = a.patient_id
     JOIN doctors d ON d.id = a.doctor_id
     JOIN clinics c ON c.id = a.clinic_id
     WHERE a.id = $1`, [appointmentId]);

  const channel = a.has_whatsapp ? "whatsapp" : "sms";
  // Minimum needed: clinic, doctor, time, link. No patient name, no reason for visit, no specialty.
  const body = kind === "cancelled"
    ? `${a.clinic}: sorry, your visit with ${a.doctor} on ${a.day} at ${a.time} is cancelled by the clinic. Please call us to rebook.`
    : `${a.clinic}: visit with ${a.doctor} on ${a.day} at ${a.time}. Confirm or cancel: ${patientLink(a.id)}`;
  await db.query(
    `INSERT INTO messages (appointment_id, kind, channel, cost_paise, body)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [a.id, kind, channel, COST_PAISE[channel], body]);
}

// One reminder, only for visits in the next 24h that are STILL unconfirmed (not booked in the last hour).
async function queueReminders() {
  const { rows } = await pool.query(
    `SELECT id FROM appointments
     WHERE status = 'booked'
       AND created_at < now() - interval '1 hour'
       AND day + start_time BETWEEN (now() AT TIME ZONE 'Asia/Kolkata')
                                AND (now() AT TIME ZONE 'Asia/Kolkata') + interval '24 hours'`);
  for (const { id } of rows) await queueMessage(pool, id, "reminder"); // duplicates are ignored by the UNIQUE
}

// FOR UPDATE SKIP LOCKED: several server instances can run this at once and no message is sent twice.
async function sendQueued() {
  const { rows } = await pool.query(
    `UPDATE messages SET status = 'sent'
     WHERE id IN (SELECT id FROM messages WHERE status = 'queued' LIMIT 100 FOR UPDATE SKIP LOCKED)
     RETURNING channel, body`);
  for (const m of rows) console.log(`[${m.channel}] ${m.body}`); // real system: call the WhatsApp / SMS provider here
  return rows.length;
}

function startMessageWorker() {
  setInterval(async () => {
    try {
      await queueReminders();
      while ((await sendQueued()) === 100); // keep going until the queue is empty
    } catch (e) {
      console.error("message worker:", e.message);
    }
  }, 10_000);
}

module.exports = { queueMessage, queueReminders, startMessageWorker };

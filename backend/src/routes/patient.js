// The patient's link: /p/<token>. No app, no login, no JavaScript needed.
// Plain server-rendered HTML (~1 KB) so it opens fast on an ₹8,000 phone on patchy data.
const router = require("express").Router();
const { pool, notify } = require("../db");
const { readToken } = require("../token");

// Health data: we select ONLY what the patient needs. No patient name/phone, no reason, no specialty.
// The doctor's delay counts only if it was measured on the day of this visit (delay_day), never a day before.
async function findForPatient(id) {
  const { rows } = await pool.query(
    `SELECT c.name AS clinic, d.name AS doctor, x.delay AS delay_minutes, a.day, to_char(a.start_time, 'HH24:MI') AS time,
            a.status, a.day = (now() AT TIME ZONE 'Asia/Kolkata')::date AS is_today,
            to_char(a.start_time + make_interval(mins => x.delay), 'HH24:MI') AS come_by
     FROM appointments a JOIN clinics c ON c.id = a.clinic_id JOIN doctors d ON d.id = a.doctor_id,
          LATERAL (SELECT CASE WHEN d.delay_day = a.day THEN d.delay_minutes ELSE 0 END AS delay) x
     WHERE a.id = $1`, [id]);
  return rows[0];
}

const STATUS_TEXT = {
  booked: "Please confirm that you are coming.",
  confirmed: "Confirmed. See you soon!",
  checked_in: "You are checked in.",
  in_consultation: "You are with the doctor.",
  done: "Visit completed.",
  no_show: "This visit was missed. Please call the clinic to rebook.",
  cancelled: "This visit is cancelled.",
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function render(a) {
  if (!a) return "<h1>Link not valid</h1><p>Please call the clinic.</p>";
  const date = new Date(`${a.day}T00:00`).toDateString().slice(0, 10);
  const canConfirm = a.status === "booked";
  const canCancel = ["booked", "confirmed"].includes(a.status);
  return `
    <h1>${esc(a.clinic)}</h1>
    <p>${esc(a.doctor)}<br><b>${date}, ${a.time}</b></p>
    <p class="s">${STATUS_TEXT[a.status]}</p>
    ${a.is_today && a.delay_minutes > 0 && canCancel
      ? `<p class="d">The doctor is running about ${a.delay_minutes} min late. Please come by ${a.come_by}.</p>` : ""}
    ${canConfirm ? `<form method="post"><button name="action" value="confirm">Confirm / पक्का करें</button></form>` : ""}
    ${canCancel ? `<form method="post" onsubmit="return confirm('Cancel this visit?')">
      <button class="c" name="action" value="cancel">Cancel / रद्द करें</button></form>` : ""}`;
}

function sendPage(res, html) {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" });
  res.send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Your appointment</title><style>
*{box-sizing:border-box}body{font:18px/1.5 system-ui,sans-serif;max-width:420px;margin:0 auto;padding:16px;color:#111}
h1{font-size:22px;margin:0 0 8px}.s{font-weight:600}.d{background:#fff4d6;padding:8px;border-radius:6px}
button{width:100%;padding:14px;margin:6px 0;font-size:18px;border:0;border-radius:8px;background:#0a7d4f;color:#fff}
.c{background:#eee;color:#b00020}</style></head><body>${html}</body></html>`);
}

// GET only reads. WhatsApp/SMS apps open links to make previews, so a GET must never confirm or cancel.
router.get("/:token", async (req, res) => {
  const id = readToken(req.params.token);
  sendPage(res, render(id && (await findForPatient(id))));
});

// action -> [new status, statuses it is allowed from]
const ACTIONS = { confirm: ["confirmed", ["booked"]], cancel: ["cancelled", ["booked", "confirmed"]] };

router.post("/:token", async (req, res) => {
  const id = readToken(req.params.token);
  const action = ACTIONS[req.body.action];
  if (id && action) {
    const { rows: [a] } = await pool.query(
      `UPDATE appointments SET status = $2, cancelled_by = CASE WHEN $2 = 'cancelled' THEN 'patient' END
       WHERE id = $1 AND status = ANY($3) AND day + start_time > now() AT TIME ZONE 'Asia/Kolkata'
       RETURNING clinic_id`, [id, ...action]);
    if (a) await notify(pool, a.clinic_id); // receptionist screen updates by itself; a cancel frees the slot
  }
  res.redirect(303, req.originalUrl); // Post/Redirect/Get: refreshing the page never repeats the action
});

module.exports = router;

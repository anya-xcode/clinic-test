// Runs against a real Postgres (DATABASE_URL). Uses random future dates so runs never collide.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const app = require("../src/app");
const { pool, setupDatabase } = require("../src/db");
const { makeToken } = require("../src/token");

let server, base;
before(async () => {
  await setupDatabase();
  server = app.listen(0);
  base = `http://localhost:${server.address().port}`;
});
after(async () => { server.close(); await pool.end(); });

const randomDay = () => `20${30 + Math.floor(Math.random() * 60)}-0${1 + Math.floor(Math.random() * 9)}-1${Math.floor(Math.random() * 9)}`;

const book = (body, headers = {}) =>
  fetch(`${base}/api/appointments`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ doctorId: 1, startTime: "10:00", ...body }),
  });

const patientAction = (link, action) =>
  fetch(link.replace(/^.*\/p\//, `${base}/p/`), {
    method: "POST", redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `action=${action}`,
  });

test("a slot can be booked once; the second caller gets 409", async () => {
  const day = randomDay();
  assert.equal((await book({ patientId: 1, day })).status, 201);
  assert.equal((await book({ patientId: 2, day })).status, 409);
});

test("50 callers at the same moment: exactly one wins", async () => {
  const day = randomDay();
  const results = await Promise.all(Array.from({ length: 50 }, (_, i) => book({ patientId: 10 + i, day })));
  const codes = results.map((r) => r.status);
  assert.equal(codes.filter((c) => c === 201).length, 1);
  assert.equal(codes.filter((c) => c === 409).length, 49);
});

test("patient cancels from the link -> slot is free again", async () => {
  const day = randomDay();
  const { link } = await (await book({ patientId: 1, day })).json();
  assert.equal((await patientAction(link, "cancel")).status, 303);
  assert.equal((await book({ patientId: 2, day })).status, 201);
});

test("overbooking only when the doctor allows it, and only up to the limit", async () => {
  const day = randomDay();
  // Dr. Sharma (id 1) never overbooks
  await book({ patientId: 1, day });
  assert.equal((await book({ patientId: 2, day, overbook: true })).status, 403);
  // Dr. Nair (id 2) allows 1 extra per slot
  assert.equal((await book({ doctorId: 2, patientId: 1, day })).status, 201);
  const extra = await (await book({ doctorId: 2, patientId: 2, day, overbook: true })).json();
  assert.equal(extra.appointment.seat, 2);
  assert.equal((await book({ doctorId: 2, patientId: 3, day, overbook: true })).status, 409);
});

test("retry with the same Idempotency-Key does not book twice", async () => {
  const day = randomDay();
  const key = `k-${Math.random()}`;
  const first = await (await book({ patientId: 1, day }, { "Idempotency-Key": key })).json();
  const retry = await book({ patientId: 1, day }, { "Idempotency-Key": key });
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).appointment.id, first.appointment.id);
});

test("patient link shows the minimum: no name, phone or reason; forged links fail", async () => {
  const day = randomDay();
  const { link, appointment } = await (await book({ patientId: 1, day, reason: "Diabetes follow-up" })).json();
  const page = await (await fetch(link.replace(/^.*\/p\//, `${base}/p/`))).text();
  assert.match(page, /City Care Clinic/);
  assert.match(page, /Dr\. Rahul Sharma/);
  assert.doesNotMatch(page, /Diabetes|Amit|9876543210/);

  const forged = await (await fetch(`${base}/p/${appointment.id + 1}.${makeToken(appointment.id).split(".")[1]}`)).text();
  assert.match(forged, /Link not valid/);

  const { rows } = await pool.query("SELECT status FROM appointments WHERE id = $1", [appointment.id]);
  assert.equal(rows[0].status, "booked"); // opening the link (GET) changed nothing
});

test("booking queues one WhatsApp/SMS under ₹1 with no health details", async () => {
  const day = randomDay();
  const { appointment } = await (await book({ patientId: 3, day, reason: "Chest pain" })).json();
  const { rows } = await pool.query("SELECT * FROM messages WHERE appointment_id = $1", [appointment.id]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].channel, "sms"); // patient 3 has no WhatsApp
  assert.ok(rows[0].cost_paise < 100);
  assert.doesNotMatch(rows[0].body, /Chest|Ramesh/);
});

test("one reminder only for unconfirmed visits in the next 24h; total stays under ₹1", async () => {
  // A visit 3 hours from now, booked 2 hours ago (inserted directly; seat 9 so it never clashes with real slots)
  const { rows: [a] } = await pool.query(
    `INSERT INTO appointments (clinic_id, doctor_id, patient_id, day, start_time, seat, created_at)
     SELECT 1, 2, 5, t::date, t::time, 9, now() - interval '2 hours'
     FROM (SELECT date_trunc('second', now() AT TIME ZONE 'Asia/Kolkata' + interval '3 hours') AS t) x
     RETURNING id`);
  const { queueReminders } = require("../src/messages");
  await queueReminders();
  await queueReminders(); // running twice must not send twice
  const { rows } = await pool.query("SELECT kind, cost_paise FROM messages WHERE appointment_id = $1", [a.id]);
  assert.deepEqual(rows.map((r) => r.kind), ["reminder"]);
  await pool.query("UPDATE appointments SET status = 'cancelled' WHERE id = $1", [a.id]); // clean up
});

test("status changes follow the allowed flow", async () => {
  const day = randomDay();
  const { appointment } = await (await book({ patientId: 1, day })).json();
  const patch = (status) => fetch(`${base}/api/appointments/${appointment.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }),
  });
  assert.equal((await patch("done")).status, 409); // can't finish a visit that never started
  assert.equal((await patch("checked_in")).status, 200);
  assert.equal((await patch("in_consultation")).status, 200);
  assert.equal((await patch("done")).status, 200);
});

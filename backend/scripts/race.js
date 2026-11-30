// LOAD DEMO: "200 people try to take the same freed slot at the same moment, and exactly one gets it."
// Usage: start the server, then `npm run race` (API_URL defaults to http://localhost:PORT from .env)
const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5000}`;
const PEOPLE = Number(process.env.PEOPLE) || 200;
// Every run leaves its slot booked, so pick from ~2.8 million far-future days (2100-9899): a rerun never lands on a used one.
const day = new Date(Date.UTC(2100 + Math.floor(Math.random() * 7800), 0, 1 + Math.floor(Math.random() * 365))).toISOString().slice(0, 10);
const slot = { doctorId: 1, day, startTime: "11:00" };

const book = (patientId) =>
  fetch(`${API}/api/appointments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...slot, patientId, source: "app" }),
  });

async function main() {
  // 1. Someone books the slot...
  const first = await (await book(1)).json();
  if (!first.link) throw new Error(`setup booking failed: ${JSON.stringify(first)}`);

  // 2. ...and cancels it from their WhatsApp link. The slot is now free.
  await fetch(first.link.replace(/^.*\/p\//, `${API}/p/`), {
    method: "POST", redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "action=cancel",
  });
  console.log(`Freed slot: Dr. #${slot.doctorId}, ${day} ${slot.startTime}`);

  // 3. 200 different patients (seeded "Caller 1..200" = ids 6..205) grab it at the same moment.
  const started = Date.now();
  const results = await Promise.all(Array.from({ length: PEOPLE }, (_, i) =>
    book(6 + i).then((r) => r.status).catch(() => "network error")));
  const ms = Date.now() - started;

  // 4. Check the database itself (through the receptionist's view), not just the HTTP codes.
  const view = await (await fetch(`${API}/api/day?clinicId=1&date=${day}`)).json();
  const holders = view.appointments.filter((a) => a.doctor_id === slot.doctorId && a.time === slot.startTime);

  const count = (code) => results.filter((s) => s === code).length;
  console.log(`\n${PEOPLE} requests in ${ms} ms`);
  console.log(`  201 booked   : ${count(201)}`);
  console.log(`  409 taken    : ${count(409)}`);
  console.log(`  other errors : ${PEOPLE - count(201) - count(409)}`);
  console.log(`  rows holding the slot in DB: ${holders.length} (${holders[0]?.patient})`);

  const pass = count(201) === 1 && count(409) === PEOPLE - 1 && holders.length === 1;
  console.log(pass ? "\nPASS: exactly one person got the slot." : "\nFAIL");
  process.exit(pass ? 0 : 1);
}

main().catch((e) => { console.error(e.message); process.exit(1); });

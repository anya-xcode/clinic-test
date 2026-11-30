// LOAD DEMO 2: morning peak. Target is 1,000 bookings per MINUTE; we fire 1,000 at ONCE (much harsher)
// while 200 receptionist screens load, and check the screen still loads well under 2 seconds.
// Usage: start the server, then `npm run burst`
const API = process.env.API_URL || `http://localhost:${process.env.PORT || 5000}`;
const year = 2100 + Math.floor(Math.random() * 7800); // a fresh year on every run (2100-9899), so earlier runs never block these slots

// 1,000 different slots: Dr. 1 and Dr. 2 have 16 slots a day (09:00-13:00, every 15 min), over 32 days.
const slots = Array.from({ length: 1000 }, (_, i) => ({
  doctorId: 1 + (i % 2),
  day: new Date(Date.UTC(year, 0, 1 + Math.floor(i / 32))).toISOString().slice(0, 10),
  startTime: new Date((9 * 60 + 15 * (Math.floor(i / 2) % 16)) * 60000).toISOString().slice(11, 16),
}));

const timed = async (url, options) => {
  const start = Date.now();
  const res = await fetch(url, options).catch(() => ({ status: "error" }));
  return { status: res.status, ms: Date.now() - start };
};
const p95 = (results) => results.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(results.length * 0.95) - 1];

async function main() {
  const start = Date.now();
  const [bookings, screens] = await Promise.all([
    Promise.all(slots.map((s, i) => timed(`${API}/api/appointments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...s, patientId: 6 + (i % 200) }),
    }))),
    Promise.all(Array.from({ length: 200 }, () => timed(`${API}/api/day?clinicId=1`))),
  ]);

  const ok = bookings.filter((r) => r.status === 201).length;
  console.log(`1000 bookings + 200 screen loads, all at once, finished in ${Date.now() - start} ms`);
  console.log(`  bookings OK : ${ok}/1000, p95 ${p95(bookings)} ms`);
  console.log(`  screen load : p95 ${p95(screens)} ms (target < 2000 ms)`);
  const pass = ok === 1000 && p95(screens) < 2000;
  console.log(pass ? "PASS" : "FAIL");
  process.exit(pass ? 0 : 1);
}

main();

# Demo script

How to present this project in an interview: what to prepare, what to click, what to say, and in what order.
The full version takes about 15 minutes. If you only get 5, use [the short version](#3-the-5-minute-version).

**The rule for every feature:** say the **directive**, show **what you built**, then show the **proof** (a live result, a test, or 3 lines of code).
Interviewers remember proof, not features.

---

## 1. Before the interview

### The day before

- [ ] `git pull`, then rebuild the frontend: `cd frontend && npm install && npm run build`.
- [ ] Run the whole demo **on a local Postgres**, not Neon. The load demos send thousands of queries. A database in another country makes them slow, and if the Wi-Fi drops, the demo dies. On Linux (Ubuntu/Debian):
  ```bash
  sudo apt install postgresql
  sudo -u postgres createuser --superuser "$USER"
  sudo -u postgres psql -c "ALTER USER \"$USER\" PASSWORD 'clinic';"
  createdb clinic
  ```
  Then in `backend/.env`: `DATABASE_URL=postgres://YOUR_LINUX_USER:clinic@localhost:5432/clinic`
- [ ] `cd backend && npm test`. All 11 must pass.
- [ ] Rehearse once with a timer. Then rehearse again.
- [ ] Save screenshots of a passing `npm run race` and `npm run burst`. They are your backup if something fails live.

### On the morning of the interview

- [ ] **Start from a fresh database.** The sample visits are created with *today's* date, only when the database is empty. Stop the backend first, or `dropdb` will refuse:
  ```bash
  dropdb clinic && createdb clinic
  cd backend && npm start          # creates tables + today's sample visits
  ```
- [ ] **Check the clock.** Doctors work 09:00–13:00 (India time). After 13:00 there is nothing left to book today. If your interview is in the afternoon, widen the hours for the demo:
  ```bash
  psql clinic -c "UPDATE doctors SET day_start = '08:00', day_end = '20:00' WHERE clinic_id = 1;"
  ```
  If they ask, say: "Working hours are data. I widened them so the demo works at any time of day."
- [ ] **Set up the doctor-delay demo** ([step 7](#step-7--the-doctor-is-late-with-no-extra-work-1-min)). About 30 minutes before the interview, book Amit into Dr. Rahul Sharma's **next free slot**, and Priya into a slot **later** today.

### 10 minutes before

- [ ] Nothing else is using port 5000. If something is, set `PORT=5050` in `backend/.env`.
- [ ] Backend is running (`npm start` in `backend/`) and http://localhost:5000/api/health shows `{"ok":true,...}`.
- [ ] Run `npm run race` once to warm everything up.
- [ ] Lay out your screen:

  | Where | What |
  |---|---|
  | Left half | **Receptionist screen A**: http://localhost:5000 |
  | Right half | **Receptionist screen B** (same URL, second window). Patient links will open here in phone size. |
  | Terminal 1 | The backend's output. WhatsApp/SMS messages are printed here. |
  | Terminal 2 | Open in `backend/`, ready for `npm run race` |
  | Editor | Tabs open: `schema.sql`, `booking.js`, `patient.js`, `docs/DESIGN.md` |

- [ ] Zoom the browser to 125–150% so it's readable over screen share. Close Slack, mail and notifications.

---

## 2. The demo, step by step

| # | Step | Directive it proves | Time |
|---|---|---|---|
| 1 | Opening | the problem | 1 min |
| 2 | Phone booking | works for phone bookings | 2 min |
| 3 | Patient link | no app/login, ₹8,000 phone, health data, single source of truth | 2 min |
| 4 | Never double-booked + **200-person race** | the core rule + the required load demo | 3 min |
| 5 | Overbooking | only when the doctor chooses | 1 min |
| 6 | Cancellations and messages | messaging < ₹1, clinic-cancellation goal | 1.5 min |
| 7 | Doctor delay | wait-time goal, no extra staff work | 1 min |
| 8 | Scale | < 2 s at peak, 18-month target | 2 min |
| 9 | Goals, gaps, next steps | honesty, seniority | 1.5 min |

Why this order: show the product first so they know what a "slot" is, then the hardest part (the race) while they're still fresh, then the rest.

### Step 1 — Opening (1 min)

**Do:** Nothing yet. Have the receptionist screen visible.

> **Say:** "The clinic chain has 22% no-shows, a 55-minute average wait, and an app with a poor rating. Most bookings come over the phone, and patients use cheap phones on patchy data.
>
> So I built two things. First, a **receptionist screen**: the single source of truth for the day, and it updates live. Second, a **patient link** sent by WhatsApp or SMS, where the patient taps Confirm or Cancel, with no app and no login.
>
> Underneath is one Node service and one Postgres database. The hardest rule, never double-booking a slot even when 200 people grab it at once, is enforced **by the database itself**, and I'll prove that live."

### Step 2 — Phone booking (2 min)

**Do:**
1. Pick **Dr. Rahul Sharma**. Click **+ Book** on a free slot.
2. Type `98765` in the phone box. Matching patients appear.
3. In **Reason**, type `Chest pain`.
4. Click **Book Ramesh Yadav**.
5. Point at Terminal 1. Within 10 seconds an `[sms]` line appears.

> **Say:** "A patient calls. The receptionist types the first digits of the number, and the patient appears. Families share phones, so the phone number is **not** unique; the receptionist just picks the right person. New callers are added in the same box.
>
> The reason, 'chest pain', is **staff-only**. It never goes into a link or a message.
>
> Ramesh has a basic phone, so he gets **SMS**; everyone else gets WhatsApp. Here is the message: clinic, doctor, date, time and a link. No name, no reason."

**Proof if asked:** `messages.js` builds the message from clinic, doctor, date and time only, and a test checks that "Chest pain" is not in it.

### Step 3 — The patient's link (2 min)

**Do:**
1. Book another patient (e.g. **Sneha Patel**) and click **Open the patient's link (demo)**. Drag that tab into the right-hand window.
2. Press `Ctrl+Shift+M` (`Cmd+Shift+M` on Mac) in DevTools for phone size. In the Network tab, choose **3G**. Reload: it's still instant.
3. Tap **Confirm**. Watch the **left** window: the badge turns to *confirmed* by itself.

> **Say:** "This is all the patient sees: clinic, doctor, date and time. No name, no reason, and no doctor specialty, because 'Dr. X, Oncology' already says why you're going.
>
> It's about 1 KB of plain HTML with **no JavaScript**, so it opens on any phone, even on slow 3G. The buttons are in English and Hindi.
>
> The link is signed with a secret (HMAC), so nobody can guess or change it, and the patient needs no login.
>
> One detail: WhatsApp opens links to build previews. If opening the link confirmed the visit, a preview bot could confirm it. So **opening never changes anything**; only the button press does.
>
> And look: the receptionist did nothing, and their screen updated live. That's Server-Sent Events, triggered by Postgres NOTIFY when the change commits."

### Step 4 — Never double-booked, and the 200-person race (3 min)

**Do (in the UI):**
1. In **both** windows, click **+ Book** on the **same** free slot so both forms are open.
2. Book a patient in window A. Window B's grid updates live.
3. Now book a different patient in window B. It shows **"Sorry, this slot was just taken"**.

> **Say:** "Two receptionists, same slot, same moment. The first one wins; the second gets a clear message instead of a double booking."

**Do (the required load demo):** in Terminal 2, run `npm run race`.

> **Say while it runs:** "This is the load demo from the brief. Someone books a slot, cancels it from their link so it's free again, and then **200 different patients** try to take it at the same instant."

**Point at the output:** `201 booked: 1`, `409 taken: 199`, `rows holding the slot in DB: 1`, `PASS`.

**Do:** Open `schema.sql` at the `one_active_booking_per_seat` index, then `booking.js` at the `INSERT … ON CONFLICT DO NOTHING`.

> **Say:** "The whole guarantee is these three lines: a **unique index** on doctor, day, time and seat, counting only *active* bookings. Booking is a single INSERT. Postgres lets exactly one insert win, and the others get nothing back, so we return 409.
>
> There's no 'check, then insert' gap, no application lock and no Redis. It stays correct with one server or fifty.
>
> And because cancelled rows drop out of the index, a cancelled slot is free again instantly, while the old row stays for history."

**Likely questions:** why not `SELECT … FOR UPDATE`? Why not Redis? See [INTERVIEW_QA](INTERVIEW_QA.md) Q1–Q4.

### Step 5 — Overbooking is the doctor's choice (1 min)

**Do:**
1. Switch to **Dr. Ananya Nair** (her overbooking is set to "+1 per slot"). Book a slot; a **+ Overbook** button appears on it. Book a second patient; they get an **overbooked** badge, and the button disappears.
2. Switch to **Dr. Rahul Sharma** (overbooking "Off"): no **+ Overbook** button anywhere.

> **Say:** "Overbooking is the doctor's decision, not the receptionist's. Each extra patient takes a numbered *seat*, and the same unique index guards every seat. So 'never double-booked unless the doctor allows it, and never beyond what they allow' is enforced by the database, not just hidden in the UI.
>
> In the real product, only the doctor's login could change this setting. Here it's on the screen for the demo."

### Step 6 — Cancellations and messages (1.5 min)

**Do:**
1. In the patient-link window, tap **Cancel** on a link. On the left, the visit disappears and **+ Book** comes back on that slot.
2. On another visit, click **Clinic cancel**. The dialog says the patient will get a message. Confirm it.
3. Point at Terminal 1: `...is cancelled by the clinic. Please call us to rebook.` Point at the **Clinic cancels** and **Msg cost / appt** numbers in the stats bar.

> **Say:** "If a patient cancels, the slot is free instantly for the next caller. If the **clinic** cancels, the patient is told, so nobody travels for nothing, and the cancel is tagged *clinic* so management can track the goal of fewer than 15 a quarter.
>
> Messaging must stay under ₹1 an appointment. There are only three message types: the booking link, **one** reminder only if the patient hasn't confirmed, and a notice if the clinic cancels. A database rule allows each one once. At about ₹0.15 each, the worst case is ₹0.45. Delay updates cost nothing because they're shown on the link, not pushed."

### Step 7 — The doctor is late, with no extra work (1 min)

Needs the setup from the morning checklist (Amit's slot already passed, Priya later today).

**Do:**
1. On Amit's visit: **Check in**, then **Send in**. The doctor's tab now shows **+N m late**.
2. Open Priya's link: *"The doctor is running about N min late. Please come by HH:MM."*

> **Say:** "Staff never type a delay. The receptionist already clicks 'Send in'; at that moment we know how late the doctor is. Every waiting patient's link shows it, so they wait at home instead of in the clinic. That's how we attack the 55-to-30-minute wait goal with zero extra work. The delay counts only for today, so tomorrow starts clean."

⚠️ Don't press **Send in** on a sample visit from early morning. It will say the doctor is hours late.

### Step 8 — Scale (2 min)

**Do:** in Terminal 2, run `npm run burst`.

> **Say while it runs:** "The 18-month target is 1,000 bookings a **minute** at peak. This fires 1,000 bookings at the **same instant**, which is much harsher, while 200 receptionist screens load."

**Point at:** `bookings OK: 1000/1000` and `screen load p95` well under 2,000 ms.
Terminal 1 then fills with 1,000 message lines, one per booking. That's expected, and it's why this step comes after the message demos.

> **Say:** "Some quick numbers. 1,000 a minute is about 17 a second, which is easy for one Postgres. Two bookings only compete if they're for the *same* doctor, day and time, so 1,500 clinics hardly ever touch the same row. 1,500 live screens are 1,500 open connections, which one Node process can hold. With several servers, each one listens to Postgres, so every server hears every change. No Redis needed.
>
> For production at that size, I'd add PgBouncer, a read replica for reports, and monthly partitions for old appointments. The cost works out to about ₹0.02 an appointment for infrastructure; messaging is the real cost, and it has a hard cap."

Point to the scale table in [DESIGN.md §4](DESIGN.md#4-holding-at-the-18-month-target) if they want detail.

### Step 9 — Goals, honest gaps, next steps (1.5 min)

**Do:** Point at the stats bar: Appointments, Confirmed, No-shows, Avg wait, Clinic cancels, Msg cost / appt.

> **Say:** "Every goal in the brief is measured live from the same data: no-shows, wait time from check-in to start, clinic cancellations, and message cost.
>
> What I did **not** build, on purpose, to keep it small:
> - **Staff login.** Right now anyone with the server address could read the receptionist data. In production, the clinic comes from the logged-in session, not the URL. That's the first thing I'd add.
> - **Real WhatsApp/SMS sending.** The worker prints messages; the next step is a provider with delivery receipts.
> - **Doctor leave and per-day schedules**, which are the main cause of clinic cancellations.
>
> Every directive maps to a mechanism and a test, and the trade-offs I made are written up in DESIGN section 6."

Saying the gaps **before** they ask shows you understand the system, not just the happy path.

---

## 3. The 5-minute version

1. **Opening** (30 s): the problem, plus "receptionist screen + no-login link + one Postgres".
2. **Book a phone caller → open their link → tap Confirm → the screen updates by itself** (1.5 min). Mention: no login, no JS, no reason on the link.
3. **`npm run race`** (1.5 min): 200 people, exactly 1 gets the slot.
4. **Show the 3-line unique index** (30 s): "the database enforces it, not my code".
5. **Gaps and next steps** (1 min): staff login, real messaging, doctor leave.

---

## 4. Explaining the code (if they ask "walk me through it")

Show files in this order. Spend one or two sentences on each, and don't read code line by line.

| File | One-line explanation |
|---|---|
| [schema.sql](../backend/src/sql/schema.sql) | "The unique index on active bookings is the double-booking guarantee." |
| [booking.js](../backend/src/booking.js) | "One INSERT … ON CONFLICT DO NOTHING per seat. A row back means you won; none means 409." |
| [token.js](../backend/src/token.js) | "The link is the appointment id plus an HMAC signature. Nothing is stored, and it can't be guessed." |
| [patient.js](../backend/src/routes/patient.js) | "GET only reads, POST acts. The query selects only clinic, doctor, date and time." |
| [messages.js](../backend/src/messages.js) | "Outbox: the message is written in the same transaction as the booking. Three kinds, each sent once." |
| [events.js](../backend/src/events.js) | "Postgres NOTIFY → every server → Server-Sent Events → the clinic's open screens." |
| [booking.test.js](../backend/test/booking.test.js) | "Tests run against a real Postgres, because the guarantee lives in the database." |

---

## 5. If something goes wrong live

| You see | Do this | Say |
|---|---|---|
| "Failed to fetch" or "Network problem, please retry" | The backend stopped. Check Terminal 1 and run `npm start` again. | "The server process stopped; the screen recovers by itself when it's back." |
| "○ Reconnecting…" | Wait 2–3 seconds. It reconnects on its own and reloads. | "This is the reconnect logic. After reconnecting it reloads, so no update is missed." |
| No **+ Book** buttons | Those slots are in the past. Pick tomorrow in the date picker. | — |
| No message line in Terminal 1 | Wait up to 10 seconds; the sender runs every 10 seconds. | "Messages go through an outbox worker, not inside the booking request." |
| `npm run race` prints FAIL or an error | Show your backup screenshot, then run `npm test`. | "Here's the same check from the test suite, with 50 callers on every run." |

Stay calm and narrate. Recovering from a failure well impresses more than a perfect demo.

---

## 6. Questions to expect at each step

| Step | Likely questions | Answers |
|---|---|---|
| 3 · Patient link | Forwarded link? Why HMAC? Why does GET never act? | [INTERVIEW_QA](INTERVIEW_QA.md) Q11–Q16 |
| 3 · Live screen | Why SSE, not WebSockets? Multiple servers? Missed events? | Q19–Q23 |
| 4 · Race | Why not SELECT FOR UPDATE / Redis? Retries? | Q1–Q4, Q9 |
| 5 · Overbooking | Why seats? Doctor lowers the limit? | Q6–Q8 |
| 6 · Messages | Cost breakdown? Double send with two servers? | Q24–Q28 |
| 8 · Scale | What breaks first? How valid is the load test? | Q29–Q36 |
| 9 · Gaps | No staff login? What would you do with more time? | Q18, Q44 |

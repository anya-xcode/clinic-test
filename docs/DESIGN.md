# Design

## 1. The picture

```
 Patient's phone (₹8k, 2G/3G)              Receptionist screen (React)
   │  GET/POST /p/<signed-token>             │  REST /api/*       ▲ SSE /api/events (live)
   │  ~1 KB HTML, no JS                      │                    │
   ▼                                         ▼                    │
 ┌──────────────────────── Node/Express (stateless, N copies) ───────────────────────┐
 │  booking.js  ── INSERT … ON CONFLICT DO NOTHING  (unique index decides the winner) │
 │  events.js   ── LISTEN clinic_events → push to that clinic's open screens          │
 │  messages.js ── outbox worker: reminders + send (FOR UPDATE SKIP LOCKED)           │
 └───────────────────────────────────────┬───────────────────────────────────────────┘
                                         ▼
                                    PostgreSQL ──► WhatsApp BSP / DLT SMS gateway
```

There is one database and one stateless app, and nothing else is needed to be correct. Redis, queues and replicas are optional add-ons for scale (§4), not required for correctness.

## 2. The tricky part: a slot is never double-booked

```sql
CREATE UNIQUE INDEX one_active_booking_per_seat
  ON appointments (doctor_id, day, start_time, seat)
  WHERE status IN ('booked','confirmed','checked_in','in_consultation');
```

* A normal booking uses `seat = 1`. Booking is `INSERT … ON CONFLICT DO NOTHING RETURNING *`. If a row comes back you won. If no row comes back, the slot was taken and you get **409**.
* **Freed slot:** cancelling only changes `status`. The row leaves the *partial* index, so the slot is bookable again right away, and the old row stays for history.
* **200 people at once:** Postgres checks the unique index on insert. The first insert wins. The others wait for that transaction to commit (milliseconds), then do nothing. No app locks, no Redis lock, no `SELECT then INSERT` gap. It stays correct with 1 or 50 app servers.
* **Overbooking (doctor's choice):** `doctors.max_overbook` (0 = never). With `overbook: true` we try seats 1…1+max in order. The same index guarantees each seat has one person. So "never double-booked *unless the doctor allowed it*, and never beyond what they allowed" is enforced by the database, not by the UI.
* **Retries on patchy data:** the `Idempotency-Key` header is a `UNIQUE` column. A retried request returns the first result (200) instead of booking twice.

**Load demo** (`npm run race`): book a slot, cancel it from the patient link, then fire 200 bookings from 200 different patients at the same moment. Result: 1×201, 199×409, 0 errors, and 1 row in the DB. The test suite repeats this with 50 callers on every run.

Contention is only per `(doctor, day, time)`. Two different slots never block each other, so 1,000 bookings/minute across 1,500 clinics hardly ever touch the same row.

## 3. How each directive is met

| Directive | How |
|---|---|
| Confirm/cancel without app or login | Link `/p/<id>.<HMAC(id)>`. 132-bit signature, can't be guessed or edited. Nothing stored, so the reminder can rebuild the same link. |
| Works for phone-booked patients | Receptionist searches by phone prefix and picks or adds the patient (families share phones, so phone is **not** unique). Every booking queues the link. Basic phones get SMS instead of WhatsApp. |
| No extra staff work, screen is the source of truth | All bookings (phone, app, walk-in) go into the same table and appear on one screen, which updates live via SSE. Patient actions show up by themselves. Doctor delay is **computed** when the receptionist clicks "Send in" (`now − slot time`), not typed in. |
| No double booking unless doctor overbooks | §2 |
| ₹8,000 phone on patchy data | Patient page is server-rendered HTML (~1 KB, no JS, no fonts, works on any browser). One request per action, then Post/Redirect/Get so a refresh can't repeat an action. The receptionist bundle (71 KB gz) is only for clinic PCs. |
| Health data: minimum, nothing about the reason | The patient query selects only clinic, doctor, date, time, status and delay. `reason` is staff-only. **No specialty** on the link or in messages, because "Dr. X, Oncology" leaks the reason. `no-store`, `no-referrer` and `noindex` headers. GET never changes anything, since WhatsApp link previews fetch the URL. |
| Messaging < ₹1 / appointment | At most 3 messages: the link at booking, **one** reminder 24 h before (only if still unconfirmed), and a notice if the **clinic** cancels, so the patient doesn't travel for nothing. ≈₹0.12 (WhatsApp utility) or ₹0.15 (DLT SMS) each, so the worst case is ₹0.45 and the expected cost is ≈₹0.18 (clinic cancels are rare). The cap holds by construction: there are only 3 kinds, and `UNIQUE(appointment_id, kind)` lets each be sent once. Delay updates are free because they're on the link (pull, not push). |

## 4. Holding at the 18-month target

Target: 1,500 clinics, 70,000 appointments a day, bursts of 1,000 bookings a minute, 1,500 live screens.

| Load | Math | What handles it |
|---|---|---|
| Booking writes | 1,000/min ≈ **17/s**, each a ~4-statement transaction | One Postgres primary handles thousands/s. Measured: 1,000 bookings *all at once* finished in ~1 s on a laptop. |
| Screen reads | 1,500 screens. An event makes the screen re-fetch `/api/day` (≈50 rows, one indexed range scan). Peak ≈ 1 event/clinic/min, so ≈ 25 reads/s | Index `(clinic_id, day)`. Measured p95 166 ms during the burst, against a 2 s target. |
| Live connections | 1,500 SSE connections | One Node process holds 10k+. With N instances, each LISTENs to Postgres `pg_notify`, so every instance hears every change. |
| Messages | 70k booking messages + ~30k reminders ≈ 100k/day ≈ 1–2/s average, ~17/s peak | Outbox table + worker with `SKIP LOCKED`, so any number of workers can run without double-sending. |
| Data | 70k × 365 ≈ 25 M appointments/year ≈ 5–8 GB with indexes. Patients: 25 lakh → ~1 crore | Fine for one Postgres. Partition `appointments` by month after ~2 years, and archive old partitions. |

**What I would add for production at that scale (in order):**
1. **Staff login and per-clinic authorization.** Clinic id comes from the session, not the query string. This is the biggest gap in the demo.
2. **PgBouncer** (transaction mode) in front of Postgres, so many app instances share ~100 DB connections. The `LISTEN` connection must bypass it (session mode/direct), because LISTEN needs a session.
3. **Read replica** for reports and analytics. The booking path stays on the primary. The receptionist view can stay on the primary too; it's cheap and must not lag.
4. **Send diffs instead of "please reload"** over SSE if reload traffic ever matters. At these numbers it doesn't.
5. **Real migrations** (e.g. node-pg-migrate) instead of `CREATE … IF NOT EXISTS` on boot.
6. **Message worker as its own deployment**, a provider webhook for delivery receipts, and SMS fallback when WhatsApp fails.

## 5. Infra at target scale (India, ap-south-1 / Mumbai)

| Piece | Size | ≈ ₹/month |
|---|---|---|
| CDN (Cloudflare) for the React bundle | static, hashed files | 0 |
| Load balancer + 2–3 app containers (2 vCPU / 4 GB), autoscale on CPU | stateless; idle timeout > 25 s for SSE | 10–15k |
| Managed Postgres, primary + standby (4 vCPU / 16 GB, PITR backups) | the only stateful piece | 20–30k |
| PgBouncer (sidecar or small VM) | | ~1k |
| Monitoring (logs, p95 latency, 409 rate, queue depth, SSE count, ₹ spent/day) | | 2–4k |
| **Total infra** | | **≈ ₹35–50k/month ≈ ₹0.02 per appointment** |

Messaging: 70k/day × ≈₹0.18 ≈ ₹12,600/day. This is the real cost, which is why it has a hard guard.

## 6. Where a directive blocked an idea (trade-offs, stated openly)

1. **More reminders / push delay alerts by SMS** would cut no-shows further. *Blocked by ₹1/appointment.* We send at most 3 messages (the third only if the clinic cancels), and the delay is shown on the link instead. Cost: a patient who never re-opens the link won't see a delay.
2. **OTP login on the patient link** would be safer. *Blocked by "no login"*, and each OTP costs an SMS. We use an unguessable signed link. Cost: anyone the link is forwarded to can confirm or cancel that one visit. Mitigation: they see almost nothing (no name or reason), cancelling is visible live to the clinic, and actions stop once the visit starts.
3. **Reschedule from the link** (show free slots) is nicer UX. It would expose the doctor's schedule through an unauthenticated link and adds booking paths. We kept the link to confirm/cancel; to reschedule you cancel (the slot frees instantly) and call or re-book. Revisit later.
4. **Show doctor specialty / visit type on the link.** *Blocked by health-data minimum.* Specialty implies the reason. The clinic name itself can still hint (e.g. an IVF centre), but the patient needs it to arrive. That residual leak is accepted and noted.
5. **Offline booking on the phone/screen, synced later.** *Blocked by "never double-booked".* Two offline bookings can't both be honoured. Booking always needs the server; only safe retries (idempotency key) are allowed.
6. **Hold a slot for 2 minutes while the caller decides.** Fewer "just taken" errors, but holds expire, need cleanup and confuse the screen (extra staff thinking). We let the first commit win, and the loser gets an instant 409 plus a live-refreshed grid.
7. **Auto-offer a freed slot to a waitlist by SMS.** It would fill gaps, but each offer costs messages that belong to *another* appointment's budget, and waitlists add staff work. Instead the freed slot shows up live on every screen as "+ Book".
8. **"Reply 1 to confirm" by SMS for basic phones.** Useful, but inbound SMS / DLT keyword setup adds cost. Today the link works on any phone browser, and the receptionist can press Confirm when a patient calls. A free *missed-call-to-confirm* number is the next step.
9. **Typing the doctor's delay manually.** *Blocked by "no extra work".* It is derived from the "Send in" click the receptionist already makes.

## 7. Goals: how the design moves them, and how we'd know

| Goal | Mechanism | Measured as |
|---|---|---|
| No-shows 22% → 12% | 1-tap confirm, one nudge only to the unconfirmed, cancel is as easy as confirm (frees the slot for someone else) | `no_show / (done + no_show)` per clinic/week (`stats.no_shows`) |
| Wait 55 → 30 min | Live delay + "please come by HH:MM" on the link, so patients arrive closer to their real turn | `avg(started_at − checked_in_at)` (`stats.avg_wait_minutes`) |
| Clinic cancellations 40 → <15 / quarter | Every cancel is tagged patient vs clinic, so it is visible. Doctor can overbook / run late instead of cancelling. Delay is told to patients instead of cancelling | `cancelled_by = 'clinic'` (`stats.clinic_cancels`) |
| App rating → 4.2 | No forced install/login, link works on any phone, no "slot vanished after I booked" bugs | store rating; 409 rate; link open → action rate |
| Booking screen < 2 s at peak | One request for the whole day view, indexed, small bundle on CDN | `npm run burst`: p95 166 ms during 1,000 simultaneous bookings |

To prove causality, roll out to half the clinics first and compare no-show rates (A/B by clinic).

## 8. Not built (on purpose, to keep the demo small)

Staff authentication and roles · doctor leave / per-day schedules · real WhatsApp/SMS provider calls (the worker logs instead) · rate limiting · audit log · full Hindi/regional-language UI (patient buttons are bilingual) · patient self-booking UI (the API already accepts `source: "app"`).

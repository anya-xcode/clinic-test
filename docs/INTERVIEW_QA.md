# Interview questions on this project (with answers)

Questions a senior-engineer interviewer is likely to ask about this build, grouped by topic. Each answer is short enough to say aloud; file names show where to point in the code.

---

## A. Concurrency and double booking (the core)

**1. How do you guarantee a slot is never double-booked?**
A partial unique index on `(doctor_id, day, start_time, seat)` that only covers *active* statuses ([schema.sql](../backend/src/sql/schema.sql)). Booking is a single `INSERT … ON CONFLICT DO NOTHING RETURNING *` ([booking.js](../backend/src/booking.js)). If a row comes back, you won. If not, you get 409. The database is the referee, so it's correct with any number of app servers.

**2. Walk me through 200 requests hitting the same freed slot.**
All 200 run the INSERT. The first one to insert the index entry wins. The other 199 see a conflicting in-progress row and wait for that transaction. When it commits, they "do nothing" and return 0 rows, so 409. If the winner had rolled back, one of the waiters would win instead. `npm run race` shows 1×201, 199×409, and 1 row in the DB, in ~170 ms.

**3. Why not `SELECT … FOR UPDATE` then INSERT?**
A free slot has no row to lock. Two transactions can both see "free" and both insert (the classic check-then-act race). You'd need an advisory lock or SERIALIZABLE with retries. The unique index needs neither and is one statement.

**4. Why not a Redis lock?**
It adds another system, and lock expiry can let two holders in (GC pause, network). The DB still has to be the source of truth anyway. A DB constraint is atomic with the write itself.

**5. How does a cancelled slot become free?**
Cancel only sets `status = 'cancelled'`. The index is partial (`WHERE status IN active…`), so that row drops out of the index and the slot is free immediately. History is kept, and nothing is deleted.

**6. How does overbooking work without breaking the guarantee?**
Each slot has "seats". Seat 1 is normal; seats 2…(1 + `max_overbook`) exist only if the doctor set `max_overbook > 0`. An overbook request tries seats in order. The same unique index means each seat holds exactly one person. So you can never exceed what the doctor allowed, even under a race.

**7. Why seats instead of a `booked_count` column with `count < capacity`?**
A counter needs a row lock or atomic update, plus a separate place to store who is booked. Seats keep one simple rule (unique per seat) and reuse the same index. They also let us show "overbooked" on the screen.

**8. What if the doctor lowers `max_overbook` while seat 2 is taken?**
Existing bookings stay (we don't cancel people). New overbookings are blocked by the new limit.

**9. A receptionist double-clicks or the network retries. What happens?**
The form sends an `Idempotency-Key` (one per booking attempt). It's a `UNIQUE` column, so a retry returns the original appointment with 200 instead of creating a second one. If two identical retries race, the unique key still allows only one row; the slower one just gets a 409, and the booking is still correct.

**10. Can staff "un-cancel" a booking and create a double booking?**
No. `ALLOWED_FROM` in [staff.js](../backend/src/routes/staff.js) has no transition out of `cancelled`. Even if it did, the unique index would reject it.

---

## B. Patient link, privacy and security

**11. How does a patient act without logging in?**
The link is `/p/<id>.<sig>`, where `sig = HMAC-SHA256(secret, id)` truncated to 132 bits ([token.js](../backend/src/token.js)). It can't be guessed or changed to another id. We compare with `timingSafeEqual`.

**12. Why HMAC instead of a random token stored (hashed) in the DB?**
Nothing to store or index, and we can rebuild the same link for the reminder. Trade-offs: revoking one link isn't possible (you'd add a version column), rotating the secret kills all links, and the numeric id is visible (it leaks rough volume; a random public id would fix that).

**13. Someone forwards the link. What's the risk?**
They can confirm or cancel that one visit before it starts. They see only clinic, doctor, date and time: no name, phone, reason or specialty. A cancel shows up live on the clinic's screen. OTP would be safer but is blocked by "no login" and costs an SMS (see DESIGN §6).

**14. Why does GET never change anything?**
WhatsApp, SMS apps and antivirus scanners pre-fetch links to build previews. If GET confirmed or cancelled, a preview bot could cancel a visit. Actions are POST forms, then 303 redirect (Post/Redirect/Get) so a refresh doesn't repeat them.

**15. What exactly counts as "minimum data"?**
The patient query selects only the clinic name, doctor name, date, time, status and delay. It never joins `patients` and never selects `reason`. We also left out **specialty**: "Dr. X, Oncology" reveals the reason. Headers: `Cache-Control: no-store` (shared phones), `Referrer-Policy: no-referrer` (token doesn't leak to other sites), `X-Robots-Tag: noindex`.

**16. Any other place the token could leak?**
Server/proxy access logs record URLs. In production, mask `/p/*` paths in logs. Message bodies in the `messages` table contain the link too, so restrict access or drop the body after sending.

**17. XSS / SQL injection?**
All SQL is parameterized (`$1`…). The patient page HTML-escapes every DB value (`esc()`). React escapes by default on the staff screen.

**18. The staff API has no login. Isn't that a problem?**
Yes, and it's the biggest gap, left out to keep the demo small and called out in DESIGN §4. Production: staff login (session/JWT), clinic id taken from the session rather than the query string, every query scoped by it, and an audit log of who changed what.

---

## C. Real-time receptionist screen

**19. Why SSE and not WebSockets?**
Updates only go server → screen. SSE is plain HTTP, passes through proxies and load balancers, and the browser reconnects automatically. Writes use normal REST.

**20. How does it work with multiple server instances?**
Every change runs `pg_notify('clinic_events', …)` inside its transaction. Each app instance holds one `LISTEN` connection and forwards events to the screens connected to it ([events.js](../backend/src/events.js)). Postgres delivers NOTIFY **only after COMMIT**, so screens never see a booking that rolled back.

**21. What if a screen misses events (Wi-Fi drop, server restart)?**
Events are only "something changed, reload" hints, not data. On reconnect (`onopen`) the screen re-fetches the whole day, so nothing is lost. The 25 s ping keeps idle connections from being cut by proxies or mobile NAT.

**22. Why LISTEN/NOTIFY instead of Redis pub/sub?**
One less system, transactional (sent on commit), and plenty for 1,500 screens. Limits: 8 KB payload, not durable, and it needs a session connection, so not through PgBouncer transaction mode. If we outgrow it, we'd swap in Redis/NATS behind the same `notify()` function.

**23. Doesn't every event make every screen reload? Thundering herd?**
Only screens of *that clinic* reload, and a clinic has 1–3 screens and ~1 event a minute at peak. That's about 25 small indexed reads per second across 1,500 clinics. If it ever mattered, we'd send the changed row instead.

---

## D. Messaging and the ₹1 budget

**24. Walk me through the cost.**
At most 3 messages per appointment: the link at booking, one reminder ~24 h before **only if still unconfirmed**, and a notice **only if the clinic cancels** (a patient who cancelled already knows). WhatsApp utility ≈ ₹0.12 and DLT SMS ≈ ₹0.15, so the worst case is ₹0.45 and the expected cost is ≈ ₹0.18. Live delay is shown on the link (free) instead of being pushed. No runtime check is needed: there are only 3 message kinds and `UNIQUE(appointment_id, kind)` allows each once, so ₹0.45 is the hard ceiling. Tests check it.

**25. Why write the message in the same transaction as the booking?**
The outbox pattern. Booking and "message to send" commit together. If we called the WhatsApp API inside the request, a crash could book without notifying, or a provider timeout could slow bookings at peak. The worker sends it asynchronously.

**26. Two server instances both run the worker. Double send?**
No. `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)` makes each instance claim different rows. Reminder creation is idempotent thanks to the unique `(appointment_id, kind)`.

**27. The worker marks a message "sent" before calling the provider. Isn't that lossy?**
Yes, in the demo, because the "send" is a console log. In production: claim as `sending`, call the provider with an idempotency key, mark `sent`, and use a provider webhook for delivery. If the call fails, return the row to `queued` with backoff. If a `sending` row is stuck too long, retry it. That's at-least-once delivery, and the provider-side idempotency key prevents duplicate texts.

**28. Patient has no smartphone?**
The patient's `has_whatsapp = false` sends SMS. The link opens in any basic browser (no JS needed). With no data at all, they can call and the receptionist presses Confirm or Cancel. A missed-call-to-confirm number would be the cheap next step.

---

## E. Scale, performance, reliability

**29. Will this hold at 1,500 clinics / 1,000 bookings a minute?**
1,000/min is ~17 writes/s, which is tiny for Postgres. `npm run burst` fires 1,000 bookings *at the same instant* plus 200 screen loads: all succeeded in ~1 s, and the screen p95 was 166 ms against the 2 s target. Contention is only per slot, so different slots never block each other.

**30. What breaks first, and what do you add?**
DB connections, as app instances multiply (pool of 20 each). Then add PgBouncer, a read replica for reports, monthly partitioning of `appointments` after ~2 years, a separate worker deployment, and real migrations. See DESIGN §4.

**31. If you partition `appointments` by month, does the unique index still work?**
Yes. Postgres requires unique indexes on partitioned tables to include the partition key, and `day` is already part of `(doctor_id, day, start_time, seat)`.

**32. How is the < 2 s booking screen achieved?**
One request (`/api/day`) returns doctors, appointments and stats via indexed queries on `(clinic_id, day)`. The 71 KB gz bundle is cached by the CDN with hashed filenames. Live updates mean no manual refresh.

**33. And the patient page on an ₹8,000 phone?**
~1 KB server-rendered HTML, no JS, system fonts, one round trip. It works on any browser, even with JS disabled.

**34. What happens when the database is down?**
Requests fail with a 500 "please retry". Thanks to idempotency keys, retrying is safe. Screens show "Reconnecting…" and reload when back. Managed Postgres with a standby and PITR backups limits the outage. The DB is the only stateful piece, so it's the piece we pay to make highly available.

**35. Time zones?**
All clinics are in India, so `day`/`start_time` are stored as IST local values and "now" is computed in IST. For other countries, add a `clinics.timezone` column and compute "now" per clinic.

**36. How valid is your load test?**
It's honest but limited: one laptop, one instance, local DB, no internet latency. It proves correctness under contention (the 200-way race) and that the app's own overhead is small. Before launch I'd run k6 from a Mumbai region against staging with realistic data volume (1 crore patients, a year of appointments).

---

## F. Design choices and product thinking

**37. Why is the patient page server-rendered while the staff screen is React?**
Different users. Patients are on cheap phones and patchy data and do one action, so plain HTML is the fastest and most robust. Receptionists are on clinic PCs all day with an interactive grid, so React makes that easy to build.

**38. Why isn't phone number unique for patients?**
Families share one phone in India. The receptionist searches by phone and picks the right person, or adds a new one.

**39. How do you reduce waiting time without extra work for staff?**
The receptionist already clicks "Send in". At that moment we compute how late the doctor is (`now − slot time`) and show "running ~20 min late, please come by 10:50" on every waiting patient's link. The delay is stamped with the day (`delay_day`), so yesterday's late finish never tells today's patients to come late. Patients wait at home, not in the clinic. We measure wait as `started_at − checked_in_at`.

**40. How will you know the no-show goal is being met?**
No-shows are a status, so the rate is `no_show / (done + no_show)` per clinic per week, shown on the screen. To prove the feature caused it, roll out to half the clinics first and compare.

**41. Which directive conflicts did you hit?**
See DESIGN §6. The main ones: more reminders vs ₹1, OTP vs no-login, reschedule-from-link vs minimum data, offline booking vs no double booking, and manually typed delay vs no extra staff work. For each, I chose the directive and wrote down what it costs.

**42. Why `TEXT + CHECK` for status instead of a Postgres enum?**
It's easier to change. Adding or removing a value is a simple constraint swap; enums can't drop values.

**43. Why are tests against a real Postgres instead of mocks?**
The guarantee *is* database behaviour (unique index, ON CONFLICT, NOTIFY on commit). A mock would only test my assumptions. The suite includes a 50-way race on every run.

**44. What would you do differently with more time?**
Staff auth and audit log. Real WhatsApp/SMS integration with delivery webhooks. Doctor leave and per-day schedules (the main cause of clinic cancellations). A missed-call confirm number. A full Hindi/regional UI. Metrics dashboards per clinic. A k6 test on staging.

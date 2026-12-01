# Clinic Appointments

Receptionist screen + no-login patient link for a chain of clinics.
The receptionist books (mostly over the phone). The patient gets a WhatsApp/SMS link and taps **Confirm** or **Cancel**, with no app and no login.
The receptionist screen updates live.

```
backend/    Node + Express + PostgreSQL (≈560 lines incl. SQL)
frontend/   React receptionist screen (≈270 lines incl. CSS)
docs/
  DESIGN.md        how it works, how it scales to 1,500 clinics, infra, cost, trade-offs
  INTERVIEW_QA.md  questions a senior engineer should expect on this project, with answers
  DEMO.md          demo script: setup checklist, what to click and say in each step, fallbacks
```

## Run it

You need Node 22+ and a PostgreSQL 13+ database: a local one (Homebrew or Postgres.app) or a free [Neon](https://neon.tech) database.
For a local one on macOS or Linux, run `createdb clinic`. The default `DATABASE_URL` in `.env.example` connects as your OS user. On Windows, see [On Windows](#on-windows) below. For Neon, paste its connection string into `DATABASE_URL` in `backend/.env`.

```bash
cd backend
cp .env.example .env
npm install
npm start                            # http://localhost:5000, creates tables + sample data on first run

cd ../frontend
npm install
npm run dev                          # http://localhost:5173 (talks to the backend through a proxy)
```

For a single-server setup, run `npm run build` in `frontend/`, then `npm start` in `backend/` serves the app at http://localhost:5000.

### On Windows

The same commands work in PowerShell or Command Prompt, with these differences:

1. Install Node 22 LTS from [nodejs.org](https://nodejs.org) and PostgreSQL from [postgresql.org/download/windows](https://www.postgresql.org/download/windows/). Or skip the local install and use Neon.
2. Create the database: open **SQL Shell (psql)** from the Start menu, press Enter at each prompt, type the password you chose during install, then run `CREATE DATABASE clinic;`.
3. Copy the env file with `copy .env.example .env` (instead of `cp`).
4. In `backend/.env`, use the `postgres` user and your install password:
   `DATABASE_URL=postgres://postgres:YOUR_PASSWORD@localhost:5432/clinic`.
   The default URL logs in as your Windows user name, and the Windows installer doesn't create that user. If the password contains `@`, `#`, `/` or `:`, URL-encode it (for example, `@` becomes `%40`).
5. If the server says `Can't use port 5000`, Windows has reserved that port (Hyper-V, WSL and Docker do this). Set `PORT=5050` in `backend/.env`. The frontend dev proxy and the load demos read the port from that file.

**Try it:** click **+ Book** on a slot, type `98765` and pick a patient. Click **Open the patient's link**, then tap **Confirm** or **Cancel** on that page. The receptionist screen updates by itself.

## Tests and load demos (backend running, local DB)

```bash
cd backend
npm test        # 11 tests against real Postgres: double booking, overbooking, privacy, messages, reminders, delays
npm run race    # LOAD DEMO: 200 people grab the same freed slot at once -> exactly 1 gets it
npm run burst   # LOAD DEMO: 1,000 bookings + 200 screen loads at once -> screen p95 < 2 s
```

Results on a laptop:

```
200 requests in 167 ms
  201 booked   : 1
  409 taken    : 199
  other errors : 0
  rows holding the slot in DB: 1
PASS: exactly one person got the slot.

1000 bookings + 200 screen loads, all at once, finished in 1069 ms
  bookings OK      : 1000/1000   p50 599 ms, p95 823 ms
  screen load      : p50 136 ms, p95 166 ms  (target < 2000 ms)
```

⚠️ Tests and demos write rows (on far-future dates). Point `DATABASE_URL` at a local/dev database, not production.

## Where each requirement lives

| Requirement | Where |
|---|---|
| Never double-booked unless the doctor overbooks | unique index `one_active_booking_per_seat` in [schema.sql](backend/src/sql/schema.sql), [booking.js](backend/src/booking.js) |
| Confirm/cancel with no app and no login | signed link in [token.js](backend/src/token.js), page in [routes/patient.js](backend/src/routes/patient.js) |
| Works for phone bookings | phone search + quick add in [BookingForm.jsx](frontend/src/BookingForm.jsx). Every booking sends the link by WhatsApp, or SMS for basic phones |
| No extra staff work, one source of truth | everything on one screen, live via SSE ([events.js](backend/src/events.js)). Doctor delay is computed from "Send in" |
| ₹8,000 phone, patchy data | patient page is ~1 KB of HTML with no JavaScript. Idempotent retries |
| Minimum health data | link page and messages contain clinic, doctor, date and time only. `reason` stays staff-only |
| Messaging < ₹1 / appointment | at most 3 messages (≈₹0.12–0.15 each: booking link, one reminder, a notice if the clinic cancels) capped by design: `UNIQUE(appointment_id, kind)` in [messages.js](backend/src/messages.js) |
| Goals (no-shows, wait, clinic cancels) | measured live on the screen: `GET /api/day` stats |

## Deploy (free tier)

1. Create a Postgres database on [Neon](https://neon.tech) and copy its connection string.
2. Push this repo to GitHub, then on [Render](https://render.com) choose **New → Blueprint**. It reads [render.yaml](render.yaml).
3. Set `DATABASE_URL`, and set `PUBLIC_URL` to the Render URL. One service serves the API, the receptionist app and the patient links.

### Or on Vercel

[vercel.json](vercel.json) and [api/index.js](api/index.js) run the same Express app as a Vercel Function. Vercel's CDN serves the React app.

1. Create a Neon database in **AWS Asia Pacific (Singapore)**, next to the function's `sin1` region. Copy the **direct** connection string (connection pooling off): live screen updates use `LISTEN`, which pooled connections don't support.
2. On [Vercel](https://vercel.com), choose **Add New → Project** and import the repo. Keep the Root Directory as the repo root.
3. Add `DATABASE_URL` (the direct string) and `LINK_SECRET` (`openssl rand -hex 32`). Patient links use the project's `.vercel.app` domain. Set `PUBLIC_URL` only for a custom domain.
4. Deploy. The first request creates the tables and sample data.

Limits on Vercel: each open receptionist screen keeps a function running (it reconnects every ~5 minutes), and the message worker runs only while a function instance is awake, so reminders wait until someone uses the app.

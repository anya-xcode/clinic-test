// The receptionist screen: the clinic's single source of truth for the day.
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import BookingForm from "./BookingForm";

const nowIST = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 16); // 'YYYY-MM-DD HH:MM'
const ACTIVE = ["booked", "confirmed", "checked_in", "in_consultation"];

// Next-step buttons for each status: [new status, label]
const ACTIONS = {
  booked: [["confirmed", "Confirm"], ["checked_in", "Check in"], ["no_show", "No-show"]],
  confirmed: [["checked_in", "Check in"], ["no_show", "No-show"]],
  checked_in: [["in_consultation", "Send in"]],
  in_consultation: [["done", "Done"]],
};

// "09:00", "09:15", ... for the doctor's working hours
function slotTimes({ day_start, day_end, slot_minutes }) {
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const toTime = (m) => new Date(m * 60000).toISOString().slice(11, 16); // 570 -> "09:30"
  const times = [];
  for (let m = toMin(day_start); m + slot_minutes <= toMin(day_end); m += slot_minutes) times.push(toTime(m));
  return times;
}

export default function App() {
  const [clinicId, setClinicId] = useState(1);
  const [date, setDate] = useState(() => nowIST().slice(0, 10));
  const [data, setData] = useState(null);
  const [doctorId, setDoctorId] = useState(null);
  const [booking, setBooking] = useState(null); // { time, overbook } while the booking form is open
  const [live, setLive] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api(`/day?clinicId=${clinicId}&date=${date}`)
      .then((d) => { setData(d); setError(""); })
      .catch((e) => setError(e.message));
  }, [clinicId, date]);

  // Live updates: the server pushes an event whenever anything in this clinic changes
  // (a patient confirms or cancels from their link, another screen books...). We just reload.
  useEffect(() => {
    load();
    const events = new EventSource(`/api/events?clinicId=${clinicId}`);
    events.onopen = () => { setLive(true); load(); }; // reload after a reconnect so nothing is missed
    events.onmessage = load;
    events.onerror = () => setLive(false);           // the browser reconnects by itself
    return () => events.close();
  }, [clinicId, load]);

  if (!data) return <p className="pad">{error || "Loading…"}</p>;
  const doctor = data.doctors.find((d) => d.id === doctorId) || data.doctors[0];
  const s = data.stats;

  const run = (promise) => promise.catch((e) => setError(e.message)).then(load);
  const setStatus = (id, status, by) => run(api(`/appointments/${id}`, { method: "PATCH", body: { status, by } }));
  const setOverbook = (maxOverbook) => run(api(`/doctors/${doctor.id}`, { method: "PATCH", body: { maxOverbook } }));

  return (
    <div className="app">
      <header>
        <h1>Reception</h1>
        <select value={clinicId} onChange={(e) => setClinicId(Number(e.target.value))}>
          {data.clinics.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <span className={live ? "live" : "off"}>{live ? "● Live" : "○ Reconnecting…"}</span>
      </header>
      {error && <p className="error">{error}</p>}

      <section className="stats">
        <Stat label="Appointments" value={s.appointments} />
        <Stat label="Confirmed" value={s.confirmed} />
        <Stat label="No-shows" value={s.no_shows} />
        <Stat label="Avg wait" value={s.avg_wait_minutes == null ? "–" : `${s.avg_wait_minutes} min`} />
        <Stat label="Clinic cancels" value={s.clinic_cancels} />
        <Stat label="Msg cost / appt" value={`₹${((s.msg_paise_per_appt || 0) / 100).toFixed(2)}`} />
      </section>

      <nav>
        {data.doctors.map((d) => (
          <button key={d.id} className={d.id === doctor.id ? "on" : ""} onClick={() => setDoctorId(d.id)}>
            {d.name} {d.delay_minutes > 0 && <small>+{d.delay_minutes}m late</small>}
          </button>
        ))}
      </nav>

      <p className="doctor-bar">
        Overbooking (doctor's choice):{" "}
        <select value={doctor.max_overbook} onChange={(e) => setOverbook(Number(e.target.value))}>
          <option value={0}>Off</option>
          <option value={1}>+1 per slot</option>
          <option value={2}>+2 per slot</option>
        </select>
        {doctor.delay_minutes > 0 && <span> · Running {doctor.delay_minutes} min late (patients see this on their link)</span>}
      </p>

      {booking && (
        <BookingForm key={`${doctor.id}-${booking.time}`} doctor={doctor} date={date} {...booking}
          onClose={() => setBooking(null)} onBooked={load} />
      )}

      <table>
        <tbody>
          {slotTimes(doctor).map((time) => {
            const here = data.appointments.filter((a) => a.doctor_id === doctor.id && a.time === time);
            const active = here.filter((a) => ACTIVE.includes(a.status)).length;
            const past = `${date} ${time}` < nowIST();
            return (
              <tr key={time}>
                <td className="time">{time}</td>
                <td>
                  {here.map((a) => <Appointment key={a.id} a={a} onStatus={setStatus} />)}
                  {!past && active === 0 && <button className="book" onClick={() => setBooking({ time, overbook: false })}>+ Book</button>}
                  {!past && active > 0 && active <= doctor.max_overbook && (
                    <button className="ghost" onClick={() => setBooking({ time, overbook: true })}>+ Overbook</button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Stat({ label, value }) {
  return <div><b>{value ?? 0}</b><span>{label}</span></div>;
}

function Appointment({ a, onStatus }) {
  const cancellable = ["booked", "confirmed", "checked_in"].includes(a.status);
  return (
    <div className={`appt ${a.status}`}>
      <b>{a.patient}</b> <span className="muted">{a.phone}</span>
      <span className="badge">{a.status.replace("_", " ")}</span>
      {a.seat > 1 && <span className="badge">overbooked</span>}
      {a.reason && <span className="muted"> · {a.reason}</span>}
      <span className="actions">
        {(ACTIONS[a.status] || []).map(([status, label]) => (
          <button key={status} onClick={() => onStatus(a.id, status)}>{label}</button>
        ))}
        {cancellable && <button className="ghost" onClick={() => onStatus(a.id, "cancelled", "patient")}>Patient cancelled</button>}
        {cancellable && (
          <button className="ghost danger" onClick={() => confirm("The CLINIC is cancelling this visit? The patient will get a message.") && onStatus(a.id, "cancelled", "clinic")}>
            Clinic cancel
          </button>
        )}
      </span>
    </div>
  );
}

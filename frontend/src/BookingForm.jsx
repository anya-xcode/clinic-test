// Phone booking: type the caller's number, pick them (or add them), book. The patient gets a link by WhatsApp/SMS.
import { useEffect, useState } from "react";
import { api } from "./api";

export default function BookingForm({ doctor, date, time, overbook, onClose, onBooked }) {
  const [phone, setPhone] = useState("");
  const [matches, setMatches] = useState([]);
  const [name, setName] = useState("");
  const [hasWhatsapp, setHasWhatsapp] = useState(true);
  const [reason, setReason] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  // One key for this booking: if the network drops and it is retried, the server won't book twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    const timer = setTimeout(() => api(`/patients?phone=${phone}`).then(setMatches).catch(() => {}), 250);
    return () => clearTimeout(timer);
  }, [phone]);

  async function book(patient) {
    try {
      patient ??= await api("/patients", { method: "POST", body: { name, phone, hasWhatsapp } });
      const r = await api("/appointments", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: { doctorId: doctor.id, patientId: patient.id, day: date, startTime: time, overbook, reason },
      });
      setResult({ ...r, patient });
      onBooked();
    } catch (e) {
      setError(e.message);
    }
  }

  if (result) {
    return (
      <div className="panel">
        <p><b>Booked {result.patient.name} at {time}.</b> A confirm/cancel link was sent to their phone.</p>
        <a href={result.link} target="_blank" rel="noreferrer">Open the patient's link (demo)</a>
        <button onClick={onClose}>Close</button>
      </div>
    );
  }

  return (
    <div className="panel">
      <h3>{overbook ? "Overbook" : "Book"} · {doctor.name} · {date} {time}</h3>
      <input autoFocus inputMode="numeric" placeholder="Caller's mobile number" value={phone} onChange={(e) => setPhone(e.target.value)} />
      <input placeholder="Reason (staff only, never sent to the patient)" value={reason} onChange={(e) => setReason(e.target.value)} />
      {matches.map((p) => <button key={p.id} onClick={() => book(p)}>Book {p.name} ({p.phone})</button>)}
      <div className="row">
        <input placeholder="or new patient's name" value={name} onChange={(e) => setName(e.target.value)} />
        <label><input type="checkbox" checked={hasWhatsapp} onChange={(e) => setHasWhatsapp(e.target.checked)} /> Has WhatsApp</label>
        <button disabled={name.trim().length < 2} onClick={() => book()}>Add & book</button>
      </div>
      {error && <p className="error">{error}</p>}
      <button className="ghost" onClick={onClose}>Close</button>
    </div>
  );
}

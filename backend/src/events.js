// Live receptionist screens using Server-Sent Events (server -> browser, browser reconnects by itself).
const { Client } = require("pg");
const { DATABASE_URL } = require("./db");

const screens = new Map(); // clinicId -> Set of open responses

function openStream(req, res) {
  const clinicId = Number(req.query.clinicId);
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  res.write(": connected\n\n");
  if (!screens.has(clinicId)) screens.set(clinicId, new Set());
  screens.get(clinicId).add(res);
  const ping = setInterval(() => res.write(": ping\n\n"), 25_000); // stops proxies closing an idle connection
  // Vercel stops a function after 300 s. End the stream just before; the browser reconnects and reloads.
  const limit = process.env.VERCEL ? setTimeout(() => res.end(), 280_000) : null;
  res.on("close", () => { clearInterval(ping); clearTimeout(limit); screens.get(clinicId).delete(res); });
}

// Every server instance LISTENs. Whichever instance commits a change calls pg_notify (db.js);
// all instances hear it and push it to their own screens. Works with many instances, no Redis.
async function listenForChanges() {
  const client = new Client({ connectionString: DATABASE_URL });
  client.on("notification", ({ payload }) => {
    for (const res of screens.get(JSON.parse(payload).clinicId) || []) res.write(`data: ${payload}\n\n`);
  });
  client.on("error", () => setTimeout(listenForChanges, 2000)); // connection lost: reconnect
  await client.connect();
  await client.query("LISTEN clinic_events");
}

const screenCount = () => [...screens.values()].reduce((n, set) => n + set.size, 0);

module.exports = { openStream, listenForChanges, screenCount };

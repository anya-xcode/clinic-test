// Vercel entry point. Vercel has no long-running server, so server.js never runs there.
// Instead every request comes here. Each function instance does server.js's start-up work once,
// then hands requests to the same Express app. The React app is served by Vercel's CDN (vercel.json).
const app = require("../backend/src/app");
const { setupDatabase } = require("../backend/src/db");
const { listenForChanges } = require("../backend/src/events");
const { startMessageWorker } = require("../backend/src/messages");

let ready;
function start() {
  ready ??= (async () => {
    await setupDatabase();     // create tables (+ sample data on an empty DB)
    await listenForChanges();  // live updates for receptionist screens
    startMessageWorker();      // runs while this instance is awake
  })().catch((err) => {
    ready = null; // try again on the next request
    throw err;
  });
  return ready;
}

module.exports = async (req, res) => {
  try {
    await start();
  } catch (err) {
    console.error("Failed to start:", err.message || err.code || err);
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify({ error: "Database not reachable. Check DATABASE_URL in Vercel settings." }));
  }
  app(req, res);
};

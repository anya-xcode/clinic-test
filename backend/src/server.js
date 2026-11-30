const app = require("./app");
const { setupDatabase } = require("./db");
const { listenForChanges } = require("./events");
const { startMessageWorker } = require("./messages");

const PORT = process.env.PORT || 5000;

async function main() {
  await setupDatabase();      // create tables (+ sample data on an empty DB)
  await listenForChanges();   // live updates for receptionist screens
  startMessageWorker();       // reminders + sending queued WhatsApp/SMS
  // Express 5 passes listen errors to this callback. Windows often reserves ports (Hyper-V, WSL, Docker).
  app.listen(PORT, (err) => {
    if (err) {
      console.error(`Can't use port ${PORT} (${err.code}). Set another port in backend/.env, e.g. PORT=5050`);
      process.exit(1);
    }
    console.log(`Clinic app on http://localhost:${PORT}`);
  });
}

main().catch((err) => {
  // A refused connection is an AggregateError with an empty message, so fall back to its code.
  console.error("Failed to start:", err.message || err.code || err);
  console.error("Check that PostgreSQL is running and DATABASE_URL in backend/.env is right (see README).");
  process.exit(1);
});

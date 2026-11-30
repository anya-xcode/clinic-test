const fs = require("fs");
const { Pool, types } = require("pg");

types.setTypeParser(1082, (v) => v); // DATE comes back as 'YYYY-MM-DD' text (no timezone surprises)

const DATABASE_URL = process.env.DATABASE_URL || "postgres://localhost:5432/clinic";
const pool = new Pool({ connectionString: DATABASE_URL, max: 20 });

// Runs fn(db) in one transaction: everything commits together, or nothing does.
async function tx(fn) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const result = await fn(db);
    await db.query("COMMIT");
    return result;
  } catch (err) {
    await db.query("ROLLBACK");
    throw err;
  } finally {
    db.release();
  }
}

// Tell this clinic's receptionist screens that something changed.
// Inside a transaction, Postgres delivers it only after COMMIT (never for a rolled-back booking).
const notify = (db, clinicId) => db.query("SELECT pg_notify('clinic_events', $1)", [JSON.stringify({ clinicId })]);

async function setupDatabase() {
  await pool.query(fs.readFileSync(`${__dirname}/sql/schema.sql`, "utf8"));
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM clinics");
  if (rows[0].n === 0) await pool.query(fs.readFileSync(`${__dirname}/sql/seed.sql`, "utf8"));
}

const httpError = (status, message) => Object.assign(new Error(message), { status });

module.exports = { DATABASE_URL, pool, tx, notify, setupDatabase, httpError };

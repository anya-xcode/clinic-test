// Patient links that need no login: /p/<appointmentId>.<signature>
// The signature is an HMAC of the id with a server secret, so it cannot be guessed or changed,
// and nothing needs to be stored. We can rebuild the same link any time (e.g. for the reminder).
const crypto = require("crypto");

const SECRET = process.env.LINK_SECRET || "dev-only-secret-change-me";
// On Vercel, the production domain is known automatically, so PUBLIC_URL is only needed for a custom domain.
const VERCEL_URL = process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
const PUBLIC_URL = process.env.PUBLIC_URL || VERCEL_URL || `http://localhost:${process.env.PORT || 5000}`;

const sign = (id) => crypto.createHmac("sha256", SECRET).update(String(id)).digest("base64url").slice(0, 22); // 132 bits

const makeToken = (id) => `${id}.${sign(id)}`;

// Returns the appointment id if the token is genuine, otherwise null.
function readToken(token) {
  const [id, sig = ""] = String(token).split(".");
  const given = Buffer.from(sig);
  const expected = Buffer.from(sign(id));
  const ok = /^\d+$/.test(id) && given.length === expected.length && crypto.timingSafeEqual(given, expected);
  return ok ? Number(id) : null;
}

const patientLink = (id) => `${PUBLIC_URL}/p/${makeToken(id)}`;

module.exports = { makeToken, readToken, patientLink };

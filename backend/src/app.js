const fs = require("fs");
const path = require("path");
const express = require("express");
const { screenCount } = require("./events");

const app = express();
app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: false, limit: "2kb" })); // patient page forms

app.get("/api/health", (req, res) => res.json({ ok: true, liveScreens: screenCount() }));
app.use("/api", require("./routes/staff"));
app.use("/p", require("./routes/patient"));

// Serve the built receptionist web app, so one server is all you need to deploy.
const web = path.join(__dirname, "../../frontend/dist");
if (fs.existsSync(web)) app.use(express.static(web));

// Express 5 forwards errors thrown in async handlers here.
app.use((err, req, res, next) => {
  const badInput = err.code === "23503" || err.code === "23514"; // unknown doctor/patient id, or a CHECK failed
  const status = err.status || (badInput ? 400 : 500);
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 500 ? "Something went wrong, please retry" : err.message });
});

module.exports = app;

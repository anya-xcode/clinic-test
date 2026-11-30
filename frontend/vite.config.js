import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";

// In dev, send API and patient-link requests to the backend. In production the backend serves this app itself.
// The backend port comes from backend/.env, so changing PORT there (e.g. when Windows reserves 5000) is enough.
export default defineConfig(({ mode }) => {
  const { PORT = "5000" } = loadEnv(mode, fileURLToPath(new URL("../backend", import.meta.url)), "PORT");
  const backend = `http://localhost:${PORT}`;
  return {
    plugins: [react()],
    server: { proxy: { "/api": backend, "/p": backend } },
  };
});

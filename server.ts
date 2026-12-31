import fs from "fs";
import path from "path";
import express from "express";
import { createApp } from "./server/app.js";
import { initStore } from "./server/store.js";

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === "production";

async function start() {
  const { mode } = await initStore();
  const app = createApp();

  if (!isProd && fs.existsSync(path.resolve(process.cwd(), "vite.config.ts"))) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api/")) return next();
      res.sendFile(path.resolve(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    const backendLabel = mode === "supabase" ? "Supabase PostgreSQL" : "local file store (data/store.json)";
    console.log(`Our Unwritten Chapter server running on http://localhost:${PORT} [${backendLabel}]`);
  });
}

start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import helmet from "helmet";
import { fileURLToPath } from "url";
import { validateEnv } from "./config/env.js";
import { generalLimiter } from "./middleware/rateLimiters.js";
import { requireDb } from "./middleware/requireDb.js";
import authRoutes from "./routes/auth.js";
import profileRoutes from "./routes/profile.js";
import topicsRoutes from "./routes/topics.js";
import roadmapsRoutes from "./routes/roadmaps.js";
import { initTopicCatalog } from "./services/topicCatalogService.js";

const app = express();

app.use(helmet());
app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:3000",
    credentials: true,
  })
);
app.use(generalLimiter);
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

// ---------------------------------------------------------------------------
// Health (no auth, never calls an LLM)
// ---------------------------------------------------------------------------
app.get("/health", (req, res) => {
  const dbUp = mongoose.connection.readyState === 1;
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_MODEL);
  const openaiConfigured = Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_MODEL);
  res.status(dbUp ? 200 : 503).json({
    success: dbUp,
    data: {
      uptime: process.uptime(),
      database: dbUp ? "connected" : "disconnected",
      llm: {
        gemini: geminiConfigured ? "configured" : "not_configured",
        openai: openaiConfigured ? "configured" : "not_configured",
      },
    },
  });
});

app.get("/", (req, res) => {
  res.json({ success: true, data: { name: "SkillPath AI API", module: "roadmap-generation" } });
});

// ---------------------------------------------------------------------------
// API routes. Everything under /api needs the database.
// ---------------------------------------------------------------------------
app.use("/api", requireDb);
app.use("/api/auth", authRoutes);
app.use("/api/user", profileRoutes);
app.use("/api/topics", topicsRoutes);
app.use("/api/roadmaps", roadmapsRoutes);

// ---------------------------------------------------------------------------
// 404 + centralised error handler
// ---------------------------------------------------------------------------
app.use((req, res) => {
  res.status(404).json({ success: false, error: "Endpoint not found" });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) {
    console.error("Unhandled error:", err.message);
  }
  res.status(status).json({
    success: false,
    error:
      status >= 500 && process.env.NODE_ENV === "production"
        ? "Internal server error"
        : err.message,
  });
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
export async function startServer() {
  const config = validateEnv(); // throws EnvError -> process exits below
  initTopicCatalog(); // throws CatalogError on a malformed catalogue -> fail fast

  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
  console.log("MongoDB connected");

  const server = app.listen(config.port, () => {
    console.log(`Server listening on port ${config.port} (${config.nodeEnv})`);
  });

  const shutdown = async (signal) => {
    console.log(`${signal} received, shutting down`);
    server.close();
    await mongoose.connection.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startServer().catch((err) => {
    console.error(`Fatal: ${err.message}`);
    process.exit(1);
  });
}

export default app;

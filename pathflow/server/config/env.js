import dotenv from "dotenv";

dotenv.config({ quiet: true });

export class EnvError extends Error {
  constructor(message) {
    super(message);
    this.name = "EnvError";
  }
}

const REQUIRED = ["MONGO_URI", "JWT_SECRET"];
const MIN_JWT_SECRET_LENGTH = 16;

const toInt = (value, fallback) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/**
 * Validate the environment and return a normalised config object.
 * Throws EnvError listing every problem at once, so boot fails fast.
 */
export function validateEnv(env = process.env) {
  const problems = [];

  const missing = REQUIRED.filter((key) => !env[key] || !String(env[key]).trim());
  if (missing.length) {
    problems.push(`missing required variable(s): ${missing.join(", ")}`);
  }

  if (env.JWT_SECRET && String(env.JWT_SECRET).trim().length < MIN_JWT_SECRET_LENGTH) {
    problems.push(`JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters`);
  }

  if (problems.length) {
    throw new EnvError(`Invalid environment: ${problems.join("; ")}`);
  }

  return {
    nodeEnv: env.NODE_ENV || "development",
    port: toInt(env.PORT, 5000),
    mongoUri: env.MONGO_URI,
    clientUrl: env.CLIENT_URL || "http://localhost:3000",
    jwtSecret: env.JWT_SECRET,
    llmProviderOrder: (env.LLM_PROVIDER_ORDER || "gemini,openai")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    llmTimeoutMs: toInt(env.LLM_TIMEOUT_MS, 30000),
    geminiConfigured: Boolean(env.GEMINI_API_KEY && env.GEMINI_MODEL),
    openaiConfigured: Boolean(env.OPENAI_API_KEY && env.OPENAI_MODEL),
  };
}

/**
 * JWT secret accessor. There is intentionally no default: a missing secret
 * must never silently fall back to a guessable value.
 */
export function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || !secret.trim()) {
    throw new EnvError("JWT_SECRET is not set");
  }
  return secret;
}

import { GoogleGenerativeAI } from "@google/generative-ai";
import OpenAI from "openai";

/**
 * Provider-agnostic JSON generation.
 *
 *   const { data, provider, model, latencyMs } = await generateJson({ system, user, jsonSchema, temperature });
 *
 * - Provider order:  LLM_PROVIDER_ORDER (default "gemini,openai")
 * - Models / keys:   GEMINI_API_KEY + GEMINI_MODEL, OPENAI_API_KEY + OPENAI_MODEL (no model names in code)
 * - Timeout:         LLM_TIMEOUT_MS (default 30000) per call
 * - Retry:           one retry per provider on network errors and 5xx (not on timeouts, 4xx, or bad JSON)
 * - Failure:         throws LlmUnavailableError once every configured provider has failed
 * - Secrets:         keys travel in SDK auth headers, never in URLs; error text is redacted
 *
 * Tests (and the roadmap service) take any object with `generateJson`, so the real client is mockable.
 */

export class LlmUnavailableError extends Error {
  constructor(message, reasons = []) {
    super(message);
    this.name = "LlmUnavailableError";
    this.reasons = reasons; // redacted, human-readable, one per provider
  }
}

class LlmTimeoutError extends Error {
  constructor(ms) {
    super(`timed out after ${ms}ms`);
    this.name = "LlmTimeoutError";
  }
}

class LlmResponseError extends Error {
  constructor(message) {
    super(message);
    this.name = "LlmResponseError";
  }
}

const toInt = (value, fallback) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** Reads provider settings from the environment at call time (so tests and hot-reloads see changes). */
export function getLlmConfig(env = process.env) {
  const provider = (key, model) => (env[key] && env[model] ? { apiKey: env[key], model: env[model] } : null);
  return {
    order: (env.LLM_PROVIDER_ORDER || "gemini,openai")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    timeoutMs: toInt(env.LLM_TIMEOUT_MS, 30000),
    providers: {
      gemini: provider("GEMINI_API_KEY", "GEMINI_MODEL"),
      openai: provider("OPENAI_API_KEY", "OPENAI_MODEL"),
    },
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function withTimeout(run, ms) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new LlmTimeoutError(ms));
      controller.abort();
    }, ms);
  });
  return Promise.race([run(controller.signal), timeout]).finally(() => clearTimeout(timer));
}

const isRetryable = (err) =>
  err?.name !== "LlmTimeoutError" &&
  err?.name !== "LlmResponseError" &&
  (err?.status === undefined || err.status >= 500);

/** Accepts plain JSON or JSON wrapped in a markdown fence; must be a JSON object. */
export function parseJsonObject(text) {
  let body = String(text ?? "").trim();
  const fenced = body.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) body = fenced[1];
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new LlmResponseError("response was not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new LlmResponseError("response was not a JSON object");
  }
  return parsed;
}

const redact = (text, secrets) =>
  secrets.filter(Boolean).reduce((t, s) => t.split(s).join("[redacted]"), String(text));

const describe = (err, secrets) => {
  const status = err?.status ? ` (HTTP ${err.status})` : "";
  const message = redact(err?.message ?? "unknown error", secrets).replace(/\s+/g, " ").slice(0, 200);
  return `${err?.name || "Error"}${status}: ${message}`;
};

/** Standard JSON Schema -> Gemini response schema (no additionalProperties; string enums need format "enum"). */
export function toGeminiSchema(schema) {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "additionalProperties") continue;
    out[key] =
      key === "properties"
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toGeminiSchema(v)]))
        : toGeminiSchema(value);
  }
  if (out.type === "string" && Array.isArray(out.enum)) out.format = "enum";
  return out;
}

// ---------------------------------------------------------------------------
// Provider adapters: ({ system, user, jsonSchema, temperature, config, signal }) => text
// ---------------------------------------------------------------------------
async function callGemini({ system, user, jsonSchema, temperature, config, signal }) {
  const genAI = new GoogleGenerativeAI(config.apiKey); // sent as x-goog-api-key, not in the URL
  const model = genAI.getGenerativeModel({
    model: config.model,
    systemInstruction: system,
    generationConfig: {
      temperature,
      responseMimeType: "application/json",
      ...(jsonSchema ? { responseSchema: toGeminiSchema(jsonSchema) } : {}),
    },
  });
  const result = await model.generateContent(user, { signal });
  return result.response.text();
}

async function callOpenAI({ system, user, jsonSchema, temperature, config, signal }) {
  const client = new OpenAI({ apiKey: config.apiKey, maxRetries: 0 });
  const base = {
    model: config.model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    ...(temperature === undefined ? {} : { temperature }),
  };
  const withSchema = {
    ...base,
    response_format: jsonSchema
      ? { type: "json_schema", json_schema: { name: "structured_output", strict: true, schema: jsonSchema } }
      : { type: "json_object" },
  };
  let completion;
  try {
    completion = await client.chat.completions.create(withSchema, { signal });
  } catch (err) {
    // Models without structured-output support reject json_schema; fall back to plain JSON mode.
    if (jsonSchema && err?.status === 400 && /response_format|json_schema/i.test(err.message ?? "")) {
      completion = await client.chat.completions.create(
        { ...base, response_format: { type: "json_object" } },
        { signal }
      );
    } else {
      throw err;
    }
  }
  return completion.choices?.[0]?.message?.content ?? "";
}

export const defaultProviders = Object.freeze({ gemini: callGemini, openai: callOpenAI });

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------
export function createLlmClient({ env = process.env, providers = defaultProviders, retryDelayMs = 300 } = {}) {
  async function generateJson(request) {
    const config = getLlmConfig(env);
    const secrets = Object.values(config.providers)
      .filter(Boolean)
      .map((p) => p.apiKey);
    const reasons = [];
    const started = Date.now();

    for (const name of config.order) {
      const adapter = providers[name];
      const providerConfig = config.providers[name];
      if (!adapter) {
        reasons.push(`${name}: unknown provider`);
        continue;
      }
      if (!providerConfig) {
        reasons.push(`${name}: not configured`);
        continue;
      }

      let lastError;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          const text = await withTimeout(
            (signal) => adapter({ ...request, config: providerConfig, signal }),
            config.timeoutMs
          );
          return {
            data: parseJsonObject(text),
            provider: name,
            model: providerConfig.model,
            latencyMs: Date.now() - started,
          };
        } catch (err) {
          lastError = err;
          if (attempt === 1 && isRetryable(err)) {
            if (retryDelayMs > 0) await new Promise((r) => setTimeout(r, retryDelayMs));
            continue;
          }
          break;
        }
      }
      reasons.push(`${name}: ${describe(lastError, secrets)}`);
    }

    throw new LlmUnavailableError("No LLM provider could produce a response", reasons);
  }

  return { generateJson };
}

export const defaultLlm = createLlmClient();
export const generateJson = (request) => defaultLlm.generateJson(request);

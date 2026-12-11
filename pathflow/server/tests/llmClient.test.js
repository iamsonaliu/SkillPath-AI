import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createLlmClient,
  getLlmConfig,
  parseJsonObject,
  toGeminiSchema,
  LlmUnavailableError,
} from "../services/llmClient.js";
import { ROADMAP_OUTPUT_SCHEMA } from "../prompts/roadmapPrompts.js";

const ENV = {
  GEMINI_API_KEY: "gk-secret-123",
  GEMINI_MODEL: "g-model",
  OPENAI_API_KEY: "ok-secret-456",
  OPENAI_MODEL: "o-model",
  LLM_PROVIDER_ORDER: "gemini,openai",
  LLM_TIMEOUT_MS: "150",
};
const REQUEST = { system: "s", user: "u", jsonSchema: { type: "object" }, temperature: 0.2 };

const client = (providers, env = {}) => createLlmClient({ env: { ...ENV, ...env }, providers, retryDelayMs: 0 });
const respond = (obj) => async () => JSON.stringify(obj);
const httpError = (status, message = "boom") => Object.assign(new Error(message), { status });
const counting = (fn) => {
  const f = async (args) => {
    f.calls += 1;
    return fn(args, f.calls);
  };
  f.calls = 0;
  return f;
};

// --- config --------------------------------------------------------------------------
test("getLlmConfig reads order, timeout and configured providers from env", () => {
  const cfg = getLlmConfig({ ...ENV, LLM_PROVIDER_ORDER: " OpenAI , gemini ", LLM_TIMEOUT_MS: "5000" });
  assert.deepEqual(cfg.order, ["openai", "gemini"]);
  assert.equal(cfg.timeoutMs, 5000);
  assert.deepEqual(cfg.providers.gemini, { apiKey: "gk-secret-123", model: "g-model" });

  const defaults = getLlmConfig({});
  assert.deepEqual(defaults.order, ["gemini", "openai"]);
  assert.equal(defaults.timeoutMs, 30000);
  assert.equal(defaults.providers.gemini, null);
  // a key without a model (or vice versa) is not configured
  assert.equal(getLlmConfig({ GEMINI_API_KEY: "k" }).providers.gemini, null);
});

// --- happy path and ordering ----------------------------------------------------------
test("returns parsed data with provider, model (from env) and latency", async () => {
  const gemini = counting(respond({ nodes: [] }));
  const out = await client({ gemini, openai: respond({}) }).generateJson(REQUEST);
  assert.deepEqual(out.data, { nodes: [] });
  assert.equal(out.provider, "gemini");
  assert.equal(out.model, "g-model");
  assert.ok(Number.isFinite(out.latencyMs) && out.latencyMs >= 0);
  assert.equal(gemini.calls, 1);
});

test("passes the request and the provider's own config/signal to the adapter", async () => {
  let seen;
  await client({ gemini: async (args) => ((seen = args), "{}") }).generateJson(REQUEST);
  assert.equal(seen.system, "s");
  assert.equal(seen.user, "u");
  assert.equal(seen.temperature, 0.2);
  assert.deepEqual(seen.config, { apiKey: "gk-secret-123", model: "g-model" });
  assert.ok(seen.signal instanceof AbortSignal);
});

test("provider order comes from LLM_PROVIDER_ORDER", async () => {
  const out = await client(
    { gemini: respond({ from: "g" }), openai: respond({ from: "o" }) },
    { LLM_PROVIDER_ORDER: "openai,gemini" }
  ).generateJson(REQUEST);
  assert.equal(out.provider, "openai");
  assert.equal(out.model, "o-model");
  assert.deepEqual(out.data, { from: "o" });
});

// --- failover, retry --------------------------------------------------------------------
test("a failing provider (401) is skipped without retry and the next one is used", async () => {
  const gemini = counting(() => {
    throw httpError(401);
  });
  const out = await client({ gemini, openai: respond({ ok: 1 }) }).generateJson(REQUEST);
  assert.equal(out.provider, "openai");
  assert.equal(gemini.calls, 1, "4xx is not retried");
});

test("5xx is retried once and a second success is returned", async () => {
  const gemini = counting((_, n) => {
    if (n === 1) throw httpError(503);
    return JSON.stringify({ ok: true });
  });
  const out = await client({ gemini }).generateJson(REQUEST);
  assert.equal(out.provider, "gemini");
  assert.equal(gemini.calls, 2);
});

test("network errors (no status) are retried once", async () => {
  const gemini = counting((_, n) => {
    if (n === 1) throw new Error("fetch failed");
    return "{}";
  });
  await client({ gemini }).generateJson(REQUEST);
  assert.equal(gemini.calls, 2);
});

test("two 5xx in a row exhaust the provider (exactly 2 calls) and fall through", async () => {
  const gemini = counting(() => {
    throw httpError(500);
  });
  const out = await client({ gemini, openai: respond({ ok: 1 }) }).generateJson(REQUEST);
  assert.equal(gemini.calls, 2);
  assert.equal(out.provider, "openai");
});

test("429 is not retried", async () => {
  const gemini = counting(() => {
    throw httpError(429);
  });
  await client({ gemini, openai: respond({}) }).generateJson(REQUEST);
  assert.equal(gemini.calls, 1);
});

// --- timeout ------------------------------------------------------------------------------
test("a provider that honours the abort signal times out, is not retried, and we fail over", async () => {
  const gemini = counting(
    ({ signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))))
  );
  const started = Date.now();
  const out = await client({ gemini, openai: respond({ ok: 1 }) }).generateJson(REQUEST);
  assert.equal(out.provider, "openai");
  assert.equal(gemini.calls, 1);
  assert.ok(Date.now() - started < 1000);
});

test("a provider that ignores the signal and never resolves still times out", async () => {
  const hang = () => new Promise(() => {});
  await assert.rejects(
    client({ gemini: hang, openai: hang }).generateJson(REQUEST),
    (e) => e instanceof LlmUnavailableError && e.reasons.length === 2 && /timed out after 150ms/.test(e.reasons[0])
  );
});

// --- bad responses --------------------------------------------------------------------------
test("invalid JSON and non-object JSON count as failures (not retried)", async () => {
  const gemini = counting(async () => "not json at all");
  const openai = counting(async () => "[1,2,3]");
  await assert.rejects(client({ gemini, openai }).generateJson(REQUEST), (e) => {
    assert.ok(e instanceof LlmUnavailableError);
    assert.match(e.reasons[0], /not valid JSON/);
    assert.match(e.reasons[1], /not a JSON object/);
    return true;
  });
  assert.equal(gemini.calls, 1);
  assert.equal(openai.calls, 1);
});

test("parseJsonObject accepts markdown-fenced JSON", () => {
  assert.deepEqual(parseJsonObject('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonObject('  {"a":1}  '), { a: 1 });
  assert.throws(() => parseJsonObject(""), /not valid JSON/);
  assert.throws(() => parseJsonObject("null"), /not a JSON object/);
});

// --- unavailable -------------------------------------------------------------------------------
test("with no configured provider it throws LlmUnavailableError without calling anything", async () => {
  const gemini = counting(respond({}));
  await assert.rejects(
    createLlmClient({ env: {}, providers: { gemini }, retryDelayMs: 0 }).generateJson(REQUEST),
    (e) => e instanceof LlmUnavailableError && /not configured/.test(e.reasons.join())
  );
  assert.equal(gemini.calls, 0);
});

test("unknown providers in LLM_PROVIDER_ORDER are reported and skipped", async () => {
  const out = await client({ gemini: respond({ ok: 1 }) }, { LLM_PROVIDER_ORDER: "mystery,gemini" }).generateJson(REQUEST);
  assert.equal(out.provider, "gemini");
});

test("API keys never leak into errors", async () => {
  const leaky = async () => {
    throw httpError(401, "Incorrect API key provided: gk-secret-123 / ok-secret-456");
  };
  await assert.rejects(client({ gemini: leaky, openai: leaky }).generateJson(REQUEST), (e) => {
    const text = JSON.stringify({ message: e.message, reasons: e.reasons, stack: e.stack });
    assert.ok(!text.includes("gk-secret-123") && !text.includes("ok-secret-456"));
    assert.match(text, /\[redacted\]/);
    return true;
  });
});

// --- static properties of the source ---------------------------------------------------------------
test("source has no hardcoded model names and never builds URLs with keys", () => {
  const src = fs.readFileSync(fileURLToPath(new URL("../services/llmClient.js", import.meta.url)), "utf8");
  assert.doesNotMatch(src, /gemini-\d|gpt-\d|gpt-[a-z]|claude-/i);
  assert.doesNotMatch(src, /[?&]key=/);
  assert.doesNotMatch(src, /console\.(log|info|warn|error)/);
});

// --- Gemini schema conversion -------------------------------------------------------------------------
test("toGeminiSchema drops additionalProperties and marks string enums", () => {
  const out = toGeminiSchema(ROADMAP_OUTPUT_SCHEMA);
  const text = JSON.stringify(out);
  assert.doesNotMatch(text, /additionalProperties/);
  const item = out.properties.nodes.items;
  assert.deepEqual(item.required, ["topicId", "description", "difficulty", "estHours", "prerequisiteTopicIds"]);
  assert.equal(item.properties.difficulty.format, "enum");
  assert.deepEqual(item.properties.difficulty.enum, ["easy", "medium", "hard"]);
  // the original is untouched
  assert.ok(JSON.stringify(ROADMAP_OUTPUT_SCHEMA).includes("additionalProperties"));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { validateEnv, getJwtSecret, EnvError } from "../config/env.js";

const good = {
  MONGO_URI: "mongodb://localhost:27017/test",
  JWT_SECRET: "a-sufficiently-long-test-secret",
};

test("validateEnv accepts a minimal valid environment and applies defaults", () => {
  const cfg = validateEnv(good);
  assert.equal(cfg.port, 5000);
  assert.deepEqual(cfg.llmProviderOrder, ["gemini", "openai"]);
  assert.equal(cfg.llmTimeoutMs, 30000);
  assert.equal(cfg.geminiConfigured, false);
});

test("validateEnv fails fast when MONGO_URI is missing", () => {
  assert.throws(() => validateEnv({ JWT_SECRET: good.JWT_SECRET }), (e) => {
    assert.ok(e instanceof EnvError);
    assert.match(e.message, /MONGO_URI/);
    return true;
  });
});

test("validateEnv fails fast when JWT_SECRET is missing or blank", () => {
  assert.throws(() => validateEnv({ MONGO_URI: good.MONGO_URI }), /JWT_SECRET/);
  assert.throws(() => validateEnv({ ...good, JWT_SECRET: "   " }), /JWT_SECRET/);
});

test("validateEnv rejects a short JWT_SECRET", () => {
  assert.throws(() => validateEnv({ ...good, JWT_SECRET: "short" }), /at least 16/);
});

test("validateEnv reports every problem at once", () => {
  assert.throws(() => validateEnv({}), /MONGO_URI, JWT_SECRET/);
});

test("validateEnv parses provider order and reports configured providers", () => {
  const cfg = validateEnv({
    ...good,
    LLM_PROVIDER_ORDER: " OpenAI , gemini ",
    OPENAI_API_KEY: "k",
    OPENAI_MODEL: "m",
  });
  assert.deepEqual(cfg.llmProviderOrder, ["openai", "gemini"]);
  assert.equal(cfg.openaiConfigured, true);
  assert.equal(cfg.geminiConfigured, false);
});

test("getJwtSecret has no fallback value", () => {
  const saved = process.env.JWT_SECRET;
  delete process.env.JWT_SECRET;
  try {
    assert.throws(() => getJwtSecret(), EnvError);
    process.env.JWT_SECRET = "x".repeat(20);
    assert.equal(getJwtSecret(), "x".repeat(20));
  } finally {
    if (saved === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = saved;
  }
});

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import app from "../index.js";

let server;
let base;

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
});

const call = async (method, path) => {
  const res = await fetch(base + path, { method });
  return { status: res.status, body: await res.json() };
};

test("the old PathFlow generator endpoints are gone (404 in the standard envelope)", async () => {
  for (const [method, path] of [
    ["POST", "/generate-path"],
    ["POST", "/generate-roadmap-steps"],
    ["GET", "/paths"],
  ]) {
    const { status, body } = await call(method, path);
    assert.equal(status, 404, `${method} ${path}`);
    assert.equal(body.success, false);
  }
});

test("/health reports 503 and disconnected when Mongo is down, without calling an LLM", async () => {
  const { status, body } = await call("GET", "/health");
  assert.equal(status, 503);
  assert.equal(body.success, false);
  assert.equal(body.data.database, "disconnected");
  assert.ok(["configured", "not_configured"].includes(body.data.llm.gemini));
});

test("/api routes return 503 (not a silent no-op) when Mongo is down", async () => {
  const { status, body } = await call("GET", "/api/auth/me");
  assert.equal(status, 503);
  assert.equal(body.success, false);
});

test("unknown routes return the standard 404 envelope", async () => {
  const { status, body } = await call("GET", "/nope");
  assert.equal(status, 404);
  assert.deepEqual(body, { success: false, error: "Endpoint not found" });
});

test("/api/roadmaps is mounted behind the database guard (503 when Mongo is down)", async () => {
  const { status, body } = await call("GET", "/api/roadmaps");
  assert.equal(status, 503);
  assert.equal(body.success, false);
});

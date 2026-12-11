import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "test-secret-with-enough-length";
console.warn = () => {};

import User from "../models/User.js";
import { createRoadmapsRouter } from "../routes/roadmaps.js";
import { createRoadmapService } from "../services/roadmapService.js";
import { createFakeRoadmapRepository, newId } from "./helpers/fakeRoadmapRepository.js";
import { createMockLlm, validLlmOutput } from "./helpers/mockLlm.js";

// Run the real auth middleware without a database: the stub echoes the id from the token.
User.findById = (id) => ({
  select: async () => ({ _id: id, username: "t", email: "t@t.io", name: "T", role: "user", isActive: true }),
});
const tokenFor = (id) => jwt.sign({ userId: String(id) }, process.env.JWT_SECRET);

const llm = createMockLlm([], validLlmOutput());
const repo = createFakeRoadmapRepository();
let server;
let base;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/roadmaps", createRoadmapsRouter({ service: createRoadmapService({ llm, repo }) }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => res.status(err.status || 500).json({ success: false, error: err.message }));
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const A = newId();
const B = newId();
const call = async (method, path, { user = A, body, auth = true } = {}) => {
  const res = await fetch(base + "/api/roadmaps" + path, {
    method,
    headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${tokenFor(user)}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const valid = (over = {}) => ({ goal: "SDE placement", level: "beginner", hoursPerWeek: 10, mode: "static", ...over });

test("every route requires auth", async () => {
  for (const [method, path] of [["POST", ""], ["GET", ""], ["GET", `/${A}`], ["PATCH", `/${A}/nodes/n-x`], ["DELETE", `/${A}`]]) {
    const { status, body } = await call(method, path, { auth: false });
    assert.equal(status, 401, `${method} ${path}`);
    assert.equal(body.success, false);
  }
});

test("POST / creates a static roadmap: 201 and the { success, data } envelope", async () => {
  const { status, body } = await call("POST", "", { body: valid() });
  assert.equal(status, 201);
  assert.equal(body.success, true);
  assert.equal(body.data.mode, "static");
  assert.equal(body.data.nodes.length, 21);
  assert.equal(body.data.generation.provider, "none");
});

test("POST / in llm mode uses the model and records its provider", async () => {
  const before = llm.calls.length;
  const { status, body } = await call("POST", "", { body: valid({ mode: "llm" }) });
  assert.equal(status, 201);
  assert.equal(llm.calls.length, before + 1);
  assert.equal(body.data.mode, "llm");
  assert.equal(body.data.generation.provider, "mock");
  assert.equal(body.data.generation.usedFallback, false);
});

test("mode defaults to llm, domain defaults to dsa, unknown body fields are ignored", async () => {
  const before = llm.calls.length;
  const { status, body } = await call("POST", "", {
    user: newId(),
    body: { goal: "SDE placement", level: "beginner", hoursPerWeek: 10, isActive: false, userId: "x" },
  });
  assert.equal(status, 201);
  assert.equal(llm.calls.length, before + 1);
  assert.equal(body.data.domain, "dsa");
  assert.equal(body.data.isActive, true);
});

test("POST / validation: 400 with the standard error envelope", async () => {
  const bad = [
    {},
    valid({ goal: "" }),
    valid({ goal: "x".repeat(101) }),
    valid({ level: "wizard" }),
    valid({ hoursPerWeek: 0 }),
    valid({ hoursPerWeek: 61 }),
    valid({ targetWeeks: 0 }),
    valid({ targetWeeks: 53 }),
    valid({ targetWeeks: 2.5 }),
    valid({ mode: "magic" }),
    valid({ knownTopicIds: ["dsa-arrays", "dsa-arrays"] }),
    valid({ knownTopicIds: "dsa-arrays" }),
  ];
  for (const body of bad) {
    const res = await call("POST", "", { body });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.success, false);
    assert.match(res.body.error, /body:/);
  }
});

test("POST / maps service errors: unknown topic 400, impossible combination 422", async () => {
  const unknown = await call("POST", "", { body: valid({ knownTopicIds: ["dsa-ghost"] }) });
  assert.equal(unknown.status, 400);
  assert.match(unknown.body.error, /dsa-ghost/);

  const tooBig = await call("POST", "", { body: valid({ presetId: "interview-advanced" }) });
  assert.equal(tooBig.status, 422);
  assert.match(tooBig.body.error, /between 8 and 25/);
});

test("GET / lists only the caller's active roadmaps", async () => {
  const user = newId();
  await call("POST", "", { user, body: valid() });
  await call("POST", "", { user, body: valid({ level: "intermediate" }) });
  const { status, body } = await call("GET", "", { user });
  assert.equal(status, 200);
  assert.equal(body.data.length, 2);
  assert.ok(body.data.every((r) => r.progress && r.id && !("nodes" in r)));

  const empty = await call("GET", "", { user: newId() });
  assert.deepEqual(empty.body.data, []);
});

test("GET /:id returns the full roadmap to its owner, 404 to anyone else, 400 for a malformed id", async () => {
  const created = (await call("POST", "", { body: valid() })).body.data;
  const mine = await call("GET", `/${created.id}`);
  assert.equal(mine.status, 200);
  assert.equal(mine.body.data.id, created.id);
  assert.equal(mine.body.data.nodes.length, 21);
  assert.ok(mine.body.data.progress);

  assert.equal((await call("GET", `/${created.id}`, { user: B })).status, 404);
  assert.equal((await call("GET", `/${newId()}`)).status, 404);
  assert.equal((await call("GET", "/not-an-id")).status, 400);
});

test("PATCH /:id/nodes/:nodeId updates status and returns progress", async () => {
  const created = (await call("POST", "", { body: valid() })).body.data;
  const ok = await call("PATCH", `/${created.id}/nodes/n-dsa-arrays`, { body: { status: "done" } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.status, "done");
  assert.equal(ok.body.data.progress.doneNodes, 1);

  assert.equal((await call("PATCH", `/${created.id}/nodes/n-dsa-arrays`, { body: { status: "finished" } })).status, 400);
  assert.equal((await call("PATCH", `/${created.id}/nodes/n-dsa-arrays`, { body: {} })).status, 400);
  assert.equal((await call("PATCH", `/${created.id}/nodes/n-nope`, { body: { status: "done" } })).status, 404);
  assert.equal((await call("PATCH", `/${created.id}/nodes/n-dsa-arrays`, { user: B, body: { status: "pending" } })).status, 404);

  const after = (await call("GET", `/${created.id}`)).body.data;
  assert.equal(after.nodes.find((n) => n.nodeId === "n-dsa-arrays").status, "done");
});

test("DELETE /:id removes the roadmap for its owner only", async () => {
  const created = (await call("POST", "", { body: valid() })).body.data;
  assert.equal((await call("DELETE", `/${created.id}`, { user: B })).status, 404);
  const del = await call("DELETE", `/${created.id}`);
  assert.equal(del.status, 200);
  assert.deepEqual(del.body.data, { deleted: 1 });
  assert.equal((await call("GET", `/${created.id}`)).status, 404);
  assert.equal((await call("DELETE", `/${created.id}`)).status, 404);
});

test("the AI rate limit applies to llm generation only: 10 per window, then 429; static is unaffected", async () => {
  const user = newId();
  for (let i = 0; i < 10; i += 1) {
    const res = await call("POST", "", { user, body: valid({ mode: "llm" }) });
    assert.equal(res.status, 201, `llm request ${i + 1}`);
  }
  const limited = await call("POST", "", { user, body: valid({ mode: "llm" }) });
  assert.equal(limited.status, 429);
  assert.equal(limited.body.success, false);

  assert.equal((await call("POST", "", { user, body: valid({ mode: "static" }) })).status, 201);
  // another user is not affected
  assert.equal((await call("POST", "", { user: newId(), body: valid({ mode: "llm" }) })).status, 201);
});

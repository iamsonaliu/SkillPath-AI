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
import { createMockLlm } from "./helpers/mockLlm.js";

User.findById = (id) => ({
  select: async () => ({ _id: id, username: "t", email: "t@t.io", name: "T", role: "user", isActive: true }),
});
const tokenFor = (id) => jwt.sign({ userId: String(id) }, process.env.JWT_SECRET);

const llm = createMockLlm([], { descriptions: [] });
const repo = createFakeRoadmapRepository();
const evidence = { topicMastery: [{ topicId: "dsa-arrays", mean: 0.3, uncertainty: 0.2, updatedAt: null }], weakTopicIds: [], doubtCountByTopic: [], lastInterviewAt: null };
const learnerState = { getLearnerState: async () => evidence };
let server;
let base;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/roadmaps", createRoadmapsRouter({ service: createRoadmapService({ llm, repo, learnerState }) }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => res.status(err.status || 500).json({ success: false, error: err.message }));
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const call = async (method, path, { user, body, auth = true } = {}) => {
  const res = await fetch(base + "/api/roadmaps" + path, {
    method,
    headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${tokenFor(user)}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const make = async (user) =>
  (await call("POST", "/", { user, body: { goal: "SDE placement", level: "intermediate", hoursPerWeek: 10, mode: "static" } })).body.data;

test("all new endpoints require auth", async () => {
  const id = "a".repeat(24);
  for (const [method, path] of [["POST", `/${id}/refine`], ["GET", `/${id}/versions`], ["GET", `/${id}/versions/1`], ["GET", `/${id}/export`]]) {
    assert.equal((await call(method, path, { auth: false })).status, 401, `${method} ${path}`);
  }
});

test("refine -> versions -> version -> export, end to end", async () => {
  const user = newId();
  const v1 = await make(user);

  const refined = await call("POST", `/${v1.id}/refine`, { user, body: {} });
  assert.equal(refined.status, 200);
  assert.equal(refined.body.success, true);
  assert.equal(refined.body.data.changed, true);
  assert.equal(refined.body.data.roadmap.version, 2);
  assert.deepEqual(refined.body.data.diff.inserted, ["n-dsa-programming-basics"]);
  const v2 = refined.body.data.roadmap;

  const again = await call("POST", `/${v2.id}/refine`, { user }); // no body at all
  assert.equal(again.body.data.changed, false);

  const versions = await call("GET", `/${v1.id}/versions`, { user });
  assert.deepEqual(versions.body.data.map((v) => v.version), [1, 2]);

  const one = await call("GET", `/${v1.id}/versions/2`, { user });
  assert.equal(one.body.data.id, v2.id);
  assert.equal((await call("GET", `/${v1.id}/versions/7`, { user })).status, 404);

  const exp = await call("GET", `/${v2.id}/export`, { user });
  assert.equal(exp.body.data.format, "skillpath-roadmap-export");
  assert.equal(exp.body.data.roadmap.version, 2);
  assert.equal((await call("GET", `/${v2.id}/export?version=1`, { user })).body.data.roadmap.version, 1);
});

test("stale version -> 409; other user -> 404; bad ids and versions -> 400", async () => {
  const user = newId();
  const v1 = await make(user);
  await call("POST", `/${v1.id}/refine`, { user, body: {} });
  assert.equal((await call("POST", `/${v1.id}/refine`, { user, body: {} })).status, 409);
  assert.equal((await call("GET", `/${v1.id}/versions`, { user: newId() })).status, 404);
  assert.equal((await call("POST", `/nope/refine`, { user })).status, 400);
  assert.equal((await call("GET", `/${v1.id}/versions/0`, { user })).status, 400);
  assert.equal((await call("GET", `/${v1.id}/versions/abc`, { user })).status, 400);
  assert.equal((await call("GET", `/${v1.id}/export?version=-1`, { user })).status, 400);
  assert.equal((await call("POST", `/${v1.id}/refine`, { user, body: { useLlmForWording: "yes" } })).status, 400);
});

test("rate limit: plain refinement is never limited, LLM wording is limited per user", async () => {
  const user = newId();
  const v1 = await make(user);
  // rule-based refine is free: many calls, never 429 (first changes, then no-ops)
  let id = v1.id;
  for (let i = 0; i < 15; i += 1) {
    const r = await call("POST", `/${id}/refine`, { user, body: {} });
    assert.equal(r.status, 200, `call ${i}`);
    id = r.body.data.roadmap.id;
  }
  // wording requests are AI work: the 11th within the window is refused
  const statuses = [];
  for (let i = 0; i < 11; i += 1) statuses.push((await call("POST", `/${id}/refine`, { user, body: { useLlmForWording: true } })).status);
  assert.equal(statuses.slice(0, 10).every((s) => s === 200), true, statuses.join(","));
  assert.equal(statuses[10], 429);
  // another user is unaffected
  const other = newId();
  const o1 = await make(other);
  assert.equal((await call("POST", `/${o1.id}/refine`, { user: other, body: { useLlmForWording: true } })).status, 200);
});

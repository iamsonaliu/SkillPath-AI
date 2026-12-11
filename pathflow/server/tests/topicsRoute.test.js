import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";

process.env.JWT_SECRET = "test-secret-with-enough-length";

import User from "../models/User.js";
import topicsRoutes from "../routes/topics.js";

// Stub the User lookup so the real auth middleware runs without a database.
const userId = new mongoose.Types.ObjectId();
User.findById = () => ({
  select: async () => ({ _id: userId, username: "t", email: "t@t.io", name: "T", role: "user", isActive: true }),
});

const token = jwt.sign({ userId }, process.env.JWT_SECRET);

const withServer = async (fn) => {
  const app = express();
  app.use("/api/topics", topicsRoutes);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
  }
};

const get = async (base, path, auth = true) => {
  const res = await fetch(base + path, { headers: auth ? { Authorization: `Bearer ${token}` } : {} });
  return { status: res.status, body: await res.json() };
};

test("GET /api/topics requires auth", () =>
  withServer(async (base) => {
    const { status, body } = await get(base, "/api/topics?domain=dsa", false);
    assert.equal(status, 401);
    assert.equal(body.success, false);
  }));

test("GET /api/topics?domain=dsa returns topics and goal presets", () =>
  withServer(async (base) => {
    const { status, body } = await get(base, "/api/topics?domain=dsa");
    assert.equal(status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.domain, "dsa");
    assert.ok(body.data.topics.length >= 34);
    assert.ok(body.data.topics.every((t) => t.domain === "dsa"));
    assert.deepEqual(
      body.data.goalPresets.map((p) => p.presetId).sort(),
      ["foundations", "interview-advanced", "placement-core"]
    );
  }));

test("GET /api/topics defaults to dsa when no domain is given", () =>
  withServer(async (base) => {
    const { status, body } = await get(base, "/api/topics");
    assert.equal(status, 200);
    assert.equal(body.data.domain, "dsa");
  }));

test("GET /api/topics rejects an unknown domain with 400", () =>
  withServer(async (base) => {
    const { status, body } = await get(base, "/api/topics?domain=cooking");
    assert.equal(status, 400);
    assert.equal(body.success, false);
    assert.match(body.error, /Unknown domain "cooking"/);
  }));

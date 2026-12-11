import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Roadmap from "../models/roadmap.js";
import { mongoRoadmapRepository as repo } from "../services/roadmapRepository.js";

/**
 * No database is needed: Mongoose builds Query objects lazily, so we can inspect the exact
 * filter/update/options each repository method would send. What matters here is that every
 * query is scoped by userId and that status updates only touch the active version.
 */
const userId = new mongoose.Types.ObjectId();
const id = new mongoose.Types.ObjectId();
const key = new mongoose.Types.ObjectId();

test("listActive: only this user's active versions, newest first, lean", () => {
  const q = repo.listActive(userId);
  assert.deepEqual(q.getFilter(), { userId, isActive: true });
  assert.deepEqual(q.getOptions().sort, { updatedAt: -1 });
  assert.equal(q.mongooseOptions().lean, true);
});

test("findById: scoped by userId as well as _id (so other users' ids look like 404s)", () => {
  const q = repo.findById(userId, id);
  assert.deepEqual(q.getFilter(), { _id: id, userId });
  assert.equal(q.mongooseOptions().lean, true);
});

test("setNodeStatus: atomic positional update, active version only, scoped by user and node", () => {
  const q = repo.setNodeStatus(userId, id, "n-dsa-arrays", "done");
  assert.deepEqual(q.getFilter(), { _id: id, userId, isActive: true, "nodes.nodeId": "n-dsa-arrays" });
  assert.deepEqual(q.getUpdate(), { $set: { "nodes.$.status": "done" } });
  assert.equal(q.getOptions().new, true);
  assert.equal(q.getOptions().runValidators, true);
});

test("deleteByKey: deletes every version of the key, only for this user", async () => {
  const original = Roadmap.deleteMany;
  let seen;
  Roadmap.deleteMany = async (filter) => ((seen = filter), { deletedCount: 3 });
  try {
    assert.equal(await repo.deleteByKey(userId, key), 3);
    assert.deepEqual(seen, { userId, roadmapKey: key });
  } finally {
    Roadmap.deleteMany = original;
  }
});

test("insert: awaits Roadmap.create and returns the saved plain object", async () => {
  const original = Roadmap.create;
  let order = [];
  Roadmap.create = async (doc) => {
    await new Promise((r) => setTimeout(r, 20)); // slow save: insert must wait for it
    order.push("saved");
    return { toObject: () => ({ ...doc, _id: id }) };
  };
  try {
    const saved = await repo.insert({ goal: "g" });
    order.push("returned");
    assert.deepEqual(order, ["saved", "returned"]);
    assert.deepEqual(saved, { goal: "g", _id: id });
  } finally {
    Roadmap.create = original;
  }
});

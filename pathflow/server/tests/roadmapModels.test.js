import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Roadmap from "../models/roadmap.js";
import LearnerState from "../models/learnerState.js";

const oid = () => new mongoose.Types.ObjectId();

const node = (over = {}) => ({
  nodeId: "n-dsa-arrays", topicId: "dsa-arrays", title: "Arrays", description: "Learn arrays.",
  prerequisites: [], order: 1, week: 1, difficulty: "easy", estHours: 6, ...over,
});

const roadmap = (over = {}) => ({
  userId: oid(), roadmapKey: oid(), version: 1, mode: "static", domain: "dsa", goal: "SDE placement",
  level: "beginner", hoursPerWeek: 10, nodes: [node()], totalEstHours: 6, ...over,
});

const errorPaths = (doc) => Object.keys(doc.validateSync()?.errors ?? {});

test("Roadmap: a valid document passes and gets sensible defaults", () => {
  const doc = new Roadmap(roadmap());
  assert.equal(doc.validateSync(), undefined);
  assert.equal(doc.isActive, true);
  assert.equal(doc.targetWeeks, null);
  assert.equal(doc.refinedFromVersion, null);
  assert.deepEqual(doc.knownTopicIds, []);
  assert.equal(doc.nodes[0].status, "pending");
  assert.equal(doc.nodes[0].addedBy, "initial");
  assert.equal(doc.nodes[0].reason, "");
  assert.equal(doc.generation.usedFallback, false);
  assert.equal(doc.generation.provider, "none");
  assert.deepEqual(doc.generation.validationErrors, []);
});

test("Roadmap: enums, ranges and required fields are enforced", () => {
  assert.ok(errorPaths(new Roadmap(roadmap({ mode: "magic" }))).includes("mode"));
  assert.ok(errorPaths(new Roadmap(roadmap({ level: "wizard" }))).includes("level"));
  assert.ok(errorPaths(new Roadmap(roadmap({ hoursPerWeek: 0 }))).includes("hoursPerWeek"));
  assert.ok(errorPaths(new Roadmap(roadmap({ hoursPerWeek: 61 }))).includes("hoursPerWeek"));
  assert.ok(errorPaths(new Roadmap(roadmap({ targetWeeks: 53 }))).includes("targetWeeks"));
  assert.ok(errorPaths(new Roadmap(roadmap({ targetWeeks: 2.5 }))).includes("targetWeeks"));
  assert.equal(new Roadmap(roadmap({ targetWeeks: 12 })).validateSync(), undefined);
  assert.ok(errorPaths(new Roadmap(roadmap({ version: 0 }))).includes("version"));
  assert.ok(errorPaths(new Roadmap(roadmap({ userId: undefined }))).includes("userId"));
  assert.ok(errorPaths(new Roadmap(roadmap({ roadmapKey: undefined }))).includes("roadmapKey"));
});

test("Roadmap: node fields are validated", () => {
  assert.ok(errorPaths(new Roadmap(roadmap({ nodes: [node({ status: "finished" })] }))).some((p) => p.endsWith("status")));
  assert.ok(errorPaths(new Roadmap(roadmap({ nodes: [node({ estHours: 25 })] }))).some((p) => p.endsWith("estHours")));
  assert.ok(errorPaths(new Roadmap(roadmap({ nodes: [node({ order: 0 })] }))).some((p) => p.endsWith("order")));
  assert.ok(errorPaths(new Roadmap(roadmap({ nodes: [node({ week: 1.5 })] }))).some((p) => p.endsWith("week")));
  assert.ok(errorPaths(new Roadmap(roadmap({ nodes: [node({ difficulty: "brutal" })] }))).some((p) => p.endsWith("difficulty")));
  assert.ok(errorPaths(new Roadmap(roadmap({ nodes: [node({ addedBy: "robot" })] }))).some((p) => p.endsWith("addedBy")));
});

test("Roadmap: nodes are plain subdocuments without _id", () => {
  const doc = new Roadmap(roadmap());
  assert.equal(doc.nodes[0]._id, undefined);
  assert.equal(doc.toObject().generation._id, undefined);
});

test("Roadmap: refined versions must say which version they came from", () => {
  assert.ok(errorPaths(new Roadmap(roadmap({ mode: "refined", version: 2 }))).includes("refinedFromVersion"));
  assert.equal(
    new Roadmap(roadmap({ mode: "refined", version: 2, refinedFromVersion: 1, refinementReason: "Inserted 1 prerequisite" })).validateSync(),
    undefined
  );
});

test("Roadmap: declares the required indexes, and (userId, roadmapKey, version) is unique", () => {
  const indexes = Roadmap.schema.indexes();
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const versions = indexes.find(([f]) => same(f, { userId: 1, roadmapKey: 1, version: -1 }));
  assert.ok(versions, "missing { userId, roadmapKey, version:-1 }");
  assert.equal(versions[1].unique, true);
  assert.ok(indexes.some(([f]) => same(f, { userId: 1, isActive: 1 })), "missing { userId, isActive }");
});

test("Roadmap: model has no Mixed/Object fields", () => {
  const walk = (schema, prefix = "") => {
    for (const [path, type] of Object.entries(schema.paths)) {
      assert.notEqual(type.instance, "Mixed", `${prefix}${path} is Mixed`);
      if (type.schema) walk(type.schema, `${prefix}${path}.`);
    }
  };
  walk(Roadmap.schema);
  walk(LearnerState.schema);
});

// --- LearnerState -------------------------------------------------------------------------
const learner = (over = {}) => ({
  userId: oid(),
  topicMastery: [{ topicId: "dsa-arrays", mean: 0.7, uncertainty: 0.2 }],
  weakTopicIds: ["dsa-dfs"],
  doubtCountByTopic: [{ topicId: "dsa-dfs", count: 3 }],
  ...over,
});

test("LearnerState: valid document passes, defaults applied", () => {
  const doc = new LearnerState(learner());
  assert.equal(doc.validateSync(), undefined);
  assert.equal(doc.lastInterviewAt, null);
  assert.ok(doc.topicMastery[0].updatedAt instanceof Date);

  const empty = new LearnerState({ userId: oid() });
  assert.equal(empty.validateSync(), undefined);
  assert.deepEqual(empty.topicMastery.toObject(), []);
});

test("LearnerState: mastery stays within 0..1 and counts are non-negative integers", () => {
  const bad = (m) => errorPaths(new LearnerState(learner({ topicMastery: [m] })));
  assert.ok(bad({ topicId: "t", mean: 1.2, uncertainty: 0.1 }).some((p) => p.endsWith("mean")));
  assert.ok(bad({ topicId: "t", mean: -0.1, uncertainty: 0.1 }).some((p) => p.endsWith("mean")));
  assert.ok(bad({ topicId: "t", mean: 0.5, uncertainty: 2 }).some((p) => p.endsWith("uncertainty")));
  assert.ok(bad({ mean: 0.5, uncertainty: 0.5 }).some((p) => p.endsWith("topicId")));
  assert.equal(new LearnerState(learner({ topicMastery: [{ topicId: "t", mean: 0, uncertainty: 1 }] })).validateSync(), undefined);

  const doubt = (c) => errorPaths(new LearnerState(learner({ doubtCountByTopic: [{ topicId: "t", count: c }] })));
  assert.ok(doubt(-1).length > 0);
  assert.ok(doubt(1.5).length > 0);
  assert.equal(doubt(0).length, 0);
});

test("LearnerState: userId is required and unique", () => {
  assert.ok(errorPaths(new LearnerState({})).includes("userId"));
  const unique = LearnerState.schema.indexes().find(([f]) => JSON.stringify(f) === '{"userId":1}');
  assert.ok(unique && unique[1].unique === true);
});

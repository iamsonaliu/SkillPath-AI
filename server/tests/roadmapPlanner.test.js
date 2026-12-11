import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PlannerError,
  topologicalSort,
  assignWeeks,
  buildStaticRoadmap,
  sumHours,
  nodeIdForTopic,
} from "../services/roadmapPlanner.js";
import { validateRoadmapNodes } from "../services/roadmapValidator.js";
import { createTopicCatalog } from "../services/topicCatalogService.js";

const n = (id, prereqs = [], extra = {}) => ({ nodeId: id, prerequisites: prereqs, estHours: 1, ...extra });
const ids = (nodes) => nodes.map((x) => x.nodeId);

// ---------------------------------------------------------------------------
// topologicalSort
// ---------------------------------------------------------------------------
test("topologicalSort puts prerequisites first and assigns order 1..n", () => {
  const out = topologicalSort([n("c", ["b"]), n("b", ["a"]), n("a")]);
  assert.deepEqual(ids(out), ["a", "b", "c"]);
  assert.deepEqual(out.map((x) => x.order), [1, 2, 3]);
});

test("topologicalSort is stable: independent nodes keep their input order", () => {
  assert.deepEqual(ids(topologicalSort([n("x"), n("y"), n("z")])), ["x", "y", "z"]);
});

test("topologicalSort honours priority among ready nodes, but never over a prerequisite", () => {
  const prio = (node) => node.p;
  const out = topologicalSort([n("x", [], { p: 2 }), n("y", [], { p: 0 }), n("z", [], { p: 1 })], { priorityOf: prio });
  assert.deepEqual(ids(out), ["y", "z", "x"]);

  const dep = topologicalSort([n("a", [], { p: 5 }), n("b", ["a"], { p: 0 })], { priorityOf: prio });
  assert.deepEqual(ids(dep), ["a", "b"]);
});

test("topologicalSort throws CYCLE on a cycle and on a self-loop", () => {
  assert.throws(() => topologicalSort([n("a", ["b"]), n("b", ["a"])]), (e) => e instanceof PlannerError && e.code === "CYCLE");
  assert.throws(() => topologicalSort([n("a", ["a"])]), (e) => e.code === "CYCLE");
});

test("topologicalSort ignores unknown prerequisites, rejects duplicate ids, and does not mutate input", () => {
  const input = [n("b", ["ghost"]), n("a")];
  const snapshot = JSON.stringify(input);
  assert.deepEqual(ids(topologicalSort(input)), ["b", "a"]);
  assert.equal(JSON.stringify(input), snapshot);
  assert.throws(() => topologicalSort([n("a"), n("a")]), (e) => e.code === "DUPLICATE_NODE");
});

// ---------------------------------------------------------------------------
// assignWeeks
// ---------------------------------------------------------------------------
const weeks = (hours, hpw, statuses = []) =>
  assignWeeks(hours.map((h, i) => ({ nodeId: `n${i}`, estHours: h, status: statuses[i] ?? "pending" })), hpw).map((x) => x.week);

test("assignWeeks fills weeks sequentially", () => {
  assert.deepEqual(weeks([4, 4, 4, 4], 10), [1, 1, 2, 2]);
});

test("assignWeeks allows an exact fit and never splits a node that fits in a week", () => {
  assert.deepEqual(weeks([5, 5, 5], 10), [1, 1, 2]);
  assert.deepEqual(weeks([6, 6], 10), [1, 2]);
});

test("assignWeeks gives a node larger than a week its own weeks, and the next node starts after them", () => {
  assert.deepEqual(weeks([4, 25, 3], 10), [1, 2, 5]);
  assert.deepEqual(weeks([12, 3], 10), [1, 3]);
});

test("assignWeeks charges no time for skipped nodes", () => {
  assert.deepEqual(weeks([6, 6, 6], 10, ["pending", "skipped", "pending"]), [1, 1, 2]);
});

test("assignWeeks validates hoursPerWeek, handles empty input and does not mutate", () => {
  assert.throws(() => assignWeeks([], 0), PlannerError);
  assert.throws(() => assignWeeks([], "abc"), PlannerError);
  assert.deepEqual(assignWeeks([], 10), []);
  const input = [{ nodeId: "a", estHours: 3 }];
  assignWeeks(input, 10);
  assert.equal(input[0].week, undefined);
});

// ---------------------------------------------------------------------------
// buildStaticRoadmap (shipped DSA catalogue)
// ---------------------------------------------------------------------------
const build = (over = {}) =>
  buildStaticRoadmap({ domain: "dsa", goal: "SDE placement", level: "beginner", hoursPerWeek: 10, ...over });

const check = (result, extra = {}) =>
  validateRoadmapNodes(result.nodes, {
    constraints: { domain: "dsa", knownTopicIds: [...(extra.known ?? []), ...result.impliedKnownTopicIds], ...extra.constraints },
  });

test("static beginner placement-core: 21 valid, ordered, pending nodes with weeks", () => {
  const r = build();
  assert.equal(r.presetId, "placement-core");
  assert.equal(r.nodes.length, 21);
  assert.deepEqual(check(r).errors, []);
  assert.ok(r.nodes.every((x) => x.status === "pending" && x.addedBy === "initial" && x.week >= 1));
  assert.equal(r.totalEstHours, sumHours(r.nodes));
  assert.equal(r.totalEstHours, 133);
  assert.ok(r.nodes[0].week === 1 && r.nodes.at(-1).week > 1);
  assert.deepEqual(r.impliedKnownTopicIds, []);
});

test("static roadmap is deterministic", () => {
  assert.deepEqual(build(), build());
});

test("static easy topics are scheduled before harder ones that are ready at the same time", () => {
  const r = build();
  const pos = (t) => r.nodes.findIndex((x) => x.topicId === t);
  assert.ok(pos("dsa-stack") < pos("dsa-recursion"), "easy stack before medium recursion");
});

test("static: known topics are dropped and block expansion to their prerequisites", () => {
  const mk = (id, pre = []) => ({
    topicId: `x-${id}`, domain: "x", name: id.toUpperCase(), prerequisites: pre.map((p) => `x-${p}`),
    difficulty: "easy", estHours: 2, tags: ["t"],
  });
  const catalog = createTopicCatalog({
    topics: [mk("a"), mk("b", ["a"]), mk("c", ["b"])],
    presets: [{ presetId: "all", domain: "x", label: "All", goal: "everything", description: "d", topicIds: ["x-c"] }],
  });
  const input = { domain: "x", goal: "everything", level: "beginner", hoursPerWeek: 10 };

  assert.deepEqual(buildStaticRoadmap(input, { catalog }).nodes.map((x) => x.topicId), ["x-a", "x-b", "x-c"]);

  const withKnown = buildStaticRoadmap({ ...input, knownTopicIds: ["x-b"] }, { catalog });
  assert.deepEqual(withKnown.nodes.map((x) => x.topicId), ["x-c"], "a is not pulled in via known b");
  assert.deepEqual(withKnown.nodes[0].prerequisites, []);
  assert.deepEqual(withKnown.impliedKnownTopicIds, [], "declared topics are not reported as implied");
});

test("static: a declared known topic that is itself in the preset is dropped", () => {
  const r = build({ knownTopicIds: ["dsa-strings", "dsa-not-a-topic"] });
  assert.ok(!r.nodes.some((x) => x.topicId === "dsa-strings"));
  assert.equal(r.nodes.length, 20);
  assert.deepEqual(check(r, { known: ["dsa-strings"] }).errors, []);
});

test("static intermediate: foundations topics are dropped and reported as implied", () => {
  const r = build({ level: "intermediate" });
  const topics = r.nodes.map((x) => x.topicId);
  assert.ok(!topics.includes("dsa-programming-basics") && !topics.includes("dsa-complexity-analysis"));
  assert.equal(r.nodes.length, 19);
  assert.deepEqual(r.impliedKnownTopicIds, ["dsa-complexity-analysis", "dsa-programming-basics"]);
  assert.deepEqual(check(r).errors, []);
  // Without the implied topics the validator correctly objects: they ARE required.
  const bare = validateRoadmapNodes(r.nodes, { constraints: { domain: "dsa" } });
  assert.ok(bare.errors.some((e) => /requires topic dsa-programming-basics/.test(e)));
});

test("static advanced: also drops easy topics nobody remaining needs", () => {
  const r = build({ level: "advanced" });
  const topics = r.nodes.map((x) => x.topicId);
  assert.ok(!topics.includes("dsa-strings"), "strings is easy and not a prerequisite of anything left");
  assert.ok(topics.includes("dsa-arrays"), "arrays is easy but needed by remaining topics");
  assert.ok(r.impliedKnownTopicIds.includes("dsa-strings"));
  assert.equal(r.nodes.length, 18);
  assert.deepEqual(check(r).errors, []);
});

test("static: advanced + interview-advanced assumes placement-core and stays within 8-25 nodes", () => {
  const r = build({ goal: "FAANG-style interviews", level: "advanced" });
  assert.equal(r.presetId, "interview-advanced");
  assert.equal(r.nodes.length, 13);
  assert.ok(r.nodes.some((x) => x.topicId === "dsa-prefix-sums"), "segment-tree needs prefix-sums, which placement-core lacks");
  assert.ok(!r.nodes.some((x) => x.topicId === "dsa-arrays"));
  assert.ok(r.impliedKnownTopicIds.includes("dsa-arrays"));
  assert.deepEqual(check(r).errors, []);
});

test("static: interview-advanced for a beginner is too big and the validator says so (planner does not enforce counts)", () => {
  const r = build({ presetId: "interview-advanced", level: "beginner" });
  assert.ok(r.nodes.length > 25);
  assert.ok(check(r).errors.some((e) => /between 8 and 25 nodes/.test(e)));
});

test("static: preset resolution by presetId, goal text, and default", () => {
  assert.equal(build({ presetId: "foundations" }).presetId, "foundations");
  assert.equal(build({ goal: "faang-style interviews", level: "advanced" }).presetId, "interview-advanced");
  assert.equal(build({ goal: "something unrecognised" }).presetId, "placement-core");
});

test("static: invalid input raises PlannerError", () => {
  assert.throws(() => build({ level: "wizard" }), (e) => e instanceof PlannerError && e.code === "INVALID_INPUT");
  assert.throws(() => build({ hoursPerWeek: 0 }), PlannerError);
  assert.throws(() => build({ hoursPerWeek: 61 }), PlannerError);
  assert.throws(() => build({ presetId: "nope" }), /Unknown goal preset/);
  assert.throws(() => build({ domain: "cooking" }), PlannerError);
});

test("static: node ids follow n-<topicId> and prerequisites reference only included nodes", () => {
  const r = build();
  const idSet = new Set(r.nodes.map((x) => x.nodeId));
  for (const node of r.nodes) {
    assert.equal(node.nodeId, nodeIdForTopic(node.topicId));
    node.prerequisites.forEach((p) => assert.ok(idSet.has(p)));
  }
});

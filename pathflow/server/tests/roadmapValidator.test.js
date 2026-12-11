import { test } from "node:test";
import assert from "node:assert/strict";
import { validateRoadmapNodes } from "../services/roadmapValidator.js";
import { buildStaticRoadmap } from "../services/roadmapPlanner.js";

const base = () => buildStaticRoadmap({ domain: "dsa", goal: "SDE placement", level: "beginner", hoursPerWeek: 10 });
const nodes = () => structuredClone(base().nodes);
const run = (list, constraints = {}) => validateRoadmapNodes(list, { constraints: { domain: "dsa", ...constraints } });
const find = (list, topic) => list.find((x) => x.topicId === topic);
const has = (result, re) => result.errors.some((e) => re.test(e));
const reorder = (list) => list.map((x, i) => ({ ...x, order: i + 1 }));

test("baseline planner output is valid", () => {
  const r = run(nodes());
  assert.equal(r.valid, true);
  assert.deepEqual(r.errors, []);
});

test("rejects a non-array", () => {
  const r = run("nope");
  assert.equal(r.valid, false);
  assert.match(r.errors[0], /array/);
});

// --- 8-25 nodes -------------------------------------------------------------
test("node count: 8 and 25 are the inclusive bounds", () => {
  // exactly 8: intermediate foundations preset
  const eight = buildStaticRoadmap({ domain: "dsa", presetId: "foundations", level: "intermediate", hoursPerWeek: 10 });
  assert.equal(eight.nodes.length, 8);
  assert.equal(run(eight.nodes, { knownTopicIds: eight.impliedKnownTopicIds }).valid, true);
  // 7 fails
  const seven = reorder(eight.nodes.slice(0, 7));
  assert.ok(has(run(seven, { knownTopicIds: eight.impliedKnownTopicIds }), /between 8 and 25 nodes \(got 7\)/));
  // too many: 21 nodes against a lowered cap
  assert.ok(has(run(nodes(), { maxNodes: 20 }), /between 8 and 20 nodes \(got 21\)/));
  assert.equal(run(nodes(), { maxNodes: 21 }).valid, true);
});

// --- shape ------------------------------------------------------------------
test("shape: missing fields, bad enums and extra fields are reported", () => {
  const a = nodes();
  delete a[0].status;
  assert.ok(has(run(a), /status/));

  const b = nodes();
  b[0].difficulty = "legendary";
  assert.ok(has(run(b), /difficulty/));

  const c = nodes();
  c[0].surprise = 1;
  assert.ok(has(run(c), /surprise/));

  const d = nodes();
  d[0].description = "";
  assert.ok(has(run(d), /description/));
});

test("shape: week is optional (LLM output is validated before weeks exist)", () => {
  const list = nodes().map(({ week, ...rest }) => rest);
  assert.equal(run(list).valid, true);
});

// --- unique nodeId / order ----------------------------------------------------
test("nodeId must be unique", () => {
  const list = nodes();
  list[1].nodeId = list[0].nodeId;
  assert.ok(has(run(list), /duplicate nodeId/));
});

test("order must be unique and contiguous 1..n", () => {
  const dup = nodes();
  dup[1].order = dup[0].order;
  assert.ok(has(run(dup), /unique and contiguous/));

  const gap = nodes();
  gap[gap.length - 1].order += 5;
  assert.ok(has(run(gap), /unique and contiguous/));

  // shuffled array order with valid `order` values is fine
  const shuffled = nodes().reverse();
  assert.equal(run(shuffled).valid, true);
});

// --- topics exist / domain ------------------------------------------------------
test("topicId must exist in the catalogue and match the domain", () => {
  const list = nodes();
  list[0].topicId = "dsa-made-up";
  assert.ok(has(run(list), /unknown topicId "dsa-made-up"/));

  assert.ok(has(run(nodes(), { domain: "other" }), /not in domain "other"/));
});

test("a topic may appear once as initial, but a refinement revisit may repeat it", () => {
  const dup = nodes();
  dup[0].topicId = dup[1].topicId;
  assert.ok(has(run(dup), /duplicate topic in roadmap/));

  const revisit = nodes();
  revisit.push({
    ...revisit[0], nodeId: "n-revisit-1", order: revisit.length + 1, prerequisites: [],
    addedBy: "refinement", reason: "weak", estHours: 2,
  });
  const r = run(revisit, { maxNodes: 30 });
  assert.ok(!has(r, /duplicate topic/));
  assert.equal(r.valid, true);
});

// --- node prerequisites -----------------------------------------------------------
test("node prerequisites must exist", () => {
  const list = nodes();
  list[3].prerequisites = [...list[3].prerequisites, "n-ghost"];
  assert.ok(has(run(list), /unknown prerequisite node "n-ghost"/));
});

test("node prerequisites must have a lower order", () => {
  const list = nodes();
  list[0].prerequisites = [list.at(-1).nodeId];
  const r = run(list);
  assert.ok(has(r, /must come earlier/));
});

test("a node cannot list itself", () => {
  const list = nodes();
  list[2].prerequisites = [list[2].nodeId];
  assert.ok(has(run(list), /itself/));
});

test("the prerequisite graph must be acyclic", () => {
  const list = nodes();
  const a = list[4];
  const b = list[5];
  a.prerequisites = [...a.prerequisites, b.nodeId];
  b.prerequisites = [...b.prerequisites, a.nodeId];
  assert.ok(has(run(list), /cycle involving/));
});

// --- catalogue prerequisites ----------------------------------------------------------
test("catalogue prerequisites: a missing, unknown-to-the-learner prerequisite is flagged", () => {
  const list = reorder(nodes().filter((x) => x.topicId !== "dsa-arrays"));
  list.forEach((x) => (x.prerequisites = x.prerequisites.filter((p) => p !== "n-dsa-arrays")));
  assert.ok(has(run(list), /requires topic dsa-arrays/));
});

test("catalogue prerequisites: the same gap is fine when the learner knows the topic", () => {
  const list = reorder(nodes().filter((x) => x.topicId !== "dsa-arrays"));
  list.forEach((x) => (x.prerequisites = x.prerequisites.filter((p) => p !== "n-dsa-arrays")));
  const r = run(list, { knownTopicIds: ["dsa-arrays"] });
  assert.ok(!has(r, /requires topic dsa-arrays/));
});

test("catalogue prerequisites: present but in the wrong order is flagged", () => {
  const list = nodes();
  const arrays = find(list, "dsa-arrays");
  const hashing = find(list, "dsa-hashing");
  [arrays.order, hashing.order] = [hashing.order, arrays.order];
  hashing.prerequisites = hashing.prerequisites.filter((p) => p !== arrays.nodeId);
  assert.ok(has(run(list), /topic dsa-arrays must come before dsa-hashing/));
});

// --- hours ---------------------------------------------------------------------------------
test("estHours must be within 0.5-20 per node (bounds inclusive)", () => {
  for (const bad of [0.4, 0, 20.5, 25]) {
    const list = nodes();
    list[0].estHours = bad;
    assert.ok(has(run(list), /estHours/), `${bad} should fail`);
  }
  for (const ok of [0.5, 20]) {
    const list = nodes();
    list[0].estHours = ok;
    assert.ok(!has(run(list), /estHours/), `${ok} should pass`);
  }
});

// --- time budget -----------------------------------------------------------------------------
test("time budget: total hours must be within +/-25% of targetWeeks x hoursPerWeek", () => {
  // total is 133h
  assert.equal(run(nodes(), { targetWeeks: 13, hoursPerWeek: 10 }).valid, true); // budget 130
  assert.equal(run(nodes(), { targetWeeks: 11, hoursPerWeek: 10 }).valid, true); // max 137.5
  assert.ok(has(run(nodes(), { targetWeeks: 10, hoursPerWeek: 10 }), /time budget of 100h/)); // max 125
  assert.ok(has(run(nodes(), { targetWeeks: 20, hoursPerWeek: 10 }), /time budget/)); // min 150
  assert.ok(has(run(nodes(), { targetWeeks: 4, hoursPerWeek: 10 }), /time budget/));
});

test("time budget is skipped when targetWeeks is not given", () => {
  assert.equal(run(nodes(), { hoursPerWeek: 10 }).valid, true);
});

// --- done at creation ------------------------------------------------------------------------
test("a new roadmap cannot contain done nodes unless allowDone", () => {
  const list = nodes();
  list[0].status = "done";
  assert.ok(has(run(list), /cannot contain done nodes/));
  assert.equal(run(list, { allowDone: true }).valid, true);
});

test("errors are plain strings suitable for feeding back to an LLM, and accumulate", () => {
  const list = nodes();
  list[0].estHours = 99;
  list[1].topicId = "dsa-made-up";
  const r = run(list);
  assert.equal(r.valid, false);
  assert.ok(r.errors.length >= 2);
  assert.ok(r.errors.every((e) => typeof e === "string"));
});

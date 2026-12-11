import { test } from "node:test";
import assert from "node:assert/strict";
import {
  refineRoadmapNodes,
  summarizeRefinement,
  emptyDiff,
  REFINER_CONFIG,
  REVISIT_PREFIX,
} from "../services/roadmapRefiner.js";
import { buildStaticRoadmap } from "../services/roadmapPlanner.js";
import { validateRoadmapNodes } from "../services/roadmapValidator.js";

// --- helpers --------------------------------------------------------------------------
const base = (level = "beginner") =>
  buildStaticRoadmap({ domain: "dsa", goal: "SDE placement", level, hoursPerWeek: 10 }).nodes;
const state = (over = {}) => ({ topicMastery: [], weakTopicIds: [], doubtCountByTopic: [], lastInterviewAt: null, ...over });
const m = (topicId, mean, uncertainty = 0.2) => ({ topicId, mean, uncertainty, updatedAt: null });
const doubts = (...pairs) => pairs.map(([topicId, count]) => ({ topicId, count }));
const withStatus = (nodes, map) => nodes.map((n) => (map[n.topicId] ? { ...n, status: map[n.topicId] } : n));
const refine = (nodes, learnerState, opts = {}) =>
  refineRoadmapNodes({ nodes, learnerState, knownTopicIds: opts.known ?? [], hoursPerWeek: 10, config: opts.config });
const ids = (nodes) => nodes.map((n) => n.topicId);
const at = (nodes, topic) => nodes.findIndex((n) => n.topicId === topic);
const get = (nodes, topic) => nodes.find((n) => n.topicId === topic);
const check = (result, declared = []) =>
  validateRoadmapNodes(result.nodes, {
    constraints: {
      domain: "dsa", knownTopicIds: [...declared, ...result.assumedKnownTopicIds],
      allowDone: true, minNodes: 1, maxNodes: 40,
    },
  });
const strip = ({ order, week, ...rest }) => rest; // order and week are derived and may shift

const assertValid = (result, declared) => {
  const { valid, errors } = check(result, declared);
  assert.ok(valid, errors.join("; "));
};

// ===========================================================================
// no evidence
// ===========================================================================
test("no evidence (empty or missing state) -> unchanged, same nodes, empty diff", () => {
  const nodes = base();
  for (const s of [state(), undefined, null]) {
    const r = refine(nodes, s);
    assert.equal(r.changed, false);
    assert.deepEqual(r.nodes, nodes);
    assert.deepEqual(r.diff, emptyDiff());
    assert.equal(r.reason, "");
  }
});

test("evidence about topics outside the roadmap changes nothing", () => {
  const r = refine(base(), state({ topicMastery: [m("dsa-tries", 0.1), m("dsa-ghost", 0.95)], doubtCountByTopic: doubts(["dsa-tries", 9]) }));
  assert.equal(r.changed, false);
});

test("the input nodes are never mutated", () => {
  const nodes = withStatus(base("intermediate"), { "dsa-stack": "done" });
  const snapshot = structuredClone(nodes);
  refine(nodes, state({ topicMastery: [m("dsa-arrays", 0.3), m("dsa-strings", 0.9)], doubtCountByTopic: doubts(["dsa-greedy", 4]) }));
  assert.deepEqual(nodes, snapshot);
});

// ===========================================================================
// Rule 4: strong compression
// ===========================================================================
test("rule 4: a strong pending node is skipped (kept, with a reason), nothing else changes", () => {
  const nodes = base();
  const r = refine(nodes, state({ topicMastery: [m("dsa-arrays", 0.9)] }));
  assert.equal(r.changed, true);
  const arrays = get(r.nodes, "dsa-arrays");
  assert.equal(arrays.status, "skipped");
  assert.match(arrays.reason, /Strong mastery \(0\.90\)/);
  assert.equal(r.nodes.length, nodes.length, "never deleted");
  assert.deepEqual(r.diff, { ...emptyDiff(), skipped: ["n-dsa-arrays"] });
  assert.equal(r.reason, "Skipped 1 strong topic");
  assert.deepEqual(ids(r.nodes), ids(nodes), "order unchanged");
  assertValid(r);
});

test("rule 4: thresholds are strict (mean > 0.8, uncertainty < 0.5)", () => {
  const run = (mean, unc) => refine(base(), state({ topicMastery: [m("dsa-arrays", mean, unc)] })).changed;
  assert.equal(run(0.8, 0.2), false);
  assert.equal(run(0.81, 0.2), true);
  assert.equal(run(0.95, 0.5), false);
  assert.equal(run(0.95, 0.49), true);
  assert.equal(run(0.95, 0.9), false, "thin evidence is ignored");
});

test("rule 4: only PENDING nodes are skipped; done, in-progress and skipped ones are left alone", () => {
  const s = state({ topicMastery: [m("dsa-arrays", 0.95), m("dsa-strings", 0.95), m("dsa-hashing", 0.95)] });
  const nodes = withStatus(base(), { "dsa-arrays": "done", "dsa-strings": "in_progress", "dsa-hashing": "skipped" });
  assert.equal(refine(nodes, s).changed, false);
});

test("rule 4: a topic flagged weak is never skipped, whatever its mastery says", () => {
  const r = refine(base(), state({ topicMastery: [m("dsa-arrays", 0.95)], weakTopicIds: ["dsa-arrays"] }));
  assert.equal(get(r.nodes, "dsa-arrays").status, "pending");
});

// ===========================================================================
// Rule 2: weak topic + missing prerequisites
// ===========================================================================
test("rule 2: inserts a missing prerequisite immediately before the weak node", () => {
  const nodes = base("intermediate"); // programming-basics and complexity-analysis are not in it
  const r = refine(nodes, state({ topicMastery: [m("dsa-arrays", 0.3)] }));

  assert.equal(r.changed, true);
  assert.deepEqual(r.diff.inserted, ["n-dsa-programming-basics"]);
  const pb = get(r.nodes, "dsa-programming-basics");
  assert.equal(at(r.nodes, "dsa-programming-basics") + 1, at(r.nodes, "dsa-arrays"));
  assert.equal(pb.addedBy, "refinement");
  assert.equal(pb.status, "pending");
  assert.equal(pb.estHours, 8);
  assert.match(pb.reason, /Prerequisite gap: Arrays is weak \(mastery 0\.30\) and needs Programming Basics first/);
  assert.ok(get(r.nodes, "dsa-arrays").prerequisites.includes(pb.nodeId));
  assert.ok(get(r.nodes, "dsa-recursion").prerequisites.includes(pb.nodeId), "later nodes that build on it get the edge");
  assert.equal(at(r.nodes, "dsa-complexity-analysis"), -1, "only direct prerequisites of the weak node are considered");
  assert.equal(r.nodes.length, nodes.length + 1);
  assert.deepEqual(r.nodes.map((n) => n.order), r.nodes.map((_, i) => i + 1));
  assert.equal(r.reason, "Inserted 1 prerequisite topic");
  assert.ok(r.assumedKnownTopicIds.includes("dsa-complexity-analysis"));
  assertValid(r);
});

test("rule 2: walks missing prerequisites recursively, prerequisites first", () => {
  const only = [{ ...get(base(), "dsa-dynamic-programming-1d"), order: 1, prerequisites: [] }];
  const r = refine(only, state({ topicMastery: [m("dsa-dynamic-programming-1d", 0.2)] }));
  assert.deepEqual(ids(r.nodes), [
    "dsa-programming-basics", "dsa-complexity-analysis", "dsa-recursion", "dsa-arrays", "dsa-dynamic-programming-1d",
  ]);
  assert.deepEqual(get(r.nodes, "dsa-recursion").prerequisites, ["n-dsa-programming-basics", "n-dsa-complexity-analysis"]);
  assert.deepEqual(get(r.nodes, "dsa-dynamic-programming-1d").prerequisites.sort(), ["n-dsa-arrays", "n-dsa-recursion"]);
  assert.equal(r.diff.inserted.length, 4);
  assertValid(r);
});

test("rule 2: inserts before the EARLIEST node that needs the prerequisite, not just before the weak node", () => {
  // hashing is weak and needs complexity-analysis (-> programming-basics); arrays (earlier) needs programming-basics.
  const r = refine(base("intermediate"), state({ topicMastery: [m("dsa-hashing", 0.2)] }));
  assert.deepEqual(ids(r.nodes).slice(0, 4), ["dsa-programming-basics", "dsa-complexity-analysis", "dsa-arrays", "dsa-strings"]);
  assert.deepEqual(r.diff.inserted, ["n-dsa-programming-basics", "n-dsa-complexity-analysis"]);
  assertValid(r);
});

test("rule 2: no insertion when the prerequisite is present, well understood, or declared known", () => {
  const weakArrays = m("dsa-arrays", 0.3);
  assert.equal(refine(base("beginner"), state({ topicMastery: [weakArrays] })).changed, false, "already in the roadmap");
  assert.equal(
    refine(base("intermediate"), state({ topicMastery: [weakArrays, m("dsa-programming-basics", 0.7)] })).changed,
    false, "good mastery evidence"
  );
  assert.equal(
    refine(base("intermediate"), state({ topicMastery: [weakArrays] }), { known: ["dsa-programming-basics"] }).changed,
    false, "declared known and no evidence against it"
  );
});

test("rule 2: declared-known prerequisites ARE inserted when the evidence contradicts the declaration", () => {
  const r = refine(
    base("intermediate"),
    state({ topicMastery: [m("dsa-arrays", 0.3), m("dsa-programming-basics", 0.2)] }),
    { known: ["dsa-programming-basics"] }
  );
  assert.deepEqual(r.diff.inserted, ["n-dsa-programming-basics"]);
});

test("rule 2: needs a weak node: not weak, or too uncertain, or the prerequisite alone being weak, changes nothing", () => {
  const intermediate = base("intermediate");
  assert.equal(refine(intermediate, state({ topicMastery: [m("dsa-arrays", 0.6)] })).changed, false);
  assert.equal(refine(intermediate, state({ topicMastery: [m("dsa-arrays", 0.3, 0.5)] })).changed, false, "uncertainty 0.5 is too thin");
  assert.equal(refine(intermediate, state({ topicMastery: [m("dsa-programming-basics", 0.1)] })).changed, false);
});

test("rule 2: a weak topic flagged by the revision module (weakTopicIds) counts, with a matching reason", () => {
  const r = refine(base("intermediate"), state({ weakTopicIds: ["dsa-arrays"] }));
  assert.deepEqual(r.diff.inserted, ["n-dsa-programming-basics"]);
  assert.match(get(r.nodes, "dsa-programming-basics").reason, /flagged weak/);
});

test("rule 2: never inserts in front of progress the learner has already made", () => {
  const rest = base("intermediate");
  const recursion = { ...get(rest, "dsa-recursion"), status: "done" };
  const nodes = [recursion, ...rest.filter((n) => n.topicId !== "dsa-recursion")].map((n, i) => ({ ...n, order: i + 1 }));
  // arrays is weak and needs programming-basics, but the earliest node needing it (recursion) is done
  const r = refine(nodes, state({ topicMastery: [m("dsa-arrays", 0.3)] }));
  assert.equal(r.changed, false);
});

test("rule 2: a weak topic that is already done gets a revisit (rule 3), not prerequisites", () => {
  const nodes = withStatus(base("intermediate"), { "dsa-arrays": "done" });
  const r = refine(nodes, state({ topicMastery: [m("dsa-arrays", 0.3)] }));
  assert.deepEqual(r.diff.inserted, []);
  assert.deepEqual(r.diff.revisits, ["n-revisit-dsa-arrays"]);
});

// ===========================================================================
// Rule 3: weak + done -> revisit
// ===========================================================================
test("rule 3: a weak done topic gets one short revisit node appended at the end", () => {
  const nodes = withStatus(base(), { "dsa-arrays": "done" });
  const r = refine(nodes, state({ topicMastery: [m("dsa-arrays", 0.2)] }));

  assert.equal(r.nodes.length, nodes.length + 1);
  const revisit = r.nodes.at(-1);
  assert.equal(revisit.nodeId, `${REVISIT_PREFIX}dsa-arrays`);
  assert.equal(revisit.topicId, "dsa-arrays");
  assert.equal(revisit.title, "Revisit: Arrays");
  assert.equal(revisit.estHours, 2.4, "40% of 6h");
  assert.equal(revisit.status, "pending");
  assert.equal(revisit.addedBy, "refinement");
  assert.deepEqual(revisit.prerequisites, ["n-dsa-arrays"]);
  assert.equal(revisit.order, nodes.length + 1);
  assert.match(revisit.reason, /Revisit: Arrays looks weak \(mastery 0\.20\)/);
  assert.deepEqual(r.diff.revisits, [revisit.nodeId]);
  assert.equal(r.reason, "Revisit 1 weak topic");
  assert.equal(get(r.nodes, "dsa-arrays").status, "done");
  assertValid(r);
});

test("rule 3: once per topic, even if the revisit itself is later finished and the topic is still weak", () => {
  const s = state({ topicMastery: [m("dsa-arrays", 0.2)] });
  const first = refine(withStatus(base(), { "dsa-arrays": "done" }), s);
  assert.equal(refine(first.nodes, s).changed, false);

  const finished = first.nodes.map((n) => (n.nodeId === `${REVISIT_PREFIX}dsa-arrays` ? { ...n, status: "done" } : n));
  assert.equal(refine(finished, s).changed, false, "a done revisit is not revisited again");
});

test("rule 3: only for DONE topics that are weak with enough evidence (or flagged)", () => {
  const done = withStatus(base(), { "dsa-arrays": "done" });
  assert.equal(refine(base(), state({ topicMastery: [m("dsa-arrays", 0.2)] })).diff.revisits.length, 0, "pending is not revisited");
  assert.equal(refine(done, state({ topicMastery: [m("dsa-arrays", 0.6)] })).changed, false, "done and fine");
  assert.equal(refine(done, state({ topicMastery: [m("dsa-arrays", 0.2, 0.6)] })).changed, false, "too uncertain");
  assert.equal(refine(done, state({ topicMastery: [m("dsa-arrays", 0.4)] })).changed, false, "0.4 is not below the threshold");
  assert.deepEqual(refine(done, state({ weakTopicIds: ["dsa-arrays"] })).diff.revisits, ["n-revisit-dsa-arrays"]);
});

test("rule 3: revisit hours have a floor of 0.5", () => {
  const nodes = base().map((n) => (n.topicId === "dsa-arrays" ? { ...n, status: "done", estHours: 1 } : n));
  const r = refine(nodes, state({ topicMastery: [m("dsa-arrays", 0.2)] }));
  assert.equal(get(r.nodes, "dsa-arrays").estHours, 1);
  assert.equal(r.nodes.at(-1).estHours, 0.5);
});

// ===========================================================================
// Rule 5: frequent doubts -> earlier
// ===========================================================================
test("rule 5: a pending topic with >= 3 doubts moves earlier, but not before its prerequisites", () => {
  const nodes = base();
  const before = at(nodes, "dsa-greedy");
  const r = refine(nodes, state({ doubtCountByTopic: doubts(["dsa-greedy", 3]) }));

  const after = at(r.nodes, "dsa-greedy");
  assert.ok(after < before, `${after} < ${before}`);
  assert.equal(after, at(r.nodes, "dsa-sorting-basics") + 1, "right behind its prerequisite");
  assert.deepEqual(r.diff.reordered, ["n-dsa-greedy"]);
  assert.equal(r.reason, "Moved 1 doubt-heavy topic earlier");
  assert.deepEqual(ids(r.nodes).filter((t) => t !== "dsa-greedy"), ids(nodes).filter((t) => t !== "dsa-greedy"), "everything else keeps its relative order");
  assertValid(r);
});

test("rule 5: fewer than 3 doubts does nothing", () => {
  assert.equal(refine(base(), state({ doubtCountByTopic: doubts(["dsa-greedy", 2]) })).changed, false);
});

test("rule 5: it never moves past finished or in-progress work", () => {
  const nodes = base();
  const before = nodes[at(nodes, "dsa-greedy") - 1].topicId; // dsa-dfs sits right before greedy
  for (const status of ["done", "in_progress"]) {
    const r = refine(withStatus(nodes, { [before]: status }), state({ doubtCountByTopic: doubts(["dsa-greedy", 5]) }));
    assert.equal(r.changed, false, status);
  }
});

test("rule 5: only pending topics move; a done topic with many doubts stays put", () => {
  const nodes = withStatus(base(), { "dsa-greedy": "done" });
  assert.equal(refine(nodes, state({ doubtCountByTopic: doubts(["dsa-greedy", 9]) })).changed, false);
});

test("rule 5: several doubt-heavy topics keep a stable order and a repeat run changes nothing", () => {
  const s = state({ doubtCountByTopic: doubts(["dsa-greedy", 5], ["dsa-dynamic-programming-1d", 4], ["dsa-heaps", 3]) });
  const first = refine(base(), s);
  assert.equal(first.changed, true);
  assert.deepEqual(first.diff.reordered.sort(), ["n-dsa-dynamic-programming-1d", "n-dsa-greedy", "n-dsa-heaps"]);
  assertValid(first);
  const second = refine(first.nodes, s);
  assert.equal(second.changed, false);
});

// ===========================================================================
// Rule 1: done nodes are never touched
// ===========================================================================
const everything = () => {
  const nodes = withStatus(base("intermediate"), { "dsa-binary-search": "done", "dsa-stack": "done", "dsa-queue": "done" });
  const s = state({
    topicMastery: [m("dsa-arrays", 0.3), m("dsa-binary-search", 0.2), m("dsa-stack", 0.92), m("dsa-strings", 0.9)],
    doubtCountByTopic: doubts(["dsa-greedy", 3]),
  });
  return { nodes, s };
};

test("rule 1: with every other rule firing, done nodes keep every field except derived order/week", () => {
  const { nodes, s } = everything();
  const r = refine(nodes, s);

  assert.ok(r.diff.inserted.length >= 1 && r.diff.skipped.length >= 1 && r.diff.revisits.length >= 1 && r.diff.reordered.length >= 1,
    "this scenario exercises all four rules");
  const doneBefore = nodes.filter((n) => n.status === "done");
  for (const original of doneBefore) {
    assert.deepEqual(strip(get(r.nodes, original.topicId)), strip(original), original.topicId);
  }
  // their relative order is unchanged and nothing finished moved behind something it was ahead of
  assert.deepEqual(r.nodes.filter((n) => n.status === "done").map((n) => n.nodeId), doneBefore.map((n) => n.nodeId));
  assert.equal(get(r.nodes, "dsa-stack").status, "done", "strong + done stays done (not skipped)");
  assertValid(r);
});

test("rule 1: pending work is still refined around done nodes (doubt node lands right after the last finished one)", () => {
  const { nodes, s } = everything();
  const r = refine(nodes, s);
  assert.equal(at(r.nodes, "dsa-greedy"), at(r.nodes, "dsa-queue") + 1);
});

// ===========================================================================
// Idempotency
// ===========================================================================
test("idempotent: re-running on the refined roadmap with the same state changes nothing", () => {
  const { nodes, s } = everything();
  const first = refine(nodes, s);
  assert.equal(first.changed, true);
  const second = refine(first.nodes, s);
  assert.equal(second.changed, false);
  assert.deepEqual(second.nodes, first.nodes);
  assert.deepEqual(second.diff, emptyDiff());
});

test("idempotent for each rule on its own", () => {
  const cases = [
    [base(), state({ topicMastery: [m("dsa-arrays", 0.9)] })],
    [base("intermediate"), state({ topicMastery: [m("dsa-arrays", 0.3)] })],
    [base("intermediate"), state({ topicMastery: [m("dsa-hashing", 0.2)] })],
    [withStatus(base(), { "dsa-arrays": "done" }), state({ topicMastery: [m("dsa-arrays", 0.2)] })],
    [base(), state({ doubtCountByTopic: doubts(["dsa-greedy", 4]) })],
  ];
  for (const [nodes, s] of cases) {
    const first = refine(nodes, s);
    assert.equal(first.changed, true);
    assert.equal(refine(first.nodes, s).changed, false);
  }
});

// ===========================================================================
// Rule 6: re-sort, weeks, validity
// ===========================================================================
test("rule 6: refined nodes are renumbered 1..n, weeks recomputed, and skipped nodes cost no hours", () => {
  const r = refine(base("intermediate"), state({ topicMastery: [m("dsa-arrays", 0.3), m("dsa-strings", 0.9)] }));
  assert.deepEqual(r.nodes.map((n) => n.order), r.nodes.map((_, i) => i + 1));
  assert.ok(r.nodes.every((n) => Number.isInteger(n.week) && n.week >= 1));
  const weeks = r.nodes.map((n) => n.week);
  assert.deepEqual(weeks, [...weeks].sort((a, b) => a - b), "weeks never go backwards");
  // a week may exceed the budget only when a single node is bigger than the budget by itself
  const perWeek = new Map();
  for (const n of r.nodes) {
    if (n.status === "skipped") continue;
    const w = perWeek.get(n.week) ?? { hours: 0, count: 0 };
    perWeek.set(n.week, { hours: w.hours + n.estHours, count: w.count + 1 });
  }
  for (const [week, w] of perWeek) assert.ok(w.hours <= 10 + 1e-9 || w.count === 1, `week ${week}: ${w.hours}h in ${w.count} nodes`);
  const skipped = get(r.nodes, "dsa-strings");
  assert.equal(skipped.status, "skipped");
});

// ===========================================================================
// Rule 8: reason text
// ===========================================================================
test("rule 8: summarizeRefinement reads like the spec's example and pluralises correctly", () => {
  const diff = (over) => ({ ...emptyDiff(), ...over });
  const many = (n) => Array.from({ length: n }, (_, i) => `n${i}`);
  assert.equal(
    summarizeRefinement(diff({ inserted: many(2), skipped: many(1), revisits: many(1) })),
    "Inserted 2 prerequisite topics, skipped 1 strong topic, revisit 1 weak topic"
  );
  assert.equal(summarizeRefinement(diff({ inserted: many(1) })), "Inserted 1 prerequisite topic");
  assert.equal(summarizeRefinement(diff({ reordered: many(2) })), "Moved 2 doubt-heavy topics earlier");
  assert.equal(
    summarizeRefinement(diff({ inserted: many(1), reordered: many(1), skipped: many(3), revisits: many(2) })),
    "Inserted 1 prerequisite topic, moved 1 doubt-heavy topic earlier, skipped 3 strong topics, revisit 2 weak topics"
  );
  assert.equal(summarizeRefinement(emptyDiff()), "");
});

// ===========================================================================
// Config
// ===========================================================================
test("all thresholds live in one frozen config and can be overridden per call", () => {
  assert.ok(Object.isFrozen(REFINER_CONFIG));
  assert.deepEqual(
    { w: REFINER_CONFIG.WEAK_THRESHOLD, s: REFINER_CONFIG.STRONG_THRESHOLD, u: REFINER_CONFIG.MAX_UNCERTAINTY, d: REFINER_CONFIG.DOUBT_PRIORITY_COUNT, r: REFINER_CONFIG.REVISIT_HOURS_FRACTION },
    { w: 0.4, s: 0.8, u: 0.5, d: 3, r: 0.4 }
  );

  assert.equal(refine(base(), state({ topicMastery: [m("dsa-arrays", 0.9)] }), { config: { STRONG_THRESHOLD: 0.95 } }).changed, false);
  assert.equal(refine(base("intermediate"), state({ topicMastery: [m("dsa-arrays", 0.5)] }), { config: { WEAK_THRESHOLD: 0.6 } }).changed, true);
  assert.equal(refine(base(), state({ doubtCountByTopic: doubts(["dsa-greedy", 2]) }), { config: { DOUBT_PRIORITY_COUNT: 2 } }).changed, true);
  const nodes = withStatus(base(), { "dsa-arrays": "done" });
  const r = refine(nodes, state({ topicMastery: [m("dsa-arrays", 0.2)] }), { config: { REVISIT_HOURS_FRACTION: 0.5 } });
  assert.equal(r.nodes.at(-1).estHours, 3);
});

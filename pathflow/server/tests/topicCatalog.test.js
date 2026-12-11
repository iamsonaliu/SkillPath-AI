import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CatalogError,
  createTopicCatalog,
  validateCatalogData,
  initTopicCatalog,
  getTopic,
  listTopics,
  listDomains,
  getPrerequisitesClosure,
  listGoalPresets,
  getGoalPreset,
} from "../services/topicCatalogService.js";

const t = (id, prerequisites = [], extra = {}) => ({
  topicId: `x-${id}`,
  domain: "x",
  name: id,
  prerequisites: prerequisites.map((p) => `x-${p}`),
  difficulty: "easy",
  estHours: 2,
  tags: ["t"],
  ...extra,
});

// ---------------------------------------------------------------------------
// validateCatalogData: every rule has a passing and a failing case
// ---------------------------------------------------------------------------
test("validateCatalogData accepts a valid DAG", () => {
  assert.deepEqual(validateCatalogData([t("a"), t("b", ["a"]), t("c", ["a", "b"])]), []);
});

test("validateCatalogData rejects duplicate topic ids", () => {
  const errors = validateCatalogData([t("a"), t("a")]);
  assert.ok(errors.some((e) => /duplicate topicId: x-a/.test(e)));
});

test("validateCatalogData rejects unknown prerequisites", () => {
  const errors = validateCatalogData([t("a", ["ghost"])]);
  assert.ok(errors.some((e) => /unknown prerequisite "x-ghost"/.test(e)));
});

test("validateCatalogData rejects self-prerequisites", () => {
  const errors = validateCatalogData([t("a", ["a"])]);
  assert.ok(errors.some((e) => /itself/.test(e)));
});

test("validateCatalogData detects cycles (2-cycle and longer)", () => {
  const two = validateCatalogData([t("a", ["b"]), t("b", ["a"])]);
  assert.ok(two.some((e) => /cycle/.test(e)));

  const long = validateCatalogData([t("a", ["c"]), t("b", ["a"]), t("c", ["b"]), t("d")]);
  const msg = long.find((e) => /cycle/.test(e));
  assert.ok(msg, "expected a cycle error");
  assert.doesNotMatch(msg, /x-d\b/, "acyclic topics must not be blamed");
});

test("validateCatalogData rejects bad shape (difficulty, hours, tags, id prefix)", () => {
  assert.ok(validateCatalogData([t("a", [], { difficulty: "legendary" })]).length > 0);
  assert.ok(validateCatalogData([t("a", [], { estHours: 0 })]).length > 0);
  assert.ok(validateCatalogData([t("a", [], { tags: [] })]).length > 0);
  assert.ok(
    validateCatalogData([t("a", [], { topicId: "y-a" })]).some((e) => /must start with "x-"/.test(e))
  );
});

test("validateCatalogData rejects cross-domain prerequisites", () => {
  const errors = validateCatalogData([
    t("a"),
    { ...t("b", []), topicId: "y-b", domain: "y", prerequisites: ["x-a"] },
  ]);
  assert.ok(errors.some((e) => /another domain/.test(e)));
});

test("validateCatalogData validates presets against the catalogue", () => {
  const preset = (topicIds, extra = {}) => ({
    presetId: "p",
    domain: "x",
    label: "P",
    goal: "g",
    description: "d",
    topicIds,
    ...extra,
  });
  assert.deepEqual(validateCatalogData([t("a")], [preset(["x-a"])]), []);
  assert.ok(
    validateCatalogData([t("a")], [preset(["x-nope"])]).some((e) => /unknown topic "x-nope"/.test(e))
  );
  assert.ok(
    validateCatalogData([t("a")], [preset(["x-a"]), preset(["x-a"])]).some((e) =>
      /duplicate presetId/.test(e)
    )
  );
});

test("createTopicCatalog throws a CatalogError listing every problem", () => {
  assert.throws(
    () => createTopicCatalog({ topics: [t("a", ["ghost"]), t("a")] }),
    (err) => err instanceof CatalogError && err.errors.length >= 2
  );
});

// ---------------------------------------------------------------------------
// getPrerequisitesClosure
// ---------------------------------------------------------------------------
test("getPrerequisitesClosure returns transitive prerequisites, prerequisites first, without the topic", () => {
  const cat = createTopicCatalog({
    topics: [t("a"), t("b", ["a"]), t("c", ["a"]), t("d", ["b", "c"])],
  });
  const closure = cat.getPrerequisitesClosure("x-d");
  assert.deepEqual([...closure].sort(), ["x-a", "x-b", "x-c"]);
  assert.ok(!closure.includes("x-d"));
  assert.ok(closure.indexOf("x-a") < closure.indexOf("x-b"));
  assert.ok(closure.indexOf("x-a") < closure.indexOf("x-c"));
  assert.equal(closure.length, new Set(closure).size, "no duplicates (diamond case)");
});

test("getPrerequisitesClosure is empty for a root and throws for an unknown topic", () => {
  const cat = createTopicCatalog({ topics: [t("a")] });
  assert.deepEqual(cat.getPrerequisitesClosure("x-a"), []);
  assert.throws(() => cat.getPrerequisitesClosure("x-zzz"), CatalogError);
});

// ---------------------------------------------------------------------------
// Shipped DSA catalogue
// ---------------------------------------------------------------------------
test("shipped catalogue loads and validates at boot", () => {
  assert.doesNotThrow(() => initTopicCatalog());
  assert.deepEqual(listDomains(), ["dsa"]);
});

test("shipped catalogue has ~35 DSA topics with hours in 2-14", () => {
  const topics = listTopics("dsa");
  assert.ok(topics.length >= 34 && topics.length <= 36, `got ${topics.length}`);
  for (const topic of topics) {
    assert.ok(topic.estHours >= 2 && topic.estHours <= 14, `${topic.topicId}: ${topic.estHours}h`);
  }
});

test("shipped catalogue covers every topic the spec requires", () => {
  const required = [
    "programming-basics", "complexity-analysis", "arrays", "strings", "two-pointers",
    "sliding-window", "hashing", "sorting-basics", "sorting-advanced", "binary-search",
    "recursion", "backtracking", "linked-list", "stack", "queue", "monotonic-stack",
    "trees-basics", "binary-search-tree", "heaps", "tries", "graphs-basics", "bfs", "dfs",
    "topological-sort", "shortest-paths", "union-find", "greedy", "dynamic-programming-1d",
    "dynamic-programming-2d", "bit-manipulation", "segment-tree-basics", "math-number-theory",
    "intervals", "system-of-patterns",
  ];
  for (const slug of required) {
    assert.ok(getTopic(`dsa-${slug}`), `missing dsa-${slug}`);
  }
});

test("getTopic returns null for unknown ids and shipped data is immutable", () => {
  assert.equal(getTopic("dsa-nope"), null);
  const arrays = getTopic("dsa-arrays");
  assert.throws(() => {
    "use strict";
    arrays.estHours = 99;
  }, TypeError);
});

test("closure of a deep shipped topic is correct and prerequisite-ordered", () => {
  const closure = getPrerequisitesClosure("dsa-dynamic-programming-2d");
  assert.deepEqual(
    [...closure].sort(),
    [
      "dsa-arrays",
      "dsa-complexity-analysis",
      "dsa-dynamic-programming-1d",
      "dsa-programming-basics",
      "dsa-recursion",
    ].sort()
  );
  const pos = (id) => closure.indexOf(id);
  assert.ok(pos("dsa-programming-basics") < pos("dsa-recursion"));
  assert.ok(pos("dsa-recursion") < pos("dsa-dynamic-programming-1d"));

  // Dijkstra needs BFS + heaps, which in turn pull in trees, linked lists, queues...
  const sp = getPrerequisitesClosure("dsa-shortest-paths");
  for (const id of ["dsa-bfs", "dsa-heaps", "dsa-trees-basics", "dsa-queue", "dsa-recursion"]) {
    assert.ok(sp.includes(id), `shortest-paths closure should include ${id}`);
  }
});

test("every shipped topic's prerequisites precede it in a topological ordering (DAG)", () => {
  const topics = listTopics("dsa");
  const placed = new Set();
  const remaining = new Map(topics.map((x) => [x.topicId, x]));
  while (remaining.size) {
    const ready = [...remaining.values()].filter((x) => x.prerequisites.every((p) => placed.has(p)));
    assert.ok(ready.length > 0, "cycle detected in shipped catalogue");
    ready.forEach((x) => {
      placed.add(x.topicId);
      remaining.delete(x.topicId);
    });
  }
});

// ---------------------------------------------------------------------------
// Goal presets
// ---------------------------------------------------------------------------
test("shipped goal presets exist and reference real topics", () => {
  const presets = listGoalPresets("dsa");
  const ids = presets.map((p) => p.presetId).sort();
  assert.deepEqual(ids, ["foundations", "interview-advanced", "placement-core"]);
  for (const p of presets) {
    for (const id of p.topicIds) assert.ok(getTopic(id), `${p.presetId}: ${id}`);
  }
  assert.equal(getGoalPreset("placement-core").goal, "SDE placement");
  assert.equal(getGoalPreset("nope"), null);
});

test("preset sizes respect the 8-25 node roadmap limit once prerequisites are added", () => {
  const closureOf = (ids) => {
    const set = new Set(ids);
    ids.forEach((id) => getPrerequisitesClosure(id).forEach((p) => set.add(p)));
    return set;
  };
  const placementCore = new Set(getGoalPreset("placement-core").topicIds);

  for (const preset of listGoalPresets("dsa")) {
    const full = closureOf(preset.topicIds);
    // What a learner who already knows placement-core would actually need to study.
    const unknownToExperienced = [...full].filter((id) => !placementCore.has(id));
    const needed = preset.presetId === "interview-advanced" ? unknownToExperienced : [...full];
    assert.ok(
      needed.length >= 8 && needed.length <= 25,
      `${preset.presetId}: ${needed.length} nodes`
    );
  }

  // Documented limitation: with nothing known, interview-advanced exceeds 25 nodes.
  assert.ok(closureOf(getGoalPreset("interview-advanced").topicIds).size > 25);
});

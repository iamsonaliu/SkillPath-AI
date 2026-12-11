import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeLearnerState, createLearnerStateService } from "../services/learnerStateService.js";
import { PROFILES, buildSeedState, parseArgs, hashString, mulberry32 } from "../scripts/seedLearnerState.js";
import { initTopicCatalog, listTopics } from "../services/topicCatalogService.js";
import { newId } from "./helpers/fakeRoadmapRepository.js";

const USER = newId();

// --- normalizeLearnerState --------------------------------------------------------------
test("no stored state -> an empty (never null) state", () => {
  for (const doc of [null, undefined, {}]) {
    assert.deepEqual(normalizeLearnerState(USER, doc), {
      userId: USER, topicMastery: [], weakTopicIds: [], doubtCountByTopic: [], lastInterviewAt: null,
    });
  }
});

test("mastery values are clamped to 0..1 and bad entries are dropped", () => {
  const s = normalizeLearnerState(USER, {
    topicMastery: [
      { topicId: "a", mean: 1.7, uncertainty: -2 },
      { topicId: "  b ", mean: 0.5, uncertainty: 0.5 },
      { topicId: "", mean: 0.5, uncertainty: 0.5 },
      { topicId: "c", mean: NaN, uncertainty: 0.5 },
      { topicId: "d", mean: 0.5 },
      null,
    ],
  });
  assert.deepEqual(s.topicMastery.map((m) => [m.topicId, m.mean, m.uncertainty]), [["a", 1, 0], ["b", 0.5, 0.5]]);
});

test("duplicate mastery rows: the most recently updated wins", () => {
  const s = normalizeLearnerState(USER, {
    topicMastery: [
      { topicId: "a", mean: 0.2, uncertainty: 0.1, updatedAt: "2026-01-02" },
      { topicId: "a", mean: 0.9, uncertainty: 0.1, updatedAt: "2026-01-01" },
    ],
  });
  assert.equal(s.topicMastery.length, 1);
  assert.equal(s.topicMastery[0].mean, 0.2);
});

test("weak ids are trimmed and de-duplicated; doubts keep the max, floored, never negative", () => {
  const s = normalizeLearnerState(USER, {
    weakTopicIds: ["a", " a ", "", "b", 7],
    doubtCountByTopic: [{ topicId: "a", count: 2.9 }, { topicId: "a", count: 1 }, { topicId: "b", count: -3 }, { topicId: "c", count: "x" }],
  });
  assert.deepEqual(s.weakTopicIds, ["a", "b"]);
  assert.deepEqual(s.doubtCountByTopic, [{ topicId: "a", count: 2 }, { topicId: "b", count: 0 }]);
});

test("dates: invalid values become null", () => {
  assert.equal(normalizeLearnerState(USER, { lastInterviewAt: "nonsense" }).lastInterviewAt, null);
  assert.ok(normalizeLearnerState(USER, { lastInterviewAt: "2026-03-01" }).lastInterviewAt instanceof Date);
});

test("the service queries by userId, reads lean, and normalises", async () => {
  let seen;
  const model = { findOne: (q) => { seen = q; return { lean: async () => ({ weakTopicIds: ["x"] }) }; } };
  const s = await createLearnerStateService({ model }).getLearnerState(USER);
  assert.deepEqual(seen, { userId: USER });
  assert.deepEqual(s.weakTopicIds, ["x"]);
});

// --- seed script ------------------------------------------------------------------------
initTopicCatalog();
const topics = listTopics("dsa");
const NOW = new Date("2026-06-01T00:00:00Z");
const seeded = (over = {}) => buildSeedState({ userId: USER, topics, now: NOW, ...over });

test("seed: deterministic for the same seed and profile, different for another seed", () => {
  assert.deepEqual(seeded(), seeded());
  assert.notDeepEqual(seeded({ seed: "other" }).topicMastery, seeded().topicMastery);
  assert.equal(hashString("a"), hashString("a"));
  const r = mulberry32(1);
  const v = Array.from({ length: 50 }, r);
  assert.ok(v.every((x) => x >= 0 && x < 1));
});

test("seed: values are in range and only reference real catalogue topics", () => {
  const ids = new Set(topics.map((t) => t.topicId));
  for (const profile of Object.keys(PROFILES)) {
    const s = seeded({ profile });
    for (const m of s.topicMastery) {
      assert.ok(ids.has(m.topicId));
      assert.ok(m.mean >= 0 && m.mean <= 1 && m.uncertainty >= 0 && m.uncertainty <= 1);
    }
    assert.ok(s.weakTopicIds.every((id) => ids.has(id)));
    // the output survives normalisation unchanged in shape
    assert.equal(normalizeLearnerState(USER, s).topicMastery.length, s.topicMastery.length);
  }
});

test("seed: forced weak/strong/doubts are applied exactly", () => {
  const s = seeded({ weak: ["dsa-dfs"], strong: ["dsa-arrays"], doubts: { "dsa-greedy": 4 } });
  const get = (id) => s.topicMastery.find((m) => m.topicId === id);
  assert.deepEqual([get("dsa-dfs").mean, get("dsa-dfs").uncertainty], [0.25, 0.2]);
  assert.ok(s.weakTopicIds.includes("dsa-dfs"));
  assert.deepEqual([get("dsa-arrays").mean, get("dsa-arrays").uncertainty], [0.9, 0.15]);
  assert.equal(s.doubtCountByTopic.find((d) => d.topicId === "dsa-greedy").count, 4);
});

test("seed: the struggling profile has more weak topics than the strong profile", () => {
  const weakCount = (profile) => seeded({ profile }).topicMastery.filter((m) => m.mean < 0.4).length;
  assert.ok(weakCount("struggling") > weakCount("strong"));
});

test("seed: unknown profile is an error", () => {
  assert.throws(() => seeded({ profile: "nope" }), /Unknown profile/);
});

test("parseArgs: defaults, values, inline =, flags", () => {
  assert.deepEqual(parseArgs(["u1"]), {
    user: "u1", profile: "mixed", seed: "skillpath", domain: "dsa", weak: [], strong: [], doubts: {}, dryRun: false, help: false,
  });
  const a = parseArgs(["u1", "--profile=strong", "--weak", "a, b", "--strong", "c", "--doubts", "x=4,y=3", "--dry-run", "--seed", "s"]);
  assert.equal(a.profile, "strong");
  assert.deepEqual(a.weak, ["a", "b"]);
  assert.deepEqual(a.strong, ["c"]);
  assert.deepEqual(a.doubts, { x: 4, y: 3 });
  assert.equal(a.dryRun, true);
  assert.equal(a.seed, "s");
  assert.equal(parseArgs(["--help"]).help, true);
});

test("parseArgs: bad input is rejected with a clear message", () => {
  assert.throws(() => parseArgs(["u", "--bogus", "1"]), /Unknown option --bogus/);
  assert.throws(() => parseArgs(["u", "--weak"]), /needs a value/);
  assert.throws(() => parseArgs(["u", "--doubts", "x"]), /topic=count/);
  assert.throws(() => parseArgs(["u", "--doubts", "x=-1"]), /topic=count/);
  assert.throws(() => parseArgs(["u", "v"]), /Unexpected argument/);
});

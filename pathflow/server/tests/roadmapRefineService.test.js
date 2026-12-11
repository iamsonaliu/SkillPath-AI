import { test } from "node:test";
import assert from "node:assert/strict";
import { createRoadmapService } from "../services/roadmapService.js";
import { createFakeRoadmapRepository, newId } from "./helpers/fakeRoadmapRepository.js";
import { createMockLlm } from "./helpers/mockLlm.js";
import { LlmUnavailableError } from "../services/llmClient.js";

console.warn = () => {};

const USER = newId();
const OTHER = newId();
const m = (topicId, mean, uncertainty = 0.2) => ({ topicId, mean, uncertainty, updatedAt: null });
const emptyState = { topicMastery: [], weakTopicIds: [], doubtCountByTopic: [], lastInterviewAt: null };

function setup({ state = emptyState, llmQueue = [], refinerConfig } = {}) {
  const ref = { state };
  const llm = createMockLlm(llmQueue);
  const repo = createFakeRoadmapRepository();
  const learnerState = { getLearnerState: async () => ref.state };
  const service = createRoadmapService({ llm, repo, learnerState, refinerConfig });
  return { ref, llm, repo, service };
}
const create = (service, over = {}) =>
  service.generateRoadmap(USER, { goal: "SDE placement", level: "intermediate", hoursPerWeek: 10, mode: "static", ...over });

// ---------------------------------------------------------------------------
test("no evidence -> { changed: false }, no new version", async () => {
  const { service, repo } = setup();
  const v1 = await create(service);
  const r = await service.refineRoadmap(USER, v1.id);
  assert.equal(r.changed, false);
  assert.equal(r.roadmap.id, v1.id);
  assert.deepEqual(r.diff, { inserted: [], skipped: [], reordered: [], revisits: [] });
  assert.equal(repo.docs.length, 1);
});

test("weak topic -> version 2 (mode refined) is created, v1 is deactivated and untouched", async () => {
  const { service, repo, ref } = setup();
  const v1 = await create(service);
  ref.state = { ...emptyState, topicMastery: [m("dsa-arrays", 0.3), m("dsa-strings", 0.9)] };

  const r = await service.refineRoadmap(USER, v1.id);
  assert.equal(r.changed, true);
  assert.equal(r.roadmap.version, 2);
  assert.equal(r.roadmap.mode, "refined");
  assert.equal(r.roadmap.isActive, true);
  assert.equal(r.roadmap.roadmapKey, v1.roadmapKey);
  assert.equal(r.roadmap.refinedFromVersion, 1);
  assert.equal(r.roadmap.refinementReason, "Inserted 1 prerequisite topic, skipped 1 strong topic");
  assert.deepEqual(r.diff.inserted, ["n-dsa-programming-basics"]);
  assert.deepEqual(r.diff.skipped, ["n-dsa-strings"]);
  assert.equal(r.roadmap.generation.provider, "none");
  assert.equal(r.roadmap.generation.usedFallback, false);

  assert.equal(repo.docs.length, 2);
  const old = repo.docs.find((d) => d.version === 1);
  assert.equal(old.isActive, false);
  assert.equal(old.nodes.length, v1.nodes.length, "the old version is not modified");
  assert.equal(old.nodes.find((n) => n.topicId === "dsa-strings").status, "pending");
  assert.equal(repo.docs.filter((d) => d.isActive).length, 1);
});

test("refining twice with the same evidence creates no extra version", async () => {
  const { service, repo, ref } = setup();
  const v1 = await create(service);
  ref.state = { ...emptyState, topicMastery: [m("dsa-arrays", 0.3)] };
  const first = await service.refineRoadmap(USER, v1.id);
  const second = await service.refineRoadmap(USER, first.roadmap.id);
  assert.equal(second.changed, false);
  assert.equal(repo.docs.length, 2);
});

test("a progressed roadmap keeps its done nodes intact through refinement", async () => {
  const { service, ref } = setup();
  const v1 = await create(service);
  await service.updateNodeStatus(USER, v1.id, "n-dsa-binary-search", "done");
  ref.state = { ...emptyState, topicMastery: [m("dsa-arrays", 0.3), m("dsa-binary-search", 0.2)] };
  const r = await service.refineRoadmap(USER, v1.id);
  const done = r.roadmap.nodes.find((n) => n.nodeId === "n-dsa-binary-search");
  assert.equal(done.status, "done");
  assert.deepEqual(r.diff.revisits, ["n-revisit-dsa-binary-search"]);
});

test("a stale (inactive) version cannot be refined or edited: 409", async () => {
  const { service, ref } = setup();
  const v1 = await create(service);
  ref.state = { ...emptyState, topicMastery: [m("dsa-arrays", 0.3)] };
  await service.refineRoadmap(USER, v1.id);
  await assert.rejects(() => service.refineRoadmap(USER, v1.id), (e) => e.status === 409 && /latest version/.test(e.message));
});

test("another user's roadmap is a 404", async () => {
  const { service } = setup();
  const v1 = await create(service);
  await assert.rejects(() => service.refineRoadmap(OTHER, v1.id), (e) => e.status === 404);
  await assert.rejects(() => service.listVersions(OTHER, v1.id), (e) => e.status === 404);
  await assert.rejects(() => service.getVersion(OTHER, v1.id, 1), (e) => e.status === 404);
  await assert.rejects(() => service.exportRoadmap(OTHER, v1.id), (e) => e.status === 404);
});

test("a refinement that fails validation is discarded: 422 and the active version is unchanged", async () => {
  // maxNodes below the current size makes the refined roadmap invalid
  const { service, repo, ref } = setup({ refinerConfig: { MAX_NODES: 5 } });
  const v1 = await create(service);
  ref.state = { ...emptyState, topicMastery: [m("dsa-arrays", 0.3)] };
  await assert.rejects(() => service.refineRoadmap(USER, v1.id), (e) => e.status === 422 && /not changed/.test(e.message));
  assert.equal(repo.docs.length, 1);
  assert.equal(repo.docs[0].isActive, true);
});

test("losing a race to another refinement is a 409 and leaves one active version", async () => {
  const { service, repo, ref } = setup();
  const v1 = await create(service);
  ref.state = { ...emptyState, topicMastery: [m("dsa-arrays", 0.3)] };
  const realActivate = repo.activateNewVersion;
  repo.activateNewVersion = async (...args) => {
    await realActivate(...args); // the "other" request wins first
    return realActivate(...args); // ours finds the previous version no longer active
  };
  await assert.rejects(() => service.refineRoadmap(USER, v1.id), (e) => e.status === 409);
  assert.equal(repo.docs.filter((d) => d.isActive).length, 1);
});

// --- optional LLM wording ---------------------------------------------------------------
test("wording is off by default: no LLM call", async () => {
  const { service, llm, ref } = setup();
  const v1 = await create(service);
  ref.state = { ...emptyState, topicMastery: [m("dsa-arrays", 0.3)] };
  await service.refineRoadmap(USER, v1.id);
  assert.equal(llm.calls.length, 0);
});

test("wording on: only inserted/revisit descriptions change, unsolicited topics are ignored", async () => {
  const answer = {
    descriptions: [
      { topicId: "dsa-programming-basics", description: "  Warm up with Programming Basics.  " },
      { topicId: "dsa-arrays", description: "SHOULD NOT APPLY" },
    ],
  };
  const { service, llm, ref } = setup({ llmQueue: [answer] });
  const v1 = await create(service);
  ref.state = { ...emptyState, topicMastery: [m("dsa-arrays", 0.3)] };
  const r = await service.refineRoadmap(USER, v1.id, { useLlmForWording: true });

  assert.equal(llm.calls.length, 1);
  const node = (id) => r.roadmap.nodes.find((n) => n.nodeId === id);
  assert.equal(node("n-dsa-programming-basics").description, "Warm up with Programming Basics.");
  assert.equal(node("n-dsa-arrays").description, v1.nodes.find((n) => n.nodeId === "n-dsa-arrays").description);
  assert.equal(r.roadmap.generation.provider, "mock");
  assert.equal(r.roadmap.generation.promptVersion, "roadmap-wording-v1");
  assert.equal(r.roadmap.generation.usedFallback, false);
});

test("wording failure keeps the template text, still refines, and is recorded honestly", async () => {
  const { service, ref } = setup({ llmQueue: [new LlmUnavailableError("no providers", ["gemini: no key"])] });
  const v1 = await create(service);
  ref.state = { ...emptyState, topicMastery: [m("dsa-arrays", 0.3)] };
  const r = await service.refineRoadmap(USER, v1.id, { useLlmForWording: true });
  assert.equal(r.changed, true);
  assert.match(r.roadmap.nodes.find((n) => n.nodeId === "n-dsa-programming-basics").description, /\S/);
  assert.equal(r.roadmap.generation.usedFallback, true);
  assert.equal(r.roadmap.generation.provider, "none");
  assert.match(r.roadmap.generation.validationErrors.join(" "), /wording LLM failed/);
});

test("wording is skipped when there is nothing to reword (only a skip)", async () => {
  const { service, llm, ref } = setup();
  const v1 = await create(service);
  ref.state = { ...emptyState, topicMastery: [m("dsa-strings", 0.95)] };
  const r = await service.refineRoadmap(USER, v1.id, { useLlmForWording: true });
  assert.equal(r.changed, true);
  assert.equal(llm.calls.length, 0);
});

// --- versions & export ------------------------------------------------------------------
async function twoVersions() {
  const ctx = setup();
  const v1 = await create(ctx.service);
  ctx.ref.state = { ...emptyState, topicMastery: [m("dsa-arrays", 0.3), m("dsa-strings", 0.9)] };
  const r = await ctx.service.refineRoadmap(USER, v1.id);
  return { ...ctx, v1, v2: r.roadmap };
}

test("listVersions: oldest first, from either version's id, with counts", async () => {
  const { service, v1, v2 } = await twoVersions();
  for (const id of [v1.id, v2.id]) {
    const list = await service.listVersions(USER, id);
    assert.deepEqual(list.map((v) => [v.version, v.mode, v.isActive]), [[1, "static", false], [2, "refined", true]]);
    assert.equal(list[1].refinedFromVersion, 1);
    assert.equal(list[1].counts.refinementNodes, 1);
    assert.equal(list[1].counts.skippedNodes, 1);
    assert.equal(list[1].counts.totalNodes, list[0].counts.totalNodes + 1);
    assert.equal(list[1].refinementReason, "Inserted 1 prerequisite topic, skipped 1 strong topic");
  }
});

test("getVersion returns a specific version in full; unknown version is 404", async () => {
  const { service, v1, v2 } = await twoVersions();
  assert.equal((await service.getVersion(USER, v2.id, 1)).id, v1.id);
  assert.equal((await service.getVersion(USER, v1.id, 2)).id, v2.id);
  await assert.rejects(() => service.getVersion(USER, v1.id, 9), (e) => e.status === 404);
});

test("exportRoadmap wraps the roadmap in a versioned envelope; version selects which one", async () => {
  const { service, v1, v2 } = await twoVersions();
  const cur = await service.exportRoadmap(USER, v2.id);
  assert.equal(cur.format, "skillpath-roadmap-export");
  assert.equal(cur.formatVersion, 1);
  assert.ok(!Number.isNaN(Date.parse(cur.exportedAt)));
  assert.equal(cur.roadmap.version, 2);
  assert.equal((await service.exportRoadmap(USER, v2.id, 1)).roadmap.id, v1.id);
});

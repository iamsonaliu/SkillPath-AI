import { test } from "node:test";
import assert from "node:assert/strict";
import { validateCatalogData, initTopicCatalog, getGoalPreset } from "../services/topicCatalogService.js";

const topic = (id, domain = "x") => ({
  topicId: `${domain}-${id}`, domain, name: id, prerequisites: [], difficulty: "easy", estHours: 2, tags: ["t"],
});
const preset = (presetId, over = {}) => ({
  presetId, domain: "x", label: presetId, goal: "g", description: "d", topicIds: ["x-a"], ...over,
});

test("assumesPresetId: a valid reference passes", () => {
  assert.deepEqual(
    validateCatalogData([topic("a")], [preset("base"), preset("adv", { assumesPresetId: "base" })]),
    []
  );
});

test("assumesPresetId: unknown, self and cross-domain references fail", () => {
  const unknown = validateCatalogData([topic("a")], [preset("adv", { assumesPresetId: "ghost" })]);
  assert.ok(unknown.some((e) => /does not exist/.test(e)));

  const self = validateCatalogData([topic("a")], [preset("adv", { assumesPresetId: "adv" })]);
  assert.ok(self.some((e) => /cannot assume itself/.test(e)));

  const cross = validateCatalogData(
    [topic("a"), topic("b", "y")],
    [preset("base", { domain: "y", topicIds: ["y-b"] }), preset("adv", { assumesPresetId: "base" })]
  );
  assert.ok(cross.some((e) => /another domain/.test(e)));
});

test("shipped interview-advanced assumes placement-core", () => {
  initTopicCatalog();
  assert.equal(getGoalPreset("interview-advanced").assumesPresetId, "placement-core");
  assert.equal(getGoalPreset("placement-core").assumesPresetId, undefined);
});

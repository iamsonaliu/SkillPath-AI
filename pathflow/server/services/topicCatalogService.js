import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { topicSchema, goalPresetSchema } from "../models/topic.js";

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data");

export class CatalogError extends Error {
  constructor(message, errors = []) {
    super(message);
    this.name = "CatalogError";
    this.errors = errors;
  }
}

const deepFreeze = (value) => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
};

const joiMessages = (error) => error.details.map((d) => d.message);

/**
 * Pure validation. Returns a list of human-readable problems (empty = valid).
 * Checks: shape, unique ids, id/domain consistency, prerequisites exist and are
 * in the same domain, no self-references, no cycles; presets reference real topics.
 */
export function validateCatalogData(topics, presets = []) {
  const errors = [];

  if (!Array.isArray(topics) || topics.length === 0) {
    return ["catalogue must contain at least one topic"];
  }

  const byId = new Map();
  topics.forEach((topic, i) => {
    const label = topic?.topicId ?? `#${i}`;
    const { error } = topicSchema.validate(topic, { abortEarly: false });
    if (error) {
      joiMessages(error).forEach((m) => errors.push(`topic ${label}: ${m}`));
    }
    if (!topic || typeof topic.topicId !== "string") return;
    if (byId.has(topic.topicId)) {
      errors.push(`duplicate topicId: ${topic.topicId}`);
      return;
    }
    byId.set(topic.topicId, topic);
    if (topic.domain && !topic.topicId.startsWith(`${topic.domain}-`)) {
      errors.push(`topic ${topic.topicId}: id must start with "${topic.domain}-"`);
    }
  });

  // Prerequisite edges
  const edges = new Map(); // topicId -> valid prerequisite ids
  for (const topic of byId.values()) {
    const valid = [];
    for (const pre of Array.isArray(topic.prerequisites) ? topic.prerequisites : []) {
      if (pre === topic.topicId) {
        errors.push(`topic ${topic.topicId}: lists itself as a prerequisite`);
      } else if (!byId.has(pre)) {
        errors.push(`topic ${topic.topicId}: unknown prerequisite "${pre}"`);
      } else if (byId.get(pre).domain !== topic.domain) {
        errors.push(`topic ${topic.topicId}: prerequisite "${pre}" is in another domain`);
      } else {
        valid.push(pre);
      }
    }
    edges.set(topic.topicId, valid);
  }

  // Cycle detection (Kahn): whatever cannot be peeled off sits on or behind a cycle.
  const indegree = new Map([...edges.keys()].map((id) => [id, edges.get(id).length]));
  const dependents = new Map([...edges.keys()].map((id) => [id, []]));
  for (const [id, pres] of edges) pres.forEach((p) => dependents.get(p).push(id));
  const queue = [...indegree].filter(([, d]) => d === 0).map(([id]) => id);
  let peeled = 0;
  while (queue.length) {
    const id = queue.shift();
    peeled += 1;
    for (const dep of dependents.get(id)) {
      indegree.set(dep, indegree.get(dep) - 1);
      if (indegree.get(dep) === 0) queue.push(dep);
    }
  }
  if (peeled < edges.size) {
    const stuck = [...indegree].filter(([, d]) => d > 0).map(([id]) => id);
    errors.push(`prerequisite graph has a cycle involving: ${stuck.join(", ")}`);
  }

  // Goal presets
  const presetIds = new Set();
  presets.forEach((preset, i) => {
    const label = preset?.presetId ?? `#${i}`;
    const { error } = goalPresetSchema.validate(preset, { abortEarly: false });
    if (error) joiMessages(error).forEach((m) => errors.push(`preset ${label}: ${m}`));
    if (!preset || typeof preset.presetId !== "string") return;
    if (presetIds.has(preset.presetId)) errors.push(`duplicate presetId: ${preset.presetId}`);
    presetIds.add(preset.presetId);
    for (const id of Array.isArray(preset.topicIds) ? preset.topicIds : []) {
      const topic = byId.get(id);
      if (!topic) errors.push(`preset ${label}: unknown topic "${id}"`);
      else if (topic.domain !== preset.domain) {
        errors.push(`preset ${label}: topic "${id}" is not in domain "${preset.domain}"`);
      }
    }
  });

  // assumesPresetId must point at a different preset in the same domain
  presets.forEach((preset) => {
    if (!preset?.assumesPresetId) return;
    const target = presets.find((p) => p?.presetId === preset.assumesPresetId);
    if (preset.assumesPresetId === preset.presetId) {
      errors.push(`preset ${preset.presetId}: cannot assume itself`);
    } else if (!target) {
      errors.push(`preset ${preset.presetId}: assumesPresetId "${preset.assumesPresetId}" does not exist`);
    } else if (target.domain !== preset.domain) {
      errors.push(`preset ${preset.presetId}: assumesPresetId "${preset.assumesPresetId}" is in another domain`);
    }
  });

  return errors;
}

/**
 * Build an immutable, validated catalogue. Throws CatalogError listing every problem.
 */
export function createTopicCatalog({ topics, presets = [] }) {
  const errors = validateCatalogData(topics, presets);
  if (errors.length) {
    throw new CatalogError(`Invalid topic catalogue:\n - ${errors.join("\n - ")}`, errors);
  }

  const frozenTopics = deepFreeze(topics.map((t) => ({ ...t })));
  const frozenPresets = deepFreeze(presets.map((p) => ({ ...p })));
  const byId = new Map(frozenTopics.map((t) => [t.topicId, t]));
  const presetsById = new Map(frozenPresets.map((p) => [p.presetId, p]));

  const getTopic = (topicId) => byId.get(topicId) ?? null;

  const listDomains = () => [...new Set(frozenTopics.map((t) => t.domain))].sort();

  const listTopics = (domain) =>
    domain ? frozenTopics.filter((t) => t.domain === domain) : [...frozenTopics];

  /**
   * All transitive prerequisites of a topic (excluding the topic itself),
   * ordered so every topic appears after its own prerequisites.
   */
  const getPrerequisitesClosure = (topicId) => {
    if (!byId.has(topicId)) {
      throw new CatalogError(`Unknown topicId: ${topicId}`, [topicId]);
    }
    const ordered = [];
    const seen = new Set();
    const visit = (id) => {
      if (seen.has(id)) return;
      seen.add(id);
      for (const pre of byId.get(id).prerequisites) visit(pre);
      ordered.push(id);
    };
    visit(topicId);
    return ordered.slice(0, -1); // the topic itself is always visited last
  };

  const listGoalPresets = (domain) =>
    domain ? frozenPresets.filter((p) => p.domain === domain) : [...frozenPresets];

  const getGoalPreset = (presetId) => presetsById.get(presetId) ?? null;

  return Object.freeze({
    getTopic,
    listTopics,
    listDomains,
    getPrerequisitesClosure,
    listGoalPresets,
    getGoalPreset,
  });
}

// ---------------------------------------------------------------------------
// Default catalogue: every data/topicCatalog.<domain>.json (+ goalPresets.<domain>.json)
// ---------------------------------------------------------------------------
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), "utf8"));
  } catch (err) {
    throw new CatalogError(`Cannot read ${file}: ${err.message}`, [err.message]);
  }
};

let catalog = null;

/** Loads and validates the catalogue once. Call at boot to fail fast. */
export function initTopicCatalog() {
  if (catalog) return catalog;

  const topicFiles = fs
    .readdirSync(DATA_DIR)
    .filter((f) => /^topicCatalog\.[a-z0-9]+\.json$/.test(f))
    .sort();
  if (topicFiles.length === 0) {
    throw new CatalogError(`No topicCatalog.<domain>.json files found in ${DATA_DIR}`);
  }

  const topics = [];
  const presets = [];
  for (const file of topicFiles) {
    topics.push(...(readJson(file).topics ?? []));
    const domain = file.split(".")[1];
    const presetFile = `goalPresets.${domain}.json`;
    if (fs.existsSync(path.join(DATA_DIR, presetFile))) {
      presets.push(...(readJson(presetFile).presets ?? []));
    }
  }

  catalog = createTopicCatalog({ topics, presets });
  return catalog;
}

const current = () => catalog ?? initTopicCatalog();

export const getTopic = (topicId) => current().getTopic(topicId);
export const listTopics = (domain) => current().listTopics(domain);
export const listDomains = () => current().listDomains();
export const getPrerequisitesClosure = (topicId) => current().getPrerequisitesClosure(topicId);
export const listGoalPresets = (domain) => current().listGoalPresets(domain);
export const getGoalPreset = (presetId) => current().getGoalPreset(presetId);

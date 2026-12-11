import * as defaultCatalog from "./topicCatalogService.js";
import { ROADMAP_LIMITS as L, LEVELS } from "../config/roadmapConfig.js";

/**
 * Deterministic roadmap helpers. No LLM, no I/O: everything here is a pure function of
 * its inputs, which is what makes the `static` mode a fair baseline for evaluation (config A).
 */

export class PlannerError extends Error {
  constructor(message, code = "PLANNER_ERROR") {
    super(message);
    this.name = "PlannerError";
    this.code = code; // INVALID_INPUT | CYCLE | DUPLICATE_NODE
  }
}

const EPS = 1e-9;
const DIFFICULTY_RANK = Object.freeze({ easy: 0, medium: 1, hard: 2 });
export const DEFAULT_PRESET_ID = "placement-core";
export const FOUNDATION_TAG = "foundations";

export const nodeIdForTopic = (topicId) => `n-${topicId}`;

const round2 = (x) => Math.round(x * 100) / 100;

/** Total effort of a roadmap. Skipped nodes cost nothing. */
export const sumHours = (nodes) =>
  round2(nodes.reduce((s, n) => (n.status === "skipped" ? s : s + (Number(n.estHours) || 0)), 0));

// ---------------------------------------------------------------------------
// topologicalSort
// ---------------------------------------------------------------------------
/**
 * Stable, priority-aware topological sort over nodes that reference each other by
 * `nodeId` in `prerequisites`. Among nodes that are ready at the same time, the one
 * with the lowest `priorityOf(node)` goes first; ties keep the input order.
 * Prerequisites that name a node outside the list are ignored (the validator reports them).
 * Returns NEW nodes with `order` set to 1..n. Throws PlannerError('CYCLE') on a cycle.
 */
export function topologicalSort(nodes, { priorityOf = () => 0 } = {}) {
  const entries = new Map();
  nodes.forEach((node, index) => {
    if (entries.has(node.nodeId)) {
      throw new PlannerError(`Duplicate nodeId: ${node.nodeId}`, "DUPLICATE_NODE");
    }
    entries.set(node.nodeId, { node, index, priority: priorityOf(node), deps: 0 });
  });

  const dependents = new Map([...entries.keys()].map((id) => [id, []]));
  for (const entry of entries.values()) {
    const deps = new Set((entry.node.prerequisites ?? []).filter((id) => entries.has(id)));
    entry.deps = deps.size;
    deps.forEach((id) => dependents.get(id).push(entry.node.nodeId));
  }

  const ready = [...entries.values()].filter((e) => e.deps === 0);
  const sorted = [];
  while (ready.length) {
    let best = 0;
    for (let i = 1; i < ready.length; i += 1) {
      const a = ready[i];
      const b = ready[best];
      if (a.priority < b.priority || (a.priority === b.priority && a.index < b.index)) best = i;
    }
    const [next] = ready.splice(best, 1);
    sorted.push(next.node);
    for (const depId of dependents.get(next.node.nodeId)) {
      const dep = entries.get(depId);
      dep.deps -= 1;
      if (dep.deps === 0) ready.push(dep);
    }
  }

  if (sorted.length < nodes.length) {
    const stuck = [...entries.values()].filter((e) => e.deps > 0).map((e) => e.node.nodeId);
    throw new PlannerError(`Prerequisite cycle involving: ${stuck.join(", ")}`, "CYCLE");
  }

  return sorted.map((node, i) => ({ ...node, order: i + 1 }));
}

// ---------------------------------------------------------------------------
// assignWeeks
// ---------------------------------------------------------------------------
/**
 * Fills weeks sequentially (in array order) by `estHours`. A node never splits across
 * weeks, unless it alone exceeds a week: then it starts a fresh week and the following
 * node starts after the weeks it occupies. `skipped` nodes cost no time.
 * Returns NEW nodes with `week` set (the week the node starts in).
 */
export function assignWeeks(nodes, hoursPerWeek) {
  const hpw = Number(hoursPerWeek);
  if (!Number.isFinite(hpw) || hpw <= 0) {
    throw new PlannerError("hoursPerWeek must be a positive number", "INVALID_INPUT");
  }

  let week = 1;
  let used = 0;
  return nodes.map((node) => {
    if (node.status === "skipped") return { ...node, week };

    const hours = Number(node.estHours) || 0;
    if (hours > hpw + EPS) {
      if (used > EPS) week += 1;
      const start = week;
      week += Math.ceil(hours / hpw - EPS);
      used = 0;
      return { ...node, week: start };
    }
    if (used + hours > hpw + EPS) {
      week += 1;
      used = 0;
    }
    used += hours;
    return { ...node, week };
  });
}

// ---------------------------------------------------------------------------
// buildStaticRoadmap
// ---------------------------------------------------------------------------
const norm = (s) => String(s ?? "").trim().toLowerCase();

function resolvePreset(catalog, domain, presetId, goal) {
  const presets = catalog.listGoalPresets(domain);
  if (presets.length === 0) {
    throw new PlannerError(`No goal presets for domain "${domain}"`, "INVALID_INPUT");
  }
  if (presetId) {
    const found = presets.find((p) => p.presetId === presetId);
    if (!found) throw new PlannerError(`Unknown goal preset "${presetId}"`, "INVALID_INPUT");
    return found;
  }
  const wanted = norm(goal);
  return (
    presets.find((p) => [p.goal, p.label, p.presetId].some((x) => norm(x) === wanted)) ??
    presets.find((p) => p.presetId === DEFAULT_PRESET_ID) ??
    presets[0]
  );
}

/**
 * The no-LLM baseline (evaluation config A).
 *
 * 1. Pick a preset (explicit `presetId`, else exact match on `goal`, else placement-core).
 * 2. Take its topics plus their prerequisites. Known topics are dropped AND block expansion:
 *    a learner who knows X is assumed to know X's prerequisites too.
 * 3. Level: beginner keeps everything; intermediate also drops "foundations" topics;
 *    advanced additionally drops easy topics unless a remaining topic needs them.
 *    For an advanced learner a preset's `assumesPresetId` topics count as known.
 * 4. Topological sort (easier topics first when several are ready), then assign weeks.
 *
 * Node count is NOT enforced here; roadmapValidator owns the 8-25 rule.
 * `impliedKnownTopicIds` lists topics dropped by level/preset rules (not user-declared);
 * pass them (with the declared ones) to the validator as `knownTopicIds`.
 */
export function buildStaticRoadmap(input = {}, { catalog = defaultCatalog } = {}) {
  const { domain = "dsa", goal = "", presetId, level, hoursPerWeek, knownTopicIds = [] } = input;

  if (!LEVELS.includes(level)) {
    throw new PlannerError(`Invalid level "${level}"`, "INVALID_INPUT");
  }
  const hpw = Number(hoursPerWeek);
  if (!Number.isFinite(hpw) || hpw < L.MIN_HOURS_PER_WEEK || hpw > L.MAX_HOURS_PER_WEEK) {
    throw new PlannerError(
      `hoursPerWeek must be between ${L.MIN_HOURS_PER_WEEK} and ${L.MAX_HOURS_PER_WEEK}`,
      "INVALID_INPUT"
    );
  }

  const preset = resolvePreset(catalog, domain, presetId, goal);
  const inDomain = (id) => catalog.getTopic(id)?.domain === domain;

  const declared = new Set((Array.isArray(knownTopicIds) ? knownTopicIds : []).filter(inDomain));
  const implied = new Set();

  if (level === "advanced" && preset.assumesPresetId) {
    const assumed = catalog.getGoalPreset(preset.assumesPresetId);
    for (const id of assumed?.topicIds ?? []) {
      implied.add(id);
      catalog.getPrerequisitesClosure(id).forEach((p) => implied.add(p));
    }
  }

  // Closure of the preset, not expanding through known topics.
  const included = new Set();
  const visit = (id) => {
    if (included.has(id) || declared.has(id) || implied.has(id)) return;
    included.add(id);
    catalog.getTopic(id).prerequisites.forEach(visit);
  };
  preset.topicIds.forEach(visit);

  // Level-based drops.
  const dropped = new Set();
  if (level !== "beginner") {
    for (const id of included) {
      if (catalog.getTopic(id).tags.includes(FOUNDATION_TAG)) dropped.add(id);
    }
  }
  if (level === "advanced") {
    const remaining = new Set([...included].filter((id) => !dropped.has(id)));
    const needed = new Set();
    const mark = (id) => {
      if (needed.has(id) || !remaining.has(id)) return;
      needed.add(id);
      catalog.getTopic(id).prerequisites.forEach(mark);
    };
    for (const id of remaining) {
      if (catalog.getTopic(id).difficulty !== "easy") mark(id);
    }
    for (const id of remaining) {
      if (!needed.has(id)) dropped.add(id);
    }
  }
  dropped.forEach((id) => {
    included.delete(id);
    implied.add(id);
  });

  // Build nodes in catalogue order so ties are deterministic.
  const topics = catalog.listTopics(domain).filter((t) => included.has(t.topicId));
  const titleOf = new Map(topics.map((t) => [t.topicId, t.name]));
  const nodes = topics.map((topic) => {
    const prereqs = topic.prerequisites.filter((p) => included.has(p));
    const builds = prereqs.length ? ` Builds on ${prereqs.map((p) => titleOf.get(p)).join(", ")}.` : "";
    return {
      nodeId: nodeIdForTopic(topic.topicId),
      topicId: topic.topicId,
      title: topic.name,
      description: `Learn ${topic.name} (${topic.difficulty}, about ${topic.estHours}h).${builds}`,
      prerequisites: prereqs.map(nodeIdForTopic),
      order: 0,
      week: 1,
      difficulty: topic.difficulty,
      estHours: topic.estHours,
      status: "pending",
      addedBy: "initial",
      reason: "",
    };
  });

  const sorted = topologicalSort(nodes, { priorityOf: (n) => DIFFICULTY_RANK[n.difficulty] ?? 1 });
  const withWeeks = assignWeeks(sorted, hpw);

  return {
    nodes: withWeeks,
    totalEstHours: sumHours(withWeeks),
    presetId: preset.presetId,
    impliedKnownTopicIds: [...implied].filter((id) => !declared.has(id)).sort(),
  };
}

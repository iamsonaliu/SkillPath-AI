import * as defaultCatalog from "./topicCatalogService.js";
import { topologicalSort, assignWeeks, nodeIdForTopic } from "./roadmapPlanner.js";

/**
 * Closed-loop refinement (rule-based; the LLM, if used at all, only rewrites wording).
 *
 * Pure function: (roadmap nodes, learner state) -> refined nodes + diff. No I/O, so the
 * service owns persistence and validation, and every rule is unit-testable.
 *
 * All thresholds live in REFINER_CONFIG so they can be tuned during evaluation; callers
 * can override individual values through `config`.
 */
export const REFINER_CONFIG = Object.freeze({
  WEAK_THRESHOLD: 0.4, // weak: mastery mean below this ...
  STRONG_THRESHOLD: 0.8, // strong: mastery mean above this ...
  MAX_UNCERTAINTY: 0.5, // ... and uncertainty below this (otherwise the evidence is too thin)
  DOUBT_PRIORITY_COUNT: 3, // topics with at least this many doubts are pulled earlier
  REVISIT_HOURS_FRACTION: 0.4, // a revisit node costs ~40% of the original topic
  MIN_REVISIT_HOURS: 0.5,
  MAX_NODES: 40, // refinement may grow a roadmap past the 25-node creation limit
});

export const REVISIT_PREFIX = "n-revisit-";
export const isRevisitNode = (node) => node.nodeId.startsWith(REVISIT_PREFIX);

export const emptyDiff = () => ({ inserted: [], skipped: [], reordered: [], revisits: [] });

const fmt = (x) => x.toFixed(2);
const round1 = (x) => Math.round(x * 10) / 10;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Human-readable one-liner, e.g. "Inserted 2 prerequisite topics, skipped 1 strong topic, revisit 1 weak topic". */
export function summarizeRefinement(diff) {
  const parts = [];
  if (diff.inserted.length) parts.push(`inserted ${plural(diff.inserted.length, "prerequisite topic")}`);
  if (diff.reordered.length) parts.push(`moved ${plural(diff.reordered.length, "doubt-heavy topic")} earlier`);
  if (diff.skipped.length) parts.push(`skipped ${plural(diff.skipped.length, "strong topic")}`);
  if (diff.revisits.length) parts.push(`revisit ${plural(diff.revisits.length, "weak topic")}`);
  if (parts.length === 0) return "";
  const text = parts.join(", ");
  return text[0].toUpperCase() + text.slice(1);
}

/**
 * @param nodes         the active version's nodes (never mutated)
 * @param learnerState  normalised state from learnerStateService
 * @param knownTopicIds topics the learner declared as known
 * @param hoursPerWeek  used to re-assign weeks
 * @returns { changed, nodes, diff, reason, assumedKnownTopicIds }
 *   assumedKnownTopicIds: topics that may legitimately be missing from the refined roadmap
 *   (pass to roadmapValidator as knownTopicIds).
 */
export function refineRoadmapNodes({
  nodes,
  learnerState,
  knownTopicIds = [],
  hoursPerWeek,
  catalog = defaultCatalog,
  config = {},
}) {
  const cfg = { ...REFINER_CONFIG, ...config };
  const original = [...nodes].sort((a, b) => a.order - b.order);
  const list = original.map((n) => ({ ...n, prerequisites: [...n.prerequisites] }));
  const diff = emptyDiff();

  // --- evidence -----------------------------------------------------------------
  const mastery = new Map((learnerState?.topicMastery ?? []).map((m) => [m.topicId, m]));
  const weakFlagged = new Set(learnerState?.weakTopicIds ?? []);
  const doubts = new Map((learnerState?.doubtCountByTopic ?? []).map((d) => [d.topicId, d.count]));
  const declared = new Set(knownTopicIds);

  const directPrereqs = (topicId) => catalog.getTopic(topicId)?.prerequisites ?? [];

  /** 'low' | 'ok' | 'unknown'. Evidence needs uncertainty below MAX_UNCERTAINTY to count. */
  const classify = (topicId) => {
    if (weakFlagged.has(topicId)) return "low";
    const m = mastery.get(topicId);
    if (!m || m.uncertainty >= cfg.MAX_UNCERTAINTY) return "unknown";
    return m.mean < cfg.WEAK_THRESHOLD ? "low" : "ok";
  };
  const isWeak = (topicId) => classify(topicId) === "low";
  const isStrong = (topicId) => {
    const m = mastery.get(topicId);
    return !weakFlagged.has(topicId) && Boolean(m) && m.uncertainty < cfg.MAX_UNCERTAINTY && m.mean > cfg.STRONG_THRESHOLD;
  };
  /** A missing prerequisite is worth inserting if its mastery is low, or unknown and not declared known. */
  const needsStudy = (topicId) => {
    const c = classify(topicId);
    return c === "low" || (c === "unknown" && !declared.has(topicId));
  };
  const weakNote = (topicId) => {
    const m = mastery.get(topicId);
    return m && m.uncertainty < cfg.MAX_UNCERTAINTY && m.mean < cfg.WEAK_THRESHOLD
      ? `mastery ${fmt(m.mean)}`
      : "flagged weak";
  };

  const isProgress = (n) => n.status === "done" || n.status === "in_progress";

  // --- Rule 4: strong compression (status only; never deleted) ---------------------
  for (const n of list) {
    if (n.status === "pending" && !isRevisitNode(n) && isStrong(n.topicId)) {
      n.status = "skipped";
      n.reason = `Strong mastery (${fmt(mastery.get(n.topicId).mean)}): skipped to save time.`;
      diff.skipped.push(n.nodeId);
    }
  }

  // --- Rule 2: weak pending topic with missing prerequisites -> insert them first ---
  const weakPending = list.filter((n) => n.status === "pending" && !isRevisitNode(n) && isWeak(n.topicId));
  for (const target of weakPending) {
    const present = new Set(list.map((n) => n.topicId));

    // Missing prerequisites that need study, prerequisites-first (post-order).
    const block = [];
    const collect = (topicId) => {
      for (const pre of directPrereqs(topicId)) {
        if (present.has(pre) || block.includes(pre) || !needsStudy(pre)) continue;
        collect(pre);
        block.push(pre);
      }
    };
    collect(target.topicId);
    if (block.length === 0) continue;

    // Insert before the earliest node that needs any of them (target itself at the latest).
    let anchor = list.indexOf(target);
    list.forEach((n, i) => {
      if (i < anchor && directPrereqs(n.topicId).some((p) => block.includes(p))) anchor = i;
    });
    // Never wedge new work in front of progress the learner already made.
    if (isProgress(list[anchor])) continue;
    // Each inserted topic's own prerequisites that are already present must come before the anchor.
    const firstIndex = (topicId) => list.findIndex((n) => n.topicId === topicId);
    const feasible = block.every((t) =>
      directPrereqs(t).every((q) => block.includes(q) || firstIndex(q) === -1 || firstIndex(q) < anchor)
    );
    if (!feasible) continue;

    const created = block.map((topicId) => {
      const topic = catalog.getTopic(topicId);
      return {
        nodeId: nodeIdForTopic(topicId),
        topicId,
        title: topic.name,
        description: `Fill a gap: learn ${topic.name} first. It underpins ${target.title}, which your recent results show is weak.`,
        prerequisites: [],
        order: 0,
        week: 1,
        difficulty: topic.difficulty,
        estHours: topic.estHours,
        status: "pending",
        addedBy: "refinement",
        reason: `Prerequisite gap: ${target.title} is weak (${weakNote(target.topicId)}) and needs ${topic.name} first.`,
      };
    });
    list.splice(anchor, 0, ...created);

    const nodeIdOfTopic = (topicId) => list.find((n) => n.topicId === topicId && !isRevisitNode(n))?.nodeId;
    for (const fresh of created) {
      fresh.prerequisites = directPrereqs(fresh.topicId).map(nodeIdOfTopic).filter(Boolean);
      // Later, not-yet-done nodes that directly build on it get the edge too.
      for (const m of list) {
        if (created.includes(m) || m.status === "done" || isRevisitNode(m)) continue;
        if (
          directPrereqs(m.topicId).includes(fresh.topicId) &&
          list.indexOf(m) > list.indexOf(fresh) &&
          !m.prerequisites.includes(fresh.nodeId)
        ) {
          m.prerequisites.push(fresh.nodeId);
        }
      }
    }
    diff.inserted.push(...created.map((n) => n.nodeId));
  }

  // --- Rule 5: frequent doubts -> move earlier, within the constraints -------------
  // A pending node may move up to just after the last blocker before it: finished or in-progress
  // work, its own prerequisites, and doubt nodes already placed (so repeated runs are stable).
  const doubtNodes = list
    .filter((n) => n.status === "pending" && !isRevisitNode(n) && (doubts.get(n.topicId) ?? 0) >= cfg.DOUBT_PRIORITY_COUNT)
    .sort((a, b) => doubts.get(b.topicId) - doubts.get(a.topicId) || list.indexOf(a) - list.indexOf(b));
  const placed = new Set();
  for (const node of doubtNodes) {
    const current = list.indexOf(node);
    const catalogPrereqs = new Set(directPrereqs(node.topicId));
    let floor = 0;
    for (let i = 0; i < current; i += 1) {
      const n = list[i];
      if (isProgress(n) || placed.has(n.nodeId) || node.prerequisites.includes(n.nodeId) || catalogPrereqs.has(n.topicId)) {
        floor = i + 1;
      }
    }
    if (floor < current) {
      list.splice(current, 1);
      list.splice(floor, 0, node);
      diff.reordered.push(node.nodeId);
    }
    placed.add(node.nodeId);
  }

  // --- Rule 3: weak topic that is already done -> one short revisit node at the end ---
  const revisited = new Set(list.filter(isRevisitNode).map((n) => n.topicId));
  for (const n of list.filter((x) => x.status === "done" && !isRevisitNode(x))) {
    if (!isWeak(n.topicId) || revisited.has(n.topicId)) continue;
    revisited.add(n.topicId);
    const revisit = {
      nodeId: `${REVISIT_PREFIX}${n.topicId}`,
      topicId: n.topicId,
      title: `Revisit: ${n.title}`,
      description: `Revisit ${n.title}: recent results show gaps. Re-read the key ideas and redo a few problems.`,
      prerequisites: [n.nodeId],
      order: 0,
      week: 1,
      difficulty: n.difficulty,
      estHours: Math.max(cfg.MIN_REVISIT_HOURS, round1(n.estHours * cfg.REVISIT_HOURS_FRACTION)),
      status: "pending",
      addedBy: "refinement",
      reason: `Revisit: ${n.title} looks weak (${weakNote(n.topicId)}).`,
    };
    list.push(revisit);
    diff.revisits.push(revisit.nodeId);
  }

  const changed =
    diff.inserted.length + diff.skipped.length + diff.reordered.length + diff.revisits.length > 0;
  if (!changed) {
    return { changed: false, nodes: original, diff, reason: "", assumedKnownTopicIds: [] };
  }

  // --- Rule 6 (first half): renumber and assign weeks -------------------------------
  // Priority = current position, so a valid sequence is kept as is. topologicalSort is the
  // safety net: it throws (PlannerError) if the edits somehow produced a cycle.
  const position = new Map(list.map((n, i) => [n.nodeId, i]));
  const sorted = topologicalSort(list, { priorityOf: (n) => position.get(n.nodeId) });
  const refined = assignWeeks(sorted, hoursPerWeek);

  // Topics that may legitimately be absent: declared known, already missing from the previous
  // version (they were known/implied then), or backed by good mastery evidence.
  const before = new Set(original.map((n) => n.topicId));
  const after = new Set(refined.map((n) => n.topicId));
  const assumed = new Set(declared);
  for (const n of original) directPrereqs(n.topicId).forEach((p) => !before.has(p) && assumed.add(p));
  for (const n of refined) directPrereqs(n.topicId).forEach((p) => !after.has(p) && classify(p) === "ok" && assumed.add(p));

  return {
    changed: true,
    nodes: refined,
    diff,
    reason: summarizeRefinement(diff),
    assumedKnownTopicIds: [...assumed].sort(),
  };
}

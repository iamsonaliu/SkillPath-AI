import mongoose from "mongoose";
import * as defaultCatalog from "./topicCatalogService.js";
import { defaultLlm } from "./llmClient.js";
import { mongoRoadmapRepository } from "./roadmapRepository.js";
import { buildStaticRoadmap, assignWeeks, sumHours, nodeIdForTopic, PlannerError } from "./roadmapPlanner.js";
import { validateRoadmapNodes } from "./roadmapValidator.js";
import {
  buildRoadmapGenerationPrompt,
  buildWordingPrompt,
  cleanText,
  PROMPT_VERSION,
  WORDING_PROMPT_VERSION,
} from "../prompts/roadmapPrompts.js";
import { refineRoadmapNodes, emptyDiff, REFINER_CONFIG, REVISIT_PREFIX } from "./roadmapRefiner.js";
import { learnerStateService as defaultLearnerState } from "./learnerStateService.js";
import { ROADMAP_LIMITS as L, LEVELS, NODE_STATUSES } from "../config/roadmapConfig.js";

/** Errors carry an HTTP status; the central error handler in index.js turns them into responses. */
export class ServiceError extends Error {
  constructor(status, message, code) {
    super(message);
    this.name = "ServiceError";
    this.status = status;
    this.code = code;
  }
}
const badRequest = (m) => new ServiceError(400, m, "BAD_REQUEST");
const notFound = (m) => new ServiceError(404, m, "NOT_FOUND");
const conflict = (m) => new ServiceError(409, m, "CONFLICT");
const unprocessable = (m) => new ServiceError(422, m, "UNPROCESSABLE");

const MAX_LLM_NODES = 60; // bound what we are willing to look at from a model
const MAX_RECORDED_ERRORS = 20;
const capErrors = (list) => list.slice(0, MAX_RECORDED_ERRORS).map((e) => String(e).slice(0, 300));

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------
/** done / (all nodes except skipped). currentWeek = week of the first unfinished node. */
export function computeProgress(nodes = []) {
  const counted = nodes.filter((n) => n.status !== "skipped");
  const done = counted.filter((n) => n.status === "done").length;
  const inProgress = counted.filter((n) => n.status === "in_progress").length;
  const ordered = [...nodes].sort((a, b) => a.order - b.order);
  const current = ordered.find((n) => n.status === "pending" || n.status === "in_progress");
  return {
    totalNodes: counted.length,
    doneNodes: done,
    inProgressNodes: inProgress,
    skippedNodes: nodes.length - counted.length,
    progressPercent: counted.length ? Math.round((done / counted.length) * 100) : 0,
    currentWeek: current ? current.week : (ordered.at(-1)?.week ?? 1),
  };
}

/**
 * Turns the model's output into server-owned nodes. The model only chooses topics, their
 * sequence, descriptions, difficulty, hours and prerequisite topics; ids, titles, order,
 * status and addedBy are decided here. Returns { nodes, errors } (errors are structural).
 */
export function convertLlmOutput(data, { catalog = defaultCatalog } = {}) {
  if (!data || typeof data !== "object" || !Array.isArray(data.nodes)) {
    return { nodes: [], errors: ['output must be a JSON object with a "nodes" array'] };
  }

  const errors = [];
  const items = data.nodes.slice(0, MAX_LLM_NODES);
  const usable = [];
  items.forEach((item, i) => {
    if (!item || typeof item !== "object") {
      errors.push(`nodes[${i}] must be an object`);
    } else if (typeof item.topicId !== "string" || !item.topicId.trim()) {
      errors.push(`nodes[${i}].topicId must be a non-empty string`);
    } else {
      usable.push({ ...item, topicId: item.topicId.trim().slice(0, 100) });
    }
  });

  const included = new Set(usable.map((u) => u.topicId));
  const nodes = usable.map((item, i) => {
    const topic = catalog.getTopic(item.topicId);
    const hours = Number(item.estHours);
    const prereqTopics = Array.isArray(item.prerequisiteTopicIds) ? item.prerequisiteTopicIds : [];
    return {
      nodeId: nodeIdForTopic(item.topicId),
      topicId: item.topicId,
      title: topic?.name ?? item.topicId.slice(0, 120),
      description: cleanText(item.description, 600),
      // Only prerequisites that are really in this roadmap become edges; the validator
      // enforces catalogue prerequisites separately, so dropping the rest is harmless.
      prerequisites: [
        ...new Set(
          prereqTopics
            .filter((p) => typeof p === "string" && included.has(p) && p !== item.topicId)
            .map(nodeIdForTopic)
        ),
      ],
      order: i + 1,
      difficulty: item.difficulty,
      estHours: Number.isFinite(hours) ? Math.round(hours * 100) / 100 : item.estHours,
      status: "pending",
      addedBy: "initial",
      reason: "",
    };
  });

  return { nodes, errors };
}

const idOf = (doc) => String(doc._id);

function toDto(doc) {
  return {
    id: idOf(doc),
    roadmapKey: String(doc.roadmapKey),
    version: doc.version,
    isActive: doc.isActive,
    mode: doc.mode,
    domain: doc.domain,
    goal: doc.goal,
    level: doc.level,
    hoursPerWeek: doc.hoursPerWeek,
    targetWeeks: doc.targetWeeks ?? null,
    knownTopicIds: doc.knownTopicIds ?? [],
    nodes: doc.nodes,
    totalEstHours: doc.totalEstHours,
    refinedFromVersion: doc.refinedFromVersion ?? null,
    refinementReason: doc.refinementReason ?? "",
    generation: doc.generation,
    progress: computeProgress(doc.nodes),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toSummary(doc) {
  return {
    id: idOf(doc),
    roadmapKey: String(doc.roadmapKey),
    version: doc.version,
    mode: doc.mode,
    domain: doc.domain,
    goal: doc.goal,
    level: doc.level,
    hoursPerWeek: doc.hoursPerWeek,
    targetWeeks: doc.targetWeeks ?? null,
    totalEstHours: doc.totalEstHours,
    generation: {
      provider: doc.generation?.provider,
      model: doc.generation?.model,
      usedFallback: Boolean(doc.generation?.usedFallback),
    },
    progress: computeProgress(doc.nodes),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------
export function createRoadmapService({
  llm = defaultLlm,
  repo = mongoRoadmapRepository,
  catalog = defaultCatalog,
  learnerState = defaultLearnerState,
  refinerConfig = {},
} = {}) {
  function normalizeInput(raw) {
    const input = raw && typeof raw === "object" ? raw : {};

    const domain = String(input.domain ?? "dsa").trim().toLowerCase();
    if (!catalog.listDomains().includes(domain)) {
      throw badRequest(`Unknown domain "${cleanText(domain, 40)}". Available: ${catalog.listDomains().join(", ")}`);
    }

    const goal = cleanText(input.goal, 100);
    if (!goal) throw badRequest("goal is required");

    if (!LEVELS.includes(input.level)) throw badRequest(`level must be one of: ${LEVELS.join(", ")}`);

    const hoursPerWeek = Number(input.hoursPerWeek);
    if (!Number.isFinite(hoursPerWeek) || hoursPerWeek < L.MIN_HOURS_PER_WEEK || hoursPerWeek > L.MAX_HOURS_PER_WEEK) {
      throw badRequest(`hoursPerWeek must be between ${L.MIN_HOURS_PER_WEEK} and ${L.MAX_HOURS_PER_WEEK}`);
    }

    let targetWeeks = null;
    if (input.targetWeeks !== undefined && input.targetWeeks !== null && input.targetWeeks !== "") {
      targetWeeks = Number(input.targetWeeks);
      if (!Number.isInteger(targetWeeks) || targetWeeks < L.MIN_TARGET_WEEKS || targetWeeks > L.MAX_TARGET_WEEKS) {
        throw badRequest(`targetWeeks must be a whole number between ${L.MIN_TARGET_WEEKS} and ${L.MAX_TARGET_WEEKS}`);
      }
    }

    const mode = input.mode ?? "llm";
    if (mode !== "static" && mode !== "llm") throw badRequest('mode must be "static" or "llm"');

    const known = Array.isArray(input.knownTopicIds) ? [...new Set(input.knownTopicIds.map(String))] : [];
    if (known.length > 60) throw badRequest("knownTopicIds has too many entries");
    const unknown = known.filter((id) => catalog.getTopic(id)?.domain !== domain);
    if (unknown.length) {
      throw badRequest(
        `Unknown topic id(s) for domain "${domain}": ${unknown.slice(0, 5).map((id) => cleanText(id, 60)).join(", ")}`
      );
    }

    const presetId = input.presetId ? String(input.presetId).trim() : undefined;
    return { domain, goal, level: input.level, hoursPerWeek, targetWeeks, mode, knownTopicIds: known, presetId };
  }

  function validateStaticOrThrow(baseline, constraints) {
    const { valid, errors } = validateRoadmapNodes(baseline.nodes, { catalog, constraints });
    if (valid) return;
    const hint = errors.some((e) => /between \d+ and \d+ nodes/.test(e))
      ? " Try a smaller goal preset, a higher level, or mark the topics you already know."
      : "";
    throw unprocessable(
      `Could not build a roadmap for these settings: ${errors.slice(0, 3).join("; ")}.${hint}`
    );
  }

  /** Runs the LLM with one corrective retry. Returns { accepted, attempts, latencyMs, errors, unavailable }. */
  async function runLlm(input, baseline, constraints) {
    const catalogTopics = catalog.listTopics(input.domain);
    const collected = [];
    let attempts = 0;
    let latencyMs = 0;
    let previousErrors = [];
    let accepted = null;
    let unavailable = null;

    for (let attempt = 1; attempt <= 2 && !accepted; attempt += 1) {
      const prompt = buildRoadmapGenerationPrompt({
        goal: input.goal,
        level: input.level,
        hoursPerWeek: input.hoursPerWeek,
        targetWeeks: input.targetWeeks,
        knownTopicIds: input.knownTopicIds,
        assumedKnownTopicIds: baseline.impliedKnownTopicIds,
        catalogTopics,
        previousErrors,
      });

      attempts += 1;
      const t0 = Date.now();
      let result;
      try {
        result = await llm.generateJson({
          system: prompt.system,
          user: prompt.user,
          jsonSchema: prompt.jsonSchema,
          temperature: prompt.temperature,
        });
      } catch (err) {
        unavailable = err;
        break;
      } finally {
        latencyMs += Date.now() - t0;
      }

      const { nodes, errors: structural } = convertLlmOutput(result.data, { catalog });
      const { errors: rules } = validateRoadmapNodes(nodes, { catalog, constraints });
      const errors = [...structural, ...rules];

      if (errors.length === 0) {
        accepted = { nodes, provider: result.provider, model: result.model };
      } else {
        collected.push(...errors);
        previousErrors = errors;
      }
    }

    return { accepted, attempts, latencyMs, errors: collected, unavailable };
  }

  async function generateRoadmap(userId, rawInput) {
    const input = normalizeInput(rawInput);

    let baseline;
    try {
      baseline = buildStaticRoadmap(
        {
          domain: input.domain,
          goal: input.goal,
          presetId: input.presetId,
          level: input.level,
          hoursPerWeek: input.hoursPerWeek,
          knownTopicIds: input.knownTopicIds,
        },
        { catalog }
      );
    } catch (err) {
      if (err instanceof PlannerError) throw badRequest(err.message);
      throw err;
    }

    const knownForValidation = [...input.knownTopicIds, ...baseline.impliedKnownTopicIds];
    // The static baseline ignores targetWeeks, so it is validated without the time-budget rule.
    const staticConstraints = { domain: input.domain, knownTopicIds: knownForValidation, hoursPerWeek: input.hoursPerWeek };

    let nodes;
    let generation;

    if (input.mode === "static") {
      validateStaticOrThrow(baseline, staticConstraints);
      nodes = baseline.nodes;
      generation = {
        provider: "none", model: "", promptVersion: "", attempts: 0,
        validationErrors: [], latencyMs: 0, usedFallback: false,
      };
    } else {
      const llmConstraints = { ...staticConstraints, targetWeeks: input.targetWeeks ?? undefined };
      const run = await runLlm(input, baseline, llmConstraints);

      if (run.accepted) {
        nodes = assignWeeks([...run.accepted.nodes].sort((a, b) => a.order - b.order), input.hoursPerWeek);
        generation = {
          provider: run.accepted.provider, model: run.accepted.model, promptVersion: PROMPT_VERSION,
          attempts: run.attempts, validationErrors: capErrors(run.errors),
          latencyMs: run.latencyMs, usedFallback: false,
        };
      } else {
        // Honest fallback: the nodes come from the static planner, and the record says so.
        const reasons = [...run.errors];
        if (run.unavailable) {
          const detail = run.unavailable.reasons?.length ? ` (${run.unavailable.reasons.join("; ")})` : "";
          reasons.push(`LLM unavailable: ${run.unavailable.message}${detail}`);
        }
        console.warn(
          `[roadmaps] LLM generation fell back to the static planner: ${run.unavailable ? "provider unavailable" : "invalid output after retry"}`
        );

        try {
          validateStaticOrThrow(baseline, staticConstraints);
        } catch (err) {
          throw unprocessable(`AI generation failed and no static fallback is possible. ${err.message}`);
        }
        nodes = baseline.nodes;
        generation = {
          provider: "none", model: "", promptVersion: PROMPT_VERSION, attempts: run.attempts,
          validationErrors: capErrors(reasons), latencyMs: run.latencyMs, usedFallback: true,
        };
      }
    }

    const saved = await repo.insert({
      userId,
      roadmapKey: new mongoose.Types.ObjectId(),
      version: 1,
      isActive: true,
      mode: input.mode,
      domain: input.domain,
      goal: input.goal,
      level: input.level,
      hoursPerWeek: input.hoursPerWeek,
      targetWeeks: input.targetWeeks,
      knownTopicIds: input.knownTopicIds,
      nodes,
      totalEstHours: sumHours(nodes),
      refinedFromVersion: null,
      refinementReason: "",
      generation,
    });
    return toDto(saved);
  }

  async function listRoadmaps(userId) {
    const docs = await repo.listActive(userId);
    return docs.map(toSummary);
  }

  async function getRoadmap(userId, id) {
    const doc = await repo.findById(userId, id);
    if (!doc) throw notFound("Roadmap not found");
    return toDto(doc);
  }

  async function updateNodeStatus(userId, id, nodeId, status) {
    if (!NODE_STATUSES.includes(status)) {
      throw badRequest(`status must be one of: ${NODE_STATUSES.join(", ")}`);
    }
    const doc = await repo.findById(userId, id);
    if (!doc) throw notFound("Roadmap not found");
    if (!doc.isActive) throw conflict("Only the latest version of a roadmap can be edited");
    if (!doc.nodes.some((n) => n.nodeId === nodeId)) throw notFound("Node not found in this roadmap");

    const updated = await repo.setNodeStatus(userId, id, nodeId, status);
    if (!updated) throw conflict("This roadmap changed while updating. Reload and try again.");
    return { roadmapId: idOf(updated), nodeId, status, progress: computeProgress(updated.nodes) };
  }

  /** Deletes every version of the roadmap that `id` belongs to. */
  async function deleteRoadmap(userId, id) {
    const doc = await repo.findById(userId, id);
    if (!doc) throw notFound("Roadmap not found");
    const deleted = await repo.deleteByKey(userId, doc.roadmapKey);
    return { deleted };
  }

  // -------------------------------------------------------------------------
  // Refinement (closed loop) and versions
  // -------------------------------------------------------------------------
  const noWordingGeneration = () => ({
    provider: "none", model: "", promptVersion: "", attempts: 0, validationErrors: [], latencyMs: 0, usedFallback: false,
  });

  /**
   * Optional: ask the LLM to reword ONLY the descriptions of inserted / revisit nodes.
   * It cannot add or change topics: answers for any topicId we did not send are ignored.
   * Any failure keeps the template text (and is recorded, not raised).
   */
  async function applyWording(nodes, diff, doc) {
    const targetIds = new Set([...diff.inserted, ...diff.revisits]);
    const targets = nodes.filter((n) => targetIds.has(n.nodeId));
    if (targets.length === 0) return { nodes, generation: noWordingGeneration() };

    const prompt = buildWordingPrompt({
      goal: doc.goal,
      level: doc.level,
      targets: targets.map((n) => ({
        topicId: n.topicId,
        name: n.title.replace(/^Revisit: /, ""),
        kind: n.nodeId.startsWith(REVISIT_PREFIX) ? "revisit" : "prerequisite",
        why: n.reason,
        currentDescription: n.description,
      })),
    });

    const t0 = Date.now();
    try {
      const result = await llm.generateJson({
        system: prompt.system, user: prompt.user, jsonSchema: prompt.jsonSchema, temperature: prompt.temperature,
      });
      const allowed = new Set(targets.map((n) => n.topicId));
      const byTopic = new Map();
      for (const item of Array.isArray(result.data?.descriptions) ? result.data.descriptions : []) {
        if (!item || typeof item.topicId !== "string" || typeof item.description !== "string") continue;
        const text = cleanText(item.description, 600);
        if (text && allowed.has(item.topicId)) byTopic.set(item.topicId, text);
      }
      return {
        nodes: nodes.map((n) => (targetIds.has(n.nodeId) && byTopic.has(n.topicId) ? { ...n, description: byTopic.get(n.topicId) } : n)),
        generation: {
          provider: result.provider, model: result.model, promptVersion: WORDING_PROMPT_VERSION,
          attempts: 1, validationErrors: [], latencyMs: Date.now() - t0, usedFallback: false,
        },
      };
    } catch (err) {
      const reasons = err?.reasons?.length ? ` (${err.reasons.join("; ")})` : "";
      console.warn("[roadmaps] wording LLM failed; keeping the template text");
      return {
        nodes,
        generation: {
          provider: "none", model: "", promptVersion: WORDING_PROMPT_VERSION, attempts: 1,
          validationErrors: capErrors([`wording LLM failed: ${err?.message ?? "unknown error"}${reasons}`]),
          latencyMs: Date.now() - t0, usedFallback: true,
        },
      };
    }
  }

  /**
   * Evidence-driven refinement of the ACTIVE version. Creates version+1 (mode "refined") and
   * deactivates the old one, or returns { changed: false } when the learner state gives no reason
   * to change anything (so running it twice never piles up versions).
   */
  async function refineRoadmap(userId, id, options = {}) {
    const doc = await repo.findById(userId, id);
    if (!doc) throw notFound("Roadmap not found");
    if (!doc.isActive) throw conflict("Only the latest version of a roadmap can be refined");

    const state = await learnerState.getLearnerState(userId);
    const cfg = { ...REFINER_CONFIG, ...refinerConfig };

    let result;
    try {
      result = refineRoadmapNodes({
        nodes: doc.nodes, learnerState: state, knownTopicIds: doc.knownTopicIds ?? [],
        hoursPerWeek: doc.hoursPerWeek, catalog, config: cfg,
      });
    } catch (err) {
      if (err instanceof PlannerError) {
        throw unprocessable(`Refinement discarded; your roadmap was not changed. ${err.message}`);
      }
      throw err;
    }

    if (!result.changed) return { changed: false, roadmap: toDto(doc), diff: emptyDiff() };

    let nodes = result.nodes;
    let generation = noWordingGeneration();
    if (options.useLlmForWording === true) {
      ({ nodes, generation } = await applyWording(nodes, result.diff, doc));
    }

    // Validate the refined roadmap; on failure discard it and leave the active version alone.
    // Creation-time limits that no longer apply are relaxed: done nodes are expected, the node
    // cap is REFINER_CONFIG.MAX_NODES, and the time budget is not re-checked.
    const { valid, errors } = validateRoadmapNodes(nodes, {
      catalog,
      constraints: {
        domain: doc.domain,
        knownTopicIds: result.assumedKnownTopicIds,
        allowDone: true,
        minNodes: 1,
        maxNodes: cfg.MAX_NODES,
      },
    });
    if (!valid) {
      throw unprocessable(`Refinement discarded; your roadmap was not changed. ${errors.slice(0, 3).join("; ")}`);
    }

    const saved = await repo.activateNewVersion(userId, doc._id, {
      userId: doc.userId,
      roadmapKey: doc.roadmapKey,
      version: doc.version + 1,
      isActive: true,
      mode: "refined",
      domain: doc.domain,
      goal: doc.goal,
      level: doc.level,
      hoursPerWeek: doc.hoursPerWeek,
      targetWeeks: doc.targetWeeks ?? null,
      knownTopicIds: doc.knownTopicIds ?? [],
      nodes,
      totalEstHours: sumHours(nodes),
      refinedFromVersion: doc.version,
      refinementReason: result.reason,
      generation,
    });
    if (!saved) throw conflict("This roadmap was refined by another request. Reload and try again.");

    return { changed: true, roadmap: toDto(saved), diff: result.diff };
  }

  const toVersionMeta = (doc) => ({
    id: idOf(doc),
    version: doc.version,
    mode: doc.mode,
    isActive: doc.isActive,
    createdAt: doc.createdAt,
    refinedFromVersion: doc.refinedFromVersion ?? null,
    refinementReason: doc.refinementReason ?? "",
    totalEstHours: doc.totalEstHours,
    generation: { provider: doc.generation?.provider, model: doc.generation?.model, usedFallback: Boolean(doc.generation?.usedFallback) },
    counts: {
      totalNodes: doc.nodes.length,
      doneNodes: doc.nodes.filter((n) => n.status === "done").length,
      skippedNodes: doc.nodes.filter((n) => n.status === "skipped").length,
      refinementNodes: doc.nodes.filter((n) => n.addedBy === "refinement").length,
    },
  });

  /** Metadata for every version of the roadmap that `id` belongs to, oldest first. */
  async function listVersions(userId, id) {
    const doc = await repo.findById(userId, id);
    if (!doc) throw notFound("Roadmap not found");
    const versions = await repo.listVersions(userId, doc.roadmapKey);
    return versions.map(toVersionMeta);
  }

  /** One specific version (any version of the roadmap that `id` belongs to), in full. */
  async function getVersion(userId, id, version) {
    const doc = await repo.findById(userId, id);
    if (!doc) throw notFound("Roadmap not found");
    const found = await repo.findVersion(userId, doc.roadmapKey, version);
    if (!found) throw notFound(`Version ${version} not found`);
    return toDto(found);
  }

  /** JSON export of a version (default: the one `id` points at) for evaluation scripts. */
  async function exportRoadmap(userId, id, version) {
    const roadmap = version === undefined ? await getRoadmap(userId, id) : await getVersion(userId, id, version);
    return { format: "skillpath-roadmap-export", formatVersion: 1, exportedAt: new Date().toISOString(), roadmap };
  }

  return {
    generateRoadmap, listRoadmaps, getRoadmap, updateNodeStatus, deleteRoadmap,
    refineRoadmap, listVersions, getVersion, exportRoadmap,
  };
}

export const roadmapService = createRoadmapService();

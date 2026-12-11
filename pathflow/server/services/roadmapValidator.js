import Joi from "joi";
import * as defaultCatalog from "./topicCatalogService.js";
import { DIFFICULTIES } from "../models/topic.js";
import { ROADMAP_LIMITS as L, NODE_STATUSES, ADDED_BY } from "../config/roadmapConfig.js";

const EPS = 1e-9;

const nodeShape = Joi.object({
  nodeId: Joi.string().trim().min(1).max(100).required(),
  topicId: Joi.string().trim().min(1).max(100).required(),
  title: Joi.string().trim().min(1).max(120).required(),
  description: Joi.string().trim().min(1).max(600).required(),
  prerequisites: Joi.array().items(Joi.string()).unique().required(),
  order: Joi.number().integer().min(1).required(),
  week: Joi.number().integer().min(1), // optional: LLM output is validated before weeks are assigned
  difficulty: Joi.string()
    .valid(...DIFFICULTIES)
    .required(),
  estHours: Joi.number().required(), // range is checked below for a clearer message
  status: Joi.string()
    .valid(...NODE_STATUSES)
    .required(),
  addedBy: Joi.string()
    .valid(...ADDED_BY)
    .required(),
  reason: Joi.string().allow("").max(300),
})
  .required()
  .options({ allowUnknown: false });

/**
 * Validates a list of roadmap nodes.
 *
 * constraints:
 *   domain          nodes' topics must belong to this domain
 *   knownTopicIds   topics the learner knows (declared + implied); may be missing from the roadmap
 *   targetWeeks + hoursPerWeek   when both given, total hours must be within +/-25% of their product
 *   allowDone       default false: no `done` nodes at creation (refinement passes true)
 *   minNodes / maxNodes / budgetTolerance   override the defaults (8 / 25 / 0.25)
 *
 * Returns { valid, errors } where errors are human-readable strings (safe to feed back to an LLM).
 */
export function validateRoadmapNodes(nodes, { catalog = defaultCatalog, constraints = {} } = {}) {
  const {
    domain,
    knownTopicIds = [],
    targetWeeks,
    hoursPerWeek,
    allowDone = false,
    minNodes = L.MIN_NODES,
    maxNodes = L.MAX_NODES,
    budgetTolerance = L.BUDGET_TOLERANCE,
  } = constraints;

  if (!Array.isArray(nodes)) return { valid: false, errors: ["nodes must be an array"] };

  const errors = [];
  const list = nodes.map((n) => (n && typeof n.toObject === "function" ? n.toObject() : n));
  const known = new Set(knownTopicIds);

  // 1. node count
  if (list.length < minNodes || list.length > maxNodes) {
    errors.push(`roadmap must have between ${minNodes} and ${maxNodes} nodes (got ${list.length})`);
  }

  // 2. shape (Joi). Relational checks need well-formed nodes, so stop here on failure.
  let malformed = false;
  list.forEach((n, i) => {
    const { error } = nodeShape.validate(n, { abortEarly: false });
    if (!error) return;
    malformed = true;
    const id = n?.nodeId ?? `#${i}`;
    error.details.forEach((d) => errors.push(`node ${id}: ${d.message}`));
  });
  if (malformed) return { valid: false, errors };

  // 3. unique nodeId
  const byId = new Map();
  const dupIds = new Set();
  for (const n of list) {
    if (byId.has(n.nodeId)) dupIds.add(n.nodeId);
    else byId.set(n.nodeId, n);
  }
  dupIds.forEach((id) => errors.push(`duplicate nodeId: ${id}`));

  // 4. order values are exactly 1..n
  const orders = list.map((n) => n.order).sort((a, b) => a - b);
  if (!orders.every((o, i) => o === i + 1)) {
    errors.push(`order values must be unique and contiguous from 1 to ${list.length}`);
  }

  // 5. topics exist (and are in the right domain); no repeated initial topic
  const seenTopic = new Set();
  const dupTopics = new Set();
  for (const n of list) {
    const topic = catalog.getTopic(n.topicId);
    if (!topic) {
      errors.push(`node ${n.nodeId}: unknown topicId "${n.topicId}"`);
    } else if (domain && topic.domain !== domain) {
      errors.push(`node ${n.nodeId}: topic "${n.topicId}" is not in domain "${domain}"`);
    }
    if (n.addedBy === "initial") {
      if (seenTopic.has(n.topicId)) dupTopics.add(n.topicId);
      seenTopic.add(n.topicId);
    }
  }
  dupTopics.forEach((id) => errors.push(`duplicate topic in roadmap: ${id}`));

  // 6. node-to-node prerequisites exist and come earlier
  for (const n of list) {
    for (const pre of n.prerequisites) {
      if (pre === n.nodeId) {
        errors.push(`node ${n.nodeId}: lists itself as a prerequisite`);
        continue;
      }
      const target = byId.get(pre);
      if (!target) {
        errors.push(`node ${n.nodeId}: unknown prerequisite node "${pre}"`);
      } else if (target.order >= n.order) {
        errors.push(
          `node ${n.nodeId}: prerequisite ${pre} must come earlier (order ${target.order} is not before ${n.order})`
        );
      }
    }
  }

  // 7. acyclic (independent of `order`, so it still catches cycles when order is also wrong)
  {
    const indegree = new Map();
    const out = new Map();
    for (const id of byId.keys()) {
      indegree.set(id, 0);
      out.set(id, []);
    }
    for (const n of byId.values()) {
      for (const pre of new Set(n.prerequisites)) {
        if (pre !== n.nodeId && byId.has(pre)) {
          indegree.set(n.nodeId, indegree.get(n.nodeId) + 1);
          out.get(pre).push(n.nodeId);
        }
      }
    }
    const queue = [...indegree].filter(([, d]) => d === 0).map(([id]) => id);
    let peeled = 0;
    while (queue.length) {
      const id = queue.shift();
      peeled += 1;
      for (const next of out.get(id)) {
        indegree.set(next, indegree.get(next) - 1);
        if (indegree.get(next) === 0) queue.push(next);
      }
    }
    if (peeled < byId.size) {
      const stuck = [...indegree].filter(([, d]) => d > 0).map(([id]) => id);
      errors.push(`prerequisite graph has a cycle involving: ${stuck.join(", ")}`);
    }
  }

  // 8. catalogue prerequisites are respected
  const firstOrderOfTopic = new Map();
  for (const n of list) {
    const prev = firstOrderOfTopic.get(n.topicId);
    if (prev === undefined || n.order < prev) firstOrderOfTopic.set(n.topicId, n.order);
  }
  for (const n of list) {
    const topic = catalog.getTopic(n.topicId);
    if (!topic) continue;
    for (const pre of topic.prerequisites) {
      const preOrder = firstOrderOfTopic.get(pre);
      if (preOrder === undefined) {
        if (!known.has(pre)) {
          errors.push(
            `node ${n.nodeId}: topic ${n.topicId} requires topic ${pre}, which is neither in the roadmap nor marked as known`
          );
        }
      } else if (preOrder >= n.order) {
        errors.push(`topic ${pre} must come before ${n.topicId} (node ${n.nodeId})`);
      }
    }
  }

  // 9. per-node hours
  for (const n of list) {
    if (n.estHours < L.MIN_NODE_HOURS - EPS || n.estHours > L.MAX_NODE_HOURS + EPS) {
      errors.push(
        `node ${n.nodeId}: estHours ${n.estHours} must be between ${L.MIN_NODE_HOURS} and ${L.MAX_NODE_HOURS}`
      );
    }
  }

  // 10. time budget
  if (targetWeeks && hoursPerWeek) {
    const budget = targetWeeks * hoursPerWeek;
    const total = list.reduce((s, n) => (n.status === "skipped" ? s : s + n.estHours), 0);
    const lo = budget * (1 - budgetTolerance);
    const hi = budget * (1 + budgetTolerance);
    if (total < lo - EPS || total > hi + EPS) {
      errors.push(
        `total estimated hours (${round1(total)}) is outside the time budget of ${budget}h ` +
          `(${targetWeeks} weeks x ${hoursPerWeek}h/week), allowed ${round1(lo)}-${round1(hi)}h`
      );
    }
  }

  // 11. no done nodes at creation
  if (!allowDone) {
    for (const n of list) {
      if (n.status === "done") errors.push(`node ${n.nodeId}: a new roadmap cannot contain done nodes`);
    }
  }

  return { valid: errors.length === 0, errors };
}

const round1 = (x) => Math.round(x * 10) / 10;

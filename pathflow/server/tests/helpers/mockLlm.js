import { buildStaticRoadmap } from "../../services/roadmapPlanner.js";

/**
 * Scripted stand-in for the LLM client. `queue` entries are consumed in order:
 *   - an Error            -> thrown (e.g. LlmUnavailableError)
 *   - a function          -> called with the request, its return value is the model's JSON
 *   - anything else       -> returned as the model's JSON
 * When the queue is empty, `fallback` is used. Every request is recorded in `calls`.
 */
export function createMockLlm(queue = [], fallback = undefined) {
  const calls = [];
  const pending = [...queue];
  return {
    calls,
    async generateJson(request) {
      calls.push(request);
      const next = pending.length ? pending.shift() : fallback;
      if (next instanceof Error) throw next;
      const data = typeof next === "function" ? next(request) : next;
      return { data, provider: "mock", model: "mock-1", latencyMs: 5 };
    },
  };
}

/** A valid model answer (beginner, SDE placement: 21 topics, 133h) derived from the static planner. */
export function validLlmOutput(over = {}) {
  const baseline = buildStaticRoadmap({
    domain: "dsa", goal: "SDE placement", level: "beginner", hoursPerWeek: 10, ...over,
  });
  return {
    nodes: baseline.nodes.map((n) => ({
      topicId: n.topicId,
      description: `Study ${n.title} now.`,
      difficulty: n.difficulty,
      estHours: n.estHours,
      prerequisiteTopicIds: n.prerequisites.map((id) => id.replace(/^n-/, "")),
    })),
  };
}

/** validLlmOutput with the first topic replaced by one that does not exist. */
export function invalidLlmOutput() {
  const out = validLlmOutput();
  out.nodes[0].topicId = "dsa-made-up";
  return out;
}

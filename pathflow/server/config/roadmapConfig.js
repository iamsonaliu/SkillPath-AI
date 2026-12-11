/** Shared limits and enums for the roadmap module (model, planner, validator, routes). */
export const ROADMAP_LIMITS = Object.freeze({
  MIN_NODES: 8,
  MAX_NODES: 25,
  MIN_NODE_HOURS: 0.5,
  MAX_NODE_HOURS: 20,
  BUDGET_TOLERANCE: 0.25, // totalEstHours must be within +/-25% of targetWeeks * hoursPerWeek
  MIN_HOURS_PER_WEEK: 1,
  MAX_HOURS_PER_WEEK: 60,
  MIN_TARGET_WEEKS: 1,
  MAX_TARGET_WEEKS: 52,
});

export const LEVELS = Object.freeze(["beginner", "intermediate", "advanced"]);
export const MODES = Object.freeze(["static", "llm", "refined"]);
export const NODE_STATUSES = Object.freeze(["pending", "in_progress", "done", "skipped"]);
export const ADDED_BY = Object.freeze(["initial", "refinement"]);

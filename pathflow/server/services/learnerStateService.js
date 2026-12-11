import LearnerState from "../models/learnerState.js";

/**
 * Read access to the shared learner state (owned by Modules 2-4; see docs/learnerStateContract.md).
 *
 *   getLearnerState(userId) -> {
 *     userId,
 *     topicMastery:      [{ topicId, mean /*0..1*\/, uncertainty /*0..1*\/, updatedAt }],
 *     weakTopicIds:      [String],
 *     doubtCountByTopic: [{ topicId, count }],
 *     lastInterviewAt:   Date | null
 *   }
 *
 * A user with no stored state gets an empty one (never null), which refinement treats as
 * "no evidence yet". Stored data is normalised defensively because other modules write it.
 */
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const isId = (v) => typeof v === "string" && v.trim().length > 0;
const asDate = (v) => {
  if (v == null) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

export function normalizeLearnerState(userId, doc) {
  const latest = new Map();
  for (const m of doc?.topicMastery ?? []) {
    if (!isId(m?.topicId) || !Number.isFinite(m.mean) || !Number.isFinite(m.uncertainty)) continue;
    const entry = {
      topicId: m.topicId.trim(),
      mean: clamp01(m.mean),
      uncertainty: clamp01(m.uncertainty),
      updatedAt: asDate(m.updatedAt),
    };
    const prev = latest.get(entry.topicId);
    // duplicates should not exist; if they do, the most recently updated one wins
    if (!prev || (entry.updatedAt?.getTime() ?? 0) >= (prev.updatedAt?.getTime() ?? 0)) {
      latest.set(entry.topicId, entry);
    }
  }

  const doubts = new Map();
  for (const d of doc?.doubtCountByTopic ?? []) {
    if (!isId(d?.topicId) || !Number.isFinite(d.count)) continue;
    const id = d.topicId.trim();
    doubts.set(id, Math.max(doubts.get(id) ?? 0, Math.max(0, Math.floor(d.count))));
  }

  return {
    userId,
    topicMastery: [...latest.values()],
    weakTopicIds: [...new Set((doc?.weakTopicIds ?? []).filter(isId).map((s) => s.trim()))],
    doubtCountByTopic: [...doubts].map(([topicId, count]) => ({ topicId, count })),
    lastInterviewAt: asDate(doc?.lastInterviewAt),
  };
}

export function createLearnerStateService({ model = LearnerState } = {}) {
  async function getLearnerState(userId) {
    const doc = await model.findOne({ userId }).lean();
    return normalizeLearnerState(userId, doc);
  }
  return { getLearnerState };
}

export const learnerStateService = createLearnerStateService();
export const getLearnerState = (userId) => learnerStateService.getLearnerState(userId);

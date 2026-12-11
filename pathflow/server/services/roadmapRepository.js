import Roadmap from "../models/roadmap.js";

/**
 * Persistence for roadmap versions. Kept behind a small interface so the service can be
 * tested with an in-memory fake. Every query is scoped by userId.
 *
 *   insert(doc)                           -> saved plain object
 *   listActive(userId)                    -> active versions, newest first
 *   findById(userId, id)                  -> any version by _id, or null
 *   setNodeStatus(userId, id, nodeId, s)  -> updated doc, or null if not active / node missing
 *   deleteByKey(userId, roadmapKey)       -> number of deleted versions
 */
export const mongoRoadmapRepository = {
  async insert(doc) {
    const created = await Roadmap.create(doc); // awaited: callers get the saved document
    return created.toObject();
  },

  listActive(userId) {
    return Roadmap.find({ userId, isActive: true }).sort({ updatedAt: -1 }).lean();
  },

  findById(userId, id) {
    return Roadmap.findOne({ _id: id, userId }).lean();
  },

  setNodeStatus(userId, id, nodeId, status) {
    // Atomic, and only ever touches the active version.
    return Roadmap.findOneAndUpdate(
      { _id: id, userId, isActive: true, "nodes.nodeId": nodeId },
      { $set: { "nodes.$.status": status } },
      { new: true, runValidators: true }
    ).lean();
  },

  /** All versions of one roadmap, oldest first. */
  listVersions(userId, roadmapKey) {
    return Roadmap.find({ userId, roadmapKey }).sort({ version: 1 }).lean();
  },

  findVersion(userId, roadmapKey, version) {
    return Roadmap.findOne({ userId, roadmapKey, version }).lean();
  },

  /**
   * Switches the active version: deactivates `previousId` (only if it is still active) and inserts
   * `doc`. Returns null if another request already moved on. If the insert fails the previous
   * version is reactivated, so a roadmap is never left without an active version.
   * The unique (userId, roadmapKey, version) index stops two racing refinements both succeeding.
   */
  async activateNewVersion(userId, previousId, doc) {
    const flipped = await Roadmap.updateOne({ _id: previousId, userId, isActive: true }, { $set: { isActive: false } });
    if (flipped.modifiedCount !== 1) return null;
    try {
      const created = await Roadmap.create(doc);
      return created.toObject();
    } catch (err) {
      await Roadmap.updateOne({ _id: previousId, userId }, { $set: { isActive: true } });
      throw err;
    }
  },

  async deleteByKey(userId, roadmapKey) {
    const result = await Roadmap.deleteMany({ userId, roadmapKey });
    return result.deletedCount ?? 0;
  },
};

export default mongoRoadmapRepository;

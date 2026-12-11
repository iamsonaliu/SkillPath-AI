import mongoose from "mongoose";
import Roadmap from "../../models/roadmap.js";

const clone = (doc) => ({
  ...doc,
  knownTopicIds: [...(doc.knownTopicIds ?? [])],
  generation: { ...doc.generation, validationErrors: [...(doc.generation?.validationErrors ?? [])] },
  nodes: doc.nodes.map((n) => ({ ...n, prerequisites: [...n.prerequisites] })),
});

const same = (a, b) => String(a) === String(b);

/**
 * In-memory stand-in for roadmapRepository. Every inserted document is validated with the
 * REAL Mongoose schema, so tests also prove the service produces storable documents.
 */
export function createFakeRoadmapRepository() {
  const docs = [];

  return {
    docs,

    async insert(doc) {
      const model = new Roadmap(doc);
      const error = model.validateSync();
      if (error) throw error;
      const now = new Date();
      const saved = { ...model.toObject(), createdAt: now, updatedAt: now };
      docs.push(clone(saved));
      return clone(saved);
    },

    async listActive(userId) {
      return docs
        .filter((d) => same(d.userId, userId) && d.isActive)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map(clone);
    },

    async findById(userId, id) {
      const found = docs.find((d) => same(d._id, id) && same(d.userId, userId));
      return found ? clone(found) : null;
    },

    async setNodeStatus(userId, id, nodeId, status) {
      const found = docs.find((d) => same(d._id, id) && same(d.userId, userId) && d.isActive);
      const node = found?.nodes.find((n) => n.nodeId === nodeId);
      if (!node) return null;
      node.status = status;
      found.updatedAt = new Date();
      return clone(found);
    },

    async listVersions(userId, roadmapKey) {
      return docs
        .filter((d) => same(d.userId, userId) && same(d.roadmapKey, roadmapKey))
        .sort((a, b) => a.version - b.version)
        .map(clone);
    },

    async findVersion(userId, roadmapKey, version) {
      const found = docs.find(
        (d) => same(d.userId, userId) && same(d.roadmapKey, roadmapKey) && d.version === version
      );
      return found ? clone(found) : null;
    },

    // Same observable behaviour as the Mongo repository: null when the previous version is no
    // longer active; on any failure the previous version stays active.
    async activateNewVersion(userId, previousId, doc) {
      const previous = docs.find((d) => same(d._id, previousId) && same(d.userId, userId) && d.isActive);
      if (!previous) return null;
      const model = new Roadmap(doc);
      const error = model.validateSync();
      if (error) throw error;
      if (docs.some((d) => same(d.userId, doc.userId) && same(d.roadmapKey, doc.roadmapKey) && d.version === doc.version)) {
        throw new Error("E11000 duplicate key: (userId, roadmapKey, version)");
      }
      previous.isActive = false;
      const now = new Date();
      const saved = { ...model.toObject(), createdAt: now, updatedAt: now };
      docs.push(clone(saved));
      return clone(saved);
    },

    async deleteByKey(userId, roadmapKey) {
      let deleted = 0;
      for (let i = docs.length - 1; i >= 0; i -= 1) {
        if (same(docs[i].userId, userId) && same(docs[i].roadmapKey, roadmapKey)) {
          docs.splice(i, 1);
          deleted += 1;
        }
      }
      return deleted;
    },
  };
}

export const newId = () => new mongoose.Types.ObjectId();

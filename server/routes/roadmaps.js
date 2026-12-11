import express from "express";
import Joi from "joi";
import { authMiddleware } from "../middleware/auth.js";
import { validateRequest } from "../middleware/validateRequest.js";
import { aiLimiter } from "../middleware/rateLimiters.js";
import { roadmapService } from "../services/roadmapService.js";
import { ROADMAP_LIMITS as L, LEVELS, NODE_STATUSES } from "../config/roadmapConfig.js";

const idParam = Joi.string().hex().length(24).required();

const createBody = Joi.object({
  domain: Joi.string().trim().lowercase().default("dsa"),
  goal: Joi.string().trim().min(1).max(100).required(),
  presetId: Joi.string().trim().max(60),
  level: Joi.string().valid(...LEVELS).required(),
  hoursPerWeek: Joi.number().min(L.MIN_HOURS_PER_WEEK).max(L.MAX_HOURS_PER_WEEK).required(),
  targetWeeks: Joi.number().integer().min(L.MIN_TARGET_WEEKS).max(L.MAX_TARGET_WEEKS),
  knownTopicIds: Joi.array().items(Joi.string().trim().max(100)).max(60).unique().default([]),
  mode: Joi.string().valid("static", "llm").default("llm"),
});

const idParams = Joi.object({ id: idParam });
const nodeParams = Joi.object({ id: idParam, nodeId: Joi.string().trim().min(1).max(100).required() });
const statusBody = Joi.object({ status: Joi.string().valid(...NODE_STATUSES).required() });

const refineBody = Joi.object({ useLlmForWording: Joi.boolean().default(false) });
const versionParams = Joi.object({ id: idParam, version: Joi.number().integer().min(1).required() });
const exportQuery = Joi.object({ version: Joi.number().integer().min(1) });

// Only LLM-backed work is rate limited; the static baseline and rule-based refinement cost nothing.
const limitAiGeneration = (req, res, next) => (req.body?.mode === "llm" ? aiLimiter(req, res, next) : next());
const limitAiWording = (req, res, next) => (req.body?.useLlmForWording === true ? aiLimiter(req, res, next) : next());

/**
 * `:id` is the _id of a roadmap version document. Handlers are async; Express 5 forwards
 * rejections (including ServiceError, which carries an HTTP status) to the error handler.
 */
export function createRoadmapsRouter({ service = roadmapService } = {}) {
  const router = express.Router();
  router.use(authMiddleware); // every route needs auth; every query is scoped by req.user._id

  router.post("/", validateRequest({ body: createBody }), limitAiGeneration, async (req, res) => {
    const data = await service.generateRoadmap(req.user._id, req.body);
    res.status(201).json({ success: true, data });
  });

  router.get("/", async (req, res) => {
    const data = await service.listRoadmaps(req.user._id);
    res.json({ success: true, data });
  });

  router.get("/:id", validateRequest({ params: idParams }), async (req, res) => {
    const data = await service.getRoadmap(req.user._id, req.valid.params.id);
    res.json({ success: true, data });
  });

  router.patch(
    "/:id/nodes/:nodeId",
    validateRequest({ params: nodeParams, body: statusBody }),
    async (req, res) => {
      const { id, nodeId } = req.valid.params;
      const data = await service.updateNodeStatus(req.user._id, id, nodeId, req.body.status);
      res.json({ success: true, data });
    }
  );

  // Evidence-driven refinement of the active version -> { changed, roadmap, diff }
  router.post(
    "/:id/refine",
    validateRequest({ params: idParams, body: refineBody }),
    limitAiWording,
    async (req, res) => {
      const data = await service.refineRoadmap(req.user._id, req.valid.params.id, req.body);
      res.json({ success: true, data });
    }
  );

  router.get("/:id/versions", validateRequest({ params: idParams }), async (req, res) => {
    const data = await service.listVersions(req.user._id, req.valid.params.id);
    res.json({ success: true, data });
  });

  router.get("/:id/versions/:version", validateRequest({ params: versionParams }), async (req, res) => {
    const { id, version } = req.valid.params;
    const data = await service.getVersion(req.user._id, id, version);
    res.json({ success: true, data });
  });

  router.get("/:id/export", validateRequest({ params: idParams, query: exportQuery }), async (req, res) => {
    const data = await service.exportRoadmap(req.user._id, req.valid.params.id, req.valid.query.version);
    res.json({ success: true, data });
  });

  router.delete("/:id", validateRequest({ params: idParams }), async (req, res) => {
    const data = await service.deleteRoadmap(req.user._id, req.valid.params.id);
    res.json({ success: true, data });
  });

  return router;
}

export default createRoadmapsRouter();

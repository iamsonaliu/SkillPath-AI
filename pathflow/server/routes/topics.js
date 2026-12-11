import express from "express";
import Joi from "joi";
import { authMiddleware } from "../middleware/auth.js";
import { validateRequest } from "../middleware/validateRequest.js";
import { listTopics, listGoalPresets, listDomains } from "../services/topicCatalogService.js";

const router = express.Router();

const querySchema = Joi.object({
  domain: Joi.string().lowercase().default("dsa"),
});

// GET /api/topics?domain=dsa  -> topics plus the goal presets for that domain
router.get("/", authMiddleware, validateRequest({ query: querySchema }), (req, res) => {
  const { domain } = req.valid.query;

  if (!listDomains().includes(domain)) {
    return res.status(400).json({
      success: false,
      error: `Unknown domain "${domain}". Available: ${listDomains().join(", ")}`,
    });
  }

  res.json({
    success: true,
    data: {
      domain,
      topics: listTopics(domain),
      goalPresets: listGoalPresets(domain),
    },
  });
});

export default router;

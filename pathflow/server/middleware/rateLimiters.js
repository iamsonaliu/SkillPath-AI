import { rateLimit, ipKeyGenerator } from "express-rate-limit";

const tooMany = (message) => (req, res) =>
  res.status(429).json({ success: false, error: message });

/** Broad per-IP limiter applied to the whole API. */
export const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: tooMany("Too many requests, please try again later."),
});

/**
 * Stricter limiter for LLM-backed generation: 10 requests / 15 min.
 * Keyed by user when authenticated, so mount it AFTER the auth middleware;
 * falls back to the client IP otherwise.
 */
export const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) =>
    req.user?._id ? `user:${req.user._id}` : ipKeyGenerator(req.ip),
  handler: tooMany("AI generation limit reached. Please try again in a few minutes."),
});

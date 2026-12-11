import Joi from "joi";

/**
 * Shape of a catalogue topic. The catalogue lives in versioned JSON files under
 * server/data (it is shared vocabulary, not per-user data), so this module is a
 * schema definition rather than a Mongoose model.
 */
export const DIFFICULTIES = Object.freeze(["easy", "medium", "hard"]);

export const topicSchema = Joi.object({
  topicId: Joi.string()
    .pattern(/^[a-z0-9]+(-[a-z0-9]+)+$/)
    .required(),
  domain: Joi.string().pattern(/^[a-z0-9]+$/).required(),
  name: Joi.string().trim().min(1).max(80).required(),
  prerequisites: Joi.array().items(Joi.string()).unique().required(),
  difficulty: Joi.string()
    .valid(...DIFFICULTIES)
    .required(),
  estHours: Joi.number().min(0.5).max(20).required(),
  tags: Joi.array().items(Joi.string().pattern(/^[a-z0-9-]+$/)).unique().min(1).required(),
}).options({ allowUnknown: false });

export const goalPresetSchema = Joi.object({
  presetId: Joi.string()
    .pattern(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .required(),
  domain: Joi.string().pattern(/^[a-z0-9]+$/).required(),
  label: Joi.string().trim().min(1).max(80).required(),
  goal: Joi.string().trim().min(1).max(100).required(),
  description: Joi.string().trim().max(300).required(),
  topicIds: Joi.array().items(Joi.string()).unique().min(1).required(),
  // Optional: another preset whose topics an ADVANCED learner is assumed to know already.
  assumesPresetId: Joi.string().pattern(/^[a-z0-9]+(-[a-z0-9]+)*$/),
}).options({ allowUnknown: false });

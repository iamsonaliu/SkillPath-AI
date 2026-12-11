import mongoose from "mongoose";
import { DIFFICULTIES } from "./topic.js";
import { ROADMAP_LIMITS as L, LEVELS, MODES, NODE_STATUSES, ADDED_BY } from "../config/roadmapConfig.js";

const { Schema } = mongoose;

const integer = {
  validator: Number.isInteger,
  message: "{PATH} must be an integer",
};

const nodeSchema = new Schema(
  {
    nodeId: { type: String, required: true, trim: true, maxlength: 100 }, // stable within a roadmapKey
    topicId: { type: String, required: true, trim: true, maxlength: 100 }, // must exist in the catalogue
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, required: true, trim: true, maxlength: 600 },
    prerequisites: { type: [String], default: [] }, // nodeIds, all earlier in `order`
    order: { type: Number, required: true, min: 1, validate: integer },
    week: { type: Number, required: true, min: 1, validate: integer },
    difficulty: { type: String, required: true, enum: DIFFICULTIES },
    estHours: { type: Number, required: true, min: L.MIN_NODE_HOURS, max: L.MAX_NODE_HOURS },
    status: { type: String, enum: NODE_STATUSES, default: "pending" },
    addedBy: { type: String, enum: ADDED_BY, default: "initial" },
    reason: { type: String, default: "", maxlength: 300 },
  },
  { _id: false }
);

// Flat primitives only. Raw prompts are deliberately never stored.
const generationSchema = new Schema(
  {
    provider: { type: String, default: "none" },
    model: { type: String, default: "" },
    promptVersion: { type: String, default: "" },
    attempts: { type: Number, default: 0, min: 0 },
    validationErrors: { type: [String], default: [] },
    latencyMs: { type: Number, default: 0, min: 0 },
    usedFallback: { type: Boolean, default: false },
  },
  { _id: false }
);

/** One document per roadmap VERSION. All versions of a roadmap share `roadmapKey`. */
const roadmapSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    roadmapKey: { type: Schema.Types.ObjectId, required: true },
    version: { type: Number, required: true, min: 1, validate: integer },
    isActive: { type: Boolean, default: true }, // only the latest version per roadmapKey
    mode: { type: String, required: true, enum: MODES },
    domain: { type: String, required: true, trim: true, lowercase: true },
    goal: { type: String, required: true, trim: true, maxlength: 100 },
    level: { type: String, required: true, enum: LEVELS },
    hoursPerWeek: { type: Number, required: true, min: L.MIN_HOURS_PER_WEEK, max: L.MAX_HOURS_PER_WEEK },
    targetWeeks: {
      type: Number,
      default: null,
      min: L.MIN_TARGET_WEEKS,
      max: L.MAX_TARGET_WEEKS,
      validate: { validator: (v) => v == null || Number.isInteger(v), message: "{PATH} must be an integer" },
    },
    knownTopicIds: { type: [String], default: [] },
    nodes: { type: [nodeSchema], default: [] },
    totalEstHours: { type: Number, default: 0, min: 0 },
    refinedFromVersion: {
      type: Number,
      default: null,
      required: [
        function requiredWhenRefined() {
          return this.mode === "refined";
        },
        "refinedFromVersion is required for refined roadmaps",
      ],
    },
    refinementReason: { type: String, default: "", maxlength: 500 },
    generation: { type: generationSchema, default: () => ({}) },
  },
  { timestamps: true }
);

// Fast lookup of a user's versions, newest first (also serves userId lookups).
// Unique, so two concurrent refinements cannot both create the same version.
roadmapSchema.index({ userId: 1, roadmapKey: 1, version: -1 }, { unique: true });
roadmapSchema.index({ userId: 1, isActive: 1 });

const Roadmap = mongoose.model("Roadmap", roadmapSchema);

export default Roadmap;

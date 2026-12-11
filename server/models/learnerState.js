import mongoose from "mongoose";

const { Schema } = mongoose;

const unit = { type: Number, required: true, min: 0, max: 1 };

// Flat arrays rather than Maps, so teammates' modules can $set / $inc by topicId
// with arrayFilters and the shape stays easy to query and export.
const masterySchema = new Schema(
  {
    topicId: { type: String, required: true },
    mean: unit, // estimated mastery, 0..1
    uncertainty: unit, // 0 = certain, 1 = no evidence
    updatedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const doubtSchema = new Schema(
  {
    topicId: { type: String, required: true },
    count: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: "{PATH} must be an integer" },
    },
  },
  { _id: false }
);

/** One document per user: the shared learner state read by Module 1 (and written by Modules 2-4). */
const learnerStateSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    topicMastery: { type: [masterySchema], default: [] },
    weakTopicIds: { type: [String], default: [] },
    doubtCountByTopic: { type: [doubtSchema], default: [] },
    lastInterviewAt: { type: Date, default: null },
  },
  { timestamps: true }
);

learnerStateSchema.index({ userId: 1 }, { unique: true });

const LearnerState = mongoose.model("LearnerState", learnerStateSchema);

export default LearnerState;

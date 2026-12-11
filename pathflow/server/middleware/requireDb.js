import mongoose from "mongoose";

/** Returns 503 instead of silently skipping persistence when Mongo is down. */
export const requireDb = (req, res, next) => {
  if (mongoose.connection.readyState !== 1) {
    return res
      .status(503)
      .json({ success: false, error: "Database unavailable. Please try again shortly." });
  }
  next();
};

export default requireDb;

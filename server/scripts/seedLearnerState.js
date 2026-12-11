/**
 * Writes realistic FAKE learner state for a user, so roadmap refinement can be developed and
 * demonstrated before Modules 2-4 produce real evidence. Deterministic: the same user/profile/
 * seed always yields the same state.
 *
 *   node scripts/seedLearnerState.js <userId|email> [options]
 *
 *   --profile mixed|struggling|strong   overall shape (default mixed)
 *   --weak  topicId,topicId             force these topics weak (mastery 0.25)
 *   --strong topicId,topicId            force these topics strong (mastery 0.90)
 *   --doubts topicId=4,topicId=3        set doubt counts
 *   --seed text                         change the pseudo-random stream
 *   --domain dsa                        catalogue domain (default dsa)
 *   --dry-run                           print the state, touch no database (needs a 24-char user id)
 *   --help
 */
import mongoose from "mongoose";
import { fileURLToPath } from "node:url";
import { validateEnv } from "../config/env.js";
import LearnerState from "../models/learnerState.js";
import User from "../models/User.js";
import { initTopicCatalog, listTopics, getTopic } from "../services/topicCatalogService.js";

export const PROFILES = Object.freeze({
  mixed: { weak: 0.25, strong: 0.2, unknown: 0.1 },
  struggling: { weak: 0.5, strong: 0.05, unknown: 0.1 },
  strong: { weak: 0.05, strong: 0.55, unknown: 0.05 },
});

const USAGE = `Usage: node scripts/seedLearnerState.js <userId|email> [--profile mixed|struggling|strong]
       [--weak id,id] [--strong id,id] [--doubts id=4,id=3] [--seed text] [--domain dsa] [--dry-run]`;

// --- tiny deterministic PRNG --------------------------------------------------------
export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round2 = (x) => Math.round(x * 100) / 100;

/** Pure builder (no I/O). Values stay inside the ranges the refiner's rules key on. */
export function buildSeedState({
  userId,
  topics,
  profile = "mixed",
  seed = "skillpath",
  now = new Date(),
  weak = [],
  strong = [],
  doubts = {},
}) {
  const shape = PROFILES[profile];
  if (!shape) throw new Error(`Unknown profile "${profile}". Use one of: ${Object.keys(PROFILES).join(", ")}`);

  const rng = mulberry32(hashString(`${seed}:${profile}`));
  const range = (lo, hi) => round2(lo + rng() * (hi - lo));
  const forcedWeak = new Set(weak);
  const forcedStrong = new Set(strong);

  const topicMastery = [];
  const weakIds = new Set();
  const weakBucket = [];

  for (const { topicId } of [...topics].sort((a, b) => a.topicId.localeCompare(b.topicId))) {
    const r = rng();
    let entry = null;
    if (forcedWeak.has(topicId)) {
      entry = { mean: 0.25, uncertainty: 0.2 };
      weakIds.add(topicId);
    } else if (forcedStrong.has(topicId)) {
      entry = { mean: 0.9, uncertainty: 0.15 };
    } else if (r < shape.unknown) {
      entry = null; // no evidence yet
    } else if (r < shape.unknown + shape.weak) {
      entry = { mean: range(0.12, 0.38), uncertainty: range(0.1, 0.4) };
      weakBucket.push(topicId);
      if (entry.mean < 0.3) weakIds.add(topicId); // revision module flags only the clearest ones
    } else if (r < shape.unknown + shape.weak + shape.strong) {
      entry = { mean: range(0.82, 0.95), uncertainty: range(0.05, 0.3) };
    } else {
      entry = { mean: range(0.45, 0.78), uncertainty: range(0.1, 0.45) };
    }
    if (entry) topicMastery.push({ topicId, ...entry, updatedAt: now });
  }

  const doubtMap = new Map();
  weakBucket.slice(0, 4).forEach((topicId) => doubtMap.set(topicId, 1 + Math.floor(rng() * 6)));
  for (const [topicId, count] of Object.entries(doubts)) doubtMap.set(topicId, count);

  return {
    userId,
    topicMastery,
    weakTopicIds: [...weakIds].sort(),
    doubtCountByTopic: [...doubtMap]
      .map(([topicId, count]) => ({ topicId, count }))
      .sort((a, b) => a.topicId.localeCompare(b.topicId)),
    lastInterviewAt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
  };
}

export function parseArgs(argv) {
  const out = { user: null, profile: "mixed", seed: "skillpath", domain: "dsa", weak: [], strong: [], doubts: {}, dryRun: false, help: false };
  const takesValue = new Set(["profile", "seed", "domain", "weak", "strong", "doubts"]);

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      if (out.user) throw new Error(`Unexpected argument "${arg}"`);
      out.user = arg;
      continue;
    }
    const [name, inline] = arg.slice(2).split(/=(.*)/s);
    if (name === "dry-run") {
      out.dryRun = true;
      continue;
    }
    if (name === "help") {
      out.help = true;
      continue;
    }
    if (!takesValue.has(name)) throw new Error(`Unknown option --${name}`);
    const value = inline ?? argv[(i += 1)];
    if (value === undefined) throw new Error(`--${name} needs a value`);

    if (name === "weak" || name === "strong") {
      out[name] = value.split(",").map((s) => s.trim()).filter(Boolean);
    } else if (name === "doubts") {
      for (const pair of value.split(",")) {
        const [id, raw] = pair.split("=");
        const count = Number(raw);
        if (!id?.trim() || !Number.isInteger(count) || count < 0) {
          throw new Error(`--doubts expects topic=count pairs, got "${pair}"`);
        }
        out.doubts[id.trim()] = count;
      }
    } else {
      out[name] = value;
    }
  }
  return out;
}

const summarize = (state) => ({
  topicsWithEvidence: state.topicMastery.length,
  weakByMastery: state.topicMastery.filter((m) => m.mean < 0.4 && m.uncertainty < 0.5).map((m) => m.topicId),
  strongByMastery: state.topicMastery.filter((m) => m.mean > 0.8 && m.uncertainty < 0.5).map((m) => m.topicId),
  flaggedWeak: state.weakTopicIds,
  doubts: state.doubtCountByTopic,
});

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help || !args.user) {
    console.log(USAGE);
    return args.help ? 0 : 1;
  }

  initTopicCatalog();
  const topics = listTopics(args.domain);
  if (topics.length === 0) throw new Error(`No topics for domain "${args.domain}"`);
  for (const id of [...args.weak, ...args.strong, ...Object.keys(args.doubts)]) {
    if (getTopic(id)?.domain !== args.domain) throw new Error(`Unknown topic "${id}" for domain "${args.domain}"`);
  }

  const options = { topics, profile: args.profile, seed: args.seed, weak: args.weak, strong: args.strong, doubts: args.doubts };
  const looksLikeId = /^[0-9a-f]{24}$/i.test(args.user);

  if (args.dryRun) {
    if (!looksLikeId) throw new Error("--dry-run needs a 24-character user id (no database lookup is made)");
    const state = buildSeedState({ userId: args.user, ...options });
    console.log(JSON.stringify({ state, summary: summarize(state) }, null, 2));
    return 0;
  }

  const config = validateEnv();
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
  try {
    const user = looksLikeId
      ? await User.findById(args.user).select("_id email")
      : await User.findOne({ email: args.user.toLowerCase() }).select("_id email");
    if (!user) throw new Error(`No user found for "${args.user}"`);

    const state = buildSeedState({ userId: user._id, ...options });
    await LearnerState.findOneAndUpdate({ userId: user._id }, { $set: state }, { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true });
    console.log(`Seeded learner state for ${user.email} (profile=${args.profile}, seed=${args.seed})`);
    console.log(JSON.stringify(summarize(state), null, 2));
    return 0;
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    });
}

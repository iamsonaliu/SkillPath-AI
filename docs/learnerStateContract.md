# Learner state contract

Module 1 (roadmap generation and refinement) **reads** a per-user learner state that Modules 2-4 **write**. This
page lists exactly which fields Module 1 consumes, what they must mean, and how they are used, so you can build
your modules against it.

## Where it lives

| | |
|---|---|
| Mongoose model | `server/models/learnerState.js` |
| Collection | `learnerstates` (one document per user, unique index on `userId`) |
| Read API used by Module 1 | `getLearnerState(userId)` in `server/services/learnerStateService.js` |
| Topic vocabulary | every `topicId` must exist in `server/data/topicCatalog.dsa.json` (e.g. `dsa-binary-search`) |

## Fields Module 1 consumes

```js
{
  userId: ObjectId,                       // ref User, unique
  topicMastery: [{
    topicId: String,                      // catalogue id
    mean: Number,                         // 0..1  estimated mastery (Module 4: competency estimate)
    uncertainty: Number,                  // 0..1  0 = certain, 1 = no real evidence
    updatedAt: Date
  }],
  weakTopicIds: [String],                 // topics the revision module (Module 3) considers weak
  doubtCountByTopic: [{ topicId: String, count: Number }],   // Module 2: doubts asked per topic
  lastInterviewAt: Date | null            // not used by the rules yet; kept for evaluation/reporting
}
```

Arrays are flat on purpose (no Maps), so you can update them with `arrayFilters`.

**Who writes what (suggested):** Module 4 -> `topicMastery`, `lastInterviewAt`; Module 3 -> `weakTopicIds`;
Module 2 -> `doubtCountByTopic`. Module 1 never writes this document except through the seed script.

## How Module 1 uses it

All thresholds are in one object, `REFINER_CONFIG` in `server/services/roadmapRefiner.js`.

| Concept | Definition (defaults) |
|---|---|
| **weak** | topic is in `weakTopicIds`, **or** `mean < 0.4` with `uncertainty < 0.5` |
| **strong** | `mean > 0.8` with `uncertainty < 0.5`, and not in `weakTopicIds` |
| **unknown** | no `topicMastery` entry, or `uncertainty >= 0.5` (too little evidence to act on) |
| **frequent doubts** | `doubtCountByTopic.count >= 3` |

| Rule | Trigger | Effect on the roadmap |
|---|---|---|
| 1 | always | `done` nodes are never changed (status, text, hours...). Their `order`/`week` may shift |
| 2 | weak **pending** node, missing catalogue prerequisite that is weak or unknown | insert the prerequisite(s) just before it |
| 3 | weak node that is already `done` | append one "Revisit" node (~40% of the hours), once per topic |
| 4 | strong **pending** node | mark `skipped` with a reason (kept, not deleted) |
| 5 | frequent doubts on a pending node | move earlier, never past finished work or its own prerequisites |

A user with **no** document, or an empty one, is valid: refinement simply reports `changed: false`.

## Rules for writers

1. `topicId` must be a catalogue id. Unknown ids are ignored by the refiner, but they pollute evaluation data.
2. Keep `mean` and `uncertainty` inside 0..1. The model validates this; Module 1 also clamps what it reads.
3. Report your honest uncertainty. A single quiz answer should be a high-uncertainty estimate: Module 1 only acts
   on `uncertainty < 0.5`, which is what stops one bad answer from rewriting a roadmap.
4. Keep one entry per `topicId` in each array. If duplicates exist, the most recently updated `topicMastery` entry wins
   and the highest `doubtCountByTopic` count wins.
5. Set `updatedAt` whenever you change a mastery entry.
6. Never delete the document; update it in place.

### Update patterns (examples)

```js
// Module 4: update one topic's mastery, adding it if absent
const res = await LearnerState.updateOne(
  { userId },
  { $set: { "topicMastery.$[t].mean": mean, "topicMastery.$[t].uncertainty": uncertainty, "topicMastery.$[t].updatedAt": new Date() } },
  { arrayFilters: [{ "t.topicId": topicId }] }
);
if (res.matchedCount === 0 || res.modifiedCount === 0) {
  await LearnerState.updateOne(
    { userId, "topicMastery.topicId": { $ne: topicId } },
    { $push: { topicMastery: { topicId, mean, uncertainty, updatedAt: new Date() } } },
    { upsert: true }
  );
}

// Module 2: count one more doubt on a topic
await LearnerState.updateOne(
  { userId, "doubtCountByTopic.topicId": topicId },
  { $inc: { "doubtCountByTopic.$.count": 1 } }
);
// ... and when that matched nothing:
await LearnerState.updateOne(
  { userId, "doubtCountByTopic.topicId": { $ne: topicId } },
  { $push: { doubtCountByTopic: { topicId, count: 1 } } },
  { upsert: true }
);
```

## Example document

```json
{
  "userId": "665f1c2e9b1e8a0012345678",
  "topicMastery": [
    { "topicId": "dsa-arrays",       "mean": 0.91, "uncertainty": 0.15, "updatedAt": "2026-11-05T09:30:00Z" },
    { "topicId": "dsa-dfs",          "mean": 0.27, "uncertainty": 0.20, "updatedAt": "2026-11-05T09:30:00Z" },
    { "topicId": "dsa-binary-search","mean": 0.55, "uncertainty": 0.70, "updatedAt": "2026-11-04T18:00:00Z" }
  ],
  "weakTopicIds": ["dsa-dfs"],
  "doubtCountByTopic": [{ "topicId": "dsa-dfs", "count": 4 }],
  "lastInterviewAt": "2026-11-05T09:30:00Z"
}
```

Here `dsa-arrays` is strong (a pending arrays node would be skipped), `dsa-dfs` is weak with 4 doubts (missing
prerequisites get inserted, and it moves earlier), and `dsa-binary-search` is ignored because its uncertainty is
too high to act on.

## Developing without real data

```bash
cd server
npm run seed:learner -- you@example.com --profile mixed
npm run seed:learner -- you@example.com --weak dsa-dfs,dsa-arrays --strong dsa-strings --doubts dsa-dfs=4
npm run seed:learner -- 665f1c2e9b1e8a0012345678 --dry-run      # print only, no database
```

The seed is deterministic and writes values inside the ranges above, so the same command always reproduces the same
refinement.

## Changing the contract

Adding fields is safe. Renaming or removing one of the fields above, or changing its meaning or range, breaks
Module 1: tell its owner and update this page and `server/tests/roadmapRefiner.test.js` in the same change.

# Evaluation notes

The project is evaluated in four configurations. Module 1 supplies the roadmap in each one; the other modules are
switched on or off around it. This page says which Module 1 mode serves which configuration and how to produce
comparable roadmaps.

## Mapping

| Config | System under test | Module 1 mode | Is `refine` called? |
|---|---|---|---|
| **A** | Static roadmap + generic revision | `static` | No |
| **B** | A + RAG doubt solving | `static` (same roadmap as A) | No |
| **C** | Adaptive interview, **no** feedback to the roadmap | `static` (or `llm`) | No. Learner state is written but never read by Module 1 |
| **D** | Full closed loop | `refined` (v2+ of a `static` or `llm` v1) | Yes |

Notes:

- `llm` is not one of the four configurations by itself. It is a roadmap-generation ablation: use it as the v1 of
  C or D if you want to compare an AI-generated baseline with the static baseline.
- B differs from A only outside Module 1, so it deliberately reuses the same static roadmap.
- `refined` is not chosen at creation time. It appears when `POST /api/roadmaps/:id/refine` creates version 2 or
  later (`mode: "refined"`, `refinedFromVersion` set). Version 1 stays stored, so the same learner has a paired
  baseline and treatment.

## Procedure for a paired comparison

1. Create a user (or a fresh learner) and note the `userId`.
2. Create the baseline: `POST /api/roadmaps` with `mode: "static"` (configs A-C) and fixed inputs
   (`goal`/`presetId`, `level`, `hoursPerWeek`, `knownTopicIds`). Static mode is deterministic, so identical inputs
   give identical roadmaps.
3. Write learner state (seed it with `npm run seed:learner -- <userId> --profile struggling --seed run1`, or let the
   real modules write it). The same `--seed` reproduces the same evidence.
4. **Config D only:** `POST /api/roadmaps/:id/refine`. If `changed` is `false` the evidence gave no reason to adjust;
   record that as a valid outcome.
5. Export every version you need with `GET /api/roadmaps/:id/export?version=N` (format `skillpath-roadmap-export`,
   `formatVersion: 1`). Each export holds the nodes, statuses, reasons, `generation` record and
   `refinementReason`.
6. Compare version N with N+1 in the UI ("Versions" tab) or by diffing the exports on `nodeId`.

## What an export lets you measure

All of these can be computed from the export JSON; none is computed by the server.

- **Structure:** node count, total hours, hours per week, week count against the target.
- **Validity:** prerequisite violations (should always be zero; the validator rejects them), unknown topic ids.
- **Refinement effect (D vs C):** number of inserted, skipped, revisit and reordered nodes; whether weak topics gained
  prerequisites or a revisit; whether strong topics were skipped. The diff is also returned by the refine call.
- **Provenance:** `generation.provider`, `generation.usedFallback`, `attempts`, `validationErrors` (how often AI mode
  actually produced the plan rather than falling back), and `promptVersion`.
- **Progress:** done / skipped counts from node `status`.

## Things to report honestly

- Count how many `llm` runs fell back (`usedFallback: true`) and exclude or flag them; a fallback run is a static run.
- Refinement thresholds (`REFINER_CONFIG`: weak 0.4, strong 0.8, uncertainty 0.5, doubts 3, revisit 40% of hours) are
  starting values and were not tuned on real learners. State them with the results.
- Seeded learner state is synthetic. Results from `seed:learner` show that the loop works, not that it helps real
  learners.
- The static baseline ignores `targetWeeks` and runs at the learner's `hoursPerWeek`; compare time-to-finish using
  `totalEstHours / hoursPerWeek`, not the target.

# SkillPath AI — Module 1: Personalized Roadmap Generation

Module 1 of **SkillPath AI**, an adaptive skill-learning and interview-readiness platform. It turns a goal, a level
and the time a learner has into a **schema-validated roadmap stored in MongoDB**, and later **refines** that roadmap
from evidence written by the other modules (doubts, weak topics, competency estimates).

> **Attribution.** Based on [PathFlow](https://github.com/Umeshinduranga/PathFlow) by umesh induranga (MIT).
> The authentication, Express setup and UI shell come from PathFlow; the roadmap engine, data model and
> refinement loop are new. The original `LICENSE` is kept unchanged.

## What it does

- **Topic catalogue** — ~35 DSA topics with prerequisites (a DAG). It is the shared vocabulary for all four modules,
  and it stops the LLM inventing topics.
- **Three generation modes** — `static` (no LLM, deterministic), `llm` (Gemini/OpenAI, validated), `refined`
  (evidence-driven next version). Every version is kept.
- **Honest fallback** — if no LLM key is set, the provider fails, or the output is invalid twice, the roadmap is built
  by the static planner and is labelled `usedFallback: true`. The app never pretends the AI produced it.
- **Validation** — 11 rules (known topics only, prerequisites respected, DAG, node count, hours, time budget...).
  Failures are fed back to the LLM once as exact error strings.
- **Closed-loop refinement** — rule-based: insert missing prerequisites of weak topics, add a short revisit after a
  weak finished topic, skip strong topics, pull doubt-heavy topics earlier. Finished nodes are never touched.
- **UI** — create a roadmap, dependency graph, mark progress, refine, compare versions, export JSON / PNG.

## Architecture

```mermaid
flowchart LR
  subgraph Client [React client]
    UI[RoadmapsPage / Graph / Versions]
  end
  subgraph Server [Express API]
    R[routes/roadmaps.js] --> S[roadmapService]
    S --> P[roadmapPlanner<br/>static baseline]
    S --> L[llmClient<br/>Gemini / OpenAI]
    S --> V[roadmapValidator]
    S --> F[roadmapRefiner<br/>rule based]
    S --> Repo[(roadmapRepository)]
    F --> LS[learnerStateService]
    P --> C[topicCatalogService]
    V --> C
  end
  UI -->|JWT| R
  Repo --> DB[(MongoDB: roadmaps)]
  LS --> DB2[(MongoDB: learnerstates)]
  M[Modules 2-4<br/>doubts, revision, interview] -->|write| DB2
```

Generation flow in `llm` mode: build the static baseline → prompt the LLM with the catalogue → convert and validate →
one corrective retry → otherwise fall back to the baseline. The server owns node ids, titles, order, weeks and
status; the model only chooses topics, descriptions, difficulty, hours and prerequisites.

## Run it locally

Requirements: **Node 22+** and a MongoDB (local or Atlas).

```bash
# 1. server
cd server
cp .env.example .env        # fill in MONGO_URI and JWT_SECRET (min 16 chars)
npm install or npm install -g npm@11.21.3
npm start                   # http://localhost:5000

# 2. client (new terminal)
cd client
npm install
npm start                   # http://localhost:3000 (proxies /api to :5000)
```

The server refuses to start without `MONGO_URI` and `JWT_SECRET`. LLM keys are optional.

### Environment variables (`server/.env`)

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `MONGO_URI` | yes | | MongoDB connection string |
| `JWT_SECRET` | yes | | At least 16 characters; no fallback |
| `PORT` | no | `5000` | API port |
| `NODE_ENV` | no | `development` | `production` hides internal error text |
| `CLIENT_URL` | no | `http://localhost:3000` | CORS origin |
| `LLM_PROVIDER_ORDER` | no | `gemini,openai` | Providers tried in order |
| `LLM_TIMEOUT_MS` | no | `30000` | Per-request timeout |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | no | model `gemini-2.5-flash` | Check current model names in the provider console |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | no | model `gpt-4o-mini` | Check current model names in the provider console |

Client: optional `REACT_APP_API_URL` (empty uses the dev proxy).

## Tests

```bash
cd server && npm test        # node --test, no database or network needed (219 tests)
cd client && npm test        # Jest + Testing Library
npm run smoke                # in server/: end-to-end check against a REAL MongoDB (needs .env)
```

Server tests use an in-memory repository that validates documents with the real Mongoose schema and a scripted
mock LLM. Run `npm run smoke` once against a real database; the Mongo repository code is otherwise covered by
query-shape tests only.

## Seeding learner state (to try refinement)

Other modules will write the learner state; until then seed it:

```bash
cd server
npm run seed:learner -- <userId|email> --profile mixed          # mixed | struggling | strong
npm run seed:learner -- <userId> --weak dsa-arrays --doubts dsa-greedy=4 --dry-run   # preview JSON only
```

Then open a roadmap and press **Refine from my progress**. The contract the other modules must follow is in
[`docs/learnerStateContract.md`](docs/learnerStateContract.md).

## API

All responses use `{ success, data?, error? }`. Everything under `/api` except `/api/auth/register` and
`/api/auth/login` needs `Authorization: Bearer <token>`. `:id` is the `_id` of any version document.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | DB and LLM configuration status (never calls an LLM) |
| POST | `/api/auth/register` · `/api/auth/login` | Create account / sign in |
| GET | `/api/auth/me` | Current user |
| GET | `/api/topics?domain=dsa` | Topic catalogue and goal presets |
| POST | `/api/roadmaps` | Generate (`mode`: `static` or `llm`). `llm` is rate limited (10 / 15 min / user) |
| GET | `/api/roadmaps` | Active version of each roadmap, with progress |
| GET | `/api/roadmaps/:id` | One version in full |
| PATCH | `/api/roadmaps/:id/nodes/:nodeId` | Set node status (active version only) |
| POST | `/api/roadmaps/:id/refine` | Refine from learner state → `{ changed, roadmap, diff }`. Optional `useLlmForWording` |
| GET | `/api/roadmaps/:id/versions` | Metadata of every version |
| GET | `/api/roadmaps/:id/versions/:version` | A specific version |
| GET | `/api/roadmaps/:id/export?version=` | JSON export for evaluation scripts |
| DELETE | `/api/roadmaps/:id` | Delete all versions of this roadmap |
| GET/PATCH | `/api/user/profile` | Profile and roadmap statistics |
| POST | `/api/user/change-password` · DELETE `/api/user/account` | Account management |

Status codes: 400 invalid input · 401 not signed in · 404 not found or not yours · 409 stale version or lost race ·
422 could not produce a valid roadmap / refinement discarded · 429 AI rate limit · 503 database unavailable.

## Evaluation

`static`, `llm` and `refined` map onto the four evaluation configurations (A-D); see
[`docs/evaluationNotes.md`](docs/evaluationNotes.md).

## Layout

```
server/
  config/        env + roadmap limits         data/      topic catalogue, goal presets
  models/        User, roadmap, learnerState  prompts/   versioned prompt templates
  services/      planner, validator, llm client, service, refiner, repositories
  routes/        auth, profile, topics, roadmaps
  scripts/       seedLearnerState, smokeRoadmaps
  tests/         node --test suites
client/src/components/roadmap/   roadmap screens (form, graph, detail, versions)
docs/                            learner state contract, evaluation notes
```

## Known limitations

- Only the DSA catalogue ships. The code is domain-agnostic, but another domain needs its own catalogue and presets.
- The static baseline ignores `targetWeeks`; only the `llm` mode is validated against the time budget.
- A beginner on `interview-advanced` produces more than 25 topics and is rejected with a hint (raise the level or mark
  known topics).
- Refinement thresholds are first guesses, kept in one config object (`REFINER_CONFIG`) so you can tune them.

## License

MIT. See [LICENSE](LICENSE). Original work © umesh induranga (PathFlow).

/**
 * End-to-end smoke test against a RUNNING server and a real MongoDB.
 * The automated tests use an in-memory repository, so this is the check that the real
 * persistence layer works.
 *
 *   1. In one terminal:  npm start            (needs MONGO_URI and JWT_SECRET in .env)
 *   2. In another:       npm run smoke        (BASE_URL=http://localhost:5000 by default)
 *
 * It registers a throw-away user (smoke_<random>), so you may delete that user afterwards.
 * Without LLM keys the "llm" step still passes: it reports the honest static fallback.
 */
const BASE = process.env.BASE_URL || "http://localhost:5000";
const suffix = Math.random().toString(36).slice(2, 10);

let failures = 0;
const check = (ok, label, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? `  ${extra}` : ""}`);
  if (!ok) failures += 1;
};

async function api(method, path, { body, token } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* non-JSON body */
  }
  return { status: res.status, json };
}

try {
  const health = await api("GET", "/health");
  check(health.status === 200 && health.json?.data?.database === "connected", "server up, database connected");
  if (health.status !== 200) throw new Error("Server/database not ready; aborting.");

  const reg = await api("POST", "/api/auth/register", {
    body: { username: `smoke_${suffix}`, email: `smoke_${suffix}@example.com`, password: `Pw-${suffix}-x1`, name: "Smoke Test" },
  });
  check(reg.status === 201 && reg.json?.token, "register throw-away user");
  const token = reg.json.token;

  const topics = await api("GET", "/api/topics?domain=dsa", { token });
  check(topics.status === 200 && topics.json.data.topics.length >= 34, "GET /api/topics", `(${topics.json?.data?.topics?.length} topics)`);

  const body = { goal: "SDE placement", level: "beginner", hoursPerWeek: 10 };
  const created = await api("POST", "/api/roadmaps", { token, body: { ...body, mode: "static" } });
  check(created.status === 201 && created.json.data.nodes.length === 21, "create static roadmap (saved before responding)");
  const rm = created.json.data;

  const llm = await api("POST", "/api/roadmaps", { token, body: { ...body, mode: "llm" } });
  const g = llm.json?.data?.generation;
  check(llm.status === 201, "create AI roadmap", g ? `(provider=${g.provider} model=${g.model || "-"} attempts=${g.attempts} usedFallback=${g.usedFallback})` : "");

  const list = await api("GET", "/api/roadmaps", { token });
  check(list.status === 200 && list.json.data.length === 2, "list shows both roadmaps with progress");

  const firstNode = rm.nodes[0].nodeId;
  const patch = await api("PATCH", `/api/roadmaps/${rm.id}/nodes/${firstNode}`, { token, body: { status: "done" } });
  check(patch.status === 200 && patch.json.data.progress.doneNodes === 1, "mark first node done", `(${patch.json?.data?.progress?.progressPercent}%)`);

  const reread = await api("GET", `/api/roadmaps/${rm.id}`, { token });
  check(reread.json?.data?.nodes?.find((n) => n.nodeId === firstNode)?.status === "done", "status persisted in MongoDB");

  const del = await api("DELETE", `/api/roadmaps/${rm.id}`, { token });
  check(del.status === 200 && del.json.data.deleted === 1, "delete roadmap");
  const gone = await api("GET", `/api/roadmaps/${rm.id}`, { token });
  check(gone.status === 404, "deleted roadmap is gone");

  const other = llm.json?.data?.id;
  if (other) await api("DELETE", `/api/roadmaps/${other}`, { token });
} catch (err) {
  console.error(`ERROR ${err.message}`);
  failures += 1;
}

console.log(failures === 0 ? "\nAll smoke checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);

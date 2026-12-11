// Pure helpers for the roadmap screens (no React, no network) so they are easy to unit test.

export const STATUSES = ['pending', 'in_progress', 'done', 'skipped'];

export const STATUS_LABEL = {
  pending: 'Not started',
  in_progress: 'In progress',
  done: 'Done',
  skipped: 'Skipped',
};

export const STATUS_COLOR = {
  pending: '#475569',
  in_progress: '#d97706',
  done: '#16a34a',
  skipped: '#64748b',
};

/**
 * Layered layout: a node's column is 1 + the deepest of its prerequisites (longest path), so every
 * edge points left to right. Rows inside a column follow roadmap order. Prerequisites that are not
 * in the roadmap (known / dropped topics) are ignored. Cycles cannot occur (the server validates a
 * DAG) but are guarded so a bad document never hangs the page.
 */
export function layoutNodes(nodes, { colWidth = 230, rowHeight = 86, nodeW = 190, nodeH = 56, pad = 20 } = {}) {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const depth = new Map();
  const visiting = new Set();
  const depthOf = (id) => {
    if (depth.has(id)) return depth.get(id);
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const prereqs = (byId.get(id)?.prerequisites ?? []).filter((p) => byId.has(p));
    const d = prereqs.length ? 1 + Math.max(...prereqs.map(depthOf)) : 0;
    visiting.delete(id);
    depth.set(id, d);
    return d;
  };

  const ordered = [...nodes].sort((a, b) => a.order - b.order);
  const rowInCol = new Map();
  const positions = new Map();
  let maxCol = 0;
  let maxRow = 0;
  for (const n of ordered) {
    const col = depthOf(n.nodeId);
    const row = rowInCol.get(col) ?? 0;
    rowInCol.set(col, row + 1);
    positions.set(n.nodeId, { x: pad + col * colWidth, y: pad + row * rowHeight, col, row });
    maxCol = Math.max(maxCol, col);
    maxRow = Math.max(maxRow, row);
  }

  const edges = [];
  for (const n of ordered) {
    for (const p of n.prerequisites ?? []) {
      if (positions.has(p)) edges.push({ from: p, to: n.nodeId });
    }
  }

  return {
    positions,
    edges,
    nodeW,
    nodeH,
    width: pad * 2 + maxCol * colWidth + nodeW,
    height: pad * 2 + maxRow * rowHeight + nodeH,
  };
}

/** Compares two versions of a roadmap by nodeId. */
export function diffVersions(oldNodes = [], newNodes = []) {
  const before = new Map(oldNodes.map((n) => [n.nodeId, n]));
  const after = new Map(newNodes.map((n) => [n.nodeId, n]));

  const added = newNodes.filter((n) => !before.has(n.nodeId));
  const removed = oldNodes.filter((n) => !after.has(n.nodeId));
  const statusChanged = [];
  const moved = [];
  for (const n of newNodes) {
    const prev = before.get(n.nodeId);
    if (!prev) continue;
    if (prev.status !== n.status) statusChanged.push({ node: n, from: prev.status, to: n.status });
    if (prev.week !== n.week || prev.order !== n.order) {
      moved.push({ node: n, fromOrder: prev.order, toOrder: n.order, fromWeek: prev.week, toWeek: n.week });
    }
  }
  return { added, removed, statusChanged, moved, isEmpty: !added.length && !removed.length && !statusChanged.length && !moved.length };
}

/** Plain-English one-liner for the result of a refine call. */
export function describeRefineResult(result) {
  if (!result) return '';
  if (!result.changed) return 'No changes: your learner state gives no reason to adjust this roadmap yet.';
  const reason = result.roadmap?.refinementReason;
  return `Created version ${result.roadmap?.version}${reason ? `: ${reason}` : ''}.`;
}

/** Nodes grouped by week, in order, for the list view. */
export function groupByWeek(nodes) {
  const weeks = new Map();
  for (const n of [...nodes].sort((a, b) => a.order - b.order)) {
    if (!weeks.has(n.week)) weeks.set(n.week, []);
    weeks.get(n.week).push(n);
  }
  return [...weeks].map(([week, items]) => ({
    week,
    nodes: items,
    hours: items.filter((n) => n.status !== 'skipped').reduce((s, n) => s + n.estHours, 0),
  }));
}

export const progressOf = (nodes) => {
  const active = nodes.filter((n) => n.status !== 'skipped');
  const done = active.filter((n) => n.status === 'done').length;
  return active.length ? Math.round((done / active.length) * 100) : 0;
};

/** File name for downloads, safe on every OS. */
export function exportFileName(roadmap, ext) {
  const slug = String(roadmap?.goal ?? 'roadmap')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'roadmap';
  return `skillpath-${slug}-v${roadmap?.version ?? 1}.${ext}`;
}

export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Human description of how a roadmap was produced, including an honest fallback notice. */
export function describeGeneration(roadmap) {
  const g = roadmap?.generation ?? {};
  if (roadmap?.mode === 'static') return { label: 'Static plan', warning: '' };
  if (roadmap?.mode === 'refined') return { label: `Refined (v${roadmap.refinedFromVersion} → v${roadmap.version})`, warning: '' };
  if (g.usedFallback) {
    return {
      label: 'AI mode, static fallback',
      warning: 'The AI could not produce a valid roadmap, so this is the standard static plan.',
    };
  }
  return { label: `AI plan (${g.provider || 'llm'}${g.model ? ` · ${g.model}` : ''})`, warning: '' };
}

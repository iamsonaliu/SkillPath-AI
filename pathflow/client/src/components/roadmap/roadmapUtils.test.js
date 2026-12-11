import {
  layoutNodes, diffVersions, describeRefineResult, groupByWeek, progressOf, exportFileName, describeGeneration,
} from './roadmapUtils';

const n = (nodeId, order, prerequisites = [], over = {}) => ({
  nodeId, topicId: nodeId, title: nodeId, order, week: 1, estHours: 2, difficulty: 'easy',
  prerequisites, status: 'pending', addedBy: 'initial', reason: '', ...over,
});

test('layout: columns follow the longest prerequisite chain and edges point forward', () => {
  const nodes = [n('a', 1), n('b', 2, ['a']), n('c', 3, ['a']), n('d', 4, ['b', 'c']), n('e', 5, ['a', 'd'])];
  const { positions, edges } = layoutNodes(nodes);
  const col = (id) => positions.get(id).col;
  expect([col('a'), col('b'), col('c'), col('d'), col('e')]).toEqual([0, 1, 1, 2, 3]);
  expect(positions.get('b').row).toBe(0);
  expect(positions.get('c').row).toBe(1);
  for (const e of edges) expect(col(e.from)).toBeLessThan(col(e.to));
  expect(edges).toHaveLength(6);
});

test('layout: prerequisites outside the roadmap are ignored; a cycle does not hang', () => {
  const { positions, edges } = layoutNodes([n('a', 1, ['ghost']), n('b', 2, ['c']), n('c', 3, ['b'])]);
  expect(positions.get('a').col).toBe(0);
  expect(edges.some((e) => e.from === 'ghost')).toBe(false);
  expect(positions.size).toBe(3);
});

test('diffVersions finds added, removed, status and position changes', () => {
  const before = [n('a', 1), n('b', 2), n('c', 3)];
  const after = [n('a', 1), n('x', 2, [], { addedBy: 'refinement' }), n('c', 4, [], { status: 'skipped', week: 2 })];
  const d = diffVersions(before, after);
  expect(d.added.map((x) => x.nodeId)).toEqual(['x']);
  expect(d.removed.map((x) => x.nodeId)).toEqual(['b']);
  expect(d.statusChanged.map((x) => [x.node.nodeId, x.from, x.to])).toEqual([['c', 'pending', 'skipped']]);
  expect(d.moved.map((x) => x.node.nodeId)).toEqual(['c']);
  expect(d.isEmpty).toBe(false);
  expect(diffVersions(before, before).isEmpty).toBe(true);
});

test('describeRefineResult covers changed and unchanged', () => {
  expect(describeRefineResult({ changed: false })).toMatch(/No changes/);
  expect(describeRefineResult({ changed: true, roadmap: { version: 2, refinementReason: 'Inserted 1 prerequisite topic' } }))
    .toBe('Created version 2: Inserted 1 prerequisite topic.');
});

test('groupByWeek sums hours without skipped nodes; progressOf ignores skipped', () => {
  const nodes = [n('a', 1, [], { status: 'done' }), n('b', 2, [], { status: 'skipped' }), n('c', 3, [], { week: 2 })];
  expect(groupByWeek(nodes)).toEqual([
    { week: 1, nodes: [nodes[0], nodes[1]], hours: 2 },
    { week: 2, nodes: [nodes[2]], hours: 2 },
  ]);
  expect(progressOf(nodes)).toBe(50);
  expect(progressOf([])).toBe(0);
});

test('exportFileName is filesystem safe', () => {
  expect(exportFileName({ goal: 'SDE / Placement!!', version: 3 }, 'json')).toBe('skillpath-sde-placement-v3.json');
  expect(exportFileName({ goal: '???', version: 1 }, 'png')).toBe('skillpath-roadmap-v1.png');
});

test('describeGeneration is honest about fallbacks', () => {
  expect(describeGeneration({ mode: 'static' }).warning).toBe('');
  expect(describeGeneration({ mode: 'llm', generation: { usedFallback: true } }).warning).toMatch(/could not produce/);
  expect(describeGeneration({ mode: 'llm', generation: { provider: 'gemini', model: 'm' } }).label).toBe('AI plan (gemini · m)');
  expect(describeGeneration({ mode: 'refined', refinedFromVersion: 1, version: 2 }).label).toMatch(/v1 → v2/);
});

import React from 'react';
import { layoutNodes, STATUS_COLOR } from './roadmapUtils';

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Dependency graph drawn as plain SVG (no extra dependency). Skipped nodes are dimmed, nodes added
 * by refinement have a dashed accent border, selection is keyboard accessible.
 */
const RoadmapGraph = React.forwardRef(function RoadmapGraph({ nodes, selectedId, onSelect }, ref) {
  const { positions, edges, nodeW, nodeH, width, height } = layoutNodes(nodes);

  return (
    <div ref={ref} style={{ overflow: 'auto', background: '#0b0716', borderRadius: 12, border: '1px solid rgba(60,26,107,0.5)' }}>
      <svg width={width} height={height} role="group" aria-label="Roadmap dependency graph" style={{ display: 'block' }}>
        <defs>
          <marker id="rm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" fill="#64748b" />
          </marker>
        </defs>
        {edges.map((e) => {
          const a = positions.get(e.from);
          const b = positions.get(e.to);
          const x1 = a.x + nodeW;
          const y1 = a.y + nodeH / 2;
          const x2 = b.x;
          const y2 = b.y + nodeH / 2;
          const mx = (x1 + x2) / 2;
          return <path key={`${e.from}>${e.to}`} d={`M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`} fill="none" stroke="#475569" strokeWidth="1.5" markerEnd="url(#rm-arrow)" />;
        })}
        {nodes.map((n) => {
          const p = positions.get(n.nodeId);
          const selected = n.nodeId === selectedId;
          const refined = n.addedBy === 'refinement';
          return (
            <g
              key={n.nodeId}
              transform={`translate(${p.x},${p.y})`}
              tabIndex={0}
              role="button"
              aria-label={`${n.title}, ${n.status}${refined ? ', added by refinement' : ''}`}
              aria-pressed={selected}
              onClick={() => onSelect?.(n.nodeId)}
              onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onSelect?.(n.nodeId); } }}
              style={{ cursor: 'pointer' }}
            >
              <rect width={nodeW} height={nodeH} rx="10" fill="#1e1b2e" />
              <g opacity={n.status === 'skipped' ? 0.5 : 1}>
              <rect width={nodeW} height={nodeH} rx="10" fill="#1e1b2e" stroke={selected ? '#a78bfa' : refined ? '#22d3ee' : '#334155'} strokeWidth={selected ? 3 : 2} strokeDasharray={refined ? '5 3' : undefined} />
              <rect width="8" height={nodeH} rx="4" fill={STATUS_COLOR[n.status]} />
              <text x="18" y="23" fill="#f1f5f9" fontSize="13" fontWeight="600" textDecoration={n.status === 'skipped' ? 'line-through' : undefined}>{clip(n.title, 24)}</text>
              <text x="18" y="42" fill="#94a3b8" fontSize="11">{`Week ${n.week} · ${n.estHours}h · ${n.difficulty}`}</text>
              </g>
            </g>
          );
        })}
      </svg>
    </div>
  );
});

export default RoadmapGraph;

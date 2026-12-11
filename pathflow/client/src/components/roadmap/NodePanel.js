import React from 'react';
import { STATUSES, STATUS_LABEL, STATUS_COLOR } from './roadmapUtils';
import { card, button, badge } from './ui';

export default function NodePanel({ node, nodes, editable, busy, onStatus }) {
  if (!node) return <div style={card}>Select a topic in the graph to see its details.</div>;
  const names = new Map(nodes.map((n) => [n.nodeId, n.title]));
  return (
    <div style={card} aria-label="Topic details">
      <h3 style={{ marginTop: 0 }}>{node.title}</h3>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
        <span style={badge(STATUS_COLOR[node.status])}>{STATUS_LABEL[node.status]}</span>
        <span style={badge('#7c3aed')}>Week {node.week}</span>
        <span style={badge('#7c3aed')}>{node.estHours}h</span>
        <span style={badge('#7c3aed')}>{node.difficulty}</span>
        {node.addedBy === 'refinement' && <span style={badge('#22d3ee')}>added by refinement</span>}
      </div>
      {node.description && <p>{node.description}</p>}
      {node.reason && <p style={{ color: '#67e8f9' }}><strong>Why:</strong> {node.reason}</p>}
      {node.prerequisites.length > 0 && (
        <p style={{ color: '#94a3b8' }}>Needs: {node.prerequisites.map((id) => names.get(id) ?? id).join(', ')}</p>
      )}
      {editable ? (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {STATUSES.map((s) => (
            <button key={s} type="button" disabled={busy || s === node.status} style={button(s === node.status ? 'secondary' : 'primary', busy || s === node.status)} onClick={() => onStatus(node.nodeId, s)}>
              {STATUS_LABEL[s]}
            </button>
          ))}
        </div>
      ) : (
        <small style={{ color: '#94a3b8' }}>This is an older version, so progress can't be edited here.</small>
      )}
    </div>
  );
}

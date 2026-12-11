import React, { useEffect, useState } from 'react';
import { getVersion } from '../../services/roadmapService';
import { diffVersions, STATUS_LABEL } from './roadmapUtils';
import { card, notice } from './ui';

const Section = ({ title, items, render }) =>
  items.length === 0 ? null : (
    <div style={{ marginTop: 8 }}>
      <strong>{title} ({items.length})</strong>
      <ul style={{ margin: '4px 0 0 1.1rem' }}>{items.map(render)}</ul>
    </div>
  );

/** Side-by-side summary of what changed between two versions of the same roadmap. */
export default function VersionCompare({ roadmapId, versions }) {
  const [fromV, setFromV] = useState(null);
  const [toV, setToV] = useState(null);
  const [state, setState] = useState({ loading: false, error: '', diff: null });

  useEffect(() => {
    if (versions.length >= 2) {
      setFromV(versions[versions.length - 2].version);
      setToV(versions[versions.length - 1].version);
    }
  }, [versions]);

  useEffect(() => {
    if (!fromV || !toV) return undefined;
    let cancelled = false;
    setState({ loading: true, error: '', diff: null });
    Promise.all([getVersion(roadmapId, fromV), getVersion(roadmapId, toV)])
      .then(([a, b]) => !cancelled && setState({ loading: false, error: '', diff: diffVersions(a.nodes, b.nodes), reason: b.refinementReason }))
      .catch((e) => !cancelled && setState({ loading: false, error: e.message, diff: null }));
    return () => { cancelled = true; };
  }, [roadmapId, fromV, toV]);

  if (versions.length < 2) return <div style={card}>Only one version so far. Refine the roadmap to create a second one.</div>;
  const { diff } = state;

  return (
    <div style={card} aria-label="Compare versions">
      <h3 style={{ marginTop: 0 }}>Compare versions</h3>
      <label>From{' '}
        <select value={fromV ?? ''} onChange={(e) => setFromV(Number(e.target.value))}>
          {versions.map((v) => <option key={v.version} value={v.version}>v{v.version} ({v.mode})</option>)}
        </select>
      </label>{' '}
      <label>To{' '}
        <select value={toV ?? ''} onChange={(e) => setToV(Number(e.target.value))}>
          {versions.map((v) => <option key={v.version} value={v.version}>v{v.version} ({v.mode})</option>)}
        </select>
      </label>
      {state.loading && <p>Loading…</p>}
      {state.error && <div role="alert" style={notice('error')}>{state.error}</div>}
      {diff && diff.isEmpty && <p>No differences between these versions.</p>}
      {diff && !diff.isEmpty && (
        <>
          {state.reason && <p style={{ color: '#67e8f9' }}>{state.reason}</p>}
          <Section title="Added" items={diff.added} render={(n) => <li key={n.nodeId}><strong>{n.title}</strong>{n.reason ? `: ${n.reason}` : ''}</li>} />
          <Section title="Removed" items={diff.removed} render={(n) => <li key={n.nodeId}>{n.title}</li>} />
          <Section title="Status changed" items={diff.statusChanged} render={(c) => <li key={c.node.nodeId}><strong>{c.node.title}</strong>: {STATUS_LABEL[c.from]} → {STATUS_LABEL[c.to]}{c.node.reason ? ` (${c.node.reason})` : ''}</li>} />
          <Section title="Moved" items={diff.moved} render={(c) => <li key={c.node.nodeId}>{c.node.title}: step {c.fromOrder} → {c.toOrder}, week {c.fromWeek} → {c.toWeek}</li>} />
        </>
      )}
    </div>
  );
}

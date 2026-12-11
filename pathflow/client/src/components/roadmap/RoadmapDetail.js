import React, { useCallback, useEffect, useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import * as api from '../../services/roadmapService';
import RoadmapGraph from './RoadmapGraph';
import NodePanel from './NodePanel';
import VersionCompare from './VersionCompare';
import { describeGeneration, describeRefineResult, downloadBlob, exportFileName, groupByWeek } from './roadmapUtils';
import { card, button, badge, notice } from './ui';

export default function RoadmapDetail({ id, onBack, onChanged, onDeleted }) {
  const [roadmap, setRoadmap] = useState(null);
  const [versions, setVersions] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState(null); // { kind, text, diff? }
  const [busy, setBusy] = useState(false);
  const [wording, setWording] = useState(false);
  const [tab, setTab] = useState('graph');
  const graphRef = useRef(null);

  const load = useCallback(async (roadmapId) => {
    setError('');
    try {
      const [r, v] = await Promise.all([api.getRoadmap(roadmapId), api.listVersions(roadmapId)]);
      setRoadmap(r);
      setVersions(v);
      return r;
    } catch (e) {
      setError(e.message);
      return null;
    }
  }, []);

  // Reload when the route id changes, but keep the refine message and skip the reload when we
  // already hold that version (after a refine the page navigates to the new version's id).
  const loadedId = useRef(null);
  useEffect(() => {
    if (loadedId.current === id) return;
    loadedId.current = id;
    setRoadmap(null); setSelectedId(null); load(id);
  }, [id, load]);
  useEffect(() => { if (roadmap) loadedId.current = roadmap.id; }, [roadmap]);

  if (error && !roadmap) {
    return <div style={card}><div role="alert" style={notice('error')}>{error}</div><button style={button('secondary')} onClick={onBack}>Back</button></div>;
  }
  if (!roadmap) return <div style={card}>Loading roadmap…</div>;

  const gen = describeGeneration(roadmap);
  const selected = roadmap.nodes.find((n) => n.nodeId === selectedId) ?? null;
  const latest = versions.find((v) => v.isActive);

  const guard = async (fn) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const changeStatus = (nodeId, status) => guard(async () => {
    await api.setNodeStatus(roadmap.id, nodeId, status);
    await load(roadmap.id);
    onChanged?.();
  });

  const refine = () => guard(async () => {
    const result = await api.refineRoadmap(roadmap.id, { useLlmForWording: wording });
    setMessage({ kind: result.changed ? 'ok' : 'warn', text: describeRefineResult(result), diff: result.changed ? result.diff : null });
    if (result.changed) {
      setSelectedId(null);
      await load(result.roadmap.id);
      onChanged?.(result.roadmap.id);
    }
  });

  const remove = () => {
    if (!window.confirm('Delete this roadmap and all of its versions?')) return;
    guard(async () => { await api.deleteRoadmap(roadmap.id); onDeleted?.(); });
  };

  const exportJson = () => guard(async () => {
    const data = await api.exportRoadmap(roadmap.id, roadmap.version);
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), exportFileName(roadmap, 'json'));
  });

  const exportPng = () => guard(async () => {
    if (tab !== 'graph' || !graphRef.current) throw new Error('Switch to the Graph tab to export an image.');
    const el = graphRef.current;
    const svg = el.querySelector('svg');
    const dataUrl = await toPng(el, { backgroundColor: '#0b0716', pixelRatio: 2, width: svg.scrollWidth, height: svg.scrollHeight, style: { overflow: 'visible' } });
    const blob = await (await fetch(dataUrl)).blob();
    downloadBlob(blob, exportFileName(roadmap, 'png'));
  });

  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      <div style={card}>
        <button style={button('secondary')} onClick={onBack}>← All roadmaps</button>
        <h2 style={{ margin: '0.75rem 0 0.25rem' }}>{roadmap.goal}</h2>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <span style={badge('#7c3aed')}>{roadmap.level}</span>
          <span style={badge('#7c3aed')}>v{roadmap.version}{roadmap.isActive ? ' (latest)' : ' (older)'}</span>
          <span style={badge('#22d3ee')}>{gen.label}</span>
          <span style={badge('#16a34a')}>{roadmap.progress.progressPercent}% done</span>
          <span style={badge('#7c3aed')}>{roadmap.totalEstHours}h · {roadmap.hoursPerWeek}h/week</span>
        </div>
        {gen.warning && <div role="status" style={notice('warn')}>{gen.warning}{roadmap.generation.validationErrors?.length ? ` Reason: ${roadmap.generation.validationErrors[0]}` : ''}</div>}
        {roadmap.refinementReason && !message && <div style={notice('ok')}>{roadmap.refinementReason}</div>}
        {error && <div role="alert" style={notice('error')}>{error}</div>}
        {message && (
          <div role="status" style={notice(message.kind)}>
            {message.text}
            {message.diff && (
              <ul style={{ margin: '4px 0 0 1.1rem' }}>
                {message.diff.inserted.length > 0 && <li>Inserted: {message.diff.inserted.length}</li>}
                {message.diff.skipped.length > 0 && <li>Skipped: {message.diff.skipped.length}</li>}
                {message.diff.reordered.length > 0 && <li>Moved earlier: {message.diff.reordered.length}</li>}
                {message.diff.revisits.length > 0 && <li>Revisits: {message.diff.revisits.length}</li>}
              </ul>
            )}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
          <button style={button('primary', busy || !roadmap.isActive)} disabled={busy || !roadmap.isActive} onClick={refine}>Refine from my progress</button>
          <label style={{ fontSize: '0.85rem' }}><input type="checkbox" checked={wording} onChange={(e) => setWording(e.target.checked)} /> Use AI to reword new topics</label>
          <span style={{ flex: 1 }} />
          <button style={button('secondary', busy)} disabled={busy} onClick={exportJson}>Export JSON</button>
          <button style={button('secondary', busy)} disabled={busy} onClick={exportPng}>Export PNG</button>
          <button style={button('danger', busy)} disabled={busy} onClick={remove}>Delete</button>
        </div>
        {!roadmap.isActive && latest && (
          <div style={notice('warn')}>You are viewing an older version. <button style={button('secondary')} onClick={() => { setSelectedId(null); load(latest.id); }}>Go to latest</button></div>
        )}
      </div>

      <div style={{ display: 'flex', gap: 6 }}>
        {[['graph', 'Graph'], ['weeks', 'By week'], ['versions', `Versions (${versions.length})`]].map(([key, text]) => (
          <button key={key} role="tab" aria-selected={tab === key} style={button(tab === key ? 'primary' : 'secondary')} onClick={() => setTab(key)}>{text}</button>
        ))}
      </div>

      {tab === 'graph' && (
        <>
          <RoadmapGraph ref={graphRef} nodes={roadmap.nodes} selectedId={selectedId} onSelect={setSelectedId} />
          <NodePanel node={selected} nodes={roadmap.nodes} editable={roadmap.isActive} busy={busy} onStatus={changeStatus} />
        </>
      )}

      {tab === 'weeks' && groupByWeek(roadmap.nodes).map((w) => (
        <div key={w.week} style={card}>
          <strong>Week {w.week}</strong> <small>({Math.round(w.hours * 10) / 10}h)</small>
          <ul style={{ margin: '6px 0 0 1.1rem' }}>
            {w.nodes.map((n) => (
              <li key={n.nodeId} style={{ opacity: n.status === 'skipped' ? 0.55 : 1 }}>
                {n.title} <small>({n.status.replace('_', ' ')})</small>{n.reason ? <small style={{ color: '#67e8f9' }}> — {n.reason}</small> : null}
              </li>
            ))}
          </ul>
        </div>
      ))}

      {tab === 'versions' && (
        <>
          <div style={card}>
            <h3 style={{ marginTop: 0 }}>Versions</h3>
            <ul style={{ margin: '0 0 0 1.1rem' }}>
              {versions.map((v) => (
                <li key={v.id}>
                  <button style={{ ...button('secondary'), padding: '0.1rem 0.5rem' }} onClick={() => { setSelectedId(null); load(v.id); setTab('graph'); }}>v{v.version}</button>{' '}
                  {v.mode}{v.isActive ? ' (latest)' : ''} · {v.counts.totalNodes} topics{v.refinementReason ? ` · ${v.refinementReason}` : ''}
                </li>
              ))}
            </ul>
          </div>
          <VersionCompare roadmapId={roadmap.id} versions={versions} />
        </>
      )}
    </div>
  );
}

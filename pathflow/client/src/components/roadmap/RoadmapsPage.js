import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import * as api from '../../services/roadmapService';
import RoadmapForm from './RoadmapForm';
import RoadmapDetail from './RoadmapDetail';
import { describeGeneration } from './roadmapUtils';
import { card, button, badge, notice } from './ui';

export default function RoadmapsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try { setItems(await api.listRoadmaps()); setError(''); } catch (e) { setError(e.message); setItems([]); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const create = async (input) => {
    setBusy(true); setError('');
    try {
      const created = await api.createRoadmap(input);
      setCreating(false);
      await refresh();
      navigate(`/roadmaps/${created.id}`);
    } catch (e) {
      setError(e.message);
    } finally { setBusy(false); }
  };

  if (id) {
    return (
      <div style={{ maxWidth: 1200, margin: '0 auto', padding: '0 1rem 2rem' }}>
        <RoadmapDetail
          id={id}
          onBack={() => navigate('/roadmaps')}
          onChanged={(newId) => { refresh(); if (newId && newId !== id) navigate(`/roadmaps/${newId}`, { replace: true }); }}
          onDeleted={() => { refresh(); navigate('/roadmaps'); }}
        />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1000, margin: '0 auto', padding: '0 1rem 2rem', color: '#e5e7eb' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 style={{ margin: 0 }}>My roadmaps</h1>
        <button style={button('primary')} onClick={() => setCreating((c) => !c)}>{creating ? 'Cancel' : '+ New roadmap'}</button>
      </div>
      {error && <div role="alert" style={notice('error')}>{error}</div>}
      {creating && <div style={{ marginTop: '1rem' }}><RoadmapForm onSubmit={create} busy={busy} /></div>}

      {items === null && <p>Loading…</p>}
      {items && items.length === 0 && !creating && <p>No roadmaps yet. Create your first one.</p>}
      <div style={{ display: 'grid', gap: '0.75rem', marginTop: '1rem' }}>
        {(items ?? []).map((r) => {
          const gen = describeGeneration(r);
          return (
            <button key={r.id} onClick={() => navigate(`/roadmaps/${r.id}`)} style={{ ...card, textAlign: 'left', cursor: 'pointer', font: 'inherit' }}>
              <strong>{r.goal}</strong>{' '}
              <span style={badge('#7c3aed')}>{r.level}</span>{' '}
              <span style={badge('#22d3ee')}>{gen.label}</span>{' '}
              <span style={badge('#7c3aed')}>v{r.version}</span>
              <div style={{ color: '#94a3b8', marginTop: 4 }}>
                {r.progress.progressPercent}% done · {r.progress.doneNodes}/{r.progress.totalNodes} topics · {r.totalEstHours}h
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

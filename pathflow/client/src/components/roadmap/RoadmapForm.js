import React, { useEffect, useMemo, useState } from 'react';
import { getTopics } from '../../services/roadmapService';
import { card, input, label, button, notice } from './ui';

const LEVELS = ['beginner', 'intermediate', 'advanced'];

export default function RoadmapForm({ onSubmit, busy }) {
  const [catalog, setCatalog] = useState({ topics: [], presets: [] });
  const [loadError, setLoadError] = useState('');
  const [presetId, setPresetId] = useState('placement-core');
  const [level, setLevel] = useState('beginner');
  const [hoursPerWeek, setHoursPerWeek] = useState(10);
  const [targetWeeks, setTargetWeeks] = useState('');
  const [mode, setMode] = useState('static');
  const [known, setKnown] = useState([]);
  const [showKnown, setShowKnown] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getTopics('dsa')
      .then((data) => {
        if (cancelled) return;
        const presets = Array.isArray(data.goalPresets) ? data.goalPresets : data.goalPresets?.presets ?? [];
        setCatalog({ topics: data.topics ?? [], presets });
        if (presets.length && !presets.some((p) => p.presetId === 'placement-core')) setPresetId(presets[0].presetId);
      })
      .catch((e) => !cancelled && setLoadError(e.message));
    return () => { cancelled = true; };
  }, []);

  const preset = useMemo(() => catalog.presets.find((p) => p.presetId === presetId), [catalog, presetId]);
  const presetTopics = useMemo(() => {
    const wanted = new Set(preset?.topicIds ?? []);
    return catalog.topics.filter((t) => wanted.has(t.topicId));
  }, [catalog, preset]);

  const toggle = (id) => setKnown((k) => (k.includes(id) ? k.filter((x) => x !== id) : [...k, id]));

  const submit = (e) => {
    e.preventDefault();
    onSubmit({
      domain: 'dsa',
      goal: preset?.goal ?? 'DSA',
      presetId,
      level,
      hoursPerWeek: Number(hoursPerWeek),
      ...(targetWeeks ? { targetWeeks: Number(targetWeeks) } : {}),
      knownTopicIds: known.filter((id) => presetTopics.some((t) => t.topicId === id)),
      mode,
    });
  };

  return (
    <form onSubmit={submit} style={card} aria-label="Create roadmap">
      <h2 style={{ marginTop: 0 }}>New roadmap</h2>
      {loadError && <div role="alert" style={notice('error')}>Could not load topics: {loadError}</div>}

      <label style={label} htmlFor="rm-preset">Goal</label>
      <select id="rm-preset" style={input} value={presetId} onChange={(e) => { setPresetId(e.target.value); setKnown([]); }}>
        {catalog.presets.map((p) => <option key={p.presetId} value={p.presetId}>{p.label}</option>)}
      </select>
      {preset?.description && <small style={{ color: '#94a3b8' }}>{preset.description}</small>}

      <label style={label} htmlFor="rm-level">Your level</label>
      <select id="rm-level" style={input} value={level} onChange={(e) => setLevel(e.target.value)}>
        {LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
      </select>

      <div style={{ display: 'flex', gap: '1rem' }}>
        <div style={{ flex: 1 }}>
          <label style={label} htmlFor="rm-hours">Hours per week</label>
          <input id="rm-hours" style={input} type="number" min="1" max="60" required value={hoursPerWeek} onChange={(e) => setHoursPerWeek(e.target.value)} />
        </div>
        <div style={{ flex: 1 }}>
          <label style={label} htmlFor="rm-weeks">Target weeks (optional)</label>
          <input id="rm-weeks" style={input} type="number" min="1" max="52" value={targetWeeks} onChange={(e) => setTargetWeeks(e.target.value)} />
        </div>
      </div>

      <label style={label} htmlFor="rm-mode">How to build it</label>
      <select id="rm-mode" style={input} value={mode} onChange={(e) => setMode(e.target.value)}>
        <option value="static">Static plan (instant, no AI)</option>
        <option value="llm">AI plan (falls back to static if the AI is unavailable)</option>
      </select>

      <div style={{ marginTop: '0.75rem' }}>
        <button type="button" style={button('secondary')} onClick={() => setShowKnown((s) => !s)}>
          {showKnown ? 'Hide' : 'Mark topics I already know'} {known.length ? `(${known.length})` : ''}
        </button>
        {showKnown && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(210px,1fr))', gap: 4, marginTop: 8 }}>
            {presetTopics.map((t) => (
              <label key={t.topicId} style={{ fontSize: '0.85rem' }}>
                <input type="checkbox" checked={known.includes(t.topicId)} onChange={() => toggle(t.topicId)} /> {t.name}
              </label>
            ))}
          </div>
        )}
      </div>

      <div style={{ marginTop: '1rem' }}>
        <button type="submit" style={button('primary', busy)} disabled={busy || !preset}>
          {busy ? 'Building…' : 'Create roadmap'}
        </button>
      </div>
    </form>
  );
}

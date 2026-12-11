// Shared inline styles so the roadmap screens match the app's dark theme without touching App.js.
export const card = {
  background: 'rgba(15, 10, 31, 0.85)',
  border: '1px solid rgba(60,26,107,0.5)',
  borderRadius: 12,
  padding: '1rem 1.25rem',
  color: '#e5e7eb',
};
export const input = {
  width: '100%', boxSizing: 'border-box', padding: '0.5rem 0.65rem', borderRadius: 8,
  border: '1px solid rgba(148,163,184,0.4)', background: 'rgba(0,0,0,0.4)', color: 'white', font: 'inherit',
};
export const label = { display: 'block', fontSize: '0.85rem', margin: '0.75rem 0 0.25rem', color: '#cbd5e1' };
export const button = (kind = 'primary', disabled = false) => ({
  padding: '0.5rem 1rem', borderRadius: 8, font: 'inherit', fontWeight: 600,
  cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.6 : 1,
  border: kind === 'danger' ? '1px solid #dc2626' : '1px solid rgba(124,58,237,0.7)',
  background: kind === 'primary' ? '#6d28d9' : kind === 'danger' ? 'rgba(220,38,38,0.15)' : 'transparent',
  color: kind === 'danger' ? '#fca5a5' : 'white',
});
export const badge = (color) => ({
  display: 'inline-block', padding: '0.1rem 0.5rem', borderRadius: 999, fontSize: '0.75rem',
  background: `${color}33`, border: `1px solid ${color}`, color: 'white',
});
export const notice = (kind) => ({
  padding: '0.6rem 0.9rem', borderRadius: 8, margin: '0.75rem 0', fontSize: '0.9rem',
  background: kind === 'error' ? 'rgba(220,38,38,0.15)' : kind === 'warn' ? 'rgba(217,119,6,0.15)' : 'rgba(22,163,74,0.15)',
  border: `1px solid ${kind === 'error' ? '#dc2626' : kind === 'warn' ? '#d97706' : '#16a34a'}`,
  color: '#f1f5f9',
});

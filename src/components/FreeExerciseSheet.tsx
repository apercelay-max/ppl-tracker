import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { EXERCISE_CATALOG } from '../data/exercisesCatalog';
import { normalize } from '../utils/catalogMatch';
import { FREE_REST_CHOICES, formatRest, type FreePick } from '../utils/freeSession';
import { IconClose, IconSearch } from './Icons';
import { useSheetBack } from './ExerciseInfoSheet';

const MAX_RESULTS = 40;

export const RestChips: React.FC<{ value: number; onChange: (s: number) => void }> = ({ value, onChange }) => (
  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
    {FREE_REST_CHOICES.map((s) => (
      <button key={s} onClick={() => onChange(s)} aria-pressed={value === s} style={value === s ? chipOn : chip}>
        {formatRest(s)}
      </button>
    ))}
  </div>
);

interface Props {
  rest: number;
  onRestChange: (s: number) => void;
  onPick: (pick: FreePick, sets: number) => void;
  onClose: () => void;
}

export const FreeExerciseSheet: React.FC<Props> = ({ rest, onRestChange, onPick, onClose }) => {
  useSheetBack(onClose);
  const [query, setQuery] = useState('');
  const [sets, setSets] = useState(3);
  const typed = query.trim();
  const q = normalize(typed);

  const results = useMemo(() => EXERCISE_CATALOG
    .filter((ex) => (q === '' ? ex.essential : normalize(`${ex.name} ${ex.nameEn} ${ex.group}`).includes(q)))
    .slice(0, MAX_RESULTS), [q]);
  const exactMatch = results.some((ex) => normalize(ex.name) === q);

  return createPortal(
    <div style={overlay} onClick={onClose}>
      <div style={sheet} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Ajouter un exercice">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <p style={{ color: 'var(--text-primary)', fontSize: 17, fontWeight: 800 }}>Quel exercice ?</p>
          <button onClick={onClose} aria-label="Fermer" style={iconBtn}><IconClose size={16} /></button>
        </div>
        <div style={searchBox}>
          <IconSearch size={16} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chercher ou taper un nom" aria-label="Nom de l'exercice" style={input} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={label}>Séries</span>
          <button onClick={() => setSets((n) => Math.max(1, n - 1))} aria-label="Une série de moins" style={iconBtn}>−</button>
          <span style={{ color: 'var(--text-primary)', fontWeight: 800, minWidth: 16, textAlign: 'center' }}>{sets}</span>
          <button onClick={() => setSets((n) => Math.min(10, n + 1))} aria-label="Une série de plus" style={iconBtn}>+</button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={label}>Repos entre les séries</span>
          <RestChips value={rest} onChange={onRestChange} />
        </div>
        <div style={list}>
          {typed !== '' && !exactMatch && (
            <button style={{ ...row, color: 'var(--brand-1)' }} onClick={() => onPick({ name: typed }, sets)}>
              Ajouter « {typed} »
            </button>
          )}
          {results.map((ex) => (
            <button key={ex.id} style={row} onClick={() => onPick({ catalog: ex }, sets)}>
              <span>{ex.name}</span>
              <span style={{ color: 'var(--text-dim)', fontSize: 12, fontWeight: 500 }}>{ex.group}</span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
};

const overlay: React.CSSProperties = { position: 'fixed', inset: 0, zIndex: 300, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' };
const sheet: React.CSSProperties = { width: '100%', maxWidth: 480, height: '88dvh', background: 'var(--bg-card)', borderRadius: '20px 20px 0 0', border: '1px solid var(--border-subtle)', padding: '18px 16px calc(16px + env(safe-area-inset-bottom))', display: 'flex', flexDirection: 'column', gap: 12 };
const searchBox: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, background: 'var(--bg-elevated)', borderRadius: 12, padding: '0 12px', color: 'var(--text-dim)' };
const input: React.CSSProperties = { flex: 1, minWidth: 0, background: 'transparent', border: 'none', outline: 'none', color: 'var(--text-primary)', fontSize: 16, padding: '12px 0' };
const label: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 13, fontWeight: 600 };
const list: React.CSSProperties = { flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 };
const row: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, textAlign: 'left', background: 'var(--bg-elevated)', border: 'none', borderRadius: 12, padding: '12px 14px', color: 'var(--text-primary)', fontSize: 14, fontWeight: 700, cursor: 'pointer', flexShrink: 0 };
const iconBtn: React.CSSProperties = { width: 32, height: 32, borderRadius: 16, border: 'none', background: 'var(--bg-elevated)', color: 'var(--text-primary)', fontSize: 18, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' };
const chip: React.CSSProperties = { padding: '8px 14px', borderRadius: 20, border: '1px solid var(--border-subtle)', background: 'transparent', color: 'var(--text-muted)', fontSize: 13, fontWeight: 700, cursor: 'pointer' };
const chipOn: React.CSSProperties = { ...chip, background: 'var(--brand-1)', border: '1px solid var(--brand-1)', color: '#fff' };

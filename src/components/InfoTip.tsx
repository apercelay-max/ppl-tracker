import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { GLOSSARY } from '../data/glossary';
import { useWorkoutStore } from '../store/workoutStore';

// Petit « ? » qui ouvre une définition en langage simple. Pas de
// window.alert : une feuille en bas d'écran, fermable d'un tap.
export const InfoTip: React.FC<{ term: keyof typeof GLOSSARY | string; size?: number }> = ({ term, size = 15 }) => {
  const [open, setOpen] = useState(false);
  const uiStyle = useWorkoutStore((s) => s.uiStyle);
  const entry = GLOSSARY[term];

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  if (!entry) return null;
  // Hors de l'écran, les couleurs des styles ne sont plus héritées : on les repose ici.
  const tokens = uiStyle === 'classique' ? undefined
    : uiStyle === 'sport' ? 'sv2-tokens ui-sport'
    : uiStyle === 'epure' ? 'sv2-tokens ui-epure'
    : 'sv2-tokens';
  return (
    <>
      <button
        type="button"
        aria-label={`Que veut dire ${entry.title} ?`}
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}
        style={{
          position: 'relative',
          width: size, height: size, borderRadius: '50%', marginLeft: 6, flexShrink: 0,
          border: '1px solid var(--border-strong)', background: 'var(--bg-elevated)',
          color: 'var(--text-muted)', fontSize: size * 0.65, fontWeight: 800, lineHeight: 1,
          cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          verticalAlign: 'middle', padding: 0,
        }}
      >
        ?
        {/* Zone tactile plus large que le rond visible. */}
        <span aria-hidden="true" style={{ position: 'absolute', inset: -12 }} />
      </button>
      {/* Dans document.body : sinon la barre d'onglets passe devant, et l'en-tête de séance qui s'efface emporte la fiche. */}
      {open && createPortal(
        <div className={tokens}>
          <div
            onClick={(e) => { e.stopPropagation(); setOpen(false); }}
            style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={entry.title}
              onClick={(e) => e.stopPropagation()}
              style={{ width: '100%', maxWidth: 440, maxHeight: '85dvh', overflowY: 'auto', textAlign: 'left', background: uiStyle === 'classique' ? 'var(--bg-surface-solid)' : 'var(--bg-surface)', borderRadius: '22px 22px 0 0', padding: '20px 18px calc(18px + env(safe-area-inset-bottom))' }}
            >
              <p style={{ color: 'var(--text-primary)', fontSize: 16, fontWeight: 800, marginBottom: 8 }}>{entry.title}</p>
              <p style={{ color: 'var(--text-muted)', fontSize: 13.5, lineHeight: '20px', marginBottom: 16 }}>{entry.text}</p>
              <button
                autoFocus
                onClick={() => setOpen(false)}
                style={{ width: '100%', padding: '12px 10px', borderRadius: 12, fontSize: 14, fontWeight: 700, cursor: 'pointer', background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', color: 'var(--text-primary)' }}
              >J'ai compris</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
};

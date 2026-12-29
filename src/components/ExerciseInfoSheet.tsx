import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Exercise } from '../data/types';
import { useWorkoutStore } from '../store/workoutStore';
import { noteKeyFor } from '../utils/training';
import { useDialog } from '../hooks/useDialog';
import { useSheetExit } from '../hooks/useSheetExit';
import { ExerciseGuide } from './ExerciseGuide';
import { ExerciseHistoryView } from './ExerciseHistoryView';

// Même limite que le store (setExerciseNote).
const NOTE_MAX = 300;

// ─── Retour du téléphone ───────────────────────────────────────────────────
// Pendant la séance, le « retour » du téléphone quitte l'écran. Une fenêtre ouverte
// ajoute donc sa propre entrée dans l'historique du navigateur, et le premier retour
// ne ferme qu'elle. App.tsx (useBackNavigation) ne voit pas passer ces retours-là.
const layers: { onBack: () => void }[] = [];
let spareEntries = 0;     // entrées de fenêtres déjà fermées, à retirer
let rewinding = false;    // retour demandé par nous : à ignorer

window.addEventListener('popstate', (e) => {
  if (rewinding) { rewinding = false; e.stopImmediatePropagation(); return; }
  const top = layers.pop();
  if (!top) return;
  e.stopImmediatePropagation();
  top.onBack();
}, true);

const dropSpareEntries = () => {
  if (spareEntries === 0) return;
  rewinding = true;
  window.history.go(-spareEntries);
  spareEntries = 0;
};

/** Le bouton ou le geste « retour » ferme cette fenêtre au lieu de quitter la séance. */
export const useSheetBack = (onBack: () => void) => {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  useEffect(() => {
    const layer = { onBack: () => onBackRef.current() };
    layers.push(layer);
    // Une fenêtre vient de se fermer (ou le double montage de React en développement) :
    // on reprend son entrée plutôt que d'en empiler une autre.
    if (spareEntries > 0) spareEntries--;
    else window.history.pushState(window.history.state, '');
    return () => {
      const i = layers.indexOf(layer);
      if (i === -1) return; // fermée par le retour : son entrée est déjà partie
      layers.splice(i, 1);
      spareEntries++;
      window.setTimeout(dropSpareEntries, 0);
    };
  }, []);
};

interface ExerciseInfoSheetProps {
  exercise: Exercise;
  /** Nom de l'exercice réellement fait, s'il en remplace un autre aujourd'hui. */
  replacementName?: string;
  onClose: () => void;
}

/**
 * Fiche d'un exercice, ouverte en touchant son nom pendant la séance : ma note, ce que
 * j'ai fait les dernières fois, comment le faire. Posée par-dessus l'écran, elle ne
 * touche ni au repos ni à la saisie en cours.
 */
export const ExerciseInfoSheet: React.FC<ExerciseInfoSheetProps> = ({ exercise, replacementName, onClose }) => {
  const { closing, close } = useSheetExit(onClose);
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, close);
  useSheetBack(close);

  const uiStyle = useWorkoutStore((s) => s.uiStyle);
  const name = replacementName ?? exercise.name;
  const key = noteKeyFor(exercise.id, replacementName);

  const [note, setNote] = useState(() => useWorkoutStore.getState().exerciseNotes[key] ?? '');
  const noteRef = useRef(note);
  noteRef.current = note;
  const save = () => {
    const st = useWorkoutStore.getState();
    if (noteRef.current.trim() !== (st.exerciseNotes[key] ?? '')) st.setExerciseNote(key, noteRef.current);
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  // Fermer la fiche ou quitter l'appli ne fait pas toujours sortir du champ : sans
  // ça, la dernière phrase tapée serait perdue.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') saveRef.current(); };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      saveRef.current();
    };
  }, []);

  // Hors de l'écran de séance, les couleurs des styles ne sont plus héritées.
  const tokens = uiStyle === 'classique' ? undefined
    : uiStyle === 'sport' ? 'sv2-tokens ui-sport'
    : uiStyle === 'epure' ? 'sv2-tokens ui-epure'
    : 'sv2-tokens';

  return createPortal(
    <div className={tokens}>
      {/* Un clic remonte aussi vers la carte d'où vient la fiche : on l'arrête ici. */}
      <div className={`m-backdrop${closing ? ' is-closing' : ''}`} style={backdrop}
        onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) close(); }}>
        <div ref={ref} className={`m-sheet${closing ? ' is-closing' : ''}`} role="dialog" aria-modal="true" aria-label={`Fiche : ${name}`}
          style={{ ...sheet, background: uiStyle === 'classique' ? 'var(--bg-surface-solid)' : 'var(--bg-surface)' }}>
          <div style={head}>
            <h2 style={title}>{name}</h2>
            <button type="button" onClick={close} style={closeBtn} aria-label="Fermer la fiche">✕</button>
          </div>

          <div style={scroll}>
            <section style={section}>
              <h3 style={sectionTitle}><label htmlFor="exercise-note">Ma note</label></h3>
              <textarea id="exercise-note" value={note} maxLength={NOTE_MAX} rows={3}
                onChange={(e) => setNote(e.target.value)} onBlur={save}
                placeholder="Réglage du siège, prise, sensations…" style={noteField} />
              <p style={hint}>
                Gardée pour les prochaines fois.{note.length >= NOTE_MAX - 50 ? ` ${note.length}/${NOTE_MAX}` : ''}
              </p>
            </section>

            <section style={section}>
              <h3 style={sectionTitle}>Historique</h3>
              <ExerciseHistoryView exercise={{ id: key, name }} showChart />
            </section>

            <section style={section}>
              <h3 style={sectionTitle}>Comment faire ?</h3>
              <ExerciseGuide exerciseId={exercise.id} name={name} />
            </section>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};

/** Nom de l'exercice sur sa carte : le toucher ouvre la fiche. */
export const ExerciseNameButton: React.FC<{ exercise: Exercise; children: React.ReactNode }> = ({ exercise, children }) => {
  const [open, setOpen] = useState(false);
  const replacementName = useReplacementName(exercise.id);
  return (
    <>
      <button type="button" className="ex-info-link" aria-haspopup="dialog" aria-label={`${exercise.name}, ouvrir la fiche`} onClick={() => setOpen(true)}>
        {children}
        <span aria-hidden="true" style={{ whiteSpace: 'nowrap' }}>Fiche ›</span>
      </button>
      {open && <ExerciseInfoSheet exercise={exercise} replacementName={replacementName} onClose={() => setOpen(false)} />}
    </>
  );
};

/** Nom du mouvement qui remplace cet exercice dans la séance en cours, s'il y en a un. */
export const useReplacementName = (exerciseId: string): string | undefined =>
  useWorkoutStore((s) => (s.session && !s.session.isComplete ? s.session.exerciseNameOverrides?.[exerciseId] || undefined : undefined));

/** « Ma note : … », seulement s'il y en a une. */
export const ExerciseNoteLine: React.FC<{ exerciseId: string }> = ({ exerciseId }) => {
  const key = noteKeyFor(exerciseId, useReplacementName(exerciseId));
  const note = useWorkoutStore((s) => s.exerciseNotes[key]);
  return note ? <p className="ex-note-line">Ma note : {note}</p> : null;
};

const backdrop: React.CSSProperties = {
  position: 'fixed', inset: 0, zIndex: 300, background: 'rgba(0,0,0,0.6)',
  display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
};
const sheet: React.CSSProperties = {
  width: '100%', maxWidth: 520, maxHeight: '88dvh', display: 'flex', flexDirection: 'column',
  borderRadius: '22px 22px 0 0', border: '1px solid var(--border-strong)', borderBottom: 'none',
};
const head: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '14px 12px 10px 18px',
};
const title: React.CSSProperties = { margin: 0, color: 'var(--text-primary)', fontSize: 18, fontWeight: 800, lineHeight: 1.25, overflowWrap: 'anywhere', minWidth: 0 };
const closeBtn: React.CSSProperties = {
  width: 44, height: 44, flexShrink: 0, borderRadius: 22, background: 'var(--bg-elevated)',
  border: '1px solid var(--border-strong)', color: 'var(--text-secondary)', fontSize: 16, cursor: 'pointer',
};
const scroll: React.CSSProperties = {
  flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', WebkitOverflowScrolling: 'touch',
  padding: '4px 18px calc(18px + env(safe-area-inset-bottom))',
};
const section: React.CSSProperties = { marginBottom: 24 };
const sectionTitle: React.CSSProperties = { margin: '0 0 10px', color: 'var(--text-primary)', fontSize: 15, fontWeight: 800 };
// 16 px : en dessous, l'iPhone zoome tout seul sur le champ.
const noteField: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box', resize: 'vertical', minHeight: 76, padding: '10px 12px', borderRadius: 12,
  background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', color: 'var(--text-primary)',
  fontSize: 16, lineHeight: '22px', fontFamily: 'inherit',
};
const hint: React.CSSProperties = { margin: '4px 0 0', color: 'var(--text-muted)', fontSize: 12 };

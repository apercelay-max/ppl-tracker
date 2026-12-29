import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useWorkoutStore } from '../store/workoutStore';
import type { ExerciseProgress, HistoryEntry, SetEntry } from '../data/types';
import { useDialog } from '../hooks/useDialog';
import { useSheetExit } from '../hooks/useSheetExit';
import { cleanRepsInput, cleanWeightInput, formatWeightForDisplay, isPerformedSet, isTimedTarget, isValidSetInput, isWarmupSet, parseWeightInputToKg, weightUnitLabel } from '../utils/weight';
import { exerciseInEntry } from './ExerciseHistoryView';
import { durationUnit, weightPlaceholder } from './SetRow';
import { IconClose } from './Icons';

/** Une série à l'écran. `base` garde la valeur enregistrée : un champ non touché la rend
 *  telle quelle, sinon une charge relue en livres dériverait à chaque enregistrement.
 *  `skipped` : la série passée dont une série ajoutée a pris la place. */
interface Row { key: number; base: SetEntry; weight: string; reps: string; warmup: boolean; shown: boolean; skipped?: SetEntry }

const MAX_MINUTES = 600;
const shownWeight = (s: SetEntry, unit: 'kg' | 'lbs') =>
  /^\d+([.,]\d*)?$/.test(s.weight.trim()) ? formatWeightForDisplay(s.weight.trim().replace(',', '.'), unit) : '';
const shownReps = (s: SetEntry) => (/^\d+/.test(s.reps) ? cleanRepsInput(s.reps.match(/^\d+/)![0]) : '');

/** Corriger une séance déjà enregistrée. La date n'est pas proposée ici. */
export const HistoryEditSheet: React.FC<{ entry: HistoryEntry; onClose: () => void }> = ({ entry, onClose }) => {
  const unit = useWorkoutStore((s) => s.weightUnit);
  const uiStyle = useWorkoutStore((s) => s.uiStyle);
  const updateHistoryEntry = useWorkoutStore((s) => s.updateHistoryEntry);

  const nextKey = useRef(0);
  const makeRow = (base: SetEntry, shown: boolean): Row =>
    ({ key: nextKey.current++, base, weight: shownWeight(base, unit), reps: shownReps(base), warmup: isWarmupSet(base), shown });
  const [rows, setRows] = useState<Record<string, Row[]>>(() => Object.fromEntries(
    // Les séries passées restent à leur place, sans être montrées : elles comptent dans les conseils.
    Object.entries(entry.exerciseProgress).map(([id, sets]) => [id, sets.map((s) => makeRow(s, isPerformedSet(s)))]),
  ));
  const startMinutes = entry.durationMs > 0 ? String(Math.round(entry.durationMs / 60000)) : '';
  const [minutes, setMinutes] = useState(startMinutes);
  const [rpe, setRpe] = useState<number | undefined>(entry.rpe);
  const [note, setNote] = useState(entry.note ?? '');
  const [error, setError] = useState('');
  const [showInvalid, setShowInvalid] = useState(false);

  const infos = useMemo(
    () => Object.fromEntries(Object.keys(entry.exerciseProgress).map((id) => [id, exerciseInEntry(entry, id)])),
    [entry],
  );

  const weightChanged = (r: Row) => r.weight !== shownWeight(r.base, unit);
  const repsChanged = (r: Row) => r.reps !== shownReps(r.base);
  const isNew = (r: Row) => r.shown && !isPerformedSet(r.base);
  // Un « AMRAP » ou un « PDC » d'origine n'est pas un nombre, mais il était bon.
  const repsOk = (r: Row) => !r.shown || (!repsChanged(r) && !isNew(r)) || isValidSetInput('', r.reps, unit);
  const weightOk = (r: Row) => !r.shown || !weightChanged(r) || isValidSetInput(r.weight, '1', unit);

  const toSet = (r: Row): SetEntry => {
    if (!r.shown) return r.base;
    const { kind: _kind, rir, ...rest } = r.base;
    return {
      ...rest,
      weight: weightChanged(r) ? parseWeightInputToKg(r.weight, unit) : r.base.weight,
      // « 45 s » corrigé en 50 reste une durée.
      reps: !repsChanged(r) && !isNew(r) ? r.base.reps
        : isTimedTarget(r.base.reps) ? r.base.reps.replace(/\d+/, r.reps) : String(parseInt(r.reps, 10)),
      completed: true,
      ...(r.warmup ? { kind: 'warmup' as const } : rir ? { rir } : {}),
    };
  };

  const setsChanged = Object.entries(rows).some(([id, list]) =>
    list.length !== entry.exerciseProgress[id].length
    || list.some((r) => (r.shown ? isNew(r) || weightChanged(r) || repsChanged(r) || r.warmup !== isWarmupSet(r.base) : isPerformedSet(r.base))));
  const dirty = setsChanged || minutes !== startMinutes || rpe !== entry.rpe || note.trim() !== (entry.note ?? '').trim();

  const { closing, close } = useSheetExit(onClose);
  const askClose = (): boolean => {
    if (dirty && !window.confirm('Fermer sans enregistrer tes corrections ?')) return false;
    close();
    return true;
  };
  const boxRef = useRef<HTMLDivElement>(null);
  useDialog(boxRef, askClose);

  // Bouton « retour » du téléphone : il ferme la fenêtre, sans quitter l'Historique ni
  // perdre la saisie. On ajoute un cran à l'historique du navigateur ; le cran d'avant est
  // laissé sans niveau, ce que useBackNavigation ne prend pas pour un changement d'écran.
  const askCloseRef = useRef(askClose);
  askCloseRef.current = askClose;
  useEffect(() => {
    let armed = false;
    const arm = () => {
      const here = window.history.state;
      window.history.replaceState(null, '');
      window.history.pushState(here, '');
      armed = true;
    };
    const onPop = () => {
      if (!armed) return;
      armed = false;
      // Fermeture refusée : le prochain « retour » doit encore arriver ici.
      if (!askCloseRef.current()) arm();
    };
    window.addEventListener('popstate', onPop);
    const timer = window.setTimeout(arm, 0);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('popstate', onPop);
      if (armed) window.history.back();
    };
  }, []);

  const change = (id: string, key: number, patch: Partial<Row>) => {
    setError('');
    setRows((all) => ({ ...all, [id]: all[id].map((r) => (r.key === key ? { ...r, ...patch } : r)) }));
  };
  const removeRow = (id: string, row: Row) => {
    setError('');
    setRows((all) => ({
      ...all,
      // Une série « passée » qu'on avait remplie redevient passée.
      [id]: all[id].flatMap((r) => (r.key !== row.key ? [r] : r.skipped ? [makeRow(r.skipped, false)] : [])),
    }));
  };
  const addRow = (id: string) => {
    setError('');
    const list = rows[id];
    // La charge de la dernière série de travail ; les répétitions, elles, sont à dire.
    const last = [...list].reverse().find((r) => r.shown && !r.warmup);
    // Même charge enregistrée que sa voisine, sans repasser par les livres ; même écriture
    // des durées (« 45 s »), sinon des secondes passeraient pour des répétitions.
    const base: SetEntry = {
      weight: last && !weightChanged(last) ? last.base.weight : '',
      reps: last && isTimedTarget(last.base.reps) ? last.base.reps : '',
      completed: false,
    };
    // Une série passée est la place prévue pour celle qu'on avait oublié de valider.
    const hidden = list.find((r) => !r.shown);
    const row: Row = { ...makeRow(base, true), weight: last?.weight ?? '', reps: '', ...(hidden ? { skipped: hidden.base } : {}) };
    setRows((all) => ({ ...all, [id]: hidden ? all[id].map((r) => (r.key === hidden.key ? row : r)) : [...all[id], row] }));
  };

  const minutesOk = minutes === startMinutes || minutes === '' || parseInt(minutes, 10) <= MAX_MINUTES;
  const save = () => {
    if (!dirty) { close(); return; }
    if (!Object.values(rows).flat().every((r) => repsOk(r) && weightOk(r))) {
      setShowInvalid(true);
      setError('Vérifie les cases entourées : il faut au moins 1 répétition et un poids possible.');
      window.setTimeout(() => boxRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
      return;
    }
    if (!minutesOk) { setError(`La durée ne peut pas dépasser ${MAX_MINUTES} minutes.`); return; }
    const exerciseProgress: ExerciseProgress = Object.fromEntries(Object.entries(rows).map(([id, list]) => [id, list.map(toSet)]));
    if (!Object.values(exerciseProgress).flat().some(isPerformedSet)) { setError('Il faut garder au moins une série faite.'); return; }
    const saved = updateHistoryEntry(entry.id, {
      ...(setsChanged ? { exerciseProgress } : {}),
      ...(minutes !== startMinutes ? { durationMs: (parseInt(minutes, 10) || 0) * 60000 } : {}),
      ...(rpe !== entry.rpe ? { rpe } : {}),
      ...(note.trim() !== (entry.note ?? '').trim() ? { note } : {}),
    });
    if (saved) close();
    else setError("La correction n'a pas pu être enregistrée : cette séance a peut-être été supprimée.");
  };

  // Hors de l'écran, les couleurs des styles ne sont plus héritées : on les repose ici.
  const tokens = uiStyle === 'classique' ? undefined
    : uiStyle === 'sport' ? 'sv2-tokens ui-sport'
    : uiStyle === 'epure' ? 'sv2-tokens ui-epure'
    : 'sv2-tokens';
  const field = (bad: boolean): React.CSSProperties => ({ ...input, borderColor: bad ? '#e0453a' : 'var(--border-strong)' });

  return createPortal(
    <div className={tokens}>
      <div className={`m-backdrop${closing ? ' is-closing' : ''}`} style={backdrop} onClick={askClose}>
        <div ref={boxRef} className={`m-sheet${closing ? ' is-closing' : ''}`}
          style={{ ...sheet, background: uiStyle === 'classique' ? 'var(--bg-card-solid)' : 'var(--bg-card)' }}
          onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="hist-edit-title">
          <h2 id="hist-edit-title" style={{ color: 'var(--text-primary)', fontSize: 20, fontWeight: 800, letterSpacing: -0.3 }}>Modifier la séance</h2>
          <p style={{ color: 'var(--text-muted)', fontSize: 12.5, lineHeight: '18px', marginTop: 3 }}>
            Tes records et tes courbes suivront. Touche le numéro d'une série pour la passer en échauffement (É).
          </p>

          <div style={{ flex: 1, overflowY: 'auto', margin: '10px -18px 0', padding: '0 18px 10px' }}>
            {Object.entries(rows).map(([id, list]) => {
              const { name, load, timeUnit } = infos[id];
              const shown = list.filter((r) => r.shown);
              let rank = 0;
              return (
                <section key={id} aria-label={name} style={{ padding: '10px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                  <p style={{ color: 'var(--text-primary)', fontSize: 14, fontWeight: 700, marginBottom: 6 }}>{name}</p>
                  {shown.length === 0 && <p style={{ color: 'var(--text-muted)', fontSize: 12.5 }}>Pas fait ce jour-là.</p>}
                  {shown.map((r) => {
                    if (!r.warmup) rank += 1;
                    const title = r.warmup ? 'Échauffement' : `Série ${rank}`;
                    const time = timeUnit ?? (isTimedTarget(r.base.reps) ? durationUnit(r.base.reps) : undefined);
                    const badWeight = showInvalid && !weightOk(r);
                    const badReps = showInvalid && !repsOk(r);
                    return (
                      <div key={r.key} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                        <button type="button" onClick={() => change(id, r.key, { warmup: !r.warmup })} style={{ ...square, color: r.warmup ? 'var(--brand-1)' : 'var(--text-secondary)', fontWeight: 800 }}
                          aria-label={r.warmup ? 'Échauffement, remettre en série de travail' : `Série ${rank}, marquer comme échauffement`}>
                          {r.warmup ? 'É' : rank}
                        </button>
                        {load !== 'none' && (
                          <>
                            <input type="text" inputMode="decimal" value={r.weight} aria-label={`${title}, poids en ${weightUnitLabel(unit)}`} aria-invalid={badWeight}
                              placeholder={r.base.weight && !shownWeight(r.base, unit) ? r.base.weight : weightPlaceholder('', load)}
                              onChange={(e) => change(id, r.key, { weight: cleanWeightInput(e.target.value) })} onFocus={(e) => e.target.select()} style={field(badWeight)} />
                            <span aria-hidden="true" style={unitText}>{weightUnitLabel(unit)} ×</span>
                          </>
                        )}
                        <input type="text" inputMode="numeric" value={r.reps} aria-label={`${title}, ${time ? 'durée' : 'répétitions'}`} aria-invalid={badReps}
                          placeholder={isNew(r) ? '?' : r.base.reps}
                          onChange={(e) => change(id, r.key, { reps: cleanRepsInput(e.target.value) })} onFocus={(e) => e.target.select()} style={field(badReps)} />
                        <span aria-hidden="true" style={unitText}>{time ?? 'reps'}</span>
                        <button type="button" onClick={() => removeRow(id, r)} style={square} aria-label={`${title}, retirer`}><IconClose size={14} /></button>
                      </div>
                    );
                  })}
                  <button type="button" onClick={() => addRow(id)} style={addBtn} aria-label={`Ajouter une série à ${name}`}>+ Série</button>
                </section>
              );
            })}

            <p style={sectionLabel}>EFFORT, DE 1 (FACILE) À 10 (À FOND)</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <button key={n} type="button" onClick={() => { setError(''); setRpe(rpe === n ? undefined : n); }} aria-label={`Effort ${n} sur 10`} aria-pressed={rpe === n}
                  style={{ ...square, width: 'auto', fontWeight: 700, background: rpe === n ? 'var(--brand-1)' : 'var(--bg-elevated)', color: rpe === n ? '#fff' : 'var(--text-secondary)' }}>{n}</button>
              ))}
            </div>

            <label htmlFor="hist-edit-min" style={sectionLabel}>DURÉE (MINUTES)</label>
            <input id="hist-edit-min" type="text" inputMode="numeric" value={minutes} placeholder="Non notée" aria-invalid={!minutesOk}
              onChange={(e) => { setError(''); setMinutes(cleanRepsInput(e.target.value)); }} style={{ ...field(!minutesOk), flex: 'none', width: 120 }} />

            <label htmlFor="hist-edit-note" style={sectionLabel}>NOTE</label>
            <textarea id="hist-edit-note" rows={2} value={note} placeholder="Comment tu t'es senti ?" onChange={(e) => { setError(''); setNote(e.target.value); }}
              style={{ ...field(false), width: '100%', height: 'auto', padding: '10px 12px', textAlign: 'left', resize: 'vertical', lineHeight: '21px' }} />
          </div>

          {error && <p role="alert" style={{ color: 'var(--text-primary)', fontSize: 13, lineHeight: '18px', fontWeight: 600, padding: '8px 10px', marginBottom: 8, borderRadius: 10, border: '1px solid #e0453a' }}>{error}</p>}
          <div style={{ display: 'flex', gap: 10, paddingTop: 4 }}>
            <button type="button" onClick={askClose} style={quietBtn}>Annuler</button>
            <button type="button" onClick={save} style={primaryBtn}>Enregistrer</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};

const backdrop: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 300,
  display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
};
const sheet: React.CSSProperties = {
  width: '100%', maxWidth: 480, maxHeight: '92dvh', display: 'flex', flexDirection: 'column',
  borderTopLeftRadius: 24, borderTopRightRadius: 24, border: '1px solid var(--border-strong)', borderBottom: 'none',
  padding: '20px 18px max(16px, env(safe-area-inset-bottom))',
};
// 16 px : en dessous, l'iPhone zoome sur la page à chaque champ touché.
const input: React.CSSProperties = {
  flex: 1, minWidth: 0, height: 42, borderRadius: 10, padding: '0 6px', textAlign: 'center', fontSize: 16, fontWeight: 700, fontFamily: 'inherit',
  background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', color: 'var(--text-primary)', boxSizing: 'border-box',
};
const square: React.CSSProperties = {
  width: 42, height: 42, flexShrink: 0, borderRadius: 10, padding: 0, cursor: 'pointer', fontSize: 14,
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', color: 'var(--text-muted)',
};
const unitText: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap' };
const addBtn: React.CSSProperties = {
  minHeight: 40, padding: '8px 14px', borderRadius: 10, cursor: 'pointer', fontSize: 13, fontWeight: 700, marginTop: 2,
  background: 'transparent', border: '1px dashed var(--border-strong)', color: 'var(--text-secondary)',
};
const sectionLabel: React.CSSProperties = { display: 'block', color: 'var(--text-muted)', fontSize: 10.5, fontWeight: 700, letterSpacing: 1, margin: '16px 0 8px' };
const quietBtn: React.CSSProperties = {
  flex: 1, minHeight: 48, borderRadius: 999, fontSize: 14, fontWeight: 700, cursor: 'pointer',
  background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', color: 'var(--text-secondary)',
};
const primaryBtn: React.CSSProperties = {
  flex: 2, minHeight: 48, borderRadius: 999, fontSize: 15, fontWeight: 700, cursor: 'pointer', color: '#fff',
  background: 'linear-gradient(150deg, var(--brand-1), var(--brand-2))',
};

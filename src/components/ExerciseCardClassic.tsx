// Version « classique » de ExerciseCard, gardée à l'identique pour le réglage
// Style de l'interface → Classique. Le style actuel est dans ExerciseCard.tsx.
import React, { useState } from 'react';
import { IconCheck } from './Icons';
import { Exercise, SetEntry } from '../data/types';
import { getProgressionWeek } from '../data/workouts';
import { InfoTip } from './InfoTip';
import { ExerciseNameButton, ExerciseNoteLine, useReplacementName } from './ExerciseInfoSheet';
import { SetRowClassic as SetRow } from './SetRowClassic';
import { drafts, durationUnit, loadKind, formatLoad } from './SetRow';
import { rirForExercise, useNextOpenExercise } from './ExerciseCard';
import { ExerciseAnimation } from './ExerciseAnimation';
import { useWorkoutStore, useActiveGym } from '../store/workoutStore';
import { ICON_SIZE_PRESETS } from '../data/iconPrefs';
import { getLastExerciseSets, getLastSetsByName, getMaxWeightByName, getMaxWeightEver, suggestNextLoad, parseRepRange } from '../utils/training';
import { getSetCoaching, getStarterCoaching } from '../utils/coach';
import { formatWeightForDisplay, weightUnitLabel, formatWithUnit, isTimedTarget, isWarmupSet } from '../utils/weight';
import { usesBarbell } from '../utils/gymAdapt';

interface ExerciseCardProps {
  exercise: Exercise;
  setEntries: SetEntry[];
  currentSetIndex: number;
  isActive: boolean;
  currentWeek: number;
  onSetComplete: (setIndex: number, entry: SetEntry) => void;
  onEditSet?: (setIndex: number) => void;
  onSkipSet?: () => void;
  onSkipExercise?: () => void;
  onSwitchTo?: () => void;
  onAddSet?: () => void;
  restBar?: React.ReactNode;
  restBarIndex?: number;
  // Vrai si cet exercice fait partie d'un superset/tri-set dont un AUTRE
  // membre est actuellement l'exercice actif (isActive=false ici). Sans ça,
  // un membre qui a déjà fait sa série du tour mais n'a pas encore fini
  // toutes ses séries (donc allDone=false) repasse en carte repliée dès que
  // la main passe au membre suivant — masquant au passage sa propre barre
  // de repos (voir SessionScreen : le repos réel du tour est rattaché au
  // dernier membre du groupe). Voir SessionScreen.groupedExercises.
  groupActive?: boolean;
  // Incrémenté quand une secousse du téléphone doit valider la série en cours
  // (transmis à la SetRow active) — voir useShakeToValidate.
  validateSignal?: number;
  // Série rouverte au crayon : « Passer la série » annule alors la correction.
  editing?: boolean;
  // Toucher le numéro d'une série : échauffement ↔ série de travail.
  onToggleWarmup?: (setIndex: number) => void;
  // Retire la dernière série pas encore faite.
  onRemoveSet?: () => void;
}

const formatRest = (seconds: number): string => {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
};

const bestCompletedSet = (sets: SetEntry[] | null | undefined): { weight: number; reps: string } | null => {
  if (!sets) return null;
  let best: { weight: number; reps: string } | null = null;
  for (const s of sets) {
    if (!s.completed) continue;
    const w = parseFloat(s.weight);
    if (isNaN(w)) continue;
    if (!best || w > best.weight) best = { weight: w, reps: s.reps };
  }
  return best;
};

export const ExerciseCardClassic: React.FC<ExerciseCardProps> = ({
  exercise, setEntries, currentSetIndex, isActive, currentWeek, onSetComplete,
  onEditSet, onSkipSet, onSkipExercise, onAddSet, onSwitchTo, restBar, restBarIndex,
  validateSignal, groupActive, editing, onToggleWarmup, onRemoveSet,
}) => {
  const [notesOpen, setNotesOpen] = useState(false);
  const [fill, setFill] = useState<{ idx: number; weight: string; reps: string; n: number } | null>(null);
  const dayId = useWorkoutStore((s) => s.session?.dayId ?? '');
  const timed = isTimedTarget(exercise.targetReps);
  const iconSize = useWorkoutStore((s) => s.iconSize);
  const animSize = ICON_SIZE_PRESETS[iconSize].anim;
  const customRestSeconds = useWorkoutStore((s) => s.customRestSeconds);
  const history = useWorkoutStore((s) => s.history);
  // Exercice remplacé pendant cette séance : la dernière perf et le record sont
  // ceux du mouvement réellement fait, retrouvé par son nom.
  const replacementName = useReplacementName(exercise.id);
  const lastTimeSets = replacementName ? getLastSetsByName(history, replacementName) : getLastExerciseSets(history, exercise.id);
  const weightUnit = useWorkoutStore((s) => s.weightUnit);
  const previousMaxWeight = replacementName ? getMaxWeightByName(history, replacementName) : getMaxWeightEver(history, exercise.id);
  const lastBestSet = bestCompletedSet(lastTimeSets);
  const currentBestSet = bestCompletedSet(setEntries.filter((s) => !isWarmupSet(s)));
  let exerciseDeltaLabel: string | null = null;
  if (lastBestSet && currentBestSet) {
    const diffKg = currentBestSet.weight - lastBestSet.weight;
    if (Math.abs(diffKg) < 0.01) {
      exerciseDeltaLabel = 'Même charge que la dernière fois (' + lastBestSet.reps + (timed ? ' ' + durationUnit(exercise.targetReps) : ' reps') + ')';
    } else {
      const sign = diffKg > 0 ? '+' : '-';
      const diffDisplay = formatWeightForDisplay(String(Math.round(Math.abs(diffKg) * 100) / 100), weightUnit).replace('.', ',');
      exerciseDeltaLabel = sign + diffDisplay + ' ' + weightUnitLabel(weightUnit) + ' vs dernière fois';
    }
  } else if (lastBestSet) {
    exerciseDeltaLabel = 'Dernière fois : ' + formatLoad(String(lastBestSet.weight), weightUnit) + ' × ' + lastBestSet.reps;
  }

  const weekData = getProgressionWeek(currentWeek);
  const rir = rirForExercise(weekData.rir, exercise);
  // La consigne d'effort par semaine n'existe que dans le programme Strict.
  const showRir = useWorkoutStore((s) => s.activeProgramId === 'strict-v10') && exercise.muscleGroup !== 'CARDIO';
  const load = loadKind(exercise);
  const completedCount = setEntries.filter((s) => s.completed).length;
  const totalSets = setEntries.length;
  const allDone = completedCount === totalSets && totalSets > 0;
  // Les échauffements ne comptent ni dans les numéros ni dans la comparaison avec la
  // dernière fois : la 1re série de travail se lit en face de la 1re série de travail.
  const workBefore = (idx: number) => setEntries.slice(0, idx).filter((s) => !isWarmupSet(s));
  const workSets = setEntries.filter((s) => !isWarmupSet(s));
  const workDone = workSets.filter((s) => s.completed).length;
  const removableIdx = setEntries.map((s) => s.completed).lastIndexOf(false);
  const removeSet = () => {
    // Sinon « + Série » ferait revenir ce qu'on avait tapé dans la série retirée.
    drafts.delete(`${dayId}:${exercise.id}:${removableIdx}`);
    onRemoveSet?.();
  };
  const nextOpenId = useNextOpenExercise(exercise.id);
  // addSet ne déplace pas le pointeur : sur un exercice fini, il resterait sur une série déjà validée.
  const addSetAndFocus = () => { onAddSet?.(); if (allDone) onSwitchTo?.(); };

  // Barre utilisée par cet exercice (null sinon) : conditionne l'aide au
  // chargement des disques affichée sous la série en cours.
  const barType = usesBarbell(exercise);
  const gym = useActiveGym();
  const barKg = barType === 'Barre' ? gym.barKg : barType === 'Barre EZ' ? gym.ezBarKg : null;

  // Incrément réellement disponible dans la salle : le plus petit disque
  // compte double (un de chaque côté de la barre), sinon l'incrément fin.
  // (Sans disque renseigné, Math.min() vaudrait Infinity : on retombe sur
  // l'incrément fin.)
  const incrementKg = barKg !== null && gym.plates.length > 0
    ? Math.min(...gym.plates) * 2
    : gym.otherIncrementKg;

  // Suggestion de charge en double progression : ce que la plupart des apps
  // concurrentes automatisent — « la dernière fois tu as tout passé en haut de
  // la fourchette, monte d'un cran ». Affichée seulement AVANT la première
  // série validée : une fois la séance lancée, la charge est déjà choisie.
  // L'incrément est celui de la salle si l'exercice se fait à la barre
  // (2 disques de 1,25 = 2,5 kg), sinon l'incrément fin (haltères, goupille).
  const loadSuggestion = workDone === 0
    ? suggestNextLoad(
        lastTimeSets ?? [],
        exercise.targetReps,
        exercise.sets,
        incrementKg,
        (kg) => formatWithUnit(kg, weightUnit)
      )
    : null;

  // Conseil du coach sur la prochaine série, lu depuis la dernière série faite
  // (voir utils/coach.ts). Uniquement sur l'exercice actif : ailleurs ce serait
  // un conseil qu'on ne peut pas appliquer tout de suite.
  const coachHint = isActive
    ? getSetCoaching(
        setEntries,
        exercise.targetReps,
        incrementKg,
        // La virgule décimale est celle qu'on lit partout ailleurs dans l'app —
        // formatWeightForDisplay garde le point parce qu'il sert aussi aux champs
        // de saisie, où la virgule serait rejetée.
        (kg) => `${formatWeightForDisplay(String(kg), weightUnit).replace('.', ',')} ${weightUnitLabel(weightUnit)}`,
        barKg ?? 0
      ) ??
      // Première série d'un exercice jamais fait : conseil de départ.
      (!timed && load === 'loaded' && workDone === 0 && (!lastTimeSets || lastTimeSets.length === 0) ? getStarterCoaching() : null)
    : null;
  // La série qui reçoit le conseil : la première de travail pas encore faite. Pendant le
  // repos elle n'est pas encore « courante », d'où l'index calculé à part.
  const coachHintSetIdx = setEntries.findIndex((s) => !s.completed && !isWarmupSet(s));

  const effectiveRest = customRestSeconds[exercise.id] ?? exercise.restSeconds;
  const restLabel =
    exercise.restMode === 'superset' && exercise.supersetOrder === 1
      ? '↪ enchaîné'
      : exercise.restMode === 'bilateral'
      ? `${exercise.bilateralRestSeconds}s / ${exercise.restSeconds}s`
      : formatRest(effectiveRest);

  return (
    <div
      className={`glass-card${isActive ? ' exercise-active' : ''}`}
      style={{
        borderRadius: 26, padding: '18px 16px', marginBottom: 12,
        // Seules les bordures "état" restent en inline : l'exercice en cours
        // garde son liseré rouge, l'exercice terminé son liseré vert. Le
        // fond, lui, vient de .glass-card.
        ...(isActive
          ? { border: '1px solid rgba(var(--brand-1-rgb),0.4)' }
          : allDone
          ? { border: '1px solid rgba(76,175,80,0.28)' }
          : {}),
        opacity: allDone && !isActive && !restBar ? 0.55 : 1,
        transition: 'border-color 0.3s, opacity 0.3s, background 0.3s',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: 'var(--text-secondary)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5, textTransform: 'uppercase' }}>
            {exercise.muscleGroup}
          </span>
          {exercise.isSuperset && (
            <span style={{ background: 'rgba(224,48,48,0.12)', borderRadius: 6, padding: '2px 7px', border: '1px solid rgba(224,48,48,0.2)', color: '#e03030', fontSize: 10, fontWeight: 700 }}>⟳ {exercise.supersetGroupId?.startsWith('ts-') ? 'TS' : 'SS'}</span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {allDone && <span style={{ color: '#4CAF50', fontSize: 14 }} className="check-pop"><IconCheck size={14} /></span>}
          <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{restLabel}</span>
        </div>
      </div>

      {/* Nom + Animation */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <ExerciseAnimation exerciseId={exercise.id} size={animSize} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <ExerciseNameButton exercise={exercise}>
            <span style={{
              color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
              fontSize: 18, fontWeight: 800, lineHeight: '22px', letterSpacing: -0.3,
              transition: 'color 0.3s',
            }}>{exercise.name}</span>
          </ExerciseNameButton>
          {exerciseDeltaLabel && (
            <p style={{ margin: 0, fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>{exerciseDeltaLabel}</p>
          )}
          {loadSuggestion && (
            <p style={{
              margin: '3px 0 0', fontSize: 11.5, fontWeight: 600, lineHeight: '15px',
              color: loadSuggestion.kind === 'up' ? 'var(--classic-good)' : 'var(--text-muted)',
            }}>
              {loadSuggestion.kind === 'up' ? '↑ ' : ''}{loadSuggestion.reason}
            </p>
          )}
          {loadSuggestion?.kind === 'up' && isActive && (
            <button type="button" style={useLoadBtn}
              onClick={() => setFill({
                // Jamais sur un échauffement : la charge conseillée est celle du travail.
                idx: coachHintSetIdx === -1 ? currentSetIndex : coachHintSetIdx,
                weight: String(Math.round(loadSuggestion.weight * 100) / 100),
                reps: String(parseRepRange(exercise.targetReps)?.min ?? ''),
                n: (fill?.n ?? 0) + 1,
              })}>
              Utiliser {formatWithUnit(loadSuggestion.weight, weightUnit)}
            </button>
          )}
          <ExerciseNoteLine exerciseId={exercise.id} />
        </div>
      </div>

      {/* Badges cibles */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
        <div style={targetBadge}>
          <span style={targetLabel}>{timed ? 'DURÉE' : 'REPS'}</span>
          <span style={targetValue}>{exercise.targetReps}</span>
        </div>
        <div style={targetBadge}>
          <span style={targetLabel}>SÉRIES</span>
          <span style={targetValue}>{workSets.length || totalSets}</span>
        </div>
        {showRir && (
          <div style={{ ...targetBadge, background: 'var(--bg-green-tint)', border: '1px solid var(--border-green-tint)' }}>
            <span style={{ ...targetLabel, color: 'var(--classic-good)' }}>RIR<InfoTip term="RIR" size={12} /></span>
            <span style={{ ...targetValue, fontSize: rir.length > 12 ? 11 : 14, color: 'var(--classic-good)', textAlign: 'center' }}>{rir.replace('RIR ', '')}</span>
          </div>
        )}
        {workDone > 0 && (
          <div style={{
            ...targetBadge,
            background: allDone ? 'var(--bg-green-tint)' : 'var(--bg-gold-tint)',
            border: allDone ? '1px solid var(--border-green-tint)' : '1px solid var(--border-gold-tint)',
          }}>
            <span style={{ ...targetLabel, color: 'var(--text-secondary)' }}>FAIT</span>
            <span style={{ ...targetValue, color: allDone ? 'var(--classic-good)' : 'var(--classic-warn)' }}>{workDone}/{workSets.length}</span>
          </div>
        )}
      </div>

      {/* Notes */}
      {exercise.notes && (
        <button onClick={() => setNotesOpen(!notesOpen)} style={{
          display: 'flex', alignItems: 'flex-start', width: '100%',
          background: 'var(--bg-base)', borderRadius: 10, padding: '8px 12px', marginBottom: 12,
          cursor: 'pointer', border: '1px solid var(--border)',
        }}>
          <span style={{ color: 'var(--text-dim)', marginRight: 6, fontSize: 11 }}>{notesOpen ? '▾' : '▸'}</span>
          <span style={{ flex: 1, textAlign: 'left', color: 'var(--text-muted)', fontSize: 12, fontStyle: 'italic', lineHeight: '17px' }}>
            {notesOpen ? exercise.notes : exercise.notes.slice(0, 70) + (exercise.notes.length > 70 ? '…' : '')}
          </span>
        </button>
      )}

      {/* Séries */}
      {/* Une carte qui porte le repos reste ouverte, sinon le compte à rebours disparaît. */}
      {(isActive || allDone || groupActive || restBar) ? (
        <div style={{ display: 'flex', flexDirection: 'column', marginBottom: 12 }}>
          {setEntries.map((entry, idx) => (
            <React.Fragment key={idx}>
              {restBarIndex === idx && restBar}
              <SetRow
                setNumber={workBefore(idx).length + 1}
                targetReps={exercise.targetReps}
                defaultWeight={timed ? '' : exercise.defaultWeight ?? ''}
                entry={entry}
                isCurrent={isActive && idx === currentSetIndex}
                onComplete={(e) => onSetComplete(idx, e)}
                onEdit={onEditSet ? () => onEditSet(idx) : undefined}
                previousEntry={workBefore(idx).pop()}
                draftKey={`${dayId}:${exercise.id}:${idx}`}
                stepKg={incrementKg}
                fill={fill?.idx === idx ? fill : undefined}
                lastTime={isWarmupSet(entry) ? undefined : lastTimeSets?.[workBefore(idx).length]}
                previousMaxWeight={previousMaxWeight}
                barKg={barKg}
                load={load}
                coachHint={idx === coachHintSetIdx ? coachHint : null}
                onToggleWarmup={onToggleWarmup && exercise.muscleGroup !== 'CARDIO' ? () => onToggleWarmup(idx) : undefined}
                validateSignal={isActive && idx === currentSetIndex ? validateSignal : undefined}
              />
            </React.Fragment>
          ))}
          {restBarIndex === setEntries.length && restBar}
        </div>
      ) : (
        <div style={{ padding: '8px 0 12px', textAlign: 'center' }}>
          <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>{workSets.length || totalSets} × {exercise.targetReps}</span>
          {onSwitchTo && (
            <button onClick={onSwitchTo} style={switchToBtn}>↪ Faire cet exercice maintenant</button>
          )}
        </div>
      )}

      {/* Actions skip/add — seulement si exercice actif */}
      {isActive && !allDone && (
        <div style={onRemoveSet
          ? { display: 'grid', gridTemplateColumns: editing ? 'repeat(3, minmax(0, 1fr))' : '1fr 1fr', gap: 6, marginBottom: 10 }
          : { display: 'flex', gap: 6, marginBottom: 10 }}>
          {onSkipSet && (
            <button onClick={onSkipSet} style={actionBtn}>{editing ? '↶ Annuler la modification' : '⏭ Passer série'}</button>
          )}
          {onSkipExercise && (
            <button onClick={onSkipExercise} style={{ ...actionBtn, color: '#b84040' }}>⏩ Passer exercice</button>
          )}
          {/* Pendant une correction, la série rouverte n'est pas à retirer. */}
          {onRemoveSet && !editing && (
            <button onClick={removeSet} disabled={removableIdx === -1 || totalSets < 2} aria-label="Retirer une série"
              style={{ ...actionBtn, ...(removableIdx === -1 || totalSets < 2 ? { opacity: 0.4, cursor: 'not-allowed' } : {}) }}>− Série</button>
          )}
          {onAddSet && (
            <button onClick={onAddSet} aria-label="Ajouter une série" style={{ ...actionBtn, color: '#4CAF50' }}>＋ Série</button>
          )}
        </div>
      )}

      {/* Exercice déjà fini rouvert depuis le Programme : sinon plus rien à toucher */}
      {isActive && allDone && (
        <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
          {onAddSet && <button onClick={addSetAndFocus} style={{ ...actionBtn, color: '#4CAF50' }}>＋ Série</button>}
          {onSwitchTo && nextOpenId && (
            <button onClick={() => useWorkoutStore.getState().switchToExercise(nextOpenId)} style={actionBtn}>Exercice suivant à faire</button>
          )}
        </div>
      )}

      {/* Barre de progression */}
      <div style={{ display: 'flex', gap: 4 }}>
        {setEntries.map((entry, idx) => (
          <div key={idx} style={{
            flex: 1, height: 3, borderRadius: 2,
            background: entry.completed ? (entry.reps === '—' ? '#555' : '#4CAF50') : (isActive && idx === currentSetIndex) ? '#3a1818' : 'var(--bg-elevated)',
            transition: 'background 0.4s ease',
            boxShadow: entry.completed && entry.reps !== '—' ? '0 0 6px rgba(76,175,80,0.35)' : 'none',
          }} />
        ))}
      </div>
    </div>
  );
};

// ─── Styles ──────────────────────────────────────────────────────────────────

const targetBadge: React.CSSProperties = { flex: 1, background: 'var(--bg-higher)', borderRadius: 10, padding: '8px 4px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, border: '1px solid var(--border-strong)' };
const targetLabel: React.CSSProperties = { color: 'var(--text-secondary)', fontSize: 9, fontWeight: 700, letterSpacing: 1 };
const targetValue: React.CSSProperties = { color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 };
const actionBtn: React.CSSProperties = {
  flex: 1, background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
  minHeight: 40, borderRadius: 10, padding: '8px 4px', color: 'var(--text-muted)',
  fontSize: 11, fontWeight: 700, cursor: 'pointer', letterSpacing: 0.2,
};
const switchToBtn: React.CSSProperties = {
  width: '100%', marginTop: 8, background: 'var(--bg-elevated)', border: '1px dashed var(--border-strong)',
  borderRadius: 10, padding: '8px 6px', color: 'var(--brand-1)',
  fontSize: 11.5, fontWeight: 700, cursor: 'pointer',
};

const useLoadBtn: React.CSSProperties = { alignSelf: 'flex-start', minHeight: 40, padding: '0 14px', borderRadius: 999, border: '1px solid rgba(var(--brand-1-rgb),0.45)', background: 'rgba(var(--brand-1-rgb),0.12)', color: 'var(--brand-1)', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' };

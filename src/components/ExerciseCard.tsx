import React, { useState } from 'react';
import { IconCheck } from './Icons';
import { Exercise, SetEntry } from '../data/types';
import { getProgressionWeek, getWorkout } from '../data/workouts';
import { findCatalogExercise } from '../utils/catalogMatch';
import { SetRow, drafts, targetLabel, durationUnit, loadKind, formatLoad } from './SetRow';
import { InfoTip } from './InfoTip';
import { ExerciseNameButton, ExerciseNoteLine, useReplacementName } from './ExerciseInfoSheet';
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

/** Ne garde que la partie de la consigne d'effort qui concerne cet exercice ; texte entier si on ne sait pas. */
export const rirForExercise = (rir: string, exercise: Exercise): string => {
  const all = rir.match(/^RIR (\S+) partout$/);
  if (all) return `RIR ${all[1]}`;
  const group = exercise.muscleGroup;
  if (group.startsWith('GENOU')) return rir;
  let family: string | null = null;
  if (/QUADRICEPS|ISCHIO|FESSIERS|MOLLETS/.test(group)) family = 'jambes';
  else if (/BICEPS|TRICEPS|BRAS/.test(group)) family = 'bras';
  else {
    const type = findCatalogExercise(exercise.id, exercise.name)?.type;
    // Beaucoup de noms du programme sont absents du catalogue : repli sur le mouvement.
    if (type) family = type === 'Isolation' ? 'isolations' : 'poly';
    else if (/développé|traction|tirage|rowing|dips|pompes/i.test(exercise.name)) family = 'poly';
    else if (/élévation|oiseau|écarté|crunch|face pull|pallof|curl|extension/i.test(exercise.name)) family = 'isolations';
  }
  const value = family && rir.match(new RegExp(`([\\d-]+) ${family}`))?.[1];
  return value ? `RIR ${value}` : rir;
};

/** Premier autre exercice de la séance qui a encore une série à faire. */
export const useNextOpenExercise = (exerciseId: string): string | null => useWorkoutStore((s) => {
  const session = s.session;
  if (!session) return null;
  return getWorkout(session.dayId)?.exercises.find(
    (e) => e.id !== exerciseId && session.exerciseProgress[e.id]?.some((set) => !set.completed)
  )?.id ?? null;
});

export const ExerciseCard: React.FC<ExerciseCardProps> = ({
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
  const showRir = useWorkoutStore((s) => s.activeProgramId === 'strict-v10') && exercise.muscleGroup !== 'CARDIO' && exercise.targetReps !== 'libre';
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

  // Une carte qui porte le repos reste ouverte : sinon passer à un autre exercice
  // faisait disparaître le compte à rebours et « Passer le repos ».
  const expanded = isActive || allDone || groupActive || !!restBar;
  const stateClass = isActive ? ' is-active exercise-active' : allDone ? ' is-done' : '';

  // Exercice pas encore commencé (ni actif, ni en cours dans un superset) :
  // une ligne compacte, pour que l'exercice en cours reste le seul gros bloc.
  if (!expanded) {
    return (
      <div className={`glass-card sv2-card is-compact${stateClass}`} style={{ padding: '12px 14px', gap: 0, marginBottom: 10, opacity: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <ExerciseAnimation exerciseId={exercise.id} size={Math.min(animSize, 40)} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <ExerciseNameButton exercise={exercise}><span className="sv2-card-name">{exercise.name}</span></ExerciseNameButton>
            <p style={{ fontSize: 12, color: 'var(--h-muted)', marginTop: 2 }}>
              {exercise.muscleGroup.toLowerCase()} · {workSets.length || totalSets} × {targetLabel(exercise.targetReps)}
              {workDone > 0 ? ` · ${workDone}/${workSets.length} faites` : ''}
            </p>
          </div>
          {onSwitchTo && (
            <button onClick={onSwitchTo} className="sv2-switch" title="Faire cet exercice maintenant" aria-label="Faire cet exercice maintenant">Faire</button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`glass-card sv2-card${stateClass}`}
      style={{ marginBottom: 12, opacity: allDone && !isActive && !restBar ? 0.6 : 1 }}
    >
      {/* En-tête */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span className="sv2-eyebrow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{exercise.muscleGroup}</span>
          {exercise.isSuperset && (
            <span style={{ borderRadius: 999, padding: '2px 8px', border: '1px solid rgba(var(--brand-1-rgb),0.4)', color: 'var(--brand-1)', fontSize: 10, fontWeight: 700, flexShrink: 0 }}>⟳ {exercise.supersetGroupId?.startsWith('ts-') ? 'TS' : 'SS'}</span>
          )}
        </div>
        {allDone && <span style={{ color: 'var(--h-good)', display: 'inline-flex' }} className="check-pop"><IconCheck size={16} /></span>}
      </div>

      {/* Nom + Animation */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <ExerciseAnimation exerciseId={exercise.id} size={animSize} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 }}>
          <ExerciseNameButton exercise={exercise}><span className="sv2-card-name">{exercise.name}</span></ExerciseNameButton>
          {exerciseDeltaLabel && (
            <p style={{ margin: 0, fontSize: 12.5, fontWeight: 500, color: 'var(--h-muted)' }}>{exerciseDeltaLabel}</p>
          )}
          {loadSuggestion && (
            <p style={{
              margin: 0, fontSize: 12.5, fontWeight: 600, lineHeight: 1.35,
              color: loadSuggestion.kind === 'up' ? 'var(--h-good)' : 'var(--h-muted)',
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
        </div>
      </div>

      <ExerciseNoteLine exerciseId={exercise.id} />

      {/* Objectif, lisible d'un coup d'œil */}
      <div className="sv2-pills">
        {isActive && !allDone && <span className="key">{setEntries[currentSetIndex]?.completed === false && isWarmupSet(setEntries[currentSetIndex])
          ? 'Échauffement'
          : `Série ${coachHintSetIdx === -1 ? workSets.length : workBefore(coachHintSetIdx).length + 1} sur ${workSets.length}`}</span>}
        <span className={isActive && !allDone ? 'key' : undefined}>{targetLabel(exercise.targetReps)}</span>
        {showRir && <span>{rir}<InfoTip term="RIR" size={14} /></span>}
        <span>Repos {restLabel}</span>
        {workDone > 0 && <span className={allDone ? 'good' : undefined}>Fait {workDone}/{workSets.length}</span>}
      </div>

      {/* Séries */}
      <div className="sv2-sets" style={{ display: 'flex', flexDirection: 'column' }}>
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

      {/* Actions secondaires — seulement si exercice actif */}
      {isActive && !allDone && (onSkipSet || onSkipExercise || onAddSet) && (
        <div className={`sv2-secondary${onRemoveSet ? ' four' : ''}`}>
          {onSkipSet && <button onClick={onSkipSet}>{editing ? 'Annuler la modification' : 'Passer la série'}</button>}
          {onSkipExercise && <button onClick={onSkipExercise}>Passer l'exercice</button>}
          {/* Pendant une correction, la série rouverte n'est pas à retirer. */}
          {onRemoveSet && !editing && (
            <button onClick={removeSet} disabled={removableIdx === -1 || totalSets < 2} aria-label="Retirer une série">− Série</button>
          )}
          {onAddSet && <button onClick={onAddSet} className="plus" aria-label="Ajouter une série">+ Série</button>}
        </div>
      )}

      {/* Exercice déjà fini rouvert depuis le Programme : sinon plus rien à toucher */}
      {(isActive || exercise.targetReps === 'libre') && allDone && (onAddSet || (onSwitchTo && nextOpenId)) && (
        <div className="sv2-secondary four">
          {onAddSet && <button onClick={addSetAndFocus} className="plus" aria-label="Ajouter une série">+ Série</button>}
          {isActive && onSwitchTo && nextOpenId && (
            <button onClick={() => useWorkoutStore.getState().switchToExercise(nextOpenId)}>Exercice suivant à faire</button>
          )}
        </div>
      )}

      {/* Note du coach, repliée par défaut */}
      {exercise.notes && (
        <>
          <button onClick={() => setNotesOpen(!notesOpen)} className="sv2-note-btn" aria-expanded={notesOpen}>
            {notesOpen ? 'Masquer la note' : 'Note du coach'}
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ transform: notesOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }}><polyline points="6 9 12 15 18 9" /></svg>
          </button>
          {notesOpen && <p className="sv2-note">{exercise.notes}</p>}
        </>
      )}

      {/* Barre de progression des séries */}
      <div className="sv2-setbar">
        {setEntries.map((entry, idx) => (
          <div key={idx} style={{
            background: entry.completed
              ? (entry.reps === '—' ? 'var(--h-hero-line)' : 'var(--h-good)')
              : (isActive && idx === currentSetIndex) ? 'var(--brand-1)' : undefined,
          }} />
        ))}
      </div>
    </div>
  );
};

const useLoadBtn: React.CSSProperties = { alignSelf: 'flex-start', minHeight: 40, padding: '0 14px', borderRadius: 999, border: '1px solid rgba(var(--brand-1-rgb),0.45)', background: 'rgba(var(--brand-1-rgb),0.12)', color: 'var(--brand-1)', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' };

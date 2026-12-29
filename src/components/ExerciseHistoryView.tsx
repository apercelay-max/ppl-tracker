import React, { useMemo } from 'react';
import { useWorkoutStore } from '../store/workoutStore';
import type { Exercise, HistoryEntry, SetEntry } from '../data/types';
import { getBodyweightProgress, getExerciseSessions, getExerciseWeightHistory, getMaxE1RMEver, getMaxWeightEver, nameKey, noteKeyFor } from '../utils/training';
import { getWorkout } from '../data/workouts';
import { isTimedExercise, lookupExercise } from '../utils/muscleMap';
import { formatWithUnit, isTimedTarget, isWarmupSet, kgToLbs, weightUnitLabel, type WeightUnit } from '../utils/weight';
import { durationUnit, emptyLoadLabel, formatLoad, loadKind, type LoadKind } from './SetRow';
import { MiniLineChart } from './MiniLineChart';

const RIR_LABELS = { 1: '0-1', 2: '2', 3: '3+' } as const;

/** Une série relue, en toutes lettres : « É 40 kg × 8 », « 60 kg × 8 · RIR 2 ». */
export const describeSet = (s: SetEntry, unit: WeightUnit, load: LoadKind, timeUnit?: 's' | 'min'): string => {
  // Une charge vide se dit en clair ; au cardio il n'y a rien à dire.
  const w = formatLoad(s.weight, unit) || emptyLoadLabel(load);
  const reps = timeUnit && /^\d+$/.test(s.reps) ? `${s.reps} ${timeUnit}` : s.reps;
  return `${isWarmupSet(s) ? 'É ' : ''}${w ? `${w} × ${reps}` : reps}${s.rir ? ` · RIR ${RIR_LABELS[s.rir]}` : ''}`;
};

/** Ce qu'il faut savoir d'un exercice d'une séance passée pour écrire ses séries. */
export const exerciseInEntry = (entry: HistoryEntry, exId: string): { name: string; load: LoadKind; timeUnit?: 's' | 'min' } => {
  const planned = getWorkout(entry.dayId)?.exercises.find((e) => e.id === exId);
  const replacement = entry.exerciseNameOverrides?.[exId];
  const name = replacement || (planned?.name ?? lookupExercise(exId)?.name ?? exId);
  // Remplacement : le matériel et la durée se lisent sur le mouvement fait, pas sur celui prévu.
  const doneId = noteKeyFor(exId, replacement);
  const target = replacement ? '' : planned?.targetReps ?? '';
  const muscleGroup = (replacement ? lookupExercise(doneId)?.muscleGroup : undefined) ?? planned?.muscleGroup ?? lookupExercise(exId)?.muscleGroup ?? '';
  const timed = isTimedTarget(target) || (muscleGroup !== 'CARDIO' && isTimedExercise(doneId));
  return {
    name,
    load: loadKind({ id: exId, name, muscleGroup, targetReps: target, defaultWeight: replacement ? '' : planned?.defaultWeight ?? '' } as Exercise),
    ...(timed ? { timeUnit: durationUnit(target) } : {}),
  };
};

/** Séries côte à côte. Chacune reste d'un seul tenant : « · RIR 2 » ne passe pas seul à la ligne. */
export const SetList: React.FC<{ sets: SetEntry[]; load: LoadKind; timeUnit?: 's' | 'min' }> = ({ sets, load, timeUnit }) => {
  const unit = useWorkoutStore((s) => s.weightUnit);
  return (
    <ul style={setList}>
      {sets.map((s, i) => (
        <li key={i} style={{ ...setItem, opacity: isWarmupSet(s) ? 0.75 : 1 }}
          aria-label={isWarmupSet(s) ? `Échauffement, ${describeSet(s, unit, load, timeUnit).slice(2)}` : undefined}>
          {describeSet(s, unit, load, timeUnit)}
        </li>
      ))}
    </ul>
  );
};

const formatDay = (ts: number): string => {
  const d = new Date(ts);
  return d.toLocaleDateString('fr-FR', {
    weekday: 'short', day: 'numeric', month: 'short',
    ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
  });
};

/**
 * Le carnet d'un exercice : record, 1RM estimé, courbe et dernières séances.
 * Montré pendant la séance (fiche de l'exercice) et dans l'écran Exercices.
 * `name` est le nom du mouvement FAIT : celui du remplaçant s'il y en a un.
 */
export const ExerciseHistoryView: React.FC<{ exercise: { id: string; name: string }; showChart?: boolean }> = ({ exercise, showChart = false }) => {
  const history = useWorkoutStore((s) => s.history);
  const unit = useWorkoutStore((s) => s.weightUnit);
  const { id, name } = exercise;

  const data = useMemo(() => {
    // Les records se lisent par identifiant : un nom qui n'est pas celui de
    // l'exercice est un remplaçant, à chercher sous sa propre clé.
    const known = lookupExercise(id)?.name;
    const doneId = known && nameKey(known) !== nameKey(name) ? noteKeyFor(id, name) : id;
    const group = lookupExercise(doneId)?.muscleGroup ?? lookupExercise(id)?.muscleGroup ?? '';
    return {
      sessions: getExerciseSessions(history, { id, name }),
      max: getMaxWeightEver(history, doneId),
      e1rm: getMaxE1RMEver(history, doneId),
      weights: getExerciseWeightHistory(history, doneId),
      body: getBodyweightProgress(history, { id, name }),
      timed: group !== 'CARDIO' && isTimedExercise(doneId),
      load: loadKind({ id, name, muscleGroup: group, targetReps: '', defaultWeight: '' } as Exercise),
    };
  }, [history, id, name]);
  const { sessions, max, e1rm, weights, body } = data;

  if (sessions.length === 0) {
    return <p style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: '19px' }}>Pas encore de séance avec cet exercice.</p>;
  }

  const inUnit = (kg: number) => (unit === 'kg' ? kg : Math.round(kgToLbs(kg) * 10) / 10);
  const record = max > 0 ? formatWithUnit(max, unit) : body.unit ? `${body.best} ${body.unit}` : null;
  const points = max > 0 ? weights.map((p) => ({ date: p.date, value: inUnit(p.maxWeight) })) : body.points;

  return (
    <div>
      {(record || e1rm > 0) && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          {record && <Tile label="Record" value={record} />}
          {e1rm > 0 && <Tile label="1RM estimé" value={`≈ ${formatWithUnit(Math.round(e1rm), unit)}`} />}
        </div>
      )}
      {showChart && points.length > 1 && (
        <div style={{ marginBottom: 12 }}>
          <MiniLineChart points={points} unit={max > 0 ? weightUnitLabel(unit) : body.unit ?? ''} />
        </div>
      )}
      <p style={label}>{sessions.length > 1 ? `${sessions.length} DERNIÈRES SÉANCES` : 'DERNIÈRE SÉANCE'}</p>
      {sessions.map((s, i) => (
        <div key={s.entryId} style={{ padding: '9px 0', borderTop: i > 0 ? '1px solid var(--border-subtle)' : 'none' }}>
          <p style={{ color: 'var(--text-secondary)', fontSize: 12.5, fontWeight: 700 }}>{formatDay(s.date)}</p>
          <SetList sets={s.sets} load={data.load} timeUnit={data.timed ? 's' : undefined} />
          {s.note && <p style={{ color: 'var(--text-muted)', fontSize: 12, lineHeight: '17px', marginTop: 4, fontStyle: 'italic', overflowWrap: 'anywhere' }}>« {s.note} »</p>}
        </div>
      ))}
    </div>
  );
};

const Tile: React.FC<{ label: string; value: string }> = ({ label: text, value }) => (
  <div style={{ flex: 1, minWidth: 0, padding: '10px 12px', borderRadius: 12, background: 'var(--bg-elevated)', border: '1px solid var(--border)' }}>
    <p style={{ color: 'var(--text-muted)', fontSize: 11, fontWeight: 600 }}>{text}</p>
    <p style={{ color: 'var(--text-primary)', fontSize: 17, fontWeight: 800, marginTop: 2 }}>{value}</p>
  </div>
);

const label: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.2 };
const setList: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: '3px 14px', listStyle: 'none', margin: '3px 0 0', padding: 0 };
const setItem: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 12.5, lineHeight: '18px', whiteSpace: 'nowrap' };

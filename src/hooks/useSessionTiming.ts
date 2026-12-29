import { useState, useEffect } from 'react';
import { WorkoutDay, WorkoutSession } from '../data/types';
import { useWorkoutStore } from '../store/workoutStore';
import { protectedSupersetGroupIds, isCuttable } from '../utils/supersets';
import { plannedMinutes } from '../utils/gymAdapt';

// Forfaits qui ne servent qu'à répartir la durée de la séance entre les séries :
// le total, lui, vient de plannedMinutes (la durée annoncée avant de démarrer).
const SECONDS_PER_SET = 45;
const WARMUP_SECONDS = 6 * 60;

export interface SessionTiming {
  /** > 0 = en retard, < 0 = en avance, en secondes. */
  deltaSeconds: number;
  remainingSeconds: number;
  estimatedFinishTimestamp: number;
  /** Reste-t-il un exercice non essentiel pas encore entamé à couper ? */
  hasDroppableExercises: boolean;
}

/**
 * Estime le temps qu'il reste et si la séance est en avance ou en retard sur son
 * propre planning : la durée prévue est répartie entre les séries au prorata de
 * (45 s + repos), puis comparée à la progression réelle.
 */
export const useSessionTiming = (
  workout: WorkoutDay,
  session: WorkoutSession,
  customRestSeconds: Record<string, number>,
): SessionTiming => {
  const [now, setNow] = useState(() => Date.now());
  // Séance en pause : le temps écoulé reste figé (startTime n'est décalé qu'à la reprise),
  // sinon la pause comptait comme du retard (« En retard de … », bouton Raccourcir).
  const pausedAt = useWorkoutStore((s) => s.sessionPausedAt);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);

  const elapsedSeconds = ((pausedAt ?? now) - session.startTime) / 1000;
  // Même durée que sur l'écran d'avant séance, sinon la fin estimée la contredisait
  // (39 min calculées pour 61 annoncées). Le facteur se calcule sur le programme
  // seul : un repos personnalisé ou une série ajoutée déplacent toujours la fin.
  const announcedSeconds = plannedMinutes(workout) * 60;
  // Séance très courte : l'échauffement ne doit pas manger toute la durée.
  const warmupSeconds = Math.min(WARMUP_SECONDS, announcedSeconds / 4);
  const programSeconds = workout.exercises.reduce(
    (sum, ex) => sum + ex.sets * (SECONDS_PER_SET + ex.restSeconds),
    0,
  );
  const factor = programSeconds > 0 ? (announcedSeconds - warmupSeconds) / programSeconds : 1;

  let doneSets = 0;
  let plannedUpToNowSeconds = warmupSeconds;
  let totalPlannedSeconds = warmupSeconds;
  let hasDroppableExercises = false;
  // Même règle que shortenSession : on ne propose pas de raccourcir si la
  // seule chose coupable est la moitié d'un superset.
  const protectedGroupIds = protectedSupersetGroupIds(
    workout.exercises,
    (ex) => (session.exerciseProgress[ex.id] ?? []).some((e) => e.completed),
  );

  for (const ex of workout.exercises) {
    const entries = session.exerciseProgress[ex.id] ?? [];
    // Les séries de la séance, pas celles du programme : une série retirée ne revient pas.
    const totalSets = entries.length || ex.sets;
    const doneCount = entries.filter((e) => e.completed).length;
    const perSetSeconds = (SECONDS_PER_SET + (customRestSeconds[ex.id] ?? ex.restSeconds)) * factor;
    doneSets += doneCount;
    plannedUpToNowSeconds += doneCount * perSetSeconds;
    totalPlannedSeconds += totalSets * perSetSeconds;
    if (isCuttable(ex, protectedGroupIds) && doneCount === 0) hasDroppableExercises = true;
  }

  // Aucune série faite : l'échauffement n'est compté qu'à mesure qu'il passe, sinon on
  // annonçait « en avance de 6 min » dès la première seconde.
  if (doneSets === 0) plannedUpToNowSeconds = Math.min(Math.max(0, elapsedSeconds), warmupSeconds);

  const remainingSeconds = Math.max(0, totalPlannedSeconds - plannedUpToNowSeconds);

  return {
    deltaSeconds: elapsedSeconds - plannedUpToNowSeconds,
    remainingSeconds,
    estimatedFinishTimestamp: now + remainingSeconds * 1000,
    hasDroppableExercises,
  };
};

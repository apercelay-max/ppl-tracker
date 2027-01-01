// ─── Séance libre ──────────────────────────────────────────────────────────
// Une séance sans programme : on ajoute les exercices au fur et à mesure.
// Chaque séance libre reste une « séance » ordinaire (WorkoutDay) pour que
// l'historique, les stats et les records la lisent sans cas particulier.

import type { Exercise, WorkoutDay } from '../data/types';
import { EXERCISE_CATALOG, type CatalogExercise } from '../data/exercisesCatalog';
import { normalize } from './catalogMatch';

// Ces préfixes sont enregistrés dans l'historique : ne jamais les renommer.
const DAY_PREFIX = 'libre-s-';
const EXERCISE_PREFIX = 'libre-ex-';

export const FREE_TARGET_REPS = 'libre';
export const FREE_REST_CHOICES = [60, 90, 120, 180];
export const FREE_DEFAULT_REST = 90;

export const isFreeWorkoutId = (id: string): boolean => id.startsWith(DAY_PREFIX);

export const formatRest = (s: number): string =>
  s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60}` : ''}`;

export const createFreeWorkout = (now: number): WorkoutDay => ({
  id: `${DAY_PREFIX}${now}`,
  dayNumber: 0, // jamais 1 : une séance libre ne doit pas redémarrer le cycle du programme
  name: 'Séance libre',
  focus: 'Libre',
  muscleGroups: '',
  estimatedDuration: '',
  exercises: [],
});

export type FreePick = { catalog: CatalogExercise } | { name: string };

/**
 * L'identifiant dépend du mouvement, pas de la séance : le même exercice refait
 * un autre jour retrouve ses charges et ses records. Un nom tapé à la main qui
 * existe au catalogue est rattaché à sa fiche.
 */
export const makeFreeExercise = (pick: FreePick, sets: number, restSeconds: number): Exercise => {
  const catalog = 'catalog' in pick
    ? pick.catalog
    : EXERCISE_CATALOG.find((e) => normalize(e.name) === normalize(pick.name.trim()));
  const name = catalog ? catalog.name : (pick as { name: string }).name.trim();
  const slug = normalize(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return {
    id: `${EXERCISE_PREFIX}${catalog ? catalog.id : `nom-${slug}`}`,
    name,
    muscleGroup: catalog ? catalog.group.toUpperCase() : 'AUTRE',
    sets,
    targetReps: FREE_TARGET_REPS,
    restSeconds,
    restMode: 'normal',
    isSuperset: false,
    notes: '',
    essential: true, // rien à « raccourcir » dans une séance qu'on compose soi-même
  };
};

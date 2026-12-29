import type { WorkoutDay } from '../data/types';
import { kgToLbs, weightUnitLabel, type WeightUnit } from './weight';

// Petits formatages pour afficher le programme d'une séance sur l'accueil des
// grands écrans (iPad, Mac) — partagés par l'accueil du style actuel
// (HomeScreen.tsx) et par l'accueil Classique (HomeScreenClassic.tsx).

/** Nom d'exercice sans la précision entre parenthèses (« mains ≈ 1,5 × largeur
 *  d'épaules ») : utile en séance, mais elle allonge la ligne pour rien ici. */
export const shortExerciseName = (name: string): string =>
  name.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();

/** Les groupes musculaires sont stockés en capitales (« DOS — FINITION »). */
export const sentenceCase = (s: string): string => s.charAt(0) + s.slice(1).toLowerCase();

/** « 10-15 » → « 10–15 » (tiret demi-cadratin entre deux nombres). */
export const formatReps = (reps: string): string => reps.replace(/(\d)-(\d)/g, '$1–$2');

/** Un total soulevé (tonnage, en kg) arrondi à l'unité, dans l'unité choisie. */
export const formatTotal = (kg: number, unit: WeightUnit): string =>
  `${Math.round(unit === 'kg' ? kg : kgToLbs(kg)).toLocaleString('fr-FR')} ${weightUnitLabel(unit)}`;

/** Même total en gros chiffre : tonnes (ou milliers de livres) au-delà de 1 000, pour tenir dans une colonne. */
export const splitTotal = (kg: number, unit: WeightUnit): { num: string; unit: string } => {
  const v = unit === 'kg' ? kg : kgToLbs(kg);
  if (v < 1000) return { num: String(Math.round(v)), unit: weightUnitLabel(unit) };
  return { num: (v / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }), unit: unit === 'kg' ? 't' : 'k lbs' };
};

/** Le programme importé a été supprimé : on ne montre jamais son identifiant technique. */
export const DELETED_SESSION_NAME = 'Séance supprimée du programme';
export const deletedWorkout = { name: DELETED_SESSION_NAME, exercises: [] } as unknown as WorkoutDay;

/** Toutes les séances du programme sont faites : l'accueil annonce alors un nouveau cycle, au lieu de
 *  proposer une séance affichée en même temps comme « Fait ce cycle ». */
export const isCycleComplete = (program: { workouts: { id: string }[] }, cycleDoneIds: string[]): boolean =>
  program.workouts.length > 0 && program.workouts.every((w) => cycleDoneIds.includes(w.id));

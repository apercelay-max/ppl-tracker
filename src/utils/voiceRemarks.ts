// ─── Coach malin — les remarques sur la série qu'on vient de faire ─────────
//
// Des règles simples sur l'historique, pas un modèle d'IA : c'est instantané,
// ça marche hors ligne et aucun chiffre ne peut être inventé. On ne commente
// que les progrès ; en cas de baisse, on se tait.

import type { HistoryEntry, SetEntry } from '../data/types';
import { getLastExerciseSets, wasSubstituted } from './training';
import { formatWeightForDisplay, isWarmupSet, isWorkingSet } from './weight';
import { sayWeight } from './voiceCoach';

const num = (raw: string): number => Number(raw.trim().replace(',', '.') || NaN);

export const remarkOnSet = (
  history: HistoryEntry[],
  exerciseId: string,
  sets: SetEntry[],
  index: number,
  unit: 'kg' | 'lbs',
): string => {
  const set = sets[index];
  // Un échauffement n'est ni un record ni un progrès.
  if (!set || !isWorkingSet(set)) return '';
  const spokenUnit = unit === 'kg' ? 'kilos' : 'livres';
  const say = (kg: number) =>
    sayWeight(formatWeightForDisplay(String(Math.round(kg * 100) / 100), unit), spokenUnit);

  const weight = num(set.weight);
  const past = history
    .filter((h) => !wasSubstituted(h, exerciseId))
    .flatMap((h) => h.exerciseProgress[exerciseId] ?? [])
    .filter(isWorkingSet)
    .map((s) => num(s.weight))
    .filter(Number.isFinite);
  // Seulement la première fois qu'on passe la barre dans la séance, sinon le
  // « record » serait répété à chaque série.
  const before = sets.slice(0, index).filter(isWorkingSet).map((s) => num(s.weight)).filter(Number.isFinite);
  if (past.length && weight > Math.max(...past, ...before)) return `Nouveau record : ${say(weight)}`;

  // Même rang parmi les séries de travail, échauffements mis à part.
  const rank = sets.slice(0, index).filter((s) => !isWarmupSet(s)).length;
  const last = getLastExerciseSets(history, exerciseId)?.filter((s) => !isWarmupSet(s))[rank];
  if (!last || !isWorkingSet(last)) return '';
  const lastWeight = num(last.weight);
  const sameLoad = weight === lastWeight || set.weight.trim() === last.weight.trim();
  if (weight > lastWeight) return `${say(weight - lastWeight)} de plus que la dernière fois, bien joué`;
  const more = num(set.reps) - num(last.reps);
  if (sameLoad && more > 0) return `${more} répétition${more > 1 ? 's' : ''} de plus que la dernière fois`;
  return '';
};

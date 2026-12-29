// ─── Résumé du jour (préparé en arrière-plan) ──────────────────────────────
//
// Même répartition des rôles que le bilan du Coach : l'appli calcule (séance
// conseillée, charges, stats de la semaine), l'IA (Groq ou Gemini) rédige. Le résumé est
// préparé au démarrage et gardé pour la journée, pour qu'un tap sur le
// prénom l'ouvre instantanément.

import type { HistoryEntry } from '../data/types';
import type { Program } from '../data/programs';
import type { CoachAiDaily, DailyContext } from './coachDigest';
import { computeTonnage, getLastExerciseSets, suggestNextLoad } from './training';
import { usesBarbell, type GymProfile } from './gymAdapt';
import { formatWithUnit, kgToLbs, type WeightUnit } from './weight';

const DAILY_STORAGE = 'ppl-daily-brief';

/** Incrément de charge par défaut quand on ne connaît pas le matériel. */
const DEFAULT_INCREMENT_KG = 2.5;

export interface CachedDaily {
  daily: CoachAiDaily;
  /** Jour calendaire de génération (AAAA-MM-JJ). */
  day: string;
  /** Séances de l'historique à la génération : une nouvelle séance périme le résumé. */
  sessions: number;
  /** Dernière correction d'une séance passée : elle change les chiffres sans changer leur nombre. */
  edited?: number;
  /** Séance conseillée au moment de la génération. */
  workoutId?: string;
  /** Unité des chiffres cités par le texte (absent = kg). */
  unit?: WeightUnit;
  model: string;
}

export interface DailyPlanExercise {
  name: string;
  sets: number;
  reps: string;
  suggestedKg?: number;
  advice?: string;
}

export const todayKey = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Date de la dernière correction à la main dans l'historique, 0 s'il n'y en a pas. */
export const lastEditOf = (history: HistoryEntry[]): number =>
  history.reduce((max, e) => Math.max(max, e.editedAt ?? 0), 0);

export const readCachedDaily = (): CachedDaily | null => {
  try {
    const raw = localStorage.getItem(DAILY_STORAGE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedDaily;
    return parsed?.daily?.resume ? parsed : null;
  } catch {
    return null;
  }
};

/** Le résumé a été effacé (changement de compte) : l'écran qui le montre doit l'oublier aussi. */
export const DAILY_CLEARED_EVENT = 'ppl-daily-cleared';

export const writeCachedDaily = (cached: CachedDaily | null): void => {
  try {
    if (cached) localStorage.setItem(DAILY_STORAGE, JSON.stringify(cached));
    else localStorage.removeItem(DAILY_STORAGE);
  } catch {
    // Pas de cache : un appel de plus, sans conséquence.
  }
  if (!cached && typeof window !== 'undefined') window.dispatchEvent(new Event(DAILY_CLEARED_EVENT));
};

export interface DailyPlan {
  context: DailyContext;
  /** La semaine en kg, pour l'affichage (`context` est dans l'unité choisie). */
  week: { sessions: number; goal?: number; tonnageKg: number; previousTonnageKg: number };
  workoutId?: string;
  exercises: DailyPlanExercise[];
}

/** Le plus petit saut de charge possible dans la salle : même calcul que la
 *  carte d'exercice, pour ne pas donner deux conseils différents. */
const incrementFor = (exercise: { id: string; name: string }, gym?: GymProfile): number => {
  if (!gym) return DEFAULT_INCREMENT_KG;
  const bar = usesBarbell(exercise);
  return bar !== null && gym.plates.length > 0 ? Math.min(...gym.plates) * 2 : gym.otherIncrementKg;
};

/** Construit tout ce que l'appli sait calculer seule pour aujourd'hui. */
export const buildDailyPlan = (input: {
  history: HistoryEntry[];
  program: Program;
  cycleDoneIds: string[];
  weeklySessionGoal?: number;
  firstName?: string;
  /** Salle active : ses disques et son incrément décident des charges conseillées. */
  gym?: GymProfile;
  unit?: WeightUnit;
}): DailyPlan => {
  const { history, program, cycleDoneIds, weeklySessionGoal, firstName, gym, unit = 'kg' } = input;
  const inUnit = (kg: number) => (unit === 'kg' ? kg : Math.round(kgToLbs(kg) * 10) / 10);
  // Séances ET tonnage comptent de lundi à maintenant, comme les pastilles de
  // DailySummarySheet : deux fenêtres différentes donnaient « 0 séance, 10 000 kg ».
  // La comparaison porte sur la semaine d'avant AU MÊME MOMENT, sinon chaque
  // lundi annoncerait une chute. Dates construites au calendrier (heure d'été).
  const now = new Date();
  const monday = now.getDate() - ((now.getDay() + 6) % 7);
  const mondayThisWeek = new Date(now.getFullYear(), now.getMonth(), monday).getTime();
  const mondayLastWeek = new Date(now.getFullYear(), now.getMonth(), monday - 7).getTime();
  const sameMomentLastWeek = new Date(
    now.getFullYear(), now.getMonth(), now.getDate() - 7, now.getHours(), now.getMinutes()
  ).getTime();
  const tonnage = (entries: HistoryEntry[]) =>
    Math.round(entries.reduce((sum, e) => sum + (e.tonnage ?? computeTonnage(e.exerciseProgress)), 0));
  const thisWeek = history.filter((e) => e.date >= mondayThisWeek);
  const lastWeek = history.filter((e) => e.date >= mondayLastWeek && e.date <= sameMomentLastWeek);

  const next = program.workouts.find((w) => !cycleDoneIds.includes(w.id)) ?? program.workouts[0];
  const exercises: DailyPlanExercise[] = (next?.exercises ?? []).map((ex) => {
    const last = getLastExerciseSets(history, ex.id);
    const suggestion = last ? suggestNextLoad(last, ex.targetReps, ex.sets, incrementFor(ex, gym), (kg) => formatWithUnit(kg, unit)) : null;
    return {
      name: ex.name,
      sets: ex.sets,
      reps: ex.targetReps,
      suggestedKg: suggestion ? Math.round(suggestion.weight * 100) / 100 : undefined,
      advice: suggestion?.reason,
    };
  });

  const lastSession = history[0];
  const week = {
    sessions: thisWeek.length,
    goal: weeklySessionGoal,
    tonnageKg: tonnage(thisWeek),
    // Rien à comparer tant que la semaine n'a aucune séance (0 = pas de pourcentage).
    previousTonnageKg: thisWeek.length > 0 ? tonnage(lastWeek) : 0,
  };
  const context: DailyContext = {
    firstName: firstName?.trim() || undefined,
    unit,
    weekday: new Date().toLocaleDateString('fr-FR', { weekday: 'long' }),
    week: {
      sessions: week.sessions,
      goal: week.goal,
      tonnage: Math.round(inUnit(week.tonnageKg)),
      previousTonnage: Math.round(inUnit(week.previousTonnageKg)),
    },
    session: next
      ? {
          name: next.name,
          focus: next.focus,
          // Les `advice` restent côté appli : le modèle n'a besoin que des charges.
          exercises: exercises.slice(0, 8).map(({ advice: _a, suggestedKg, ...rest }) => ({
            ...rest,
            suggested: suggestedKg === undefined ? undefined : inUnit(suggestedKg),
          })),
        }
      : undefined,
    hoursSinceLastSession: lastSession
      ? Math.round((Date.now() - lastSession.date - lastSession.durationMs) / 3_600_000)
      : undefined,
  };

  return { context, week, workoutId: next?.id, exercises };
};

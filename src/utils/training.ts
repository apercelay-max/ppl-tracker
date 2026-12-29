import { formatWithUnit, isPerformedSet, isTimedTarget, isWarmupSet, isWorkingSet, repsCount, snapKg } from './weight';
import { ExerciseProgress, HistoryEntry, SetEntry, WorkoutDay } from '../data/types';
import { WORKOUTS, getBaseWorkout } from '../data/workouts';
import { findCatalogExercise } from './catalogMatch';
import { NAME_ID_PREFIX, baseGroupOf, isMuscleGroup, isTimedExercise, lookupExercise, primaryGroupOf, resolveExerciseMuscles, volumeGroupOf } from './muscleMap';
import { calendarDaysSince, dayNumber } from './streak';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Tonnage = somme (poids × reps) sur toutes les séries complétées où le
 * poids et les reps sont numériques. Les séries au poids du corps ("PDC")
 * ou sautées ne comptent pas dans le tonnage (convention classique), ni les
 * échauffements : bien s'échauffer ferait croire à une progression.
 */
/**
 * Vrai si, ce jour-là, l'exercice avait été REMPLACÉ par un autre mouvement.
 * Les séries sont enregistrées sous l'id de l'exercice prévu au programme :
 * sans ce filtre, une perf faite sur un autre mouvement viendrait gonfler la
 * courbe, le record et le 1RM estimé de l'exercice qu'on n'a pas fait.
 */
export const wasSubstituted = (entry: HistoryEntry, exerciseId: string): boolean =>
  !!entry.exerciseNameOverrides?.[exerciseId];

export const computeTonnage = (exerciseProgress: ExerciseProgress): number => {
  let total = 0;
  for (const [exId, entries] of Object.entries(exerciseProgress)) {
    if (isTimedExercise(exId)) continue; // 10 kg × 45 secondes ne font pas 450 kg
    for (const e of entries) {
      if (!isWorkingSet(e)) continue;
      const w = parseFloat(e.weight);
      const r = repsCount(e.reps);
      if (!isNaN(w) && !isNaN(r)) total += w * r;
    }
  }
  return Math.round(total);
};

/**
 * Charge d'entraînement (méthode session-RPE de Foster) :
 * charge = RPE (1-10) × durée de la séance en minutes.
 */
export const computeTrainingLoad = (rpe: number, durationMs: number): number => {
  const minutes = durationMs / 60000;
  return Math.round(rpe * minutes);
};

/** Au-delà, c'est une séance restée ouverte, pas une séance de 15 h. */
export const MAX_SESSION_MS = 3 * 60 * 60 * 1000;
/** Minutes par série quand la durée n'est pas exploitable, repos compris. */
export const MINUTES_PER_SET = 2.5;

/** Durée à retenir pour la charge : la mesurée si elle est plausible, sinon estimée par les séries. */
export const effectiveMinutes = (e: Pick<HistoryEntry, 'durationMs' | 'exerciseProgress'>): number =>
  e.durationMs > 0 && e.durationMs <= MAX_SESSION_MS
    ? e.durationMs / 60000
    : Object.values(e.exerciseProgress).flat().filter(isPerformedSet).length * MINUTES_PER_SET;

/** Charge enregistrée d'une séance, recalculée à la lecture si sa durée est aberrante
 *  (l'historique n'est pas réécrit). Sans RPE saisi ni charge : undefined. */
export const recordedLoad = (e: HistoryEntry): number | undefined => {
  if (typeof e.trainingLoad !== 'number') return undefined;
  if (!(e.durationMs > MAX_SESSION_MS)) return e.trainingLoad;
  // Sans RPE retrouvé, on le déduit de la charge enregistrée.
  const rpe = e.rpe ?? e.trainingLoad / (e.durationMs / 60000);
  return Math.round(rpe * effectiveMinutes(e));
};

export interface WeekBucket {
  label: string;
  weeksAgo: number;
  tonnage: number;
  trainingLoad: number;
  sessionCount: number;
  hasLoad: boolean;
}

/**
 * Regroupe l'historique par semaine glissante (0 = aujourd'hui et les 6 jours
 * d'avant, en jours du calendrier, comme Objectifs et l'anneau de l'accueil).
 * Retourné du plus ancien au plus récent, prêt pour un graphique en barres.
 */
export const bucketByWeek = (history: HistoryEntry[], weeks = 8): WeekBucket[] => {
  const today = dayNumber(Date.now());
  const buckets: WeekBucket[] = Array.from({ length: weeks }, (_, i) => ({
    label: i === 0 ? 'Cette sem.' : `S-${i}`,
    weeksAgo: i,
    tonnage: 0,
    trainingLoad: 0,
    sessionCount: 0,
    hasLoad: false,
  }));

  for (const entry of history) {
    const weeksAgo = Math.floor((today - dayNumber(entry.date)) / 7);
    if (weeksAgo < 0 || weeksAgo >= weeks) continue;
    const bucket = buckets[weeksAgo];
    bucket.tonnage += entry.tonnage ?? computeTonnage(entry.exerciseProgress);
    bucket.sessionCount += 1;
    const load = recordedLoad(entry);
    if (load !== undefined) {
      bucket.trainingLoad += load;
      bucket.hasLoad = true;
    }
  }

  return buckets.slice().reverse(); // plus ancien → plus récent
};

export interface SessionComparison {
  previous?: { tonnage: number; trainingLoad?: number; date: number };
  first?: { tonnage: number; trainingLoad?: number; date: number };
  tonnagePctVsPrevious?: number;
  tonnagePctVsFirst?: number;
}

/**
 * Compare le tonnage (et la charge d'entraînement si dispo) de la séance
 * qu'on vient de terminer à la séance précédente du même jour (dayId) et
 * à la toute première séance de ce jour jamais enregistrée. `history`
 * doit déjà contenir la séance courante en position 0 (c'est le cas juste
 * après finishSession()).
 */
export const compareSessionToHistory = (
  history: HistoryEntry[],
  dayId: string,
  currentTonnage: number
): SessionComparison => {
  const sameDay = history.filter((h) => h.dayId === dayId);
  if (sameDay.length < 2) return {};

  const previous = sameDay[1];
  const first = sameDay[sameDay.length - 1];
  const previousTonnage = previous.tonnage ?? computeTonnage(previous.exerciseProgress);
  const result: SessionComparison = {
    previous: { tonnage: previousTonnage, trainingLoad: recordedLoad(previous), date: previous.date },
  };
  if (previousTonnage) {
    result.tonnagePctVsPrevious = Math.round(((currentTonnage - previousTonnage) / previousTonnage) * 100);
  }
  if (first !== previous) {
    const firstTonnage = first.tonnage ?? computeTonnage(first.exerciseProgress);
    result.first = { tonnage: firstTonnage, trainingLoad: recordedLoad(first), date: first.date };
    if (firstTonnage) {
      result.tonnagePctVsFirst = Math.round(((currentTonnage - firstTonnage) / firstTonnage) * 100);
    }
  }
  return result;
};

// ─── Même exercice sous plusieurs identifiants ──────────────────────────────
//
// Le même mouvement a souvent un id par séance (Push A / Push B, imports
// Hevy/Strong) : on les réunit À LA LECTURE par le nom exact (accents, casse et
// espaces mis à part), sans toucher aux identifiants enregistrés.

// Gardé en mémoire : les courbes le redemandent pour chaque série de chaque séance.
const nameKeys = new Map<string, string>();
export const nameKey = (name: string): string => {
  let key = nameKeys.get(name);
  if (key === undefined) {
    key = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    nameKeys.set(name, key);
  }
  return key;
};

/**
 * Clé d'un exercice tel qu'il est FAIT : son identifiant, ou « nom:… » s'il est
 * remplacé (l'identifiant reste alors celui de l'exercice prévu). Sert de clé aux
 * notes personnelles, et d'identifiant virtuel aux fonctions de lecture ci-dessous.
 */
export const noteKeyFor = (exerciseId: string, replacementName?: string | null): string =>
  replacementName && nameKey(replacementName) ? `${NAME_ID_PREFIX}${nameKey(replacementName)}` : exerciseId;

/** L'exercice réellement fait ce jour-là sous cet identifiant. */
const doneIdIn = (entry: HistoryEntry, id: string): string => noteKeyFor(id, entry.exerciseNameOverrides?.[id]);

// Le nom est lu dans la séance de l'entrée : d'anciens ids ont désigné d'autres mouvements.
const nameInEntry = (entry: HistoryEntry, id: string): string | undefined =>
  entry.exerciseNameOverrides?.[id]
  || (getBaseWorkout(entry.dayId)?.exercises.find((e) => e.id === id)?.name ?? lookupExercise(id)?.name);

/** Mouvement cherché dans l'historique : par son identifiant, son nom, ou les deux. */
interface ExerciseRef { id: string | null; key: string | null }

const refByName = (name: string): ExerciseRef => ({ id: null, key: nameKey(name) || null });

const refById = (exerciseId: string): ExerciseRef => {
  if (exerciseId.startsWith(NAME_ID_PREFIX)) return refByName(exerciseId.slice(NAME_ID_PREFIX.length));
  const name = lookupExercise(exerciseId)?.name;
  return { id: exerciseId, key: name ? nameKey(name) : null };
};

/** Avec le nom affiché en plus : si ce n'est pas un nom de cet identifiant, c'est un
 *  remplaçant, et les séries de l'exercice prévu ne doivent pas s'y mélanger. */
const refByExercise = (history: HistoryEntry[], ex: { id: string; name: string }): ExerciseRef => {
  const key = nameKey(ex.name);
  const known = lookupExercise(ex.id)?.name;
  const ownsName = !ex.id.startsWith(NAME_ID_PREFIX) && (
    !known || nameKey(known) === key
    || history.some((entry) => {
      if (!entry.exerciseProgress[ex.id] || wasSubstituted(entry, ex.id)) return false;
      return nameKey(nameInEntry(entry, ex.id) ?? '') === key;
    })
  );
  return { id: ownsName ? ex.id : null, key };
};

/** Où ce mouvement a été fait dans une séance. Le nom RÉELLEMENT fait décide : une
 *  série faite en remplacement compte pour le remplaçant, pas pour l'exercice prévu. */
const matchesInEntry = (entry: HistoryEntry, ref: ExerciseRef): { doneId: string; sets: SetEntry[] }[] => {
  const out: { doneId: string; sets: SetEntry[] }[] = [];
  for (const [id, sets] of Object.entries(entry.exerciseProgress)) {
    if (id !== ref.id || wasSubstituted(entry, id)) {
      const name = ref.key && nameInEntry(entry, id);
      if (!name || nameKey(name) !== ref.key) continue;
    }
    out.push({ doneId: doneIdIn(entry, id), sets });
  }
  return out;
};

/** Toutes les séries de ce mouvement dans une séance, sans les échauffements, ou null s'il n'y est pas. */
const setsInEntry = (entry: HistoryEntry, ref: ExerciseRef): SetEntry[] | null => {
  const found = matchesInEntry(entry, ref);
  if (found.length === 0) return null;
  const sets = found.length === 1 ? found[0].sets : found.flatMap((m) => m.sets);
  // Relu des milliers de fois par les courbes : pas de copie quand il n'y a rien à retirer.
  return sets.some(isWarmupSet) ? sets.filter((s) => !isWarmupSet(s)) : sets;
};

/** Séries de la séance la plus récente où `read` en trouve de réellement faites. */
const lastSets = (history: HistoryEntry[], read: (entry: HistoryEntry) => SetEntry[] | null): SetEntry[] | null => {
  for (const entry of history) {
    const sets = read(entry);
    // Une série « passée » (reps « — ») est marquée completed mais n'a rien de
    // réellement fait : sans ce filtre, un exercice sauté (ou coupé par
    // « Raccourcir la séance ») masquait la vraie dernière perf.
    if (sets && sets.some(isWorkingSet)) {
      // Préremplissage : un 60,01 hérité d'une saisie en lbs se relit 60.
      return sets.map((s) => {
        const w = parseFloat(s.weight);
        return !isNaN(w) && snapKg(w) !== w ? { ...s, weight: String(snapKg(w)) } : s;
      });
    }
  }
  return null;
};

/**
 * Retrouve les séries de la dernière séance où cet exercice a été fait
 * (peu importe le jour PPL), pour afficher "Dernière fois : Xkg × Y" sur
 * chaque ligne de série. `history` est déjà trié du plus récent au plus
 * ancien (unshift à chaque fin de séance). Les échauffements n'y sont pas : la
 * 1re série de travail se compare à la 1re série de travail.
 */
export const getLastExerciseSets = (history: HistoryEntry[], exerciseId: string): SetEntry[] | null => {
  // D'abord le même identifiant : Push A et Push B peuvent viser d'autres reps.
  // Le même mouvement sous un autre id ne sert que s'il n'a jamais été fait ici.
  const ref = refById(exerciseId);
  return lastSets(history, (entry) => setsInEntry(entry, { id: ref.id, key: null }))
    ?? lastSets(history, (entry) => setsInEntry(entry, ref));
};

/** Même chose pour un exercice de remplacement, connu seulement par son nom. */
export const getLastSetsByName = (history: HistoryEntry[], name: string): SetEntry[] | null =>
  lastSets(history, (entry) => setsInEntry(entry, refByName(name)));

/** Remplaçants déjà utilisés à la place de cet exercice, le plus récent d'abord :
 *  la même machine est souvent prise, autant reproposer le même échange. */
export const getUsedReplacements = (history: HistoryEntry[], exerciseId: string): string[] => {
  const names = new Map<string, string>();
  for (const entry of history) {
    const name = entry.exerciseNameOverrides?.[exerciseId];
    if (!name || names.has(nameKey(name)) || !entry.exerciseProgress[exerciseId]?.some(isPerformedSet)) continue;
    names.set(nameKey(name), name);
  }
  return [...names.values()];
};

/** Dernières séances de cet exercice, de la plus récente à la plus ancienne. Les
 *  échauffements y sont : c'est un carnet à relire, pas une statistique. */
export const getExerciseSessions = (
  history: HistoryEntry[],
  ex: { id: string; name: string },
  limit = 8
): { entryId: string; date: number; note?: string; sets: SetEntry[] }[] => {
  const ref = refByExercise(history, ex);
  const out: { entryId: string; date: number; note?: string; sets: SetEntry[] }[] = [];
  for (const entry of history) {
    if (out.length >= limit) break;
    const sets = matchesInEntry(entry, ref).flatMap((m) => m.sets).filter(isPerformedSet);
    if (sets.length === 0) continue;
    out.push({ entryId: entry.id, date: entry.date, ...(entry.note ? { note: entry.note } : {}), sets });
  }
  return out;
};

/**
 * Progression sans charge : elle se lit en répétitions (ou en secondes pour le
 * gainage). Sert aussi à dater la dernière fois, avec ou sans charge.
 */
export const getBodyweightProgress = (history: HistoryEntry[], ex: { id: string; name: string }) => {
  const ref = refByExercise(history, ex);
  const points: { date: number; value: number }[] = [];
  const units = new Set<'reps' | 's'>();
  let lastDate: number | null = null;
  for (const entry of history) {
    let best = 0;
    for (const { doneId, sets } of matchesInEntry(entry, ref)) {
      for (const s of sets) {
        if (!isWorkingSet(s)) continue;
        lastDate = Math.max(lastDate ?? 0, entry.date);
        const timed = isTimedExercise(doneId) || isTimedTarget(s.reps);
        const n = parseInt(s.reps, 10) * (/min/i.test(s.reps) ? 60 : 1);
        if (!(n > 0)) continue;
        units.add(timed ? 's' : 'reps');
        best = Math.max(best, n);
      }
    }
    if (best > 0) points.push({ date: entry.date, value: best });
  }
  // Secondes et répétitions mélangées : ni courbe ni record comparables.
  const unit = units.size === 1 ? [...units][0] : null;
  return {
    lastDate,
    unit,
    points: unit ? points.reverse() : [], // plus ancien → plus récent
    best: unit ? Math.max(...points.map((p) => p.value)) : 0,
  };
};

export type LoadStatus = {
  level: 'up' | 'stable' | 'down' | 'spike';
  label: string;
  detail: string;
};

/**
 * Statut de charge simplifié, inspiré du ratio charge aiguë / charge
 * chronique (ACWR) : compare la charge de la semaine en cours à la
 * moyenne des 3 semaines précédentes. Renvoie null si pas assez de
 * données pour être honnête plutôt que d'inventer un statut.
 */
export const computeLoadStatus = (buckets: WeekBucket[]): LoadStatus | null => {
  const thisWeek = buckets[buckets.length - 1];
  const prevWeeks = buckets.slice(0, buckets.length - 1).filter((b) => b.hasLoad);
  if (!thisWeek?.hasLoad || prevWeeks.length < 2) return null;

  const avgPrev = prevWeeks.reduce((s, b) => s + b.trainingLoad, 0) / prevWeeks.length;
  if (avgPrev === 0) return null;

  const ratio = thisWeek.trainingLoad / avgPrev;
  if (ratio > 1.5) {
    return { level: 'spike', label: '⚠️ Pic de charge', detail: 'Cette semaine est bien plus intense que la moyenne récente. Pense à bien récupérer.' };
  }
  if (ratio > 1.15) {
    return { level: 'up', label: '📈 Charge en hausse', detail: 'Tu pousses un peu plus fort que la moyenne récente.' };
  }
  if (ratio < 0.7) {
    return { level: 'down', label: '📉 Charge en baisse', detail: 'Moins de charge que la moyenne récente (deload ou séances manquées ?).' };
  }
  return { level: 'stable', label: '✅ Charge stable', detail: 'Ta charge d\'entraînement est régulière ces dernières semaines.' };
}

// ─── Progression par exercice ────────────────────────────────────────────────

export interface ExerciseHistoryPoint {
  date: number;
  maxWeight: number; // poids numérique max soulevé ce jour-là sur cet exercice
}

/**
 * Reconstruit la liste "nom d'exercice" → id, une seule fois, pour les
 * sélecteurs (dashboard). Ordre = ordre de définition dans workouts.ts.
 */
export const ALL_EXERCISES = WORKOUTS.flatMap((w) => w.exercises).reduce(
  (acc, ex) => (acc.some((e) => e.id === ex.id) ? acc : [...acc, { id: ex.id, name: ex.name, muscleGroup: baseGroupOf(ex.muscleGroup) }]),
  [] as { id: string; name: string; muscleGroup: string }[]
);

/**
 * Exercices connus pour un historique donné : ceux du programme Strict, plus
 * tous ceux réellement faits, quel que soit le programme d'où ils viennent
 * (bibliothèque, catalogue, importés). Sans ça, records, progression et 1RM
 * restaient vides dès qu'on suivait un autre programme que Strict.
 */
const allExercisesCache = new WeakMap<HistoryEntry[], { id: string; name: string; muscleGroup: string }[]>();
export const getAllExercises = (history: HistoryEntry[]): { id: string; name: string; muscleGroup: string }[] => {
  const cached = allExercisesCache.get(history);
  if (cached) return cached;
  // Dès qu'il y a de l'historique, on ne garde des exercices Strict que ceux
  // réellement faits (sinon la liste est noyée d'exercices d'un programme
  // qu'on ne suit pas).
  const done = new Set<string>();
  // Une série passée, d'échauffement ou faite sur un mouvement de remplacement ne
  // compte pas : l'exercice apparaîtrait sans aucune perf à montrer.
  for (const entry of history) {
    for (const [id, sets] of Object.entries(entry.exerciseProgress)) {
      if (!wasSubstituted(entry, id) && sets.some(isWorkingSet)) done.add(id);
    }
  }
  const list = history.length === 0 ? [...ALL_EXERCISES] : ALL_EXERCISES.filter((e) => done.has(e.id));
  const seen = new Set(list.map((e) => e.id));
  for (const entry of history) {
    const workout = getBaseWorkout(entry.dayId);
    if (!workout) continue;
    for (const ex of workout.exercises) {
      if (seen.has(ex.id) || !done.has(ex.id)) continue;
      seen.add(ex.id);
      list.push({ id: ex.id, name: ex.name, muscleGroup: baseGroupOf(primaryGroupOf(ex.id) ?? ex.muscleGroup) });
    }
  }
  // Exercices retirés d'un programme (ou dont la séance a disparu) : sans ce
  // dernier passage, leurs records et leurs courbes devenaient introuvables.
  for (const entry of history) {
    for (const [id, sets] of Object.entries(entry.exerciseProgress)) {
      if (seen.has(id) || !done.has(id)) continue;
      const known = lookupExercise(id);
      const hit = known ? null : findCatalogExercise(id, '');
      const name = known?.name ?? hit?.name;
      if (!name) continue;
      seen.add(id);
      list.push({ id, name, muscleGroup: baseGroupOf(known?.muscleGroup ?? hit!.group) });
    }
  }
  const names = new Set<string>();
  const unique = list.filter((e) => {
    const key = nameKey(e.name);
    if (names.has(key)) return false;
    names.add(key);
    return true;
  });
  // Les remplaçants qu'aucun programme ne contient : leur seul identifiant est leur nom.
  for (const entry of history) {
    for (const [id, name] of Object.entries(entry.exerciseNameOverrides ?? {})) {
      const key = name ? nameKey(name) : '';
      if (!key || names.has(key) || !entry.exerciseProgress[id]?.some(isWorkingSet)) continue;
      names.add(key);
      unique.push({ id: noteKeyFor(id, name), name, muscleGroup: entryGroupOf(entry, id) ?? 'AUTRE' });
    }
  }
  allExercisesCache.set(history, unique);
  return unique;
};

/**
 * Historique du poids max (numérique) soulevé sur un exercice donné,
 * du plus ancien au plus récent (prêt pour un graphique). Ignore les
 * séries au poids du corps ("PDC") ou non numériques — seule la charge
 * chiffrée est comparable dans le temps.
 */
/**
 * Poids max (numérique) jamais soulevé sur un exercice, toutes séances
 * confondues. Sert à détecter les records personnels (PR) en direct
 * pendant une séance — 0 si l'exercice n'a encore jamais été fait avec un
 * poids chiffré (pas de "record" à annoncer dans ce cas).
 */
export const getMaxWeightEver = (history: HistoryEntry[], exerciseId: string): number => {
  let max = 0;
  if (isTimedExercise(exerciseId)) return max;
  const ref = refById(exerciseId);
  for (const entry of history) {
    const sets = setsInEntry(entry, ref);
    if (!sets) continue;
    for (const s of sets) {
      if (!isWorkingSet(s)) continue;
      const w = snapKg(parseFloat(s.weight));
      if (!isNaN(w) && w > max) max = w;
    }
  }
  return max;
};

/** Même chose pour un exercice de remplacement, connu par son nom. 0 si aucune charge. */
export const getMaxWeightByName = (history: HistoryEntry[], name: string): number =>
  nameKey(name) ? getMaxWeightEver(history, `${NAME_ID_PREFIX}${nameKey(name)}`) : 0;

/** Plus grand nombre de répétitions faites SANS charge (tractions, pompes…), 0 si aucune.
 *  Les séries lestées n'entrent pas : 8 tractions avec 10 kg ne se comparent pas à 12 sans rien. */
export const getMaxRepsEver = (history: HistoryEntry[], exerciseId: string, replacementName?: string | null): number => {
  const doneId = noteKeyFor(exerciseId, replacementName);
  if (isTimedExercise(doneId)) return 0; // des secondes
  const ref = refById(doneId);
  let max = 0;
  for (const entry of history) {
    for (const s of setsInEntry(entry, ref) ?? []) {
      if (!isWorkingSet(s) || parseFloat(s.weight) > 0) continue;
      const reps = repsCount(s.reps);
      if (reps > max) max = reps;
    }
  }
  return max;
};

export const getExerciseWeightHistory = (history: HistoryEntry[], exerciseId: string): ExerciseHistoryPoint[] => {
  const points: ExerciseHistoryPoint[] = [];
  if (isTimedExercise(exerciseId)) return points;
  const ref = refById(exerciseId);
  for (const entry of history) {
    const sets = setsInEntry(entry, ref);
    if (!sets) continue;
    let max = 0;
    for (const s of sets) {
      if (!isWorkingSet(s)) continue;
      const w = snapKg(parseFloat(s.weight));
      if (!isNaN(w) && w > max) max = w;
    }
    if (max > 0) points.push({ date: entry.date, maxWeight: max });
  }
  return points.reverse(); // plus ancien → plus récent
};

export interface E1RMPoint {
  date: number;
  e1rm: number; // 1RM estimé (formule d'Epley), arrondi à 0.1 kg
}

/**
 * 1RM estimé (formule d'Epley : poids × (1 + reps/30)) pour un exercice,
 * jour par jour — on garde la meilleure estimation de la séance. Séries au
 * poids du corps ("PDC") ou non chiffrées ignorées (pas de poids numérique
 * = pas d'estimation fiable).
 *
 * C'est une ESTIMATION, pas une vraie mesure de force maximale — Epley
 * reste la formule la plus utilisée mais devient moins fiable au-delà
 * d'une dizaine de répétitions. À lire comme une tendance, pas un chiffre
 * exact.
 */
export const getExerciseE1RMHistory = (history: HistoryEntry[], exerciseId: string): E1RMPoint[] => {
  const points: E1RMPoint[] = [];
  if (isTimedExercise(exerciseId)) return points;
  const ref = refById(exerciseId);
  for (const entry of history) {
    const sets = setsInEntry(entry, ref);
    if (!sets) continue;
    let best = 0;
    for (const s of sets) {
      if (!isWorkingSet(s)) continue;
      const w = parseFloat(s.weight);
      const r = repsCount(s.reps);
      if (isNaN(w) || isNaN(r) || r <= 0) continue;
      const e1rm = w * (1 + r / 30);
      if (e1rm > best) best = e1rm;
    }
    if (best > 0) points.push({ date: entry.date, e1rm: Math.round(best * 10) / 10 });
  }
  return points.reverse(); // plus ancien → plus récent
};

/** Meilleur 1RM estimé jamais atteint sur un exercice (formule d'Epley). */
export const getMaxE1RMEver = (history: HistoryEntry[], exerciseId: string): number => {
  let max = 0;
  if (isTimedExercise(exerciseId)) return max;
  const ref = refById(exerciseId);
  for (const entry of history) {
    const sets = setsInEntry(entry, ref);
    if (!sets) continue;
    for (const s of sets) {
      if (!isWorkingSet(s)) continue;
      const w = parseFloat(s.weight);
      const r = repsCount(s.reps);
      if (isNaN(w) || isNaN(r) || r <= 0) continue;
      const e1rm = w * (1 + r / 30);
      if (e1rm > max) max = e1rm;
    }
  }
  return Math.round(max * 10) / 10;
};

export interface PersonalRecordEvent {
  exerciseId: string;
  exerciseName: string;
  weight: number;       // nouveau poids max (numérique) atteint
  previousMax: number;  // poids max d'avant ce record
  date: number;
}

/** Chaque dépassement d'un record, du plus ancien au plus récent. */
const personalRecords = (history: HistoryEntry[]): PersonalRecordEvent[] => {
  const runningMax: Record<string, number> = {};
  const events: PersonalRecordEvent[] = [];

  for (const entry of [...history].reverse()) { // plus ancien → plus récent
    const inEntry = new Map<string, { exerciseId: string; name?: string; max: number }>();
    for (const [id, sets] of Object.entries(entry.exerciseProgress)) {
      const exerciseId = doneIdIn(entry, id);
      if (isTimedExercise(exerciseId)) continue;
      const name = nameInEntry(entry, id);
      const key = name ? nameKey(name) : id;
      for (const s of sets) {
        if (!isWorkingSet(s)) continue;
        const w = snapKg(parseFloat(s.weight));
        if (!isNaN(w) && w > (inEntry.get(key)?.max ?? 0)) inEntry.set(key, { exerciseId, name, max: w });
      }
    }
    for (const [key, { exerciseId, name, max }] of inEntry) {
      const previousMax = runningMax[key] ?? 0;
      if (previousMax > 0 && max > previousMax) {
        events.push({ exerciseId, exerciseName: name ?? 'Exercice supprimé', weight: max, previousMax, date: entry.date });
      }
      if (max > previousMax) runningMax[key] = max;
    }
  }

  return events;
};

/**
 * Retrouve le dernier record personnel (PR) chiffré battu, tous exercices
 * confondus — même définition que la détection en direct pendant une
 * séance (voir handleSetComplete dans SessionScreen.tsx) : un nouveau poids
 * qui dépasse le max précédent, à condition qu'il y ait bien un max
 * précédent à battre (sinon la toute première fois qu'un exercice est fait
 * compterait à tort comme un "record"). Parcourt l'historique du plus
 * ancien au plus récent en gardant le max courant par exercice, et retient
 * le dernier dépassement rencontré. Renvoie null si aucun record trouvé.
 */
export const getMostRecentPersonalRecord = (history: HistoryEntry[]): PersonalRecordEvent | null =>
  personalRecords(history).pop() ?? null;

/**
 * Nombre total de records personnels battus, tous exercices confondus —
 * même définition que getMostRecentPersonalRecord, mais compte chaque
 * dépassement au lieu de ne garder que le dernier.
 */
export const countPersonalRecords = (history: HistoryEntry[]): number => personalRecords(history).length;

export interface FeaturedExerciseProgress {
  exerciseId: string;
  exerciseName: string;
  e1rmHistory: E1RMPoint[]; // fenêtre des `weeks` dernières semaines uniquement
  currentE1RM: number;
  deltaKg: number; // progression sur la fenêtre (toujours > 0)
  weeksSpan: number;
}

/**
 * Choisit automatiquement l'exercice à mettre en avant dans le widget
 * "Progression sur un exercice" de l'accueil : celui dont le 1RM estimé a
 * le plus progressé sur les `weeks` dernières semaines, parmi les
 * exercices encore pratiqués récemment (dernier passage dans les
 * `recentDays` derniers jours) — pour ne pas mettre en avant un exercice
 * abandonné qui progressait il y a longtemps. Renvoie null si aucun
 * exercice n'a une vraie progression récente à montrer, plutôt que
 * d'inventer un exercice au hasard.
 */
export const getFeaturedExerciseProgress = (
  history: HistoryEntry[],
  weeks = 8,
  recentDays = 21
): FeaturedExerciseProgress | null => {
  const cutoff = Date.now() - weeks * WEEK_MS;
  const recentCutoff = Date.now() - recentDays * 86400000;
  let best: FeaturedExerciseProgress | null = null;

  for (const ex of getAllExercises(history)) {
    const windowed = getExerciseE1RMHistory(history, ex.id).filter((p) => p.date >= cutoff);
    if (windowed.length < 2) continue;
    const last = windowed[windowed.length - 1];
    if (last.date < recentCutoff) continue; // pas fait récemment, on ne le met pas en avant

    const first = windowed[0];
    const deltaKg = Math.round((last.e1rm - first.e1rm) * 10) / 10;
    if (deltaKg <= 0) continue; // on ne met en avant qu'une vraie progression

    if (!best || deltaKg > best.deltaKg) {
      best = { exerciseId: ex.id, exerciseName: ex.name, e1rmHistory: windowed, currentE1RM: last.e1rm, deltaKg, weeksSpan: weeks };
    }
  }

  return best;
};

// ─── Plateaux ───────────────────────────────────────────────────────────────

export interface PlateauExercise {
  exerciseId: string;
  exerciseName: string;
  /** Meilleur 1RM estimé sur la fenêtre observée. */
  bestE1RM: number;
  /** Depuis combien de semaines ce meilleur n'a pas été battu. */
  weeksStuck: number;
  /** Nombre de séances faites sur cet exercice pendant la fenêtre. */
  sessions: number;
}

/**
 * Exercices qui stagnent : le meilleur 1RM estimé n'a pas été battu depuis au
 * moins `minWeeks` semaines, alors que l'exercice est toujours travaillé.
 *
 * Trois garde-fous, parce qu'un « plateau » annoncé à tort est pire que pas
 * d'alerte du tout :
 *  - il faut au moins `minSessions` séances de pratique continue (aucun trou de
 *    plus de `recentDays` jours) — une reprise après une pause n'est pas un
 *    plateau ;
 *  - l'exercice doit avoir été fait récemment, sinon ce n'est pas un plateau
 *    mais un exercice abandonné ;
 *  - les séances où l'exercice a été remplacé sont déjà comptées en amont pour
 *    le remplaçant, par getExerciseE1RMHistory.
 *
 * Le 1RM estimé est une ESTIMATION (formule d'Epley) : à lire comme une
 * tendance, pas comme une mesure de force.
 */
export const detectPlateaus = (
  history: HistoryEntry[],
  { minWeeks = 4, minSessions = 4, recentDays = 21 } = {}
): PlateauExercise[] => {
  const now = Date.now();
  const recentCutoff = now - recentDays * 86400000;
  const out: PlateauExercise[] = [];

  for (const ex of getAllExercises(history)) {
    const all = getExerciseE1RMHistory(history, ex.id);
    // Seulement le dernier bloc de pratique continue.
    let start = 0;
    for (let i = 1; i < all.length; i++) {
      if (all[i].date - all[i - 1].date > recentDays * 86400000) start = i;
    }
    const points = all.slice(start);
    if (points.length < minSessions) continue;

    const last = points[points.length - 1];
    if (last.date < recentCutoff) continue; // abandonné, pas en plateau

    // Meilleur de ce bloc sur cet exercice, et depuis quand il tient.
    let bestE1RM = 0;
    let bestDate = 0;
    for (const p of points) {
      if (p.e1rm > bestE1RM) { bestE1RM = p.e1rm; bestDate = p.date; }
    }
    if (bestE1RM <= 0) continue;

    const weeksStuck = Math.floor((now - bestDate) / WEEK_MS);
    if (weeksStuck < minWeeks) continue;

    // Nettement sous le meilleur, c'est une décharge ou une mauvaise passe, pas un
    // plateau. Seuil en proportion : 4 kg ne veulent pas dire la même chose aux
    // élévations latérales et à la presse.
    if (last.e1rm < bestE1RM * 0.93) continue;

    const sessions = points.filter((p) => p.date >= bestDate).length;
    if (sessions < 2) continue; // le record est la dernière séance : rien à dire

    out.push({ exerciseId: ex.id, exerciseName: ex.name, bestE1RM, weeksStuck, sessions });
  }

  // Le plus long plateau d'abord : c'est celui sur lequel agir en priorité.
  return out.sort((a, b) => b.weeksStuck - a.weeksStuck);
};

// ─── Groupes musculaires pas travaillés récemment ───────────────────────────

// Liste ordonnée des groupes musculaires du programme Strict — c'est l'ordre
// d'affichage historique, on ne le change pas.
export const ALL_MUSCLE_GROUPS: string[] = Array.from(new Set(WORKOUTS.flatMap((w) => w.exercises.map((e) => baseGroupOf(e.muscleGroup)))));

/** Muscle réellement travaillé par une série enregistrée : celui du remplaçant si
 *  l'exercice a été changé en séance. null pour ce qui n'est pas un muscle. */
const entryGroupOf = (entry: HistoryEntry, exerciseId: string): string | null => {
  const substitute = entry.exerciseNameOverrides?.[exerciseId];
  const group = (substitute
    ? resolveExerciseMuscles(exerciseId, substitute).find((c) => c.weight === 1)?.group
    : undefined) ?? primaryGroupOf(exerciseId);
  return group && isMuscleGroup(group) ? baseGroupOf(group) : null;
};

/**
 * Groupes à afficher pour un historique donné : uniquement ceux réellement
 * travaillés (au moins une série validée), dans l'ordre historique du
 * programme Strict puis les autres.
 *
 * On n'affiche plus les groupes que Strict nomme mais que l'utilisateur n'a
 * jamais travaillés : ils produisaient une quinzaine de lignes rouges
 * « jamais travaillé » (GENOU – MOBILITÉ, DOS – FINITION…) sur des profils
 * qui ne suivent pas ce programme.
 */
export const groupsForHistory = (history: HistoryEntry[]): string[] => {
  const worked = new Set<string>();
  for (const entry of history) {
    for (const [exId, sets] of Object.entries(entry.exerciseProgress)) {
      if (!sets.some(isWorkingSet)) continue;
      const group = entryGroupOf(entry, exId);
      if (group) worked.add(group);
    }
  }
  const known = ALL_MUSCLE_GROUPS.filter((g) => worked.has(g));
  const extra = [...worked].filter((g) => !ALL_MUSCLE_GROUPS.includes(g));
  return [...known, ...extra];
};

export interface MuscleGroupStatus {
  group: string;
  daysSince: number | null; // null = jamais travaillé
}

/**
 * Pour chaque groupe musculaire du programme, calcule le nombre de jours
 * écoulés depuis la dernière séance où il a été travaillé (au moins une
 * série complétée). Se base sur l'historique réel, pas sur le cycle
 * théorique — reflète donc aussi les séances manquées.
 */
export const getMuscleGroupsStatus = (history: HistoryEntry[]): MuscleGroupStatus[] => {
  const now = Date.now();
  return groupsForHistory(history).map((group) => {
    let lastDate: number | null = null;
    for (const entry of history) {
      if (entry.date > now) continue; // horloge faussée : sinon « -3 j »
      const worked = Object.entries(entry.exerciseProgress).some(
        ([exId, sets]) => entryGroupOf(entry, exId) === group && sets.some(isWorkingSet)
      );
      if (worked) { lastDate = entry.date; break; } // history triée du + récent au + ancien
    }
    return {
      group,
      daysSince: lastDate === null ? null : calendarDaysSince(lastDate, now),
    };
  });
};

// ─── Temps de récupération par muscle ────────────────────────────────────────

// Heures de récupération recommandées par groupe musculaire (source : tableau
// « Temps de récupération par muscle »). Les groupes "jambes"
// du programme (quadriceps / ischios-fessiers / fessiers / mollets) partagent
// tous la valeur "Jambes" de l'image, qui ne les détaille pas séparément.
const RECOVERY_HOURS_BY_GROUP: Record<string, number> = {
  'PECS': 48,
  'DOS': 72,
  'QUADRICEPS': 72,
  'ISCHIOS & FESSIERS': 72,
  'ISCHIO-JAMBIERS': 72, // nom utilisé depuis Strict V11 (ex "ISCHIOS & FESSIERS")
  'FESSIERS': 72,
  'MOLLETS': 72,
  'ABDOS': 24,
  'ABDOS & LOMBAIRES': 24,
  'BICEPS': 24,
  'ÉPAULES': 48,
  'DELTOÏDE POSTÉRIEUR': 48, // nom utilisé depuis Strict V11, même délai que ÉPAULES
  'TRICEPS': 48,
  'AVANT-BRAS': 24,
  // Noms utilisés par le programme Strict et par les programmes bâtis sur le
  // catalogue, qui n'avaient aucune entrée ici et retombaient donc en silence
  // sur les 48 h par défaut.
  'DELTOÏDE ANTÉRIEUR': 48,
  'DELTOÏDE LATÉRAL': 48,
  'AVANT-BRAS / BRACHIAL': 24,
  'ISCHIOS': 72,
  'LOMBAIRES': 72,
  'TRAPÈZES': 48,
};
const DEFAULT_RECOVERY_HOURS = 48;

export interface MuscleRecoveryStatus {
  group: string;
  recoveryHours: number; // temps de récup recommandé pour ce groupe
  hoursSince: number | null; // heures écoulées depuis la dernière fois travaillé (null = jamais)
  hoursRemaining: number; // 0 si récupéré ou jamais travaillé
  recovered: boolean; // true si jamais travaillé (rien à récupérer) ou délai écoulé
}

/**
 * Pour chaque groupe musculaire du programme, calcule où il en est dans son
 * cycle de récupération par rapport aux durées recommandées (RECOVERY_HOURS_BY_GROUP),
 * en se basant sur la dernière séance réelle où il a été travaillé.
 */
export const getMuscleRecoveryStatus = (history: HistoryEntry[]): MuscleRecoveryStatus[] => {
  const now = Date.now();
  return groupsForHistory(history).map((group) => {
    let lastDate: number | null = null;
    for (const entry of history) {
      if (entry.date > now) continue; // horloge faussée : sinon « -3 j »
      const worked = Object.entries(entry.exerciseProgress).some(
        ([exId, sets]) => entryGroupOf(entry, exId) === group && sets.some(isWorkingSet)
      );
      if (worked) { lastDate = entry.date; break; } // history triée du + récent au + ancien
    }
    const recoveryHours = RECOVERY_HOURS_BY_GROUP[baseGroupOf(group)] ?? DEFAULT_RECOVERY_HOURS;
    if (lastDate === null) {
      return { group, recoveryHours, hoursSince: null, hoursRemaining: 0, recovered: true };
    }
    const hoursSince = (now - lastDate) / 3600000;
    const hoursRemaining = Math.max(0, Math.ceil(recoveryHours - hoursSince));
    return { group, recoveryHours, hoursSince, hoursRemaining, recovered: hoursRemaining === 0 };
  });
};

/** Pourcentage de récupération (0 = vient d'être travaillé, 1 = totalement récupéré). */
export const getRecoveryPct = (s: Pick<MuscleRecoveryStatus, 'hoursRemaining' | 'recoveryHours'>): number =>
  Math.min(1, Math.max(0, 1 - s.hoursRemaining / s.recoveryHours));

export interface MuscleRecoverySummary {
  /** Groupe musculaire le moins récupéré parmi ceux déjà travaillés au moins une fois (null si aucun historique). */
  leastRecovered: (MuscleRecoveryStatus & { pct: number }) | null;
  /** Moyenne de récupération (0-1) sur tous les groupes musculaires du programme, jamais travaillés compris (comptés à 100 %). */
  averagePct: number;
}

/**
 * Résumé de récupération musculaire pour le widget d'accueil : quel groupe
 * a le plus besoin de récupérer, et la moyenne de récupération tous
 * groupes confondus. Basé sur getMuscleRecoveryStatus ci-dessus.
 */
export const getMuscleRecoverySummary = (history: HistoryEntry[]): MuscleRecoverySummary => {
  const statuses = getMuscleRecoveryStatus(history);
  const withPct = statuses.map((s) => ({ ...s, pct: getRecoveryPct(s) }));
  const trained = withPct.filter((s) => s.hoursSince !== null);
  const leastRecovered = trained.length
    ? trained.reduce((worst, s) => (s.pct < worst.pct ? s : worst))
    : null;
  const averagePct = withPct.length
    ? withPct.reduce((sum, s) => sum + s.pct, 0) / withPct.length
    : 1;
  return { leastRecovered, averagePct };
};

// ─── Récupération : régions du schéma corporel ───────────────────────────────
// Note: MUSCLE_GROUP_TO_REGIONS est défini plus bas (section "Schéma corps
// humain") — cette fonction est volontairement placée après pour pouvoir s'y
// référer sans dupliquer le mapping. Voir plus bas dans ce fichier.

export interface MuscleGroupVolume {
  group: string;
  tonnage: number; // kg (poids × reps cumulés)
  totalReps: number; // nombre de répétitions cumulées (séries chiffrées en reps)
}

/**
 * Tonnage ET nombre de reps total par groupe musculaire sur les `weeks`
 * dernières semaines (4 par défaut), pour voir en un coup d'œil quels
 * groupes sont les plus (ou les moins) travaillés récemment.
 *
 * Renvoie les groupes déjà travaillés un jour, plus ceux de `programGroups` (les
 * muscleGroup du programme suivi) : un groupe oublié (les jambes, par exemple)
 * doit rester visible à 0, pas disparaître du graphique.
 */
export const getMuscleGroupVolume = (history: HistoryEntry[], weeks = 4, programGroups: string[] = []): MuscleGroupVolume[] => {
  const now = Date.now();
  const cutoff = now - weeks * WEEK_MS;
  const tonnageByGroup: Record<string, number> = {};
  const repsByGroup: Record<string, number> = {};
  for (const entry of history) {
    if (entry.date < cutoff || entry.date > now) continue;
    for (const [exId, sets] of Object.entries(entry.exerciseProgress)) {
      const group = entryGroupOf(entry, exId);
      if (!group || isTimedExercise(doneIdIn(entry, exId))) continue;
      for (const s of sets) {
        if (!isWorkingSet(s)) continue;
        const w = parseFloat(s.weight);
        const r = repsCount(s.reps);
        if (!isNaN(r)) {
          repsByGroup[group] = (repsByGroup[group] ?? 0) + r;
          if (!isNaN(w)) {
            tonnageByGroup[group] = (tonnageByGroup[group] ?? 0) + w * r;
          }
        }
      }
    }
  }
  const planned = programGroups.filter(isMuscleGroup).map(baseGroupOf);
  return [...new Set([...groupsForHistory(history), ...planned])]
    .map((group) => ({
      group,
      tonnage: Math.round(tonnageByGroup[group] ?? 0),
      totalReps: repsByGroup[group] ?? 0,
    }))
    .sort((a, b) => b.tonnage - a.tonnage);
};

// ─── Schéma corps humain (muscles sollicités) ───────────────────────────────

export type BodyRegionKey =
  | 'front-chest' | 'front-shoulder' | 'front-biceps' | 'front-forearm' | 'front-abs' | 'front-quad' | 'front-calf'
  | 'back-lats' | 'back-shoulder' | 'back-triceps' | 'back-forearm' | 'back-lowerback' | 'back-glute' | 'back-hamstring' | 'back-calf';

// Un groupe musculaire du programme peut allumer plusieurs zones du schéma
// (ex: ÉPAULES est visible de face ET de dos).
const MUSCLE_GROUP_TO_REGIONS: Record<string, BodyRegionKey[]> = {
  'DOS': ['back-lats'],
  'BICEPS': ['front-biceps'],
  'PECS': ['front-chest'],
  'ÉPAULES': ['front-shoulder', 'back-shoulder'],
  'DELTOÏDE POSTÉRIEUR': ['back-shoulder'], // nom utilisé depuis Strict V11
  'TRICEPS': ['back-triceps'],
  'QUADRICEPS': ['front-quad'],
  'ISCHIOS & FESSIERS': ['back-hamstring', 'back-glute'],
  'ISCHIO-JAMBIERS': ['back-hamstring'], // nom utilisé depuis Strict V11 (fessiers déjà séparés ci-dessous)
  'MOLLETS': ['front-calf', 'back-calf'],
  'ABDOS & LOMBAIRES': ['front-abs', 'back-lowerback'],
  'AVANT-BRAS': ['front-forearm', 'back-forearm'],
  'FESSIERS': ['back-glute'],
  'ABDOS': ['front-abs'],
  // Ces groupes-là étaient absents de la table : le travail des deltoïdes,
  // des avant-bras et des ischios du programme Strict n'allumait donc
  // strictement rien sur le schéma. LOMBAIRES et TRAPÈZES viennent des
  // programmes bâtis sur le catalogue.
  'DELTOÏDE ANTÉRIEUR': ['front-shoulder'],
  'DELTOÏDE LATÉRAL': ['front-shoulder', 'back-shoulder'],
  'AVANT-BRAS / BRACHIAL': ['front-forearm', 'back-forearm'],
  'ISCHIOS': ['back-hamstring'],
  'LOMBAIRES': ['back-lowerback'],
  // Pas de zone dédiée aux trapèzes sur le schéma : le haut du dos est la
  // zone visible la plus proche.
  'TRAPÈZES': ['back-shoulder'],
};

/**
 * Calcule, pour une séance donnée, l'intensité (0-1) de chaque zone du
 * schéma corporel — basée sur le nombre de séries par groupe musculaire,
 * normalisé par rapport au groupe le plus travaillé de la séance.
 */
export const getWorkoutBodyIntensity = (workout: WorkoutDay): Partial<Record<BodyRegionKey, number>> => {
  const setsByGroup: Record<string, number> = {};
  for (const ex of workout.exercises) {
    const group = baseGroupOf(primaryGroupOf(ex.id) ?? ex.muscleGroup);
    if (!isMuscleGroup(group)) continue;
    setsByGroup[group] = (setsByGroup[group] ?? 0) + ex.sets;
  }
  const maxSets = Math.max(1, ...Object.values(setsByGroup));
  const result: Partial<Record<BodyRegionKey, number>> = {};
  for (const [group, sets] of Object.entries(setsByGroup)) {
    const regions = MUSCLE_GROUP_TO_REGIONS[baseGroupOf(group)] ?? [];
    const t = sets / maxSets;
    for (const r of regions) result[r] = Math.max(result[r] ?? 0, t);
  }
  return result;
};

/**
 * Même principe que getWorkoutBodyIntensity, mais agrégé sur TOUTES les
 * séances d'un programme (plutôt qu'une seule) — utilisé par le catalogue de
 * programmes pour montrer d'un coup d'œil quels muscles un programme entier
 * fait travailler sur une rotation complète.
 */
export const getProgramBodyIntensity = (workouts: WorkoutDay[]): Partial<Record<BodyRegionKey, number>> => {
  const setsByGroup: Record<string, number> = {};
  for (const w of workouts) {
    for (const ex of w.exercises) {
      const group = baseGroupOf(primaryGroupOf(ex.id) ?? ex.muscleGroup);
      if (!isMuscleGroup(group)) continue;
      setsByGroup[group] = (setsByGroup[group] ?? 0) + ex.sets;
    }
  }
  const maxSets = Math.max(1, ...Object.values(setsByGroup));
  const result: Partial<Record<BodyRegionKey, number>> = {};
  for (const [group, sets] of Object.entries(setsByGroup)) {
    const regions = MUSCLE_GROUP_TO_REGIONS[baseGroupOf(group)] ?? [];
    const t = sets / maxSets;
    for (const r of regions) result[r] = Math.max(result[r] ?? 0, t);
  }
  return result;
};

/**
 * Même principe que getWorkoutBodyIntensity, mais basé sur l'historique réel
 * des `days` derniers jours plutôt que sur une séance planifiée — pour
 * l'écran "Corps" qui montre ce qui a vraiment été travaillé récemment.
 */
export const getBodyIntensityFromHistory = (history: HistoryEntry[], days = 9): Partial<Record<BodyRegionKey, number>> => {
  const now = Date.now();
  const cutoff = now - days * 86400000;
  const setsByGroup: Record<string, number> = {};
  for (const entry of history) {
    if (entry.date < cutoff || entry.date > now) continue;
    for (const [exId, sets] of Object.entries(entry.exerciseProgress)) {
      const group = entryGroupOf(entry, exId);
      if (!group) continue;
      const completedCount = sets.filter(isWorkingSet).length;
      if (completedCount > 0) setsByGroup[group] = (setsByGroup[group] ?? 0) + completedCount;
    }
  }
  const maxSets = Math.max(1, ...Object.values(setsByGroup));
  const result: Partial<Record<BodyRegionKey, number>> = {};
  for (const [group, sets] of Object.entries(setsByGroup)) {
    const regions = MUSCLE_GROUP_TO_REGIONS[baseGroupOf(group)] ?? [];
    const t = sets / maxSets;
    for (const r of regions) result[r] = Math.max(result[r] ?? 0, t);
  }
  return result;
};

export interface RegionRecoveryStatus {
  pct: number; // 0 = juste travaillé (pas récupéré), 1 = totalement récupéré
  recovered: boolean;
}

/**
 * Statut de récupération par région du schéma corporel — dérivé de
 * getMuscleRecoveryStatus (voir plus haut) via MUSCLE_GROUP_TO_REGIONS.
 * Utilisé pour colorer le schéma (rouge = en cours, vert = récupéré) dans
 * la section "Récupération" des Objectifs, et pour l'alerte au lancement
 * d'une séance (voir WorkoutIntroScreen).
 *
 * Si une région est couverte par plusieurs groupes musculaires (rare), on
 * garde le pire des deux (le pct le plus bas = le moins récupéré).
 */
export const getRecoveryRegionStatus = (history: HistoryEntry[]): Partial<Record<BodyRegionKey, RegionRecoveryStatus>> => {
  const statuses = getMuscleRecoveryStatus(history).filter((s) => s.hoursSince !== null);
  const result: Partial<Record<BodyRegionKey, RegionRecoveryStatus>> = {};
  for (const s of statuses) {
    const regions = MUSCLE_GROUP_TO_REGIONS[baseGroupOf(s.group)] ?? [];
    const pct = Math.min(1, Math.max(0, 1 - s.hoursRemaining / s.recoveryHours));
    for (const r of regions) {
      const existing = result[r];
      if (!existing || pct < existing.pct) result[r] = { pct, recovered: pct >= 1 };
    }
  }
  return result;
};

// ─── Volume effectif par muscle (séries effectives) ─────────────────────────
//
// Le tonnage (kg × reps) dit combien tu as déplacé, pas si un muscle reçoit
// assez de travail : 4 séries de mollets pèsent plus lourd que 4 séries
// d'élévations latérales sans qu'aucune épaule n'ait été mieux servie. La
// mesure utilisée dans la littérature — et par Liftosaur, cf. l'analyse
// comparative des apps — c'est le nombre de SÉRIES EFFECTIVES par muscle et
// par semaine, avec les synergistes comptés pour une demi-série.
//
// Repère courant : 10 à 20 séries effectives par semaine et par muscle. En
// dessous de 10 on entretient plus qu'on ne développe, au-dessus de 20 la
// récupération devient le facteur limitant. Ce sont des repères, pas des
// règles : un débutant progresse très bien plus bas.

export const EFFECTIVE_SETS_MIN = 10;
export const EFFECTIVE_SETS_MAX = 20;

export interface EffectiveVolume {
  group: string;
  /** Séries effectives par semaine (principal ×1 + synergiste ×0,5). */
  perWeek: number;
  /** Séries où ce muscle est le muscle principal, par semaine. */
  directPerWeek: number;
  /** Total de séries effectives sur toute la fenêtre observée. */
  total: number;
}

/**
 * Séries effectives par muscle et par semaine sur les `weeks` dernières
 * semaines. Compte toutes les séries de travail, quel que soit le programme
 * qui les a produites (voir muscleMap).
 *
 * Une série non chiffrée (poids du corps, gainage au temps) compte comme
 * n'importe quelle autre : ici on compte des séries, pas des kilos.
 */
export const getEffectiveWeeklySets = (history: HistoryEntry[], weeks = 1): EffectiveVolume[] => {
  const now = Date.now();
  const cutoff = now - weeks * WEEK_MS;
  const effective: Record<string, number> = {};
  const direct: Record<string, number> = {};

  for (const entry of history) {
    if (entry.date < cutoff || entry.date > now) continue;
    for (const [exId, sets] of Object.entries(entry.exerciseProgress)) {
      const done = sets.filter(isWorkingSet).length;
      if (done === 0) continue;
      const overrideName = entry.exerciseNameOverrides?.[exId];
      // Un exercice peut créditer deux fois le même groupe une fois les alias
      // appliqués (ex. DELTOÏDE LATÉRAL en principal et « Épaules » en
      // synergiste, tous deux ramenés à ÉPAULES) : on garde alors le poids le
      // plus fort, sans additionner les deux.
      const perGroup = new Map<string, number>();
      for (const { group, weight } of resolveExerciseMuscles(exId, overrideName)) {
        const canonical = volumeGroupOf(group);
        if (!isMuscleGroup(canonical)) continue;
        perGroup.set(canonical, Math.max(perGroup.get(canonical) ?? 0, weight));
      }
      for (const [group, weight] of perGroup) {
        effective[group] = (effective[group] ?? 0) + done * weight;
        if (weight === 1) direct[group] = (direct[group] ?? 0) + done;
      }
    }
  }

  const round = (n: number) => Math.round(n * 10) / 10;
  return Object.keys(effective)
    .map((group) => ({
      group,
      perWeek: round(effective[group] / weeks),
      directPerWeek: round((direct[group] ?? 0) / weeks),
      total: round(effective[group]),
    }))
    .sort((a, b) => b.perWeek - a.perWeek);
};

/**
 * Séries DIRECTES par muscle et par semaine, les faisceaux d'épaule restant
 * séparés : c'est la mesure à comparer au plafond d'UN muscle (alerte du coach).
 */
export const getDirectSetsByHead = (history: HistoryEntry[], weeks = 1): { group: string; directPerWeek: number }[] => {
  const now = Date.now();
  const cutoff = now - weeks * WEEK_MS;
  const direct: Record<string, number> = {};
  for (const entry of history) {
    if (entry.date < cutoff || entry.date > now) continue;
    for (const [exId, sets] of Object.entries(entry.exerciseProgress)) {
      const done = sets.filter(isWorkingSet).length;
      if (done === 0) continue;
      const groups = new Set<string>();
      for (const { group, weight } of resolveExerciseMuscles(exId, entry.exerciseNameOverrides?.[exId])) {
        if (weight !== 1 || !isMuscleGroup(group)) continue;
        const base = baseGroupOf(group);
        groups.add(base.startsWith('DELTOÏDE') ? base : volumeGroupOf(base));
      }
      for (const group of groups) direct[group] = (direct[group] ?? 0) + done;
    }
  }
  return Object.entries(direct)
    .map(([group, total]) => ({ group, directPerWeek: Math.round((total / weeks) * 10) / 10 }))
    .sort((a, b) => b.directPerWeek - a.directPerWeek);
};

// ─── Échelle RPE / RIR ↔ charge ─────────────────────────────────────────────
//
// Un RPE (effort perçu sur 10) ou un RIR (répétitions gardées en réserve) ne
// devient utile que si on sait quelle charge mettre sur la barre. La table
// classique donne, pour un nombre de répétitions MENÉES JUSQU'À L'ÉCHEC, le
// pourcentage du maximum que ça représente.
//
// Le reste s'en déduit : à RPE 8, il te reste 2 répétitions en réserve, donc
// 5 répétitions à RPE 8 sollicitent le même pourcentage que 7 répétitions à
// l'échec. Pas besoin d'une table à deux entrées : une seule ligne suffit.

/** % du 1RM tenable pour N répétitions menées à l'échec (index = N). */
const PCT_AT_FAILURE: number[] = [
  0,
  1.000, 0.955, 0.922, 0.892, 0.863, 0.837, 0.811, 0.786,
  0.762, 0.739, 0.707, 0.680, 0.653, 0.626, 0.599,
];

/**
 * Part du 1RM correspondant à `reps` répétitions à l'effort `rpe` (6 à 10,
 * demi-points acceptés). Renvoie null hors de la plage couverte par la table
 * — au-delà d'une quinzaine de répétitions à l'échec, l'estimation ne vaut
 * plus rien et il vaut mieux ne rien afficher qu'un chiffre inventé.
 */
export const percentOf1RM = (reps: number, rpe: number): number | null => {
  if (!isFinite(reps) || !isFinite(rpe) || reps < 1 || rpe < 6 || rpe > 10) return null;
  const equivalent = reps + (10 - rpe); // reps + répétitions gardées en réserve
  const low = Math.floor(equivalent);
  const high = Math.ceil(equivalent);
  if (low < 1 || high >= PCT_AT_FAILURE.length) return null;
  if (low === high) return PCT_AT_FAILURE[low];
  const t = equivalent - low;
  return PCT_AT_FAILURE[low] + (PCT_AT_FAILURE[high] - PCT_AT_FAILURE[low]) * t;
};

/** RIR (répétitions en réserve) ↔ RPE : RPE 8 = 2 en réserve. */
export const rirToRpe = (rir: number): number => 10 - rir;
export const rpeToRir = (rpe: number): number => 10 - rpe;

/**
 * Charge à mettre sur la barre pour faire `reps` répétitions à l'effort
 * `rpe`, à partir d'un 1RM estimé. Renvoie null si l'estimation sort de la
 * table.
 */
export const loadForRpe = (e1rm: number, reps: number, rpe: number): number | null => {
  const pct = percentOf1RM(reps, rpe);
  if (pct === null || !isFinite(e1rm) || e1rm <= 0) return null;
  return e1rm * pct;
};

/**
 * L'inverse : quel effort représente une série déjà faite, compte tenu du
 * 1RM estimé. Sert à relire une séance (« tes 5×80 étaient à RPE 8,5 »).
 */
export const rpeOfSet = (weight: number, reps: number, e1rm: number): number | null => {
  if (!isFinite(weight) || !isFinite(reps) || weight <= 0 || reps < 1 || e1rm <= 0) return null;
  const pct = weight / e1rm;
  // Tolérance : 81,1 / 100 vaut 0,8109999999999999 en virgule flottante, donc
  // une comparaison stricte renvoyait RPE 7,5 là où la table dit exactement 8.
  const EPSILON = 1e-6;
  for (let rpe = 10; rpe >= 6; rpe -= 0.5) {
    const p = percentOf1RM(reps, rpe);
    if (p !== null && p <= pct + EPSILON) return rpe;
  }
  return null;
};

// ─── Suggestion de charge (double progression) ──────────────────────────────
//
// La règle appliquée par la plupart des programmes de l'appli, et celle que
// les apps concurrentes automatisent : tant que tu n'atteins pas le haut de
// la fourchette de répétitions sur TOUTES tes séries, tu gardes la charge ;
// quand tu y arrives, tu montes d'un cran et tu repars du bas.
//
// Volontairement conservateur : on ne propose de monter que si toutes les
// séries de travail de la séance ont été faites (échauffements à part), et on ne propose jamais de baisser sur une
// seule mauvaise série (un mauvais jour n'est pas une régression).

export interface LoadSuggestion {
  weight: number;
  kind: 'up' | 'hold' | 'down';
  reason: string;
}

/** « 6-10 » → { min: 6, max: 10 }. « 5 » → { min: 5, max: 5 }. */
export const parseRepRange = (targetReps: string): { min: number; max: number; openEnded?: boolean } | null => {
  const match = targetReps.match(/(\d+)\s*(?:[-–à]\s*(\d+))?/);
  if (!match) return null;
  const min = parseInt(match[1], 10);
  const max = match[2] ? parseInt(match[2], 10) : min;
  if (!isFinite(min) || !isFinite(max) || min <= 0) return null;
  // « 5+ » (5/3/1, GZCLP) : au moins 5, autant que possible.
  if (/^\s*\d+\s*\+/.test(targetReps)) return { min, max: min, openEnded: true };
  return { min, max: Math.max(min, max) };
};

export const suggestNextLoad = (
  setsLastTime: SetEntry[],
  targetReps: string,
  plannedSets: number,
  incrementKg: number,
  formatKg: (kg: number) => string = formatWithUnit
): LoadSuggestion | null => {
  const range = parseRepRange(targetReps);
  if (!range || isTimedTarget(targetReps)) return null; // une durée n'a pas de fourchette de reps

  const lastSets = setsLastTime.filter((s) => !isWarmupSet(s));
  const done = lastSets.filter(isPerformedSet); // une série « passée » (reps « — ») n'est pas une perf
  if (done.length === 0) return null;

  const weights = done.map((s) => parseFloat(s.weight)).filter((w) => isFinite(w) && w > 0);
  const reps = done.map((s) => parseInt(s.reps, 10)).filter((r) => isFinite(r) && r > 0);
  if (weights.length === 0 || reps.length !== done.length) return null;

  const weight = Math.max(...weights);
  // Une série retirée exprès ne bloque pas la montée, une série passée si. Et il en
  // faut au moins la moitié : une seule bonne série ne prouve rien.
  const neededSets = Math.min(plannedSets, Math.max(lastSets.length, Math.ceil(plannedSets / 2)));
  const allSetsDone = done.length >= neededSets;
  const everySetAtTop = reps.every((r) => r >= range.max);
  const worstSet = Math.min(...reps);
  // Les répétitions ne prouvent quelque chose qu'à la charge où elles ont été
  // faites. La moitié des séries suffit, pour ne pas bloquer une montée en charge.
  const topSets = weights.filter((w) => weight - w <= 0.05).length;
  const topHeld = topSets >= Math.ceil(plannedSets / 2);

  if (allSetsDone && everySetAtTop && !topHeld) {
    return {
      weight,
      kind: 'hold',
      reason: `Tu as tenu ${formatKg(weight)} sur une partie des séries : garde cette charge et tiens-la sur les autres.`,
    };
  }
  if (allSetsDone && everySetAtTop) {
    // Sur une cible à répétitions fixes (5×5), il n'y a pas de « repars en bas
    // de fourchette » : la consigne s'arrête à la montée de charge.
    const cible = range.min === range.max
      ? `Toutes tes séries à la cible de ${range.max} reps la dernière fois`
      : `Toutes tes séries en haut de la fourchette (${range.max}) la dernière fois`;
    const suite = range.min === range.max ? '' : ` et repars à ${range.min}`;
    return {
      weight: weight + incrementKg,
      kind: 'up',
      reason: `${cible} : monte de ${formatKg(incrementKg)}${suite}.`,
    };
  }
  if (worstSet < range.min) {
    return {
      weight,
      kind: 'down',
      reason: `Une série était descendue à ${worstSet} reps, sous la cible de ${range.min} : garde la même charge et vise d'abord ${range.min} partout.`,
    };
  }
  return {
    weight,
    kind: 'hold',
    reason: `Tu es dans la fourchette sans être en haut : même charge, cherche ${range.max} reps sur toutes les séries.`,
  };
};

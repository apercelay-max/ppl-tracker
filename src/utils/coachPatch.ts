// ─── Modifications de programme proposées par le coach IA ─────────────────
//
// Le coach peut proposer de changer le programme ; il ne le change jamais
// lui-même. Ce module fait les trois choses qui rendent ça sûr :
//
//   1. `buildProgramView` : ce qu'on montre au modèle (les vrais identifiants,
//      sinon il invente des exercices qui n'existent pas).
//   2. `validateProposal` : ce qu'on accepte de sa réponse. Chaque opération
//      est vérifiée contre le programme réel ET contre les garde-fous ado.
//      Une opération douteuse est REJETÉE, pas corrigée en silence.
//   3. `applyOps` : l'application, sur une COPIE du programme. L'original
//      reste dans la liste des programmes, on peut y revenir.
//
// Principe repris du reste du coach : le texte vient du modèle, les chiffres
// et le « avant → après » sont calculés ici, à partir du programme réel. Comme
// ça, ce qui s'affiche dans la carte de validation est vrai par construction —
// même le jour où le modèle raconte n'importe quoi.

import type { Exercise, WorkoutDay } from '../data/types';
import type { Program } from '../data/programs';
import { parseRepRange } from './training';
import { baseGroupOf, isMuscleGroup, volumeGroupOf } from './muscleMap';
import { isTimedTarget } from './weight';
import { VOLUME_MAX_ADO } from './coachDigest';
import { findCatalogExercise } from './catalogMatch';
import { EXERCISE_CATALOG } from '../data/exercisesCatalog';
import type { CatalogExercise } from '../data/exercisesCatalog';
import { addCatalogExerciseToWorkout, removeExerciseFromWorkout, weeklySetsByGroup } from './workoutGenerator';

// ─── Garde-fous ───────────────────────────────────────────────────────────
//
// Ce sont les mêmes repères que utils/coach.ts, mais appliqués ici comme des
// LIMITES DURES, pas comme des conseils : le modèle a le droit de se tromper,
// le validateur n'a pas le droit de le laisser passer.

export const PATCH_LIMITS = {
  /** Séries par exercice. */
  setsMin: 1,
  setsMax: 8,
  /** Jamais moins de 6 répétitions à cet âge : au-delà, la charge devient
   *  trop lourde pour un contrôle moteur encore en construction.
   *  (NSCA / Lloyd et al. 2014, ACSM) */
  repsMin: 6,
  repsMax: 30,
  /** Repos, en secondes. Le plancher de 120 s sur les polyarticulaires est
   *  pédiatrique : c'est la vigilance et le contrôle du mouvement qui
   *  redescendent, pas la phosphocréatine. (NSCA / Lloyd et al. 2014) */
  restMin: 45,
  restMax: 300,
  restFloorCompound: 120,
  /** Une proposition reste une proposition : au-delà, ce n'est plus un
   *  ajustement qu'on relit en dix secondes avant de valider. */
  maxOps: 8,
  /** Une séance vidée de ses exercices casserait l'accueil et le cycle. */
  minExercisesPerDay: 2,
  /** Plafond de séries par groupe musculaire et par SEMAINE, appliqué aux
   *  modifications comme aux programmes entiers proposés par le coach.
   *  (NSCA / Lloyd et al. 2014) */
  volumeMaxHebdo: VOLUME_MAX_ADO,
} as const;

// ─── Ce que le modèle voit du programme ───────────────────────────────────

export interface CoachProgramExerciseView {
  id: string;
  nom: string;
  groupe: string;
  series: number;
  reps: string;
  reposS: number;
  /** Présent seulement si l'exercice est en superset : le modèle doit savoir
   *  qu'il ne peut pas le retirer sans casser la paire. */
  superset?: true;
}

export interface CoachProgramDayView {
  id: string;
  nom: string;
  exercices: CoachProgramExerciseView[];
}

export interface CoachProgramView {
  nom: string;
  jours: CoachProgramDayView[];
}

export const buildProgramView = (program: Program): CoachProgramView => ({
  nom: program.name,
  jours: program.workouts.map((day) => ({
    id: day.id,
    nom: day.name,
    exercices: day.exercises.map((ex) => ({
      id: ex.id,
      nom: ex.name,
      groupe: ex.muscleGroup,
      series: ex.sets,
      reps: ex.targetReps,
      reposS: ex.restSeconds,
      ...(ex.isSuperset ? { superset: true as const } : {}),
    })),
  })),
});

// ─── Catalogue envoyé au modèle ───────────────────────────────────────────
//
// Le coach choisit un exercice dans CETTE liste, par son identifiant. C'est
// la correction d'une vraie erreur de conception : au départ il donnait un
// nom libre, et l'appli le rapprochait du catalogue. Mesuré, c'était mauvais
// — « Tirage vertical poitrine » ne trouvait rien alors que six « Tirage
// vertical … » existent, et « Tirage poulie haute » tombait sur « Curl à la
// poulie haute », un exercice de biceps. Un mauvais appariement est pire
// qu'un refus : il mettrait le mauvais exercice dans la séance.
//
// L'index pèse environ 12 Ko. L'appli le joint à chaque message, mais Google ne
// le reçoit qu'au premier (ensuite l'échange est gardé de son côté). C'est le
// prix de l'exactitude.

/** Une ligne par exercice : « identifiant|Nom ». */
export const buildCatalogIndex = (): string[] =>
  EXERCISE_CATALOG.map((ex) => `${ex.id}|${ex.name}`);

const catalogById = new Map<string, CatalogExercise>(EXERCISE_CATALOG.map((ex) => [ex.id, ex]));

/** Résolution EXACTE par identifiant. Le repli par nom ne sert qu'aux
 *  propositions d'un modèle qui aurait ignoré la consigne, et n'accepte
 *  qu'une correspondance de nom exacte — jamais une approximation. */
const resolveCatalog = (catalogueId?: string, nom?: string): CatalogExercise | null => {
  const byId = catalogueId ? catalogById.get(catalogueId.trim()) : undefined;
  if (byId) return byId;
  if (!nom) return null;
  const guess = findCatalogExercise('', nom);
  return guess && guess.name.toLowerCase() === nom.trim().toLowerCase() ? guess : null;
};

// ─── Ce que le modèle renvoie ─────────────────────────────────────────────

export type CoachPatchOp =
  | { op: 'reglages'; jourId: string; exerciceId: string; series?: number; reps?: string; reposS?: number }
  | { op: 'retirer'; jourId: string; exerciceId: string }
  | { op: 'ajouter'; jourId: string; catalogueId: string; nom?: string }
  | { op: 'remplacer'; jourId: string; exerciceId: string; catalogueId: string; parNom?: string };

export interface CoachProposal {
  titre: string;
  /** Pourquoi ce changement, dans les mots du coach. */
  raison: string;
  ops: CoachPatchOp[];
}

// ─── Lecture des valeurs du modèle ────────────────────────────────────────

/** Groq répond en JSON sans schéma imposé : « 4 » ou « 150 s » arrivent parfois
 *  en texte. NaN = illisible, undefined = rien demandé. */
const toNumber = (value: unknown): number | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  const match = typeof value === 'string' ? /^\s*(\d+(?:[.,]\d+)?)\s*(?:s|sec|secondes?)?\s*$/i.exec(value) : null;
  return match ? Number(match[1].replace(',', '.')) : NaN;
};

const toRepsText = (value: unknown): string | undefined =>
  typeof value === 'number' ? String(value) : typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/** Durée d'un exercice tenu, en secondes. */
const HOLD_MIN = 10;
const HOLD_MAX = 90;

const SIDE = String.raw`(?:\s*(?:\/\s*|par\s+)(?:jambe|côté|cote|sens|bras))?`;
const REPS_PATTERN = new RegExp(String.raw`^(\d+)(?:\s*(?:[-–]|à)\s*(\d+))?(?:\s*(?:reps?|répétitions))?${SIDE}$`, 'i');
const HOLD_PATTERN = new RegExp(String.raw`^(\d+)(?:\s*(?:[-–]|à)\s*(\d+))?\s*(?:s|sec|secondes?)${SIDE}$`, 'i');

/**
 * Juge des répétitions proposées. Le texte ENTIER doit être reconnu : lire
 * seulement le premier nombre laissait passer « 8-12 jusqu'à l'échec ».
 * `timed` : l'exercice se tient en secondes (gainage, étirement).
 * Renvoie la raison du refus, ou null si c'est bon.
 */
const repsProblem = (text: string, timed: boolean): string | null => {
  const hold = HOLD_PATTERN.exec(text);
  const match = hold ?? REPS_PATTERN.exec(text);
  if (!match) return `« ${text} » n'est pas une fourchette de répétitions acceptée (pas d'échec ni de maximum).`;
  const min = Number(match[1]);
  const max = match[2] ? Number(match[2]) : min;
  if (max < min) return `« ${text} » n'est pas une fourchette de répétitions lisible.`;
  if (hold) {
    if (!timed) return `« ${text} » : cet exercice se compte en répétitions, pas en secondes.`;
    if (min < HOLD_MIN || max > HOLD_MAX) return `« ${text} » : une durée doit rester entre ${HOLD_MIN} et ${HOLD_MAX} s.`;
    return null;
  }
  if (min < PATCH_LIMITS.repsMin) return `${text} descend sous ${PATCH_LIMITS.repsMin} répétitions, ce n'est pas conseillé à ton âge.`;
  if (max > PATCH_LIMITS.repsMax) return `${text} monte trop haut (plus de ${PATCH_LIMITS.repsMax} répétitions).`;
  return null;
};

// ─── Validation ───────────────────────────────────────────────────────────

/** Une ligne de la carte de validation : entièrement calculée ici. */
export interface PatchChange {
  jour: string;
  exercice: string;
  /** Ce qui change, ex. « séries », « répétitions », « repos », « retiré ». */
  champ: string;
  avant?: string;
  apres?: string;
}

export interface ValidatedPatch {
  ops: CoachPatchOp[];
  changes: PatchChange[];
  /** Opérations écartées, avec la raison — affichée telle quelle : mieux vaut
   *  dire « je n'ai pas appliqué ça et voilà pourquoi » que faire semblant. */
  rejets: string[];
}

const findDay = (program: Program, dayId: string): WorkoutDay | undefined =>
  program.workouts.find((d) => d.id === dayId);

const findExercise = (day: WorkoutDay, exerciseId: string): Exercise | undefined =>
  day.exercises.find((e) => e.id === exerciseId);

const isCompound = (ex: Exercise): boolean => {
  const cat = findCatalogExercise(ex.id, ex.name);
  return cat?.type === 'Polyarticulaire';
};

/**
 * Un exercice du catalogue est-il déjà dans la séance ? Comparer les seuls
 * identifiants `cat-<id>` ne suffit pas : les programmes intégrés ont leurs
 * propres identifiants (`push-a-6`…). On résout donc chaque exercice présent
 * vers le catalogue, comme isCompound, sinon le coach pouvait ajouter un
 * mouvement déjà au programme.
 */
const alreadyInDay = (day: WorkoutDay, cat: CatalogExercise): boolean =>
  day.exercises.some((e) => e.id === `cat-${cat.id}` || findCatalogExercise(e.id, e.name)?.id === cat.id);

/** Séries hebdomadaires par groupe, pour le plafond. Les synonymes sont réunis,
 *  et un exercice « ÉPAULES » du catalogue compte avec les trois faisceaux,
 *  sinon il suffirait de changer de nom de muscle pour passer le plafond. */
const volumeByGroup = (program: Program): Record<string, number> => {
  const totals: Record<string, number> = {};
  let deltoids = 0;
  for (const { group: raw, sets } of weeklySetsByGroup(program)) {
    if (!isMuscleGroup(raw)) continue; // échauffement, cardio, « muscle inconnu » d'un import
    const group = baseGroupOf(raw); // « … — FINITION » compte dans le même plafond
    if (group.startsWith('DELTOÏDE')) deltoids += sets;
    const key = group.startsWith('DELTOÏDE') ? group : volumeGroupOf(group);
    totals[key] = (totals[key] ?? 0) + sets;
  }
  if (totals['ÉPAULES']) totals['ÉPAULES'] += deltoids;
  return totals;
};

/** Le refus à afficher si ce changement pousse un muscle au-delà du plafond,
 *  sinon null. Un programme DÉJÀ au-dessus reste modifiable : on ne refuse que
 *  ce qui ajoute. */
const volumeExcess = (before: Program, after: Program): string | null => {
  const old = volumeByGroup(before);
  for (const [group, sets] of Object.entries(volumeByGroup(after))) {
    if (sets > PATCH_LIMITS.volumeMaxHebdo && sets > (old[group] ?? 0)) {
      return `${group.toLowerCase()} : ${sets} séries sur la semaine, le plafond à ton âge est de ${PATCH_LIMITS.volumeMaxHebdo}.`;
    }
  }
  return null;
};

/** Deux « reglages » sur le même exercice n'en font qu'un (le dernier gagne),
 *  pour que la carte n'annonce pas deux « avant → après » contradictoires. */
const mergeSettings = (ops: CoachPatchOp[]): CoachPatchOp[] => {
  const merged: CoachPatchOp[] = [];
  const seen = new Map<string, number>();
  for (const op of ops) {
    if (op?.op !== 'reglages') { merged.push(op); continue; }
    const key = `${op.jourId}|${op.exerciceId}`;
    const at = seen.get(key);
    if (at === undefined) { seen.set(key, merged.length); merged.push(op); }
    else merged[at] = { ...merged[at], ...op };
  }
  return merged;
};

/** Au remplacement, on garde les réglages de l'ancien exercice quand ils
 *  restent dans les limites : changer de mouvement ne doit pas faire passer un
 *  débutant à plus de séries et plus lourd sans qu'il l'ait demandé. */
const inheritedSettings = (old: Exercise, added: Exercise, compound: boolean): Partial<Exercise> => {
  const patch: Partial<Exercise> = {};
  const floor = compound ? PATCH_LIMITS.restFloorCompound : PATCH_LIMITS.restMin;
  patch.restSeconds = Math.min(PATCH_LIMITS.restMax, Math.max(floor, old.restSeconds));
  // Des secondes et des répétitions ne se comparent pas : valeurs du catalogue.
  if (isTimedTarget(old.targetReps) || isTimedTarget(added.targetReps)) return patch;
  if (old.sets >= PATCH_LIMITS.setsMin && old.sets <= PATCH_LIMITS.setsMax) patch.sets = old.sets;
  const range = parseRepRange(old.targetReps);
  if (range && range.min >= PATCH_LIMITS.repsMin && range.max <= PATCH_LIMITS.repsMax) patch.targetReps = old.targetReps;
  return patch;
};

/** Groupes travaillés et durée estimée d'une séance, à refaire quand elle change. */
const withDaySummary = (day: WorkoutDay): WorkoutDay => {
  const seconds = day.exercises.reduce((sum, e) => sum + e.sets * (SECONDS_PER_SET + e.restSeconds), 0);
  return {
    ...day,
    muscleGroups: [...new Set(day.exercises.map((e) => e.muscleGroup))].join(' / '),
    estimatedDuration: `≈ ${Math.round(WARMUP_MINUTES + seconds / 60)} min`,
  };
};

/**
 * Vérifie une proposition contre le programme réel. Ne modifie rien : renvoie
 * les opérations retenues, le « avant → après » à afficher, et les rejets.
 */
export const validateProposal = (program: Program, proposal: CoachProposal): ValidatedPatch => {
  const ops: CoachPatchOp[] = [];
  const changes: PatchChange[] = [];
  const rejets: string[] = [];

  const proposed = Array.isArray(proposal?.ops) ? proposal.ops : [];
  if (proposed.length > PATCH_LIMITS.maxOps) {
    rejets.push(
      `Le coach proposait ${proposed.length} modifications d'un coup : seules les ${PATCH_LIMITS.maxOps} premières sont retenues.`
    );
  }

  // Combien d'exercices il resterait dans chaque séance, en tenant compte des
  // retraits déjà acceptés : deux retraits sur la même séance pourraient
  // passer un par un et la vider à deux.
  const removedPerDay = new Map<string, number>();
  // Exercices du catalogue déjà ajoutés par une opération retenue, par séance :
  // deux « remplacer » vers le même exercice sur une même séance en perdraient un.
  const addedPerDay = new Map<string, Set<string>>();
  const alreadyAdded = (dayId: string, catId: string): boolean => {
    const set = addedPerDay.get(dayId) ?? new Set<string>();
    addedPerDay.set(dayId, set);
    if (set.has(catId)) return true;
    set.add(catId);
    return false;
  };

  // Le programme tel qu'il serait après les opérations déjà retenues : le
  // plafond se vérifie sur leur SOMME, pas sur chacune isolément.
  let working = program;
  const tryOp = (candidate: CoachPatchOp): string | null => {
    const next = applyOps(working, [candidate]);
    const excess = volumeExcess(working, next);
    if (excess === null) working = next;
    return excess;
  };

  // Retraits et remplacements d'abord : un réglage sur un exercice qui disparaît
  // serait annoncé sur la carte sans jamais exister.
  const touched = new Set<string>();
  const kept8 = mergeSettings(proposed.slice(0, PATCH_LIMITS.maxOps));
  const ordered = [...kept8.filter((op) => op?.op !== 'reglages'), ...kept8.filter((op) => op?.op === 'reglages')];

  for (const op of ordered) {
    const day = findDay(program, op?.jourId ?? '');
    if (!day) {
      rejets.push(`Séance inconnue (${op?.jourId ?? '?'}) : modification ignorée.`);
      continue;
    }
    const exerciseId = op.op === 'ajouter' ? undefined : op.exerciceId;
    if (exerciseId !== undefined && touched.has(`${day.id}|${exerciseId}`)) {
      const name = findExercise(day, exerciseId)?.name ?? exerciseId;
      rejets.push(`${name} : déjà retiré ou remplacé dans cette proposition, le reste est ignoré.`);
      continue;
    }

    if (op.op === 'reglages') {
      const ex = findExercise(day, op.exerciceId);
      if (!ex) {
        rejets.push(`${day.name} : exercice inconnu, modification ignorée.`);
        continue;
      }
      const kept: CoachPatchOp = { op: 'reglages', jourId: day.id, exerciceId: ex.id };
      let any = false;
      const rejetsBefore = rejets.length;
      const series = toNumber(op.series);
      const reps = toRepsText(op.reps);
      const reposS = toNumber(op.reposS);
      if (Number.isNaN(series)) rejets.push(`${ex.name} : nombre de séries illisible (« ${op.series} »).`);
      if (Number.isNaN(reposS)) rejets.push(`${ex.name} : temps de repos illisible (« ${op.reposS} »).`);

      if (series !== undefined && !Number.isNaN(series) && Math.round(series) !== ex.sets) {
        const s = Math.round(series);
        if (s < PATCH_LIMITS.setsMin || s > PATCH_LIMITS.setsMax) {
          rejets.push(`${ex.name} : ${s} séries, c'est hors des limites (${PATCH_LIMITS.setsMin}-${PATCH_LIMITS.setsMax}).`);
        } else {
          const excess = tryOp({ op: 'reglages', jourId: day.id, exerciceId: ex.id, series: s });
          if (excess) {
            rejets.push(`${ex.name} : ${excess}`);
          } else {
            kept.series = s; any = true;
            changes.push({ jour: day.name, exercice: ex.name, champ: 'séries', avant: String(ex.sets), apres: String(s) });
          }
        }
      }

      if (reps !== undefined && reps !== ex.targetReps) {
        const problem = repsProblem(reps, isTimedTarget(ex.targetReps) || findCatalogExercise(ex.id, ex.name)?.pattern === 'Gainage');
        if (problem) {
          rejets.push(`${ex.name} : ${problem}`);
        } else {
          kept.reps = reps; any = true;
          changes.push({ jour: day.name, exercice: ex.name, champ: 'répétitions', avant: ex.targetReps, apres: kept.reps });
        }
      }

      if (reposS !== undefined && !Number.isNaN(reposS) && Math.round(reposS) !== ex.restSeconds) {
        const r = Math.round(reposS);
        const floor = isCompound(ex) ? PATCH_LIMITS.restFloorCompound : PATCH_LIMITS.restMin;
        if (r < floor) {
          rejets.push(
            isCompound(ex)
              ? `${ex.name} : ${r} s de repos, c'est sous le plancher de ${floor} s sur un exercice polyarticulaire.`
              : `${ex.name} : ${r} s de repos, c'est trop court.`
          );
        } else if (r > PATCH_LIMITS.restMax) {
          rejets.push(`${ex.name} : ${r} s de repos, c'est trop long (plafond ${PATCH_LIMITS.restMax} s).`);
        } else {
          kept.reposS = r; any = true;
          changes.push({ jour: day.name, exercice: ex.name, champ: 'repos', avant: `${ex.restSeconds} s`, apres: `${r} s` });
        }
      }

      if (any) {
        ops.push(kept);
        working = applyOps(working, [kept]);
      } else if (rejets.length === rejetsBefore) {
        // Sans ça, le coach annonce un changement et rien ne s'affiche.
        rejets.push(`${ex.name} : déjà réglé comme ça.`);
      }
      continue;
    }

    if (op.op === 'retirer' || op.op === 'remplacer') {
      const ex = findExercise(day, op.exerciceId);
      if (!ex) {
        rejets.push(`${day.name} : exercice inconnu, modification ignorée.`);
        continue;
      }
      if (ex.isSuperset) {
        rejets.push(`${ex.name} fait partie d'un superset : le toucher casserait la paire, je ne l'ai pas fait.`);
        continue;
      }
      const alreadyRemoved = removedPerDay.get(day.id) ?? 0;
      const removing = op.op === 'retirer' ? 1 : 0;
      if (day.exercises.length - alreadyRemoved - removing < PATCH_LIMITS.minExercisesPerDay) {
        rejets.push(`${day.name} : il ne resterait presque plus rien dans la séance, retrait ignoré.`);
        continue;
      }

      if (op.op === 'retirer') {
        removedPerDay.set(day.id, alreadyRemoved + 1);
        touched.add(`${day.id}|${ex.id}`);
        working = applyOps(working, [{ op: 'retirer', jourId: day.id, exerciceId: ex.id }]);
        ops.push({ op: 'retirer', jourId: day.id, exerciceId: ex.id });
        changes.push({ jour: day.name, exercice: ex.name, champ: 'retiré de la séance' });
        continue;
      }

      const cat = resolveCatalog(op.catalogueId, op.parNom);
      if (!cat) {
        rejets.push(`Exercice de remplacement introuvable dans le catalogue (${op.catalogueId ?? op.parNom ?? '?'}) : ignoré.`);
        continue;
      }
      if (alreadyInDay(day, cat) || alreadyAdded(day.id, cat.id)) {
        rejets.push(`${cat.name} est déjà dans ${day.name} : remplacement ignoré.`);
        continue;
      }
      const excess = tryOp({ op: 'remplacer', jourId: day.id, exerciceId: ex.id, catalogueId: cat.id });
      if (excess) {
        rejets.push(`${cat.name} : ${excess}`);
        continue;
      }
      touched.add(`${day.id}|${ex.id}`);
      ops.push({ op: 'remplacer', jourId: day.id, exerciceId: ex.id, catalogueId: cat.id });
      changes.push({ jour: day.name, exercice: ex.name, champ: 'remplacé par', apres: cat.name });
      // Ce qui change en plus du mouvement : à voir AVANT d'appliquer.
      const added = findDay(working, day.id)?.exercises.find((e) => e.id === `cat-${cat.id}`);
      if (added) {
        const diff = (champ: string, avant: string, apres: string) => {
          if (avant !== apres) changes.push({ jour: day.name, exercice: cat.name, champ, avant, apres });
        };
        diff('séries', String(ex.sets), String(added.sets));
        diff('répétitions', ex.targetReps, added.targetReps);
        diff('repos', `${ex.restSeconds} s`, `${added.restSeconds} s`);
      }
      continue;
    }

    if (op.op === 'ajouter') {
      const cat = resolveCatalog(op.catalogueId, op.nom);
      if (!cat) {
        rejets.push(`Exercice introuvable dans le catalogue (${op.catalogueId ?? op.nom ?? '?'}) : ajout ignoré.`);
        continue;
      }
      if (alreadyInDay(day, cat) || alreadyAdded(day.id, cat.id)) {
        rejets.push(`${cat.name} est déjà dans ${day.name} : ajout ignoré.`);
        continue;
      }
      if ((findDay(working, day.id)?.exercises.length ?? 0) >= NEW_PROGRAM_LIMITS.exercicesParJourMax) {
        rejets.push(`${day.name} : déjà ${NEW_PROGRAM_LIMITS.exercicesParJourMax} exercices, la séance serait trop longue avec ${cat.name}.`);
        continue;
      }
      const excess = tryOp({ op: 'ajouter', jourId: day.id, catalogueId: cat.id });
      if (excess) {
        rejets.push(`${cat.name} : ${excess}`);
        continue;
      }
      ops.push({ op: 'ajouter', jourId: day.id, catalogueId: cat.id });
      const added = findDay(working, day.id)?.exercises.find((e) => e.id === `cat-${cat.id}`);
      changes.push({
        jour: day.name, exercice: cat.name, champ: 'ajouté à la séance',
        apres: added ? `(${added.sets}×${added.targetReps}, ${added.restSeconds} s de repos)` : undefined,
      });
      continue;
    }

    rejets.push("Modification d'un type inconnu : ignorée.");
  }

  return { ops, changes, rejets };
};

// ─── Application ──────────────────────────────────────────────────────────

const patchExercise = (program: Program, dayId: string, exerciseId: string, patch: Partial<Exercise>): Program => ({
  ...program,
  workouts: program.workouts.map((day) =>
    day.id !== dayId
      ? day
      : { ...day, exercises: day.exercises.map((ex) => (ex.id === exerciseId ? { ...ex, ...patch } : ex)) }
  ),
});

/** Applique les opérations validées sur une COPIE du programme. */
export const applyOps = (program: Program, ops: CoachPatchOp[]): Program => {
  let next = program;

  for (const op of ops) {
    if (op.op === 'reglages') {
      const patch: Partial<Exercise> = {};
      if (typeof op.series === 'number') patch.sets = op.series;
      if (typeof op.reps === 'string') patch.targetReps = op.reps;
      if (typeof op.reposS === 'number') patch.restSeconds = op.reposS;
      next = patchExercise(next, op.jourId, op.exerciceId, patch);
      continue;
    }
    if (op.op === 'retirer') {
      next = removeExerciseFromWorkout(next, op.jourId, op.exerciceId);
      continue;
    }
    if (op.op === 'ajouter') {
      const cat = catalogById.get(op.catalogueId);
      if (cat) next = addCatalogExerciseToWorkout(next, op.jourId, cat);
      continue;
    }
    if (op.op === 'remplacer') {
      const cat = catalogById.get(op.catalogueId);
      if (!cat) continue;
      // L'ordre de la séance compte (échauffement d'abord, isolation ensuite) :
      // on ajoute puis on remet le nouvel exercice à la place de l'ancien,
      // au lieu de le laisser à la fin.
      const withNew = addCatalogExerciseToWorkout(next, op.jourId, cat);
      next = {
        ...withNew,
        workouts: withNew.workouts.map((day) => {
          if (day.id !== op.jourId) return day;
          const added = day.exercises.find((e) => e.id === `cat-${cat.id}`);
          if (!added) return day;
          const slot = day.exercises.findIndex((e) => e.id === op.exerciceId);
          const fitted = slot < 0 ? added
            : { ...added, ...inheritedSettings(day.exercises[slot], added, cat.type === 'Polyarticulaire') };
          const without = day.exercises.filter((e) => e.id !== op.exerciceId && e.id !== added.id);
          if (slot < 0) return { ...day, exercises: [...without, fitted] };
          return { ...day, exercises: [...without.slice(0, slot), fitted, ...without.slice(slot)] };
        }),
      };
      continue;
    }
  }

  // Seules les séances dont les exercices ou les réglages ont changé.
  return {
    ...next,
    workouts: next.workouts.map((day) => (program.workouts.includes(day) ? day : withDaySummary(day))),
  };
};

// ─── Programme « ajusté par le coach » ────────────────────────────────────
//
// On ne modifie jamais un programme intégré : ils sont écrits dans le code,
// pas dans des données. Les modifications produisent donc un programme
// personnalisé dérivé, avec un id STABLE (un seul « ajusté par le coach »
// dans la liste, pas un par validation), et l'original reste disponible.

export const COACH_PROGRAM_PREFIX = 'coach-';

/** Id du programme ajusté correspondant à un programme de base. */
export const coachProgramIdFor = (baseId: string): string =>
  baseId.startsWith(COACH_PROGRAM_PREFIX) ? baseId : `${COACH_PROGRAM_PREFIX}${baseId}`;

export const isCoachProgram = (id: string): boolean => id.startsWith(COACH_PROGRAM_PREFIX);

/** Nom de base, sans le suffixe du coach (numéro compris) — pour ne pas
 *  empiler « · ajusté par le coach · ajusté par le coach ». */
const COACH_SUFFIX = ' · ajusté par le coach';
const COACH_SUFFIX_PATTERN = / · ajusté par le coach(?: \(\d+\))?/g;

/** `existingIds` : les programmes déjà dans la liste, et ceux supprimés que l'historique
 *  utilise encore. En repartant de l'original, on ne doit écraser aucune version ajustée. */
export const buildCoachProgram = (base: Program, ops: CoachPatchOp[], existingIds: string[] = []): Program => {
  const applied = applyOps(base, ops);
  let derivedId = coachProgramIdFor(base.id);
  let copy = 1;
  if (derivedId !== base.id) {
    while (existingIds.includes(derivedId)) derivedId = `${coachProgramIdFor(base.id)}-${++copy}`;
  }
  // Nouveaux identifiants de séance quand on part d'un AUTRE programme : getWorkout()
  // retrouve une séance par son id, et il rendrait la version d'origine (intégrée ou
  // non modifiée) au lieu de la version ajustée — la séance démarrerait sans les
  // changements validés. Si la base est déjà un programme du coach aux ids propres, ils restent
  // (un programme du coach créé avant ce correctif garde les ids d'origine : on le migre).
  const hasOwnIds = derivedId === base.id && applied.workouts.every((w) => w.id.startsWith(`${derivedId}-`));
  const patched: Program = hasOwnIds
    ? applied
    : {
        ...applied,
        workouts: applied.workouts.map((w, i) => ({ ...w, id: `${derivedId}-j${i + 1}` })),
        dayAccents: Object.fromEntries(
          applied.workouts.map((w, i) => [`${derivedId}-j${i + 1}`, applied.dayAccents?.[w.id] ?? NEUTRAL_ACCENTS[i % NEUTRAL_ACCENTS.length]])
        ),
        dayTypeLabels: Object.fromEntries(
          applied.workouts.map((w, i) => [`${derivedId}-j${i + 1}`, applied.dayTypeLabels?.[w.id] ?? `J${i + 1}`])
        ),
      };
  const cleanName = base.name.replace(COACH_SUFFIX_PATTERN, '');
  // Un programme ajusté sur place garde son numéro.
  const number = derivedId === base.id ? Number(/ \((\d+)\)$/.exec(base.name)?.[1] ?? 1) : copy;
  return {
    ...patched,
    id: derivedId,
    name: `${cleanName}${COACH_SUFFIX}${number > 1 ? ` (${number})` : ''}`,
    focusLabel: base.focusLabel,
    shortDescription: base.shortDescription,
    source: `Dérivé de « ${cleanName} », modifié sur proposition du coach IA et validé par toi.`,
    isCustom: true,
  };
};

// ─── Programme complet proposé par le coach ───────────────────────────────
//
// Même principe que pour les modifications : le coach propose, l'appli
// vérifie, l'utilisateur valide. La différence c'est l'ampleur — une semaine
// entière — donc le contrôle le plus important n'est pas exercice par
// exercice mais GLOBAL : le volume hebdomadaire par groupe musculaire.
// Un programme dont chaque séance est correcte peut très bien faire 22 séries
// de pectoraux sur la semaine.

/** Accents de couleur par jour, repris de utils/importParser pour que les
 *  programmes venus d'ailleurs aient tous la même allure. */
const NEUTRAL_ACCENTS = ['#7c6fcd', '#e03030', '#e8a020', '#2563eb', '#16a34a', '#ea580c', '#d946ef', '#0891b2'];

/** Estimation de durée : même formule que le générateur de l'appli
 *  (`workoutGenerator.exerciseSeconds`), soit séries × (45 s d'effort +
 *  le repos de l'exercice), plus 6 min d'échauffement. Le repos compte pour
 *  l'essentiel du temps : en l'oubliant, une séance de 7 séries s'affichait
 *  « ≈ 11 min » au lieu de 26. */
const WARMUP_MINUTES = 6;
const SECONDS_PER_SET = 45;

export const NEW_PROGRAM_LIMITS = {
  joursMin: 1,
  joursMax: 7,
  exercicesParJourMin: 2,
  exercicesParJourMax: 10,
} as const;

export interface CoachNewProgramExercise {
  catalogueId: string;
  series?: number;
  reps?: string;
  reposS?: number;
}

export interface CoachNewProgramDay {
  nom: string;
  focus?: string;
  exercices: CoachNewProgramExercise[];
}

export interface CoachNewProgram {
  nom: string;
  raison: string;
  jours: CoachNewProgramDay[];
}

export interface NewProgramPreview {
  jour: string;
  focus?: string;
  duree: string;
  /** Une ligne par exercice, déjà mise en forme : « Développé couché — 4×8-10, 150 s ». */
  exercices: string[];
}

export interface ValidatedNewProgram {
  /** null si la proposition n'est pas applicable — `rejets` dit pourquoi. */
  program: Program | null;
  apercu: NewProgramPreview[];
  /** Volume hebdomadaire par groupe, tel que l'appli le calcule. */
  volume: { groupe: string; series: number; depasse: boolean }[];
  rejets: string[];
}

const skeletonDay = (id: string, nom: string, focus: string | undefined, index: number): WorkoutDay => ({
  id,
  dayNumber: index + 1,
  name: nom,
  focus: focus ?? '',
  muscleGroups: '',
  estimatedDuration: '',
  exercises: [],
});

/**
 * Vérifie un programme proposé par le coach et le construit s'il tient debout.
 * Ne modifie rien dans le store : renvoie un objet Program prêt à être ajouté,
 * ou null avec les raisons.
 */
export const validateNewProgram = (proposal: CoachNewProgram): ValidatedNewProgram => {
  const rejets: string[] = [];
  const jours = Array.isArray(proposal?.jours) ? proposal.jours : [];

  if (jours.length < NEW_PROGRAM_LIMITS.joursMin || jours.length > NEW_PROGRAM_LIMITS.joursMax) {
    rejets.push(`Un programme de ${jours.length} séances n'est pas exploitable (il en faut entre ${NEW_PROGRAM_LIMITS.joursMin} et ${NEW_PROGRAM_LIMITS.joursMax}).`);
    return { program: null, apercu: [], volume: [], rejets };
  }

  // ── Construction, séance par séance ──
  // Texte écrit par un modèle : un nombre ou un objet à la place d'une chaîne ne doit pas faire planter.
  const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const name = str(proposal.nom) || 'Programme proposé par le coach';
  const dayAccents: Record<string, string> = {};
  const dayTypeLabels: Record<string, string> = {};
  // Ids de séance propres à CE programme : getWorkout() retrouve une séance par
  // son id seul, deux programmes du coach partageant « coach-j1 » se voleraient
  // leurs séances (et l'historique de l'un s'afficherait avec les exercices de l'autre).
  const programId = `coach-nouveau-${Date.now()}`;
  const dayIdOf = (index: number) => `${programId}-j${index + 1}`;

  let program: Program = {
    id: programId,
    name,
    focusLabel: `${name} · proposé par le coach`,
    shortDescription: `${jours.length} séance${jours.length > 1 ? 's' : ''} par semaine, construites par le coach IA à partir de tes stats et validées par toi.`,
    source:
      'Programme proposé par le coach IA à partir de tes statistiques, construit uniquement avec des '
      + 'exercices du catalogue de l\'appli, puis vérifié contre les repères de volume pour un adolescent '
      + 'et validé par toi. Ce n\'est pas un programme rédigé par un professionnel de santé.',
    isCustom: true,
    workouts: jours.map((jour, i) => skeletonDay(dayIdOf(i), str(jour?.nom) || `Séance ${i + 1}`, str(jour?.focus) || undefined, i)),
    dayAccents,
    dayTypeLabels,
  };

  jours.forEach((jour, i) => {
    const dayId = dayIdOf(i);
    dayAccents[dayId] = NEUTRAL_ACCENTS[i % NEUTRAL_ACCENTS.length];
    dayTypeLabels[dayId] = `J${i + 1}`;

    const exercices = Array.isArray(jour?.exercices) ? jour.exercices : [];
    for (const wanted of exercices) {
      const cat = catalogById.get(str(wanted?.catalogueId));
      if (!cat) {
        rejets.push(`${str(jour?.nom) || `Séance ${i + 1}`} : exercice introuvable dans le catalogue (${str(wanted?.catalogueId) || '?'}), ignoré.`);
        continue;
      }
      const exId = `cat-${cat.id}`;
      // Deux fois le même exercice : le second écraserait les réglages du premier.
      if (program.workouts[i].exercises.some((e) => e.id === exId)) {
        rejets.push(`${cat.name} était en double dans ${program.workouts[i].name}, gardé une seule fois.`);
        continue;
      }
      program = addCatalogExerciseToWorkout(program, dayId, cat);

      // Réglages demandés, chacun ramené dans les limites — ici on CORRIGE au
      // lieu de rejeter : un exercice tout neuf sans réglage valide n'a pas de
      // valeur « avant » à conserver, et la valeur par défaut du catalogue est
      // toujours acceptable. Chaque correction est signalée.
      const patch: Partial<Exercise> = {};

      const series = toNumber(wanted.series);
      if (series !== undefined && !Number.isNaN(series)) {
        const s = Math.min(PATCH_LIMITS.setsMax, Math.max(PATCH_LIMITS.setsMin, Math.round(series)));
        if (s !== Math.round(series)) rejets.push(`${cat.name} : ${Math.round(series)} séries ramenées à ${s}.`);
        patch.sets = s;
      }
      const reps = toRepsText(wanted.reps);
      if (reps !== undefined) {
        const defaults = program.workouts[i].exercises.find((e) => e.id === exId)?.targetReps ?? '';
        const problem = repsProblem(reps, isTimedTarget(defaults) || cat.pattern === 'Gainage');
        if (problem) rejets.push(`${cat.name} : ${problem} Valeur du catalogue gardée.`);
        else patch.targetReps = reps;
      }
      const reposS = toNumber(wanted.reposS);
      if (reposS !== undefined && !Number.isNaN(reposS)) {
        const floor = cat.type === 'Polyarticulaire' ? PATCH_LIMITS.restFloorCompound : PATCH_LIMITS.restMin;
        const r = Math.min(PATCH_LIMITS.restMax, Math.max(floor, Math.round(reposS)));
        if (r !== Math.round(reposS)) rejets.push(`${cat.name} : repos de ${Math.round(reposS)} s ramené à ${r} s.`);
        patch.restSeconds = r;
      }

      if (Object.keys(patch).length > 0) {
        program = {
          ...program,
          workouts: program.workouts.map((d) =>
            d.id !== dayId ? d : { ...d, exercises: d.exercises.map((e) => (e.id === exId ? { ...e, ...patch } : e)) }
          ),
        };
      }
    }
  });

  // ── Séances trop maigres ──
  const maigres = program.workouts.filter((d) => d.exercises.length < NEW_PROGRAM_LIMITS.exercicesParJourMin);
  if (maigres.length > 0) {
    rejets.push(`${maigres.map((d) => d.name).join(', ')} : moins de ${NEW_PROGRAM_LIMITS.exercicesParJourMin} exercices exploitables, le programme n'est pas applicable.`);
    return { program: null, apercu: [], volume: [], rejets };
  }
  const trop = program.workouts.filter((d) => d.exercises.length > NEW_PROGRAM_LIMITS.exercicesParJourMax);
  if (trop.length > 0) {
    rejets.push(`${trop.map((d) => d.name).join(', ')} : plus de ${NEW_PROGRAM_LIMITS.exercicesParJourMax} exercices, c'est trop long pour une séance.`);
    return { program: null, apercu: [], volume: [], rejets };
  }

  // ── Le contrôle qui compte : le volume de la SEMAINE ──
  // `weeklySetsByGroup` compte les séries par groupe principal de chaque
  // exercice — pas le volume « effectif » avec les synergistes de muscleMap.
  // C'est volontaire : c'est la même mesure que celle affichée à côté du
  // générateur, et elle suffit à attraper le vrai risque (un programme qui
  // empile 22 séries de pectoraux sur la semaine).
  const volume = weeklySetsByGroup(program).map((v) => ({
    groupe: v.group,
    series: v.sets,
    depasse: v.sets > PATCH_LIMITS.volumeMaxHebdo,
  }));
  const depassements = volume.filter((v) => v.depasse);
  if (depassements.length > 0) {
    for (const d of depassements) {
      rejets.push(`${d.groupe.toLowerCase()} : ${d.series} séries sur la semaine, le plafond à ton âge est de ${PATCH_LIMITS.volumeMaxHebdo}.`);
    }
    return { program: null, apercu: [], volume, rejets };
  }

  // ── Finitions : groupes travaillés et durée estimée ──
  program = { ...program, dayAccents, dayTypeLabels, workouts: program.workouts.map(withDaySummary) };

  const apercu: NewProgramPreview[] = program.workouts.map((d) => ({
    jour: d.name,
    focus: d.focus || undefined,
    duree: d.estimatedDuration,
    exercices: d.exercises.map((e) => `${e.name} — ${e.sets}×${e.targetReps}, ${e.restSeconds} s`),
  }));

  return { program, apercu, volume, rejets };
};

import { EXERCISE_CATALOG, type CatalogExercise, type Equipment } from '../data/exercisesCatalog';
import type { Exercise, WorkoutDay } from '../data/types';
import type { Program } from '../data/programs';
import { needsPullupBar } from './gymAdapt';

/**
 * Générateur de programme : construit un programme complet (plusieurs séances)
 * à partir du catalogue d'exercices et des préférences de l'utilisateur.
 *
 * Rien n'est inventé ici — le générateur ne fait que SÉLECTIONNER des exercices
 * réels du catalogue et leur appliquer un schéma séries/reps/repos classique.
 * S'il ne trouve pas assez d'exercices (matériel trop limité par exemple), il
 * le dit dans `warnings` plutôt que de compléter avec n'importe quoi.
 */

// ─── Préférences ─────────────────────────────────────────────────────────────

export type Goal = 'force' | 'hypertrophie' | 'endurance';
export type SplitKind = 'auto' | 'fullbody' | 'upper-lower' | 'ppl';
export type Level = 'Débutant' | 'Intermédiaire' | 'Avancé';

export interface GeneratorPrefs {
  /** Nombre de séances par semaine (2 à 6). */
  daysPerWeek: number;
  /** Découpage voulu ; 'auto' choisit selon daysPerWeek. */
  split: SplitKind;
  /** Matériel disponible. Liste vide = aucune restriction. */
  equipment: Equipment[];
  /** Durée cible d'une séance, en minutes. */
  sessionMinutes: number;
  level: Level;
  goal: Goal;
  /** Groupes musculaires à prioriser (un exercice de plus quand la place le permet). */
  priorityGroups: string[];
  /** Exercices du catalogue à ne jamais proposer (ids du catalogue). */
  excludedIds: string[];
  /** Barre de traction disponible. Absent : oui seulement si on a l'air d'être en salle. */
  pullupBar?: boolean;
  /** Graine aléatoire — change à chaque "Régénérer" pour varier les choix. */
  seed: number;
}

export const DEFAULT_PREFS: GeneratorPrefs = {
  daysPerWeek: 4,
  split: 'auto',
  equipment: [],
  sessionMinutes: 60,
  level: 'Intermédiaire',
  goal: 'hypertrophie',
  priorityGroups: [],
  excludedIds: [],
  seed: 1,
};

// ─── Schémas séries / reps / repos ───────────────────────────────────────────

interface Scheme { sets: number; reps: string; rest: number; }

/**
 * Schémas classiques par objectif. Le polyarticulaire prend plus de repos que
 * l'isolation — c'est la seule règle qui change entre les deux.
 */
const SCHEMES: Record<Goal, { compound: Scheme; isolation: Scheme }> = {
  force: {
    compound: { sets: 5, reps: '5', rest: 180 },
    isolation: { sets: 3, reps: '8', rest: 120 },
  },
  hypertrophie: {
    compound: { sets: 4, reps: '6-10', rest: 150 },
    isolation: { sets: 3, reps: '10-15', rest: 90 },
  },
  endurance: {
    compound: { sets: 3, reps: '15-20', rest: 75 },
    isolation: { sets: 3, reps: '15-20', rest: 60 },
  },
};

/** Un exercice de gainage se compte en secondes, pas en répétitions. */
const HOLD_SCHEME: Scheme = { sets: 3, reps: '30-45 s', rest: 60 };

/** Au-delà, une séance s'étire sans rien apporter. */
const MAX_EXERCISES = 8;
/** Secondes de travail estimées pour une série (hors repos). */
const SECONDS_PER_SET = 45;
/** Échauffement forfaitaire retiré du temps disponible. */
const WARMUP_MINUTES = 6;

// ─── Découpages ──────────────────────────────────────────────────────────────

interface DayTemplate {
  name: string;
  focus: string;
  typeLabel: string;
  accent: string;
  /** Groupes musculaires travaillés, dans l'ordre de passage. */
  groups: string[];
}

// Ordre volontaire : les groupes les plus gros (et les polyarticulaires) en
// premier, quand on est frais.
const PUSH: DayTemplate = {
  name: 'Push', focus: 'Poussée', typeLabel: 'PUSH', accent: '#e03030',
  groups: ['PECS', 'ÉPAULES', 'TRICEPS'],
};
const PULL: DayTemplate = {
  name: 'Pull', focus: 'Tirage', typeLabel: 'PULL', accent: '#7c6fcd',
  groups: ['DOS', 'DELTOÏDE POSTÉRIEUR', 'BICEPS'],
};
const LEGS: DayTemplate = {
  name: 'Legs', focus: 'Jambes', typeLabel: 'LEGS', accent: '#e8a020',
  groups: ['QUADRICEPS', 'ISCHIO-JAMBIERS', 'FESSIERS', 'MOLLETS'],
};
const UPPER: DayTemplate = {
  name: 'Upper', focus: 'Haut du corps', typeLabel: 'UPPER', accent: '#2563eb',
  groups: ['PECS', 'DOS', 'ÉPAULES', 'BICEPS', 'TRICEPS'],
};
const LOWER: DayTemplate = {
  name: 'Lower', focus: 'Bas du corps', typeLabel: 'LOWER', accent: '#16a34a',
  groups: ['QUADRICEPS', 'ISCHIO-JAMBIERS', 'FESSIERS', 'MOLLETS', 'ABDOS'],
};
const FULL: DayTemplate = {
  name: 'Full body', focus: 'Corps entier', typeLabel: 'FULL', accent: '#ea580c',
  groups: ['QUADRICEPS', 'PECS', 'DOS', 'ÉPAULES', 'ISCHIO-JAMBIERS', 'ABDOS'],
};

/** Groupes prioritaires qu'on peut ajouter à un jour qui ne les prévoit pas (FULL : tous). */
const EXTRA_GROUPS: Record<string, string[]> = {
  PUSH: ['ABDOS'],
  PULL: ['TRAPÈZES', 'LOMBAIRES', 'AVANT-BRAS'],
  LEGS: ['ABDOS', 'LOMBAIRES'],
  UPPER: ['TRAPÈZES', 'DELTOÏDE POSTÉRIEUR', 'AVANT-BRAS'],
  LOWER: ['LOMBAIRES'],
};

/** Quand rien n'est faisable pour un jour (Pull au poids du corps sans barre), ce qui le reste
 *  toujours : une séance vide ne se démarre pas et bloquerait le cycle. */
const FALLBACK_GROUPS = ['LOMBAIRES', 'ABDOS'];
/** Un jour de repli reste court : huit exercices d'abdos n'auraient aucun sens. */
const FALLBACK_MAX_EXERCISES = 4;

/** Quel découpage pour combien de séances par semaine. */
const resolveSplit = (prefs: GeneratorPrefs): Exclude<SplitKind, 'auto'> => {
  if (prefs.split !== 'auto') return prefs.split;
  if (prefs.daysPerWeek <= 3) return 'fullbody';
  if (prefs.daysPerWeek === 4) return 'upper-lower';
  return 'ppl';
};

/**
 * Suite de séances pour la semaine. On répète le motif du découpage autant de
 * fois que nécessaire ; les séances répétées sont suffixées A, B, C… et
 * recevront des exercices différents (voir pickExercise).
 */
const buildDayTemplates = (prefs: GeneratorPrefs): DayTemplate[] => {
  const split = resolveSplit(prefs);
  const pattern =
    split === 'fullbody' ? [FULL] :
    split === 'upper-lower' ? [UPPER, LOWER] :
    [PUSH, PULL, LEGS];

  const days: DayTemplate[] = [];
  for (let i = 0; i < prefs.daysPerWeek; i++) {
    const base = pattern[i % pattern.length];
    const round = Math.floor(i / pattern.length);
    // Une seule tournée : pas de suffixe. Plusieurs : Push A, Push B…
    const suffix = prefs.daysPerWeek > pattern.length ? ` ${String.fromCharCode(65 + round)}` : '';
    days.push({ ...base, name: `${base.name}${suffix}` });
  }
  return days;
};

// ─── Sélection des exercices ─────────────────────────────────────────────────

const LEVEL_RANK: Record<Level, number> = { 'Débutant': 1, 'Intermédiaire': 2, 'Avancé': 3 };

/** PRNG déterministe (mulberry32) : même graine → même programme, régénérable. */
const makeRandom = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a += 0x6D2B79F5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * Exercices utilisables compte tenu du matériel, du niveau et des exclusions.
 *
 * Deux garde-fous appris en testant le générateur :
 * - le poids du corps reste toujours autorisé (avoir des haltères n'empêche pas
 *   de faire des pompes) — sans ça, choisir "Haltères" supprimait tous les abdos ;
 * - si aucun exercice n'existe au niveau demandé pour ce groupe, on élargit d'un
 *   cran plutôt que de laisser le groupe sans rien.
 */
const hasPullupBar = (prefs: GeneratorPrefs): boolean =>
  prefs.pullupBar ?? (prefs.equipment.length === 0 ||
    prefs.equipment.includes('Machine') || prefs.equipment.includes('Poulie'));

const eligibleFor = (group: string, prefs: GeneratorPrefs): CatalogExercise[] => {
  const equipOk = (ex: CatalogExercise) =>
    (prefs.equipment.length === 0 ||
      prefs.equipment.includes(ex.equipment) ||
      ex.equipment === 'Poids du corps') &&
    (hasPullupBar(prefs) || !needsPullupBar(ex.name));

  // Mouvements trop techniques ou traumatisants pour quelqu'un qui n'a jamais
  // fait de muscu, quel que soit le niveau inscrit dans le catalogue.
  const tooHardForBeginner = (ex: CatalogExercise) =>
    prefs.level === 'Débutant' &&
    /dips\s*\(?\s*version|dips aux barres|buste penché|\blest|pull through|larry scott|fente bulgare|soulevé de terre|squat (bulgare|sauté)|pistol|nordique|power clean|[ée]paul[ée] \(|good morning|[ée]quilibre|\btractions\b/i.test(`${ex.name} ${ex.id}`);

  const base = EXERCISE_CATALOG.filter((ex) =>
    ex.group === group && !prefs.excludedIds.includes(ex.id) && equipOk(ex) && !tooHardForBeginner(ex)
  );

  // Un débutant n'est jamais élargi jusqu'aux mouvements « Avancé ».
  const maxRank = prefs.level === 'Débutant' ? 2 : 3;
  for (let rank = LEVEL_RANK[prefs.level]; rank <= maxRank; rank++) {
    const atLevel = base.filter((ex) => LEVEL_RANK[ex.level] <= rank);
    if (atLevel.length > 0) return atLevel;
  }
  return [];
};

/**
 * Choisit un exercice pour un groupe donné.
 * Priorité : polyarticulaire d'abord si demandé, puis les "essentiels", puis
 * tirage aléatoire (graine) parmi les candidats restants. `used` évite de
 * reproposer le même exercice ailleurs dans le programme.
 */
const pickExercise = (
  group: string,
  wantCompound: boolean,
  prefs: GeneratorPrefs,
  used: Set<string>,
  usedToday: Set<string>,
  rand: () => number
): CatalogExercise | null => {
  const all = eligibleFor(group, prefs);
  // `used` = déjà pris ailleurs dans le programme → on préfère varier.
  // `usedToday` = déjà dans CETTE séance → interdit, sans exception : sinon un
  // programme "élastique uniquement" sortait deux fois le même exercice.
  const sameDayOk = all.filter((ex) => !usedToday.has(ex.id));
  const fresh = sameDayOk.filter((ex) => !used.has(ex.id));
  let pool = fresh.length > 0 ? fresh : sameDayOk;
  // Débutant : machines, poulies, haltères ou poids du corps avant la barre libre.
  if (prefs.level === 'Débutant') {
    const guided = sameDayOk.filter((ex) => ex.equipment !== 'Barre' && ex.equipment !== 'Barre EZ');
    const freshGuided = guided.filter((ex) => !used.has(ex.id));
    if (guided.length > 0) pool = freshGuided.length > 0 ? freshGuided : guided;
  }
  if (pool.length === 0) return null;

  // L'ordre compte : un exercice "essentiel" du bon type d'abord, puis n'importe
  // quel essentiel. Sans cette 2e ligne avant le type, un 5x5 de biceps tombait
  // sur "Drag curl" au lieu du curl à la barre, parce que la base source classe
  // quelques curls comme polyarticulaires.
  const wantedType = wantCompound ? 'Polyarticulaire' : 'Isolation';
  const tiers = [
    pool.filter((ex) => ex.type === wantedType && ex.essential),
    pool.filter((ex) => ex.essential),
    pool.filter((ex) => ex.type === wantedType),
    pool,
  ];
  const tier = tiers.find((t) => t.length > 0);
  if (!tier) return null;
  return tier[Math.floor(rand() * tier.length)];
};

/** Durée d'un exercice (travail + repos) en secondes. */
const exerciseSeconds = (ex: Exercise) => ex.sets * (SECONDS_PER_SET + ex.restSeconds);

/** Convertit un exercice du catalogue en exercice de séance. Sert aussi à l'ajout
 *  pendant la séance, où aucun objectif n'est demandé : d'où la valeur par défaut. */
export const toSessionExercise = (cat: CatalogExercise, goal: Goal = 'hypertrophie', setsOverride?: number, beginner = false): Exercise => {
  let base = cat.pattern === 'Gainage'
    ? HOLD_SCHEME
    : cat.type === 'Polyarticulaire' ? SCHEMES[goal].compound : SCHEMES[goal].isolation;
  if (beginner && goal === 'force' && cat.pattern !== 'Gainage') {
    base = cat.type === 'Polyarticulaire'
      ? { sets: 3, reps: '8-12', rest: 150 }
      : SCHEMES.hypertrophie.isolation;
  }
  // Des abdos classés « polyarticulaires » ne se travaillent pas pour autant comme un squat lourd.
  if (cat.group === 'ABDOS' && cat.pattern !== 'Gainage') base = SCHEMES[goal].isolation;
  // Sans charge réglable, une série lourde de 5 n'existe pas (« squat au poids du corps 4 × 5 »).
  if ((cat.equipment === 'Poids du corps' || cat.equipment === 'Élastique') && cat.pattern !== 'Gainage') {
    if (goal === 'force') {
      const compound = cat.type === 'Polyarticulaire' && cat.group !== 'ABDOS';
      base = { sets: compound ? Math.min(base.sets, 4) : 3, reps: '8-15', rest: 90 };
    } else if (parseInt(base.reps, 10) < 8) {
      base = { ...base, reps: '8-12' };
    }
  }
  // Un plafond de séries ne peut que RÉDUIRE : un exercice prévu à 3 séries ne passe pas à 4.
  const scheme = setsOverride ? { ...base, sets: Math.min(base.sets, Math.max(2, setsOverride)) } : base;
  return {
    // Préfixe `cat-` : l'id reste le même d'un programme généré à l'autre, donc
    // les records et les courbes de progression se cumulent au lieu de repartir
    // de zéro à chaque régénération.
    id: `cat-${cat.id}`,
    name: cat.name,
    muscleGroup: cat.group,
    sets: scheme.sets,
    targetReps: scheme.reps,
    restSeconds: scheme.rest,
    restMode: 'normal',
    isSuperset: false,
    defaultWeight: cat.equipment === 'Poids du corps' ? 'PDC' : '',
    notes: '',
  };
};

// ─── Génération ──────────────────────────────────────────────────────────────

export interface GeneratedProgram {
  program: Program;
  /** Problèmes rencontrés, à afficher honnêtement plutôt que de les cacher. */
  warnings: string[];
  /** Ceux de `warnings` qui sont une simple information : à montrer sans ton d'alerte. */
  infos: string[];
}

export const generateProgram = (prefs: GeneratorPrefs, name?: string): GeneratedProgram => {
  const rand = makeRandom(prefs.seed);
  const templates = buildDayTemplates(prefs);
  const used = new Set<string>();
  const warnings: string[] = [];
  const infos: string[] = [];
  const missingGroups = new Set<string>();
  const tightDays = new Set<string>();   // séries réduites pour tenir dans le temps
  const shortDays = new Set<string>();   // groupes retirés faute de temps
  const underfilled: string[] = [];      // bien plus courtes que demandé
  const replacedDays: string[] = [];     // rien de faisable : abdos et bas du dos à la place

  const budgetSeconds = Math.max(0, prefs.sessionMinutes - WARMUP_MINUTES) * 60;
  const workouts: WorkoutDay[] = [];
  const dayAccents: Record<string, string> = {};
  const dayTypeLabels: Record<string, string> = {};

  templates.forEach((tpl, index) => {
    const dayId = `gen-${prefs.seed}-${index + 1}`;
    const usedToday = new Set<string>();

    // ── 1er passage : un exercice par groupe du jour, polyarticulaire d'abord.
    // Chaque groupe du découpage DOIT être servi : en testant, un full body de
    // 60 min s'arrêtait après 4 exercices et ne travaillait jamais les ischios
    // ni les abdos. Plutôt que de sacrifier des groupes entiers, on réduit le
    // nombre de séries — c'est ce que ferait un vrai programme.
    const picked: CatalogExercise[] = [];
    // Priorités absentes du découpage (biceps en full body, abdos en PPL…) : on les
    // greffe sur les jours qui s'y prêtent, deux au plus, à tour de rôle.
    const absent = prefs.priorityGroups.filter((g) =>
      !tpl.groups.includes(g) && (EXTRA_GROUPS[tpl.typeLabel]?.includes(g) ?? true));
    const extras = absent.length > 2
      ? [absent[(index * 2) % absent.length], absent[(index * 2 + 1) % absent.length]]
      : absent;
    const dayGroups = [...tpl.groups, ...extras];
    // Aucun groupe du jour n'a le moindre candidat : on passe aux groupes de repli.
    const replaced = dayGroups.every((g) => eligibleFor(g, prefs).length === 0) &&
      !(prefs.level === 'Débutant' && dayGroups.includes('ISCHIO-JAMBIERS') && eligibleFor('FESSIERS', prefs).length > 0);
    if (replaced) {
      dayGroups.forEach((g) => missingGroups.add(g));
      replacedDays.push(tpl.name);
    }
    const workedGroups = replaced ? FALLBACK_GROUPS : dayGroups;
    const maxExercises = replaced ? FALLBACK_MAX_EXERCISES : MAX_EXERCISES;
    for (const group of workedGroups) {
      let cat = pickExercise(group, !extras.includes(group), prefs, used, usedToday, rand);
      // Débutant sans machine : pas d'ischios faisables, le pont fessier prend le relais.
      if (!cat && group === 'ISCHIO-JAMBIERS' && prefs.level === 'Débutant') {
        cat = pickExercise('FESSIERS', false, prefs, used, usedToday, rand);
      }
      if (!cat) { missingGroups.add(group); continue; }
      picked.push(cat);
      usedToday.add(cat.id);
      used.add(cat.id);
    }

    const buildAt = (setsOverride?: number) =>
      picked.map((cat) => toSessionExercise(cat, prefs.goal, setsOverride, prefs.level === 'Débutant'));
    const costOf = (list: Exercise[]) => list.reduce((sum, e) => sum + exerciseSeconds(e), 0);

    let exercises = buildAt();
    let trimmedSets = false;
    // `setsCap` est retenu pour l'appliquer aussi à l'isolation du 2e passage :
    // 2 séries de squat suivies de 3 séries de leg extension n'aurait aucun sens.
    let setsCap: number | undefined;
    for (let cap = 4; cap >= 2 && costOf(exercises) > budgetSeconds; cap--) {
      exercises = buildAt(cap);
      setsCap = cap;
      trimmedSets = true;
    }
    // Toujours trop long même à 2 séries : là seulement on retire des exercices,
    // en gardant l'ordre (donc les gros groupes, placés en premier).
    let droppedGroups = 0;
    while (exercises.length > 1 && costOf(exercises) > budgetSeconds) {
      // Les groupes prioritaires partent en dernier.
      let drop = exercises.length - 1;
      while (drop > 0 && prefs.priorityGroups.includes(exercises[drop].muscleGroup)) drop--;
      if (drop === 0) drop = exercises.length - 1;
      exercises = exercises.filter((_, i) => i !== drop);
      droppedGroups++;
    }
    if (trimmedSets) tightDays.add(tpl.name);
    if (droppedGroups > 0) shortDays.add(tpl.name);

    // ── 2e passage : de l'isolation tant qu'il reste du temps, groupes
    // prioritaires d'abord.
    let spent = costOf(exercises);
    const priorityFirst = [
      ...workedGroups.filter((g) => prefs.priorityGroups.includes(g)),
      ...(replaced ? FALLBACK_GROUPS : tpl.groups).filter((g) => !prefs.priorityGroups.includes(g)),
    ];
    // Plusieurs tours : un seul laissait une séance de 90 min s'arrêter vers 50.
    let added = true;
    for (let round = 0; added; round++) {
      added = false;
      for (const group of priorityFirst) {
        // Le premier tour passe partout ; ensuite on plafonne pour rester faisable.
        if ((round > 0 || replaced) && exercises.length >= maxExercises) break;
        const cat = pickExercise(group, false, prefs, used, usedToday, rand);
        if (!cat) continue;
        const exercise = toSessionExercise(cat, prefs.goal, setsCap, prefs.level === 'Débutant');
        if (spent + exerciseSeconds(exercise) > budgetSeconds) continue;
        exercises.push(exercise);
        usedToday.add(cat.id);
        used.add(cat.id);
        spent += exerciseSeconds(exercise);
        added = true;
      }
    }

    const minutes = Math.round(spent / 60) + WARMUP_MINUTES;
    // Tout est exclu, même le repli : mieux vaut une séance de moins qu'une séance vide.
    if (exercises.length === 0) return;
    if (!replaced && minutes < prefs.sessionMinutes * 0.75) underfilled.push(`${tpl.name} (environ ${minutes} min)`);
    workouts.push({
      id: dayId,
      dayNumber: workouts.length + 1,
      name: tpl.name,
      focus: replaced ? 'Abdos et bas du dos' : tpl.focus,
      muscleGroups: (replaced
        ? FALLBACK_GROUPS.filter((g) => exercises.some((e) => e.muscleGroup === g))
        : [...tpl.groups, ...extras.filter((g) => exercises.some((e) => e.muscleGroup === g))]).join(' / '),
      estimatedDuration: `≈ ${minutes} min`,
      exercises,
    });
    dayAccents[dayId] = tpl.accent;
    dayTypeLabels[dayId] = tpl.typeLabel;
  });

  const unplaced = prefs.priorityGroups.filter((g) =>
    !workouts.some((wk) => wk.exercises.some((e) => e.muscleGroup === g)));
  if (unplaced.length > 0) {
    warnings.push(
      `Priorité non placée : ${unplaced.join(', ')}. Allonge la séance, ajoute une séance ` +
      `ou élargis le matériel.`
    );
  }
  if (prefs.level === 'Débutant' && prefs.goal === 'force') {
    warnings.push('Pour débuter : des séries de 8 à 12 plutôt que des séries lourdes de 5, le temps d\'apprendre les gestes.');
  }
  if (missingGroups.size > 0) {
    warnings.push(
      `Aucun exercice trouvé pour : ${[...missingGroups].join(', ')}. ` +
      `Élargis le matériel disponible ou monte le niveau pour couvrir ces groupes.` +
      (hasPullupBar(prefs) ? '' : ' Sans barre de traction, le dos et les biceps sont difficiles à travailler.')
    );
  }
  if (replacedDays.length > 0) {
    warnings.push(
      `${replacedDays.join(', ')} : aucun exercice de la séance prévue n'est faisable avec tes réglages, ` +
      `des abdos et du bas du dos la remplacent.` +
      (hasPullupBar(prefs) ? '' : ' Avec une barre de traction, tu retrouves de vraies séances de tirage.')
    );
  }
  if (tightDays.size > 0) {
    const info = `Séances ajustées pour tenir en ${prefs.sessionMinutes} min.`;
    infos.push(info);
    warnings.push(info);
  }
  if (underfilled.length > 0) {
    warnings.push(
      `${underfilled.join(', ')} : plus court que les ${prefs.sessionMinutes} min demandées, ` +
      `faute d'autres exercices adaptés à tes réglages.`
    );
  }
  const split = resolveSplit(prefs);
  if (split === 'ppl' && prefs.daysPerWeek < 3) {
    warnings.push(
      'Avec 2 séances, Push/Pull/Legs laisse les jambes de côté : choisis 3 séances ou le Full body.'
    );
  }
  if (shortDays.size > 0) {
    warnings.push(
      `${prefs.sessionMinutes} min ne suffisent pas pour ${[...shortDays].join(', ')} : ` +
      `certains groupes ont dû être retirés. Allonge la séance ou passe à un découpage ` +
      `avec plus de séances par semaine.`
    );
  }

  const splitLabel = split === 'fullbody' ? 'Full body'
    : split === 'upper-lower' ? 'Upper / Lower' : 'Push / Pull / Legs';

  const program: Program = {
    id: `genere-${prefs.seed}`,
    name: name?.trim() || `${splitLabel} ${prefs.daysPerWeek}x`,
    focusLabel: `${splitLabel} · ${goalLabel(prefs.goal)}`,
    shortDescription:
      `${workouts.length} séances/semaine, ${splitLabel.toLowerCase()}, ` +
      `~${prefs.sessionMinutes} min, niveau ${prefs.level.toLowerCase()}.`,
    source:
      'Programme construit automatiquement par l\'appli à partir du catalogue d\'exercices ' +
      'et de tes préférences. Ce n\'est pas un programme d\'un coach ni la copie d\'une méthode ' +
      'existante — à ajuster selon ton ressenti.',
    isCustom: true,
    workouts,
    dayAccents,
    dayTypeLabels,
  };

  return { program, warnings, infos };
};

const goalLabel = (goal: Goal): string =>
  goal === 'force' ? 'Force' : goal === 'endurance' ? 'Endurance' : 'Prise de muscle';

// ─── Ajout d'un exercice à une séance existante ──────────────────────────────

/**
 * Renvoie une copie du programme avec un exercice du catalogue ajouté à la fin
 * d'une de ses séances. Ne modifie rien sur place (le store remplace l'objet).
 * Si l'exercice est déjà dans la séance, le programme est renvoyé inchangé.
 */
export const addCatalogExerciseToWorkout = (
  program: Program,
  dayId: string,
  cat: CatalogExercise,
  goal: Goal = 'hypertrophie'
): Program => {
  const exercise = toSessionExercise(cat, goal);
  return {
    ...program,
    workouts: program.workouts.map((w) => {
      if (w.id !== dayId) return w;
      if (w.exercises.some((e) => e.id === exercise.id)) return w;
      return { ...w, exercises: [...w.exercises, exercise] };
    }),
  };
};

/** Retire un exercice d'une séance (par id d'exercice de séance). */
export const removeExerciseFromWorkout = (
  program: Program,
  dayId: string,
  exerciseId: string
): Program => ({
  ...program,
  workouts: program.workouts.map((w) =>
    w.id === dayId ? { ...w, exercises: w.exercises.filter((e) => e.id !== exerciseId) } : w
  ),
});

// ─── Résumé pour l'écran ─────────────────────────────────────────────────────

/** Nombre de séries par groupe musculaire sur toute la semaine du programme. */
export const weeklySetsByGroup = (program: Program): { group: string; sets: number }[] => {
  const totals: Record<string, number> = {};
  for (const w of program.workouts) {
    for (const ex of w.exercises) {
      totals[ex.muscleGroup] = (totals[ex.muscleGroup] ?? 0) + ex.sets;
    }
  }
  return Object.entries(totals)
    .map(([group, sets]) => ({ group, sets }))
    .sort((a, b) => b.sets - a.sets);
};

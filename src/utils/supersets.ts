import { Exercise } from '../data/types';

// ─── Rotation des supersets et tri-sets ─────────────────────────────────────
//
// Un superset (⟳ SS) ou un tri-set (⟳ TS) se fait en TOURS : une série de A,
// une série de B, une série de C, PUIS le repos, puis on recommence. Avant le
// 19/08/2026 l'appli enchaînait toutes les séries de A sans aucun repos avant
// de passer à B, ce qui n'est pas la même chose du tout (et devient franchement
// mauvais sur un tri-set jambes : 3 squats bulgares d'affilée sans repos).
//
// Tout le calcul « où va-t-on après cette série ? » est centralisé ici, pour
// que l'écran de séance (repos ou pas) et le store (position suivante) ne
// puissent pas diverger.

/** Membres d'un groupe SS/TS, dans l'ordre de la séance. */
export const supersetMemberIndexes = (exercises: Exercise[], groupId: string): number[] =>
  exercises.reduce<number[]>((acc, e, i) => (e.supersetGroupId === groupId ? [...acc, i] : acc), []);

/** Vrai si cet exercice est réellement enchaîné (le groupe peut être désactivé à la volée). */
export const isChained = (ex: Exercise | undefined, disabledGroupIds: string[] = []): boolean =>
  !!ex && ex.restMode === 'superset' && !!ex.supersetGroupId && !disabledGroupIds.includes(ex.supersetGroupId);

/**
 * Groupes SS/TS qu'on ne doit jamais couper à moitié (voir isCuttable) : un
 * membre essentiel, ou déjà entamé, protège tout le groupe. Les membres d'un
 * groupe se font en tours : couper l'un d'eux en gardant l'autre casserait la
 * rotation (on enchaînerait sans le partenaire prévu, ou on y reviendrait).
 */
export const protectedSupersetGroupIds = (exercises: Exercise[], isStarted: (ex: Exercise) => boolean = () => false): Set<string> =>
  new Set(
    exercises
      .filter((e) => e.supersetGroupId && (e.essential === true || isStarted(e)))
      .map((e) => e.supersetGroupId as string),
  );

/** Vrai si cet exercice peut être coupé (raccourcir la séance) sans casser un groupe SS/TS. */
export const isCuttable = (ex: Exercise, protectedGroupIds: Set<string>): boolean =>
  ex.essential !== true && !(ex.supersetGroupId && protectedGroupIds.has(ex.supersetGroupId));

export interface NextStep {
  /** Index de l'exercice suivant, ou null si la séance est terminée. */
  exerciseIndex: number | null;
  setIndex: number;
  /** false = on enchaîne sans repos (on est au milieu d'un tour de SS/TS). */
  rest: boolean;
}

/**
 * Où aller après avoir validé la série `setIndex` de l'exercice `exerciseIndex`.
 *
 * `setsOf` renvoie le nombre de séries RÉEL de l'exercice pendant la séance
 * (l'utilisateur peut en ajouter une), pas seulement celui du programme.
 */
export const getNextStep = (
  exercises: Exercise[],
  exerciseIndex: number,
  setIndex: number,
  setsOf: (ex: Exercise) => number,
  disabledGroupIds: string[] = [],
  /** Série déjà validée ? Si fourni, on saute les exercices déjà faits (faits dans le
   *  désordre via « Faire ») et on revient sur ceux laissés derrière avant de conclure
   *  que la séance est terminée. La série `setIndex` en cours compte comme faite. */
  isSetDone?: (ex: Exercise, setIndex: number) => boolean,
): NextStep => {
  const ex = exercises[exerciseIndex];
  if (!ex) return { exerciseIndex: null, setIndex: 0, rest: false };

  const after = (idx: number): NextStep => {
    if (!isSetDone) {
      return { exerciseIndex: idx < exercises.length ? idx : null, setIndex: 0, rest: true };
    }
    const n = exercises.length;
    for (let k = 0; k < n; k++) {
      const j = (idx + k) % n;
      const cand = exercises[j];
      for (let s = 0; s < setsOf(cand); s++) {
        if (!((cand === ex && s === setIndex) || isSetDone(cand, s))) {
          return { exerciseIndex: j, setIndex: s, rest: true };
        }
      }
    }
    return { exerciseIndex: null, setIndex: 0, rest: true };
  };

  // Une série peut avoir été faite ou passée avant son tour (« Faire », « Passer
  // l'exercice », série rouverte au crayon) : y renvoyer bloquait la séance, plus
  // aucune série n'étant active. Sans isSetDone, tout est considéré à faire.
  const open = (c: Exercise, s: number): boolean =>
    s < setsOf(c) && !(isSetDone && ((c === ex && s === setIndex) || isSetDone(c, s)));

  if (isChained(ex, disabledGroupIds)) {
    const members = supersetMemberIndexes(exercises, ex.supersetGroupId as string);
    const pos = members.indexOf(exerciseIndex);

    // 1) Même tour : l'exercice suivant du groupe qui a encore cette série à faire.
    for (let k = pos + 1; k < members.length; k++) {
      if (open(exercises[members[k]], setIndex)) {
        return { exerciseIndex: members[k], setIndex, rest: false };
      }
    }
    // 2) Repos, puis le premier tour où il reste quelque chose. Avec isSetDone on
    // repart du tour 0, pour reprendre aussi les séries laissées derrière.
    const rounds = Math.max(...members.map((m) => setsOf(exercises[m])));
    for (let r = isSetDone ? 0 : setIndex + 1; r < rounds; r++) {
      for (const m of members) {
        if (open(exercises[m], r)) return { exerciseIndex: m, setIndex: r, rest: true };
      }
    }
    // 3) Groupe terminé → exercice qui suit le dernier membre du groupe.
    return after(members[members.length - 1] + 1);
  }

  // Exercice normal : série suivante, sinon exercice suivant.
  for (let s = setIndex + 1; s < setsOf(ex); s++) {
    if (open(ex, s)) return { exerciseIndex, setIndex: s, rest: true };
  }
  return after(exerciseIndex + 1);
};

/** Fabrique le `isSetDone` de getNextStep à partir de la progression d'une séance. */
export const setDoneIn = (progress: Record<string, { completed: boolean }[]> | undefined) =>
  (ex: Exercise, setIndex: number): boolean => !!progress?.[ex.id]?.[setIndex]?.completed;

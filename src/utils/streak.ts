import type { HistoryEntry } from '../data/types';

// ─── Série de séances (la flamme en haut de l'accueil) ──────────────────
// Façon Duolingo mais pensées pour
// la muscu, où les jours de repos font partie du programme :
// - chaque séance terminée ajoute 1 à la série ;
// - quelques jours d'affilée sans séance (2 par défaut, réglable dans Profil)
//   ne changent rien ;
// - au-delà, chaque jour sans séance coûte un gel ; sans gel, la série repart à 0 ;
// - chaque semaine (du lundi au dimanche) où l'objectif hebdo est atteint
//   rapporte un gel, dans la limite de STREAK_MAX_FREEZES en réserve ;
// - une pause (vacances, blessure) met la série entre parenthèses : ses jours
//   ne comptent pas comme du repos.
//
// Rien de la série elle-même n'est enregistré : tout est recalculé à partir de
// l'historique, comme on recompte un score avec la feuille de match. Elle reste
// donc juste après une synchro, un import ou une séance supprimée. Seuls les
// réglages (jours de repos, pauses, flamme affichée) sont dans le store.
export const STREAK_DEFAULT_REST_DAYS = 2;
export const STREAK_REST_DAY_CHOICES = [1, 2, 3] as const;
export const STREAK_MAX_FREEZES = 2;

// Une pause, en horodatages (ms). `to` vide = pause en cours, jusqu'à ce que
// l'utilisateur la relance ou fasse une séance.
export interface StreakPause {
  from: number;
  to: number | null;
}

const DAY_MS = 86400000;

// Numéro du jour calendaire local. On passe par Date.UTC au lieu de diviser
// l'heure par 24 h : un jour de changement d'heure dure 23 ou 25 h.
export const dayNumber = (ts: number): number => {
  const d = new Date(ts);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
};

// Écart en jours du calendrier, pas en tranches de 24 h : une séance d'hier
// soir reste « hier » le matin.
export const calendarDaysSince = (ts: number, now = Date.now()): number =>
  Math.max(0, dayNumber(now) - dayNumber(ts));

// L'inverse : la date locale (à minuit) d'un numéro de jour, pour l'afficher.
export const dayToDate = (day: number): Date => {
  const u = new Date(day * DAY_MS);
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate());
};

// Semaines du lundi au dimanche : le jour 0 (1er janvier 1970) était un jeudi,
// le 4e jour de sa semaine, d'où le décalage de 3.
const weekNumber = (day: number): number => Math.floor((day + 3) / 7);

// Fin réelle d'une pause : la date de relance, sinon la première séance faite
// après son début (s'entraîner, c'est revenir), sinon null (toujours en cours).
const pauseEnd = (pause: StreakPause, history: HistoryEntry[]): number | null => {
  if (pause.to !== null) return pause.to;
  let first: number | null = null;
  for (const e of history) {
    if (e.date > pause.from && (first === null || e.date < first)) first = e.date;
  }
  return first;
};

// Ferme les pauses restées ouvertes alors qu'une séance les a déjà terminées :
// utilisé par le store avant d'en ouvrir une nouvelle ou de relancer la série.
export const closeEndedPauses = (pauses: StreakPause[], history: HistoryEntry[]): StreakPause[] =>
  pauses.map((p) => (p.to === null ? { ...p, to: pauseEnd(p, history) } : p));

export type StreakStatus =
  | 'none'    // aucune séance enregistrée
  | 'done'    // séance faite aujourd'hui
  | 'safe'    // jour de repos, encore permis
  | 'atRisk'  // dernier jour de repos permis : sans séance aujourd'hui, un gel part (ou la série)
  | 'frozen'  // des gels protègent la série en ce moment
  | 'paused'  // pause en cours (vacances, blessure)
  | 'lost';   // trop de jours sans séance et plus de gel : série retombée à 0

export interface StreakOptions {
  now?: number;
  restDays?: number;
  pauses?: StreakPause[];
}

export interface StreakInfo {
  count: number;            // séances dans la série en cours
  best: number;             // record : la plus longue série jamais atteinte
  freezes: number;          // gels en réserve
  status: StreakStatus;
  freezesUsed: number;      // gels déjà partis pendant le repos en cours
  lostCount: number;        // statut 'lost' : la série qui vient de s'éteindre
  deadline: number | null;  // dernier jour pour s'entraîner sans perdre de gel
  pausedSince: number | null; // premier jour de la pause en cours (null sans pause en cours)
  restDays: number;         // jours de repos d'affilée permis (règle appliquée)
  today: number;
  weekCount: number;        // séances de la semaine en cours (depuis lundi)
  trainedDays: Set<number>;
  frozenDays: Set<number>;  // jours sans séance couverts par un gel
  pausedDays: Set<number>;  // jours couverts par une pause (parmi les 7 derniers suffit à l'affichage)
}

export const computeStreak = (history: HistoryEntry[], weeklyGoal: number, options: StreakOptions = {}): StreakInfo => {
  const now = options.now ?? Date.now();
  const goal = Math.max(1, Math.round(weeklyGoal) || 1);
  const allowed = Math.max(0, Math.round(options.restDays ?? STREAK_DEFAULT_REST_DAYS));
  const today = dayNumber(now);

  // Nombre de séances par jour.
  const perDay = new Map<number, number>();
  for (const e of history) {
    if (!Number.isFinite(e.date)) continue;
    const d = dayNumber(e.date);
    // Séance datée dans le futur (horloge du téléphone faussée) : elle ne
    // doit ni allonger la série ni faire croire à une séance aujourd'hui.
    if (d > today) continue;
    perDay.set(d, (perDay.get(d) ?? 0) + 1);
  }
  const days = [...perDay.keys()].sort((a, b) => a - b);

  // Jours de pause : du jour où on la lance (inclus) au jour où elle finit
  // (exclu : le jour de la relance compte de nouveau). Une pause lancée puis
  // relancée le même jour, par erreur, ne change donc rien.
  let pausedSince: number | null = null;
  const pauseRanges: Array<[number, number]> = [];
  for (const p of options.pauses ?? []) {
    if (!Number.isFinite(p.from)) continue;
    const end = pauseEnd(p, history);
    const start = dayNumber(p.from);
    if (end === null) {
      pauseRanges.push([start, today]);
      pausedSince = pausedSince === null ? start : Math.min(pausedSince, start);
    } else if (dayNumber(end) > start) {
      pauseRanges.push([start, dayNumber(end) - 1]);
    }
  }
  const isPaused = (d: number) => pauseRanges.some(([a, b]) => d >= a && d <= b);

  const weekCounts = new Map<number, number>();
  const frozenDays = new Set<number>();
  let count = 0;
  let best = 0;
  let freezes = 0;
  let last: number | null = null;

  // Les jours sans séance entre `from` et `to` (exclus) : les `allowed`
  // premiers sont du repos normal, chacun des suivants coûte un gel, un jour à
  // la fois (comme l'appli le vit en direct : elle ne sait pas si tu reviendras
  // demain). Les jours de pause sont sautés. Plus de gel : la série casse.
  const coverRest = (from: number, to: number): { used: number; broken: boolean } => {
    let rest = 0;
    let used = 0;
    for (let d = from + 1; d < to; d++) {
      if (isPaused(d)) continue;
      rest += 1;
      if (rest <= allowed) continue;
      if (freezes === 0) return { used, broken: true };
      freezes -= 1;
      used += 1;
      frozenDays.add(d);
    }
    return { used, broken: false };
  };

  // On rejoue l'historique jour après jour, du plus ancien au plus récent.
  for (const day of days) {
    if (last !== null && coverRest(last, day).broken) count = 0;
    const n = perDay.get(day) ?? 0;
    count += n;
    best = Math.max(best, count);
    // Le gel tombe au moment où la séance fait atteindre l'objectif de la
    // semaine : il sert tout de suite, par exemple pour le week-end.
    const week = weekNumber(day);
    const before = weekCounts.get(week) ?? 0;
    weekCounts.set(week, before + n);
    if (before < goal && before + n >= goal) freezes = Math.min(STREAK_MAX_FREEZES, freezes + 1);
    last = day;
  }

  const pausedDays = new Set<number>();
  for (let d = today - 6; d <= today; d++) if (isPaused(d)) pausedDays.add(d);

  const base = {
    best,
    today,
    restDays: allowed,
    weekCount: weekCounts.get(weekNumber(today)) ?? 0,
    trainedDays: new Set(days),
    frozenDays,
    pausedDays,
    // Rempli dès qu'une pause est en cours, même si la série est déjà perdue :
    // Profil doit pouvoir proposer de la relancer.
    pausedSince,
    freezesUsed: 0,
    lostCount: 0,
    deadline: null,
  };

  if (last === null) {
    return { ...base, count: 0, freezes: 0, status: 'none' };
  }
  if (last === today) {
    // Encore en pause (séance faite le jour même, avant de la lancer) : la pause prime.
    if (pausedSince !== null) return { ...base, count, freezes, status: 'paused' };
    return { ...base, count, freezes, status: 'done', deadline: today + allowed + 1 };
  }

  // Repos en cours : seuls les jours déjà terminés comptent, aujourd'hui n'est
  // pas fini (on a encore le temps d'aller à la salle).
  const { used, broken } = coverRest(last, today);
  if (broken) {
    return { ...base, count: 0, freezes: 0, status: 'lost', freezesUsed: used, lostCount: count };
  }
  if (pausedSince !== null) {
    return { ...base, count, freezes, status: 'paused', freezesUsed: used };
  }
  if (used > 0) {
    return { ...base, count, freezes, status: 'frozen', freezesUsed: used, deadline: today };
  }
  // Jours de repos déjà passés, hors pause : ils décident de l'échéance.
  let rest = 0;
  for (let d = last + 1; d < today; d++) if (!isPaused(d)) rest += 1;
  return {
    ...base,
    count,
    freezes,
    status: rest >= allowed ? 'atRisk' : 'safe',
    deadline: today + (allowed - rest),
  };
};

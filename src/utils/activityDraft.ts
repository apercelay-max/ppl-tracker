// ─── Brouillon d'une activité cardio en cours ──────────────────────────────
//
// Une sortie en direct ne vit que dans l'écran : si le téléphone décharge la page
// (appareil photo, manque de mémoire), tout serait perdu. On garde donc un résumé
// à part du store, pour ne rien ajouter aux données synchronisées.
//
// JAMAIS de coordonnées GPS ici : seulement des totaux et des moyennes. Personne ne
// doit pouvoir lire dans le téléphone par où la sortie est passée.

import type { CardioActivityType, CardioStats } from '../data/types';

/** Accumulateur de moyennes : une somme, un compteur et le maximum. */
export interface Acc { sum: number; n: number; max: number }
export const EMPTY_ACC: Acc = { sum: 0, n: 0, max: 0 };
export const avg = (a: Acc): number | undefined => (a.n ? Math.round(a.sum / a.n) : undefined);

export interface ActivityDraft {
  mode: CardioActivityType;
  /** Vraie heure de départ (ms), pauses non décomptées. */
  startedAt: number;
  /** Dernier enregistrement du brouillon (ms). */
  savedAt: number;
  /** Durée au chrono, pauses exclues. */
  elapsedMs: number;
  /** null = aucune distance mesurée. */
  distanceKm: number | null;
  /** Calories comptées par le vélo (0 = aucune). */
  bikeKcal: number;
  power: Acc;
  cadence: Acc;
  speed: Acc;
  hr: Acc;
  deviceName?: string;
}

const KEY = 'ppl-activity-draft';
const MAX_AGE_MS = 12 * 3600000;
/** Au-delà, la valeur du vélo n'est pas crédible : on revient à l'estimation. */
const MAX_KCAL_PER_MIN = 30;
const MODES: CardioActivityType[] = ['velo', 'marche', 'course', 'autre'];

const num = (v: unknown): number | null => (typeof v === 'number' && isFinite(v) && v >= 0 ? v : null);
const acc = (v: any): Acc => ({ sum: num(v?.sum) ?? 0, n: num(v?.n) ?? 0, max: num(v?.max) ?? 0 });

export const clearDraft = (): void => {
  try { localStorage.removeItem(KEY); } catch { /* stockage indisponible */ }
};

export const saveDraft = (d: ActivityDraft): void => {
  // Stockage plein ou bloqué : la sortie continue, simplement sans filet.
  try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* ignoré */ }
};

export const loadDraft = (): ActivityDraft | null => {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    const startedAt = num(d?.startedAt);
    const savedAt = num(d?.savedAt);
    const elapsedMs = num(d?.elapsedMs);
    if (!d || !MODES.includes(d.mode) || !startedAt || !savedAt || elapsedMs === null) return null;
    if (Date.now() - savedAt > MAX_AGE_MS) return null;
    return {
      mode: d.mode, startedAt, savedAt, elapsedMs,
      distanceKm: num(d.distanceKm),
      bikeKcal: num(d.bikeKcal) ?? 0,
      power: acc(d.power), cadence: acc(d.cadence), speed: acc(d.speed), hr: acc(d.hr),
      ...(typeof d.deviceName === 'string' ? { deviceName: d.deviceName } : {}),
    };
  } catch {
    return null;
  }
};

// En mémoire seulement : un rechargement ne doit pas relancer la sortie tout seul.
let resumeAsked = false;

export const requestResume = (): void => { resumeAsked = true; };

export const takeResume = (): ActivityDraft | null => {
  if (!resumeAsked) return null;
  resumeAsked = false;
  return loadDraft();
};

// Bouton « retour » du téléphone pendant une sortie. App.tsx reçoit ce
// retour, mais seul l'écran sait s'il faut fermer le résumé ou quitter.
let activityBack: (() => void) | null = null;

/** Posé par ActivityScreen ; renvoie de quoi le retirer. */
export const setActivityBack = (fn: () => void): (() => void) => {
  activityBack = fn;
  return () => { if (activityBack === fn) activityBack = null; };
};

/** Appelé par App.tsx. Faux = l'écran n'est pas là, App décide. */
export const runActivityBack = (): boolean => {
  if (!activityBack) return false;
  activityBack();
  return true;
};

/** Calories du vélo, ou undefined si elles manquent ou ne sont pas crédibles. */
export const credibleKcal = (kcal: number, elapsedMs: number): number | undefined =>
  (kcal > 0 && kcal <= MAX_KCAL_PER_MIN * Math.max(1, elapsedMs / 60000) ? kcal : undefined);

/** Ce qu'on enregistre dans l'historique. Un seul calcul pour les deux chemins :
 *  « Terminer » en direct et « Enregistrer » une sortie interrompue. */
export const draftToEntry = (d: ActivityDraft): { durationMin: number; stats: CardioStats; kcal?: number } => {
  const usesGps = d.mode === 'marche' || d.mode === 'course';
  const kcal = credibleKcal(d.bikeKcal, d.elapsedMs);
  const km = d.distanceKm || undefined;
  // D'après ce qui a été reçu, pas d'après l'état final : un capteur coupé en
  // fin de sortie a quand même mesuré.
  const fromBike = !!(d.power.max || d.cadence.max || d.speed.max || d.distanceKm !== null || kcal);
  return {
    durationMin: Math.max(1, Math.round(d.elapsedMs / 60000)),
    kcal,
    stats: {
      avgPower: avg(d.power),
      maxPower: d.power.max || undefined,
      avgCadence: avg(d.cadence),
      maxCadence: d.cadence.max || undefined,
      // Au GPS : distance ÷ temps, plus juste qu'une moyenne des vitesses lissées.
      avgSpeed: usesGps
        ? (km && d.elapsedMs > 0 ? Math.round((km / (d.elapsedMs / 3600000)) * 100) / 100 : undefined)
        : avg(d.speed),
      distanceKm: km,
      avgHr: avg(d.hr),
      maxHr: d.hr.max || undefined,
      source: usesGps ? (km ? 'gps' : 'manuel') : fromBike ? 'bluetooth' : 'manuel',
      deviceName: usesGps ? undefined : d.deviceName,
    },
  };
};

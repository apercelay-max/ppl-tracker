// ─── Unité de poids (kg / lbs) ──────────────────────────────────────────────
//
// Tout est stocké en interne en kg (SetEntry.weight, tonnage, calculs de
// utils/training.ts...) — ce fichier ne sert qu'à la conversion d'AFFICHAGE
// et de SAISIE quand l'utilisateur choisit "lbs" dans Réglages (voir
// workoutStore.weightUnit / setWeightUnit). Les valeurs non numériques
// ("PDC", vide, etc.) sont toujours retournées inchangées.

export type WeightUnit = 'kg' | 'lbs';

const KG_TO_LBS = 2.20462262;

export const kgToLbs = (kg: number): number => kg * KG_TO_LBS;
export const lbsToKg = (lbs: number): number => lbs / KG_TO_LBS;

const parseFreeWeight = (value: string): number | null => {
const trimmed = (value ?? '').trim();
if (trimmed === '') return null;
const n = parseFloat(trimmed.replace(',', '.'));
return isNaN(n) ? null : n;
};

// Poids stocké en kg (string libre) → valeur affichée dans l'unité choisie.
export const formatWeightForDisplay = (kgValue: string, unit: WeightUnit): string => {
if (unit === 'kg') return kgValue;
const n = parseFreeWeight(kgValue);
if (n === null) return kgValue; // "PDC", vide, texte libre : inchangé
return (Math.round(kgToLbs(n) * 10) / 10).toString();
};

// Un aller-retour kg → lbs → kg décale la charge de quelques centièmes (60 kg →
// 132,3 lbs → 60,01 kg), d'où de faux records. Si le quart de kilo voisin
// s'affiche pareil en lbs, c'est lui qu'on voulait.
export const snapKg = (kg: number): number => {
  const quarter = Math.round(kg * 4) / 4;
  return Math.round(kgToLbs(quarter) * 10) === Math.round(kgToLbs(kg) * 10) ? quarter : kg;
};

// Saisie utilisateur dans l'unité affichée → valeur à stocker en kg.
export const parseWeightInputToKg = (displayValue: string, unit: WeightUnit): string => {
const n = parseFreeWeight(displayValue);
if (n === null) return displayValue; // "PDC", vide, texte libre : inchangé
if (unit === 'kg') return String(n); // sinon « 62. » était enregistré tel quel
// Au centième de kg : arrondi au dixième, 135 lbs devenait 61,2 kg puis
// s'affichait 134,9 lbs au tour suivant.
const kg = lbsToKg(n);
const snapped = snapKg(kg);
return (snapped !== kg ? snapped : Math.round(kg * 100) / 100).toString();
};

export const weightUnitLabel = (unit: WeightUnit): string => (unit === 'kg' ? 'kg' : 'lbs');

/** « 1 243 kg », « 107,5 lbs » : une charge ou un total (en kg) écrit dans l'unité choisie. */
export const formatWithUnit = (kg: number, unit: WeightUnit = 'kg'): string =>
  `${(unit === 'kg' ? kg : kgToLbs(kg)).toLocaleString('fr-FR', { maximumFractionDigits: unit === 'kg' ? 2 : 1 })} ${weightUnitLabel(unit)}`;

// ─── Saisie : nettoyage et validation ───────────────────────────────────────

export const MAX_WEIGHT_KG = 1000;
export const MAX_REPS = 999;

/** Ne garde que chiffres et un séparateur décimal ; la virgule (clavier FR) devient un point. */
export const cleanWeightInput = (raw: string): string => {
  const v = (raw ?? '').replace(',', '.').replace(/[^0-9.]/g, '');
  const dot = v.indexOf('.');
  const normalized = dot === -1 ? v : v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '');
  return normalized.slice(0, 7);
};

/** Reps : entiers uniquement, 3 chiffres max. */
export const cleanRepsInput = (raw: string): string => (raw ?? '').replace(/\D/g, '').slice(0, 3);

/** Une série est valide si les reps sont ≥ 1 et le poids (facultatif = poids du corps) est plausible. */
export const isValidSetInput = (weightDisplay: string, reps: string, unit: WeightUnit): boolean => {
  const r = parseInt(reps, 10);
  if (isNaN(r) || r < 1 || r > MAX_REPS) return false;
  const w = (weightDisplay ?? '').trim();
  if (w === '') return true;
  const n = parseFloat(w.replace(',', '.'));
  if (isNaN(n) || n < 0) return false;
  const kg = unit === 'kg' ? n : lbsToKg(n);
  return kg <= MAX_WEIGHT_KG;
};

// ─── Cibles au temps ────────────────────────────────────────────────────────

/** « 45 s », « 20 min », « Max sec » : des durées, à ne pas lire comme des répétitions. */
export const isTimedTarget = (target: string): boolean =>
  /\d\s*(s|sec|secondes?|min|minutes?)(?![a-zà-ÿ])|max s/i.test(target ?? '');

/** Répétitions d'une série enregistrée ; NaN pour une durée (historiques importés « 45 s »). */
export const repsCount = (reps: string): number => (isTimedTarget(reps) ? NaN : parseInt(reps, 10));

/** Série réellement faite : validée ET pas simplement « passée » (reps = « — »). */
export const isPerformedSet = (s: { completed: boolean; reps: string }): boolean =>
  s.completed && s.reps !== '—';

/** Série d'échauffement : elle prépare, elle ne dit rien du niveau. (`reps` : juste pour reconnaître une série.) */
export const isWarmupSet = (s: { reps: string; kind?: 'warmup' }): boolean => s.kind === 'warmup';

/** Série de travail : réellement faite ET pas un échauffement. C'est elle qu'on compte partout. */
export const isWorkingSet = (s: { completed: boolean; reps: string; kind?: 'warmup' }): boolean =>
  isPerformedSet(s) && !isWarmupSet(s);

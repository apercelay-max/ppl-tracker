import type { HistoryEntry } from '../data/types';
import { getWorkout } from '../data/workouts';
import { computeTonnage } from './training';
import { isWorkingSet, kgToLbs, type WeightUnit } from './weight';

/**
 * Petite carte affichée sur l'écran de démarrage : un souvenir de la dernière
 * séance (record, récapitulatif, note) ou un conseil. Tout est calculé sur le
 * téléphone à partir de l'historique, sans appel réseau, pour que l'ouverture
 * de l'appli reste instantanée.
 */
export interface SplashStory {
  kind: 'record' | 'recap' | 'note' | 'tip';
  label: string;
  title: string;
  details: { label: string; value: string }[];
  text?: string;
}

// Une très longue note ferait déborder la carte de démarrage.
const NOTE_MAX = 280;
const shorten = (s: string) => {
  const chars = Array.from(s); // pour ne pas couper un emoji en deux
  return chars.length > NOTE_MAX ? `${chars.slice(0, NOTE_MAX).join('').trimEnd()}…` : s;
};

const nf = (n: number, digits = 0) =>
  n.toLocaleString('fr-FR', { maximumFractionDigits: digits });

const fmtW = (kg: number, unit: WeightUnit) =>
  `${nf(unit === 'kg' ? kg : kgToLbs(kg), 1)} ${unit}`;

const whenLabel = (ts: number): string => {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(new Date(ts))) / 86_400_000);
  if (diff <= 0) return "aujourd'hui";
  if (diff === 1) return 'hier';
  if (diff < 7) return `il y a ${diff} jours`;
  return `le ${new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;
};

const exerciseName = (entry: HistoryEntry, id: string): string =>
  entry.exerciseNameOverrides?.[id]
  ?? getWorkout(entry.dayId)?.exercises.find((e) => e.id === id)?.name
  ?? id;

// Séries de travail seulement : un échauffement lourd n'est pas un record.
const bestSet = (entry: HistoryEntry, id: string): { w: number; r: number } | null => {
  let best: { w: number; r: number } | null = null;
  for (const s of entry.exerciseProgress[id] ?? []) {
    if (!isWorkingSet(s)) continue;
    const w = parseFloat((s.weight ?? '').replace(',', '.'));
    const r = parseInt(s.reps, 10);
    if (isNaN(w) || w <= 0) continue;
    if (!best || w > best.w || (w === best.w && r > best.r)) best = { w, r: isNaN(r) ? 0 : r };
  }
  return best;
};

// Le plus gros record de la dernière séance : une charge jamais atteinte avant
// sur ce même exercice. Un exercice remplacé ce jour-là ne compte pas (ce
// n'était pas le même mouvement).
const findRecord = (history: HistoryEntry[], unit: WeightUnit): SplashStory | null => {
  const [last, ...older] = history;
  let found: { id: string; w: number; r: number; prev: number; gain: number } | null = null;
  for (const id of Object.keys(last.exerciseProgress)) {
    if (last.exerciseNameOverrides?.[id]) continue;
    const now = bestSet(last, id);
    if (!now) continue;
    let prev = 0;
    for (const h of older) {
      if (h.exerciseNameOverrides?.[id]) continue;
      const b = bestSet(h, id);
      if (b && b.w > prev) prev = b.w;
    }
    if (prev > 0 && now.w > prev && (!found || now.w / prev > found.gain)) {
      found = { id, w: now.w, r: now.r, prev, gain: now.w / prev };
    }
  }
  if (!found) return null;
  const name = exerciseName(last, found.id);
  return {
    kind: 'record',
    label: 'Record',
    title: `Nouveau record ${whenLabel(last.date)} : ${name}.`,
    details: [
      { label: 'Nouvelle charge', value: `${fmtW(found.w, unit)}${found.r ? ` × ${found.r}` : ''}` },
      { label: 'Ancien record', value: fmtW(found.prev, unit) },
      { label: 'Progrès', value: `+${fmtW(found.w - found.prev, unit)}` },
    ],
  };
};

const recapDetails = (last: HistoryEntry, unit: WeightUnit) => {
  const sets = Object.values(last.exerciseProgress).flat().filter(isWorkingSet).length;
  const exercises = Object.values(last.exerciseProgress).filter((s) => s.some(isWorkingSet)).length;
  const tonnage = last.tonnage ?? computeTonnage(last.exerciseProgress);
  const d: { label: string; value: string }[] = [];
  if (last.durationMs > 0) d.push({ label: 'Durée', value: `${Math.max(1, Math.round(last.durationMs / 60000))} min` });
  // Séance faite seulement d'échauffements : « 0 série » n'aurait pas de sens.
  if (sets > 0) {
    d.push({ label: 'Exercices', value: nf(exercises) });
    d.push({ label: 'Séries faites', value: nf(sets) });
  }
  if (tonnage > 0) d.push({ label: 'Charge totale', value: fmtW(tonnage, unit) });
  if (last.rpe) d.push({ label: 'Ressenti', value: `${last.rpe}/10` });
  return { d, tonnage };
};

const TIPS: { title: string; text: string }[] = [
  { title: 'Ajoute une répétition avant d\'ajouter du poids.', text: "Quand tu atteins le haut de ta fourchette de répétitions sur toutes les séries, monte la charge. Sinon, vise une répétition de plus que la dernière fois : c'est ça, la surcharge progressive." },
  { title: 'Garde une ou deux reps en réserve.', text: "La plupart des séries n'ont pas besoin d'aller jusqu'à l'échec. S'arrêter 1 à 3 répétitions avant permet de récupérer plus vite et de garder une bonne technique." },
  { title: 'Échauffe-toi avant la première grosse série.', text: "Une ou deux séries légères du premier exercice préparent les articulations et te permettent de vérifier ta technique avant de charger." },
  { title: 'Sur les gros exercices, repose-toi assez.', text: "Pour le squat, le développé ou le soulevé de terre, 2 à 3 minutes de repos aident à refaire autant de répétitions à la série suivante." },
  { title: 'Le muscle se construit aussi en dormant.', text: "Les adultes ont besoin d'environ 7 à 9 heures de sommeil. Une mauvaise nuit se sent souvent sur les charges du lendemain." },
  { title: 'Garde le même ordre d\'exercices.', text: "Un exercice fait en début ou en fin de séance ne donne pas les mêmes charges. Garder le même ordre d'une fois sur l'autre permet de comparer tes progrès." },
  { title: 'La technique avant la charge.', text: "Un mouvement propre sur toute l'amplitude fait mieux travailler le muscle visé et limite les blessures. Si la forme se dégrade, baisse un peu le poids." },
  { title: 'La régularité bat l\'intensité.', text: "Trois séances par semaine pendant des mois apportent plus qu'une semaine parfaite suivie d'une pause. Ton objectif de la semaine est là pour ça." },
  { title: 'Note chaque série, même les mauvaises.', text: "Un jour sans est normal. Le noter montre la vraie tendance sur plusieurs semaines, et c'est elle qui compte." },
  { title: 'Bois pendant la séance.', text: "Une petite gorgée entre les séries suffit. La déshydratation fait baisser les performances avant même qu'on ait soif." },
];

export const buildSplashStory = (history: HistoryEntry[], unit: WeightUnit, rand = Math.random): SplashStory => {
  const tip = (): SplashStory => {
    const t = TIPS[Math.floor(rand() * TIPS.length)];
    return { kind: 'tip', label: 'Conseil', title: t.title, details: [], text: t.text };
  };
  const last = history[0];
  if (!last) return tip();

  const name = getWorkout(last.dayId)?.name ?? 'ta séance';
  const when = whenLabel(last.date);
  const { d, tonnage } = recapDetails(last, unit);
  const options: SplashStory[] = [];
  const record = findRecord(history, unit);
  if (record) options.push(record, record); // deux fois : un record mérite d'être revu plus souvent
  if (last.note?.trim()) {
    options.push({
      kind: 'note', label: 'Ta note', title: `Après ${name}, ${when}, tu avais noté :`,
      text: `« ${shorten(last.note.trim())} »`, details: d,
    });
  }
  options.push({
    kind: 'recap', label: 'Dernière séance',
    title: tonnage > 0
      ? `${when[0].toUpperCase()}${when.slice(1)} : ${name}, ${fmtW(tonnage, unit)} soulevés.`
      : `${when[0].toUpperCase()}${when.slice(1)} : ${name}.`,
    details: d,
  });
  options.push(tip());
  return options[Math.floor(rand() * options.length)];
};

// ─── Rapprochement programme ↔ catalogue ───────────────────────────────────
// Extrait de ExerciseCatalog.tsx (aout 2026) pour pouvoir etre utilise par du
// code non-React (adaptation de seance, calcul des disques) sans importer un
// composant — et sans dependance circulaire avec le store.

import { EXERCISE_CATALOG, type CatalogExercise } from '../data/exercisesCatalog';

/** Recherche insensible à la casse ET aux accents (taper "developpe" trouve "Développé"). */
export const normalize = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();


/**
 * Retrouve l'exercice du catalogue correspondant à une ligne de programme.
 *
 * Trois niveaux, du plus sûr au plus permissif :
 *  1. identifiant `cat-<slug>` — les programmes bâtis sur le catalogue ;
 *  2. nom identique (accents et ponctuation ignorés) ;
 *  3. rapprochement par mots-clés — indispensable pour les programmes écrits à
 *     la main, où les noms sont personnalisés : « Curl poulie basse à la corde »
 *     doit retrouver « Curl à la poulie basse ».
 *
 * Le niveau 3 exige au moins 2 mots significatifs communs ET que le candidat
 * couvre plus de la moitié des mots du nom cherché : sans ce garde-fou, on
 * associerait n'importe quel curl à n'importe quel autre curl.
 */
const STOP_WORDS = new Set([
  'a', 'la', 'le', 'les', 'de', 'du', 'des', 'en', 'au', 'aux', 'avec', 'sur',
  'un', 'une', 'et', 'ou', 'pour', 'par', 'l', 'd',
]);

const tokenize = (s: string): string[] =>
  normalize(s).split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP_WORDS.has(w));

const byNormalizedName = new Map(
  EXERCISE_CATALOG.map((ex) => [normalize(ex.name), ex] as const)
);

/**
 * Poids de chaque mot (IDF) : « curl », « halteres » ou « poulie » reviennent
 * partout et ne distinguent presque rien, alors que « marteau », « incline » ou
 * « pullover » identifient un exercice précis. Sans cette pondération, « Curl
 * marteau haltères » se faisait illustrer par un curl classique.
 */
const DOC_FREQ = new Map<string, number>();
for (const ex of EXERCISE_CATALOG) {
  for (const w of new Set(tokenize(ex.name))) DOC_FREQ.set(w, (DOC_FREQ.get(w) ?? 0) + 1);
}
const idf = (w: string) => Math.log(EXERCISE_CATALOG.length / (1 + (DOC_FREQ.get(w) ?? 0))) + 1;

// Le mot qui dit le GESTE : « poulie basse assis » ne suffit pas à rapprocher
// un rowing d'un curl.
const MOVEMENTS: Record<string, string> = {
  rowing: 'rowing', row: 'rowing', curl: 'curl', tirage: 'tirage', traction: 'traction', tractions: 'traction',
  developpe: 'developpe', ecarte: 'ecarte', ecartes: 'ecarte', squat: 'squat', squats: 'squat',
  fente: 'fente', fentes: 'fente', extension: 'extension', extensions: 'extension',
  elevation: 'elevation', elevations: 'elevation', oiseau: 'oiseau', souleve: 'souleve', crunch: 'crunch',
  gainage: 'gainage', planche: 'gainage', pompe: 'pompe', pompes: 'pompe', dips: 'dips', kickback: 'kickback',
  shrug: 'shrug', shrugs: 'shrug', pont: 'pont',
};
const movementOf = (tokens: Iterable<string>): string | undefined => {
  for (const w of tokens) if (MOVEMENTS[w]) return MOVEMENTS[w];
  return undefined;
};

// Noms des programmes intégrés que les mots seuls rapprochent mal. Seulement le
// MÊME mouvement avec le même matériel : la fiche sert à l'apprendre, et aussi à
// adapter la séance. Sans équivalent (unilatéral, mobilité du genou…), on ne met
// rien. Le face pull à la barre reste sans fiche : celle du catalogue fait
// prendre la corde, en prise neutre, que le programme écarte exprès.
const ALIASES: Record<string, string> = {
  'rowing poulie basse assis': 'Tirage horizontal à la poulie',
  'planche gainage lateral': 'Gainage latéral',
  'pont fessier': 'Pont fessier au poids du corps',
  'fentes marchees': 'Fentes marchées au poids du corps',
  'extensions mollets debout': 'Extensions mollets debout (machine)',
  'developpe militaire barre': 'Développé militaire debout',
  'oiseau halteres poitrine appuyee (banc 30°)': 'Oiseau (élévations postérieures)',
  // Pas « Tractions prise large » : sa photo montre un tirage derrière la nuque.
  "tractions pronation prise large (mains ≈ 1,5 × largeur d'epaules)": 'Tractions (pronation)',
  'curl debout halteres, supination stricte (coudes au corps)': 'Curl haltères',
  'curl biceps halteres': 'Curl haltères',
  'curl incline halteres (banc 45°), supination stricte': 'Curl incliné',
  'tirage vertical poulie haute, barre large (assis sur le banc)': 'Tirage vertical prise large',
  'tirage vertical poulie haute, barre large, excentrique 3 s': 'Tirage vertical prise large',
  'elevations laterales halteres (debout, series longues)': 'Élévations latérales',
  'elevations laterales poulie basse unilateral (cable devant le corps)': 'Élévations latérales à la poulie',
  'dips (station), lestes au gilet': 'Dips (version pectoraux)',
  'pompes sur poignees / halteres (amplitude complete)': 'Pompes',
  'pompes lestees (gilet, mains largeur pecs)': 'Pompes',
  'pompes lestees ou classiques': 'Pompes',
  'extension triceps poulie haute, barre droite prise pronation': 'Extension triceps à la poulie',
  'crunch cable a genoux': 'Crunch à la poulie',
  'reverse crunch (enroulement bassin)': 'Crunch inversé',
  'crunch enroulement bassin': 'Crunch inversé',
  'gainage abdominal classique': 'Gainage (planche)',
  'kickback fessier poulie basse unilateral (sangle de cheville)': 'Kickback fessier à la poulie',
  'pont sur une jambe': 'Pont fessier unilatéral',
  'squat gobelet (haltere)': 'Goblet squat',
  'squats': 'Squat au poids du corps',
  'rowing haltere unilateral (banc)': 'Rowing haltère à un bras',
};

const catalogTokens = EXERCISE_CATALOG.map((ex) => {
  const tokens = new Set(tokenize(ex.name));
  let norm = 0;
  for (const w of tokens) norm += idf(w) ** 2;
  return { ex, tokens, norm: Math.sqrt(norm) };
});

export const findCatalogExercise = (
  exerciseId: string,
  exerciseName: string
): CatalogExercise | null => {
  if (exerciseId.startsWith('cat-')) {
    const slug = exerciseId.slice(4);
    const hit = EXERCISE_CATALOG.find((ex) => ex.id === slug);
    if (hit) return hit;
  }

  const key = normalize(exerciseName).trim();
  const exact = byNormalizedName.get(key) ?? byNormalizedName.get(normalize(ALIASES[key] ?? ''));
  if (exact) return exact;

  const wanted = [...new Set(tokenize(exerciseName))];
  if (wanted.length === 0) return null;
  let wantedNorm = 0;
  for (const w of wanted) wantedNorm += idf(w) ** 2;
  wantedNorm = Math.sqrt(wantedNorm);
  if (wantedNorm === 0) return null;

  // Similarité cosinus sur les mots pondérés.
  let best: CatalogExercise | null = null;
  let bestScore = 0;
  const movement = movementOf(wanted);
  for (const { ex, tokens, norm } of catalogTokens) {
    const other = movementOf(tokens);
    if (movement && other && movement !== other) continue;
    let dot = 0;
    let common = 0;
    for (const w of wanted) if (tokens.has(w)) { dot += idf(w) ** 2; common++; }
    if (common < 2 || norm === 0) continue;
    const score = dot / (wantedNorm * norm);
    if (score > bestScore) { bestScore = score; best = ex; }
  }
  // Seuil volontairement haut : mieux vaut pas de photo qu'une photo trompeuse.
  return bestScore >= 0.62 ? best : null;
};

/**
 * Fiche à montrer pour EXPLIQUER un exercice. Le nom passe avant l'identifiant :
 * un exercice remplacé garde l'identifiant d'origine, et montrer les étapes de
 * l'ancien exercice serait faux. `exact` = c'est bien cet exercice-là, pas un voisin.
 */
export const findGuideMatch = (
  exerciseId: string,
  exerciseName: string
): { exercise: CatalogExercise; exact: boolean } | null => {
  const key = normalize(exerciseName).trim();
  const exercise = findCatalogExercise(key === '' ? exerciseId : '', exerciseName);
  if (!exercise) return null;
  return { exercise, exact: key === '' || normalize(exercise.name) === key };
};

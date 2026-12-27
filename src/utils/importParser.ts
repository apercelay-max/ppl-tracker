import { WorkoutDay, Exercise } from '../data/types';
import { Program } from '../data/programs';
import { findCatalogExercise } from './catalogMatch';
import { guessMuscleGroup } from './muscleMap';
import { splitCsv } from './historyImport';

// ─── Import "intelligent" local — sans appel à une API IA externe ─────────
// Analyse un fichier de n'importe quel format texte (JSON, CSV, texte
// libre) et essaie d'en extraire un programme (jours + exercices). C'est
// un parseur à base de règles, pas une vraie IA : il fait de son mieux et
// remonte des avertissements honnêtes sur ce qu'il n'a pas compris plutôt
// que d'inventer des données. Une vraie sauvegarde PPL Tracker (JSON avec
// une clé "state") est détectée à part et laissée à la restauration
// classique dans SettingsScreen.tsx.

export interface ImportResult {
  program: Program | null;
  warnings: string[];
  isBackupFile: boolean;
  daysDetected: number;
  exercisesDetected: number;
}

const NEUTRAL_ACCENTS = ['#7c6fcd', '#e03030', '#e8a020', '#2563eb', '#16a34a', '#ea580c', '#d946ef', '#0891b2'];

// Le catalogue d'abord, les mots du nom sinon.
const muscleOf = (name: string): string => findCatalogExercise('', name)?.group ?? guessMuscleGroup(name);

const slugify = (s: string): string =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'jour';

const makeExercise = (idBase: string, index: number, name: string, sets: number, reps: string, restSeconds: number): Exercise => ({
  id: `${idBase}-ex${index}`,
  name: name.trim(),
  muscleGroup: muscleOf(name),
  sets, targetReps: reps, restSeconds,
  restMode: 'normal', isSuperset: false,
  notes: 'Importé automatiquement — vérifie les séries/répétitions/temps de repos.',
});

const buildProgramFromDays = (
  programId: string,
  programName: string,
  source: string,
  daysRaw: RawDay[],
): Program => {
  const workouts: WorkoutDay[] = daysRaw.map((d, di) => {
    const dayId = `${programId}-${slugify(d.name)}-${di}`;
    return {
      id: dayId,
      dayNumber: di + 1,
      name: d.name || `Jour ${di + 1}`,
      focus: 'Séance importée',
      muscleGroups: Array.from(new Set(d.exercises.map((e) => muscleOf(e.name)))).join(' / '),
      estimatedDuration: `≈ ${Math.max(20, d.exercises.length * 8)} min`,
      exercises: d.exercises.map((e, ei) =>
        makeExercise(dayId, ei, e.name, e.sets ?? 3, e.reps ?? '10-12', e.restSeconds ?? 90)
      ),
    };
  });
  const dayAccents: Record<string, string> = {};
  const dayTypeLabels: Record<string, string> = {};
  workouts.forEach((w, i) => {
    dayAccents[w.id] = NEUTRAL_ACCENTS[i % NEUTRAL_ACCENTS.length];
    dayTypeLabels[w.id] = `J${i + 1}`;
  });
  return {
    id: programId,
    name: programName,
    focusLabel: `${programName} · Importé`,
    shortDescription: `${workouts.length} séance${workouts.length > 1 ? 's' : ''} importée${workouts.length > 1 ? 's' : ''} depuis un fichier.`,
    source,
    isCustom: true,
    workouts,
    dayAccents,
    dayTypeLabels,
  };
};

// ── Détection de colonnes par en-tête (partagée CSV + Excel) ────────────
type RawExercise = { name: string; sets?: number; reps?: string; restSeconds?: number };
type RawDay = { name: string; exercises: RawExercise[] };

const findColInHeader = (header: string[], ...names: string[]): number =>
  header.findIndex((h) => names.some((n) => h.includes(n)));

// « nombre de séries » contient « nom » : on cherche d'abord « exercice », et
// « nom » seulement s'il forme à lui seul le titre de la colonne.
const findExerciseCol = (header: string[]): number => {
  const col = header.findIndex((h) => /exo|exercice|exercise|mouvement/.test(h) && !/s[ée]rie|rep|rép|repos|nombre/.test(h));
  return col !== -1 ? col : header.findIndex((h) => /^(noms?|names?)$/.test(h.trim()));
};

// « rep » est aussi le début de « repos » : sans cette exclusion, une colonne
// « Repos » placée avant « Reps » était lue comme les répétitions (« 90 »).
// « Répétitions » (accent) n'était pas reconnu du tout.
const findRepsCol = (header: string[]): number =>
  header.findIndex((h) => (h.includes('rep') || h.includes('rép')) && !h.includes('repos'));

// 0 série (ou négatif) ferait un exercice vide, impossible à valider ; au-delà
// de 20, c'est une autre colonne qui a été lue.
const parseSets = (raw: unknown): number | undefined => {
  const n = parseInt(String(raw ?? ''), 10);
  return n >= 1 && n <= 20 ? n : undefined;
};

/** « 90 », « 90s », « 2 min », « 1:30 », « 1'30 », « 1min30 » → secondes (900 au plus). */
const parseRest = (raw: unknown, header = ''): number | undefined => {
  const t = String(raw ?? '').trim().toLowerCase()
    .replace(/,/g, '.')
    .replace(/[’′]/g, "'")
    // « 1-2 min » : on garde la première valeur avec son unité.
    .replace(/^(\d+(?:\.\d+)?)\s*(?:-|–|à)\s*\d+(?:\.\d+)?/, '$1');
  let sec: number;
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d+):(\d{2}):(\d{2})/))) {
    // Excel transforme « 1:30 » en 01:30:00, qui veut dire ici 1 min 30.
    sec = m[3] === '00' && +m[1] > 0 ? +m[1] * 60 + +m[2] : +m[1] * 3600 + +m[2] * 60 + +m[3];
  } else if ((m = t.match(/^(\d+)\s*[:']\s*(\d{1,2})/))) {
    sec = +m[1] * 60 + +m[2];
  } else if ((m = t.match(/^(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|mn|m(?![a-z])|')\s*(\d{1,2})?/))) {
    sec = +m[1] * 60 + +(m[2] ?? 0);
  } else if ((m = t.match(/^\d+(?:\.\d+)?/))) {
    const inMinutes = m[0] === t && /\bmin|\bmn\b/.test(header) && !/minimum/.test(header);
    sec = +m[0] * (inMinutes ? 60 : 1);
  } else return undefined;
  // 0 est une valeur de repos valide (pas de pause entre les séries).
  return Math.min(900, Math.round(sec));
};

// Transforme un tableau de lignes (en-tête + données) en jours/exercices.
// Si une colonne "jour/séance" existe dans l'en-tête, on regroupe par
// cette colonne ; sinon toutes les lignes vont dans `fallbackDayName`
// (utilisé pour l'Excel : chaque feuille = un jour par défaut).
const rowsToDays = (header: string[], rows: string[][], fallbackDayName: string): RawDay[] | null => {
  const colDay = findColInHeader(header, 'jour', 'séance', 'seance', 'day');
  const colEx = findExerciseCol(header);
  const colSets = findColInHeader(header, 'série', 'serie', 'set');
  const colReps = findRepsCol(header);
  const colRest = findColInHeader(header, 'repos', 'rest');
  if (colEx === -1) return null;

  const dayMap = new Map<string, RawDay>();
  // Le jour n'est souvent écrit qu'une fois (cellules fusionnées, ligne de
  // titre) : il vaut jusqu'au suivant.
  let currentDay = fallbackDayName;
  for (const cells of rows) {
    if (colDay !== -1 && colDay !== colEx && cells[colDay]) currentDay = cells[colDay];
    const exName = cells[colEx];
    if (!exName) continue;
    if (!dayMap.has(currentDay)) dayMap.set(currentDay, { name: currentDay, exercises: [] });
    dayMap.get(currentDay)!.exercises.push({
      name: exName,
      sets: colSets !== -1 ? parseSets(cells[colSets]) : undefined,
      reps: (colReps !== -1 && cells[colReps]) || undefined,
      restSeconds: colRest !== -1 ? parseRest(cells[colRest], header[colRest]) : undefined,
    });
  }
  return Array.from(dayMap.values());
};

// ── CSV ─────────────────────────────────────────────────────────────────
const readRows = (content: string): string[][] => splitCsv(content).map((r) => r.map((c) => c.trim()));

const parseCsv = (content: string, programId: string, programName: string): ImportResult => {
  const rows = readRows(content);
  if (rows.length < 2) {
    return { program: null, warnings: ['Le fichier CSV semble vide ou incomplet.'], isBackupFile: false, daysDetected: 0, exercisesDetected: 0 };
  }
  const header = rows[0].map((h) => h.toLowerCase());

  const warnings: string[] = [];
  if (findExerciseCol(header) === -1) {
    warnings.push('Aucune colonne "exercice" reconnue dans l\'en-tête — import annulé.');
    return { program: null, warnings, isBackupFile: false, daysDetected: 0, exercisesDetected: 0 };
  }

  const colSets = findColInHeader(header, 'série', 'serie', 'set');
  const colReps = findRepsCol(header);
  const daysRaw = rowsToDays(header, rows.slice(1), 'Jour 1') ?? [];

  const daysRawNonEmpty = daysRaw.filter((d) => d.exercises.length > 0);
  if (daysRawNonEmpty.length === 0) {
    return { program: null, warnings: [...warnings, 'Aucun exercice exploitable trouvé.'], isBackupFile: false, daysDetected: 0, exercisesDetected: 0 };
  }
  const program = buildProgramFromDays(programId, programName, 'Importé depuis un fichier CSV.', daysRawNonEmpty);
  const exCount = daysRawNonEmpty.reduce((sum, d) => sum + d.exercises.length, 0);
  if (colSets === -1) warnings.push('Pas de colonne "séries" trouvée — 3 séries appliquées par défaut.');
  if (colReps === -1) warnings.push('Pas de colonne "reps" trouvée — "10-12" appliqué par défaut.');
  return { program, warnings, isBackupFile: false, daysDetected: daysRawNonEmpty.length, exercisesDetected: exCount };
};

// ── Excel (.xlsx / .xls) ─────────────────────────────────────────────────
// Utilise la librairie SheetJS ("xlsx"), importée dynamiquement pour ne
// pas alourdir le chargement initial de l'appli. Chaque feuille du
// classeur est traitée comme un jour d'entraînement (le nom de la feuille
// devient le nom du jour), sauf si une colonne "jour/séance" est présente
// dans l'en-tête de la feuille — auquel cas on regroupe par cette colonne,
// comme pour un CSV.
export const parseExcelWorkbook = async (file: File): Promise<ImportResult> => {
  const baseName = file.name.replace(/\.[^.]+$/, '') || 'Programme importé';
  const programId = `custom-${slugify(baseName)}-${Date.now()}`;
  const warnings: string[] = [];

  let XLSX: any;
  try {
    XLSX = await import('xlsx');
  } catch (_e) {
    return {
      program: null,
      warnings: ["Le lecteur de fichiers Excel n'a pas pu être chargé. Vérifie ta connexion et réessaie, ou exporte ton fichier en CSV depuis Excel et réimporte-le."],
      isBackupFile: false, daysDetected: 0, exercisesDetected: 0,
    };
  }

  let workbook: any;
  try {
    const buffer = await file.arrayBuffer();
    workbook = XLSX.read(buffer, { type: 'array' });
  } catch (_e) {
    return {
      program: null,
      warnings: ["Ce fichier n'a pas pu être lu comme un classeur Excel valide."],
      isBackupFile: false, daysDetected: 0, exercisesDetected: 0,
    };
  }

  const allDays: RawDay[] = [];
  let sheetsSkipped = 0;

  for (const sheetName of workbook.SheetNames as string[]) {
    const ws = workbook.Sheets[sheetName];
    const rawRows: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
    const nonEmptyRows = rawRows
      .map((r) => r.map((c) => String(c ?? '').trim()))
      .filter((r) => r.some((c) => c !== ''));
    if (nonEmptyRows.length < 2) { sheetsSkipped++; continue; }
    const header = nonEmptyRows[0].map((h) => h.toLowerCase());
    const dataRows = nonEmptyRows.slice(1);
    const days = rowsToDays(header, dataRows, sheetName);
    if (!days) { sheetsSkipped++; continue; }
    allDays.push(...days.filter((d) => d.exercises.length > 0));
  }

  if (sheetsSkipped > 0) {
    warnings.push(`${sheetsSkipped} feuille(s) ignorée(s) — pas de colonne "exercice" reconnue dans l'en-tête.`);
  }

  if (allDays.length === 0) {
    return {
      program: null,
      warnings: [
        'Aucun exercice reconnu dans ce fichier Excel.',
        'Il faut une ligne d\'en-tête avec une colonne "exercice" (et si possible "jour", "séries", "reps", "repos").',
        ...warnings,
      ],
      isBackupFile: false, daysDetected: 0, exercisesDetected: 0,
    };
  }

  const program = buildProgramFromDays(programId, baseName, 'Importé depuis un fichier Excel.', allDays);
  const exCount = allDays.reduce((sum, d) => sum + d.exercises.length, 0);
  return { program, warnings, isBackupFile: false, daysDetected: allDays.length, exercisesDetected: exCount };
};

// ── Texte libre ─────────────────────────────────────────────────────────
const DAY_HEADER_RE = /^(?:jour|séance|seance|day|semaine)s?\b\s*(\d+)?\s*([:\-–])?\s*(.*)$/i;
// « 8 », « 8-12 », « 45s », « 1 min », « AMRAP ».
const REPS = '(?:(amrap|max(?:imum)?)\\b|(\\d+(?:\\s*[-–]\\s*\\d+)?)(?:\\s*(secondes?|sec|s|minutes?|min|mn)(?![a-zà-ÿ]))?)';
// "Nom 4x8 80kg", "Nom: 4x8", "Nom 4 x 8-12", "Nom - 3 séries de 10"
const EXO_LINE_RES = [
  new RegExp(`^(.+?)[\\s:\\-–]+(\\d+)\\s*x\\s*${REPS}`, 'i'),
  new RegExp(`^(.+?)[\\s:\\-–]+(\\d+)\\s*s[ée]ries?\\s*(?:de|x)?\\s*${REPS}`, 'i'),
];

// Les puces et numéros d'une liste copiée depuis les Notes ne font pas partie du nom.
const cleanLine = (line: string): string =>
  line.trim()
    .replace(/^(?:[-–—•*·]|\d+[.)])\s+/, '')
    .replace(/(\d)\s*×\s*/g, '$1x');

const parseExerciseLine = (line: string): RawExercise | null => {
  for (const re of EXO_LINE_RES) {
    const m = line.match(re);
    if (!m) continue;
    const [, name, sets, amrap, range, unit] = m;
    let reps = amrap ? 'AMRAP' : range.replace(/\s/g, '');
    // Même écriture que les programmes intégrés : « 45 s ».
    if (!amrap && unit) {
      const factor = unit.toLowerCase().startsWith('m') ? 60 : 1;
      reps = `${reps.split(/[-–]/).map((n) => +n * factor).join('-')} s`;
    }
    return { name, sets: parseSets(sets), reps };
  }
  return null;
};

const parsePlainText = (content: string, programId: string, programName: string): ImportResult => {
  const lines = content.split(/\r?\n/).map(cleanLine).filter(Boolean);
  const days: RawDay[] = [];
  const warnings: string[] = [];
  let skipped = 0;

  for (const line of lines) {
    const exercise = parseExerciseLine(line);
    if (exercise) {
      if (days.length === 0) days.push({ name: 'Jour 1', exercises: [] });
      days[days.length - 1].exercises.push(exercise);
      continue;
    }
    const dayMatch = line.match(DAY_HEADER_RE);
    if (dayMatch) {
      // Sans numéro ni « : », le mot fait partie du titre (« Séances du lundi »).
      const label = dayMatch[1] || dayMatch[2] ? dayMatch[3].trim() : line;
      days.push({ name: label || `Jour ${days.length + 1}`, exercises: [] });
      continue;
    }
    // Ligne sans motif reconnu et pas un titre de jour probable (trop
    // longue pour être un titre) → un nouveau jour "sans exercices
    // détaillés" si elle est courte et qu'on n'a pas encore de jour ouvert
    // avec des exercices, sinon on l'ignore silencieusement (avertissement
    // groupé plus bas).
    if (line.length <= 40 && (days.length === 0 || days[days.length - 1].exercises.length > 0)) {
      days.push({ name: line, exercises: [] });
    } else {
      skipped++;
    }
  }

  // Retire les jours restés sans aucun exercice détecté (probablement du
  // texte qui n'était pas un vrai titre de séance).
  const cleanDays = days.filter((d) => d.exercises.length > 0);
  if (skipped > 0) warnings.push(`${skipped} ligne(s) non reconnue(s), ignorée(s).`);
  const emptyDays = days.length - cleanDays.length;
  if (emptyDays > 0) warnings.push(`${emptyDays} ligne(s) qui ressemblaient à un titre de jour mais sans exercice reconnu derrière ont été ignorées.`);

  if (cleanDays.length === 0) {
    return {
      program: null,
      warnings: [
        'Aucun exercice reconnu dans ce texte.',
        'Format attendu par ligne : "Nom de l\'exercice 4x8" ou "Nom de l\'exercice: 3 séries de 10".',
        ...warnings,
      ],
      isBackupFile: false, daysDetected: 0, exercisesDetected: 0,
    };
  }

  const program = buildProgramFromDays(programId, programName, 'Importé depuis un fichier texte (analyse par mots-clés, pas une vraie IA).', cleanDays);
  const exCount = cleanDays.reduce((sum, d) => sum + d.exercises.length, 0);
  return { program, warnings, isBackupFile: false, daysDetected: cleanDays.length, exercisesDetected: exCount };
};

// ── JSON générique (pas une sauvegarde PPL Tracker) ─────────────────────
const parseJsonExercise = (e: any): RawExercise | null => {
  if (typeof e === 'string') {
    const line = cleanLine(e);
    return line ? parseExerciseLine(line) ?? { name: line } : null;
  }
  const name = String(e?.name ?? e?.nom ?? e?.exercise ?? e?.exercice ?? '').trim();
  if (!name) return null;
  const reps = e.reps ?? e.repetitions ?? e.targetReps;
  const rest = e.restSeconds ?? e.rest ?? e.repos;
  return {
    name,
    sets: parseSets(e.sets ?? e.series ?? e.séries),
    // Forcé en texte : un JSON {"reps": 10} donnait un targetReps numérique,
    // et tout ce qui fait targetReps.match(...) plantait ensuite.
    reps: reps === undefined || reps === null || reps === '' ? undefined : String(reps),
    restSeconds: parseRest(rest),
  };
};

const parseGenericJson = (parsed: unknown, programId: string, programName: string): ImportResult => {
  const warnings: string[] = [];
  let daysRaw: RawDay[] = [];

  const asDaysArray = (arr: unknown[]): RawDay[] => arr.map((d: any, i: number) => {
    const list = d?.exercises ?? d?.exercices;
    return {
      name: String(d?.name ?? d?.day ?? d?.jour ?? `Jour ${i + 1}`),
      exercises: Array.isArray(list)
        ? list.map(parseJsonExercise).filter((e): e is RawExercise => e !== null)
        : [],
    };
  });

  if (Array.isArray(parsed)) {
    daysRaw = asDaysArray(parsed);
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as any;
    const arr = obj.days ?? obj.jours ?? obj.workouts ?? obj.seances ?? obj.séances;
    if (Array.isArray(arr)) daysRaw = asDaysArray(arr);
    // Fichier d'une seule séance.
    else if (obj.exercises || obj.exercices) daysRaw = asDaysArray([obj]);
  }

  daysRaw = daysRaw.filter((d) => d.exercises.length > 0);
  if (daysRaw.length === 0) {
    return {
      program: null,
      warnings: ['Structure JSON non reconnue — attendu un tableau de jours avec une liste d\'exercices.'],
      isBackupFile: false, daysDetected: 0, exercisesDetected: 0,
    };
  }
  const program = buildProgramFromDays(programId, programName, 'Importé depuis un fichier JSON.', daysRaw);
  const exCount = daysRaw.reduce((sum, d) => sum + d.exercises.length, 0);
  return { program, warnings, isBackupFile: false, daysDetected: daysRaw.length, exercisesDetected: exCount };
};

// ─── Point d'entrée (JSON / CSV / texte libre) ──────────────────────────
// Pour l'Excel (.xlsx/.xls), voir `parseExcelWorkbook` ci-dessus — c'est
// une fonction séparée car elle est asynchrone (lecture binaire du
// fichier), contrairement à celle-ci qui reçoit déjà le texte du fichier.
export const parseImportedFile = (filename: string, content: string): ImportResult => {
  const baseName = filename.replace(/\.[^.]+$/, '') || 'Programme importé';
  const programId = `custom-${slugify(baseName)}-${Date.now()}`;

  // 1) Sauvegarde PPL Tracker (JSON avec clé "state") → géré à part par
  //    l'appelant (restauration complète, pas un programme).
  try {
    const parsed = JSON.parse(content);
    // `state` doit être un objet : un JSON quelconque avec une clé « state » (autre appli)
    // serait sinon écrit tel quel dans le stockage local et empêcherait l'appli de démarrer.
    if (parsed && typeof parsed === 'object' && 'state' in parsed
        && parsed.state && typeof parsed.state === 'object' && !Array.isArray(parsed.state)) {
      return { program: null, warnings: [], isBackupFile: true, daysDetected: 0, exercisesDetected: 0 };
    }
    // 2) JSON générique
    return parseGenericJson(parsed, programId, baseName);
  } catch (_) {
    // Pas du JSON valide → CSV ou texte libre
  }

  // Hors .csv/.tsv, deux virgules ne suffisent pas (« Push (pecs, épaules,
  // triceps) ») : il faut une vraie ligne d'en-tête.
  const header = (readRows(content)[0] ?? []).map((h) => h.toLowerCase());
  const isCsv = /\.(csv|tsv)$/i.test(filename) || (header.length > 1 && findExerciseCol(header) !== -1);
  if (!isCsv) return parsePlainText(content, programId, baseName);
  const csv = parseCsv(content, programId, baseName);
  if (csv.program) return csv;
  const text = parsePlainText(content, programId, baseName);
  return text.program ? text : csv;
};

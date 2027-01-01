import React, { useState, useEffect, useRef, useId } from 'react';
import { IconCheck } from './Icons';
import { RollNumber } from './RollNumber';
import { DrawnCheck } from './DrawnCheck';
import { Exercise, SetEntry } from '../data/types';
import { inferEquipment } from '../utils/gymAdapt';
import { useWorkoutStore, useActiveGym } from '../store/workoutStore';
import { formatWeightForDisplay, parseWeightInputToKg, weightUnitLabel, cleanWeightInput, cleanRepsInput, isValidSetInput, isTimedTarget, isWarmupSet, formatWithUnit } from '../utils/weight';
import { solvePlates, nearestAchievable, describePlates } from '../utils/plates';
import type { PlatePair } from '../utils/plates';
import { PlatesViz } from './PlatesViz';
import type { CoachTip } from '../utils/coach';

interface SetRowProps {
  setNumber: number;
  targetReps: string;
  defaultWeight: string;
  entry: SetEntry;
  isCurrent: boolean;
  onComplete: (entry: SetEntry) => void;
  onEdit?: () => void;
  lastTime?: SetEntry;
  // Meilleur poids jamais soulevé sur cet exercice (kg), toutes séances
  // confondues (avant la séance en cours) — sert à animer le bouton
  // valider quand la saisie en cours dépasserait ce record.
  previousMaxWeight?: number;
  // Série précédente de la séance : sert à garder « poids du corps » d'une série à l'autre.
  previousEntry?: SetEntry;
  // Clé du brouillon (séance, exercice, série) : voir `drafts`.
  draftKey: string;
  // Plus petit saut de charge de la salle, en kg (boutons − / +).
  stepKg?: number;
  // Charge à recopier, demandée par la carte (conseil « Utiliser… ») ; `n` change à chaque tap.
  fill?: { weight: string; reps: string; n: number };
  // Poids de la barre (kg) quand l'exercice se charge sur une barre : active
  // l'aide au chargement des disques sous la série en cours.
  barKg?: number | null;
  // Incrémenté par SessionScreen quand une secousse du téléphone doit valider
  // la série en cours (mains prises) — voir useShakeToValidate.
  validateSignal?: number;
  // Conseil du coach calculé sur la série PRÉCÉDENTE de cet exercice, affiché
  // sur la série en cours — c'est le retour qu'on veut lire juste après avoir
  // reposé la barre. Calculé par ExerciseCard, voir utils/coach.ts.
  coachHint?: CoachTip | null;
  // Ce que vaut une charge vide sur cet exercice (voir loadKind).
  load?: LoadKind;
  // Échauffement ↔ série de travail, en touchant le numéro de la série.
  onToggleWarmup?: () => void;
}

// Saisie pas encore validée, gardée hors du composant : changer d'onglet pendant la
// séance démonte la ligne, et la valeur tapée était remplacée par celle du programme.
// Volontairement non enregistrée : elle ne sert que tant que l'appli est ouverte.
export const drafts = new Map<string, { weight: string; reps: string; unit: 'kg' | 'lbs'; sig: string }>();

// Nouvelle séance, abandon ou fin : les brouillons ne valent plus. La reprise après
// pause décale startTime mais garde les mêmes séries, d'où la double condition.
useWorkoutStore.subscribe((state, prev) => {
  const a = prev.session;
  const b = state.session;
  if (a === b) return;
  if (!b || b.isComplete || !a || (a.startTime !== b.startTime && a.exerciseProgress !== b.exerciseProgress)) drafts.clear();
});

/** « 8-12 reps », « 10 reps/jambe » ; une durée ou « AMRAP » restent tels quels. */
export const targetLabel = (target: string): string => {
  if (target === 'libre') return 'reps libres';
  const m = target.match(/^(\d+(?:-\d+)?\+?)(\s*(?:\/\s*(?:jambe|bras|côté)|par bras))?$/i);
  return m ? `${m[1]} reps${m[2] ?? ''}` : target;
};

export const durationUnit = (target: string): 'min' | 's' => (/min/i.test(target) ? 'min' : 's');

// « none » : rien à charger (cardio) ; « bodyweight » : vide = poids du corps ;
// « loaded » : une machine ou des haltères, un champ vide est sans doute un oubli.
export type LoadKind = 'none' | 'bodyweight' | 'loaded';

export const loadKind = (ex: Exercise): LoadKind => {
  if (ex.muscleGroup === 'CARDIO') return 'none';
  const planned = ex.defaultWeight ?? '';
  if (numericWeightOnly(planned)) return 'loaded';
  if (/^PDC|élastique/i.test(planned) || isTimedTarget(ex.targetReps)) return 'bodyweight';
  return ['Barre', 'Barre EZ', 'Haltères', 'Kettlebell', 'Machine', 'Poulie'].includes(inferEquipment(ex)) ? 'loaded' : 'bodyweight';
};

export const emptyLoadLabel = (load: LoadKind): string =>
  load === 'loaded' ? 'Sans poids' : load === 'bodyweight' ? 'Poids du corps' : '';

/** Charge enregistrée (kg) telle qu'on la lit : virgule et unité, ou le texte seul (« PDC+10 » n'a pas d'unité). Jamais pour un champ de saisie. */
export const formatLoad = (weight: string | undefined | null, unit: 'kg' | 'lbs'): string => {
  const w = (weight ?? '').trim();
  if (!w || w === '—') return '';
  if (!/^\d+([.,]\d*)?$/.test(w)) return w;
  return `${formatWeightForDisplay(w.replace(',', '.'), unit).replace('.', ',')} ${weightUnitLabel(unit)}`;
};

/** Pourquoi « Valider » ne répond pas : un bouton grisé sans phrase laisse chercher. */
export const invalidSetReason = (reps: string, valid: boolean, timed: boolean): string | null => {
  if (valid) return null;
  if (!reps) return timed ? 'Indique la durée' : 'Indique tes reps';
  if (!(parseInt(reps, 10) >= 1)) return timed ? 'Indique la durée' : 'Au moins 1 rep';
  return 'Vérifie le poids';
};

/** Indication courte du champ vide : « Élastique léger » en très gros était coupé. */
export const weightPlaceholder = (hint: string, load: LoadKind): string =>
  /^PDC/i.test(hint) ? 'PDC' : load === 'loaded' ? '?' : '0';

/** Ce que fait le numéro d'une série quand on le touche. */
export const warmupToggleLabel = (warmup: boolean, setNumber: number): string =>
  warmup ? "Série d'échauffement, toucher pour la compter à nouveau" : `Série ${setNumber}, marquer comme échauffement`;

const parseTargetRange = (targetReps: string): [number, number] | null => {
  const r = targetReps.match(/^(\d+)-(\d+)/); if (r) return [parseInt(r[1]), parseInt(r[2])];
  const p = targetReps.match(/^(\d+)\+/); if (p) return [parseInt(p[1]), 99];
  const s = targetReps.match(/^(\d+)/); if (s) { const n = parseInt(s[1]); return [n, n]; }
  return null;
};

const isRepOutOfRange = (reps: string, targetReps: string): boolean => {
  const r = parseInt(reps); if (isNaN(r)) return false;
  const range = parseTargetRange(targetReps); if (!range) return false;
  return r < range[0] || r > range[1];
};

// Poids de départ non chiffré ("PDC", "PDC+10", "Élastique léger", "—") : ce n'est
// pas une saisie valide (isValidSetInput la refuse, donc le bouton Valider restait
// grisé tant qu'on n'effaçait pas « PDC »). Le champ part vide — vide = poids du
// corps — et le texte du programme sert de simple indication (placeholder).
const numericWeightOnly = (w: string | undefined | null): string =>
  w && !isNaN(parseFloat(w.replace(',', '.'))) ? w : '';

export const SetRow: React.FC<SetRowProps> = ({
  setNumber, targetReps, defaultWeight, entry, isCurrent, onComplete, onEdit, lastTime, previousMaxWeight,
  previousEntry, draftKey, stepKg, fill,
  barKg, validateSignal, coachHint, load = 'bodyweight', onToggleWarmup,
}) => {
  const warmup = isWarmupSet(entry);
  // Identifiants propres à cette ligne : la vue iPad affiche plusieurs cartes à la fois.
  const uid = useId();
  const weightUnit = useWorkoutStore((s) => s.weightUnit);
  const setWeightUnit = useWorkoutStore((s) => s.setWeightUnit);
  const timed = isTimedTarget(targetReps);
  // Reps pré-remplies (série pas encore validée, rien saisi) : celles de la
  // dernière fois, sinon le bas de la fourchette cible. Modifiable, et le
  // select() au focus permet de retaper directement par-dessus.
  const defaultReps = () => {
    if (lastTime && lastTime.completed && lastTime.reps !== '—' && lastTime.reps) return lastTime.reps;
    const range = parseTargetRange(targetReps);
    return range ? String(range[0]) : '';
  };
  const defaultWeightKg = () => {
    const own = numericWeightOnly(entry.weight);
    // Série d'avant faite au poids du corps : ne pas faire revenir la charge du programme.
    if (!own && previousEntry?.completed && previousEntry.reps !== '—' && previousEntry.weight === '') return '';
    // Cible en durée : la « charge » du programme est parfois la durée elle-même.
    if (timed) return own !== defaultWeight ? own : '';
    return own || numericWeightOnly(defaultWeight)
      || (lastTime && lastTime.completed && lastTime.reps !== '—' ? numericWeightOnly(lastTime.weight) : '');
  };
  // Le brouillon est ignoré si la série a changé entre-temps (poids reporté, programme).
  const draftSig = `${entry.weight}|${entry.reps}|${defaultWeight}`;
  const initialValues = () => {
    const d = drafts.get(draftKey);
    if (d && d.sig === draftSig && !entry.completed) {
      const w = d.unit === weightUnit || d.weight === '' ? d.weight : formatWeightForDisplay(parseWeightInputToKg(d.weight, d.unit), weightUnit);
      return { weight: w, reps: d.reps };
    }
    return { weight: formatWeightForDisplay(defaultWeightKg(), weightUnit), reps: entry.reps || defaultReps() };
  };
  const [weight, setWeight] = useState(() => initialValues().weight);
  const [reps, setReps] = useState(() => initialValues().reps);
  // Toute saisie de l'utilisateur passe par ici pour être gardée en brouillon.
  const edit = (w: string, r: string) => {
    setWeight(w);
    setReps(r);
    drafts.set(draftKey, { weight: w, reps: r, unit: weightUnit, sig: draftSig });
  };
  // Série validée SOUS NOS YEUX (et non déjà faite à l'ouverture de la séance) :
  // seule celle-là rejoue la coche, le verrou et le roulement des chiffres.
  // État dérivé pendant le rendu plutôt que dans un effet : l'effet arriverait
  // après le premier affichage de la ligne, qui apparaîtrait alors sans animation.
  const [prevCompleted, setPrevCompleted] = useState(entry.completed);
  const [justValidated, setJustValidated] = useState(false);
  if (entry.completed !== prevCompleted) {
    setPrevCompleted(entry.completed);
    setJustValidated(entry.completed);
  }
  // Pas d'incrément rapide (boutons − / +) : celui de la salle en kg ; 5 lbs est
  // l'équivalent usuel côté lbs plutôt qu'une conversion exacte.
  const weightStep = weightUnit === 'kg' ? (stepKg && stepKg > 0 ? stepKg : 2.5) : 5;
  const textWeightHint = defaultWeight && !numericWeightOnly(defaultWeight) && defaultWeight !== '—' ? defaultWeight : '';

  useEffect(() => {
    if (!entry.completed) {
      const next = initialValues();
      setWeight(next.weight);
      setReps(next.reps);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.completed, entry.weight, entry.reps, defaultWeight, previousEntry?.completed, previousEntry?.weight]);

  // Bascule kg/lbs déclenchée depuis ce champ (ou ailleurs, ex. Réglages) :
  // convertit le texte actuellement affiché (même une saisie pas encore
  // validée) au lieu de le re-dériver de `entry`, sinon on perdrait ce que
  // l'utilisateur est en train de taper.
  const prevWeightUnitRef = useRef(weightUnit);
  useEffect(() => {
    if (prevWeightUnitRef.current === weightUnit) return;
    const oldUnit = prevWeightUnitRef.current;
    prevWeightUnitRef.current = weightUnit;
    if (entry.completed) return;
    setWeight((w) => (w.trim() === '' ? w : formatWeightForDisplay(parseWeightInputToKg(w, oldUnit), weightUnit)));
  }, [weightUnit, entry.completed]);

  const handleToggleWeightUnit = () => setWeightUnit(weightUnit === 'kg' ? 'lbs' : 'kg');

  const handleWeightChange = (value: string) => edit(cleanWeightInput(value), reps);
  const handleRepsChange = (value: string) => edit(weight, cleanRepsInput(value));

  // Recopie une charge connue (dernière fois, conseil) sans repasser par le clavier.
  const applyValues = (kg: string, r: string) => edit(kg ? formatWeightForDisplay(kg, weightUnit) : '', r);
  const lastFillRef = useRef(fill?.n);
  useEffect(() => {
    if (!fill || fill.n === lastFillRef.current) return;
    lastFillRef.current = fill.n;
    if (!entry.completed) applyValues(fill.weight, fill.reps || reps);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fill?.n]);

  // Boutons − / + à côté du champ poids : évite d'ouvrir le clavier pour un
  // ajustement de charge classique pendant une série (mains prises/moites).
  // Part de la valeur actuellement affichée (déjà pré-remplie avec le poids
  // cible), donc marche aussi bien pour affiner que pour partir de zéro.
  const handleWeightStep = (delta: number) => {
    const current = parseFloat((weight || '0').replace(',', '.'));
    const base = isNaN(current) ? 0 : current;
    // Au centième en kg : arrondi au dixième, 61,25 + 2,5 donnait 63,8.
    const f = weightUnit === 'kg' ? 100 : 10;
    edit(String(Math.max(0, Math.round((base + delta) * f) / f)), reps);
  };

  const keepKind = warmup ? { kind: 'warmup' as const } : {};
  const setIsValid = isValidSetInput(weight, reps, weightUnit);
  const handleValidate = () => { if (!setIsValid) return; drafts.delete(draftKey); onComplete({ weight: parseWeightInputToKg(weight, weightUnit), reps, completed: true, ...keepKind }); };

  // ── Validation « mains libres » (secousse du téléphone) ────────────────
  // Le champ reps peut être vide : dans ce cas on prend le bas de la
  // fourchette cible, sinon la fonctionnalité serait inutilisable sans
  // toucher l'écran (ce qui est justement le but).
  const firstSignalRef = useRef(validateSignal);
  // Une série pas encore active reçoit validateSignal=undefined ; quand elle
  // le devient (ex. juste après la fin du repos précédent), la prop passe
  // d'un coup à un vrai nombre. Sans ce recalage, l'effet ci-dessous prenait
  // cette simple activation pour une secousse et validait la série toute
  // seule (poids reporté de la précédente) — ce qui relançait aussitôt un
  // nouveau repos en cascade. On réarme donc la référence à chaque passage
  // à l'état actif, avant que l'effet de secousse ne compare.
  useEffect(() => {
    if (isCurrent) firstSignalRef.current = validateSignal;
  }, [isCurrent]);
  useEffect(() => {
    if (validateSignal === undefined || validateSignal === firstSignalRef.current) return;
    firstSignalRef.current = validateSignal;
    if (!isCurrent || entry.completed) return;
    // Une fenêtre est ouverte par-dessus (fiche de l'exercice) : on ne voit pas la série.
    if (document.querySelector('[aria-modal="true"]')) return;
    const range = parseTargetRange(targetReps);
    const effectiveReps = reps || (range ? String(range[0]) : '');
    if (!isValidSetInput(weight, effectiveReps, weightUnit)) return;
    drafts.delete(draftKey);
    onComplete({ weight: parseWeightInputToKg(weight, weightUnit), reps: effectiveReps, completed: true, ...keepKind });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validateSignal]);

  // ── Aide au chargement de la barre ────────────────────────────────────
  // Calculée à partir du matériel réellement présent dans la salle : sans
  // ça, « 42,5 kg » peut être infaisable et on s'en aperçoit devant le rack.
  const gym = useActiveGym();
  const plateHelperEnabled = useWorkoutStore((s) => s.plateHelperEnabled);
  let plateHint: { text: string; warn: boolean } | null = null;
  // Disques d'un côté, pour le dessin de la barre (seulement quand la charge est faisable).
  let platePerSide: PlatePair[] | null = null;
  if (barKg && plateHelperEnabled && isCurrent && !entry.completed) {
    const kg = parseFloat(parseWeightInputToKg(weight, weightUnit));
    if (!isNaN(kg) && kg >= barKg) {
      const solved = solvePlates(kg, barKg, gym.plates);
      if (solved && solved.exact) {
        platePerSide = solved.perSide;
        plateHint = {
          text: solved.perSide.length === 0
            ? `Barre à vide (${formatWithUnit(barKg, weightUnit)})`
            : `Par côté${weightUnit === 'lbs' ? ' (disques en kg)' : ''} : ${describePlates(solved)}`,
          warn: false,
        };
      } else {
        const { below, above } = nearestAchievable(kg, barKg, gym.plates);
        const options = [below, above].filter((v): v is number => v !== null).map((v) => formatWithUnit(v, weightUnit));
        plateHint = {
          text: options.length > 0
            ? `${formatWithUnit(kg, weightUnit)} impossible ici → ${options.join(' ou ')}`
            : `${formatWithUnit(kg, weightUnit)} impossible avec tes disques (en kg)`,
          warn: true,
        };
      }
    }
  }

  // ── Pulsation "record en vue" sur le bouton valider ─────────────────────
  // Compare en direct (avant validation) le poids en cours de saisie au
  // record perso existant, pour donner un retour visuel immédiat pendant
  // la frappe — indépendant du "Nouveau record !" (bandeau + confettis)
  // qui, lui, se déclenche après validation dans SessionScreen.
  const currentWeightKg = parseFloat(parseWeightInputToKg(weight, weightUnit));
  const isLivePR = !warmup && isCurrent && !entry.completed && setIsValid && !isNaN(currentWeightKg)
    && typeof previousMaxWeight === 'number' && previousMaxWeight > 0 && currentWeightKg > previousMaxWeight;

  // Petit rappel "Dernière fois" affiché sous chaque série, quand on a
  // une donnée exploitable de la séance précédente pour cet exercice.
  const unitSuffix = timed ? ` ${durationUnit(targetReps)}` : '';
  const lastLoad = timed && !numericWeightOnly(lastTime?.weight)
    ? ''
    : formatLoad(lastTime?.weight, weightUnit) || emptyLoadLabel(load);
  const lastTimeHint = lastTime && lastTime.completed && lastTime.reps !== '—'
    ? `Dernière fois : ${lastLoad ? `${lastLoad} × ` : ''}${lastTime.reps}${unitSuffix}`
    : null;
  const copyLast = () => { if (lastTime) applyValues(numericWeightOnly(lastTime.weight), lastTime.reps); };
  const repsName = timed ? `Durée (${durationUnit(targetReps)})` : 'Reps';

  // Badge delta "en direct" vs la dernière fois (comparaison "ghost set") :
  // se met à jour pendant la saisie, avant même de valider la série.
  // Priorité au poids (le signal le plus lu au moment de charger la barre),
  // sinon on retombe sur les reps si le poids est identique.
  let liveDeltaBadge: { text: string; positive: boolean } | null = null;
  if (isCurrent && !entry.completed && reps && lastTime && lastTime.completed && lastTime.reps !== '—' && lastTime.weight) {
    const lastKg = parseFloat(lastTime.weight);
    if (!isNaN(lastKg) && !isNaN(currentWeightKg) && Math.abs(currentWeightKg - lastKg) >= 0.01) {
      const diffKg = currentWeightKg - lastKg;
      const diffDisplay = formatWeightForDisplay(String(Math.round(Math.abs(diffKg) * 100) / 100), weightUnit).replace('.', ',');
      liveDeltaBadge = { text: `${diffKg > 0 ? '+' : '−'}${diffDisplay} ${weightUnitLabel(weightUnit)}`, positive: diffKg > 0 };
    } else {
      const lastReps = parseInt(lastTime.reps);
      const curReps = parseInt(reps);
      if (!isNaN(lastReps) && !isNaN(curReps) && curReps !== lastReps) {
        const diffReps = curReps - lastReps;
        liveDeltaBadge = { text: `${diffReps > 0 ? '+' : '−'}${Math.abs(diffReps)}${timed ? unitSuffix : ` rep${Math.abs(diffReps) > 1 ? 's' : ''}`}`, positive: diffReps > 0 };
      }
    }
  }

  // Reps − / + : même idée que pour le poids, sans ouvrir le clavier. Un
  // champ vide part du bas de la fourchette cible (la valeur la plus probable).
  const handleRepsStep = (delta: number) => {
    const current = parseInt(reps);
    if (isNaN(current)) {
      const range = parseTargetRange(targetReps);
      edit(weight, String(range ? range[0] : Math.max(0, delta)));
      return;
    }
    edit(weight, String(Math.max(0, current + delta)));
  };

  const setNumberNode = (className: string, content: React.ReactNode) => onToggleWarmup ? (
    <button type="button" className={`${className} set-warmup`} aria-pressed={warmup} onClick={onToggleWarmup}
      aria-label={warmupToggleLabel(warmup, setNumber)} title={warmupToggleLabel(warmup, setNumber)}>{content}</button>
  ) : <span className={`${className}${warmup ? ' set-warmup' : ''}`}>{content}</span>;

  // ── Série sautée ──────────────────────────────────────────────────────
  if (entry.completed && entry.reps === '—') {
    return (
      <div className="sv2-setwrap">
        <div className="sv2-set skipped">
          <span className="n">{warmup ? 'É' : setNumber}</span>
          <span className="v" style={{ fontStyle: 'italic' }}>Passée</span>
          {onEdit ? <button onClick={onEdit} className="sv2-edit" title="Modifier">Modifier</button> : <span />}
        </div>
      </div>
    );
  }

  // ── Série validée ─────────────────────────────────────────────────────
  if (entry.completed) {
    // Un échauffement est léger exprès : la fourchette ne le concerne pas.
    const outOfRange = !warmup && isRepOutOfRange(entry.reps, targetReps);
    const w = numericWeightOnly(entry.weight) ? formatWeightForDisplay(entry.weight, weightUnit).replace('.', ',') : null;
    return (
      <div className="sv2-setwrap">
        <div className={`sv2-set done${outOfRange ? ' warn' : ''}${justValidated ? ' fresh' : ''}`}>
          {setNumberNode(`n${justValidated ? ' check-pop' : ''}`, warmup ? 'É' : outOfRange ? '!' : <DrawnCheck draw={justValidated} />)}
          <span className="v">
            {w ? <><RollNumber value={w} animate={justValidated} /> {weightUnitLabel(weightUnit)} × </> : entry.weight ? `${entry.weight} × ` : timed || load === 'none' ? null : `${emptyLoadLabel(load)} × `}<b className={outOfRange ? 'amber-pulse' : undefined}><RollNumber value={entry.reps} animate={justValidated} delay={140} /></b>{unitSuffix}
            {outOfRange && <span style={{ color: 'var(--h-warn)', fontSize: 12, fontWeight: 500 }}> · hors fourchette</span>}
          </span>
          {onEdit ? <button onClick={onEdit} className="sv2-edit" title="Modifier cette série">Modifier</button> : <span />}
        </div>
        {lastTimeHint && <p className="sv2-hint">{lastTimeHint}</p>}
      </div>
    );
  }

  // ── Série future ─────────────────────────────────────────────────────
  if (!isCurrent) {
    return (
      <div className="sv2-setwrap">
        <div className="sv2-set">
          {setNumberNode('n', warmup ? 'É' : setNumber)}
          <span className="v">À faire</span>
          <span className="t">{warmup ? 'Échauffement' : targetLabel(targetReps)}</span>
        </div>
        {/* Pendant le repos, la prochaine série n'est pas encore active : c'est
            pourtant LE moment où le conseil sert, tant qu'on peut encore aller
            changer la charge. */}
        {coachHint && (
          <p className="sv2-hint" style={{ color: COACH_TONE_COLOR[coachHint.tone], fontWeight: 600 }}>
            <span style={{ fontWeight: 800, marginRight: 4 }}>{COACH_TONE_MARK[coachHint.tone]}</span>{coachHint.text}
          </p>
        )}
        {lastTimeHint && <p className="sv2-hint">{lastTimeHint}</p>}
      </div>
    );
  }

  // ── Série active ─────────────────────────────────────────────────────
  // Deux grands blocs Poids / Reps avec − / + au pouce, puis un seul gros
  // bouton pour valider. Les champs restent tapables au clavier.
  return (
    <div className="sv2-setwrap">
      <div className="sv2-set now">
        {setNumberNode('n', warmup ? 'É' : setNumber)}
        <span className="v">En cours</span>
        <span className="t">{warmup ? 'Échauffement' : targetLabel(targetReps)}</span>
      </div>
      <div className="sv2-entry">
        <div className="sv2-steppers" style={load === 'none' ? { gridTemplateColumns: '1fr' } : undefined}>
          {load !== 'none' && (
            <div className="sv2-stepper">
              <span className="sv2-stepper-label">
                <label htmlFor={`sv2-weight-${uid}`}>Poids</label>
                <button type="button" onClick={handleToggleWeightUnit} className="sv2-unit" title="Changer l'unité">{weightUnitLabel(weightUnit)}</button>
              </span>
              <input id={`sv2-weight-${uid}`} type="text" inputMode="decimal" value={weight}
                onChange={(e) => handleWeightChange(e.target.value)} placeholder={weightPlaceholder(textWeightHint, load)} onFocus={(e) => e.target.select()} />
              {load === 'loaded' && !weight && <span className="sv2-stepper-target" style={{ whiteSpace: 'normal', textAlign: 'center' }}>Indique le poids utilisé</span>}
              <div className="sv2-stepper-btns">
                <button type="button" onClick={() => handleWeightStep(-weightStep)} aria-label={`Moins ${weightStep} ${weightUnitLabel(weightUnit)}`}>−</button>
                <button type="button" onClick={() => handleWeightStep(weightStep)} aria-label={`Plus ${weightStep} ${weightUnitLabel(weightUnit)}`}>+</button>
              </div>
            </div>
          )}
          <div className="sv2-stepper">
            <span className="sv2-stepper-label"><label htmlFor={`sv2-reps-${uid}`}>{repsName}</label></span>
            <input id={`sv2-reps-${uid}`} type="text" inputMode="numeric" value={reps}
              onChange={(e) => handleRepsChange(e.target.value)} placeholder="–" onFocus={(e) => e.target.select()}
              onKeyDown={(e) => e.key === 'Enter' && handleValidate()} />
            <div className="sv2-stepper-btns">
              <button type="button" onClick={() => handleRepsStep(-1)} aria-label={timed ? 'Moins 1' : 'Une rep de moins'}>−</button>
              <button type="button" onClick={() => handleRepsStep(1)} aria-label={timed ? 'Plus 1' : 'Une rep de plus'}>+</button>
            </div>
          </div>
        </div>
        {textWeightHint && textWeightHint !== 'PDC' && (
          <p style={{ fontSize: 12, color: 'var(--h-muted)', textAlign: 'center' }}>Prévu : {textWeightHint}</p>
        )}
        <button
          className={'sv2-validate' + (isLivePR ? ' validate-btn-pr' : '')}
          onClick={handleValidate} disabled={!setIsValid}
          title={isLivePR ? 'Nouveau record en vue !' : undefined}
        >
          <IconCheck size={18} />
          {invalidSetReason(reps, setIsValid, timed) ?? (isLivePR ? 'Valider · record en vue' : warmup ? "Valider l'échauffement" : `Valider la série ${setNumber}`)}
        </button>
        {coachHint && (
          <p style={{ fontSize: 12.5, fontWeight: 600, lineHeight: 1.4, color: COACH_TONE_COLOR[coachHint.tone] }}>
            <span style={{ fontWeight: 800, marginRight: 4 }}>{COACH_TONE_MARK[coachHint.tone]}</span>{coachHint.text}
          </p>
        )}
        {plateHint && (
          <p style={{ fontSize: 12, fontWeight: 600, color: plateHint.warn ? 'var(--h-warn)' : 'var(--h-muted)' }}>
            {plateHint.warn ? '⚠ ' : '⚖ '}{plateHint.text}
          </p>
        )}
        {platePerSide && platePerSide.length > 0 && <PlatesViz key={platePerSide.map((p) => `${p.count}x${p.plate}`).join('+')} perSide={platePerSide} />}
        {(lastTimeHint || liveDeltaBadge) && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            {lastTimeHint && (
              <button type="button" onClick={copyLast} title="Recopier ces valeurs"
                style={{ minHeight: 40, padding: 0, background: 'none', textAlign: 'left', fontSize: 12, color: 'var(--h-muted)', textDecoration: 'underline', textUnderlineOffset: 3 }}>
                {lastTimeHint}
              </button>
            )}
            {liveDeltaBadge && (
              <span className="sv2-delta" style={{
                color: liveDeltaBadge.positive ? 'var(--h-good)' : 'var(--h-warn)',
                border: '1px solid ' + (liveDeltaBadge.positive ? 'rgba(108,203,148,0.4)' : 'rgba(232,163,61,0.4)'),
              }}>{liveDeltaBadge.text}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

const COACH_TONE_COLOR: Record<CoachTip['tone'], string> = {
  up: 'var(--h-good)', good: 'var(--h-good)', down: 'var(--h-warn)', warn: 'var(--h-warn)', hold: 'var(--h-muted)',
};
const COACH_TONE_MARK: Record<CoachTip['tone'], string> = {
  up: '↑', good: '✓', down: '↓', warn: '⚠', hold: '→',
};

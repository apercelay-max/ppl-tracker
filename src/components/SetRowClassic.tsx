// Version « classique » de SetRow, gardée à l'identique pour le réglage
// Style de l'interface → Classique. Le style actuel est dans SetRow.tsx.
import React, { useState, useEffect, useRef } from 'react';
import { IconCheck } from './Icons';
import { RollNumber } from './RollNumber';
import { DrawnCheck } from './DrawnCheck';
import { SetEntry } from '../data/types';
import { useWorkoutStore, useActiveGym } from '../store/workoutStore';
import { formatWeightForDisplay, parseWeightInputToKg, weightUnitLabel, cleanWeightInput, cleanRepsInput, isValidSetInput, isTimedTarget, isWarmupSet, formatWithUnit } from '../utils/weight';
import { solvePlates, nearestAchievable, describePlates } from '../utils/plates';
import type { CoachTip } from '../utils/coach';
import { drafts, durationUnit, targetLabel, emptyLoadLabel, type LoadKind, formatLoad, invalidSetReason, weightPlaceholder, warmupToggleLabel } from './SetRow';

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

export const SetRowClassic: React.FC<SetRowProps> = ({
  setNumber, targetReps, defaultWeight, entry, isCurrent, onComplete, onEdit, lastTime, previousMaxWeight,
  previousEntry, draftKey, stepKg, fill,
  barKg, validateSignal, coachHint, load = 'bodyweight', onToggleWarmup,
}) => {
  const warmup = isWarmupSet(entry);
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
  // Série validée SOUS NOS YEUX : seule celle-là rejoue coche, verrou et chiffres
  // (voir SetRow.tsx : état dérivé pendant le rendu, pour que le premier
  // affichage de la ligne validée porte déjà l'animation).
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
  if (barKg && plateHelperEnabled && isCurrent && !entry.completed) {
    const kg = parseFloat(parseWeightInputToKg(weight, weightUnit));
    if (!isNaN(kg) && kg >= barKg) {
      const solved = solvePlates(kg, barKg, gym.plates);
      if (solved && solved.exact) {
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

  // Dans la voix du lecteur d'écran, un échauffement n'a pas de numéro.
  const setName = warmup ? "l'échauffement" : `la série ${setNumber}`;
  const numberNode = (box: React.CSSProperties, content: React.ReactNode) => onToggleWarmup ? (
    <button type="button" className="set-warmup" aria-pressed={warmup} onClick={onToggleWarmup}
      aria-label={warmupToggleLabel(warmup, setNumber)} title={warmupToggleLabel(warmup, setNumber)}>
      {warmup ? warmupMark : <span style={box}>{content}</span>}
    </button>
  ) : warmup ? <span className="set-warmup" style={{ width: 28, flexShrink: 0 }}>{warmupMark}</span> : <div style={box}>{content}</div>;

  // ── Série sautée ──────────────────────────────────────────────────────
  if (entry.completed && entry.reps === '—') {
    return (
      <div style={rowWrap}>
        <div style={rowDone}>
          <div style={doneNumBadge}>
            {!warmup && <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>S</span>}
            <span style={{ color: 'var(--text-muted)', fontSize: 13, fontWeight: 800 }}>{warmup ? 'É' : setNumber}</span>
          </div>
          <span style={{ flex: 1, color: 'var(--text-muted)', fontSize: 13, fontStyle: 'italic' }}>passée</span>
          {onEdit && <button onClick={onEdit} style={editBtn} title="Modifier" aria-label={`Modifier ${setName}`}>✎</button>}
        </div>
        {lastTimeHint && <p style={lastTimeText}>{lastTimeHint}</p>}
      </div>
    );
  }

  // ── Série validée ─────────────────────────────────────────────────────
  if (entry.completed) {
    // Un échauffement est léger exprès : la fourchette ne le concerne pas.
    const outOfRange = !warmup && isRepOutOfRange(entry.reps, targetReps);
    return (
      <div style={rowWrap}>
        <div style={rowDone} className={justValidated ? 'row-fresh' : undefined}>
          {numberNode(doneNumBadge, <>
            <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>S</span>
            <span style={{ color: outOfRange ? '#f5a623' : '#4CAF50', fontSize: 13, fontWeight: 800 }}>{setNumber}</span>
          </>)}
          {(load !== 'none' || entry.weight) && (
            <div style={donePillWeight}>
              <span style={{ color: 'var(--text-secondary)', fontSize: 9, letterSpacing: 0.5 }}>{weightUnitLabel(weightUnit).toUpperCase()}</span>
              <span style={{ color: 'var(--text-secondary)', fontWeight: 700, fontSize: entry.weight ? 15 : 11 }}>{entry.weight ? <RollNumber value={formatWeightForDisplay(entry.weight, weightUnit).replace('.', ',')} animate={justValidated} /> : emptyLoadLabel(load) || '—'}</span>
            </div>
          )}
          <div style={{
            ...donePillReps,
            borderColor: outOfRange ? 'rgba(245,166,35,0.3)' : 'rgba(76,175,80,0.2)',
            background: outOfRange ? 'rgba(245,166,35,0.08)' : 'rgba(76,175,80,0.06)',
          }}>
            <span style={{ color: 'var(--text-secondary)', fontSize: 9, letterSpacing: 0.5 }}>{timed ? repsName.toUpperCase() : 'REPS'}</span>
            <span className={outOfRange ? 'amber-pulse' : ''} style={{ color: outOfRange ? 'var(--classic-warn)' : 'var(--classic-good)', fontWeight: 700, fontSize: 15 }}>
              <RollNumber value={entry.reps} animate={justValidated} delay={140} />
              {outOfRange && <span style={{ fontSize: 9, marginLeft: 2, verticalAlign: 'super' }}>⚠</span>}
            </span>
          </div>
          <span className={justValidated ? 'check-pop' : undefined} style={{ color: outOfRange ? '#f5a623' : '#4CAF50', fontSize: 13, width: 20, textAlign: 'center', flexShrink: 0, fontWeight: 700 }}>
            {outOfRange ? '!' : <DrawnCheck draw={justValidated} />}
          </span>
          {onEdit && <button onClick={onEdit} style={editBtn} title="Modifier cette série" aria-label={`Modifier ${setName}`}>✎</button>}
        </div>
        {lastTimeHint && <p style={lastTimeText}>{lastTimeHint}</p>}
      </div>
    );
  }

  // ── Série future ─────────────────────────────────────────────────────
  if (!isCurrent) {
    return (
      <div style={rowWrap}>
        <div style={rowPending}>
          {numberNode(pendingNum, setNumber)}
          <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>{warmup ? 'Échauffement' : targetLabel(targetReps)}</span>
        </div>
        {/* Pendant le repos, la prochaine série n'est pas encore active : c'est
            pourtant LE moment où le conseil sert, tant qu'on peut encore aller
            changer la charge. */}
        {coachHint && (
          <p style={{ ...coachHintText, color: COACH_TONE_COLOR[coachHint.tone] }}>
            <span style={{ fontWeight: 800, marginRight: 4 }}>{COACH_TONE_MARK[coachHint.tone]}</span>{coachHint.text}
          </p>
        )}
        {lastTimeHint && <p style={{ ...lastTimeText, marginLeft: 32 }}>{lastTimeHint}</p>}
      </div>
    );
  }

  // ── Série active ─────────────────────────────────────────────────────
  return (
    <div style={{ ...rowWrap, marginBottom: 2 }}>
      {/* Deux rangées : sur une seule, la charge saisie devenait illisible sur téléphone. */}
      <div style={rowActive}>
        <div style={activeLine}>
          {numberNode(activeNumBadge, <span style={{ color: 'var(--brand-1)', fontSize: 14, fontWeight: 800 }}>{setNumber}</span>)}
          {load !== 'none' && (
            <>
              <button type="button" onClick={() => handleWeightStep(-weightStep)} style={weightStepBtn}
                aria-label={`Diminuer le poids de ${weightStep} ${weightUnitLabel(weightUnit)}`}>−</button>
              <div className="input-field" style={{ ...inputWrapper, minWidth: 64, padding: '8px 4px' }}>
                <input style={{ ...inputField, textAlign: 'center' }} type="text" inputMode="decimal" value={weight}
                  aria-label={`Poids en ${weightUnitLabel(weightUnit)}, série ${setNumber}`}
                  onChange={(e) => handleWeightChange(e.target.value)} placeholder={weightPlaceholder(textWeightHint, load)} onFocus={(e) => e.target.select()} />
              </div>
              <button type="button" onClick={() => handleWeightStep(weightStep)} style={weightStepBtn}
                aria-label={`Augmenter le poids de ${weightStep} ${weightUnitLabel(weightUnit)}`}>+</button>
              <button type="button" onClick={handleToggleWeightUnit} style={inputUnitBtn} title="Changer l'unité" aria-label="Changer l'unité">{weightUnitLabel(weightUnit)}</button>
            </>
          )}
        </div>
        {load === 'loaded' && !weight && <p style={{ color: 'var(--text-secondary)', fontSize: 11, textAlign: 'center', margin: '-2px 0 0' }}>Indique le poids utilisé</p>}
        <div style={activeLine}>
          <div className="input-field" style={inputWrapper}>
            <input style={inputField} type="text" inputMode="numeric" value={reps} aria-label={`${timed ? repsName : 'Répétitions'}, série ${setNumber}`}
              onChange={(e) => handleRepsChange(e.target.value)} placeholder={repsName} onFocus={(e) => e.target.select()}
              onKeyDown={(e) => e.key === 'Enter' && handleValidate()} />
            <span style={inputUnit}>{warmup ? 'Échauffement' : targetLabel(targetReps)}</span>
          </div>
          <button className={'validate-btn' + (isLivePR ? ' validate-btn-pr' : '')} style={{
            ...validateBtn,
            // Pas de raccourci `background` : mêlé à backgroundSize, React avertit et le dégradé peut se perdre.
            backgroundImage: isLivePR
              ? 'linear-gradient(120deg, #ffb21d, #ff7a1d, #ffd93d, #ff9d1d)'
              : setIsValid ? 'linear-gradient(135deg, var(--brand-1), var(--brand-2))' : 'none',
            backgroundColor: setIsValid ? 'transparent' : 'var(--bg-elevated)',
            backgroundSize: isLivePR ? '300% 300%' : undefined,
            cursor: setIsValid ? 'pointer' : 'not-allowed',
            boxShadow: isLivePR ? undefined : (setIsValid ? '0 4px 14px rgba(var(--brand-1-rgb),0.35)' : 'none'),
          }} onClick={handleValidate} disabled={!setIsValid} aria-label={`Valider ${setName}${isLivePR ? ', record en vue' : ''}`}
            title={isLivePR ? 'Nouveau record en vue !' : undefined}><IconCheck size={14} /></button>
        </div>
      </div>
      {textWeightHint && textWeightHint !== 'PDC' && load !== 'none' && (
        <p style={{ color: 'var(--text-secondary)', fontSize: 12, marginLeft: 8, marginTop: 5 }}>Prévu : {textWeightHint}</p>
      )}
      {!setIsValid && (
        <p role="status" style={{ color: 'var(--classic-warn)', fontSize: 12, fontWeight: 600, marginLeft: 8, marginTop: 5 }}>{invalidSetReason(reps, setIsValid, timed)}</p>
      )}
      {coachHint && (
        <p style={{ ...coachHintText, color: COACH_TONE_COLOR[coachHint.tone] }}>
          <span style={{ fontWeight: 800, marginRight: 4 }}>{COACH_TONE_MARK[coachHint.tone]}</span>{coachHint.text}
        </p>
      )}
      {plateHint && (
        <p style={{ ...plateHintText, color: plateHint.warn ? 'var(--classic-warn)' : 'var(--text-muted)' }}>
          {plateHint.warn ? '⚠ ' : '⚖ '}{plateHint.text}
        </p>
      )}
      {(lastTimeHint || liveDeltaBadge) && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginLeft: 8, marginTop: 4 }}>
          {lastTimeHint && (
            <button type="button" onClick={copyLast} title="Recopier ces valeurs"
              style={{ ...lastTimeText, margin: 0, minHeight: 40, padding: 0, background: 'none', textAlign: 'left', fontSize: 11, textDecoration: 'underline', textUnderlineOffset: 3, cursor: 'pointer' }}>
              {lastTimeHint}
            </button>
          )}
          {liveDeltaBadge && (
            <span style={{
              fontSize: 10, fontWeight: 800, borderRadius: 6, padding: '2px 6px', flexShrink: 0,
              color: liveDeltaBadge.positive ? '#4CAF50' : '#f5a623',
              background: liveDeltaBadge.positive ? 'rgba(76,175,80,0.12)' : 'rgba(245,166,35,0.12)',
              border: '1px solid ' + (liveDeltaBadge.positive ? 'rgba(76,175,80,0.25)' : 'rgba(245,166,35,0.25)'),
            }}>{liveDeltaBadge.text}</span>
          )}
        </div>
      )}
    </div>
  );
};

const rowWrap: React.CSSProperties = { borderBottom: '1px solid var(--border-subtle)', paddingBottom: 4, marginBottom: 2 };
const lastTimeText: React.CSSProperties = { color: 'var(--text-secondary)', fontSize: 11, marginTop: 2, marginBottom: 2 };
const plateHintText: React.CSSProperties = { fontSize: 11, fontWeight: 600, marginLeft: 8, marginTop: 5 };
// Conseil du coach : même gabarit que l'aide au chargement, en un peu plus
// lisible — c'est une phrase, pas un relevé de disques.
const coachHintText: React.CSSProperties = { fontSize: 11.5, fontWeight: 600, marginLeft: 8, marginTop: 6, lineHeight: '16px' };
const COACH_TONE_COLOR: Record<CoachTip['tone'], string> = {
  up: 'var(--classic-good)', good: 'var(--classic-good)', down: 'var(--classic-warn)', warn: 'var(--classic-warn)', hold: 'var(--text-muted)',
};
const COACH_TONE_MARK: Record<CoachTip['tone'], string> = {
  up: '↑', good: '✓', down: '↓', warn: '⚠', hold: '→',
};
const rowDone: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '9px 6px 2px' };
const doneNumBadge: React.CSSProperties = { width: 28, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0, flexShrink: 0 };
const donePillWeight: React.CSSProperties = { flex: 1, background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', borderRadius: 10, padding: '5px 8px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 };
const donePillReps: React.CSSProperties = { flex: 1, borderRadius: 10, padding: '5px 8px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, border: '1px solid' };
const editBtn: React.CSSProperties = { width: 40, height: 40, borderRadius: 10, flexShrink: 0, background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', color: 'var(--text-dim)', fontSize: 19, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' };
const rowPending: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, padding: '7px 6px 2px' };
const pendingNum: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 12, fontWeight: 700, width: 22, textAlign: 'center', flexShrink: 0 };
const warmupMark = <span style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 800 }}>É</span>;
const activeNumBadge: React.CSSProperties = { width: 28, height: 28, borderRadius: 8, background: 'rgba(var(--brand-1-rgb),0.12)', border: '1px solid rgba(var(--brand-1-rgb),0.25)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 };
const activeLine: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6 };
const rowActive: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 8px', background: 'var(--bg-red-tint)', borderRadius: 12, border: '1px solid #3a1818' };
const inputWrapper: React.CSSProperties = { flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', background: 'var(--bg-red-input)', borderRadius: 10, padding: '8px 8px', border: '1px solid rgba(var(--brand-1-rgb),0.2)', transition: 'border-color 0.15s, box-shadow 0.15s', overflow: 'hidden' };
const inputField: React.CSSProperties = { flex: 1, background: 'none', color: 'var(--text-primary)', fontSize: 16, fontWeight: 600, width: 0 };
const inputUnit: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 11, marginLeft: 4, flexShrink: 0, display: 'inline-block', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const inputUnitBtn: React.CSSProperties = { color: 'rgba(var(--brand-1-rgb),0.85)', fontSize: 10, fontWeight: 800, letterSpacing: 0.4, flexShrink: 0, minWidth: 38, minHeight: 40, background: 'rgba(var(--brand-1-rgb),0.14)', border: '1px solid rgba(var(--brand-1-rgb),0.35)', borderRadius: 6, padding: '4px 7px', textTransform: 'uppercase' };
// Boutons − / + rapides pour le poids, assez grands pour le pouce en pleine série.
const weightStepBtn: React.CSSProperties = { width: 40, height: 40, borderRadius: 10, flexShrink: 0, background: 'rgba(var(--brand-1-rgb),0.14)', border: '1px solid rgba(var(--brand-1-rgb),0.32)', color: 'var(--brand-1)', fontSize: 20, fontWeight: 800, lineHeight: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0 };
// Agrandi (42→44) pour une cible tactile plus fiable à une main en fin de série.
const validateBtn: React.CSSProperties = { width: 44, height: 44, borderRadius: 12, color: '#fff', fontSize: 17, fontWeight: 800, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'background 0.2s, box-shadow 0.2s, transform 0.1s' };

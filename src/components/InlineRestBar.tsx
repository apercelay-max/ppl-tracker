import React, { useEffect, useRef } from 'react';
import { useWorkoutStore } from '../store/workoutStore';
import { fireShockwave } from '../utils/shockwave';
import { InfoTip } from './InfoTip';

type Rir = 1 | 2 | 3;
export interface RestEffortValue { value: Rir | null; onChange: (v: Rir | null) => void }

const RIR_CHOICES: { v: Rir; label: string }[] = [{ v: 1, label: '0-1' }, { v: 2, label: '2' }, { v: 3, label: '3+' }];

/** « En réserve : 0-1 · 2 · 3+ ». Facultatif et sans effet sur le repos ; retoucher efface. */
export const RestEffort: React.FC<{ effort: RestEffortValue; style?: React.CSSProperties }> = ({ effort, style }) => (
  <div className="rest-effort" style={style} role="group" aria-label="Répétitions en réserve, facultatif">
    <span>En réserve<InfoTip term="RIR" size={14} /></span>
    <div>
      {RIR_CHOICES.map(({ v, label }) => (
        <button key={v} type="button" aria-pressed={effort.value === v} aria-label={`${label} en réserve`}
          onClick={() => effort.onChange(effort.value === v ? null : v)}>{label}</button>
      ))}
    </div>
  </div>
);

interface InlineRestBarProps {
  secondsLeft: number;
  formattedTime: string;
  progress: number; // 1 -> 0 as time runs out
  finished: boolean;
  nextLabel?: string;
  nextNote?: string;
  onSkip: () => void;
  onReduce: () => void;
  onAdd: () => void;
  isPaused: boolean;
  onTogglePause: () => void;
  /** Coupe le repos et rouvre la série qui l'a déclenché (validée par erreur). */
  onUndo?: () => void;
  /** Répétitions en réserve sur la série qui vient d'être faite (facultatif). */
  effort?: RestEffortValue;
}

// « GO » par-dessus l'écran : la carte de repos est retirée dès que le temps est
// écoulé, on ne la voyait donc jamais finir.
const flashGo = () => {
  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = 'position:fixed;inset:0;z-index:900;display:flex;align-items:center;justify-content:center;pointer-events:none';
  const word = document.createElement('span');
  word.className = 'rest-go';
  word.textContent = 'GO';
  word.style.cssText = 'font-size:110px;font-weight:800;color:#3ddc7a;text-shadow:0 4px 30px rgba(0,0,0,0.6)';
  layer.appendChild(word);
  document.body.appendChild(layer);
  fireShockwave(word);
  window.setTimeout(() => layer.remove(), 1200);
};

/** Lance le « GO » quand le repos va au bout. Renvoie de quoi l'annuler (repos passé à la main). */
export const useRestGo = (secondsLeft: number, isPaused: boolean): (() => void) => {
  const last = useRef({ secondsLeft, isPaused, at: 0 });
  const cancelled = useRef(false);
  last.current = { secondsLeft, isPaused, at: Date.now() };
  useEffect(() => () => {
    const l = last.current;
    // La limite de 2 s évite un « GO » en retard au retour dans l'appli.
    if (!cancelled.current && !l.isPaused && l.secondsLeft <= 1 && Date.now() - l.at < 2000) flashGo();
  }, []);
  return () => { cancelled.current = true; };
};

/** « Reprendre » sur le repos d'une séance en pause reprend aussi la séance, sinon son chrono restait figé. */
export const useToggleRest = (isPaused: boolean, onTogglePause: () => void): (() => void) => () => {
  const st = useWorkoutStore.getState();
  if (!isPaused || st.sessionPausedAt === null) { onTogglePause(); return; }
  st.resumeSession();
  // Un repos mis en pause à la main avant la pause de séance ne repart pas tout seul.
  if (useWorkoutStore.getState().timer.isPaused) st.resumeTimer();
};

/** La note du prochain exercice arrive en un seul texte : la mienne (« Ma note : … ») garde
 *  son apparence à part de celle du coach, qui suit sur une autre ligne. */
export const splitNextNote = (note?: string): { own?: string; coach?: string } => {
  if (!note?.startsWith('Ma note : ')) return { coach: note };
  const i = note.lastIndexOf('\nNote du coach : ');
  return i === -1 ? { own: note } : { own: note.slice(0, i), coach: note.slice(i + 1) };
};

// Nombre de points de l'anneau du style Points.
const DOT_RING = 44;

// Le repos prend la place de la série en cours, en grand : c'est la seule
// chose qu'on regarde entre deux séries, souvent posé sur un banc à un mètre
// du téléphone. Styles dans index.css (.sv2-rest…).
export const InlineRestBar: React.FC<InlineRestBarProps> = ({
  secondsLeft, formattedTime, progress, finished, nextLabel, nextNote, onSkip, onReduce, onAdd,
  isPaused, onTogglePause, onUndo, effort,
}) => {
  // La barre se remplit à mesure que le repos avance (progress va de 1 à 0).
  const elapsedPct = Math.max(0, Math.min(100, (1 - progress) * 100));
  const status = isPaused ? 'Repos en pause' : finished ? 'Repos terminé' : 'Repos';
  const uiStyle = useWorkoutStore((s) => s.uiStyle);
  const isSport = uiStyle === 'sport';
  const isDots = uiStyle === 'points';
  const cancelGo = useRestGo(secondsLeft, isPaused);
  const toggle = useToggleRest(isPaused, onTogglePause);
  const skip = () => { cancelGo(); onSkip(); };
  const { own: ownNote, coach: coachNote } = splitNextNote(nextNote);
  const undo = onUndo && (() => { cancelGo(); onUndo(); });

  // Les 3 dernières secondes : le chiffre pulse en rouge à chaque seconde (la clé
  // change, donc l'animation repart). À zéro, « GO » claque et une onde part du
  // chrono. `key` ne change qu'en fin de repos, pas à chaque seconde du reste.
  const final = !finished && !isPaused && secondsLeft > 0 && secondsLeft <= 3;
  const clockKey = final ? `f${secondsLeft}` : finished ? 'go' : 'run';
  const clockClass = final ? ' rest-final' : finished ? ' rest-go' : '';
  const rootRef = useRef<HTMLDivElement>(null);
  const wasFinished = useRef(finished);
  useEffect(() => {
    // Onde seulement quand on VOIT le repos finir, pas si on arrive sur un repos déjà fini.
    if (finished && !wasFinished.current) fireShockwave(rootRef.current);
    wasFinished.current = finished;
  }, [finished]);

  // Style « Sport pro » : le repos dans un anneau, façon cadran de montre,
  // les commandes à côté. Mêmes boutons, même logique.
  if (isSport || isDots) {
    const R = 52;
    const C = 2 * Math.PI * R;
    return (
      <div ref={rootRef} className={`sv2-rest sp-rest fade-in${finished ? ' over rest-bar-blink' : ''}${final ? ' is-final' : ''}`} role="timer" aria-live="off">
        <div className="sp-ring">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            {isDots ? (
              // Style Points : l'anneau est fait de petits points qui s'allument au fil du repos.
              Array.from({ length: DOT_RING }, (_, i) => {
                const a = (i / DOT_RING) * Math.PI * 2;
                const on = i < Math.round(DOT_RING * ((finished ? 100 : elapsedPct) / 100));
                return (
                  <circle key={i} className={on ? 'dp-rd on' : 'dp-rd'} cx={60 + R * Math.cos(a)} cy={60 + R * Math.sin(a)} r={3.6}
                    fill={on ? (finished ? 'var(--h-good)' : 'var(--brand-1)') : 'var(--h-hero-line)'} style={{ animationDelay: `${i * 45}ms` }} />
                );
              })
            ) : (
              <>
                <circle cx="60" cy="60" r={R} fill="none" stroke="var(--h-hero-line)" strokeWidth="8" />
                <circle cx="60" cy="60" r={R} fill="none" stroke={finished ? 'var(--h-good)' : 'var(--brand-1)'} strokeWidth="8" strokeLinecap="round"
                  strokeDasharray={C} strokeDashoffset={C * (1 - (finished ? 100 : elapsedPct) / 100)} style={{ transition: 'stroke-dashoffset 1s linear' }} />
              </>
            )}
          </svg>
          <div>
            <span key={clockKey} className={`sp-num${clockClass}`} style={{ color: finished ? 'var(--h-good)' : undefined }}>{finished ? 'GO' : formattedTime}</span>
            <span className="sp-lbl">{isPaused ? 'Pause' : 'Repos'}</span>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
          {nextLabel && <span className="sv2-rest-next" style={{ textAlign: 'left' }}>{nextLabel}</span>}
          <div className="sv2-rest-ctrls" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <button onClick={onReduce}>−30 s</button>
            <button onClick={onAdd}>+30 s</button>
            <button onClick={toggle} style={{ gridColumn: '1 / -1' }}>{isPaused ? 'Reprendre' : 'Pause'}</button>
          </div>
          <button className="sv2-rest-skip" onClick={skip} style={{ height: 46 }}>
            {finished ? 'Attaquer' : 'Passer'}
          </button>
          {onUndo && (
            <button className="sv2-rest-undo" onClick={undo} title="Série validée par erreur : arrête le repos et rouvre la série pour la refaire ou la corriger">
              ↶ Annuler le repos
            </button>
          )}
        </div>
        {effort && <RestEffort effort={effort} />}
        {ownNote && <p className="ex-note-line" style={{ whiteSpace: 'pre-line' }}>{ownNote}</p>}
        {coachNote && <p className="sv2-rest-note" style={{ gridColumn: '1 / -1' }}>{coachNote}</p>}
      </div>
    );
  }

  return (
    <div ref={rootRef} className={`sv2-rest fade-in${finished ? ' over rest-bar-blink' : ''}${final ? ' is-final' : ''}`} role="timer" aria-live="off">
      <span className="sv2-eyebrow">{status}</span>
      <span key={clockKey} className={`sv2-rest-clock${clockClass}`}>{finished ? 'Go' : formattedTime}</span>
      <div className="sv2-rest-bar"><i style={{ width: `${finished ? 100 : elapsedPct}%` }} /></div>
      {nextLabel && <span className="sv2-rest-next">{nextLabel}</span>}
      {effort && <RestEffort effort={effort} />}
      <div className="sv2-rest-ctrls">
        <button onClick={onReduce}>−30 s</button>
        <button onClick={toggle}>{isPaused ? 'Reprendre' : 'Pause'}</button>
        <button onClick={onAdd}>+30 s</button>
      </div>
      <button className="sv2-rest-skip" onClick={skip}>
        {finished ? 'Attaquer la série' : 'Passer le repos'}
      </button>
      {onUndo && (
          <button className="sv2-rest-undo" onClick={undo} title="Série validée par erreur : arrête le repos et rouvre la série pour la refaire ou la corriger">
            ↶ Annuler le repos
          </button>
        )}
      {ownNote && <p className="ex-note-line" style={{ whiteSpace: 'pre-line' }}>{ownNote}</p>}
      {coachNote && <p className="sv2-rest-note">{coachNote}</p>}
    </div>
  );
};

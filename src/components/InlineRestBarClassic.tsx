// Version « classique » de InlineRestBar, gardée à l'identique pour le réglage
// Style de l'interface → Classique. Le style actuel est dans InlineRestBar.tsx.
import React from 'react';
import { RestEffort, splitNextNote, useRestGo, useToggleRest, type RestEffortValue } from './InlineRestBar';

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

export const InlineRestBarClassic: React.FC<InlineRestBarProps> = ({
  secondsLeft, formattedTime, progress, finished, nextLabel, nextNote, onSkip, onReduce, onAdd,
  isPaused, onTogglePause, onUndo, effort,
}) => {
  const cancelGo = useRestGo(secondsLeft, isPaused);
  const toggle = useToggleRest(isPaused, onTogglePause);
  const { own: ownNote, coach: coachNote } = splitNextNote(nextNote);
  // progress va de 1 (début du repos) à 0 (temps écoulé). On garde des
  // couleurs d'urgence universelles (vert/orange/rouge) mais la couleur
  // "temps large" suit maintenant le thème choisi dans les réglages au
  // lieu d'un vert fixe.
  const usesBrand = !finished && progress > 0.5;
  const accentColor = finished ? '#4CAF50' : usesBrand ? 'var(--brand-1)' : progress > 0.25 ? '#FF9800' : '#e03030';
  // borderColor a besoin d'une valeur avec alpha : rgba() pour la couleur
  // de thème (via --brand-1-rgb), suffixe hex sinon.
  const borderColorValue = usesBrand ? 'rgba(var(--brand-1-rgb),0.4)' : `${accentColor}40`;
  // La barre se vide au lieu de se remplir : elle démarre pleine (100%)
  // et rétrécit à mesure que le temps de repos s'écoule.
  const fillPct = Math.max(0, Math.min(100, progress * 100));

  return (
    <div className={`fade-in${finished ? ' rest-bar-blink' : ''}`} style={{ ...wrap, borderColor: borderColorValue }}>
      <div style={{ ...fill, width: `${fillPct}%`, background: accentColor }} />
      <div style={content}>
        <button className="rest-bar-btn" onClick={toggle} style={smallBtn}>{isPaused ? '▶' : '⏸'}</button>
        <button className="rest-bar-btn" onClick={onReduce} style={smallBtn}>-30s</button>
        <div style={center}>
          <span style={{ ...timeText, color: accentColor }}>{finished ? '0:00' : formattedTime}</span>
        </div>
        <button className="rest-bar-btn" onClick={onAdd} style={smallBtn}>+30s</button>
        <button
          className="rest-bar-btn"
          onClick={() => { cancelGo(); onSkip(); }}
          style={{ ...skipBtn, ...(finished ? skipBtnReady : {}) }}
        >
          {finished ? '▶' : '⏭'}
        </button>
      </div>
      {/* Sur sa propre ligne : coincé entre les boutons, le libellé détaillé tenait sur 5 lignes. */}
      <p style={label}>{isPaused ? 'En pause' : finished ? "C'est reparti 💪" : (nextLabel ?? 'Repos')}</p>
      {effort && <RestEffort effort={effort} style={{ marginTop: 8 }} />}
      {/* « block » : sans « En réserve » au-dessus, elle serait coupée à 3 lignes. */}
      {ownNote && <p className="ex-note-line" style={ownNoteText}>{ownNote}</p>}
      {coachNote && (
        <p style={noteText}>💡 {coachNote}</p>
      )}
      {onUndo && (
        <button onClick={() => { cancelGo(); onUndo(); }} style={undoBtn} title="Série validée par erreur : arrête le repos et rouvre la série pour la refaire ou la corriger">
          ↶ Annuler le repos
        </button>
      )}
    </div>
  );
};

const wrap: React.CSSProperties = {
  position: 'relative', overflow: 'hidden',
  background: 'var(--bg-red-tint)', borderRadius: 16,
  border: '1px solid rgba(224,48,48,0.25)',
  marginTop: 2, marginBottom: 10, padding: '10px 10px',
  transition: 'border-color 0.3s',
};
const fill: React.CSSProperties = {
  position: 'absolute', top: 0, left: 0, bottom: 0,
  transition: 'width 1s linear, background 0.3s',
  opacity: 0.14,
};
const content: React.CSSProperties = {
  position: 'relative', display: 'flex', alignItems: 'center', gap: 8,
};
const center: React.CSSProperties = { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' };
const timeText: React.CSSProperties = { fontSize: 22, fontWeight: 800, fontVariantNumeric: 'tabular-nums', letterSpacing: -0.5, transition: 'color 0.3s' };
const label: React.CSSProperties = { position: 'relative', marginTop: 6, color: 'var(--text-secondary)', fontSize: 10, fontWeight: 700, letterSpacing: 0.5, textAlign: 'center' };
const smallBtn: React.CSSProperties = {
  width: 34, height: 34, borderRadius: 9, flexShrink: 0,
  background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
  color: 'var(--text-muted)', fontSize: 10, fontWeight: 700, cursor: 'pointer',
};
const skipBtn: React.CSSProperties = {
  width: 38, height: 38, borderRadius: 11, flexShrink: 0,
  background: 'linear-gradient(135deg, #e03030, #b71c1c)', color: '#fff',
  fontSize: 15, fontWeight: 700, cursor: 'pointer',
  boxShadow: '0 3px 10px rgba(224,48,48,0.3)',
  transition: 'background 0.3s, box-shadow 0.3s',
};
const skipBtnReady: React.CSSProperties = {
  background: 'linear-gradient(135deg, #4CAF50, #2e7d32)',
  boxShadow: '0 3px 14px rgba(76,175,80,0.4)',
};
const undoBtn: React.CSSProperties = {
  position: 'relative', display: 'block', margin: '8px auto 0', padding: '4px 10px',
  background: 'none', color: 'var(--text-muted)', fontSize: 11, fontWeight: 700, cursor: 'pointer',
};
// Positionnée pour passer au-dessus du fond qui se vide.
const ownNoteText: React.CSSProperties = { position: 'relative', display: 'block', overflow: 'visible', whiteSpace: 'pre-line', marginTop: 8 };
const noteText: React.CSSProperties = {
  position: 'relative', color: 'var(--text-muted)', fontSize: 11, lineHeight: '15px',
  fontStyle: 'italic', whiteSpace: 'pre-line', marginTop: 8, paddingTop: 8, borderTop: '1px solid rgba(224,48,48,0.15)',
};

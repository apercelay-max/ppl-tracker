import React, { useState } from 'react';
import { IconSparkles } from './Icons';
import { useSheetBack } from './ExerciseInfoSheet';
import { useWorkoutStore, type HomeSectionKey } from '../store/workoutStore';
import type { DailyBriefState } from '../hooks/useDailyBrief';
import type { DailyPlanExercise } from '../utils/dailyBrief';
import { formatReps, shortExerciseName } from '../utils/homeProgram';
import { formatWithUnit } from '../utils/weight';

// Trois petites pièces de l'accueil, partagées par les deux présentations
// (HomeScreen et HomeScreenClassic) pour qu'elles disent la même chose partout :
//  - GreetingButton : « Bonjour <prénom> » en grand, avec une grosse flèche qui ouvre le
//    résumé du jour (écrit par l'IA) ;
//  - AiCoachCard    : le conseil du jour de l'IA, avec la même flèche ;
//  - TodayLoads     : les charges conseillées pour la séance du jour (calculées par l'appli,
//    pas par l'IA).
// Les styles sont dans index.css (.greet-*, .ai-*, .today-loads).

// Un chevron (une barre pliée en deux, sans tige), le même dessin que dans la barre du haut.
const ArrowIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 5l7 7-7 7" />
  </svg>
);

interface GreetingButtonProps {
  firstName: string;
  onOpen: () => void;
  /** Le résumé du jour est prêt : la flèche fait un petit signe quelques fois. */
  fresh?: boolean;
  /** « classic » : la présentation Classique, qui n'utilise ni la police ni les couleurs du reste. */
  variant?: 'classic';
}

export const GreetingButton: React.FC<GreetingButtonProps> = ({ firstName, onOpen, fresh, variant }) => (
  <button
    type="button"
    className={`greet-btn${variant === 'classic' ? ' greet-classic' : ''}`}
    onClick={onOpen}
    aria-label={`Bonjour ${firstName} : ouvrir le résumé du jour`}
  >
    <span className="greet-txt">Bonjour {firstName}</span>
    <span className={`greet-arrow${fresh ? ' fresh' : ''}`}><ArrowIcon /></span>
  </button>
);

interface AiCoachCardProps {
  brief: DailyBriefState;
  /** Ouvre le résumé du jour, en plein écran. */
  onOpenSummary: () => void;
  /** Ouvre l'écran Coach, où l'on peut brancher une clé quand il n'y en a pas. */
  onOpenCoach: () => void;
}

export const AiCoachCard: React.FC<AiCoachCardProps> = ({ brief, onOpenSummary, onOpenCoach }) => {
  const daily = brief.cached?.daily;
  // Du meilleur au moins bon : le conseil est prêt, la clé manque, la dernière tentative
  // a échoué, le coach est en train d'écrire, ou rien n'a encore été demandé.
  let tone: 'ready' | 'warn' | 'wait' = 'ready';
  let line: string;
  let sub: string;
  let go: () => void = onOpenSummary;
  if (daily) {
    line = daily.conseil || daily.resume;
    sub = 'Touche pour lire ton résumé du jour';
  } else if (brief.needsKey) {
    tone = 'warn';
    // Créer une clé chez un fournisseur, c'est l'affaire d'un adulte : on ne le demande pas ici.
    line = 'Le coach IA n’est pas branché : demande à un adulte.';
    sub = 'Touche pour voir le réglage avancé';
    go = onOpenCoach;
  } else if (brief.error && !brief.loading) {
    tone = 'warn';
    line = 'Le coach n’a pas pu préparer ton résumé.';
    sub = 'Touche pour réessayer';
    go = brief.refresh;
  } else if (brief.loading) {
    tone = 'wait';
    line = 'Ton coach prépare ton résumé du jour…';
    sub = 'Ça prend quelques secondes';
  } else {
    line = 'Ton résumé du jour n’est pas encore prêt.';
    sub = 'Touche pour préparer ton résumé';
    go = brief.refresh;
  }
  return (
    <button type="button" className={`ai-card glass-card ai-${tone}`} onClick={go}>
      <span className="ai-head">
        <span className="ai-eyebrow"><IconSparkles size={14} />Coach IA</span>
        {tone === 'wait' && <i className="ai-dot" aria-hidden="true" />}
      </span>
      <span className="ai-line">{line}</span>
      <span className="ai-sub">{sub}</span>
      <span className="ai-arrow" aria-hidden="true"><ArrowIcon /></span>
    </button>
  );
};

interface TodayLoadsProps {
  exercises: DailyPlanExercise[];
  /** Nombre d'exercices montrés, les autres sont résumés en « + N autres ». */
  max?: number;
}

export const TodayLoads: React.FC<TodayLoadsProps> = ({ exercises, max = 3 }) => {
  const unit = useWorkoutStore((s) => s.weightUnit);
  // Tant qu'aucune charge n'est connue (tout premier lancement), il n'y a rien d'utile à lister.
  if (!exercises.some((ex) => ex.suggestedKg !== undefined)) return null;
  // Seuls les exercices chargés sont listés : les jours de jambes commencent par de la
  // mobilité sans charge, et la liste ne montrait que des tirets.
  const shown = exercises.filter((ex) => ex.suggestedKg !== undefined).slice(0, max);
  const more = exercises.length - shown.length;
  return (
    <div>
      <ul className="today-loads" aria-label="Charges conseillées pour aujourd’hui">
        {shown.map((ex, i) => (
          // Le même mouvement peut revenir deux fois (lourd puis volume) : le nom seul ne suffit pas.
          <li key={`${i}-${ex.name}`}>
            <span>{shortExerciseName(ex.name)}</span>
            <b>
              {formatWithUnit(Number(ex.suggestedKg), unit)}
              <i>{ex.sets} × {formatReps(ex.reps)}</i>
            </b>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="today-loads-more">+ {more} autre{more > 1 ? 's' : ''} exercice{more > 1 ? 's' : ''}</p>}
    </div>
  );
};

const EMPTY_HINTS: Partial<Record<HomeSectionKey, string>> = {
  bodyWeight: 'S’affichera après ta première pesée.',
  personalRecord: 'S’affichera après ton premier record.',
  exerciseProgress: 'S’affichera quand un exercice aura progressé sur plusieurs séances.',
  plateau: 'S’affiche seulement quand un exercice stagne.',
  cycle: 'N’apparaît qu’avec le programme Strict.',
  supersetRule: 'N’apparaît qu’avec le programme Strict.',
  nextSession: 'Reviendra quand ta séance en cours sera terminée.',
};

/** Mode édition : un widget ajouté qui n'a pas encore de données à montrer. */
// Monté avec une fenêtre de l'accueil : le « retour » du téléphone la ferme au
// lieu de quitter l'appli.
export const SheetBack: React.FC<{ onBack: () => void }> = ({ onBack }) => { useSheetBack(onBack); return null; };

export const EmptyWidget: React.FC<{ sectionKey: HomeSectionKey; label: string }> = ({ sectionKey, label }) => (
  <div className="glass-card home-card" style={{ gap: 4 }}>
    <span className="home-eyebrow">{label}</span>
    <p className="home-small">{EMPTY_HINTS[sectionKey] ?? 'S’affichera après ta première séance.'}</p>
  </div>
);

/** Carte « Cycle en cours » : les consignes l'une sous l'autre, lisibles sur un téléphone. */
export const CycleDetails: React.FC<{ rir: string; objective: string; color: string }> = ({ rir, objective, color }) => {
  const [open, setOpen] = useState(false);
  const label: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 9, fontWeight: 700, letterSpacing: 1 };
  const tile: React.CSSProperties = { borderRadius: 17, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6 };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
      <div className="glass-tile" style={tile}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
          <span style={label}>RIR</span>
          <span style={label}>REPOS <b style={{ fontSize: 14, color }}>3:00</b></span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px' }}>
          {rir.replace('RIR ', '').split('·').map((part) => (
            <span key={part} style={{ fontSize: 13, fontWeight: 800, color: '#4CAF50' }}>{part.trim()}</span>
          ))}
        </div>
      </div>
      <div className="glass-tile" style={{ ...tile, textAlign: 'left' }}>
        <span style={label}>OBJECTIF</span>
        <p style={{ color: 'var(--text-muted)', fontSize: 12, lineHeight: '17px', ...(open ? {} : { display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }) }}>{objective}</p>
        {objective.length > 120 && (
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} style={{ alignSelf: 'flex-start', minHeight: 32, color: 'var(--text-primary)', fontSize: 12, fontWeight: 700, textDecoration: 'underline', cursor: 'pointer' }}>
            {open ? 'Réduire' : 'Lire la suite'}
          </button>
        )}
      </div>
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useWorkoutStore } from '../store/workoutStore';
import { useSheetExit } from '../hooks/useSheetExit';
import { useSheetBack } from './ExerciseInfoSheet';
import { IconFlame, IconPause, IconSnowflake, IconTrophy } from './Icons';
import { computeStreak, dayNumber, dayToDate, STREAK_MAX_FREEZES, type StreakInfo } from '../utils/streak';

export const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

// « aujourd'hui », « demain » ou le nom du jour : l'échéance tombe toujours
// dans les 4 jours qui viennent, le nom suffit.
const dayLabel = (day: number, today: number): string =>
  day === today ? "aujourd'hui"
    : day === today + 1 ? 'demain'
      : dayToDate(day).toLocaleDateString('fr-FR', { weekday: 'long' });

// 'atRisk' → 'at-risk' : les classes CSS de l'appli sont en minuscules.
const statusClass = (s: StreakInfo['status']) => `is-${s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;

const statusIcon = (s: StreakInfo['status'], size: number) =>
  s === 'paused' ? <IconPause size={size} /> : s === 'frozen' ? <IconSnowflake size={size} /> : <IconFlame size={size} />;

// La série calculée avec les réglages de Profil (jours de repos, pauses). Le
// jour fait partie des dépendances : l'appli restée ouverte passe minuit sans
// nouvelle séance, et la série doit quand même avancer d'un jour.
export const useStreak = (): StreakInfo => {
  const history = useWorkoutStore((s) => s.history);
  const weeklySessionGoal = useWorkoutStore((s) => s.weeklySessionGoal);
  const restDays = useWorkoutStore((s) => s.streakRestDays);
  const pauses = useWorkoutStore((s) => s.streakPauses);
  const today = dayNumber(Date.now());
  return useMemo(
    () => computeStreak(history, weeklySessionGoal, { restDays, pauses }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [history, weeklySessionGoal, restDays, pauses, today],
  );
};

// Pastille de série en haut de l'accueil, à côté de la date : la flamme et le
// nombre de séances d'affilée. Un appui ouvre le détail. Partagée par les deux
// accueils (HomeScreen et HomeScreenClassic) ; cachée depuis Profil.
export const StreakPill: React.FC = () => {
  const enabled = useWorkoutStore((s) => s.streakPillEnabled);
  const weeklySessionGoal = useWorkoutStore((s) => s.weeklySessionGoal);
  const info = useStreak();
  const [open, setOpen] = useState(false);
  if (!enabled) return null;

  const label = info.status === 'none' ? 'Série : pas encore de séance'
    : info.status === 'paused' ? `Série en pause : ${plural(info.count, 'séance')}`
      : `Série : ${plural(info.count, 'séance')} d'affilée`;

  return (
    <>
      <button
        type="button"
        className={`streak-pill ${statusClass(info.status)}`}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={`${label}. Voir le détail`}
        title={label}
      >
        {statusIcon(info.status, 14)}
        <b>{info.count}</b>
      </button>
      {open && <StreakSheet info={info} goal={weeklySessionGoal} onClose={() => setOpen(false)} />}
    </>
  );
};

// Le détail de la série : flamme, état du jour, 7 derniers jours, gels, record
// et règle. Affiché dans la fiche de l'accueil et dans la carte de Profil.
export const StreakDetails: React.FC<{ info: StreakInfo; goal: number }> = ({ info, goal }) => {
  const { today } = info;
  const deadline = info.deadline !== null ? dayLabel(info.deadline, today) : '';
  const tonight = info.freezes > 0 ? 'un gel partira cette nuit' : 'ta série repartira à 0';
  const pausedSince = info.pausedSince === null ? ''
    : info.pausedSince === today ? "aujourd'hui"
      : `le ${dayToDate(info.pausedSince).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;
  const message: Record<StreakInfo['status'], { title: string; text: string }> = {
    none: { title: 'Allume ta flamme', text: 'Fais ta première séance pour démarrer ta série.' },
    done: { title: "Séance faite aujourd'hui", text: `Ta série est au chaud. Prochaine séance au plus tard ${deadline}.` },
    safe: { title: 'Jour de repos', text: `Récupère bien : prochaine séance au plus tard ${deadline}.` },
    atRisk: { title: "C'est le jour J", text: `Fais une séance aujourd'hui, sinon ${tonight}.` },
    frozen: {
      title: info.freezesUsed > 1 ? `Sauvée par ${info.freezesUsed} gels` : 'Sauvée par un gel',
      text: `Fais une séance aujourd'hui, sinon ${info.freezes > 0 ? 'un autre gel partira cette nuit' : 'ta série repartira à 0'}.`,
    },
    paused: { title: 'Série en pause', text: `Depuis ${pausedSince}. Les jours de pause ne comptent pas ; une séance la relance aussi.` },
    lost: { title: "Ta série s'est éteinte", text: `Elle comptait ${plural(info.lostCount, 'séance')}. Une séance et la flamme repart !` },
  };
  const { title, text } = message[info.status];

  // Les 7 derniers jours, aujourd'hui en dernier, comme la carte Objectif hebdo
  // de l'accueil : un lundi, la semaine calendaire n'aurait montré qu'une case.
  const week = Array.from({ length: 7 }, (_, i) => {
    const day = today - 6 + i;
    const date = dayToDate(day);
    const state = info.trainedDays.has(day) ? 'done'
      : info.frozenDays.has(day) ? 'frozen'
        : info.pausedDays.has(day) ? 'paused'
          : day === today ? 'pending' : 'rest';
    return {
      day,
      state,
      letter: date.toLocaleDateString('fr-FR', { weekday: 'narrow' }),
      name: date.toLocaleDateString('fr-FR', { weekday: 'long' }),
    };
  });
  const weekLeft = Math.max(0, goal - info.weekCount);

  return (
    <div className={`streak-details ${statusClass(info.status)}`}>
      <div className="streak-hero">
        <span className="streak-hero-icon">{statusIcon(info.status, 34)}</span>
        <b>{info.count}</b>
        <span>{info.count > 1 ? "séances d'affilée" : "séance d'affilée"}</span>
      </div>

      <div className="streak-status">
        <strong>{title}</strong>
        <p>{text}</p>
      </div>

      <div className="streak-week" aria-label="Les 7 derniers jours">
        {week.map((d) => (
          <div key={d.day} className={`${d.state}${d.day === today ? ' is-today' : ''}`} title={d.name}>
            <span>{d.letter}</span>
            <i>
              {d.state === 'done' && <IconFlame size={13} />}
              {d.state === 'frozen' && <IconSnowflake size={13} />}
              {d.state === 'paused' && <IconPause size={12} />}
            </i>
          </div>
        ))}
      </div>

      <div className="streak-ice-row">
        <div className="streak-ice" aria-hidden>
          {Array.from({ length: STREAK_MAX_FREEZES }, (_, i) => (
            <span key={i} className={i < info.freezes ? 'on' : ''}><IconSnowflake size={16} /></span>
          ))}
        </div>
        <div className="streak-ice-text">
          <b>{info.freezes > 1 ? `${info.freezes} gels en réserve` : info.freezes === 1 ? '1 gel en réserve' : 'Aucun gel en réserve'}</b>
          <p>
            {/* Réserve pleine : inutile de pousser à gagner un gel qui serait perdu. */}
            {info.freezes >= STREAK_MAX_FREEZES
              ? `Réserve pleine (${STREAK_MAX_FREEZES} au maximum).`
              : weekLeft === 0
                ? 'Objectif de la semaine atteint : gel gagné !'
                : `Depuis lundi : ${info.weekCount}/${goal}. Encore ${plural(weekLeft, 'séance')} pour gagner un gel.`}
          </p>
        </div>
      </div>

      {info.best > 0 && (
        <p className="streak-record">
          <IconTrophy size={15} />
          <span>Record : <b>{plural(info.best, 'séance')}</b> d'affilée{info.count > 1 && info.count === info.best ? ", c'est ta série actuelle !" : ''}</span>
        </p>
      )}

      <p className="streak-rule">
        Chaque séance = +1. {plural(info.restDays, 'jour')} de repos d'affilée, c'est permis ; au-delà,
        chaque jour coûte un gel, et sans gel la série repart à 0. Un gel par semaine
        (lundi → dimanche) où tu atteins ton objectif de {plural(goal, 'séance')}.
      </p>
    </div>
  );
};

const StreakSheet: React.FC<{ info: StreakInfo; goal: number; onClose: () => void }> = ({ info, goal, onClose }) => {
  const { closing, close } = useSheetExit(onClose);
  // Le « retour » du téléphone ferme la feuille au lieu de quitter l'appli.
  useSheetBack(close);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  return createPortal(
    <div
      className={`m-backdrop streak-backdrop${closing ? ' is-closing' : ''}`}
      role="presentation"
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <div className={`m-modal streak-sheet${closing ? ' is-closing' : ''}`} role="dialog" aria-modal="true" aria-label="Ta série">
        <StreakDetails info={info} goal={goal} />
        <p className="streak-hint">Cacher la flamme, jours de repos, pause : onglet Profil.</p>
        <button type="button" className="streak-ok" onClick={close} autoFocus>OK</button>
      </div>
    </div>,
    document.body,
  );
};

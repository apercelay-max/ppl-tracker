import React from 'react';
import type { HistoryEntry } from '../data/types';
import { currentWeekStreak, useWorkoutStore } from '../store/workoutStore';
import { bucketByWeek, getMostRecentPersonalRecord } from '../utils/training';
import { dayNumber } from '../utils/streak';
import { formatTotal } from '../utils/homeProgram';
import { formatWithUnit } from '../utils/weight';

interface Props { history: HistoryEntry[]; weeklySessionGoal: number; }

// Carte « Cette semaine » de l'accueil : série de semaines d'affilée, tonnage
// et record éventuel. Tonnage et record portent sur les
// mêmes 7 jours du calendrier que l'anneau hebdo (voir bucketByWeek) ; la série,
// elle, compte les semaines du lundi au dimanche, comme Profil.
export const WeeklyRecapCard: React.FC<Props> = ({ history, weeklySessionGoal }) => {
  const weightUnit = useWorkoutStore((s) => s.weightUnit);
  const current = bucketByWeek(history, 1)[0];
  const streak = currentWeekStreak(history, weeklySessionGoal);
  const [num, unit] = formatTotal(current.tonnage, weightUnit).split(/ (?=[a-z]+$)/);

  // Un record ne compte que s'il date de cette semaine.
  const pr = getMostRecentPersonalRecord(history);
  const weekPr = pr && dayNumber(Date.now()) - dayNumber(pr.date) < 7 ? pr : null;

  // Avant la première séance, la carte « Semaine » juste au-dessus dit déjà tout.
  if (history.length === 0) return null;

  // « de semaines » : la flamme en haut de l'accueil compte, elle, des séances.
  const streakLine = streak > 0
    ? `🔥 ${streak} semaine${streak > 1 ? 's' : ''} d'affilée à l'objectif`
    : weeklySessionGoal > 1
      ? `Fais tes ${weeklySessionGoal} séances pour lancer ta série de semaines`
      : 'Fais ta séance pour lancer ta série de semaines';

  return (
    <div className="glass-card home-card" aria-label="Récap de la semaine">
      <span className="home-eyebrow">Cette semaine</span>
      <p style={{ color: streak > 0 ? 'var(--h-text)' : 'var(--h-muted)', fontSize: 14, fontWeight: streak > 0 ? 700 : 500 }}>{streakLine}</p>
      {/* Pas de compte des séances : la carte « Semaine » l'affiche déjà. */}
      {current.tonnage > 0 && (
        <div className="home-big">
          <b>{num}</b>
          <i>{unit} soulevé{current.tonnage >= 2 ? 's' : ''}</i>
        </div>
      )}
      {weekPr && (
        <p className="home-small">
          Record : {weekPr.exerciseName} {formatWithUnit(Number(weekPr.weight), weightUnit)} (avant {formatWithUnit(Number(weekPr.previousMax), weightUnit)})
        </p>
      )}
    </div>
  );
};

import React from 'react';
import { BadgeMedallion } from '../components/BadgeMedallion';
import { IconArrowLeft, IconFlame, IconPause, IconPlay, IconTrophy, IconUser } from '../components/Icons';
import { GlassIcon } from '../components/GlassIcon';
import { currentWeekStreak, useWorkoutStore } from '../store/workoutStore';
import { getWorkout } from '../data/workouts';
import { lookupExercise } from '../utils/muscleMap';
import { formatWithUnit, isWorkingSet, kgToLbs, weightUnitLabel } from '../utils/weight';
import { getAllExercises, getMaxWeightEver, computeTonnage, bucketByWeek, countPersonalRecords, nameKey } from '../utils/training';
import { BADGE_CATEGORIES, computeBadgeProgress } from '../data/badges';
import { MESOCYCLE_WEEKS } from '../data/workouts';
import { useScreenClass } from '../hooks/useScreenClass';
import { StreakDetails, plural, useStreak } from '../components/StreakPill';
import { computeStreak, STREAK_REST_DAY_CHOICES } from '../utils/streak';

interface ProfilScreenProps { onBack: () => void; }

const formatDate = (ts: number): string =>
  new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

export const ProfilScreen: React.FC<ProfilScreenProps> = ({ onBack }) => {
const screenClass = useScreenClass();
  const history = useWorkoutStore((s) => s.history);
  const weeklySessionGoal = useWorkoutStore((s) => s.weeklySessionGoal);
  const currentWeek = useWorkoutStore((s) => s.currentWeek);
  const activeProgramId = useWorkoutStore((s) => s.activeProgramId);
  const weightUnit = useWorkoutStore((s) => s.weightUnit);
  const badgesEnabled = useWorkoutStore((s) => s.badgesEnabled);
  const totalSessionsCompleted = useWorkoutStore((s) => s.totalSessionsCompleted);
  const totalCardioSessions = useWorkoutStore((s) => s.totalCardioSessions);
  const bestWeekStreak = useWorkoutStore((s) => s.bestWeekStreak);
  const bodyWeightHistory = useWorkoutStore((s) => s.bodyWeightHistory);
  const cardioHistory = useWorkoutStore((s) => s.cardioHistory);

  // Série de séances (voir utils/streak.ts) et ses réglages.
  const streak = useStreak();
  const streakPillEnabled = useWorkoutStore((s) => s.streakPillEnabled);
  const setStreakPillEnabled = useWorkoutStore((s) => s.setStreakPillEnabled);
  const streakRestDays = useWorkoutStore((s) => s.streakRestDays);
  const setStreakRestDays = useWorkoutStore((s) => s.setStreakRestDays);
  const streakPauses = useWorkoutStore((s) => s.streakPauses);
  const startStreakPause = useWorkoutStore((s) => s.startStreakPause);
  const endStreakPause = useWorkoutStore((s) => s.endStreakPause);
  const streakPaused = streak.pausedSince !== null;
  // Changer les jours de repos recalcule toute la série (elle est rejouée depuis
  // l'historique) : chaque choix montre donc la série qu'il donnerait.
  const restPreview = React.useMemo(
    () => STREAK_REST_DAY_CHOICES.map((n) => ({ n, count: computeStreak(history, weeklySessionGoal, { restDays: n, pauses: streakPauses }).count })),
    [history, weeklySessionGoal, streakPauses],
  );

  const totalSessions = history.length;
  const totalTonnage = history.reduce((sum, e) => sum + (e.tonnage ?? computeTonnage(e.exerciseProgress)), 0);
  const totalMinutes = Math.round(history.reduce((sum, e) => sum + e.durationMs, 0) / 60000);
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;

  const records = getAllExercises(history)
    .map((ex) => ({ ...ex, max: getMaxWeightEver(history, ex.id) }))
    .filter((r) => r.max > 0)
    .sort((a, b) => b.max - a.max);
  const topRecord = records[0];

  // Même calcul que le record des badges : semaines du lundi au dimanche.
  const weekStreak = currentWeekStreak(history, weeklySessionGoal);
  const [thisWeek] = bucketByWeek(history, 1);
  const currentWeekReached = thisWeek.sessionCount >= weeklySessionGoal;

  // Variété : un exercice passé, laissé vide ou seulement échauffé n'a pas été
  // « pratiqué ». Compté par nom, comme partout : le même mouvement a un id par
  // séance, et un remplaçant compte pour ce qu'il est.
  const practised = new Set<string>();
  for (const entry of history) {
    for (const [id, sets] of Object.entries(entry.exerciseProgress)) {
      if (!sets.some(isWorkingSet)) continue;
      const name = entry.exerciseNameOverrides?.[id] || (getWorkout(entry.dayId)?.exercises.find((e) => e.id === id)?.name ?? lookupExercise(id)?.name ?? id);
      practised.add(nameKey(name));
    }
  }

  // history est du plus récent au plus ancien → la dernière position est la
  // toute première séance jamais enregistrée.
  const firstSession = history.length > 0 ? history[history.length - 1] : null;

  // Valeurs réelles associées à chaque catégorie de badge — voir data/badges.ts.
  const badgeValues: Record<string, number> = {
    sessions: totalSessionsCompleted,
    // La série en cours compte même si le record enregistré n'a pas encore suivi
    // (import, objectif baissé).
    streak: Math.max(bestWeekStreak, weekStreak),
    cardio: totalCardioSessions,
    bodyweight: bodyWeightHistory.length,
    records: countPersonalRecords(history),
    tonnage: totalTonnage,
    duration: totalHours,
    variety: practised.size,
    // 0 h 30, c'est encore la nuit, pas un lever tôt.
    earlyBird: history.filter((e) => { const h = new Date(e.date).getHours(); return h >= 4 && h < 7; }).length,
    nightOwl: history.filter((e) => { const h = new Date(e.date).getHours(); return h >= 21 || h < 4; }).length,
    weekend: history.filter((e) => [0, 6].includes(new Date(e.date).getDay())).length,
    cardioCalories: Math.round(cardioHistory.reduce((sum, e) => sum + e.calories, 0)),
    cardioVariety: new Set(cardioHistory.map((e) => e.type)).size,
    marathon: history.filter((e) => e.durationMs >= 75 * 60000).length,
    gyms: new Set(history.map((e) => e.gymId).filter(Boolean)).size,
    journal: history.filter((e) => e.note?.trim()).length,
  };

  // Cardio et pesées donnent aussi des badges, même sans séance de musculation.
  const hasCardio = cardioHistory.length > 0 || totalCardioSessions > 0;
  const showBadges = badgesEnabled && (totalSessions > 0 || hasCardio || bodyWeightHistory.length > 0);

  return (
    <div className={screenClass} style={container}>
      <div style={scroll}>

        <div style={headerRow}>
          <button onClick={onBack} className="glass-icon" style={backBtn} aria-label="Retour"><IconArrowLeft size={17} /></button>
          <GlassIcon size={38} accent><IconUser size={19} /></GlassIcon>
          <div>
            <h1 style={title}>Profil</h1>
            <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 2 }}>Ton résumé, basé sur ton historique</p>
          </div>
        </div>

        {/* Série de séances : le même détail que la fiche de l'accueil, et ses réglages. */}
        <p style={{ ...sectionLabel, marginTop: 0 }}>TA SÉRIE</p>
        <div data-tilt className="streak-card" style={{ marginBottom: 12 }}>
          <StreakDetails info={streak} goal={weeklySessionGoal} />
          <div className="streak-settings">
            <div className="streak-setting-row">
              <div style={{ flex: 1 }}>
                <p className="streak-setting-title">Flamme sur l'accueil</p>
                <p className="streak-setting-sub">La pastille à côté de la date.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={streakPillEnabled}
                aria-label="Flamme sur l'accueil"
                onClick={() => setStreakPillEnabled(!streakPillEnabled)}
                data-switch data-on={String(streakPillEnabled)}
                style={{
                  ...switchTrack,
                  background: streakPillEnabled ? 'var(--brand-1)' : 'var(--bg-elevated)',
                  justifyContent: streakPillEnabled ? 'flex-end' : 'flex-start',
                }}
              >
                <span style={switchThumb} />
              </button>
            </div>

            <div>
              <p className="streak-setting-title">Jours de repos permis</p>
              <p className="streak-setting-sub">D'affilée, avant qu'un gel parte. Sous chaque choix : ta série avec cette règle.</p>
              <div className="streak-seg" role="radiogroup" aria-label="Jours de repos permis">
                {restPreview.map(({ n, count }) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={streakRestDays === n}
                    className={streakRestDays === n ? 'on' : ''}
                    onClick={() => setStreakRestDays(n)}
                  >
                    {plural(n, 'jour')}
                    <small><IconFlame size={11} />{count}</small>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="streak-setting-title">Pause vacances / blessure</p>
              <p className="streak-setting-sub">
                {streakPaused
                  ? 'En pause : ces jours ne comptent pas. Une séance relance aussi la série.'
                  : 'Les jours de pause ne comptent pas comme du repos : aucun gel perdu, série intacte.'}
              </p>
              <button
                type="button"
                className={`streak-pause-btn${streakPaused ? ' is-resume' : ''}`}
                onClick={streakPaused ? endStreakPause : startStreakPause}
              >
                {streakPaused ? <><IconPlay size={15} />Relancer la série</> : <><IconPause size={15} />Mettre en pause</>}
              </button>
            </div>
          </div>
        </div>

        {totalSessions === 0 ? (
          <div style={card}>
            <p style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: '18px', textAlign: 'center' }}>
              {hasCardio
                ? 'Pas encore de séance de musculation terminée.'
                : 'Pas encore de séance terminée — reviens ici après ton premier entraînement.'}
            </p>
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
              <div style={statBlock}>
                <span style={{ color: 'var(--text-primary)', fontSize: 20, fontWeight: 800 }}>{totalSessions}</span>
                <span style={statLabel}>SÉANCES</span>
              </div>
              <div style={statBlock}>
                <span style={{ color: 'var(--text-primary)', fontSize: 20, fontWeight: 800 }}>{(weightUnit === 'kg' ? totalTonnage : kgToLbs(totalTonnage)).toLocaleString('fr-FR', { maximumFractionDigits: 0 })}</span>
                <span style={statLabel}>{weightUnitLabel(weightUnit).toUpperCase()} SOULEVÉS</span>
              </div>
              <div style={statBlock}>
                <span style={{ color: 'var(--text-primary)', fontSize: 20, fontWeight: 800 }}>{totalHours}h{remMinutes.toString().padStart(2, '0')}</span>
                <span style={statLabel}>TEMPS TOTAL</span>
              </div>
            </div>

            {/* Rebaptisée : « Ta série », plus haut, compte les séances ; celle-ci, les semaines (badge Régularité). */}
            <p style={sectionLabel}>SEMAINES À L'OBJECTIF</p>
            <div style={card}>
              <p style={{ color: 'var(--text-secondary)', fontSize: 16, fontWeight: 800 }}>
                {weekStreak} semaine{weekStreak > 1 ? 's' : ''} d'affilée
              </p>
              <p style={{ color: 'var(--text-dim)', fontSize: 12, marginTop: 3, lineHeight: '16px' }}>
                {weekStreak > 0
                  ? `Objectif de ${weeklySessionGoal} séance${weeklySessionGoal > 1 ? 's' : ''}/sem. atteint${currentWeekReached ? ' (semaine en cours incluse).' : ' (la semaine en cours n\'est pas encore comptée).'}`
                  : "Objectif hebdo pas encore atteint cette semaine."}
              </p>
            </div>

            <p style={sectionLabel}>RECORD ABSOLU</p>
            <div style={card}>
              {topRecord ? (
                <>
                  <p style={{ color: 'var(--text-secondary)', fontSize: 16, fontWeight: 800 }}><span style={{ display: 'inline-flex', verticalAlign: '-3px', marginRight: 7 }}><IconTrophy size={16} /></span>{topRecord.name}</p>
                  <p style={{ color: 'var(--brand-1)', fontSize: 14, fontWeight: 700, marginTop: 3 }}>{formatWithUnit(topRecord.max, weightUnit)}</p>
                </>
              ) : (
                <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Aucun record chiffré pour l'instant.</p>
              )}
            </div>

            {/* Le mésocycle n'existe que dans le programme Strict (même règle qu'à l'accueil). */}
            {activeProgramId === 'strict-v10' && (
              <>
                <p style={sectionLabel}>CYCLE</p>
                <div style={card}>
                  <p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>Semaine {currentWeek} / {MESOCYCLE_WEEKS}</p>
                </div>
              </>
            )}

            {firstSession && (
              <>
                <p style={sectionLabel}>MEMBRE DEPUIS</p>
                <div style={card}>
                  <p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{formatDate(firstSession.date)}</p>
                  <p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 3 }}>Date de ta toute première séance enregistrée.</p>
                </div>
              </>
            )}
          </>
        )}

        {showBadges && (
          <>
            <p style={{ ...sectionLabel, marginTop: 20 }}>BADGES</p>
            <div style={badgeGrid}>
              {BADGE_CATEGORIES.map((cat) => {
                const progress = computeBadgeProgress(cat, badgeValues[cat.id] ?? 0);
                const unlocked = !!progress.currentTier;
                return (
                  <div key={cat.id} style={badgeCell}>
                    <BadgeMedallion icon={cat.icon} motif={cat.motif} tierIndex={progress.currentTierIndex} size={56} />
                    <p style={{ color: unlocked ? 'var(--text-secondary)' : 'var(--text-dim)', fontSize: 11, fontWeight: 800, marginTop: 8, lineHeight: '14px' }}>
                      {unlocked ? progress.currentTier!.label : cat.title}
                    </p>
                    <p style={{ color: 'var(--text-dim)', fontSize: 10, marginTop: 2, lineHeight: '13px' }}>
                      {cat.unitLabel(progress.value)}
                    </p>
                    {progress.nextTier ? (
                      <div style={{ width: '100%', height: 4, borderRadius: 3, background: 'var(--bg-elevated)', overflow: 'hidden', marginTop: 6 }}>
                        <div style={{
                          height: '100%', borderRadius: 3, background: 'var(--brand-1)',
                          width: `${Math.round(progress.progressToNext * 100)}%`, transition: 'width 0.3s',
                        }} />
                      </div>
                    ) : unlocked ? (
                      <p style={{ color: 'var(--brand-1)', fontSize: 9, fontWeight: 700, marginTop: 4 }}>Tous les paliers atteints</p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </>
        )}

      </div>
    </div>
  );
};

const container: React.CSSProperties = { height: '100dvh', overflowY: 'auto' };
const scroll: React.CSSProperties = { maxWidth: 480, margin: '0 auto', padding: '0 16px 112px' };
const headerRow: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 14,
  paddingTop: 'max(24px, env(safe-area-inset-top))', paddingBottom: 18,
  borderBottom: '1px solid var(--border-subtle)', marginBottom: 18,
};
const backBtn: React.CSSProperties = {
  width: 38, height: 38, borderRadius: 12, background: 'var(--bg-elevated)',
  border: '1px solid var(--border)', color: 'var(--text-primary)', fontSize: 18, flexShrink: 0,
};
const title: React.CSSProperties = { color: 'var(--text-primary)', fontSize: 20, fontWeight: 800 };
const sectionLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5, marginBottom: 10, marginTop: 20 };
const card: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 14, padding: 16,
  border: '1px solid var(--border-mid)',
};
const badgeGrid: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10,
};
const badgeCell: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 14, padding: '14px 8px',
  border: '1px solid var(--border-mid)',
  display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center',
};
const statBlock: React.CSSProperties = {
  flex: 1, background: 'var(--bg-surface)', border: '1px solid var(--border)',
  borderRadius: 14, padding: '12px 4px',
  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
};
const statLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 0.5, textAlign: 'center' };
// Même interrupteur que dans Réglages (le glissement de la pastille vient de
// button[data-switch] dans index.css).
const switchTrack: React.CSSProperties = {
  width: 44, height: 26, borderRadius: 13, padding: 3,
  border: '1px solid var(--border-strong)', boxSizing: 'border-box',
  display: 'flex', alignItems: 'center', flexShrink: 0, cursor: 'pointer',
  transition: 'background 0.2s',
};
const switchThumb: React.CSSProperties = {
  width: 20, height: 20, borderRadius: '50%', background: '#fff',
  boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
};

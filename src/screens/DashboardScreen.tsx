import { formatWithUnit, isWorkingSet, kgToLbs, weightUnitLabel, type WeightUnit } from '../utils/weight';
import React, { useState } from 'react';
import { IconArrowLeft, IconBarChart } from '../components/Icons';
import { GlassIcon } from '../components/GlassIcon';
import { useWorkoutStore } from '../store/workoutStore';
import { getWorkout } from '../data/workouts';
import { getDayMeta, getProgram } from '../data/programs';
import { HistoryEntry } from '../data/types';
import { useScreenClass } from '../hooks/useScreenClass';
import { DELETED_SESSION_NAME } from '../utils/homeProgram';
import { MiniLineChart } from '../components/MiniLineChart';
import { volumeGroupOf } from '../utils/muscleMap';
import {
  bucketByWeek, computeTonnage, WeekBucket,
  getAllExercises, getExerciseWeightHistory, getMuscleGroupVolume,
  getEffectiveWeeklySets, EFFECTIVE_SETS_MIN, EFFECTIVE_SETS_MAX,
} from '../utils/training';
import { InfoTip } from '../components/InfoTip';
import {
  computeTrainingStatus, computeReadiness, weeklyLoads, STATUS_LABEL, READINESS_LABEL,
  type TrainingStatus, type TrainingStatusKey, type Readiness, type ReadinessLevel, type LoadZone,
} from '../utils/trainingStatus';

// Texte coloré : --ink fonce la teinte en thème clair, où l'orange et le vert vifs se lisent mal.
const ink = (c: string): string => `color-mix(in srgb, ${c} var(--ink, 100%), #000)`;

interface DashboardScreenProps { onBack: () => void; }

const formatDate = (ts: number): string => {
  // Jours calendaires (et non tranches de 24 h) : une séance d'hier 21 h n'est pas « aujourd'hui ».
  const diffDays = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 86400000);
  if (diffDays <= 0) return "Aujourd'hui";
  if (diffDays === 1) return 'Hier';
  if (diffDays < 7) return `Il y a ${diffDays} j`;
  return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
};

// Tout est stocké en kg : la conversion ne sert qu'à l'affichage.
const inUnit = (kg: number, unit: WeightUnit): number => (unit === 'kg' ? kg : Math.round(kgToLbs(kg) * 10) / 10);

const formatNumber = (n: number): string => n.toLocaleString('fr-FR', { maximumFractionDigits: 2 });

const formatAxisValue = (v: number): string =>
  v >= 100000 ? `${Math.round(v / 1000)} k` : Math.round(v).toLocaleString('fr-FR');

const WeeklyBarChart: React.FC<{
  buckets: WeekBucket[];
  valueFn: (b: WeekBucket) => number;
  color: string;
}> = ({ buckets, valueFn, color }) => {
  const max = Math.max(1, ...buckets.map(valueFn));
  const CHART_H = 72;
  return (
    <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
      {/* Axe Y : chaque repère est centré sur sa ligne, sinon les barres se lisent plus hautes. */}
      <div style={{ position: 'relative', width: 34, height: CHART_H, flexShrink: 0 }}>
        {[max, max / 2, 0].map((v, i) => (
          <span key={i} style={{ ...axisLabel, position: 'absolute', right: 0, top: (CHART_H / 2) * i, transform: 'translateY(-50%)', whiteSpace: 'nowrap' }}>
            {formatAxisValue(v)}
          </span>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, flex: 1, height: CHART_H + 18, position: 'relative' }}>
        {/* Lignes de repère horizontales */}
        <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: CHART_H, pointerEvents: 'none' }}>
          {[0, 50, 100].map((top) => <div key={top} style={{ ...axisGridline, position: 'absolute', top: `${top}%` }} />)}
        </div>
        {buckets.map((b, i) => {
          const v = valueFn(b);
          const h = v > 0 ? Math.max(4, (v / max) * CHART_H) : 2;
          const isCurrent = i === buckets.length - 1;
          return (
            <div key={i} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
              <div style={{ height: CHART_H, display: 'flex', alignItems: 'flex-end', width: '100%' }}>
                <div className="bar-rise" style={{
                  ['--k' as string]: i,
                  width: '100%', height: h, borderRadius: 4,
                  background: v > 0 ? color : 'var(--bg-elevated)',
                  opacity: isCurrent ? 1 : 0.75,
                  transition: 'height 0.3s',
                }} />
              </div>
              <span style={{ color: isCurrent ? 'var(--text-secondary)' : 'var(--text-micro)', fontSize: 10, letterSpacing: 0.5, fontWeight: 700 }}>
                {isCurrent ? 'S' : `-${b.weeksAgo}`}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// Le calendrier mensuel des séances vit maintenant dans l'écran Historique
// (voir HistoryScreen.tsx) plutôt qu'ici, pour ne pas dupliquer la même vue
// à deux endroits différents.

const ProgressionChart: React.FC<{ history: HistoryEntry[] }> = ({ history }) => {
  const [exerciseId, setExerciseId] = useState(() => getAllExercises(history).find((e) => getExerciseWeightHistory(history, e.id).length > 0)?.id ?? getAllExercises(history)[0]?.id ?? '');
  const weightUnit = useWorkoutStore((s) => s.weightUnit);
  const points = getExerciseWeightHistory(history, exerciseId)
    .map((p) => ({ date: p.date, maxWeight: inUnit(p.maxWeight, weightUnit) }));

  return (
    <div style={chartCard}>
      <p style={{ ...sectionLabel, marginBottom: 8 }}>PROGRESSION PAR EXERCICE</p>
      <select
        aria-label="Exercice affiché"
        value={exerciseId}
        onChange={(e) => setExerciseId(e.target.value)}
        style={exerciseSelect}
      >
        {getAllExercises(history).map((ex) => (
          <option key={ex.id} value={ex.id}>{ex.name}</option>
        ))}
      </select>
      <MiniLineChart
        key={exerciseId}
        points={points.map((p) => ({ date: p.date, value: p.maxWeight }))}
        unit={weightUnitLabel(weightUnit)}
        emptyMessage="Pas encore assez de séances avec cet exercice pour voir une courbe."
      />
    </div>
  );
};

const MUSCLE_VOLUME_COLORS = ['#7c6fcd', '#e03030', '#e8a020', '#4CAF50', '#5560cc', '#f5a623', '#cc2828', '#7a7a90', '#3b9dcc', '#c46ad1', '#8fae3f', '#d67a3a'];

type VolumeUnit = 'kg' | 'reps';

const MuscleGroupVolumeChart: React.FC<{ history: HistoryEntry[] }> = ({ history }) => {
  // Sans aucune charge (programme au poids du corps), on ouvre sur les répétitions.
  const [unit, setUnit] = useState<VolumeUnit>(() => (getMuscleGroupVolume(history, 4).some((v) => v.tonnage > 0) ? 'kg' : 'reps'));
  const weightUnit = useWorkoutStore((s) => s.weightUnit);
  const activeProgramId = useWorkoutStore((s) => s.activeProgramId);
  const customPrograms = useWorkoutStore((s) => s.customPrograms);
  // Les groupes du programme suivi restent visibles même jamais travaillés.
  const raw = getMuscleGroupVolume(history, 4, getProgram(activeProgramId, customPrograms).workouts.flatMap((w) => w.exercises.map((e) => e.muscleGroup)));
  const unitLabel = unit === 'kg' ? weightUnitLabel(weightUnit) : 'reps';
  const valueOf = (v: { tonnage: number; totalReps: number }) => (unit === 'kg' ? inUnit(v.tonnage, weightUnit) : v.totalReps);
  const volumes = [...raw].sort((a, b) => valueOf(b) - valueOf(a));
  const max = Math.max(1, ...volumes.map(valueOf));
  // Le gainage se compte au temps : ni kilos ni répétitions, mais bien travaillé.
  const directGroups = new Set(getEffectiveWeeklySets(history, 4).filter((v) => v.directPerWeek > 0).map((v) => v.group));
  const isTimedOnly = (v: { group: string; tonnage: number; totalReps: number }) =>
    v.tonnage === 0 && v.totalReps === 0 && directGroups.has(volumeGroupOf(v.group));
  const anyData = volumes.some((v) => v.tonnage > 0 || v.totalReps > 0 || isTimedOnly(v));

  return (
    <div style={chartCard}>
      <div style={chartHeader}>
        <p style={{ ...sectionLabel, marginBottom: 0, minWidth: 0 }}>VOLUME PAR GROUPE MUSCULAIRE (4 SEM.)</p>
        <div style={unitToggleTrack} role="group" aria-label="Unité du volume">
          <button aria-pressed={unit === 'kg'} onClick={() => setUnit('kg')} style={{ ...unitToggleBtn, background: unit === 'kg' ? 'var(--brand-1)' : 'transparent', color: unit === 'kg' ? '#fff' : 'var(--text-muted)' }}>{weightUnitLabel(weightUnit)}</button>
          <button aria-pressed={unit === 'reps'} onClick={() => setUnit('reps')} style={{ ...unitToggleBtn, background: unit === 'reps' ? 'var(--brand-1)' : 'transparent', color: unit === 'reps' ? '#fff' : 'var(--text-muted)' }}>reps</button>
        </div>
      </div>
      {!anyData ? (
        <p style={{ color: 'var(--text-muted)', fontSize: 12, textAlign: 'center', padding: '10px 0' }}>
          Pas encore de séries chiffrées sur les 4 dernières semaines.
        </p>
      ) : (
        <>
          {/* Axe : repères 0 / milieu / max, alignés avec les barres */}
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, paddingLeft: 2 }}>
            <span style={axisLabel}>0</span>
            <span style={axisLabel}>{formatAxisValue(max / 2)}</span>
            <span style={axisLabel}>{formatAxisValue(max)} {unitLabel}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {volumes.map((v, i) => {
              const val = valueOf(v);
              const isZero = val === 0;
              // Travaillé sans charge (tractions, mobilité…) : ce n'est pas « rien ».
              const bodyweightOnly = unit === 'kg' && v.tonnage === 0 && v.totalReps > 0;
              const timedOnly = isTimedOnly(v);
              return (
                <div key={v.group} style={{ opacity: isZero && !bodyweightOnly && !timedOnly ? 0.45 : 1 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span style={{ color: 'var(--text-secondary)', fontSize: 11, fontWeight: 700 }}>{v.group}</span>
                    <span style={{ color: 'var(--text-dim)', fontSize: 11, fontWeight: 700 }}>
                      {bodyweightOnly ? `sans charge · ${v.totalReps.toLocaleString('fr-FR')} reps`
                        : timedOnly ? 'au temps'
                        : isZero ? 'rien sur 4 sem.' : `${val.toLocaleString('fr-FR')} ${unitLabel}`}
                    </span>
                  </div>
                  <div style={{ height: 7, borderRadius: 4, background: 'var(--bg-elevated)', overflow: 'hidden' }}>
                    <div style={{
                      height: '100%', borderRadius: 4,
                      width: isZero ? '2%' : `${Math.max(3, (val / max) * 100)}%`,
                      background: isZero ? 'var(--border-strong)' : MUSCLE_VOLUME_COLORS[i % MUSCLE_VOLUME_COLORS.length],
                      transition: 'width 0.3s',
                    }} />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};

// Séries effectives par muscle — la mesure qui dit si un muscle reçoit assez
// de travail, là où le tonnage ne dit que combien de kilos ont bougé. Les
// muscles synergistes comptent pour une demi-série (un développé couché =
// 1 série pecs + 0,5 triceps + 0,5 épaules), et la bande verte marque la
// fourchette repère de 10 à 20 séries par semaine.
const EffectiveSetsChart: React.FC<{ history: HistoryEntry[] }> = ({ history }) => {
  const [weeks, setWeeks] = useState<1 | 4>(1);
  const volumes = getEffectiveWeeklySets(history, weeks);
  const max = Math.max(EFFECTIVE_SETS_MAX + 5, ...volumes.map((v) => v.perWeek));
  const pct = (n: number) => `${Math.min(100, (n / max) * 100)}%`;

  const colorFor = (n: number) =>
    n < EFFECTIVE_SETS_MIN ? '#e8a020' : n <= EFFECTIVE_SETS_MAX ? '#4CAF50' : '#e03030';

  return (
    <div style={chartCard}>
      <div style={chartHeader}>
        <p style={{ ...sectionLabel, marginBottom: 0, minWidth: 0 }}>SÉRIES EFFECTIVES / SEMAINE</p>
        <div style={unitToggleTrack} role="group" aria-label="Période">
          <button aria-pressed={weeks === 1} onClick={() => setWeeks(1)} style={{ ...unitToggleBtn, background: weeks === 1 ? 'var(--brand-1)' : 'transparent', color: weeks === 1 ? '#fff' : 'var(--text-muted)' }}>7 j</button>
          <button aria-pressed={weeks === 4} onClick={() => setWeeks(4)} style={{ ...unitToggleBtn, background: weeks === 4 ? 'var(--brand-1)' : 'transparent', color: weeks === 4 ? '#fff' : 'var(--text-muted)' }}>4 sem.</button>
        </div>
      </div>

      {volumes.length === 0 ? (
        <p style={{ color: 'var(--text-muted)', fontSize: 12, textAlign: 'center', padding: '10px 0' }}>
          Pas encore de séries validées sur la période.
        </p>
      ) : (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {volumes.map((v) => (
              <div key={v.group}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ color: 'var(--text-secondary)', fontSize: 11, fontWeight: 700 }}>{v.group}</span>
                  <span style={{ color: ink(colorFor(v.perWeek)), fontSize: 11, fontWeight: 700 }}>
                    {v.perWeek.toLocaleString('fr-FR')} séries
                  </span>
                </div>
                <div style={{ position: 'relative', height: 7, borderRadius: 4, background: 'var(--bg-elevated)', overflow: 'hidden' }}>
                  {/* Bande repère 10-20 séries */}
                  <div style={{
                    position: 'absolute', top: 0, bottom: 0,
                    left: pct(EFFECTIVE_SETS_MIN),
                    width: `${((EFFECTIVE_SETS_MAX - EFFECTIVE_SETS_MIN) / max) * 100}%`,
                    background: 'rgba(76,175,80,0.16)',
                  }} />
                  <div style={{
                    position: 'relative', height: '100%', borderRadius: 4,
                    width: pct(Math.max(0.2, v.perWeek)),
                    background: colorFor(v.perWeek),
                    transition: 'width 0.3s',
                  }} />
                </div>
              </div>
            ))}
          </div>
          <p style={{ color: 'var(--text-muted)', fontSize: 10, lineHeight: '14px', marginTop: 10 }}>
            Les muscles qui aident comptent pour une demi-série : un développé couché vaut
            1 série pour les pecs et 0,5 pour les triceps et les épaules. Toutes les parties
            de l'épaule sont regroupées sous ÉPAULES. La bande verte est le repère courant de{' '}
            {EFFECTIVE_SETS_MIN} à {EFFECTIVE_SETS_MAX} séries par semaine : un repère, pas une règle.
          </p>
        </>
      )}
    </div>
  );
};

// ─── Statut d'entraînement & aptitude (voir utils/trainingStatus.ts) ─────────
const STATUS_COLOR: Record<TrainingStatusKey, string> = {
  productive: '#4CAF50', maintaining: '#5560cc', peaking: '#e8a020', recovery: '#3b9ad9',
  unproductive: '#f5a623', overreaching: '#e03030', detraining: '#7a7a90', none: '#7a7a90',
};
const READINESS_COLOR: Record<ReadinessLevel, string> = { excellent: '#4CAF50', high: '#8bc34a', moderate: '#f5a623', low: '#e03030' };
const ZONE_LABEL: Record<LoadZone, string> = { low: 'Basse', optimal: 'Optimale', high: 'Élevée', veryHigh: 'Très élevée' };

// Jauge de charge aiguë : la bande claire est la zone optimale (0,8 à 1,3 × ta charge habituelle).
const LoadGauge: React.FC<{ status: TrainingStatus; color: string }> = ({ status, color }) => {
  if (!status.optimalRange || status.chronicLoad <= 0) return null;
  const top = Math.max(status.optimalRange.max * 1.25, status.acuteLoad * 1.05, 1);
  const pct = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ position: 'relative', height: 8, borderRadius: 4, background: 'var(--bg-elevated)' }}>
        <div style={{ position: 'absolute', left: pct(status.optimalRange.min), width: `calc(${pct(status.optimalRange.max)} - ${pct(status.optimalRange.min)})`, top: 0, bottom: 0, background: 'rgba(76,175,80,0.28)', borderRadius: 4 }} />
        <div className="gauge-fill" style={{ position: 'absolute', left: 0, width: pct(status.acuteLoad), top: 2, bottom: 2, background: color, borderRadius: 4 }} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}>
        <span style={axisLabel}>0</span>
        <span style={axisLabel}>zone optimale {formatNumber(status.optimalRange.min)}–{formatNumber(status.optimalRange.max)}</span>
      </div>
    </div>
  );
};

const TrainingStatusCard: React.FC<{ status: TrainingStatus }> = ({ status }) => {
  const color = STATUS_COLOR[status.status];
  return (
    <div style={{ ...statusCard, borderColor: color + '40' }}>
      <p style={sectionLabel}>STATUT D'ENTRAÎNEMENT<InfoTip term="CHARGE" /></p>
      <p style={{ fontSize: 20, fontWeight: 800, color: ink(color), marginBottom: 4 }}>{STATUS_LABEL[status.status]}</p>
      <p style={{ color: 'var(--text-muted)', fontSize: 12, lineHeight: '17px' }}>{status.detail}</p>
      {status.status !== 'none' && (
        <>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <div style={miniStat}>
              <span style={miniValue}>{formatNumber(status.acuteLoad)}</span>
              <span style={statLabel}>CHARGE AIGUË 7 J</span>
            </div>
            <div style={miniStat}>
              <span style={miniValue}>{formatNumber(status.chronicLoad)}</span>
              <span style={statLabel}>HABITUELLE / SEM.</span>
            </div>
            <div style={miniStat}>
              <span style={{ ...miniValue, color: ink(color) }}>{status.zone ? ZONE_LABEL[status.zone] : '–'}</span>
              <span style={statLabel}>ZONE{status.ratio !== null ? ` · ×${formatNumber(status.ratio)}` : ''}</span>
            </div>
          </div>
          <LoadGauge status={status} color={color} />
        </>
      )}
      {status.loadEstimated && status.status !== 'none' && (
        <p style={{ color: 'var(--text-dim)', fontSize: 10.5, marginTop: 10, lineHeight: '15px' }}>
          Une partie de la charge est estimée (RPE ou durée manquants). Note ton ressenti à la fin des séances pour l'affiner.
        </p>
      )}
    </div>
  );
};

const ReadinessCard: React.FC<{ readiness: Readiness }> = ({ readiness }) => {
  const color = READINESS_COLOR[readiness.level];
  return (
    <div style={chartCard}>
      <p style={sectionLabel}>APTITUDE À L'ENTRAÎNEMENT<InfoTip term="APTITUDE" /></p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <div style={{ width: 56, height: 56, borderRadius: 28, border: `4px solid ${color}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <span style={{ color: 'var(--text-primary)', fontSize: 18, fontWeight: 800 }}>{readiness.score}</span>
        </div>
        <div style={{ minWidth: 0 }}>
          <p style={{ color: ink(color), fontSize: 16, fontWeight: 800 }}>{READINESS_LABEL[readiness.level]}</p>
          <p style={{ color: 'var(--text-muted)', fontSize: 11.5, lineHeight: '16px', marginTop: 2 }}>
            {readiness.factors.length ? `Pèse dans le score : ${readiness.factors.join(', ')}.` : 'Rien ne freine ta forme aujourd\'hui.'}
          </p>
        </div>
      </div>
      {readiness.missing.length > 0 && (
        <p style={{ color: 'var(--text-dim)', fontSize: 10.5, marginTop: 10, lineHeight: '15px' }}>
          Score calculé sans {readiness.missing.map((m) => (m === 'VFC' ? 'variations du rythme cardiaque' : m)).join(' ni ')} : il s'affinera quand l'app pourra lire Apple Santé ou Garmin Connect.
        </p>
      )}
    </div>
  );
};

export const DashboardScreen: React.FC<DashboardScreenProps> = ({ onBack }) => {
const screenClass = useScreenClass();
  const history = useWorkoutStore((s) => s.history);
  const navBarEnabled = useWorkoutStore((s) => s.navBarEnabled);
  const weightUnit = useWorkoutStore((s) => s.weightUnit);

  const cardioHistory = useWorkoutStore((s) => s.cardioHistory);

  const buckets = bucketByWeek(history, 8);
  // Charge par semaine avec estimation quand le RPE manque, et cardio compris :
  // sans ça, les séances importées ou sans RPE comptaient pour zéro.
  const loadByWeek = React.useMemo(() => weeklyLoads(history, cardioHistory, 8), [history, cardioHistory]);
  const trainingStatus = React.useMemo(() => computeTrainingStatus(history, cardioHistory), [history, cardioHistory]);
  const readiness = React.useMemo(() => computeReadiness(history, trainingStatus), [history, trainingStatus]);

  const totalSessions = history.length;
  const totalTonnage = history.reduce((sum, e) => sum + (e.tonnage ?? computeTonnage(e.exerciseProgress)), 0);
  const totalMinutes = Math.round(history.reduce((sum, e) => sum + e.durationMs, 0) / 60000);

  return (
    <div className={screenClass} style={container}>
      <div style={{ ...scroll, paddingBottom: navBarEnabled ? 112 : 40 }}>
        <div style={headerRow}>
          <button onClick={onBack} className="glass-icon" style={backBtn} aria-label="Retour"><IconArrowLeft size={17} /></button>
          <GlassIcon size={38} accent><IconBarChart size={19} /></GlassIcon>
          <div>
            <h1 style={titleStyle}>Stats</h1>
            <p style={subtitleStyle}>Historique & charge d'entraînement</p>
          </div>
        </div>

        {totalSessions === 0 && cardioHistory.length > 0 ? (
          // Cardio seul : la charge par semaine en tient compte, autant la montrer.
          <>
            <div style={{ ...emptyCard, padding: '20px', marginBottom: 12 }}>
              <p style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: '18px' }}>Pas encore de séance de musculation terminée.</p>
            </div>
            <div style={chartCard}>
              <p style={sectionLabel}>CHARGE D'ENTRAÎNEMENT / SEMAINE</p>
              <WeeklyBarChart buckets={buckets} valueFn={(b) => loadByWeek[b.weeksAgo] ?? 0} color="var(--brand-1)" />
            </div>
          </>
        ) : totalSessions === 0 ? (
          <div style={emptyCard}>
            <span style={{ display: 'inline-flex', color: 'var(--text-dim)' }}><IconBarChart size={32} /></span>
            <p style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 10, lineHeight: '18px' }}>
              Pas encore de séance terminée. Reviens ici après ton premier entraînement !
            </p>
          </div>
        ) : (
          <>
            {/* Résumé global */}
            <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
              <div style={statBlock}>
                <span style={{ color: 'var(--text-primary)', fontSize: 20, fontWeight: 800 }}>{totalSessions}</span>
                <span style={statLabel}>SÉANCES</span>
              </div>
              <div style={statBlock}>
                <span style={{ color: 'var(--text-primary)', fontSize: 20, fontWeight: 800 }}>{inUnit(totalTonnage, weightUnit).toLocaleString('fr-FR', { maximumFractionDigits: 0 })}</span>
                <span style={statLabel}>{weightUnitLabel(weightUnit).toUpperCase()} SOULEVÉS</span>
              </div>
              <div style={statBlock}>
                <span style={{ color: 'var(--text-primary)', fontSize: 20, fontWeight: 800 }}>{formatNumber(totalMinutes)}</span>
                <span style={statLabel}>MIN AU TOTAL</span>
              </div>
            </div>

            <TrainingStatusCard status={trainingStatus} />
            <ReadinessCard readiness={readiness} />

            {/* Charge d'entraînement hebdo */}
            <div style={chartCard}>
              <p style={sectionLabel}>CHARGE D'ENTRAÎNEMENT / SEMAINE</p>
              <WeeklyBarChart buckets={buckets} valueFn={(b) => loadByWeek[b.weeksAgo] ?? 0} color="var(--brand-1)" />
            </div>

            {/* Tonnage hebdo */}
            <div style={chartCard}>
              <p style={sectionLabel}>TONNAGE / SEMAINE ({weightUnitLabel(weightUnit).toUpperCase()})<InfoTip term="TONNAGE" /></p>
              <WeeklyBarChart buckets={buckets} valueFn={(b) => inUnit(b.tonnage, weightUnit)} color="#5560cc" />
            </div>

            {/* Volume par groupe musculaire */}
            <MuscleGroupVolumeChart history={history} />

            {/* Séries effectives par muscle (synergistes comptés pour moitié) */}
            <EffectiveSetsChart history={history} />

            {/* Progression par exercice */}
            <ProgressionChart history={history} />

            {/* Historique */}
            <p style={{ ...sectionLabel, marginBottom: 10 }}>SÉANCES RÉCENTES</p>
            <div>
              {history.slice(0, 20).map((entry) => (
                <SessionRow key={entry.id} entry={entry} />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

const SessionRow: React.FC<{ entry: HistoryEntry }> = ({ entry }) => {
  const workout = getWorkout(entry.dayId);
  const customPrograms = useWorkoutStore((s) => s.customPrograms);
  const archivedPrograms = useWorkoutStore((s) => s.archivedPrograms);
  const weightUnit = useWorkoutStore((s) => s.weightUnit);
  const { accent, typeLabel } = getDayMeta(entry.dayId, [...customPrograms, ...archivedPrograms]);
  const durationMin = Math.round(entry.durationMs / 60000);
  const setsCompleted = Object.values(entry.exerciseProgress).flat().filter(isWorkingSet).length;

  return (
    <div style={sessionRow}>
      <div style={{
        width: 44, alignSelf: 'stretch', flexShrink: 0,
        background: `${accent}15`, borderRadius: 12,
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2,
      }}>
        <span style={{ color: ink(accent), fontSize: 9, fontWeight: 800, letterSpacing: 1 }}>{typeLabel}</span>
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <p style={{ color: 'var(--text-primary)', fontSize: 14, fontWeight: 700 }}>{workout?.name ?? DELETED_SESSION_NAME}</p>
          <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>{formatDate(entry.date)}</span>
        </div>
        <p style={{ color: 'var(--text-muted)', fontSize: 11, marginTop: 2 }}>
          {setsCompleted} série{setsCompleted > 1 ? 's' : ''} · {durationMin} min
          {entry.tonnage ? ` · ${formatWithUnit(entry.tonnage, weightUnit)}` : ''}
        </p>
        {entry.note && (
          <p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 3, fontStyle: 'italic', lineHeight: '15px' }}>
            « {entry.note} »
          </p>
        )}
      </div>
      {entry.rpe && (
        <div style={{
          width: 30, height: 30, borderRadius: 9, flexShrink: 0,
          background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <span style={{ color: 'var(--text-secondary)', fontSize: 12, fontWeight: 800 }}>{entry.rpe}</span>
        </div>
      )}
    </div>
  );
};

const axisLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 9, fontWeight: 700 };
const axisGridline: React.CSSProperties = { borderTop: '1px dashed var(--border-subtle)', width: '100%', height: 0 };
const unitToggleTrack: React.CSSProperties = {
  display: 'flex', gap: 2, background: 'var(--bg-elevated)', borderRadius: 8, padding: 2,
  border: '1px solid var(--border-strong)', flexShrink: 0,
};
const chartHeader: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 };
const unitToggleBtn: React.CSSProperties = {
  minHeight: 36, minWidth: 40, padding: '0 12px', borderRadius: 6, fontSize: 10, fontWeight: 700, cursor: 'pointer', transition: 'background 0.15s',
};
const container: React.CSSProperties = { height: '100dvh', overflowY: 'auto' };
const scroll: React.CSSProperties = { maxWidth: 480, margin: '0 auto', padding: '0 16px 40px' };
const headerRow: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 14,
  paddingTop: 'max(24px, env(safe-area-inset-top))', paddingBottom: 18,
  borderBottom: '1px solid var(--border-subtle)', marginBottom: 18,
};
const backBtn: React.CSSProperties = {
  // Fond et bordure viennent de .glass-icon (index.css) : ils changent selon
  // le thème, ce qu'un style inline ne sait pas faire.
  width: 36, height: 36, color: 'var(--text-muted)', cursor: 'pointer',
  flexShrink: 0,
};
const titleStyle: React.CSSProperties = { fontSize: 20, fontWeight: 800, color: 'var(--text-primary)', letterSpacing: -0.3 };
const subtitleStyle: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 12, marginTop: 2 };
const emptyCard: React.CSSProperties = {
  textAlign: 'center', padding: '48px 20px',
  background: 'var(--bg-surface)', borderRadius: 18, border: '1px solid var(--border)',
};
const statBlock: React.CSSProperties = {
  flex: 1, background: 'var(--bg-surface)', border: '1px solid var(--border)',
  borderRadius: 14, padding: '12px 6px',
  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
};
const statLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 0.5, textAlign: 'center' };
const statusCard: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 16, padding: 14, marginBottom: 16,
  border: '1px solid var(--border-mid)',
};
const miniStat: React.CSSProperties = { flex: 1, background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 12, padding: '10px 4px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 };
const miniValue: React.CSSProperties = { color: 'var(--text-primary)', fontSize: 16, fontWeight: 800 };
const chartCard: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 16, padding: 14, marginBottom: 12,
  border: '1px solid var(--border-mid)',
};
const sectionLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5, marginBottom: 10 };
const exerciseSelect: React.CSSProperties = {
  width: '100%', background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
  borderRadius: 10, padding: '8px 10px', color: 'var(--text-primary)', fontSize: 13,
  marginBottom: 10, fontFamily: 'inherit',
};
const sessionRow: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10,
  background: 'var(--bg-surface)', border: '1px solid var(--border)',
  borderRadius: 14, padding: '8px 10px 8px 8px', marginBottom: 6,
};

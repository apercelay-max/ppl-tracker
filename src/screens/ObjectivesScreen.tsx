import { formatWithUnit } from '../utils/weight';
import React, { useState } from 'react';
import { useWorkoutStore } from '../store/workoutStore';
import { getMuscleGroupsStatus, getMuscleRecoveryStatus, getRecoveryRegionStatus, getMaxWeightEver, getAllExercises, getBodyIntensityFromHistory } from '../utils/training';
import type { BodyRegionKey } from '../utils/training';
import { BodyDiagram } from '../components/BodyDiagram';
import { EmptyState } from '../components/EmptyState';
import { IconActivity, IconArrowLeft, IconDumbbell, IconMedal, IconTarget, IconTrophy } from '../components/Icons';
import { GlassIcon } from '../components/GlassIcon';
import { useScreenClass } from '../hooks/useScreenClass';

// Texte coloré : --ink fonce la teinte en thème clair, où l'orange et le vert vifs se lisent mal.
const ink = (c: string): string => `color-mix(in srgb, ${c} var(--ink, 100%), #000)`;

interface ObjectivesScreenProps { onBack: () => void; }

// Au-delà de ce seuil (en jours), un groupe musculaire est considéré
// "en retard" — même logique que l'alerte sur l'accueil (voir HomeScreen.tsx).
const MUSCLE_ALERT_THRESHOLD_DAYS = 9;

// Deuxième fenêtre pour le schéma corporel : la vue « 30 derniers jours » que
// proposent les autres apps (la Body Heatmap de Hevy). Sur 9 jours on voit ce
// qu'on vient de faire, sur 30 on voit les muscles qu'on néglige vraiment.
const BODY_WINDOWS = [MUSCLE_ALERT_THRESHOLD_DAYS, 30];

export const ObjectivesScreen: React.FC<ObjectivesScreenProps> = ({ onBack }) => {
const screenClass = useScreenClass();
  const history = useWorkoutStore((s) => s.history);
  const weeklySessionGoal = useWorkoutStore((s) => s.weeklySessionGoal);
  const weightUnit = useWorkoutStore((s) => s.weightUnit);
  const [bodyWindowDays, setBodyWindowDays] = useState<number>(MUSCLE_ALERT_THRESHOLD_DAYS);

  const now = Date.now();
  // Même fenêtre que les pastilles des 7 jours (aujourd'hui + les 6 jours
  // calendaires d'avant, depuis minuit) : avec « 7 × 24 h avant maintenant »,
  // une séance d'il y a 7 jours comptait sans avoir de pastille.
  const weekStart = new Date(); weekStart.setHours(0, 0, 0, 0); weekStart.setDate(weekStart.getDate() - 6);
  const sessionsThisWeek = history.filter((e) => e.date >= weekStart.getTime()).length;
  const pct = Math.min(1, sessionsThisWeek / weeklySessionGoal);
  const r = 30;
  const circumference = 2 * Math.PI * r;
  const goalReached = sessionsThisWeek >= weeklySessionGoal;

  const muscleStatuses = history.length > 0
    ? getMuscleGroupsStatus(history).sort((a, b) => (b.daysSince ?? 999) - (a.daysSince ?? 999))
    : [];

  // Récupération : seulement les groupes déjà travaillés au moins une fois,
  // triés des moins récupérés (le plus d'heures restantes) aux plus récupérés.
  const recoveryStatuses = history.length > 0
    ? getMuscleRecoveryStatus(history)
        .filter((s) => s.hoursSince !== null)
        .sort((a, b) => b.hoursRemaining - a.hoursRemaining)
    : [];

  // Couleurs du schéma corps pour le mode récupération : rouge (encore en
  // récup, plus foncé = plus loin d'être prêt) → vert (récupéré).
  const recoveryRegionStatus = getRecoveryRegionStatus(history);
  const recoveryFillOverride: Partial<Record<BodyRegionKey, string>> = {};
  for (const [region, status] of Object.entries(recoveryRegionStatus)) {
    if (!status) continue;
    recoveryFillOverride[region as BodyRegionKey] = status.recovered
      ? 'rgba(76, 175, 80, 0.75)'
      : `rgba(245, 85, 85, ${(0.35 + 0.45 * (1 - status.pct)).toFixed(2)})`;
  }
  const hasRecoveryRegions = Object.keys(recoveryRegionStatus).length > 0;

  const records = getAllExercises(history)
    .map((ex) => ({ ...ex, max: getMaxWeightEver(history, ex.id) }))
    .filter((r) => r.max > 0)
    .sort((a, b) => b.max - a.max)
    .slice(0, 8);

  const bodyIntensity = getBodyIntensityFromHistory(history, bodyWindowDays);
  const hasBodyData = Object.keys(bodyIntensity).length > 0;

  return (
    <div className={screenClass} style={container}>
      <div style={scroll}>

        <div style={headerRow}>
          <button onClick={onBack} className="glass-icon" style={backBtn} aria-label="Retour"><IconArrowLeft size={17} /></button>
          <GlassIcon size={38} accent><IconTarget size={19} /></GlassIcon>
          <div>
            <h1 style={title}>Objectifs</h1>
            <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 2 }}>Ce que tu vises, où t'en es</p>
          </div>
        </div>

        {/* Objectif hebdo */}
        <p style={sectionLabel}>OBJECTIF HEBDO</p>
        <div style={card}>
          <svg width="72" height="72" viewBox="0 0 72 72" style={{ transform: 'rotate(-90deg)', flexShrink: 0 }}>
            <circle cx="36" cy="36" r={r} fill="none" stroke="var(--bg-elevated)" strokeWidth="8" />
            <circle
              cx="36" cy="36" r={r} fill="none"
              stroke={goalReached ? '#4CAF50' : 'var(--brand-1)'}
              strokeWidth="8" strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - pct)}
              style={{ transition: 'stroke-dashoffset 0.3s' }}
            />
          </svg>
          <div>
            <p style={{ color: 'var(--text-secondary)', fontSize: 16, fontWeight: 800 }}>
              {sessionsThisWeek} / {weeklySessionGoal} <span style={{ fontWeight: 500, color: 'var(--text-muted)', fontSize: 12 }}>séances cette semaine</span>
            </p>
            <p style={{ color: goalReached ? ink('#4CAF50') : 'var(--text-dim)', fontSize: 12, marginTop: 3 }}>
              {goalReached ? 'Objectif atteint 💪' : `Encore ${weeklySessionGoal - sessionsThisWeek} pour l'objectif`}
            </p>
          </div>
        </div>

        {/* Groupes musculaires */}
        <p style={sectionLabel}>GROUPES MUSCULAIRES</p>
        <div style={card}>
          {muscleStatuses.length === 0 ? (
            <EmptyState
              icon={<IconDumbbell size={22} />}
              text={history.length === 0
                ? 'Pas encore de séance enregistrée — reviens ici après ta première séance.'
                : "Tes exercices n'ont pas de muscle reconnu."}
            />
          ) : (
            <div style={{ ...cardColumn, gap: 8 }}>
              {muscleStatuses.map((s) => {
                const late = s.daysSince === null || s.daysSince > MUSCLE_ALERT_THRESHOLD_DAYS;
                const color = s.daysSince === null ? '#f55555' : late ? '#f5a623' : '#4CAF50';
                return (
                  <div key={s.group} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                    <span style={{ color: 'var(--text-secondary)', fontSize: 13, minWidth: 0 }}>{s.group}</span>
                    <span style={{ color: ink(color), fontSize: 12, fontWeight: 700, flexShrink: 0 }}>
                      {s.daysSince === null ? 'jamais travaillé' : s.daysSince === 0 ? "aujourd'hui" : s.daysSince === 1 ? 'hier' : `${s.daysSince} j`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Récupération — temps restant avant que chaque muscle soit prêt */}
        {recoveryStatuses.length > 0 && (
          <>
            <p style={sectionLabel}>RÉCUPÉRATION</p>
            <div style={{ ...card, alignItems: 'stretch', flexDirection: 'column', gap: 12 }}>
              {hasRecoveryRegions && (
                <div style={{ width: '100%' }}>
                  <BodyDiagram intensity={{}} fillOverride={recoveryFillOverride} />
                  <div style={legendRow}>
                    <span style={{ ...legendDot, background: 'var(--bg-elevated)' }} />
                    <span style={legendLabel}>pas de données</span>
                    <span style={{ ...legendDot, background: 'rgba(245, 85, 85, 0.7)' }} />
                    <span style={legendLabel}>en récupération</span>
                    <span style={{ ...legendDot, background: 'rgba(76, 175, 80, 0.75)' }} />
                    <span style={legendLabel}>récupéré</span>
                  </div>
                </div>
              )}
              {recoveryStatuses.map((s) => {
                const pct = Math.min(1, Math.max(0, 1 - s.hoursRemaining / s.recoveryHours));
                const color = s.recovered ? '#4CAF50' : s.hoursRemaining <= s.recoveryHours * 0.25 ? '#f5a623' : '#f55555';
                return (
                  <div key={s.group}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                      <span style={{ color: 'var(--text-secondary)', fontSize: 13 }}>{s.group}</span>
                      <span style={{ color: ink(color), fontSize: 12, fontWeight: 700 }}>
                        {s.recovered ? 'Récupéré ✅' : s.hoursRemaining >= 24 ? `encore ${String(Math.round(s.hoursRemaining / 24 * 10) / 10).replace('.', ',')} j` : `encore ${s.hoursRemaining} h`}
                      </span>
                    </div>
                    <div style={recoveryTrack}>
                      <div style={{ ...recoveryFill, width: `${pct * 100}%`, background: color }} />
                    </div>
                  </div>
                );
              })}
              <p style={{ color: 'var(--text-dim)', fontSize: 10, marginTop: 2, lineHeight: '14px' }}>
                Estimation basée sur des temps de récupération standards par muscle, pas une mesure médicale.
              </p>
            </div>
          </>
        )}

        {/* Corps — schéma des muscles travaillés récemment */}
        <p style={sectionLabel}>CORPS</p>
        <div style={bodyWindowRow}>
          {BODY_WINDOWS.map((d) => (
            <button
              key={d}
              aria-pressed={bodyWindowDays === d}
              onClick={() => setBodyWindowDays(d)}
              style={{
                ...bodyWindowBtn,
                background: bodyWindowDays === d ? 'var(--brand-1)' : 'transparent',
                color: bodyWindowDays === d ? '#fff' : 'var(--text-muted)',
              }}
            >
              {d} jours
            </button>
          ))}
        </div>
        <div style={card}>
          {hasBodyData ? (
            <div style={{ width: '100%' }}>
              <BodyDiagram intensity={bodyIntensity} />
              <div style={legendRow}>
                <span style={{ ...legendDot, background: 'var(--bg-elevated)' }} />
                <span style={legendLabel}>pas travaillé</span>
                <span style={{ ...legendDot, background: 'rgba(var(--brand-1-rgb), 0.45)' }} />
                <span style={legendLabel}>un peu</span>
                <span style={{ ...legendDot, background: 'rgba(var(--brand-1-rgb), 0.9)' }} />
                <span style={legendLabel}>beaucoup</span>
              </div>
            </div>
          ) : (
            <EmptyState
              icon={<IconActivity size={22} />}
              text="Pas encore de séance récente — fais une séance et reviens voir quels muscles s'allument ici."
            />
          )}
        </div>

        {/* Records personnels */}
        <p style={sectionLabel}>RECORDS PERSONNELS</p>
        <div style={card}>
          {records.length === 0 ? (
            <EmptyState
              icon={<IconTrophy size={22} />}
              text="Aucun record pour l'instant — les charges chiffrées de tes séances apparaîtront ici."
            />
          ) : (
            <div style={{ ...cardColumn, gap: 10 }}>
              {records.map((rec, i) => (
                <div key={rec.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ display: 'inline-flex', width: 20, justifyContent: 'center', color: i === 0 ? '#e8a020' : i < 3 ? 'var(--text-muted)' : 'var(--text-dim)' }}>
                    {i === 0 ? <IconTrophy size={15} /> : i < 3 ? <IconMedal size={15} /> : <IconDumbbell size={14} />}
                  </span>
                  <span style={{ color: 'var(--text-secondary)', fontSize: 13, flex: 1 }}>{rec.name}</span>
                  <span style={{ color: 'var(--brand-1)', fontSize: 14, fontWeight: 800 }}>{formatWithUnit(rec.max, weightUnit)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

      </div>
    </div>
  );
};

const container: React.CSSProperties = { height: '100dvh', overflowY: 'auto' };
const scroll: React.CSSProperties = { maxWidth: 480, margin: '0 auto', padding: '0 16px 100px' };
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
  display: 'flex', alignItems: 'center', gap: 14,
  background: 'var(--bg-card)', borderRadius: 14, padding: 16,
  border: '1px solid var(--border-mid)',
};
// La carte est en ligne (flex) : sans largeur, la liste se resserre et les valeurs flottent au milieu.
const cardColumn: React.CSSProperties = { display: 'flex', flexDirection: 'column', width: '100%' };
const bodyWindowRow: React.CSSProperties = {
  display: 'flex', gap: 4, padding: 3, marginBottom: 10,
  background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 999,
};
const bodyWindowBtn: React.CSSProperties = {
  flex: 1, border: 'none', borderRadius: 999, padding: '7px 0', minHeight: 36,
  fontSize: 12, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
};
const legendRow: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
  marginTop: 14, justifyContent: 'center',
};
const legendDot: React.CSSProperties = { width: 10, height: 10, borderRadius: 5 };
const legendLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 11, marginRight: 8 };
const recoveryTrack: React.CSSProperties = {
  width: '100%', height: 6, borderRadius: 3, background: 'var(--bg-elevated)', overflow: 'hidden',
};
const recoveryFill: React.CSSProperties = { height: '100%', borderRadius: 3, transition: 'width 0.3s' };

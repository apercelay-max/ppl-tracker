import React, { useState, useEffect } from 'react';
import { IconAlert, IconClock, IconFlame, IconHeart } from './Icons';
import { useSessionChrono } from '../hooks/useSessionChrono';
import { useHeartRate } from '../hooks/useHeartRate';
import { useWorkoutStore } from '../store/workoutStore';

interface Props { dayId: string; startTime: number; }

// Calories cumulées seconde par seconde : appliquer la FC de l'instant à toute la
// durée les faisait s'effondrer dès que le cœur ralentissait.
let burn = { dayId: '', elapsed: 0, kcal: 0 };

export const useSessionCalories = (dayId: string, startTime: number, pausedAt: number | null): number => {
  const { elapsed } = useSessionChrono(startTime, pausedAt);
  const { hr } = useHeartRate();
  const caloriesPerHour = useWorkoutStore((s) => s.caloriesPerHour);
  // Nouvelle séance (ou durée qui repart en arrière) : on remet à zéro.
  if (burn.dayId !== dayId || elapsed < burn.elapsed - 5000) burn = { dayId, elapsed: 0, kcal: 0 };
  const delta = elapsed - burn.elapsed;
  if (delta > 0) {
    // Après un trou (appli fermée), la FC d'alors est inconnue : débit moyen.
    const perMin = delta < 5000 && hr && hr > 50 ? Math.max(0, 0.074 * hr - 6.5) : caloriesPerHour / 60;
    burn = { dayId, elapsed, kcal: burn.kcal + (perMin * delta) / 60000 };
  }
  return Math.round(burn.kcal);
};

const clock = (): string => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// Colonne latérale des grands écrans. Sur téléphone, la durée est dans l'en-tête
// et le cardio dans l'onglet Stats.
export const StatsPanel: React.FC<Props> = ({ dayId, startTime }) => {
  const sessionPausedAt = useWorkoutStore((s) => s.sessionPausedAt);
  const { formatted: chrono } = useSessionChrono(startTime, sessionPausedAt);
  const { hr, status, connect, disconnect, isSupported, error } = useHeartRate();
  const caloriesPerHour = useWorkoutStore((s) => s.caloriesPerHour);
  const [time, setTime] = useState(clock);

  useEffect(() => {
    const id = setInterval(() => setTime(clock()), 15000);
    return () => clearInterval(id);
  }, []);

  const cal = useSessionCalories(dayId, startTime, sessionPausedAt);
  const connected = status === 'connected';
  const connecting = status === 'connecting';
  const hrColor = hr ? (hr > 170 ? '#f44336' : hr > 145 ? '#ff9800' : '#ff6b6b') : 'var(--text-muted)';

  return (
    <div style={sidePanel}>
      <Block label="DURÉE">
        <p style={{ ...bigNum, color: '#4CAF50' }}>{chrono}</p>
      </Block>

      <Block label="HEURE">
        <p style={bigNum}>{time}</p>
      </Block>

      <Block label="FRÉQUENCE CARDIAQUE">
        {connected ? (
          <>
            <p style={{ ...bigNum, color: hrColor, marginBottom: 10 }}>
              {hr ?? '–'} <span style={{ fontSize: 14, color: 'var(--text-muted)' }}>bpm</span>
            </p>
            <button style={smallBtn} onClick={disconnect}>Déconnecter</button>
          </>
        ) : (
          <>
            <p style={{ fontSize: 20, color: 'var(--text-dim)', fontWeight: 200, marginBottom: 10 }}>
              {connecting ? 'Connexion…' : '–'}
            </p>
            <button
              style={{
                ...smallBtn,
                ...(isSupported ? {} : { opacity: 0.35, cursor: 'not-allowed' }),
              }}
              onClick={isSupported ? connect : undefined}
              disabled={connecting || !isSupported}
            >
              {!isSupported ? (
                <><span style={{ display: 'inline-flex', verticalAlign: '-2px', marginRight: 5 }}><IconAlert size={12} /></span>iOS non supporté</>
              ) : connecting ? 'Connexion…' : (
                <><span style={{ display: 'inline-flex', verticalAlign: '-2px', marginRight: 5 }}><IconHeart size={12} /></span>Connecter la ceinture</>
              )}
            </button>
            {error && <p style={{ color: '#f66', fontSize: 11, marginTop: 6 }}>{error}</p>}
          </>
        )}
      </Block>

      <Block label="CALORIES">
        <p style={bigNum}>
          {cal} <span style={{ fontSize: 14, color: 'var(--text-muted)' }}>kcal</span>
        </p>
        <p style={{ color: 'var(--text-micro)', fontSize: 10, marginTop: 4 }}>
          {hr ? 'basé sur FC' : `estimation ~${caloriesPerHour} kcal/h`}
        </p>
      </Block>
    </div>
  );
};

const Block = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div style={{ marginBottom: 28 }}>
    <p style={lbl}>{label}</p>
    {children}
  </div>
);

const sidePanel: React.CSSProperties = {
  width: 200, flexShrink: 0,
  background: 'var(--bg-surface)', borderLeft: '1px solid var(--border-subtle)',
  padding: '16px 18px 20px',
  overflowY: 'auto', display: 'flex', flexDirection: 'column',
};
const lbl: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 9, fontWeight: 700, letterSpacing: 2, marginBottom: 8 };
const bigNum: React.CSSProperties = {
  fontSize: 30, fontWeight: 200, color: 'var(--text-secondary)',
  fontVariantNumeric: 'tabular-nums', letterSpacing: -1, lineHeight: 1,
};
const smallBtn: React.CSSProperties = {
  background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 10,
  padding: '8px 12px', color: 'var(--text-muted)', fontSize: 11, cursor: 'pointer', width: '100%',
};

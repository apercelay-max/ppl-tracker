import React, { useState, useEffect } from 'react';
import { IconAlert, IconClock, IconFlame, IconHeart } from './Icons';
import { useSessionChrono } from '../hooks/useSessionChrono';
import { useHeartRate } from '../hooks/useHeartRate';
import { useWorkoutStore } from '../store/workoutStore';
import { t } from '../i18n';

interface Props { startTime: number; compact?: boolean; }

const estCal = (ms: number, hr: number | null, caloriesPerHour: number): number => {
  const min = ms / 60000;
  if (hr && hr > 50) return Math.max(0, Math.round((0.074 * hr - 6.5) * min));
  return Math.round((caloriesPerHour / 60) * min);
};

const clock = (): string => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export const StatsPanel: React.FC<Props> = ({ startTime, compact }) => {
  const sessionPausedAt = useWorkoutStore((s) => s.sessionPausedAt);
  const { elapsed, formatted: chrono } = useSessionChrono(startTime, sessionPausedAt);
  const { hr, status, connect, disconnect, isSupported, error } = useHeartRate();
  const caloriesPerHour = useWorkoutStore((s) => s.caloriesPerHour);
  const [time, setTime] = useState(clock);

  useEffect(() => {
    const id = setInterval(() => setTime(clock()), 15000);
    return () => clearInterval(id);
  }, []);

  const cal = estCal(elapsed, hr, caloriesPerHour);
  const connected = status === 'connected';
  const connecting = status === 'connecting';
  const hrColor = hr ? (hr > 170 ? '#f44336' : hr > 145 ? '#ff9800' : '#ff6b6b') : 'var(--text-muted)';

  if (compact) {
    return (
      <div style={bar}>
        <MiniStat icon={<IconClock size={14} />} value={chrono} color="#4CAF50" />
        <div style={sep} />
        <MiniStat icon={<IconClock size={14} />} value={time} />
        <div style={sep} />
        <div
          style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, cursor: isSupported ? 'pointer' : 'default' }}
          onClick={isSupported ? (connected ? disconnect : connect) : undefined}
        >
          <span style={{ display: 'inline-flex', color: connected ? hrColor : 'currentColor', opacity: isSupported ? 1 : 0.3 }}><IconHeart size={14} filled={connected} /></span>
          <span style={{ fontSize: 13, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: connected ? hrColor : isSupported ? 'var(--text-muted)' : 'var(--text-dim)' }}>
            {connecting ? '…' : hr ? `${hr}` : isSupported ? '–' : '—'}
          </span>
        </div>
        <div style={sep} />
        <MiniStat icon={<IconFlame size={14} />} value={`${cal}`} />
      </div>
    );
  }

  return (
    <div style={sidePanel}>
      <Block label={t("DURÉE")}>
        <p style={{ ...bigNum, color: '#4CAF50' }}>{chrono}</p>
      </Block>

      <Block label={t("HEURE")}>
        <p style={bigNum}>{time}</p>
      </Block>

      <Block label={t("FRÉQUENCE CARDIAQUE")}>
        {connected ? (
          <>
            <p style={{ ...bigNum, color: hrColor, marginBottom: 10 }}>
              {hr ?? '–'} <span style={{ fontSize: 14, color: 'var(--text-muted)' }}>bpm</span>
            </p>
            <button style={smallBtn} onClick={disconnect}>{t('Déconnecter')}</button>
          </>
        ) : (
          <>
            <p style={{ fontSize: 20, color: 'var(--text-dim)', fontWeight: 200, marginBottom: 10 }}>
              {connecting ? t('Connexion…') : '–'}
            </p>
            <button
              style={{
                ...smallBtn,
                ...(isSupported
                  ? { color: '#4CAF50', borderColor: '#1a3a1a', background: '#0a150a' }
                  : { opacity: 0.35, cursor: 'not-allowed' }),
              }}
              onClick={isSupported ? connect : undefined}
              disabled={connecting || !isSupported}
            >
              {!isSupported ? (
                <><span style={{ display: 'inline-flex', verticalAlign: '-2px', marginRight: 5 }}><IconAlert size={12} /></span>{t('iOS non supporté')}</>
              ) : connecting ? t('Connexion…') : (
                <><span style={{ display: 'inline-flex', verticalAlign: '-2px', marginRight: 5 }}><IconHeart size={12} /></span>{t('Connecter la ceinture')}</>
              )}
            </button>
            {error && <p style={{ color: '#f66', fontSize: 11, marginTop: 6 }}>{error}</p>}
          </>
        )}
      </Block>

      <Block label={t("CALORIES")}>
        <p style={bigNum}>
          {cal} <span style={{ fontSize: 14, color: 'var(--text-muted)' }}>kcal</span>
        </p>
        <p style={{ color: 'var(--text-micro)', fontSize: 10, marginTop: 4 }}>
          {hr ? t('basé sur FC') : t('estimation ~{n} kcal/h', { n: caloriesPerHour })}
        </p>
      </Block>
    </div>
  );
};

const MiniStat = ({ icon, value, color = 'var(--text-secondary)' }: { icon: React.ReactNode; value: string; color?: string }) => (
  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
    <span style={{ display: 'inline-flex', lineHeight: 1, color: 'var(--text-muted)' }}>{icon}</span>
    <span style={{ fontSize: 13, fontWeight: 700, color, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
  </div>
);

const Block = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div style={{ marginBottom: 28 }}>
    <p style={lbl}>{label}</p>
    {children}
  </div>
);

const bar: React.CSSProperties = {
  display: 'flex', justifyContent: 'space-evenly', alignItems: 'center',
  padding: '10px 8px',
  paddingBottom: 'max(10px, env(safe-area-inset-bottom))',
  background: 'var(--bg-surface)', borderTop: '1px solid var(--border-subtle)',
  flexShrink: 0,
};
const sep: React.CSSProperties = { width: 1, height: 28, background: 'var(--border)', flexShrink: 0 };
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

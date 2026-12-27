import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkoutStore } from '../store/workoutStore';
import { useBikeSensor } from '../hooks/useBikeSensor';
import { useHeartRate } from '../hooks/useHeartRate';
import { useGpsTrack } from '../hooks/useGpsTrack';
import type { CardioActivityType, CardioStats } from '../data/types';
import { IconArrowLeft, IconBike, IconCheck, IconWalk, IconRun } from '../components/Icons';
import { GlassIcon } from '../components/GlassIcon';
import { useScreenClass } from '../hooks/useScreenClass';

/**
 * Écran d'activité cardio en direct. Même squelette pour les trois modes
 * (chrono, pause, mesures, enregistrement) ; seule la source des mesures
 * change :
 *  - vélo : Bluetooth, absent de Safari iPhone ;
 *  - marche et course : GPS, qui lui fonctionne sur iPhone.
 */
interface ActivityScreenProps { mode: CardioActivityType; onBack: () => void; }

const MODES: Record<string, { title: string; Icon: React.FC<{ size?: number }>; sub: string }> = {
  velo: { title: 'Mode vélo', Icon: IconBike, sub: 'Puissance et cadence du vélo' },
  marche: { title: 'Mode marche', Icon: IconWalk, sub: 'Distance et allure au GPS' },
  course: { title: 'Mode course', Icon: IconRun, sub: 'Distance et allure au GPS' },
  autre: { title: 'Séance cardio', Icon: IconRun, sub: 'Chrono simple' },
};

/** Allure course : 312 s/km → « 5:12 /km ». */
const fmtPace = (secPerKm: number | null): string => {
  if (!secPerKm || !isFinite(secPerKm)) return '—';
  const m = Math.floor(secPerKm / 60);
  const s = Math.round(secPerKm % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

const fmtChrono = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

/** Accumulateur de moyennes : une somme et un compteur, rien de plus. */
interface Acc { sum: number; n: number; max: number }
const push = (a: Acc, v: number): Acc => ({ sum: a.sum + v, n: a.n + 1, max: Math.max(a.max, v) });
const avg = (a: Acc): number | undefined => (a.n ? Math.round(a.sum / a.n) : undefined);
const EMPTY_ACC: Acc = { sum: 0, n: 0, max: 0 };
const peak = (a: Acc, v: number | null | undefined): Acc => (v != null && v > a.max ? { ...a, max: v } : a);

/** Le vélo envoie des totaux depuis SON démarrage : on n'additionne que ce qui
 *  avance pendant que la sortie tourne. `last` = dernier total reçu. */
interface Counter { last: number | null; total: number; seen: boolean }
const EMPTY_COUNTER: Counter = { last: null, total: 0, seen: false };
const count = (c: Counter, v: number, running: boolean): Counter => ({
  last: v,
  // Un total qui redescend = vélo redémarré : on garde l'acquis et on repart de là.
  total: c.total + (running && c.last != null && v > c.last ? v - c.last : 0),
  seen: c.seen || running,
});
/** Au-delà, la valeur du vélo n'est pas crédible : on revient à l'estimation. */
const MAX_KCAL_PER_MIN = 30;

/** Garde l'écran allumé pendant la sortie : verrouillé, le téléphone suspend la
 *  page et le GPS s'arrête. Verrou propre à cet écran, pour ne jamais relâcher
 *  celui d'une séance de musculation. */
const useKeepScreenOn = (active: boolean) => {
  useEffect(() => {
    const wakeLock = (navigator as any).wakeLock;
    if (!active || !wakeLock) return;
    let sentinel: any = null;
    let cancelled = false;
    const request = async () => {
      if (document.hidden || (sentinel && !sentinel.released)) return;
      try {
        const s = await wakeLock.request('screen');
        if (cancelled) s.release();
        else sentinel = s;
      } catch { /* refusé (batterie faible...) : la sortie continue */ }
    };
    request();
    // Le navigateur relâche le verrou en arrière-plan : on le reprend au retour.
    document.addEventListener('visibilitychange', request);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', request);
      sentinel?.release();
    };
  }, [active]);
};

export const ActivityScreen: React.FC<ActivityScreenProps> = ({ mode, onBack }) => {
const screenClass = useScreenClass();
  const meta = MODES[mode] ?? MODES.autre;
  const usesGps = mode === 'marche' || mode === 'course';
  const addCardioEntry = useWorkoutStore((s) => s.addCardioEntry);
  const kcalPerHour = useWorkoutStore((s) => s.cardioKcalPerHour[mode]);
  const hapticsEnabled = useWorkoutStore((s) => s.hapticsEnabled);
  const wakeLockEnabled = useWorkoutStore((s) => s.wakeLockEnabled);

  const bike = useBikeSensor();
  const gps = useGpsTrack();
  const heart = useHeartRate();

  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [saved, setSaved] = useState(false);

  // Moyennes cumulées pendant la séance. Dans une ref plutôt qu'un state :
  // elles changent à chaque trame BLE (plusieurs fois par seconde) et n'ont
  // pas besoin de redessiner l'écran — seul le chrono le fait, une fois/s.
  const acc = useRef({ power: EMPTY_ACC, cadence: EMPTY_ACC, speed: EMPTY_ACC, hr: EMPTY_ACC });
  const bikeDistance = useRef<Counter>(EMPTY_COUNTER);
  const bikeKcal = useRef<Counter>(EMPTY_COUNTER);
  // Sert seulement à redessiner quand un compteur du vélo avance (ref seule sinon).
  const [, setCountersTick] = useState(0);

  const running = startedAt !== null && pausedAt === null;
  useKeepScreenOn(wakeLockEnabled && startedAt !== null);

  // Chrono
  useEffect(() => {
    if (startedAt === null) return;
    const tick = () => setElapsed((pausedAt ?? Date.now()) - startedAt);
    tick();
    if (pausedAt !== null) return;
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [startedAt, pausedAt]);

  // En marche/course, distance et vitesse viennent du GPS ; la puissance et la
  // cadence n'existent pas, leurs tuiles restent donc vides.
  const r = usesGps
    ? { ...bike.reading, speed: gps.reading.speedKmh }
    : bike.reading;
  const hr = heart.hr ?? r.hr;

  // Distance et calories du vélo : suivies même avant le départ et en pause,
  // pour savoir d'où repartir.
  useEffect(() => {
    const { distanceKm, calories } = bike.reading;
    if (distanceKm != null) bikeDistance.current = count(bikeDistance.current, distanceKm, running);
    if (calories != null) bikeKcal.current = count(bikeKcal.current, calories, running);
    setCountersTick((n) => n + 1);
  }, [running, bike.reading.distanceKm, bike.reading.calories]);

  // Maximums : à chaque trame. Une pause ne compte pas.
  const latest = useRef({ power: r.power, cadence: r.cadence, speed: r.speed, hr });
  latest.current = { power: r.power, cadence: r.cadence, speed: r.speed, hr };
  useEffect(() => {
    if (!running) return;
    const a = acc.current;
    a.power = peak(a.power, r.power);
    a.cadence = peak(a.cadence, r.cadence);
    a.hr = peak(a.hr, hr);
  }, [running, r.power, r.cadence, hr]);

  // Moyennes : un relevé par seconde. Compter les seuls changements de valeur
  // donnait un poids énorme aux variations et presque aucun aux valeurs stables.
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const a = acc.current;
      const v = latest.current;
      for (const k of ['power', 'cadence', 'speed', 'hr'] as const) {
        const x = v[k];
        if (x != null && x > 0) a[k] = push(a[k], x);
      }
    }, 1000);
    return () => clearInterval(id);
  }, [running]);

  const durationMin = Math.max(1, Math.round(elapsed / 60000));
  const measuredKcal = bikeKcal.current.total > 0
    && bikeKcal.current.total <= MAX_KCAL_PER_MIN * Math.max(1, elapsed / 60000)
    ? bikeKcal.current.total : undefined;
  const estCalories = measuredKcal ?? Math.round((kcalPerHour / 60) * (elapsed / 60000));
  const distanceKm = usesGps
    ? (gps.reading.distanceKm || null)
    : (startedAt !== null && bikeDistance.current.seen ? Math.round(bikeDistance.current.total * 100) / 100 : null);

  const start = () => {
    setStartedAt(Date.now());
    setPausedAt(null);
    setSaved(false);
    acc.current = { power: EMPTY_ACC, cadence: EMPTY_ACC, speed: EMPTY_ACC, hr: EMPTY_ACC };
    // On garde `last` : ce qui a été pédalé avant « Commencer » ne compte pas.
    bikeDistance.current = { ...bikeDistance.current, total: 0, seen: false };
    bikeKcal.current = { ...bikeKcal.current, total: 0, seen: false };
    if (usesGps) { gps.reset(); gps.start(); }
    if (hapticsEnabled && navigator.vibrate) navigator.vibrate(20);
  };

  const togglePause = () => {
    if (startedAt === null) return;
    if (pausedAt !== null) {
      // Même principe que la pause de séance : on décale le départ de la durée
      // de la pause, le chrono repart donc d'où il s'était arrêté.
      setStartedAt(startedAt + (Date.now() - pausedAt));
      setPausedAt(null);
      if (usesGps) gps.setPaused(false);
    } else {
      setPausedAt(Date.now());
      if (usesGps) gps.setPaused(true);
    }
  };

  const finish = () => {
    if (startedAt === null) return;
    if (elapsed < 60000) {
      const ok = window.confirm('Moins d\'une minute — enregistrer quand même cette sortie ?');
      if (!ok) return;
    }
    const a = acc.current;
    // D'après ce qui a été reçu, pas d'après l'état final : un capteur coupé en
    // fin de sortie a quand même mesuré.
    const fromBike = !!(a.power.max || a.cadence.max || a.speed.max || bikeDistance.current.seen || measuredKcal);
    const stats: CardioStats = {
      avgPower: avg(a.power),
      maxPower: a.power.max || undefined,
      avgCadence: avg(a.cadence),
      maxCadence: a.cadence.max || undefined,
      // Au GPS : distance ÷ temps, plus juste qu'une moyenne des vitesses lissées.
      avgSpeed: usesGps
        ? (distanceKm && elapsed > 0 ? Math.round((distanceKm / (elapsed / 3600000)) * 100) / 100 : undefined)
        : avg(a.speed),
      distanceKm: distanceKm || undefined,
      avgHr: avg(a.hr),
      maxHr: a.hr.max || undefined,
      source: usesGps ? (distanceKm ? 'gps' : 'manuel') : fromBike ? 'bluetooth' : 'manuel',
      deviceName: usesGps ? undefined : (bike.deviceName ?? undefined),
    };
    addCardioEntry(mode, durationMin, undefined, stats, measuredKcal);
    setSaved(true);
    bike.disconnect();
    gps.stop();
    heart.disconnect();
    onBack();
  };

  // La flèche ne doit pas jeter une sortie en cours d'un simple appui malheureux.
  const handleBack = () => {
    if (startedAt !== null && !saved && !window.confirm('Abandonner cette sortie en cours ? Rien ne sera enregistré.')) return;
    onBack();
  };

  const connectLabel = useMemo(() => {
    if (bike.status === 'connected') return bike.deviceName ?? 'Vélo connecté';
    if (bike.status === 'connecting') return 'Connexion…';
    if (bike.status === 'unsupported') return 'Bluetooth indisponible';
    return 'Connecter le vélo';
  }, [bike.status, bike.deviceName]);

  return (
    <div className={screenClass} style={container}>
      <div style={scroll}>

        <div style={headerRow}>
          <button onClick={handleBack} className="glass-icon" style={backBtn} aria-label="Retour"><IconArrowLeft size={17} /></button>
          <GlassIcon size={38} accent><meta.Icon size={19} /></GlassIcon>
          <div>
            <h1 style={title}>{meta.title}</h1>
            <p style={subtitle}>
              {startedAt === null ? 'Prêt à partir' : running ? 'En cours' : 'En pause'}
            </p>
          </div>
        </div>

        {/* ── Connexions ── */}
        <div className="glass-card" style={card}>
          <p style={cardLabel}>Capteurs</p>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            {usesGps ? (
              gps.status === 'denied' ? (
                <button onClick={gps.start} style={{ ...connectBtn, color: '#e08a30' }}>
                  Position refusée · Réessayer
                </button>
              ) : (
              <span
                style={{
                  ...connectBtn,
                  textAlign: 'center',
                  borderColor: gps.status === 'tracking' ? 'rgba(63,178,122,0.5)' : 'var(--border-strong)',
                  color: gps.status === 'tracking' ? '#3fb27a' : 'var(--text-secondary)',
                }}
              >
                {gps.status === 'tracking'
                  ? `GPS actif${gps.reading.accuracyM != null ? ` · ±${gps.reading.accuracyM} m` : ''}`
                  : gps.status === 'requesting' ? 'Recherche du signal…'
                  : gps.status === 'unsupported' ? 'GPS indisponible'
                  : 'GPS au départ'}
              </span>
              )
            ) : (
            <button
              onClick={bike.status === 'connected' ? bike.disconnect : bike.connect}
              disabled={bike.status === 'unsupported' || bike.status === 'connecting'}
              style={{
                ...connectBtn,
                borderColor: bike.status === 'connected' ? 'rgba(63,178,122,0.5)' : 'var(--border-strong)',
                color: bike.status === 'connected' ? '#3fb27a' : 'var(--text-secondary)',
                opacity: bike.status === 'unsupported' ? 0.5 : 1,
              }}
            >
              {connectLabel}
            </button>
            )}
            <button
              onClick={heart.status === 'connected' ? heart.disconnect : heart.connect}
              disabled={!heart.isSupported || heart.status === 'connecting'}
              style={{
                ...connectBtn,
                flex: '0 0 auto',
                minWidth: 92,
                borderColor: heart.status === 'connected' ? 'rgba(224,48,48,0.5)' : 'var(--border-strong)',
                color: heart.status === 'connected' ? 'var(--brand-1)' : 'var(--text-secondary)',
                opacity: heart.isSupported ? 1 : 0.5,
              }}
            >
              {heart.status === 'connected' ? (<><span style={{ display: 'inline-flex', verticalAlign: '-2px', marginRight: 4 }}><IconCheck size={12} /></span>Ceinture</>) : heart.status === 'connecting' ? 'Connexion…' : 'Ceinture'}
            </button>
          </div>

          {usesGps && gps.status === 'idle' && (
            <p style={note}>
              La position s'active au départ, pas avant : inutile de faire tourner le GPS pendant que
              tu lis cet écran. Contrairement au Bluetooth, elle fonctionne sur iPhone.
            </p>
          )}
          {usesGps && (
            <p style={note}>
              {wakeLockEnabled
                ? "Garde l'appli ouverte et l'écran allumé, sinon le GPS s'arrête."
                : "Active « Garder l'écran allumé » dans les Réglages : écran éteint, le GPS s'arrête."}
            </p>
          )}
          {usesGps && gps.error && <p style={{ ...note, color: '#e08a30' }}>{gps.error}</p>}
          {!usesGps && bike.status === 'unsupported' && (
            <p style={note}>
              Safari sur iPhone ne donne pas accès au Bluetooth aux sites web. Le chrono et
              l'enregistrement fonctionnent quand même — seules les mesures du vélo manquent.
              Sur Chrome (Android, Mac, PC), la connexion marche.
            </p>
          )}
          {bike.error && <p style={{ ...note, color: '#e08a30' }}>{bike.error}</p>}
          {heart.error && <p style={{ ...note, color: '#e08a30' }}>{heart.error}</p>}
        </div>

        {/* ── Chrono ── */}
        <div className="glass-card" style={{ ...card, textAlign: 'center' }}>
          <p style={cardLabel}>Durée</p>
          <p style={chrono} className="tabular">{fmtChrono(elapsed)}</p>
          <p style={{ ...note, marginTop: 2 }}>
            {estCalories} kcal
            {measuredKcal != null ? ' (mesurées par le vélo)' : ' (estimées)'}
          </p>
        </div>

        {/* ── Les chiffres ── */}
        <div style={statsGrid}>
          {usesGps ? (
            <>
              <Stat label="Distance" value={distanceKm} unit="km" decimals={2} />
              <div className="glass-card" style={statTile}>
                <span style={statLabel}>Allure</span>
                <span style={statValue} className="tabular">{fmtPace(gps.reading.paceSecPerKm)}</span>
                <span style={statUnit}>/ km</span>
              </div>
              <Stat label="Vitesse" value={r.speed} unit="km/h" decimals={1} />
            </>
          ) : (
            <>
              <Stat label="Puissance" value={r.power} unit="W" />
              <Stat label="Cadence" value={r.cadence} unit="rpm" />
              <Stat label="Vitesse" value={r.speed} unit="km/h" decimals={1} />
              <Stat label="Distance" value={distanceKm} unit="km" decimals={2} />
            </>
          )}
          <Stat label="Fréq. cardiaque" value={hr} unit="bpm" accent />
          {!usesGps && <Stat label="Résistance" value={r.resistance} unit="" />}
        </div>

        {startedAt !== null && (
          <div className="glass-card" style={card}>
            <p style={cardLabel}>Moyennes de la sortie</p>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              {usesGps ? (
                <>
                  <MiniStat label="Allure moy." value={distanceKm && distanceKm >= 0.05 ? fmtPace(Math.round(elapsed / 1000 / distanceKm)) : undefined} unit="/ km" />
                  <MiniStat label="Vitesse moy." value={distanceKm && elapsed > 0 ? (distanceKm / (elapsed / 3600000)).toFixed(1) : undefined} unit="km/h" />
                </>
              ) : (
                <>
                  <MiniStat label="Puiss. moy." value={avg(acc.current.power)} unit="W" />
                  <MiniStat label="Cad. moy." value={avg(acc.current.cadence)} unit="rpm" />
                </>
              )}
              <MiniStat label="FC moy." value={avg(acc.current.hr)} unit="bpm" />
            </div>
          </div>
        )}

        {/* ── Commandes ── */}
        <div style={{ display: 'flex', gap: 10, marginTop: 4, marginBottom: 24 }}>
          {startedAt === null ? (
            <button onClick={start} style={primaryBtn}>Commencer</button>
          ) : (
            <>
              <button onClick={togglePause} style={{ ...primaryBtn, background: running ? 'linear-gradient(150deg,#34c06a,#1e8f4a)' : 'linear-gradient(150deg, var(--brand-1), var(--brand-2))' }}>
                {running ? 'Pause' : 'Reprendre'}
              </button>
              <button onClick={finish} style={stopBtn} aria-label="Terminer la sortie">Terminer</button>
            </>
          )}
        </div>

        {saved && <p style={note}>Sortie enregistrée dans le cardio.</p>}
      </div>
    </div>
  );
};

/** Une grande tuile de chiffre. Un tiret quand la donnée n'arrive pas. */
const Stat: React.FC<{ label: string; value: number | null | undefined; unit: string; decimals?: number; accent?: boolean }> =
({ label, value, unit, decimals = 0, accent }) => (
  <div className="glass-card" style={statTile}>
    <span style={statLabel}>{label}</span>
    <span style={{ ...statValue, color: accent && value != null ? 'var(--brand-1)' : 'var(--text-primary)' }} className="tabular">
      {value == null ? '—' : value.toFixed(decimals)}
    </span>
    <span style={statUnit}>{unit}</span>
  </div>
);

const MiniStat: React.FC<{ label: string; value?: number | string; unit: string }> = ({ label, value, unit }) => (
  <div className="glass-tile" style={miniTile}>
    <span style={{ color: 'var(--text-dim)', fontSize: 9, fontWeight: 700, letterSpacing: 1 }}>{label}</span>
    <span style={{ color: 'var(--text-secondary)', fontSize: 15, fontWeight: 800, marginTop: 2 }} className="tabular">
      {value == null ? '—' : value}
    </span>
    <span style={{ color: 'var(--text-muted)', fontSize: 9 }}>{unit}</span>
  </div>
);

// ─── Styles ─────────────────────────────────────────────────────────────────

const container: React.CSSProperties = { height: '100dvh', overflowY: 'auto' };
const scroll: React.CSSProperties = { maxWidth: 480, margin: '0 auto', padding: '0 16px 96px' };
const headerRow: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 12,
  paddingTop: 'max(24px, env(safe-area-inset-top))', paddingBottom: 18, marginBottom: 4,
};
const backBtn: React.CSSProperties = {
  // Fond et bordure viennent de .glass-icon (index.css) : ils changent selon
  // le thème, ce qu'un style inline ne sait pas faire.
  width: 36, height: 36, color: 'var(--text-muted)', cursor: 'pointer',
  flexShrink: 0,
};
const title: React.CSSProperties = { fontSize: 22, fontWeight: 800, letterSpacing: -0.4 };
const subtitle: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 12, marginTop: 2 };
const card: React.CSSProperties = { borderRadius: 26, padding: 18, marginBottom: 12 };
const cardLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 11, fontWeight: 600 };
const note: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 11.5, lineHeight: '17px', marginTop: 10 };
const chrono: React.CSSProperties = { fontSize: 46, fontWeight: 800, letterSpacing: -2, marginTop: 4, lineHeight: 1 };
const connectBtn: React.CSSProperties = {
  flex: 1, borderRadius: 999, padding: '11px 12px', fontSize: 12.5, fontWeight: 700,
  border: '1px solid var(--border-strong)', background: 'var(--bg-elevated)', cursor: 'pointer',
};
const statsGrid: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: 12,
};
const statTile: React.CSSProperties = {
  borderRadius: 22, padding: '14px 8px', display: 'flex', flexDirection: 'column',
  alignItems: 'center', gap: 2,
};
const statLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 9.5, fontWeight: 700, letterSpacing: 0.6, textAlign: 'center' };
const statValue: React.CSSProperties = { fontSize: 24, fontWeight: 800, letterSpacing: -1, marginTop: 3 };
const statUnit: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 10, fontWeight: 600 };
const miniTile: React.CSSProperties = {
  flex: 1, borderRadius: 17, padding: '9px 4px', display: 'flex', flexDirection: 'column', alignItems: 'center',
};
const primaryBtn: React.CSSProperties = {
  flex: 1, borderRadius: 999, padding: '15px 0', color: '#fff', fontSize: 15, fontWeight: 700,
  cursor: 'pointer', background: 'linear-gradient(150deg, var(--brand-1), var(--brand-2))',
  boxShadow: '0 10px 26px rgba(var(--brand-1-rgb),0.4)',
};
const stopBtn: React.CSSProperties = {
  flex: '0 0 auto', width: 120, borderRadius: 18, padding: '15px 0', color: '#fff',
  fontSize: 15, fontWeight: 700, cursor: 'pointer',
  background: 'linear-gradient(150deg,#e0453a,#b8231d)',
  boxShadow: '0 10px 24px rgba(224,69,58,0.4)',
};

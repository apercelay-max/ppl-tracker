import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWorkoutStore } from '../store/workoutStore';
import { useBikeSensor } from '../hooks/useBikeSensor';
import { useHeartRate } from '../hooks/useHeartRate';
import { useGpsTrack } from '../hooks/useGpsTrack';
import type { CardioActivityType, CardioStats } from '../data/types';
import { IconArrowLeft, IconBike, IconCheck, IconWalk, IconRun } from '../components/Icons';
import { GlassIcon } from '../components/GlassIcon';
import { useScreenClass } from '../hooks/useScreenClass';
import { useDialog } from '../hooks/useDialog';
import { useSheetExit } from '../hooks/useSheetExit';
import {
  EMPTY_ACC, avg, clearDraft, credibleKcal, draftToEntry, saveDraft, setActivityBack, takeResume,
  type Acc, type ActivityDraft,
} from '../utils/activityDraft';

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

const push = (a: Acc, v: number): Acc => ({ sum: a.sum + v, n: a.n + 1, max: Math.max(a.max, v) });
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
/** Rythme d'enregistrement du brouillon : au pire, on perd 5 secondes de sortie. */
const DRAFT_EVERY_MS = 5000;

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
  const [summaryOpen, setSummaryOpen] = useState(false);
  // Durée retrouvée d'une sortie interrompue : sert à l'annoncer à l'écran.
  const [resumedMs, setResumedMs] = useState<number | null>(null);
  // Vraie heure de départ : `startedAt`, lui, avance à chaque pause.
  const departedAt = useRef(0);
  // Enregistrée ou supprimée : le brouillon ne doit plus être réécrit.
  const closed = useRef(false);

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

  const measuredKcal = credibleKcal(bikeKcal.current.total, elapsed);
  const estCalories = measuredKcal ?? Math.round((kcalPerHour / 60) * (elapsed / 60000));
  const distanceKm = usesGps
    ? (gps.reading.distanceKm || null)
    : (startedAt !== null && bikeDistance.current.seen ? Math.round(bikeDistance.current.total * 100) / 100 : null);

  // ── Brouillon : la sortie telle qu'elle est maintenant, sans aucune position ──
  const snapshot = (): ActivityDraft | null => {
    if (startedAt === null) return null;
    const now = Date.now();
    return {
      mode,
      startedAt: departedAt.current,
      savedAt: now,
      elapsedMs: Math.max(0, (pausedAt ?? now) - startedAt),
      distanceKm,
      bikeKcal: bikeKcal.current.total,
      ...acc.current,
      ...(!usesGps && deviceName.current ? { deviceName: deviceName.current } : {}),
    };
  };
  // Gardé à part : le nom disparaît si le vélo se déconnecte ou après un rechargement.
  const deviceName = useRef<string | null>(null);
  if (bike.deviceName) deviceName.current = bike.deviceName;

  const saveNow = useRef(() => {});
  saveNow.current = () => {
    const d = closed.current ? null : snapshot();
    if (d) saveDraft(d);
  };
  const started = startedAt !== null;
  useEffect(() => {
    if (!started) return;
    const save = () => saveNow.current();
    const onHide = () => { if (document.hidden) save(); };
    save();
    // En pause rien ne bouge : l'enregistrement fait en entrant en pause suffit.
    const id = running ? setInterval(save, DRAFT_EVERY_MS) : undefined;
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', save);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', save);
      save(); // écran quitté autrement que par « Terminer »
    };
  }, [started, running]);

  // Reprise d'une sortie interrompue : en pause, là où elle en était. Le temps
  // d'absence n'est donc jamais compté sans le dire.
  useLayoutEffect(() => {
    const d = takeResume();
    if (!d || d.mode !== mode) return;
    const now = Date.now();
    departedAt.current = d.startedAt;
    acc.current = { power: d.power, cadence: d.cadence, speed: d.speed, hr: d.hr };
    deviceName.current = d.deviceName ?? null;
    if (usesGps) gps.reset(d.distanceKm ?? 0);
    else {
      bikeDistance.current = { last: null, total: d.distanceKm ?? 0, seen: d.distanceKm !== null };
      bikeKcal.current = { last: null, total: d.bikeKcal, seen: d.bikeKcal > 0 };
    }
    setStartedAt(now - d.elapsedMs);
    setPausedAt(now);
    setElapsed(d.elapsedMs);
    setResumedMs(d.elapsedMs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const start = () => {
    departedAt.current = Date.now();
    closed.current = false;
    setStartedAt(departedAt.current);
    setPausedAt(null);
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
      setResumedMs(null);
      if (usesGps) {
        gps.setPaused(false);
        // Sortie reprise après une interruption : le GPS n'a pas encore été allumé.
        if (gps.status === 'idle') gps.start();
      }
    } else {
      setPausedAt(Date.now());
      if (usesGps) gps.setPaused(true);
    }
  };

  // « Terminer » arrête le chrono et montre le résumé : rien n'est encore enregistré.
  const finish = () => {
    if (startedAt === null) return;
    if (pausedAt === null) togglePause();
    setSummaryOpen(true);
  };

  const leave = () => {
    closed.current = true;
    clearDraft();
    bike.disconnect();
    gps.stop();
    heart.disconnect();
    onBack();
  };

  const saveActivity = (rpe: number | null) => {
    const d = closed.current ? null : snapshot(); // un double appui n'enregistre qu'une fois
    if (!d) return;
    const e = draftToEntry(d);
    addCardioEntry(mode, e.durationMin, rpe ?? undefined, e.stats, e.kcal, d.startedAt);
    leave();
  };

  const discardActivity = () => {
    if (window.confirm('Supprimer cette sortie ? Rien ne sera enregistré.')) leave();
  };

  // Quitter l'écran ne jette rien : la sortie attend dans Cardio.
  const handleBack = () => {
    if (startedAt !== null
      && !window.confirm('Quitter cette sortie ? Elle sera mise en attente dans Cardio, où tu pourras la reprendre ou l\'enregistrer.')) return;
    onBack();
  };

  // Bouton « retour » du téléphone : App.tsx nous passe la main, pour fermer
  // d'abord le résumé au lieu de quitter la sortie.
  const onPhoneBack = useRef(() => {});
  onPhoneBack.current = () => { if (summaryOpen) setSummaryOpen(false); else handleBack(); };
  useEffect(() => setActivityBack(() => onPhoneBack.current()), []);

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

        {resumedMs !== null && (
          <div className="glass-card" style={card} role="status">
            <p style={{ color: 'var(--text-primary)', fontSize: 14, fontWeight: 700 }}>Sortie retrouvée à {fmtChrono(resumedMs)}</p>
            <p style={{ ...note, marginTop: 6 }}>
              Elle est en pause : le temps et la distance faits entre-temps ne sont pas comptés.
              {usesGps ? '' : ' Reconnecte le vélo si tu en avais un.'} Touche « Reprendre » pour continuer.
            </p>
          </div>
        )}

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

      </div>

      {summaryOpen && (
        <SummarySheet
          title={meta.title}
          elapsed={elapsed}
          stats={(() => { const d = snapshot(); return d ? draftToEntry(d).stats : {}; })()}
          usesGps={usesGps}
          onClose={() => setSummaryOpen(false)}
          onResume={() => { setSummaryOpen(false); togglePause(); }}
          onSave={saveActivity}
          onDiscard={discardActivity}
        />
      )}
    </div>
  );
};

/** Résumé de fin : ce qui a été mesuré, l'effort ressenti, et quoi en faire. */
const SummarySheet: React.FC<{
  title: string; elapsed: number; stats: CardioStats; usesGps: boolean;
  onClose: () => void; onResume: () => void; onSave: (rpe: number | null) => void; onDiscard: () => void;
}> = ({ title: heading, elapsed, stats, usesGps, onClose, onResume, onSave, onDiscard }) => {
  const [rpe, setRpe] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const { closing, close } = useSheetExit(onClose);
  useDialog(boxRef, close);
  const km = stats.distanceKm;
  // Seulement ce qui a été mesuré : pas de tiret ni de zéro.
  const lines: [string, string][] = [
    ['Durée', fmtChrono(elapsed)],
    ...(km ? [['Distance', `${km.toFixed(2).replace('.', ',')} km`] as [string, string]] : []),
    ...(usesGps && km && km >= 0.05 ? [['Allure', `${fmtPace(Math.round(elapsed / 1000 / km))} /km`] as [string, string]] : []),
    ...(stats.avgPower ? [['Puissance', `${stats.avgPower} W`] as [string, string]] : []),
    ...(stats.avgHr ? [['Cœur', `${stats.avgHr} bpm`] as [string, string]] : []),
  ];
  return (
    <div className={`m-backdrop${closing ? ' is-closing' : ''}`} style={backdrop} onClick={close}>
      <div
        ref={boxRef} className={`m-sheet solid-surfaces${closing ? ' is-closing' : ''}`} style={sheet}
        onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Résumé de la sortie"
      >
        <h2 style={{ fontSize: 20, fontWeight: 800, letterSpacing: -0.3 }}>Résumé</h2>
        <p style={subtitle}>{heading} · en pause, pas encore enregistrée</p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))', gap: 8, marginTop: 14 }}>
          {lines.map(([label, value]) => (
            <div key={label} className="glass-tile" style={{ ...miniTile, padding: '12px 4px' }}>
              <span style={{ color: 'var(--text-dim)', fontSize: 11, fontWeight: 600 }}>{label}</span>
              <span style={{ color: 'var(--text-primary)', fontSize: 17, fontWeight: 800, marginTop: 3 }} className="tabular">{value}</span>
            </div>
          ))}
        </div>
        {elapsed < 60000 && <p style={note}>Moins d'une minute : elle comptera pour 1 min.</p>}

        <p style={{ color: 'var(--text-muted)', fontSize: 12, margin: '16px 0 8px' }}>
          Effort ressenti, de 1 (facile) à 10 (à fond) · facultatif
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <button
              key={n} onClick={() => setRpe(rpe === n ? null : n)}
              aria-label={`Effort ${n} sur 10`} aria-pressed={rpe === n}
              style={{
                height: 42, borderRadius: 12, fontSize: 14, fontWeight: 700, cursor: 'pointer',
                background: rpe === n ? 'var(--brand-1)' : 'var(--bg-elevated)',
                color: rpe === n ? '#fff' : 'var(--text-secondary)',
              }}
            >{n}</button>
          ))}
        </div>

        <button onClick={() => onSave(rpe)} style={{ ...primaryBtn, flex: 'none', width: '100%', marginTop: 18 }}>Enregistrer</button>
        <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
          <button onClick={onResume} style={quietBtn}>Reprendre</button>
          <button onClick={onDiscard} style={{ ...quietBtn, color: '#e0453a' }}>Supprimer</button>
        </div>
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
const backdrop: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 60,
  display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
};
const sheet: React.CSSProperties = {
  width: '100%', maxWidth: 480, maxHeight: '90dvh', overflowY: 'auto',
  // --bg-card est opaque ici, et dans la couleur du style, grâce à .solid-surfaces.
  background: 'var(--bg-card)', borderTopLeftRadius: 24, borderTopRightRadius: 24,
  border: '1px solid var(--border-mid)', borderBottom: 'none',
  padding: '20px 18px max(18px, env(safe-area-inset-bottom))',
};
const quietBtn: React.CSSProperties = {
  flex: 1, minHeight: 46, borderRadius: 999, fontSize: 14, fontWeight: 700, cursor: 'pointer',
  background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', color: 'var(--text-secondary)',
};

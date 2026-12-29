import { useState, useRef, useCallback, useEffect } from 'react';

/**
 * Suivi GPS d'une sortie à pied (marche ou course).
 *
 * Contrairement au Bluetooth, la géolocalisation EXISTE sur Safari iPhone :
 * c'est donc le seul capteur de l'app qui fonctionne sur le téléphone de l'utilisateur.
 * On mesure ici une vraie distance et une vraie allure, au lieu de l'estimation
 * durée × kcal/h utilisée jusqu'à présent.
 */

export type GpsStatus = 'idle' | 'requesting' | 'tracking' | 'denied' | 'unsupported';

export interface GpsReading {
  /** Distance parcourue depuis le départ, en km. */
  distanceKm: number;
  /** Vitesse instantanée en km/h, lissée sur les derniers points. */
  speedKmh: number | null;
  /** Allure en secondes par km — la façon dont on lit une course. */
  paceSecPerKm: number | null;
  /** Précision du dernier point, en mètres. Au-delà de 25 m on n'accumule pas. */
  accuracyM: number | null;
  points: number;
}

const EMPTY: GpsReading = { distanceKm: 0, speedKmh: null, paceSecPerKm: null, accuracyM: null, points: 0 };

/** Distance entre deux positions, en mètres (formule de haversine). */
const distanceM = (aLat: number, aLon: number, bLat: number, bLon: number): number => {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};

interface Fix { lat: number; lon: number; t: number }

/** Sans déplacement compté pendant ce délai, on considère que la personne est arrêtée. */
const IDLE_MS = 15000;

export const useGpsTrack = () => {
  const [reading, setReading] = useState<GpsReading>(EMPTY);
  const [status, setStatus] = useState<GpsStatus>('idle');
  const [error, setError] = useState<string | null>(null);

  const watchRef = useRef<number | null>(null);
  const lastRef = useRef<Fix | null>(null);
  const totalRef = useRef(0);
  // Les dernières vitesses, pour lisser : un point GPS isolé peut faire
  // afficher 40 km/h à pied, ce qui n'aide personne.
  const speedsRef = useRef<number[]>([]);
  const pausedRef = useRef(false);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Vrai si des points sur place ont été reçus depuis le dernier point compté :
  // le temps écoulé contient alors un arrêt, qui fausserait la vitesse.
  const stillRef = useRef(false);

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current != null) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = null;
  }, []);

  /** Sans ça, l'allure restait figée sur sa dernière valeur à l'arrêt. */
  const goIdle = useCallback(() => {
    clearIdleTimer();
    speedsRef.current = [];
    setReading((r) => (r.speedKmh == null ? r : { ...r, speedKmh: 0, paceSecPerKm: null }));
  }, [clearIdleTimer]);

  const isSupported = typeof navigator !== 'undefined' && 'geolocation' in navigator;
  useEffect(() => { if (!isSupported) setStatus('unsupported'); }, [isSupported]);

  const handleFix = useCallback((pos: GeolocationPosition) => {
    const { latitude, longitude, accuracy } = pos.coords;
    const t = pos.timestamp;
    setReading((r) => ({ ...r, accuracyM: Math.round(accuracy) }));

    // Un point imprécis (intérieur, tunnel, démarrage du GPS) est ignoré
    // entièrement : pris comme référence, il ajoutait des dizaines de mètres
    // imaginaires au bon point suivant. La distance se mesure entre deux bons points.
    if (accuracy > 25 || pausedRef.current) return;

    const prev = lastRef.current;
    const point = { lat: latitude, lon: longitude, t };
    if (!prev) { lastRef.current = point; return; }

    const d = distanceM(prev.lat, prev.lon, latitude, longitude);
    const dt = (t - prev.t) / 1000;
    if (dt <= 0) return;
    // En dessous de ce seuil, c'est peut-être le tremblement du GPS. On NE déplace
    // PAS la référence : à un point par seconde, la marche (1,4 m à chaque point)
    // doit pouvoir se cumuler jusqu'à dépasser le seuil.
    if (d < Math.max(6, Math.min(accuracy, 12))) { stillRef.current = true; return; }

    lastRef.current = point;
    const stopped = stillRef.current && dt * 1000 > IDLE_MS;
    stillRef.current = false;
    const speed = (d / dt) * 3.6; // km/h
    // Au-delà de 30 km/h à pied, c'est un saut GPS, pas un sprint.
    if (speed > 30) return;

    totalRef.current += d;
    // Au redémarrage après un arrêt, la distance compte mais pas cette vitesse.
    if (!stopped) speedsRef.current = [...speedsRef.current.slice(-4), speed];
    const avg = speedsRef.current.length
      ? speedsRef.current.reduce((a, b) => a + b, 0) / speedsRef.current.length
      : 0;
    clearIdleTimer();
    idleTimerRef.current = setTimeout(goIdle, IDLE_MS);

    setReading((r) => ({
      ...r,
      distanceKm: Math.round((totalRef.current / 1000) * 100) / 100,
      speedKmh: Math.round(avg * 10) / 10,
      paceSecPerKm: avg > 0.5 ? Math.round(3600 / avg) : null,
      points: r.points + 1,
    }));
  }, [clearIdleTimer, goIdle]);

  const start = useCallback(() => {
    if (!isSupported) { setStatus('unsupported'); return; }
    setStatus('requesting');
    setError(null);
    // Un démarrage sans arrêt entre deux laissait le premier suivi actif pour
    // toujours (la référence était écrasée) : GPS allumé, distance comptée 2 fois.
    if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current);
    lastRef.current = null; // après un «\u00a0Réessayer\u00a0», pas de ligne droite depuis l'ancien point
    watchRef.current = navigator.geolocation.watchPosition(
      // Un point reçu efface le message précédent, sinon il restait toute la sortie.
      (pos) => { setStatus('tracking'); setError(null); handleFix(pos); },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setStatus('denied');
          setError("Position refusée. Autorise-la pour ce site dans les réglages du navigateur ou du téléphone, puis touche « Réessayer ». Le chrono fonctionne quand même.");
        } else {
          // err.message est en anglais : on écrit le nôtre.
          setError(err.code === err.TIMEOUT
            ? 'Le GPS met du temps à répondre, on continue de chercher.'
            : 'Signal GPS introuvable, mets-toi à découvert.');
        }
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 }
    );
  }, [isSupported, handleFix]);

  const stop = useCallback(() => {
    if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current);
    watchRef.current = null;
    clearIdleTimer();
    setStatus(isSupported ? 'idle' : 'unsupported');
  }, [isSupported, clearIdleTimer]);

  /** Pendant une pause, on garde le GPS actif mais on n'accumule plus la distance. */
  const setPaused = useCallback((paused: boolean) => {
    pausedRef.current = paused;
    // Au redémarrage, on repart du point courant : sinon la ligne droite entre
    // le point de pause et celui de reprise serait comptée comme parcourue.
    if (paused) goIdle();
    else { lastRef.current = null; stillRef.current = false; }
  }, [goIdle]);

  /** `initialKm` : distance déjà faite, quand on reprend une sortie interrompue. */
  const reset = useCallback((initialKm = 0) => {
    totalRef.current = initialKm * 1000;
    speedsRef.current = [];
    lastRef.current = null;
    pausedRef.current = false;
    stillRef.current = false;
    clearIdleTimer();
    setReading({ ...EMPTY, distanceKm: initialKm });
  }, [clearIdleTimer]);

  useEffect(() => () => {
    if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current);
    clearIdleTimer();
  }, [clearIdleTimer]);

  return { reading, status, error, isSupported, start, stop, setPaused, reset };
};

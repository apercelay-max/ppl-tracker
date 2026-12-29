import { useCallback, useEffect, useRef, useState } from 'react';
import { useActiveGym, useWorkoutStore } from '../store/workoutStore';
import { getProgram } from '../data/programs';
import { getWorkout } from '../data/workouts';
import { buildCoachDigest } from '../utils/coachDigest';
import { COACH_KEY_EVENT, readStoredApiKey, requestCoachAi } from '../utils/coachAi';
import {
  DAILY_CLEARED_EVENT, buildDailyPlan, lastEditOf, readCachedDaily, todayKey, writeCachedDaily,
  type CachedDaily, type DailyPlan,
} from '../utils/dailyBrief';

export interface DailyBriefState {
  cached: CachedDaily | null;
  plan: DailyPlan;
  loading: boolean;
  error: string | null;
  /** Vrai quand l'échec vient d'une clé absente ou refusée : l'accueil propose alors de la brancher. */
  needsKey: boolean;
  refresh: () => void;
}

/** Le jour courant, remis à jour quand l'appli revient au premier plan et à
 *  minuit : une appli installée reste ouverte d'un jour sur l'autre. */
export const useToday = (): string => {
  const [today, setToday] = useState(todayKey);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const now = new Date();
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
      timer = setTimeout(check, midnight - now.getTime() + 1000);
      // En arrière-plan, on attend le retour : pas d'appel à l'IA en pleine nuit.
      if (document.visibilityState !== 'hidden') setToday(todayKey());
    };
    check();
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
      window.removeEventListener('pageshow', check);
    };
  }, []);
  return today;
};

/**
 * Prépare le résumé du jour en arrière-plan : au démarrage (quand `enabled`),
 * puis dès qu'une séance est enregistrée. Un résumé déjà généré aujourd'hui,
 * avec le même nombre de séances, est réutilisé tel quel — zéro appel réseau.
 */
export const useDailyBrief = (enabled: boolean): DailyBriefState => {
  const history = useWorkoutStore((s) => s.history);
  const trainingProfile = useWorkoutStore((s) => s.trainingProfile);
  const bodyWeightHistory = useWorkoutStore((s) => s.bodyWeightHistory);
  const activeProgramId = useWorkoutStore((s) => s.activeProgramId);
  const customPrograms = useWorkoutStore((s) => s.customPrograms);
  const cycleDoneIds = useWorkoutStore((s) => s.cycleDoneIds);
  const weeklySessionGoal = useWorkoutStore((s) => s.weeklySessionGoal);
  const unit = useWorkoutStore((s) => s.weightUnit);
  const today = useToday();
  const gym = useActiveGym();

  const [cached, setCached] = useState<CachedDaily | null>(readCachedDaily);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsKey, setNeedsKey] = useState(false);
  const inFlight = useRef(false);
  const retried = useRef(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rerunAfter = useRef(false);
  const inFlightKey = useRef('');
  // Dernière version de `generate` : la nouvelle tentative différée doit
  // utiliser l'historique du moment, pas celui du rendu qui l'a programmée.
  const generateRef = useRef<() => Promise<void>>(async () => {});
  // Augmente à chaque effacement : une réponse partie avant concerne l'ancien compte.
  const epoch = useRef(0);

  const program = getProgram(activeProgramId, customPrograms);
  const plan = buildDailyPlan({
    history, program, cycleDoneIds, weeklySessionGoal, firstName: trainingProfile?.firstName, gym, unit,
  });

  // Une séance corrigée change les chiffres du résumé : il est à refaire aussi.
  const edited = lastEditOf(history);

  const clearRetry = () => {
    if (retryTimer.current !== null) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  };

  const generate: () => Promise<void> = useCallback(async () => {
    const key = `${history.length}|${edited}|${plan.workoutId ?? ''}|${unit}|${todayKey()}`;
    if (inFlight.current) {
      // Une séance (ou un nouveau jour) est arrivée pendant un appel : le résumé en
      // cours de rédaction sera déjà périmé, on en refera un juste après. Même
      // situation que l'appel en cours (double clic, effet rejoué) : rien à refaire.
      if (key !== inFlightKey.current) rerunAfter.current = true;
      return;
    }
    inFlight.current = true;
    inFlightKey.current = key;
    clearRetry();
    setLoading(true);
    setError(null);
    const startedAt = epoch.current;
    try {
      const digest = buildCoachDigest({
        history, resolveWorkout: getWorkout, profile: trainingProfile, bodyWeightHistory,
        programName: program.name, weeklySessionGoal,
      });
      const response = await requestCoachAi({
        mode: 'daily', digest, daily: plan.context, apiKey: readStoredApiKey() || undefined,
      });
      if (startedAt !== epoch.current) {
        rerunAfter.current = true;
      } else if (response.ok && response.mode === 'daily') {
        const fresh: CachedDaily = {
          daily: response.daily, day: todayKey(), sessions: history.length, edited,
          workoutId: plan.workoutId, unit, model: response.model,
        };
        setCached(fresh);
        writeCachedDaily(fresh);
        retried.current = false;
        setNeedsKey(false);
      } else if (!response.ok) {
        setError(response.message);
        setNeedsKey(response.code === 'CLE_MANQUANTE' || response.code === 'CLE_INVALIDE');
        // Tous les modèles étaient occupés (le serveur a déjà essayé les modèles
        // de secours) : une seule nouvelle tentative, un peu plus tard.
        if (!retried.current && response.code !== 'CLE_MANQUANTE' && response.code !== 'CLE_INVALIDE') {
          retried.current = true;
          retryTimer.current = setTimeout(() => {
            retryTimer.current = null;
            void generateRef.current();
          }, 20_000);
        }
      }
    } catch {
      setError('Le résumé n’a pas pu être préparé.');
    } finally {
      setLoading(false);
      inFlight.current = false;
      if (rerunAfter.current) {
        rerunAfter.current = false;
        void generateRef.current();
      }
    }
    // `plan` est recalculé à chaque rendu ; les entrées qui comptent sont listées ci-dessous.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, edited, trainingProfile, bodyWeightHistory, program.name, weeklySessionGoal, plan.workoutId, unit, today]);
  generateRef.current = generate;

  // Pas de nouvelle tentative différée une fois l'appli démontée.
  useEffect(() => clearRetry, []);

  const upToDate = cached !== null && cached.day === todayKey()
    && cached.sessions === history.length && (cached.edited ?? 0) === edited && cached.workoutId === plan.workoutId
    && (cached.unit ?? 'kg') === unit;

  // Clé enregistrée ou retirée dans l'écran Coach : la carte de l'accueil ne
  // doit plus la réclamer, et le résumé manquant se prépare tout de suite.
  const onKeyRef = useRef(() => {});
  onKeyRef.current = () => {
    setNeedsKey(false);
    setError(null);
    retried.current = false;
    if (enabled && !upToDate && history.length > 0) void generateRef.current();
  };
  useEffect(() => {
    const onKey = () => onKeyRef.current();
    window.addEventListener(COACH_KEY_EVENT, onKey);
    return () => window.removeEventListener(COACH_KEY_EVENT, onKey);
  }, []);

  // Changement de compte : le texte de l'ancien ne doit pas rester à l'écran.
  useEffect(() => {
    const onCleared = () => {
      epoch.current += 1;
      clearRetry();
      setCached(null);
      setError(null);
    };
    window.addEventListener(DAILY_CLEARED_EVENT, onCleared);
    return () => window.removeEventListener(DAILY_CLEARED_EVENT, onCleared);
  }, []);

  useEffect(() => {
    if (!enabled || upToDate || history.length === 0) return;
    // Nouvelle séance ou nouveau jour : une nouvelle tentative différée redevient permise.
    retried.current = false;
    void generate();
    // Une seule tentative automatique par changement de séance : pas de boucle si l'appel échoue.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, history.length, edited, plan.workoutId, unit, today]);

  return { cached: cached?.day === todayKey() ? cached : null, plan, loading, error, needsKey, refresh: () => { void generate(); } };
};

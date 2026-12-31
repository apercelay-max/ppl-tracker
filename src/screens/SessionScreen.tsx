import { isPerformedSet } from '../utils/weight';
import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useWorkoutStore, useActiveGym } from '../store/workoutStore';
import { getWorkout, getProgressionWeek } from '../data/workouts';
import { getNextStep, setDoneIn } from '../utils/supersets';
import { ExerciseCard } from '../components/ExerciseCard';
import { ExerciseCardClassic } from '../components/ExerciseCardClassic';
import { InlineRestBar } from '../components/InlineRestBar';
import { useScreenClass } from '../hooks/useScreenClass';
import { useScreenMode } from '../hooks/useDeckMode';
import { SportLiveStats } from '../components/SportLiveStats';
import { InlineRestBarClassic } from '../components/InlineRestBarClassic';
import { StatsPanel } from '../components/StatsPanel';
import { BodyDiagram } from '../components/BodyDiagram';
import { ConfettiBurst } from '../components/ConfettiBurst';
import { SessionTabBar } from '../components/SessionTabBar';
import { SessionStatsBig } from '../components/SessionStatsBig';
import { SessionProgramme } from '../components/SessionProgramme';
import { SessionDeck, type DeckCard } from '../components/SessionDeck';
import { DeckRestBar } from '../components/DeckRestBar';
import { SessionRestBig } from '../components/SessionRestBig';
import { buildSessionRecapImage, shareOrDownloadRecapImage } from '../utils/shareImage';
import { weightUnitLabel, kgToLbs, formatWeightForDisplay } from '../utils/weight';
import { getNextTimeSuggestion } from '../utils/coach';
import { usesBarbell } from '../utils/gymAdapt';
import { IconActivity, IconBell, IconClock, IconClose, IconDumbbell, IconFlame, IconLightbulb, IconMoon, IconPlate, IconScale, IconSettings, IconShare, IconSun, IconTarget, IconThumbsUp, IconTrendingUp, IconTrophy, IconUtensils, IconVibrate, IconWind } from '../components/Icons';
import { useRestTimer } from '../hooks/useRestTimer';
import { useShakeToValidate } from '../hooks/useShakeToValidate';
import { computeTonnage, computeTrainingLoad, compareSessionToHistory, getWorkoutBodyIntensity, getMaxWeightEver } from '../utils/training';
import { SetEntry, Exercise, ExerciseProgress, HistoryEntry } from '../data/types';
import { InfoTip } from '../components/InfoTip';
import { RecordMedal } from '../components/RecordMedal';
import { RollNumber } from '../components/RollNumber';
import { PixelHeader } from '../components/PixelHeader';
import { FreeExerciseSheet, RestChips } from '../components/FreeExerciseSheet';
import { isFreeWorkoutId, FREE_DEFAULT_REST } from '../utils/freeSession';

interface SessionScreenProps { dayId: string; onBack: () => void; onOpenSettings: () => void; }

const parseTargetRange = (t: string): [number, number] | null => {
const r = t.match(/^(\d+)-(\d+)/); if (r) return [parseInt(r[1]), parseInt(r[2])];
const p = t.match(/^(\d+)\+/); if (p) return [parseInt(p[1]), 99];
const s = t.match(/^(\d+)/); if (s) { const n = parseInt(s[1]); return [n, n]; }
return null;
};
const isRepOutOfRange = (reps: string, targetReps: string): boolean => {
const r = parseInt(reps); if (isNaN(r)) return false;
const range = parseTargetRange(targetReps); if (!range) return false;
return r < range[0] || r > range[1];
};

export const SessionScreen: React.FC<SessionScreenProps> = ({ dayId, onBack, onOpenSettings }) => {
// Séance libre : la liste d'exercices change en cours de route, il faut se redessiner.
useWorkoutStore((s) => s.freeWorkouts);
const isFree = isFreeWorkoutId(dayId);
const addFreeExercise = useWorkoutStore((s) => s.addFreeExercise);
const setFreeRest = useWorkoutStore((s) => s.setFreeRest);
const [pickerOpen, setPickerOpen] = useState(false);
const workout = getWorkout(dayId);
const session = useWorkoutStore((s) => s.session);
// finishSession retire la surcouche « séance adaptée » : dès que la séance est
// terminée, getWorkout() renvoie la séance du programme, plus celle réellement
// faite. L'écran de fin garde donc la dernière version utilisée pendant la séance.
const sessionWorkoutRef = useRef(workout);
if (workout && session && session.dayId === dayId && !session.isComplete) sessionWorkoutRef.current = workout;
const currentWeek = useWorkoutStore((s) => s.currentWeek);
const customRestSeconds = useWorkoutStore((s) => s.customRestSeconds);
const defaultRestSeconds = useWorkoutStore((s) => s.defaultRestSeconds);
const history = useWorkoutStore((s) => s.history);
// history est triée du plus récent au plus ancien : on veut la note de la DERNIÈRE séance, pas de la plus ancienne.
const lastSessionNote = history.find((h) => h.dayId === dayId && h.note && h.note.trim())?.note ?? null;
const timer = useWorkoutStore((s) => s.timer);
const startSession = useWorkoutStore((s) => s.startSession);
const completeSet = useWorkoutStore((s) => s.completeSet);
const editSet = useWorkoutStore((s) => s.editSet);
const restoreSessionPosition = useWorkoutStore((s) => s.restoreSessionPosition);
const skipSet = useWorkoutStore((s) => s.skipSet);
const skipExercise = useWorkoutStore((s) => s.skipExercise);
const switchToExercise = useWorkoutStore((s) => s.switchToExercise);
const toggleSupersetRest = useWorkoutStore((s) => s.toggleSupersetRest);
const setExerciseNameOverride = useWorkoutStore((s) => s.setExerciseNameOverride);
const weightUnit = useWorkoutStore((s) => s.weightUnit);
const setWeightUnit = useWorkoutStore((s) => s.setWeightUnit);
const weightUnitToggleStyle = useWorkoutStore((s) => s.weightUnitToggleStyle);
// Réglages → Personnalisation → Style de l'interface : l'ancien style garde
// ses propres composants, copiés tels quels (…Classic).
const uiStyle = useWorkoutStore((s) => s.uiStyle);
const isNewStyle = uiStyle !== 'classique';
const isSport = uiStyle === 'sport';
const isEpure = uiStyle === 'epure';
const Card = isNewStyle ? ExerciseCard : ExerciseCardClassic;
const RestBar = isNewStyle ? InlineRestBar : InlineRestBarClassic;
const addSet = useWorkoutStore((s) => s.addSet);
const abandonSession = useWorkoutStore((s) => s.abandonSession);
const finishSession = useWorkoutStore((s) => s.finishSession);
const sessionPausedAt = useWorkoutStore((s) => s.sessionPausedAt);
const pauseSession = useWorkoutStore((s) => s.pauseSession);
const resumeSession = useWorkoutStore((s) => s.resumeSession);
const advanceSession = useWorkoutStore((s) => s.advanceSession);
const startTimer = useWorkoutStore((s) => s.startTimer);
const skipTimer = useWorkoutStore((s) => s.skipTimer);
const reduceTimer = useWorkoutStore((s) => s.reduceTimer);
const addTimer = useWorkoutStore((s) => s.addTimer);
const pauseTimer = useWorkoutStore((s) => s.pauseTimer);
const resumeTimer = useWorkoutStore((s) => s.resumeTimer);
const saveCustomRest = useWorkoutStore((s) => s.saveCustomRest);
const bodyDiagramEnabled = useWorkoutStore((s) => s.bodyDiagramEnabled);
const ultraAnimationsEnabled = useWorkoutStore((s) => s.ultraAnimationsEnabled);
const ultraAnimationStyle = useWorkoutStore((s) => s.ultraAnimationStyle);
// Boutons d'action rapide en haut de la séance (voir quickActionsBar plus
// bas) — accès direct à quelques réglages fréquents sans quitter la
// séance ni passer par l'écran Réglages complet (⚙️ reste disponible pour
// le reste). Volontairement limité à 4 essentiels : thème, bip, vibrations,
// écran maintenu allumé.
const theme = useWorkoutStore((s) => s.theme);
const setThemeMode = useWorkoutStore((s) => s.setThemeMode);
const beepEnabled = useWorkoutStore((s) => s.beepEnabled);
const setBeepEnabled = useWorkoutStore((s) => s.setBeepEnabled);
const hapticsEnabled = useWorkoutStore((s) => s.hapticsEnabled);
const setHapticsEnabled = useWorkoutStore((s) => s.setHapticsEnabled);
const wakeLockEnabled = useWorkoutStore((s) => s.wakeLockEnabled);
const shakeToValidateEnabled = useWorkoutStore((s) => s.shakeToValidateEnabled);
const sessionAdaptation = useWorkoutStore((s) => s.sessionAdaptation);
const setWakeLockEnabled = useWorkoutStore((s) => s.setWakeLockEnabled);
// iPad en paysage (et plus large) : séance en cartes avec glissements, voir SessionDeck.
// La décision est prise par useScreenMode, qui la rend insensible aux à-coups de mesure
// (zoom, clavier, barre de Safari) : elle ne doit jamais basculer en pleine séance.
const { isWide, isDeck } = useScreenMode();
// Vue iPad : la première carte est « Échauffement et muscles », le premier exercice
// est la 2e. On y atterrit au début de la séance, pas en la reprenant en cours.
// Pendant le repos qui suit la dernière série d'un exercice, la vue iPad reste sur cet
// exercice (la séance, elle, a déjà avancé au suivant). Si on glisse ailleurs avant la
// fin, on mémorise ce repos-là pour ne pas y revenir.
const [releasedRestKey, setReleasedRestKey] = useState<string | null>(null);
const [onIntro, setOnIntro] = useState(() => {
  const st = useWorkoutStore.getState().session;
  return !(st && Object.values(st.exerciseProgress).flat().some((e) => e.completed));
});
// Secousse du téléphone = valider la série en cours (mains prises). On
// n'appelle pas directement completeSet ici : le poids et les reps en cours
// de saisie vivent dans la SetRow active, c'est elle qui sait quoi valider.
// Ce compteur lui sert de signal.
const [shakeSignal, setShakeSignal] = useState(0);
const [shakeToast, setShakeToast] = useState(false);
const shakeToastRef = useRef<ReturnType<typeof setTimeout> | null>(null);
useEffect(() => () => { if (shakeToastRef.current) clearTimeout(shakeToastRef.current); }, []);
// Confirmation après « Annuler le repos » : sans elle, la série qui réapparaît
// à l'écran pourrait passer pour un bug.
const [undoToast, setUndoToast] = useState(false);
const undoToastRef = useRef<ReturnType<typeof setTimeout> | null>(null);
useEffect(() => () => { if (undoToastRef.current) clearTimeout(undoToastRef.current); }, []);
const flashUndoToast = useCallback(() => {
setUndoToast(true);
if (undoToastRef.current) clearTimeout(undoToastRef.current);
undoToastRef.current = setTimeout(() => setUndoToast(false), 2200);
}, []);
// Bandeau "séance adaptée" repliable, ouvert au démarrage de la séance.
const [adaptBannerOpen, setAdaptBannerOpen] = useState(false);
  const [sessionTab, setSessionTab] = useState<'exercise' | 'stats' | 'programme' | 'repos'>('exercise');
// Feuille « Arrêter la séance ? » — déclarée ici (avant les return conditionnels)
// pour respecter l'ordre des hooks.
const [stopSheetOpen, setStopSheetOpen] = useState(false);

// ── Détection de record personnel (PR) ───────────────────────────────────
const [prBanner, setPrBanner] = useState<string | null>(null);
const prTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sessionPRs, setSessionPRs] = useState<string[]>([]);
useEffect(() => () => { if (prTimeoutRef.current) clearTimeout(prTimeoutRef.current); }, []);

// ── Confettis (mode "Ultra animations", réglable dans les Réglages) ─────
const [confettiBurst, setConfettiBurst] = useState(false);
const [showUnitMenu, setShowUnitMenu] = useState(false);
const [unitToast, setUnitToast] = useState<string | null>(null);
const unitToastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
const confettiTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
useEffect(() => () => { if (confettiTimeoutRef.current) clearTimeout(confettiTimeoutRef.current); }, []);
const fireConfetti = useCallback((durationMs = 1700) => {
if (confettiTimeoutRef.current) clearTimeout(confettiTimeoutRef.current);
setConfettiBurst(true);
confettiTimeoutRef.current = setTimeout(() => setConfettiBurst(false), durationMs);
}, []);

// Track which exercise triggered the timer (for saving custom rest)
const timerExerciseRef = useRef<string | null>(null);
// La série (exercice + index) à laquelle le repos en cours correspond —
// utile car le repos peut maintenant démarrer dès la saisie du poids,
// avant que la série soit validée (✓).
const pendingSetKeyRef = useRef<{ exerciseId: string; setIndex: number } | null>(null);
// Vrai si le repos s'est terminé alors que la série n'était pas encore
// validée : on n'avance pas la séance tant que ✓ n'a pas été pressé.
const timerAlreadyElapsedRef = useRef(false);
// Vrai quand on vient d'avancer la séance immédiatement après la
// dernière série d'un exercice (pour débloquer le suivant tout de suite),
// sans attendre la fin du repos : évite que handleTimerComplete ne fasse
// avancer la séance une 2e fois quand ce repos se termine pour de vrai.
const skipTimerAdvanceRef = useRef(false);
// Position réelle de la séance avant d'ouvrir l'édition d'une série déjà
// passée (bouton crayon) — non-null tant qu'une correction est en cours.
// Sert à revenir pile où on en était sans relancer de repos ni avancer/
// reculer la progression (voir handleEditSet / handleSetComplete).
// `editedKey` = la série rouverte (« exerciceId:index ») : seule SA validation
// ramène à la position mémorisée (voir handleSetComplete).
const editRestoreRef = useRef<{ exerciseIndex: number; setIndex: number; editedKey: string } | null>(null);

// ── Schéma corps humain, en tout début de séance ────────────────────────
const [bodyDiagramVisible, setBodyDiagramVisible] = useState(true);

// ── Échauffement cardio 3 min, en tout début de séance ──────────────────
const [cardioVisible, setCardioVisible] = useState(true);
const [cardioRunning, setCardioRunning] = useState(false);
const [cardioSeconds, setCardioSeconds] = useState(180);
// Ancrage temporel (endTimestamp) plutôt qu'un décompte seconde par
// seconde : un setInterval/setTimeout est throttlé ou suspendu quand
// l'onglet/l'appli passe en arrière-plan (verrouillage tél, switch
// d'appli...), donc le minuteur "s'arrêtait" pendant l'absence. En
// recalculant à partir de Date.now() à chaque tick ET au retour au
// premier plan (visibilitychange), le compte à rebours reste juste même
// après une pause de l'exécution JS.
const cardioEndRef = useRef<number | null>(null);
useEffect(() => {
if (!cardioRunning) return;
if (cardioEndRef.current == null) cardioEndRef.current = Date.now() + 180 * 1000;
const tick = () => setCardioSeconds(Math.max(0, Math.ceil((cardioEndRef.current! - Date.now()) / 1000)));
tick();
const id = setInterval(tick, 1000);
return () => clearInterval(id);
}, [cardioRunning]);
useEffect(() => {
const onVisible = () => {
if (!document.hidden && cardioRunning && cardioEndRef.current != null) {
setCardioSeconds(Math.max(0, Math.ceil((cardioEndRef.current - Date.now()) / 1000)));
}
};
document.addEventListener('visibilitychange', onVisible);
return () => document.removeEventListener('visibilitychange', onVisible);
}, [cardioRunning]);

useEffect(() => {
if (cardioRunning && cardioSeconds === 0 && 'vibrate' in navigator) navigator.vibrate([150, 80, 150]);
}, [cardioRunning, cardioSeconds]);

// ── Deload / retour au calme, à la toute fin de la séance ───────────────
// Remplace le dernier temps de repos (inutile juste avant que la séance
// se termine) par 3 minutes de cardio lent, façon retour au calme. Se
// déclenche depuis handleSetComplete quand la série validée est la
// dernière du dernier exercice — voir isFinalSetOfSession ci-dessous.
const [deloadActive, setDeloadActive] = useState(false);
const [deloadRunning, setDeloadRunning] = useState(true);
const [deloadSeconds, setDeloadSeconds] = useState(180);
// La dernière série, celle qui a ouvert le retour au calme : « Annuler » la
// rouvre si elle a été validée par erreur.
const deloadSetKeyRef = useRef<{ exerciseId: string; setIndex: number } | null>(null);
// Même correctif d'ancrage temporel que l'échauffement cardio plus haut
// (voir cardioEndRef) — en plus pausable : on efface l'ancrage à la
// pause (le décompte reste figé sur la valeur courante) et on le
// recrée à la reprise à partir du temps restant, jamais du plein 180s.
const deloadEndRef = useRef<number | null>(null);
useEffect(() => {
if (!deloadActive || !deloadRunning) { deloadEndRef.current = null; return; }
if (deloadEndRef.current == null) deloadEndRef.current = Date.now() + deloadSeconds * 1000;
const tick = () => setDeloadSeconds(Math.max(0, Math.ceil((deloadEndRef.current! - Date.now()) / 1000)));
tick();
const id = setInterval(tick, 1000);
return () => clearInterval(id);
}, [deloadActive, deloadRunning]);
useEffect(() => {
const onVisible = () => {
if (!document.hidden && deloadActive && deloadRunning && deloadEndRef.current != null) {
setDeloadSeconds(Math.max(0, Math.ceil((deloadEndRef.current - Date.now()) / 1000)));
}
};
document.addEventListener('visibilitychange', onVisible);
return () => document.removeEventListener('visibilitychange', onVisible);
}, [deloadActive, deloadRunning]);
useEffect(() => {
if (deloadActive && deloadRunning && deloadSeconds === 0 && 'vibrate' in navigator) navigator.vibrate([150, 80, 150]);
}, [deloadActive, deloadRunning, deloadSeconds]);
const handleDeloadFinish = useCallback(() => {
setDeloadActive(false);
advanceSession();
}, [advanceSession]);

// Rechargement pile après la dernière série : tout est validé mais la séance
// n'a pas été clôturée (l'écran de retour au calme n'est pas persisté). On la
// termine et l'enregistre au lieu de laisser un écran sans issue.
useEffect(() => {
  const st = useWorkoutStore.getState();
  const cur = st.session;
  if (!cur || cur.dayId !== dayId || cur.isComplete) return;
  const all = Object.values(cur.exerciseProgress).flat();
  if (!isFreeWorkoutId(dayId) && all.length > 0 && all.every((x) => x.completed)) st.finishSession();
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, []);

// Rechargement (ou app tuée en arrière-plan) PENDANT le repos qui suit une série
// validée : le minuteur périmé est effacé au chargement (voir le merge du store)
// et personne n'appelle la fin de repos, donc la séance restait collée sur la
// série déjà validée, sans aucune série active à l'écran. Pas de repos en cours
// + série courante déjà validée = le repos est fini, on avance.
useEffect(() => {
  const st = useWorkoutStore.getState();
  const cur = st.session;
  if (!cur || cur.dayId !== dayId || cur.isComplete || st.timer.isRunning) return;
  const ex = getWorkout(dayId)?.exercises[cur.currentExerciseIndex];
  if (ex && cur.exerciseProgress[ex.id]?.[cur.currentSetIndex]?.completed) st.advanceSession();
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, []);

// Une séance oubliée en arrière-plan (téléphone verrouillé, appli quittée
// longtemps…) fausse durée/calories en bas de page car le chrono compte
// le temps réel écoulé depuis le lancement. Passé 3h, on propose de la
// recommencer plutôt que d'afficher des stats absurdes.
const STALE_SESSION_MS = 3 * 60 * 60 * 1000;
useEffect(() => {
if (!session || session.dayId !== dayId || session.isComplete) {
startSession(dayId);
} else if (Date.now() - session.startTime > STALE_SESSION_MS) {
const restart = window.confirm(
'Cette séance a été démarrée il y a plus de 3h (durée/calories faussées). La recommencer à zéro ?'
);
if (restart) startSession(dayId);
}
}, [dayId]);

const handleTimerComplete = useCallback(() => {
// Sauvegarder le temps réel restant comme nouveau temps custom
if (timerExerciseRef.current) {
const store = useWorkoutStore.getState();
const t = store.timer;
if (t.endTimestamp) {
const remaining = Math.max(0, Math.ceil((t.endTimestamp - Date.now()) / 1000));
const used = (t.totalSeconds ?? defaultRestSeconds) - remaining;
if (Math.abs(used - (t.totalSeconds ?? defaultRestSeconds)) > 15) {
saveCustomRest(timerExerciseRef.current, used > 0 ? used : t.totalSeconds ?? defaultRestSeconds);
}
}
}
// La séance a déjà été avancée immédiatement à la fin de la dernière
// série d'un exercice (déblocage anticipé du suivant) : ce repos n'est
// plus qu'un affichage, sa fin ne doit pas avancer la séance une 2e fois.
if (skipTimerAdvanceRef.current) {
skipTimerAdvanceRef.current = false;
pendingSetKeyRef.current = null;
return;
}
// Le repos peut avoir démarré dès la saisie du poids, avant validation.
// Si la série visée n'est pas encore validée, on ne fait pas avancer la
// séance tout de suite : on avancera quand ✓ sera pressé.
const key = pendingSetKeyRef.current;
const store = useWorkoutStore.getState();
let setDone = true;
if (key) {
setDone = !!store.session?.exerciseProgress[key.exerciseId]?.[key.setIndex]?.completed;
} else if (store.session) {
// Repères perdus (retour sur l'écran de séance après un détour par les
// Réglages…) : on se fie à la série courante. Avancer sans condition faisait
// sauter une série jamais validée quand le repos avait démarré à la saisie du poids.
const curEx = getWorkout(store.session.dayId)?.exercises[store.session.currentExerciseIndex];
if (curEx) {
setDone = !!store.session.exerciseProgress[curEx.id]?.[store.session.currentSetIndex]?.completed;
if (!setDone) pendingSetKeyRef.current = { exerciseId: curEx.id, setIndex: store.session.currentSetIndex };
}
}
if (setDone) {
pendingSetKeyRef.current = null;
// Si on est passé à un autre exercice PENDANT le repos (« Faire » / Programme →
// « Aller à cet exercice »), le pointeur est déjà là où on le veut : l'avancer
// ferait sauter la première série de ce nouvel exercice.
const cur = store.session;
const pointerEx = cur ? getWorkout(cur.dayId)?.exercises[cur.currentExerciseIndex] : undefined;
const pointerMoved = !!key && !!cur && !!pointerEx
&& (pointerEx.id !== key.exerciseId || cur.currentSetIndex !== key.setIndex);
if (!pointerMoved) advanceSession();
} else {
timerAlreadyElapsedRef.current = true;
}
}, [advanceSession, saveCustomRest, defaultRestSeconds]);

const { secondsLeft, isRunning: timerIsRunning, progress, formattedTime, isPaused } = useRestTimer(handleTimerComplete);

useEffect(() => {
if (sessionTab === 'repos' && !timerIsRunning) {
setSessionTab('exercise');
}
}, [timerIsRunning, sessionTab]);

// Pendant le repos, la « série en cours » est déjà la suivante : une secousse
// la validerait alors qu'elle n'est pas faite. On coupe donc le capteur tant
// que le minuteur tourne.
useShakeToValidate({
enabled: shakeToValidateEnabled && !timerIsRunning,
onShake: useCallback(() => {
setShakeSignal((n) => n + 1);
setShakeToast(true);
if (shakeToastRef.current) clearTimeout(shakeToastRef.current);
shakeToastRef.current = setTimeout(() => setShakeToast(false), 1800);
}, []),
});

const handleSkipRest = useCallback(() => {
if (timerExerciseRef.current && timer.totalSeconds) {
const used = timer.totalSeconds - Math.max(0, secondsLeft);
if (used > 30) saveCustomRest(timerExerciseRef.current, used);
}
skipTimer();
handleTimerComplete();
}, [skipTimer, handleTimerComplete, timer.totalSeconds, secondsLeft, saveCustomRest]);

const handleReduceRest = useCallback(() => {
reduceTimer(30);
if (timerExerciseRef.current && timer.totalSeconds) {
saveCustomRest(timerExerciseRef.current, Math.max(30, (timer.totalSeconds ?? 0) - 30));
}
}, [reduceTimer, timer.totalSeconds, saveCustomRest]);

const handleAddRest = useCallback(() => {
addTimer(30);
if (timerExerciseRef.current && timer.totalSeconds) {
saveCustomRest(timerExerciseRef.current, (timer.totalSeconds ?? 0) + 30);
}
}, [addTimer, timer.totalSeconds, saveCustomRest]);

const handleToggleRestPause = useCallback(() => {
if (isPaused) {
resumeTimer();
} else {
pauseTimer();
}
}, [isPaused, pauseTimer, resumeTimer]);

// Vrai si (exerciseId, setIndex) est la toute dernière série de la séance
// (dernier exercice de la liste + dernière série de cet exercice) — sert à
// remplacer le repos final, inutile juste avant la fin, par le deload.
const isFinalSetOfSession = useCallback((exerciseId: string, setIndex: number): boolean => {
// Séance libre : jamais de « dernière série », un autre exercice peut toujours suivre.
if (!workout || isFree) return false;
const exIdx = workout.exercises.findIndex((e) => e.id === exerciseId);
if (exIdx < 0) return false;
const st = useWorkoutStore.getState().session;
// La derniere serie de la seance n'est plus forcement la derniere serie du
// dernier exercice : dans un tri-set on tourne A->B->C, donc c'est
// getNextStep qui dit s'il reste quelque chose apres.
const step = getNextStep(
workout.exercises,
exIdx,
setIndex,
(ex) => st?.exerciseProgress[ex.id]?.length ?? ex.sets,
st?.disabledSupersetGroupIds ?? [],
setDoneIn(st?.exerciseProgress),
);
return step.exerciseIndex === null;
}, [workout]);

// Rouvre une série déjà validée pour la corriger (bouton crayon) : on
// mémorise d'abord la position réelle de la séance (là où on en est
// vraiment) pour pouvoir y revenir une fois la correction enregistrée,
// sans relancer de repos ni avancer/reculer la progression.
const handleEditSet = useCallback((exerciseId: string, setIndex: number) => {
const editedKey = `${exerciseId}:${setIndex}`;
if (editRestoreRef.current) {
// Une autre série est déjà rouverte : la position à retrouver reste la
// vraie (sinon on « reviendrait » sur la première série rouverte).
editRestoreRef.current = { ...editRestoreRef.current, editedKey };
} else if (session) {
editRestoreRef.current = { exerciseIndex: session.currentExerciseIndex, setIndex: session.currentSetIndex, editedKey };
}
editSet(exerciseId, setIndex);
}, [session, editSet]);

// IMPORTANT : ce hook doit rester AVANT les "return" conditionnels
// ci-dessous (règle des hooks React — sinon erreur #300 "rendered fewer
// hooks than expected" dès qu'on atteint la fin d'une séance).
const handleSetComplete = useCallback(async (exerciseId: string, setIndex: number, entry: SetEntry) => {
// Détecte un record personnel AVANT de compléter la série : `history`
// ne contient que les séances déjà terminées, donc c'est bien "ton
// record d'avant aujourd'hui" qu'on compare au poids qui vient d'être
// saisi.
const newWeight = parseFloat(entry.weight);
// Exercice remplacé pendant la séance : le record de l'exercice d'origine ne
// s'applique pas au mouvement réellement fait (voir wasSubstituted).
const liveSession = useWorkoutStore.getState().session;
const substituted = !!liveSession?.exerciseNameOverrides?.[exerciseId];
if (!isNaN(newWeight) && !substituted) {
const historyMax = getMaxWeightEver(history, exerciseId);
// Un record déjà battu plus tôt dans CETTE séance devient la barre à
// dépasser : sinon chaque série au même poids (le poids est reporté d'une
// série à l'autre) rejouait « Nouveau record ! », vibration et confettis.
let previousMax = historyMax;
(liveSession?.exerciseProgress[exerciseId] ?? []).forEach((s, i) => {
if (i === setIndex || !isPerformedSet(s)) return;
const w = parseFloat(s.weight);
if (!isNaN(w) && w > previousMax) previousMax = w;
});
if (historyMax > 0 && newWeight > previousMax) {
const exerciseName = workout?.exercises.find((e) => e.id === exerciseId)?.name ?? '';
if (prTimeoutRef.current) clearTimeout(prTimeoutRef.current);
setPrBanner(exerciseName);
            setSessionPRs((list) => (list.includes(exerciseName) ? list : [...list, exerciseName]));
prTimeoutRef.current = setTimeout(() => setPrBanner(null), 3500);
try { if ('vibrate' in navigator) navigator.vibrate([80, 40, 80, 40, 160]); } catch (_) {}
if (ultraAnimationsEnabled) fireConfetti();
}
}
completeSet(exerciseId, setIndex, entry);
const exercise = workout?.exercises.find((e) => e.id === exerciseId);
if (!exercise) return;
// Correction d'une série déjà passée (rouverte via le crayon) : on
// vient d'enregistrer la valeur corrigée, on revient à la position
// réelle de la séance et on s'arrête là — pas de repos relancé, pas
// d'avancée/recul de la progression.
if (editRestoreRef.current) {
const restore = editRestoreRef.current;
editRestoreRef.current = null;
if (restore.editedKey === `${exerciseId}:${setIndex}`) {
// Le repos de cette série s'est terminé PENDANT la correction : personne
// n'a fait avancer la séance (handleTimerComplete a attendu la validation).
// Revenir à la position mémorisée la laissait bloquée sur une série déjà
// validée (« Passer la série » l'aurait alors écrasée) → on avance.
const pk = pendingSetKeyRef.current;
if (timerAlreadyElapsedRef.current && pk && pk.exerciseId === exerciseId && pk.setIndex === setIndex) {
timerAlreadyElapsedRef.current = false;
pendingSetKeyRef.current = null;
advanceSession();
return;
}
restoreSessionPosition(restore.exerciseIndex, restore.setIndex);
// La position mémorisée est une série déjà validée dont le repos s'est terminé
// pendant la correction (sa fin n'a pas fait avancer la séance, le pointeur
// étant ailleurs) : on avance maintenant, sinon plus aucune série n'est active.
const afterRestore = useWorkoutStore.getState();
const restoredEx = workout?.exercises[restore.exerciseIndex];
if (restoredEx && !afterRestore.timer.isRunning
&& afterRestore.session?.exerciseProgress[restoredEx.id]?.[restore.setIndex]?.completed) {
pendingSetKeyRef.current = null;
timerAlreadyElapsedRef.current = false;
advanceSession();
}
return;
}
// Une AUTRE série a été validée : la correction rouverte a été abandonnée
// (ex. « Faire » sur un autre exercice), on poursuit normalement.
}
// Ou va-t-on apres cette serie ? getNextStep gere la rotation A->B->C des
// supersets et tri-sets (voir utils/supersets.ts).
const workoutExercises = workout?.exercises ?? [];
const exIdxNow = workoutExercises.findIndex((e) => e.id === exerciseId);
const stepSession = useWorkoutStore.getState().session;
const step = getNextStep(
workoutExercises,
exIdxNow,
setIndex,
(ex) => stepSession?.exerciseProgress[ex.id]?.length ?? ex.sets,
// Lu dans le store : `session` de la fermeture est périmé (le bouton
// « Repos ajouté » du Programme ne s'appliquait pas).
stepSession?.disabledSupersetGroupIds ?? [],
setDoneIn(stepSession?.exerciseProgress),
);
// Milieu d'un tour de superset/tri-set → aucun repos, on enchaine.
if (!step.rest) {
advanceSession();
return;
}
// Toute dernière série de la séance : un repos ici ne servirait à rien
// (la séance se termine juste après) — on propose plutôt 3 min de
// cardio lent façon retour au calme, voir handleDeloadFinish.
if (isFinalSetOfSession(exerciseId, setIndex)) {
deloadSetKeyRef.current = { exerciseId, setIndex };
setDeloadSeconds(180);
setDeloadRunning(true);
setDeloadActive(true);
return;
}
// Dernière série de l'exercice (mais pas de la séance) : on débloque le
// suivant tout de suite, sans attendre la fin du repos, pour pouvoir
// enchaîner (autre machine, autres muscles) pendant qu'on récupère du
// précédent. Le repos continue de tourner et de s'afficher normalement ;
// on empêche juste sa fin de faire avancer la séance une 2e fois (voir
// handleTimerComplete).
// Le repos peut avoir déjà démarré à la saisie du poids (voir
// handleWeightEntered). S'il s'est déjà terminé pendant qu'on
// remplissait la série, on avance direct sans relancer de repos (y compris
// après la dernière série d'un exercice : le repos a déjà eu lieu).
const isSameSet = pendingSetKeyRef.current?.exerciseId === exerciseId && pendingSetKeyRef.current?.setIndex === setIndex;
if (isSameSet && timerAlreadyElapsedRef.current) {
timerAlreadyElapsedRef.current = false;
pendingSetKeyRef.current = null;
skipTimerAdvanceRef.current = false;
advanceSession();
return;
}
skipTimerAdvanceRef.current = false;
if (step.exerciseIndex !== null && step.exerciseIndex !== exIdxNow) {
skipTimerAdvanceRef.current = true;
advanceSession();
}
// S'il tourne déjà pour cette série, on le laisse continuer.
if (isSameSet && useWorkoutStore.getState().timer.isRunning) {
return;
}
// Priorité : temps custom (auto-appris ou réglé à la main dans la
// liste "Temps de repos par exercice") → temps propre à l'exercice
// (workouts.ts) → défaut global des réglages.
const restSecs = customRestSeconds[exerciseId] ?? exercise.restSeconds ?? defaultRestSeconds;
// Repos nul (ex. échauffement) : startTimer(0) ne démarre rien, donc on
// avance directement plutôt que d'attendre un timer qui ne se lancera
// jamais (sinon la séance reste bloquée sur l'exercice courant).
if (restSecs <= 0) {
advanceSession();
return;
}
timerExerciseRef.current = exerciseId;
pendingSetKeyRef.current = { exerciseId, setIndex };
startTimer(restSecs, pendingSetKeyRef.current);
}, [workout, completeSet, advanceSession, startTimer, customRestSeconds, defaultRestSeconds, history, ultraAnimationsEnabled, fireConfetti, isFinalSetOfSession, restoreSessionPosition]);

// Démarre le repos dès que le poids est saisi (avant même de valider la
// série), pour compter le repos au plus près du moment où la série a
// réellement lieu, plutôt que d'attendre la validation manuelle.
const handleWeightEntered = useCallback((exerciseId: string, setIndex: number) => {
const exercise = workout?.exercises.find((e) => e.id === exerciseId);
if (!exercise) return;
// Pas de repos anticipe au milieu d'un tour de superset/tri-set : on enchaine.
const wIdx = workout?.exercises.findIndex((e) => e.id === exerciseId) ?? -1;
const weSession = useWorkoutStore.getState().session;
if (wIdx >= 0 && workout && !getNextStep(
workout.exercises,
wIdx,
setIndex,
(ex) => weSession?.exerciseProgress[ex.id]?.length ?? ex.sets,
weSession?.disabledSupersetGroupIds ?? [],
setDoneIn(weSession?.exerciseProgress),
).rest) return;
// Toute dernière série de la séance : pas de repos anticipé non plus,
// le deload prendra le relais une fois la série validée.
if (isFinalSetOfSession(exerciseId, setIndex)) return;
// Correction d'une série déjà passée (crayon) : jamais de repos anticipé
// pendant qu'on retape le poids, seul le crayon ré-ouvre l'édition.
if (editRestoreRef.current?.editedKey === `${exerciseId}:${setIndex}`) return;
if (useWorkoutStore.getState().timer.isRunning) return;
const restSecs = customRestSeconds[exerciseId] ?? exercise.restSeconds ?? defaultRestSeconds;
// Repos nul : startTimer(0) ne démarre rien, pas d'état d'attente à poser.
if (restSecs <= 0) return;
timerExerciseRef.current = exerciseId;
pendingSetKeyRef.current = { exerciseId, setIndex };
timerAlreadyElapsedRef.current = false;
skipTimerAdvanceRef.current = false;
startTimer(restSecs, pendingSetKeyRef.current);
}, [workout, customRestSeconds, defaultRestSeconds, startTimer, isFinalSetOfSession]);

// « Passer la série » : pendant le repos qui suit une série validée, la série
// « courante » du store est encore CETTE série validée (la séance n'avance qu'à
// la fin du repos) — le bouton l'écrasait en « passée », puis la fin du repos
// faisait avancer une 2e fois (une série disparaissait sans être vue). On
// avance donc d'abord, et on coupe le repos qui ne correspond plus à rien.
const handleSkipSet = useCallback(() => {
const cur = useWorkoutStore.getState().session;
if (!cur || !workout) return;
const curEx = workout.exercises[cur.currentExerciseIndex];
const pointerDone = !!curEx && !!cur.exerciseProgress[curEx.id]?.[cur.currentSetIndex]?.completed;
const pk = pendingSetKeyRef.current;
const restIsForPointer = !!pk && !!curEx && pk.exerciseId === curEx.id && pk.setIndex === cur.currentSetIndex;
editRestoreRef.current = null;
if (pointerDone || restIsForPointer) {
skipTimer();
pendingSetKeyRef.current = null;
skipTimerAdvanceRef.current = false;
timerAlreadyElapsedRef.current = false;
}
if (pointerDone) {
advanceSession();
const after = useWorkoutStore.getState().session;
if (!after || after.isComplete) return;
}
skipSet();
}, [workout, skipTimer, advanceSession, skipSet]);

// « Passer l'exercice » : le store coupe le repos lui-même, il faut aussi
// oublier l'état d'attente associé (sinon le prochain repos était mal aiguillé).
const handleSkipExercise = useCallback(() => {
pendingSetKeyRef.current = null;
skipTimerAdvanceRef.current = false;
timerAlreadyElapsedRef.current = false;
editRestoreRef.current = null;
skipExercise();
}, [skipExercise]);

// « Annuler le repos » : la série a été validée par erreur (mauvais bouton,
// secousse involontaire, poids ou reps faux). On coupe le repos et on rouvre
// CETTE série pour la refaire ou la corriger. Différent de « Passer le repos » :
// rien n'avance, et le temps passé n'est pas retenu comme nouveau temps de repos.
const handleUndoRest = useCallback(() => {
// Après un rechargement (téléphone verrouillé...), pendingSetKeyRef est reparti de
// zéro, mais le timer persisté garde la trace de la série qui a lancé ce repos —
// contrairement au pointeur de séance, qui a déjà avancé si c'était la dernière
// série d'un exercice (voir plus haut, « on débloque le suivant tout de suite »).
let key = pendingSetKeyRef.current ?? useWorkoutStore.getState().timer.pendingSetKey ?? null;
skipTimer();
pendingSetKeyRef.current = null;
skipTimerAdvanceRef.current = false;
timerAlreadyElapsedRef.current = false;
editRestoreRef.current = null;
const cur = useWorkoutStore.getState().session;
if (!cur || !workout) return;
// Repères vraiment perdus (sauvegarde d'avant ce réglage) : à défaut, le pointeur
// courant reste la meilleure estimation.
if (!key) {
const curEx = workout.exercises[cur.currentExerciseIndex];
if (curEx) key = { exerciseId: curEx.id, setIndex: cur.currentSetIndex };
}
// Repos lancé dès la saisie du poids, série pas encore validée : couper le
// repos suffit, la série est toujours là, prête à être faite.
if (key && cur.exerciseProgress[key.exerciseId]?.[key.setIndex]?.completed) {
// editSet replace aussi le pointeur sur cette série, même si la séance avait
// déjà avancé à l'exercice suivant (dernière série d'un exercice).
editSet(key.exerciseId, key.setIndex);
}
setSessionTab('exercise');
flashUndoToast();
}, [workout, skipTimer, editSet, flashUndoToast]);

// Même chose sur l'écran de retour au calme, qui remplace le repos après la
// toute dernière série : on revient à la séance, sur cette série rouverte.
const handleDeloadUndo = useCallback(() => {
const key = deloadSetKeyRef.current;
deloadSetKeyRef.current = null;
setDeloadActive(false);
if (key) editSet(key.exerciseId, key.setIndex);
flashUndoToast();
}, [editSet, flashUndoToast]);

if (!workout || !session || session.dayId !== dayId) {
return (
<div style={{ height: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-base)' }}>
<p style={{ color: 'var(--text-dim)' }}>Chargement…</p>
</div>
);
}

if (session.isComplete) return <CompletionScreen workout={sessionWorkoutRef.current ?? workout} session={session} onBack={onBack} history={history} />;

// Deload : remplace le dernier repos par 3 min de cardio lent avant de
// clôturer la séance (voir handleSetComplete / isFinalSetOfSession).
if (deloadActive) {
return (
<DeloadScreen
seconds={deloadSeconds}
running={deloadRunning}
onToggleRunning={() => setDeloadRunning((r) => !r)}
onFinish={handleDeloadFinish}
onUndo={deloadSetKeyRef.current ? handleDeloadUndo : undefined}
/>
);
}

  const freeRest = workout.freeRestSeconds ?? FREE_DEFAULT_REST;
  const picker = pickerOpen ? (
    <FreeExerciseSheet
      rest={freeRest}
      onRestChange={setFreeRest}
      onPick={(pick, sets) => { addFreeExercise(pick, sets); setOnIntro(false); setSessionTab('exercise'); setPickerOpen(false); }}
      onClose={() => setPickerOpen(false)}
    />
  ) : null;

  if (isFree && workout.exercises.length === 0) {
    return (
      <div className={isSport ? 'session-v2 ui-sport' : isEpure ? 'session-v2 ui-epure' : isNewStyle ? 'session-v2' : 'screen-ambient'} style={freeStart}>
        <div style={{ width: '100%', maxWidth: 420, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <p style={{ color: 'var(--text-primary)', fontSize: 28, fontWeight: 800 }}>Séance libre</p>
          <p style={{ color: 'var(--text-muted)', fontSize: 14, lineHeight: '20px' }}>Choisis ton temps de repos, puis ajoute tes exercices au fur et à mesure.</p>
          <RestChips value={freeRest} onChange={setFreeRest} />
          <button style={freePrimary} onClick={() => setPickerOpen(true)}>Ajouter un exercice</button>
          <button style={freeSecondary} onClick={() => { abandonSession(); onBack(); }}>Annuler</button>
        </div>
        {picker}
      </div>
    );
  }

const exercises = workout.exercises;
const bodyIntensity = getWorkoutBodyIntensity(workout);
const weekData = getProgressionWeek(currentWeek);
const currentExIdx = session.currentExerciseIndex;
const currentSetIdx = session.currentSetIndex;
const currentEx = exercises[currentExIdx];

// Le repos affiché doit rester rattaché à la série qui l'a réellement
// déclenché, même si la séance a déjà avancé sur l'exercice suivant
// entre-temps (déblocage anticipé pendant le repos de la dernière série
// du précédent, voir handleSetComplete) — sinon la barre de repos et son
// libellé se retrouveraient décalés sur le nouvel exercice actif au lieu
// de rester sur celui qui repose vraiment.
const pendingRestKey = pendingSetKeyRef.current;
const restRefExIdx = pendingRestKey ? exercises.findIndex((e) => e.id === pendingRestKey.exerciseId) : currentExIdx;
const restRefEx = restRefExIdx >= 0 ? exercises[restRefExIdx] : currentEx;
const restRefSetIdx = pendingRestKey ? pendingRestKey.setIndex : currentSetIdx;

const getNextInfo = (): { exercise?: Exercise; setNumber?: number } => {
if (!restRefEx || restRefExIdx < 0) return {};
const step = getNextStep(
exercises,
restRefExIdx,
restRefSetIdx,
(ex) => session.exerciseProgress[ex.id]?.length ?? ex.sets,
session.disabledSupersetGroupIds ?? [],
setDoneIn(session.exerciseProgress),
);
if (step.exerciseIndex === null) return {};
return { exercise: exercises[step.exerciseIndex], setNumber: step.setIndex + 1 };
};
const nextInfo = getNextInfo();

// Plus de window.confirm natif (« OK = terminer, Annuler = autres options »,
// illisible) : une feuille avec des boutons nommés. (Le useState de
// stopSheetOpen est déclaré plus haut, avant les return conditionnels.)
const handleAbandon = () => setStopSheetOpen(true);
const performedSetsCount = Object.values(session.exerciseProgress).flat().filter(isPerformedSet).length;

const totalSets = exercises.reduce((sum, ex) => sum + (session.exerciseProgress[ex.id]?.length ?? ex.sets), 0);
const completedSets = Object.values(session.exerciseProgress).flat().filter((s) => s.completed).length;
const progressPct = totalSets > 0 ? (completedSets / totalSets) * 100 : 0;

// Grouper les exercices en superset pairs
const groupedExercises: (Exercise | Exercise[])[] = [];
// Un groupe est rendu une seule fois, à la place de son premier membre — même si
// ses membres ne se suivent pas (avancer de « pair.length » sautait alors un
// exercice voisin et rendait le groupe en double).
const renderedGroups = new Set<string>();
for (const ex of exercises) {
if (ex.restMode === 'superset' && ex.supersetGroupId) {
if (renderedGroups.has(ex.supersetGroupId)) continue;
renderedGroups.add(ex.supersetGroupId);
groupedExercises.push(exercises.filter(e => e.supersetGroupId === ex.supersetGroupId));
} else {
groupedExercises.push(ex);
}
}

// ── Barre de repos inline : toujours injectée dans la carte de l'exercice
// actuellement actif (garanti visible), soit entre deux séries du même
// exercice, soit après la dernière série avant de passer au suivant.
const stayingSameExercise = restRefEx && nextInfo.exercise?.id === restRefEx.id;
const restBarTargetExerciseId = restRefEx?.id;
const restBarTargetIndex = restRefEx
? (stayingSameExercise
? (nextInfo.setNumber ?? 1) - 1
: (session.exerciseProgress[restRefEx.id]?.length ?? 0))
: undefined;
const restBarLabel = nextInfo.exercise
? (stayingSameExercise ? `Série ${nextInfo.setNumber}` : `Ensuite : ${nextInfo.exercise.name}`)
: undefined;
// Quand on change d'exercice, on affiche la note technique du prochain
// exercice pendant le repos, pour que Léo la lise avant d'attaquer.
const restBarNote = !stayingSameExercise ? nextInfo.exercise?.notes : undefined;

const restBarNode = timerIsRunning ? (
<RestBar
secondsLeft={secondsLeft}
formattedTime={formattedTime}
progress={progress}
finished={secondsLeft <= 0}
nextLabel={restBarLabel}
nextNote={restBarNote}
onSkip={handleSkipRest}
onReduce={handleReduceRest}
onAdd={handleAddRest}
isPaused={isPaused}
onTogglePause={handleToggleRestPause}
onUndo={handleUndoRest}
/>
) : null;

// Bannières d'avant-séance : la séance adaptée reste affichée toute la séance ;
// la note de la dernière fois, les muscles et l'échauffement ne servent qu'au début
// (dans la vue iPad, ils sont dans la première carte, toujours accessible).
const adaptationBannerNode = (
<>
{/* Séance adaptée : on rappelle en permanence qu'on ne fait pas la
séance du programme, avec le détail des modifications au tap. Sans ce
rappel, un « tiens, il manque un exercice » deux semaines plus tard
devient incompréhensible. */}
{sessionAdaptation && sessionAdaptation.summary.length > 0 && (
<div style={adaptBanner}>
<button onClick={() => setAdaptBannerOpen((v) => !v)} style={adaptBannerHead}>
<span style={{ flex: 1, textAlign: 'left' }}>
<span style={adaptBannerTitle}>Séance adaptée</span>
<span style={adaptBannerSub}>
{sessionAdaptation.baseMin} min → {sessionAdaptation.estimatedMin} min · {sessionAdaptation.summary.length} modification{sessionAdaptation.summary.length > 1 ? 's' : ''}
</span>
</span>
<span style={{ color: 'var(--text-dim)', fontSize: 12 }}>{adaptBannerOpen ? '▾' : '▸'}</span>
</button>
{adaptBannerOpen && (
<ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>
{sessionAdaptation.summary.map((line, i) => (
<li key={i} style={adaptBannerLine}>· {line}</li>
))}
</ul>
)}
</div>
)}
</>
);
const preSessionNode = (
<>
{lastSessionNote && (isDeck || (completedSets === 0 && currentExIdx === 0 && currentSetIdx === 0)) && (
<div className="glass-card" style={lastNoteBanner}>
<p style={lastNoteLabel}>Note de la dernière fois</p>
<p style={lastNoteText}>{lastSessionNote}</p>
</div>
)}
{bodyDiagramEnabled && bodyDiagramVisible && (isDeck || (completedSets === 0 && currentExIdx === 0 && currentSetIdx === 0)) && (
<div className="glass-card" style={bodyDiagramCard}>
<div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
<p style={{ color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5 }}>MUSCLES SOLLICITÉS</p>
<button onClick={() => setBodyDiagramVisible(false)} style={bodyDiagramCloseBtn}><IconClose size={14} /></button>
</div>
<BodyDiagram intensity={bodyIntensity} />
</div>
)}
{cardioVisible && (isDeck || (completedSets === 0 && currentExIdx === 0 && currentSetIdx === 0)) && (
<div className="glass-card glass-blue" style={cardioCard}>
<div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: cardioRunning ? 10 : 6 }}>
<span style={{ display: 'inline-flex' }}><IconActivity size={20} color="#5560cc" /></span>
<div style={{ flex: 1 }}>
<p style={{ color: '#5560cc', fontSize: 12, fontWeight: 800, letterSpacing: 0.5 }}>ÉCHAUFFEMENT CARDIO</p>
<p style={{ color: 'var(--text-muted)', fontSize: 11, marginTop: 2 }}>3 minutes avant d'attaquer, pour monter en température.</p>
</div>
</div>
{cardioRunning ? (
<div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
<span style={{ fontSize: 26, fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: cardioSeconds === 0 ? '#4CAF50' : '#5560cc', flex: 1, textAlign: 'center' }}>
{cardioSeconds === 0 ? "C'est bon 💪" : `${Math.floor(cardioSeconds / 60)}:${(cardioSeconds % 60).toString().padStart(2, '0')}`}
</span>
<button onClick={() => setCardioVisible(false)} style={cardioBtnPrimary}>
{cardioSeconds === 0 ? 'Commencer la séance' : 'Passer'}
</button>
</div>
) : (
<div style={{ display: 'flex', gap: 8 }}>
<button onClick={() => setCardioRunning(true)} style={cardioBtnPrimary}>▶ Démarrer</button>
<button onClick={() => setCardioVisible(false)} style={cardioBtnGhost}>Passer</button>
</div>
)}
</div>
)}
</>
);
const sessionBanners = (
<>
{adaptationBannerNode}
{preSessionNode}
</>
);

const nothingToPrepare = !lastSessionNote && !(bodyDiagramEnabled && bodyDiagramVisible) && !cardioVisible;
const introCard = (
<div className="glass-card sv2-card" style={{ marginBottom: 12 }}>
<div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
<span className="sv2-eyebrow">Avant la séance</span>
<p className="sv2-card-name">Échauffement et muscles</p>
</div>
{preSessionNode}
{nothingToPrepare && (
<p style={{ margin: 0, color: 'var(--h-muted, var(--text-muted))', fontSize: 14, lineHeight: '20px' }}>Tout est prêt : glisse vers la gauche pour commencer le premier exercice.</p>
)}
<button onClick={() => setOnIntro(false)} className="sv2-validate" style={{ background: 'var(--grad, linear-gradient(135deg, var(--brand-1), var(--brand-2)))' }}>Commencer le premier exercice</button>
</div>
);

// Vue iPad (SessionDeck) : carte d'un exercice. L'exercice au centre est
// toujours l'exercice en cours ; les voisins sont des aperçus muets (mêmes
// cartes, aucun bouton actif) qui glissent vers le centre pendant un geste.
const deckCard = (cardIdx: number, preview: boolean) => {
const exIdx = cardIdx - 1;
if (exIdx < 0) return introCard;
const exercise = exercises[exIdx];
const entries = session.exerciseProgress[exercise.id] ?? [];
const displayExercise = session.exerciseNameOverrides?.[exercise.id] ? { ...exercise, name: session.exerciseNameOverrides[exercise.id] } : exercise;
if (preview) {
const firstOpen = entries.findIndex((e) => !e.completed);
const noop = () => {};
return (
<Card
exercise={displayExercise}
setEntries={entries}
currentSetIndex={firstOpen === -1 ? Math.max(0, entries.length - 1) : firstOpen}
isActive
currentWeek={currentWeek}
onSetComplete={noop}
onSkipSet={noop}
onSkipExercise={noop}
onAddSet={noop}
// Même signal que la carte vivante : une SetRow qui reçoit « undefined » puis un
// nombre en devenant la carte du centre prend ce changement pour une secousse
// et valide la série toute seule (voir le commentaire dans SetRow.tsx).
validateSignal={shakeSignal}
/>
);
}
// La barre de repos est rattachée à la série qui l'a lancée. Si la séance a déjà
// avancé (déblocage anticipé pendant le repos), cette série est sur une carte
// voisine, invisible ici : on la montre alors sur la carte du centre.
const isCur = exIdx === currentExIdx;
const restElsewhere = restBarNode !== null && restRefExIdx !== currentExIdx && isCur;
const isRestTarget = exercise.id === restBarTargetExerciseId || restElsewhere;
const group = exercise.restMode === 'superset' && exercise.supersetGroupId ? exercises.filter((e) => e.supersetGroupId === exercise.supersetGroupId) : null;
return (
<Card
exercise={displayExercise}
setEntries={entries}
currentSetIndex={isCur ? currentSetIdx : 0}
isActive={isCur}
groupActive={group ? group.some((e) => exercises.indexOf(e) === currentExIdx) : undefined}
currentWeek={currentWeek}
onSetComplete={(setIndex, entry) => handleSetComplete(exercise.id, setIndex, entry)}
onEditSet={(setIndex) => handleEditSet(exercise.id, setIndex)}
onSkipSet={isCur ? handleSkipSet : undefined}
onSkipExercise={isCur ? handleSkipExercise : undefined}
onAddSet={() => addSet(exercise.id)}
onWeightStart={(setIndex) => handleWeightEntered(exercise.id, setIndex)}
onSwitchTo={() => switchToExercise(exercise.id)}
restBar={isRestTarget ? restBarNode : null}
restBarIndex={isRestTarget ? (restElsewhere ? currentSetIdx : restBarTargetIndex) : undefined}
validateSignal={isCur ? shakeSignal : undefined}
/>
);
};

const restKeyNow = pendingRestKey ? `${pendingRestKey.exerciseId}:${pendingRestKey.setIndex}` : null;
const restExIdx = timerIsRunning && restRefExIdx >= 0 && restRefExIdx !== currentExIdx ? restRefExIdx : null;
const pinRest = restExIdx !== null && releasedRestKey !== restKeyNow;
const deckExIdx = pinRest ? (restExIdx as number) : currentExIdx;

// Vue iPad : barre du repos en cours, au-dessus de la progression de la séance.
const deckRestBar = isDeck && timerIsRunning ? (
<DeckRestBar formattedTime={formattedTime} progress={progress} finished={secondsLeft <= 0} isPaused={isPaused} />
) : null;

const deckCards: DeckCard[] = [
{ key: 'intro', title: 'Échauffement et muscles', chip: cardioVisible ? 'À faire' : 'Fait', chipOk: !cardioVisible },
...exercises.map((ex) => {
const entries = session.exerciseProgress[ex.id] ?? [];
const doneN = entries.filter((e) => e.completed).length;
const n = entries.length || ex.sets;
return {
key: ex.id,
title: session.exerciseNameOverrides?.[ex.id] ?? ex.name,
chip: `${doneN}/${n} séries`,
chipOk: n > 0 && doneN === n,
meta: `${ex.sets} × ${ex.targetReps}`,
};
}),
];

const deckNode = (
<>
<div className="deck-banners">
{adaptationBannerNode}
{isFree && <button style={freeSecondary} onClick={() => setPickerOpen(true)}>Ajouter un exercice</button>}
</div>
<SessionDeck
cards={deckCards}
currentIndex={onIntro ? 0 : deckExIdx + 1}
progress={session.exerciseProgress}
startTime={session.startTime}
pausedAt={sessionPausedAt}
renderCard={deckCard}
onSwitch={(i) => {
if (pinRest) setReleasedRestKey(restKeyNow);
if (i === 0) { setOnIntro(true); return; }
setOnIntro(false);
if (i - 1 !== currentExIdx) switchToExercise(exercises[i - 1].id);
}}
onTogglePause={() => (sessionPausedAt !== null ? resumeSession() : pauseSession())}
onStop={handleAbandon}
statsSheet={
<SessionStatsBig
session={session}
workout={workout}
completedSets={completedSets}
totalSets={totalSets}
progressPct={progressPct}
bodyIntensity={bodyIntensity}
prList={sessionPRs}
history={history}
/>
}
renderProgramme={(close) => (
<SessionProgramme
workout={workout}
session={session}
onSwitchTo={(exerciseId) => { setOnIntro(false); switchToExercise(exerciseId); close(); }}
onToggleSupersetRest={toggleSupersetRest}
onSetNameOverride={setExerciseNameOverride}
/>
)}
/>
</>
);

return (
<div className={isSport ? 'session-v2 ui-sport' : isEpure ? 'session-v2 ui-epure' : isNewStyle ? 'session-v2' : 'screen-ambient'} style={{ ...container, flexDirection: isWide ? 'row' : 'column' }}>
{confettiBurst && <ConfettiBurst style={ultraAnimationStyle} />}
{prBanner && (
<div style={prBannerStyle} className={ultraAnimationsEnabled ? 'ultra-pop-glow' : 'fade-in'}>
<RecordMedal size={36} />
<div>
<p style={{ color: '#fff', fontSize: 13, fontWeight: 800 }}>Nouveau record !</p>
<p style={{ color: 'rgba(255,255,255,0.85)', fontSize: 11 }}>{prBanner}</p>
</div>
</div>
)}
{sessionTab === 'exercise' && (
        <div className={isDeck ? 'deck-screen' : undefined} style={isWide ? mainArea : { display: 'contents' }}>
{/* L'en-tête est dans la zone qui défile : les séries passent dessous, et il
s'efface quand on ne touche plus l'écran (voir PixelHeader). Pas en vue iPad,
où il porte la barre de repos et où rien ne défile. */}
<div style={isDeck ? { display: 'contents' } : scrollArea}>
<PixelHeader enabled={!isDeck} hold={showUnitMenu || stopSheetOpen}>
{isNewStyle ? (
<div className="sv2-header">
<div className="sv2-header-row">
<div style={{ flex: 1, minWidth: 0 }}>
<p className="sv2-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{isFree ? 'Libre' : workout.name}</p>
{!isFree && <p style={{ color: 'var(--h-muted)', fontSize: 12, marginTop: 3 }}>Sem. {currentWeek} · RIR {weekData.rir.replace('RIR ', '')}</p>}
</div>
{/* Réglages rapides : les mêmes qu'avant, regroupés dans une pilule. */}
<div className="sv2-quick" role="group" aria-label="Réglages rapides">
<button onClick={() => setThemeMode(theme === 'dark' ? 'light' : 'dark')} title="Mode clair / sombre" aria-label="Mode clair / sombre">
{theme === 'dark' ? <IconMoon size={16} /> : <IconSun size={16} />}
</button>
<button onClick={() => setBeepEnabled(!beepEnabled)} className={beepEnabled ? undefined : 'off'} aria-pressed={beepEnabled} title={beepEnabled ? 'Bip de fin de repos activé' : 'Bip de fin de repos coupé'}>
<IconBell size={16} />
</button>
<button onClick={() => setHapticsEnabled(!hapticsEnabled)} className={hapticsEnabled ? undefined : 'off'} aria-pressed={hapticsEnabled} title={hapticsEnabled ? 'Vibrations activées' : 'Vibrations coupées'}>
<IconVibrate size={16} />
</button>
<button onClick={() => setWakeLockEnabled(!wakeLockEnabled)} className={wakeLockEnabled ? undefined : 'off'} aria-pressed={wakeLockEnabled} title={wakeLockEnabled ? 'Écran maintenu allumé' : "Écran peut s'éteindre"}>
<IconLightbulb size={16} />
</button>
<div style={{ position: 'relative' }}>
<button
onClick={() => {
if (weightUnitToggleStyle === 'menu') {
setShowUnitMenu((v) => !v);
} else {
const next = weightUnit === 'kg' ? 'lbs' : 'kg';
setWeightUnit(next);
if (unitToastTimeoutRef.current) clearTimeout(unitToastTimeoutRef.current);
setUnitToast(next === 'kg' ? 'Unité : Kilogrammes sélectionné' : 'Unité : Livres sélectionné');
unitToastTimeoutRef.current = setTimeout(() => setUnitToast(null), 1400);
}
}}
style={{ fontSize: 10, fontWeight: 800, width: 36 }}
title={weightUnit === 'kg' ? "Unité : kilogrammes — toucher pour passer en livres" : "Unité : livres — toucher pour passer en kilogrammes"}
>
{weightUnitLabel(weightUnit).toUpperCase()}
</button>
{weightUnitToggleStyle === 'menu' && showUnitMenu && (
<>
<div onClick={() => setShowUnitMenu(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
<div className="fade-in" style={{ position: 'absolute', top: 38, right: 0, zIndex: 50, background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)', borderRadius: 10, padding: 4, minWidth: 150, boxShadow: '0 8px 24px rgba(0,0,0,0.4)' }}>
<button
onClick={() => { setWeightUnit('kg'); setShowUnitMenu(false); }}
style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', padding: '8px 10px', background: 'transparent', border: 'none', borderRadius: 6, color: 'var(--text-primary)', fontSize: 13, cursor: 'pointer' }}
>
<span>Kilogrammes (kg)</span>
{weightUnit === 'kg' && <span style={{ color: 'var(--brand-1)', fontWeight: 700 }}>✓</span>}
</button>
<button
onClick={() => { setWeightUnit('lbs'); setShowUnitMenu(false); }}
style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', padding: '8px 10px', background: 'transparent', border: 'none', borderRadius: 6, color: 'var(--text-primary)', fontSize: 13, cursor: 'pointer' }}
>
<span>Livres (lbs)</span>
{weightUnit === 'lbs' && <span style={{ color: 'var(--brand-1)', fontWeight: 700 }}>✓</span>}
</button>
</div>
</>
)}
{weightUnitToggleStyle !== 'menu' && unitToast && (
<div className="fade-in" style={{ position: 'absolute', top: 38, right: 0, zIndex: 50, background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)', borderRadius: 8, padding: '6px 12px', color: 'var(--text-primary)', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', boxShadow: '0 8px 24px rgba(0,0,0,0.4)' }}>
{unitToast}
</div>
)}
</div>
</div>
<button onClick={onOpenSettings} className="sv2-round" title="Réglages (sans quitter la séance)" aria-label="Réglages"><IconSettings size={17} /></button>
</div>
{deckRestBar}
{/* Progression : un segment par exercice, à la largeur de son nombre de séries. */}
<div className="sv2-prog">
<strong>{completedSets}<i> / {totalSets} séries</i></strong>
<div className="sv2-segs">
{exercises.map((ex) => {
const entries = session.exerciseProgress[ex.id] ?? [];
const n = entries.length || ex.sets;
const doneN = entries.filter((e) => e.completed).length;
return <div key={ex.id} style={{ flex: n }}><i style={{ width: `${Math.min(100, (doneN / n) * 100)}%` }} /></div>;
})}
</div>
</div>
{/* Vue iPad : durée et tonnage sont déjà sous la carte « précédent » (SessionDeck). */}
{isSport && !isDeck && (
<SportLiveStats startTime={session.startTime} pausedAt={sessionPausedAt} exerciseProgress={session.exerciseProgress} dayId={session.dayId} history={history} />
)}
</div>
) : (
<>
<div style={headerBar}>
<div style={{ flex: 1, minWidth: 0 }}>
<p style={{ color: 'var(--text-primary)', fontSize: 16, fontWeight: 800, lineHeight: '20px', letterSpacing: -0.3 }}>{workout.name}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 12 }}>
{completedSets}/{totalSets} séries{!isFree && <> · SEM. {currentWeek} · RIR {weekData.rir.replace('RIR ', '')}<InfoTip term="RIR" size={14} /></>}
</p>
</div>
<button onClick={onOpenSettings} className="glass-icon" style={settingsBtn} title="Réglages (sans quitter la séance)"><span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><IconSettings size={18} /></span></button>
<div style={{ width: 52, height: 5, background: 'var(--bg-elevated)', borderRadius: 3, overflow: 'hidden', flexShrink: 0 }}>
<div style={{ height: '100%', width: `${progressPct}%`, background: 'linear-gradient(90deg, var(--brand-1), var(--brand-2))', borderRadius: 3, transition: 'width 0.3s', boxShadow: '0 0 8px rgba(var(--brand-1-rgb),0.4)' }} />
</div>
<span style={{ color: 'var(--text-dim)', fontSize: 11, fontWeight: 700, flexShrink: 0 }}>{Math.round(progressPct)}%</span>
</div>

{deckRestBar}
{/* Boutons d'action rapide — accès direct à quelques réglages fréquents
sans quitter la séance (thème, bip, vibrations, écran allumé). Le ⚙️
ci-dessus reste disponible pour tout le reste des Réglages. */}
<div style={quickActionsBar}>
<button
onClick={() => setThemeMode(theme === 'dark' ? 'light' : 'dark')}
className="glass-icon" style={quickActionBtn}
title="Mode clair / sombre"
>
{theme === 'dark' ? <IconMoon size={18} /> : <IconSun size={18} />}
</button>
<button
onClick={() => setBeepEnabled(!beepEnabled)}
className="glass-icon" style={{ ...quickActionBtn, opacity: beepEnabled ? 1 : 0.4 }}
title={beepEnabled ? 'Bip de fin de repos activé' : 'Bip de fin de repos coupé'}
>
<span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><IconBell size={18} /></span>
</button>
<button
onClick={() => setHapticsEnabled(!hapticsEnabled)}
className="glass-icon" style={{ ...quickActionBtn, opacity: hapticsEnabled ? 1 : 0.4 }}
title={hapticsEnabled ? 'Vibrations activées' : 'Vibrations coupées'}
>
<span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><IconVibrate size={18} /></span>
</button>
<button
onClick={() => setWakeLockEnabled(!wakeLockEnabled)}
className="glass-icon" style={{ ...quickActionBtn, opacity: wakeLockEnabled ? 1 : 0.4 }}
title={wakeLockEnabled ? "Écran maintenu allumé" : "Écran peut s'éteindre"}
>
<span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><IconLightbulb size={18} /></span>
</button>
<div style={{ position: 'relative' }}>
<button
onClick={() => {
if (weightUnitToggleStyle === 'menu') {
setShowUnitMenu((v) => !v);
} else {
const next = weightUnit === 'kg' ? 'lbs' : 'kg';
setWeightUnit(next);
if (unitToastTimeoutRef.current) clearTimeout(unitToastTimeoutRef.current);
setUnitToast(next === 'kg' ? 'Unité : Kilogrammes sélectionné' : 'Unité : Livres sélectionné');
unitToastTimeoutRef.current = setTimeout(() => setUnitToast(null), 1400);
}
}}
className="glass-icon" style={quickActionBtn}
title={weightUnit === 'kg' ? "Unité : kilogrammes — toucher pour passer en livres" : "Unité : livres — toucher pour passer en kilogrammes"}
>
<span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><IconScale size={18} /></span>
</button>
{weightUnitToggleStyle === 'menu' && showUnitMenu && (
<>
<div onClick={() => setShowUnitMenu(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
<div className="fade-in" style={{ position: 'absolute', top: 38, left: 0, zIndex: 50, background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)', borderRadius: 10, padding: 4, minWidth: 150, boxShadow: '0 8px 24px rgba(0,0,0,0.4)' }}>
<button
onClick={() => { setWeightUnit('kg'); setShowUnitMenu(false); }}
style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', padding: '8px 10px', background: 'transparent', border: 'none', borderRadius: 6, color: 'var(--text-primary)', fontSize: 13, cursor: 'pointer' }}
>
<span>Kilogrammes (kg)</span>
{weightUnit === 'kg' && <span style={{ color: 'var(--brand-1)', fontWeight: 700 }}>✓</span>}
</button>
<button
onClick={() => { setWeightUnit('lbs'); setShowUnitMenu(false); }}
style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', padding: '8px 10px', background: 'transparent', border: 'none', borderRadius: 6, color: 'var(--text-primary)', fontSize: 13, cursor: 'pointer' }}
>
<span>Livres (lbs)</span>
{weightUnit === 'lbs' && <span style={{ color: 'var(--brand-1)', fontWeight: 700 }}>✓</span>}
</button>
</div>
</>
)}
{weightUnitToggleStyle !== 'menu' && unitToast && (
<div className="fade-in" style={{ position: 'absolute', top: 38, left: '50%', transform: 'translateX(-50%)', zIndex: 50, background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)', borderRadius: 8, padding: '6px 12px', color: 'var(--text-primary)', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', boxShadow: '0 8px 24px rgba(0,0,0,0.4)' }}>
{unitToast}
</div>
)}
</div>
</div>
</>
)}
</PixelHeader>

{isDeck ? deckNode : (
<div style={{ maxWidth: 480, margin: '0 auto', padding: '16px 16px 80px' }}>
{sessionBanners}
{groupedExercises.map((item) => {
if (Array.isArray(item)) {
// Groupe superset → encadré rouge foncé
// Vrai dès qu'UN membre du groupe est l'exercice actif : sert à garder
// TOUS les membres du groupe dépliés (séries + barre de repos) pendant
// tout le tour, pas seulement celui dont c'est littéralement le tour —
// sinon un membre déjà entamé (allDone=false) mais pas actif à cet
// instant précis repasse en carte repliée, et sa propre barre de repos
// (rattachée à lui) disparaît de l'écran. Voir ExerciseCard.groupActive.
const groupIsInPlay = item.some((e) => exercises.indexOf(e) === currentExIdx);
return (
<div key={item[0].supersetGroupId} style={ssGroup}>
<div style={ssLabel}><span style={{ fontSize: 10 }}>⟳</span> {item.length >= 3 ? 'TRI-SET' : 'SUPERSET'}</div>
{item.map((exercise, idx) => {
const exIdx = exercises.indexOf(exercise);
const isRestTarget = exercise.id === restBarTargetExerciseId;
const displayExercise = session.exerciseNameOverrides?.[exercise.id] ? { ...exercise, name: session.exerciseNameOverrides[exercise.id] } : exercise;
return (
<React.Fragment key={exercise.id}>
{/* Lien entre les membres du superset : une bille y circule tant que le groupe est en cours. */}
{idx > 0 && <div className="ss-link" data-play={groupIsInPlay} aria-hidden="true"><i /></div>}
<Card
exercise={displayExercise}
setEntries={session.exerciseProgress[exercise.id] ?? []}
currentSetIndex={exIdx === currentExIdx ? currentSetIdx : 0}
isActive={exIdx === currentExIdx}
groupActive={groupIsInPlay}
currentWeek={currentWeek}
onSetComplete={(setIndex, entry) => handleSetComplete(exercise.id, setIndex, entry)}
onEditSet={(setIndex) => handleEditSet(exercise.id, setIndex)}
onSkipSet={exIdx === currentExIdx ? handleSkipSet : undefined}
onSkipExercise={exIdx === currentExIdx ? handleSkipExercise : undefined}
onAddSet={() => addSet(exercise.id)}
onWeightStart={(setIndex) => handleWeightEntered(exercise.id, setIndex)}
onSwitchTo={() => switchToExercise(exercise.id)}
restBar={isRestTarget ? restBarNode : null}
restBarIndex={isRestTarget ? restBarTargetIndex : undefined}
validateSignal={exIdx === currentExIdx ? shakeSignal : undefined}
/>
</React.Fragment>
);
})}
</div>
);
}
// Exercice normal
const exercise = item;
const exIdx = exercises.indexOf(exercise);
const isRestTarget = exercise.id === restBarTargetExerciseId;
const displayExercise = session.exerciseNameOverrides?.[exercise.id] ? { ...exercise, name: session.exerciseNameOverrides[exercise.id] } : exercise;
return (
<Card
key={exercise.id}
exercise={displayExercise}
setEntries={session.exerciseProgress[exercise.id] ?? []}
currentSetIndex={exIdx === currentExIdx ? currentSetIdx : 0}
isActive={exIdx === currentExIdx}
currentWeek={currentWeek}
onSetComplete={(setIndex, entry) => handleSetComplete(exercise.id, setIndex, entry)}
onEditSet={(setIndex) => handleEditSet(exercise.id, setIndex)}
onSkipSet={exIdx === currentExIdx ? handleSkipSet : undefined}
onSkipExercise={exIdx === currentExIdx ? handleSkipExercise : undefined}
onAddSet={() => addSet(exercise.id)}
onWeightStart={(setIndex) => handleWeightEntered(exercise.id, setIndex)}
onSwitchTo={() => switchToExercise(exercise.id)}
restBar={isRestTarget ? restBarNode : null}
restBarIndex={isRestTarget ? restBarTargetIndex : undefined}
validateSignal={exIdx === currentExIdx ? shakeSignal : undefined}
/>
);
})}
{isFree && (
<div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
<button style={freePrimary} onClick={() => setPickerOpen(true)}>Ajouter un exercice</button>
<button style={freeSecondary} onClick={handleAbandon}>Terminer la séance</button>
</div>
)}
</div>
)}
</div>
</div>

)}
        {sessionTab === 'exercise' && !isDeck && (
          <StatsPanel startTime={session.startTime} compact={!isWide} />
        )}
        {sessionTab === 'stats' && (
          <SessionStatsBig
            session={session}
            workout={workout}
            completedSets={completedSets}
            totalSets={totalSets}
            progressPct={progressPct}
            bodyIntensity={bodyIntensity}
            prList={sessionPRs}
            history={history}
          />
        )}
        {sessionTab === 'programme' && (
          <SessionProgramme
            workout={workout}
            session={session}
            onSwitchTo={(exerciseId) => { switchToExercise(exerciseId); setSessionTab('exercise'); }}
            onToggleSupersetRest={toggleSupersetRest}
            onSetNameOverride={setExerciseNameOverride}
          />
        )}
        {sessionTab === 'repos' && timerIsRunning && (
          <SessionRestBig
            secondsLeft={secondsLeft}
            formattedTime={formattedTime}
            progress={progress}
            finished={secondsLeft <= 0}
            nextLabel={restBarLabel}
            nextNote={restBarNote}
            onSkip={handleSkipRest}
            onReduce={handleReduceRest}
            onAdd={handleAddRest}
            isPaused={isPaused}
            onTogglePause={handleToggleRestPause}
            onUndo={handleUndoRest}
          />
        )}
        {shakeToast && (
          <>
            <div className="shake-flash" aria-hidden="true" />
            <div className="fade-in" style={shakeToastStyle}>
              <span className="shake-ico" aria-hidden="true"><IconVibrate size={15} /></span> Série validée — secousse détectée
            </div>
          </>
        )}
        {undoToast && (
          <div className="fade-in" style={shakeToastStyle} role="status">
            ↶ Repos annulé — série rouverte
          </div>
        )}
        {!isDeck && (
<SessionTabBar
active={sessionTab}
onChange={setSessionTab}
restActive={timerIsRunning}
isPaused={sessionPausedAt !== null}
onTogglePause={() => (sessionPausedAt !== null ? resumeSession() : pauseSession())}
onStop={handleAbandon}
/>
)}
{picker}
{stopSheetOpen && (
<div style={stopOverlay} onClick={() => setStopSheetOpen(false)}>
<div style={stopSheet} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Arrêter la séance">
<p style={{ color: 'var(--text-primary)', fontSize: 17, fontWeight: 800, marginBottom: 6 }}>Arrêter la séance ?</p>
<p style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: '19px', marginBottom: 16 }}>
{performedSetsCount > 0
? `Tu as fait ${performedSetsCount} série${performedSetsCount > 1 ? 's' : ''}. Tu peux les garder dans ton historique ou tout effacer.`
: 'Tu n\'as pas encore validé de série : rien ne sera enregistré.'}
</p>
{performedSetsCount > 0 && (
<button style={{ ...stopBtn, background: 'linear-gradient(135deg, #4CAF50, #3a8c3d)', color: '#fff', border: 'none' }}
onClick={() => { setStopSheetOpen(false); finishSession(); }}>
Terminer et enregistrer
</button>
)}
<button style={{ ...stopBtn, color: '#f55555' }}
onClick={() => { setStopSheetOpen(false); abandonSession(); onBack(); }}>
{performedSetsCount > 0 ? 'Abandonner sans enregistrer' : 'Abandonner la séance'}
</button>
<button style={{ ...stopBtn, color: 'var(--text-muted)' }} onClick={() => setStopSheetOpen(false)}>
Continuer la séance
</button>
</div>
</div>
)}
</div>
);
};

// ─── Schéma corps humain ──────────────────────────────────────────────────

const freeStart: React.CSSProperties = { height: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, background: 'var(--bg-base)' };
const freePrimary: React.CSSProperties = { width: '100%', padding: '14px 16px', borderRadius: 14, border: 'none', background: 'linear-gradient(135deg, var(--brand-1), var(--brand-2))', color: '#fff', fontSize: 15, fontWeight: 800, cursor: 'pointer' };
const freeSecondary: React.CSSProperties = { width: '100%', padding: '13px 16px', borderRadius: 14, border: '1px solid var(--border-subtle)', background: 'transparent', color: 'var(--text-primary)', fontSize: 14, fontWeight: 700, cursor: 'pointer' };

const stopOverlay: React.CSSProperties = {
position: 'fixed', inset: 0, zIndex: 300, background: 'rgba(0,0,0,0.55)',
display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
};
const stopSheet: React.CSSProperties = {
width: '100%', maxWidth: 440, background: 'var(--bg-surface)', borderRadius: '22px 22px 0 0',
padding: '20px 18px calc(18px + env(safe-area-inset-bottom))', display: 'flex', flexDirection: 'column', gap: 8,
};
const stopBtn: React.CSSProperties = {
width: '100%', padding: '13px 10px', borderRadius: 12, fontSize: 14, fontWeight: 700, cursor: 'pointer',
background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
};
const bodyDiagramCard: React.CSSProperties = {
borderRadius: 26, padding: '16px 16px', marginBottom: 14,
};
const bodyDiagramCloseBtn: React.CSSProperties = {
width: 22, height: 22, borderRadius: 7, background: 'var(--bg-elevated)',
color: 'var(--text-dim)', fontSize: 11, display: 'flex', alignItems: 'center',
justifyContent: 'center', cursor: 'pointer', flexShrink: 0,
};

// ─── Échauffement cardio ─────────────────────────────────────────────────

const cardioCard: React.CSSProperties = {
borderRadius: 26, padding: '16px 16px', marginBottom: 14,
};
const lastNoteBanner: React.CSSProperties = {
borderRadius: 26, padding: '16px 16px', marginBottom: 14,
};
const lastNoteLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5, marginBottom: 6 };
const lastNoteText: React.CSSProperties = { color: 'var(--text-primary)', fontSize: 13, lineHeight: '18px', fontStyle: 'italic' };
const cardioBtnPrimary: React.CSSProperties = {
flex: 1, background: 'linear-gradient(135deg, #5560cc, #3d47a0)', color: '#fff',
borderRadius: 12, padding: '10px 8px', fontSize: 13, fontWeight: 700, cursor: 'pointer',
boxShadow: '0 3px 12px rgba(85,96,204,0.3)',
};
const cardioBtnGhost: React.CSSProperties = {
flex: 1, background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
color: 'var(--text-muted)', borderRadius: 12, padding: '10px 8px', fontSize: 13, fontWeight: 700, cursor: 'pointer',
};

// ─── Styles groupes SS ─────────────────────────────────────────────────────

const ssGroup: React.CSSProperties = {
border: '2px solid #7a1010',
borderRadius: 22,
padding: '4px 6px 6px',
marginBottom: 10,
background: 'rgba(122,16,16,0.06)',
};
const ssLabel: React.CSSProperties = {
color: '#b83030',
fontSize: 10, fontWeight: 800, letterSpacing: 2,
padding: '4px 8px 6px',
display: 'flex', alignItems: 'center', gap: 4,
};

// ─── Deload / retour au calme (remplace le dernier repos) ──────────────────

const DeloadScreen: React.FC<{
seconds: number;
running: boolean;
onToggleRunning: () => void;
onFinish: () => void;
onUndo?: () => void;
}> = ({ seconds, running, onToggleRunning, onFinish, onUndo }) => {
const screenClass = useScreenClass();
const isDone = seconds === 0;
return (
<div className={screenClass} style={completeScreen}>
<div style={{ maxWidth: 380, width: '100%', textAlign: 'center' }}>
<div style={deloadBadge}><span style={{ display: 'inline-flex' }}><IconWind size={40} color="#4CAF50" /></span></div>
<h2 style={{ color: 'var(--text-primary)', fontSize: 22, fontWeight: 800, marginBottom: 6, letterSpacing: -0.5 }}>
Retour au calme
</h2>
<p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 24, lineHeight: '18px' }}>
Dernière série terminée — 3 minutes de cardio lent (marche, vélo doux) pour redescendre en douceur avant de clôturer la séance.
</p>
<p style={{ fontSize: 40, fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: '#4CAF50', marginBottom: 20 }}>
{isDone ? "C'est bon 💪" : `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')}`}
</p>
<div style={{ display: 'flex', gap: 10 }}>
<button onClick={onToggleRunning} style={deloadBtnGhost}>{running ? '⏸ Pause' : '▶ Reprendre'}</button>
<button onClick={onFinish} style={deloadBtnPrimary}>{isDone ? 'Terminer la séance' : 'Passer et terminer'}</button>
</div>
{onUndo && (
<button onClick={onUndo} style={deloadBtnUndo} title="Dernière série validée par erreur : la rouvrir pour la refaire ou la corriger">
↶ Annuler — rouvrir la dernière série
</button>
)}
</div>
</div>
);
};
const deloadBadge: React.CSSProperties = {
width: 80, height: 80, borderRadius: 22,
background: 'rgba(76,175,80,0.12)', border: '1px solid rgba(76,175,80,0.3)',
display: 'flex', alignItems: 'center', justifyContent: 'center',
margin: '0 auto 16px', boxShadow: '0 8px 24px rgba(76,175,80,0.15)',
};
const deloadBtnPrimary: React.CSSProperties = {
flex: 1, background: 'linear-gradient(135deg, #4CAF50, #3a8c3d)', color: '#fff',
borderRadius: 12, padding: '12px 8px', fontSize: 13, fontWeight: 700, cursor: 'pointer',
boxShadow: '0 3px 12px rgba(76,175,80,0.3)',
};
const deloadBtnUndo: React.CSSProperties = {
width: '100%', marginTop: 12, background: 'none', padding: '8px 12px',
color: 'var(--text-muted)', fontSize: 12.5, fontWeight: 700, cursor: 'pointer',
};
const deloadBtnGhost: React.CSSProperties = {
flex: 1, background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
color: 'var(--text-muted)', borderRadius: 12, padding: '12px 8px', fontSize: 13, fontWeight: 700, cursor: 'pointer',
};

// ─── Écran de fin ────────────────────────────────────────────────────────────

const RPE_LABELS: Record<number, string> = {
1: 'Très facile', 2: 'Très facile', 3: 'Facile', 4: 'Facile',
5: 'Modéré', 6: 'Modéré', 7: 'Dur', 8: 'Dur', 9: 'Très dur', 10: 'Maximal',
};

const CompletionScreen: React.FC<{
workout: NonNullable<ReturnType<typeof getWorkout>>;
session: { startTime: number; exerciseProgress: ExerciseProgress; dayId: string; isComplete: boolean; currentExerciseIndex: number; currentSetIndex: number; disabledSupersetGroupIds?: string[] };
onBack: () => void;
history: HistoryEntry[];
}> = ({ workout, session, onBack, history }) => {
const updateLastSessionRPE = useWorkoutStore((s) => s.updateLastSessionRPE);
const updateLastSessionNote = useWorkoutStore((s) => s.updateLastSessionNote);
const caloriesPerHour = useWorkoutStore((s) => s.caloriesPerHour);
const customRestSeconds = useWorkoutStore((s) => s.customRestSeconds);
const defaultRestSeconds = useWorkoutStore((s) => s.defaultRestSeconds);
const ultraAnimationsEnabled = useWorkoutStore((s) => s.ultraAnimationsEnabled);
const ultraAnimationStyle = useWorkoutStore((s) => s.ultraAnimationStyle);
const [rpe, setRpe] = useState<number | null>(null);
const [note, setNote] = useState('');
const [sharing, setSharing] = useState(false);
const weightUnit = useWorkoutStore((s) => s.weightUnit);
const setWeightUnit = useWorkoutStore((s) => s.setWeightUnit);
const screenClass = useScreenClass();
const gym = useActiveGym();
// Grosse pluie de confettis à l'arrivée sur l'écran de fin, uniquement en
// mode "Ultra animations" — se retire tout seul après ~2.2s.
const [showConfetti, setShowConfetti] = useState(ultraAnimationsEnabled);
useEffect(() => {
if (!ultraAnimationsEnabled) return;
const t = setTimeout(() => setShowConfetti(false), 2200);
return () => clearTimeout(t);
}, [ultraAnimationsEnabled]);

// Séries prévues au programme vs séries réellement faites : le récap affichait
// le prévu (« 21 séries ») même quand une seule avait été validée.
const plannedSets = workout.exercises.reduce((sum, ex) => sum + ex.sets, 0);
const totalSets = Object.values(session.exerciseProgress).flat().filter(isPerformedSet).length;
// Séance écourtée : moins de la moitié du prévu. On ne la juge ni ne la compare
// à une séance complète (-95 % de tonnage n'aurait aucun sens).
// Séance libre : rien n'était prévu, elle ne peut pas être « écourtée ».
const isFree = isFreeWorkoutId(session.dayId);
const isPartialSession = !isFree && totalSets < plannedSets / 2;
// Durée figée à celle enregistrée dans l'historique à la fin de la séance : avec
// Date.now() à chaque rendu, elle grimpait pendant qu'on saisissait RPE et note,
// et la charge d'entraînement (RPE × durée) ne correspondait plus à l'historique.
const [fallbackNow] = useState(() => Date.now());
const savedEntry = history.find((h) => h.id === `${session.dayId}-${session.startTime}`);
const durationMs = savedEntry?.durationMs ?? Math.max(0, fallbackNow - session.startTime);
const durationMin = Math.round(durationMs / 60000);
const cal = Math.round((caloriesPerHour / 60) * durationMin);
const tonnage = computeTonnage(session.exerciseProgress);
const comparison = compareSessionToHistory(history, session.dayId, tonnage);
// Tonnage stocké en kg : on l'affiche dans l'unité choisie (comme l'onglet Stats).
const toDisplayTonnage = (kg: number) => (weightUnit === 'lbs' ? Math.round(kgToLbs(kg)) : kg);

// Estimation du temps de repos total : on ne connaît pas le temps réel
// écoulé série par série, donc on additionne le temps de repos "prévu"
// (custom si réglé, sinon celui de l'exercice, sinon le défaut) pour
// chaque série effectivement complétée — en excluant les séries "ordre 1"
// d'un superset (jamais de repos après) et la toute dernière série de la
// séance (remplacée par le deload, plus par un repos classique).
const totalRestSeconds = workout.exercises.reduce((sum, ex, exIdx) => {
if (ex.restMode === 'superset' && ex.supersetOrder === 1 && !(session.disabledSupersetGroupIds ?? []).includes(ex.supersetGroupId ?? '')) return sum;
const entries = session.exerciseProgress[ex.id] ?? [];
const completedCount = entries.filter((e) => e.completed).length;
if (completedCount === 0) return sum;
const isLastExercise = exIdx === workout.exercises.length - 1;
const restsForThisExercise = isLastExercise ? Math.max(0, completedCount - 1) : completedCount;
const restSecs = customRestSeconds[ex.id] ?? ex.restSeconds ?? defaultRestSeconds;
return sum + restsForThisExercise * restSecs;
}, 0);
const restMin = Math.round(totalRestSeconds / 60);

const allEntries = workout.exercises.flatMap((ex) =>
(session.exerciseProgress[ex.id] ?? []).filter((e) => e.completed && e.reps !== '—').map((e) => ({ reps: e.reps, targetReps: ex.targetReps }))
);
const outOfRangeCount = allEntries.filter((e) => isRepOutOfRange(e.reps, e.targetReps)).length;
const pct = allEntries.length > 0 ? outOfRangeCount / allEntries.length : 0;

const getRec = () => {
if (isFree) return { icon: <IconTarget size={20} color="#4CAF50" />, title: 'Séance enregistrée', detail: 'Tes charges sont gardées pour la prochaine fois.', color: '#4CAF50' };
if (isPartialSession) return { icon: <IconTarget size={20} color="#9b9b9b" />, title: 'Séance écourtée', detail: 'Pas grave : chaque série compte. Reprends là où tu t\'es arrêté à la prochaine séance.', color: '#9b9b9b' };
if (pct > 0.35) return { icon: <IconScale size={20} color="#f5a623" />, title: 'Calibration poids requise', detail: `${outOfRangeCount} série(s) hors plage cible. Ajuste les charges de ±2.5 kg.`, color: '#f5a623' };
if (pct > 0.1) return { icon: <IconThumbsUp size={20} color="#e8a020" />, title: 'Bonne séance, quelques ajustements', detail: `${outOfRangeCount} série(s) légèrement hors cible. Surveille la semaine prochaine.`, color: '#e8a020' };
return { icon: <IconTarget size={20} color="#4CAF50" />, title: 'Exécution parfaite !', detail: 'Toutes les séries dans la plage cible. +2.5 kg envisageable la semaine prochaine.', color: '#4CAF50' };
};
const rec = getRec();

// « La prochaine fois » : une suggestion par exercice fait, tirée de la
// séance qui vient de finir (marche donc dès la toute première séance).
const nextTime = workout.exercises.flatMap((ex) => {
const sets = session.exerciseProgress[ex.id] ?? [];
if (!sets.some(isPerformedSet)) return [];
const barType = usesBarbell(ex);
const incrementKg = barType === 'Barre' || barType === 'Barre EZ'
? Math.min(...gym.plates) * 2
: gym.otherIncrementKg;
const tip = getNextTimeSuggestion(
sets, ex.targetReps, ex.sets,
isFinite(incrementKg) ? incrementKg : gym.otherIncrementKg,
(kg) => `${formatWeightForDisplay(String(kg), weightUnit).replace('.', ',')} ${weightUnitLabel(weightUnit)}`
);
return tip ? [{ id: ex.id, name: (session as { exerciseNameOverrides?: Record<string, string> }).exerciseNameOverrides?.[ex.id] ?? ex.name, tip }] : [];
});

const handleSelectRpe = (value: number) => {
setRpe(value);
const trainingLoad = computeTrainingLoad(value, durationMs);
updateLastSessionRPE(value, tonnage, trainingLoad);
};

const handleShare = async () => {
if (sharing) return;
setSharing(true);
try {
const completedSetsCount = Object.values(session.exerciseProgress).reduce(
(sum, sets) => sum + sets.filter(isPerformedSet).length,
0
);
const tonnageDisplayShare = toDisplayTonnage(tonnage);
const dateLabel = new Date(session.startTime).toLocaleDateString('fr-FR', {
weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
});
const blob = await buildSessionRecapImage({
workoutName: workout.name,
dateLabel,
durationMin,
tonnageDisplay: tonnageDisplayShare,
weightUnit,
completedSets: completedSetsCount,
totalSets: plannedSets,
calories: cal,
tonnagePctVsPrevious: comparison.tonnagePctVsPrevious,
prNames: [],
});
await shareOrDownloadRecapImage(
blob,
'ppl-tracker-seance.png',
'Ma séance PPL Tracker',
workout.name + ' - ' + tonnageDisplayShare + ' ' + weightUnitLabel(weightUnit) + ' soulevés !'
);
} catch (err) {
console.error('share recap failed', err);
} finally {
setSharing(false);
}
};

return (
<div className={screenClass} style={completeScreen}>
{showConfetti && <ConfettiBurst count={40} style={ultraAnimationStyle} />}
<div style={{ maxWidth: 400, width: '100%' }}>
<div style={{ textAlign: 'center', marginBottom: 28 }}>
<div
style={trophyBadge}
className={ultraAnimationsEnabled ? 'ultra-pop-glow' : undefined}
><span style={{ display: 'inline-flex' }}><IconTrophy size={44} /></span></div>
<h2 style={{ color: 'var(--text-primary)', fontSize: 24, fontWeight: 800, marginBottom: 6, letterSpacing: -0.5 }}>Séance terminée !</h2>
<p style={{ color: 'var(--brand-1)', fontSize: 17, fontWeight: 700, marginBottom: 2 }}>{workout.name}</p>
<p style={{ color: 'var(--text-muted)', fontSize: 13 }}>{totalSets} série{totalSets > 1 ? 's' : ''} · {durationMin} min</p>
</div>

<div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
<div style={ultraAnimationsEnabled ? { ...statBlock, animationDelay: '0s' } : statBlock} className={ultraAnimationsEnabled ? 'ultra-stat-in' : 'bilan-in'}>
<span style={{ display: 'inline-flex' }}><IconClock size={22} color="#4CAF50" /></span>
<span style={{ color: '#4CAF50', fontSize: 20, fontWeight: 200 }}><RollNumber value={String(durationMin)} animate delay={200} /><span style={{ fontSize: 11 }}> min</span></span>
<span style={{ color: 'var(--text-dim)', fontSize: 9, letterSpacing: 1 }}>DURÉE</span>
</div>
<div style={ultraAnimationsEnabled ? { ...statBlock, animationDelay: '0.08s' } : statBlock} className={ultraAnimationsEnabled ? 'ultra-stat-in' : 'bilan-in'}>
<span style={{ display: 'inline-flex' }}><IconFlame size={22} color="#e8a020" /></span>
<span style={{ color: '#e8a020', fontSize: 20, fontWeight: 200 }}><RollNumber value={String(cal)} animate delay={300} /><span style={{ fontSize: 11 }}> kcal</span></span>
<span style={{ color: 'var(--text-dim)', fontSize: 9, letterSpacing: 1 }}>CALORIES</span>
</div>
<div style={ultraAnimationsEnabled ? { ...statBlock, animationDelay: '0.16s' } : statBlock} className={ultraAnimationsEnabled ? 'ultra-stat-in' : 'bilan-in'}>
<span style={{ display: 'inline-flex' }}><IconDumbbell size={22} color="#9b27af" /></span>
<span style={{ color: '#9b27af', fontSize: 20, fontWeight: 200 }}><RollNumber value={String(totalSets)} animate delay={400} /></span>
<span style={{ color: 'var(--text-dim)', fontSize: 9, letterSpacing: 1 }}>SÉRIES</span>
</div>
{totalRestSeconds > 0 && (
<div style={ultraAnimationsEnabled ? { ...statBlock, animationDelay: '0.20s' } : statBlock} className={ultraAnimationsEnabled ? 'ultra-stat-in' : 'bilan-in'}>
<span style={{ display: 'inline-flex' }}><IconMoon size={22} color="#4fa8e0" /></span>
<span style={{ color: '#4fa8e0', fontSize: 20, fontWeight: 200 }}><RollNumber value={String(restMin)} animate delay={500} /><span style={{ fontSize: 11 }}> min</span></span>
<span style={{ color: 'var(--text-dim)', fontSize: 9, letterSpacing: 1 }}>REPOS</span>
</div>
)}
{tonnage > 0 && (
<div style={ultraAnimationsEnabled ? { ...statBlock, animationDelay: '0.24s' } : statBlock} className={ultraAnimationsEnabled ? 'ultra-stat-in' : 'bilan-in'}>
<span style={{ display: 'inline-flex' }}><IconPlate size={22} color="#5560cc" /></span>
<span style={{ color: '#5560cc', fontSize: 20, fontWeight: 200 }}>{toDisplayTonnage(tonnage)}<span style={{ fontSize: 11 }}> {weightUnitLabel(weightUnit)}</span></span>
<span style={{ color: 'var(--text-dim)', fontSize: 9, letterSpacing: 1 }}>TONNAGE</span>
</div>
)}
</div>

{!isPartialSession && (comparison.tonnagePctVsPrevious !== undefined || comparison.tonnagePctVsFirst !== undefined) && tonnage > 0 && (
<div style={progressionCard}>
<p style={{ color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5, marginBottom: 10 }}>
<span style={{ display: 'inline-flex', verticalAlign: '-2px', marginRight: 6 }}><IconTrendingUp size={12} /></span>ÉVOLUTION DU TONNAGE
</p>
{comparison.tonnagePctVsPrevious !== undefined && comparison.previous && (
<p style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: '19px', marginBottom: comparison.tonnagePctVsFirst !== undefined ? 6 : 0 }}>
vs {workout.name} précédente ({toDisplayTonnage(comparison.previous.tonnage)} {weightUnitLabel(weightUnit)}) :{' '}
<strong style={{ color: comparison.tonnagePctVsPrevious >= 0 ? '#4CAF50' : '#f5a623' }}>
{comparison.tonnagePctVsPrevious >= 0 ? '+' : ''}{comparison.tonnagePctVsPrevious}%
</strong>
</p>
)}
{comparison.tonnagePctVsFirst !== undefined && comparison.first && (
<p style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: '19px' }}>
vs ta 1ère {workout.name} ({toDisplayTonnage(comparison.first.tonnage)} {weightUnitLabel(weightUnit)}) :{' '}
<strong style={{ color: comparison.tonnagePctVsFirst >= 0 ? '#4CAF50' : '#f5a623' }}>
{comparison.tonnagePctVsFirst >= 0 ? '+' : ''}{comparison.tonnagePctVsFirst}%
</strong>
</p>
)}
</div>
)}

{nextTime.length > 0 && (
<div style={progressionCard}>
<p style={{ color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5, marginBottom: 10 }}>
LA PROCHAINE FOIS
</p>
{nextTime.map((n, i) => (
<p key={n.id} style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: '19px', marginBottom: i < nextTime.length - 1 ? 6 : 0 }}>
<strong style={{ color: 'var(--text-primary)' }}>{n.name}</strong> : <span style={{ color: n.tip.tone === 'up' ? '#4CAF50' : 'var(--text-muted)', fontWeight: n.tip.tone === 'up' ? 700 : 400 }}>{n.tip.text}</span>
</p>
))}
</div>
)}

<div style={rpeCard}>
<p style={{ color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5, marginBottom: 10 }}>
RESSENTI DE LA SÉANCE (RPE)<InfoTip term="RPE" />
</p>
<div style={{ display: 'flex', gap: 5, marginBottom: rpe ? 8 : 0 }}>
{Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
<button
key={n}
onClick={() => handleSelectRpe(n)}
style={{
...rpeBtn,
background: rpe === n ? 'linear-gradient(135deg, var(--brand-1), var(--brand-2))' : 'var(--bg-elevated)',
color: rpe === n ? '#fff' : 'var(--text-muted)',
border: rpe === n ? '1px solid transparent' : '1px solid var(--border-strong)',
}}
>{n}</button>
))}
</div>
{rpe && (
<p style={{ color: 'var(--text-muted)', fontSize: 12 }}>
{RPE_LABELS[rpe]} · charge : <strong style={{ color: 'var(--text-secondary)' }}>{computeTrainingLoad(rpe, durationMs)}</strong>
</p>
)}
</div>

<div style={rpeCard}>
<p style={{ color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5, marginBottom: 10 }}>
NOTE DE SÉANCE (FACULTATIF)
</p>
<textarea
value={note}
onChange={(e) => { setNote(e.target.value); updateLastSessionNote(e.target.value); }}
placeholder="Comment tu t'es senti aujourd'hui ?"
rows={2}
style={noteInput}
/>
</div>

<div style={{ borderRadius: 16, padding: 16, marginBottom: 12, border: `1px solid ${rec.color}30`, background: `${rec.color}08` }}>
<div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
<span style={{ display: 'inline-flex' }}>{rec.icon}</span>
<p style={{ color: rec.color, fontSize: 13, fontWeight: 700 }}>{rec.title}</p>
</div>
<p style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: '18px' }}>{rec.detail}</p>
</div>

<div style={{ background: 'var(--bg-gold-tint)', borderRadius: 14, padding: 14, marginBottom: 20, border: '1px solid var(--border-gold-tint)' }}>
<p style={{ color: 'var(--text-gold-label)', fontSize: 11, fontWeight: 700, marginBottom: 6 }}><span style={{ display: 'inline-flex', verticalAlign: '-2px', marginRight: 6 }}><IconUtensils size={13} /></span>Nutrition maintenant</p>
<p style={{ color: 'var(--text-gold-body)', fontSize: 13, lineHeight: '19px' }}>
<strong style={{ color: '#e8a020' }}>30-40g</strong> protéines + <strong style={{ color: '#e8a020' }}>50-80g</strong> glucides dans les <strong style={{ color: '#e8a020' }}>30 minutes</strong>.
</p>
<p style={{ color: 'var(--text-gold-footer)', fontSize: 11, marginTop: 6 }}>~{cal} kcal dépensées · hydrate-toi !</p>
</div>

<button
onClick={handleShare}
disabled={sharing}
style={{
width: '100%', background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
borderRadius: 16, padding: '14px 32px', marginBottom: 12,
color: 'var(--text-secondary)', fontSize: 15, fontWeight: 700,
cursor: sharing ? 'default' : 'pointer', opacity: sharing ? 0.6 : 1,
display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
}}
>
<span style={{ display: 'inline-flex' }}><IconShare size={18} /></span>
{sharing ? 'Génération...' : 'Partager ma séance'}
</button>
<button style={completeBtnStyle} onClick={onBack}>Retour à l'accueil</button>
</div>
</div>
);
};

// ─── Styles ──────────────────────────────────────────────────────────────────

const prBannerStyle: React.CSSProperties = {
position: 'fixed', top: 'max(14px, env(safe-area-inset-top))', left: '50%', transform: 'translateX(-50%)',
zIndex: 200, display: 'flex', alignItems: 'center', gap: 10,
background: 'linear-gradient(135deg, #e8a020, #cc7a10)', borderRadius: 14, padding: '10px 16px',
boxShadow: '0 8px 24px rgba(232,160,32,0.4)', maxWidth: '90%',
};
// Fond (halo + var(--bg-base)) via .screen-ambient dans index.css, comme l'accueil.
const container: React.CSSProperties = { height: '100dvh', display: 'flex', flexDirection: 'column' };
const mainArea: React.CSSProperties = { flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' };
const adaptBanner: React.CSSProperties = {
background: 'rgba(var(--brand-1-rgb),0.09)',
border: '1px solid rgba(var(--brand-1-rgb),0.28)',
borderRadius: 14, padding: '10px 12px', marginBottom: 12,
};
const adaptBannerHead: React.CSSProperties = {
display: 'flex', alignItems: 'center', gap: 10, width: '100%',
background: 'transparent', border: 'none', cursor: 'pointer', padding: 0,
};
const adaptBannerTitle: React.CSSProperties = {
display: 'block', color: 'var(--brand-1)', fontSize: 12.5, fontWeight: 800, letterSpacing: 0.2,
};
const adaptBannerSub: React.CSSProperties = {
display: 'block', color: 'var(--text-muted)', fontSize: 11, marginTop: 2,
};
const adaptBannerLine: React.CSSProperties = {
color: 'var(--text-secondary)', fontSize: 11.5, lineHeight: '17px', marginTop: 2,
};
const shakeToastStyle: React.CSSProperties = {
position: 'fixed', left: '50%', transform: 'translateX(-50%)',
bottom: 'calc(max(10px, env(safe-area-inset-bottom)) + 86px)', zIndex: 60,
background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
borderRadius: 12, padding: '9px 14px', color: 'var(--text-primary)',
fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap',
boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
};

const headerBar: React.CSSProperties = {
display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px',
borderBottom: '1px solid var(--border-subtle)',
flexShrink: 0, paddingTop: 'max(12px, env(safe-area-inset-top))',
};
const backBtn: React.CSSProperties = {
width: 36, height: 36, color: 'var(--text-muted)', cursor: 'pointer',
flexShrink: 0,
};
const settingsBtn: React.CSSProperties = {
width: 36, height: 36, color: 'var(--text-muted)', cursor: 'pointer', flexShrink: 0,
};
// Barre d'actions rapides, juste sous l'en-tête de séance.
const quickActionsBar: React.CSSProperties = {
display: 'flex', alignItems: 'center', gap: 8, padding: '0 16px 10px',
borderBottom: '1px solid var(--border-subtle)',
flexShrink: 0,
};
// Habillage dans .glass-icon (index.css) — même verre que les boutons de
// l'accueil, et il doit suivre le thème.
const quickActionBtn: React.CSSProperties = {
width: 32, height: 32, cursor: 'pointer', flexShrink: 0,
color: 'var(--text-muted)',
};
const scrollArea: React.CSSProperties = { flex: 1, overflowY: 'auto' };
const completeScreen: React.CSSProperties = {
height: '100dvh',
display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
padding: '24px 20px', overflowY: 'auto',
};
const trophyBadge: React.CSSProperties = {
width: 90, height: 90, borderRadius: 24,
background: 'var(--bg-gold-tint)',
border: '1px solid var(--border-gold-tint)',
display: 'flex', alignItems: 'center', justifyContent: 'center',
margin: '0 auto 16px', boxShadow: '0 8px 24px rgba(232,160,32,0.15)',
};
const statBlock: React.CSSProperties = {
// Base à 70px + grow : jusqu'à 4 blocs tiennent sur une ligne, le 5e
// (repos, quand présent) passe proprement à la ligne suivante plutôt que
// d'écraser tous les blocs.
flex: '1 1 70px', background: 'var(--bg-surface)', border: '1px solid var(--border)',
borderRadius: 16, padding: '14px 8px',
display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
};
const progressionCard: React.CSSProperties = {
background: 'var(--bg-surface)', border: '1px solid var(--border)',
borderRadius: 16, padding: 14, marginBottom: 12,
};
const rpeCard: React.CSSProperties = {
background: 'var(--bg-surface)', border: '1px solid var(--border)',
borderRadius: 16, padding: 14, marginBottom: 12,
};
const rpeBtn: React.CSSProperties = {
flex: 1, height: 34, borderRadius: 9,
fontSize: 13, fontWeight: 700, cursor: 'pointer',
transition: 'background 0.15s, border-color 0.15s',
};
const noteInput: React.CSSProperties = {
width: '100%', resize: 'none', background: 'var(--bg-elevated)',
border: '1px solid var(--border-strong)', borderRadius: 12,
padding: '10px 12px', color: 'var(--text-primary)', fontSize: 13,
lineHeight: '18px', fontFamily: 'inherit',
};
const completeBtnStyle: React.CSSProperties = {
width: '100%', background: 'linear-gradient(135deg, var(--brand-1), var(--brand-2))',
borderRadius: 16, padding: '16px 32px',
color: '#fff', fontSize: 16, fontWeight: 700, cursor: 'pointer',
boxShadow: '0 4px 20px rgba(var(--brand-1-rgb),0.3)',
};

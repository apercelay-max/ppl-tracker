import { isPerformedSet, isTimedTarget, isWarmupSet, isWorkingSet, repsCount, snapKg } from '../utils/weight';
import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useWorkoutStore, useActiveGym, buzz } from '../store/workoutStore';
import { useSessionChrono } from '../hooks/useSessionChrono';
import { useHeartRate } from '../hooks/useHeartRate';
import { getWorkout, getProgressionWeek } from '../data/workouts';
import { isTimedExercise } from '../utils/muscleMap';
import { getNextStep, setDoneIn, isChained, supersetMemberIndexes } from '../utils/supersets';
import { ExerciseCard, rirForExercise } from '../components/ExerciseCard';
import { formatLoad, loadKind } from '../components/SetRow';
import { ExerciseCardClassic } from '../components/ExerciseCardClassic';
import { InlineRestBar } from '../components/InlineRestBar';
import { useScreenClass } from '../hooks/useScreenClass';
import { useScreenMode } from '../hooks/useDeckMode';
import { SportLiveStats } from '../components/SportLiveStats';
import { InlineRestBarClassic } from '../components/InlineRestBarClassic';
import { StatsPanel, useSessionCalories } from '../components/StatsPanel';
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
import { useSheetBack } from '../components/ExerciseInfoSheet';
import { computeTonnage, computeTrainingLoad, compareSessionToHistory, getWorkoutBodyIntensity, getMaxWeightEver, getMaxWeightByName, getMaxRepsEver, effectiveMinutes, getLastExerciseSets, getLastSetsByName, noteKeyFor } from '../utils/training';
import { toSessionExercise } from '../utils/workoutGenerator';
import type { CatalogExercise } from '../data/exercisesCatalog';
import { SetEntry, Exercise, ExerciseProgress, HistoryEntry, WorkoutSession } from '../data/types';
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

type SetKey = { exerciseId: string; setIndex: number };
// Correction en cours (crayon) : la vraie position de la séance et les séries
// telles qu'elles étaient, pour pouvoir annuler.
type EditRestore = {
exerciseIndex: number; setIndex: number; editedKey: string;
originals: Record<string, SetKey & { entry: SetEntry }>;
};

// Repères du repos et de la correction en cours. L'écran est démonté par les
// Réglages (ou rechargé) : sans copie, le repos suivant sautait et « Annuler »
// ne rouvrait rien. Clé à part : ce n'est qu'un brouillon de la séance en cours.
const MEMO_KEY = 'ppl-seance-reperes';
type Memo = {
session: string; timerExercise: string | null; pendingSetKey: SetKey | null;
elapsed: boolean; skipAdvance: boolean; editRestore: EditRestore | null;
// Séance vidée par un retrait : sans ça, un rechargement l'enregistrait d'office.
emptied?: boolean;
};
const sessionKey = (s: { dayId: string; startTime: number }) => `${s.dayId}-${s.startTime}`;
const readMemo = (): Memo | null => {
try {
const memo = JSON.parse(localStorage.getItem(MEMO_KEY) ?? 'null') as Memo | null;
const { session, timer } = useWorkoutStore.getState();
if (!memo || !session || session.isComplete || memo.session !== sessionKey(session)) return null;
// Remise ici, pendant le premier rendu : avant tout effet, qui la relirait ou la réécrirait.
if (memo.emptied === true) emptiedDay = session.dayId;
// Sans repos en cours, les repères du repos n'ont plus de sens.
if (!timer.isRunning && !memo.elapsed) return { ...memo, pendingSetKey: null, skipAdvance: false };
return memo;
} catch { return null; }
};

// Chrono de l'en-tête, à part : lui seul se redessine chaque seconde.
const HeaderClock: React.FC<{ startTime: number; pausedAt: number | null }> = ({ startTime, pausedAt }) => {
const { formatted } = useSessionChrono(startTime, pausedAt);
return <span style={{ fontVariantNumeric: 'tabular-nums' }}> · {formatted}</span>;
};

// La ceinture cardio se coupe quand plus personne ne l'écoute : cet abonné
// muet la garde connectée quel que soit l'onglet affiché.
// Il cumule aussi les calories, quel que soit l'onglet affiché.
const HeartRateKeeper: React.FC<{ dayId: string; startTime: number; pausedAt: number | null }> = ({ dayId, startTime, pausedAt }) => {
useSessionCalories(dayId, startTime, pausedAt);
return null;
};

// L'exercice tel qu'il est FAIT : remplacé, il ne garde ni la note ni la charge prévues.
// (Une séance adaptée note aussi ses noms : là, le nom est déjà le bon.)
const asDone = (ex: Exercise, replacement?: string): Exercise =>
replacement && replacement !== ex.name ? { ...ex, name: replacement, notes: '', defaultWeight: '' } : ex;

// Séries de travail d'un exercice : un échauffement n'avance pas la séance.
const countSets = (entries: SetEntry[] | undefined, planned: number) => {
const work = (entries ?? []).filter((e) => !isWarmupSet(e));
return { done: work.filter((e) => e.completed).length, total: entries?.length ? work.length : planned };
};

type SetRecord = { before: number; after: number; unit: 'kg' | 'reps' };
type SessionPR = SetRecord & { name: string };
const liftOf = (s: SetEntry): number => snapKg(parseFloat(s.weight)) || 0;
// Seulement sans charge : 8 tractions lestées ne se comparent pas à 12 sans rien.
const repsOf = (s: SetEntry): number => (parseFloat(s.weight) > 0 ? 0 : repsCount(s.reps) || 0);
const best = (sets: SetEntry[], value: (s: SetEntry) => number) => Math.max(0, ...sets.map(value));

/** Record battu par ces séries de travail, ou null. Une première fois n'en est pas un.
 *  `already` : séries déjà faites aujourd'hui, qu'il faut battre aussi. */
const findRecord = (
past: HistoryEntry[], planned: Exercise, replacement: string | undefined, sets: SetEntry[], already: SetEntry[] = [],
): SetRecord | null => {
const lift = best(sets, liftOf);
if (lift > best(already, liftOf)) {
const before = replacement ? getMaxWeightByName(past, replacement) : getMaxWeightEver(past, planned.id);
if (before > 0 && lift > before) return { before, after: lift, unit: 'kg' };
}
// Une durée n'est pas un nombre de reps, et une charge oubliée n'est pas du poids du corps.
if (isTimedTarget(planned.targetReps) || loadKind(asDone(planned, replacement)) === 'loaded') return null;
const reps = best(sets, repsOf);
if (reps <= best(already, repsOf)) return null;
const before = getMaxRepsEver(past, planned.id, replacement);
return before > 0 && reps > before ? { before, after: reps, unit: 'reps' } : null;
};

// Calculés à partir des séries plutôt que mémorisés : la liste survit à un détour
// par les Réglages et suit les corrections. `past` = l'historique sans cette séance.
const getSessionPRs = (
exercises: Exercise[], progress: ExerciseProgress,
overrides: Record<string, string> | undefined, past: HistoryEntry[],
): SessionPR[] => {
const byName = new Map<string, SessionPR>();
for (const ex of exercises) {
const sets = (progress[ex.id] ?? []).filter(isWorkingSet);
const record = sets.length > 0 ? findRecord(past, ex, overrides?.[ex.id], sets) : null;
if (!record) continue;
const name = overrides?.[ex.id] ?? ex.name;
// Le même mouvement deux fois dans la séance : un seul record, le meilleur.
const other = byName.get(name);
if (!other || (other.unit === record.unit && record.after > other.after)) byName.set(name, { name, ...record });
}
return [...byName.values()];
};

// Séance où il ne reste rien à faire parce qu'on a RETIRÉ une série ou un exercice.
// Hors du composant : au retour des Réglages, il ne faut pas la terminer d'office.
let emptiedDay: string | null = null;
const nothingLeft = (session: WorkoutSession | null | undefined): boolean =>
!!session && Object.values(session.exerciseProgress).flat().every((s) => s.completed);

// Échauffement cardio en cours : en mémoire pour survivre au détour par les Réglages.
let warmupMemo: { startTime: number; endAt: number | null; hidden: boolean } | null = null;
const readWarmup = () => {
const s = useWorkoutStore.getState().session;
return warmupMemo && s && !s.isComplete && warmupMemo.startTime === s.startTime ? warmupMemo : null;
};

/** Monté avec la feuille « Arrêter » : le « retour » du téléphone la ferme au lieu de quitter la séance. */
const SheetBack: React.FC<{ onBack: () => void }> = ({ onBack }) => { useSheetBack(onBack); return null; };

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
const showRir = useWorkoutStore((s) => s.activeProgramId === 'strict-v10') && !isFree;
const weightUnit = useWorkoutStore((s) => s.weightUnit);
const setWeightUnit = useWorkoutStore((s) => s.setWeightUnit);
const weightUnitToggleStyle = useWorkoutStore((s) => s.weightUnitToggleStyle);
// Réglages → Personnalisation → Style de l'interface : l'ancien style garde
// ses propres composants, copiés tels quels (…Classic).
const uiStyle = useWorkoutStore((s) => s.uiStyle);
const isNewStyle = uiStyle !== 'classique';
const isSport = uiStyle === 'sport';
const isEpure = uiStyle === 'epure';
// En classique, le fond des cartes est translucide : sous une feuille, la page se lirait à travers son texte.
const sheetBackground = uiStyle === 'classique' ? 'var(--bg-surface-solid)' : 'var(--bg-surface)';
const Card = isNewStyle ? ExerciseCard : ExerciseCardClassic;
const RestBar = isNewStyle ? InlineRestBar : InlineRestBarClassic;
const addSet = useWorkoutStore((s) => s.addSet);
const removeSet = useWorkoutStore((s) => s.removeSet);
const toggleSetWarmup = useWorkoutStore((s) => s.toggleSetWarmup);
const setSetRir = useWorkoutStore((s) => s.setSetRir);
const addExtraExercise = useWorkoutStore((s) => s.addExtraExercise);
const removeExtraExercise = useWorkoutStore((s) => s.removeExtraExercise);
const exerciseNotes = useWorkoutStore((s) => s.exerciseNotes);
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
const [shakeToast, setShakeToast] = useState<string | null>(null);
const shakeToastRef = useRef<ReturnType<typeof setTimeout> | null>(null);
// Secousse en attente d'une validation : « Série validée » ne s'affiche que si
// la série l'a vraiment été.
const shakePendingRef = useRef(false);
const shakeWaitRef = useRef<ReturnType<typeof setTimeout> | null>(null);
useEffect(() => () => {
if (shakeToastRef.current) clearTimeout(shakeToastRef.current);
if (shakeWaitRef.current) clearTimeout(shakeWaitRef.current);
}, []);
const flashShakeToast = useCallback((text: string) => {
setShakeToast(text);
if (shakeToastRef.current) clearTimeout(shakeToastRef.current);
shakeToastRef.current = setTimeout(() => setShakeToast(null), 1800);
}, []);
// Confirmation après « Annuler le repos » : sans elle, la série qui réapparaît
// à l'écran pourrait passer pour un bug.
const [undoToast, setUndoToast] = useState<string | null>(null);
const undoToastRef = useRef<ReturnType<typeof setTimeout> | null>(null);
useEffect(() => () => { if (undoToastRef.current) clearTimeout(undoToastRef.current); }, []);
const flashToast = useCallback((text: string) => {
setUndoToast(text);
if (undoToastRef.current) clearTimeout(undoToastRef.current);
undoToastRef.current = setTimeout(() => setUndoToast(null), 2200);
}, []);
const flashUndoToast = useCallback((reopened = true) => {
flashToast(reopened ? '↶ Repos annulé — série rouverte' : '↶ Repos annulé');
}, [flashToast]);
// Bandeau "séance adaptée" repliable, ouvert au démarrage de la séance.
const [adaptBannerOpen, setAdaptBannerOpen] = useState(false);
// Préparation (muscles, échauffement) : repliée sur téléphone pour que la première
// série soit à l'écran, ouverte d'office pendant les toutes premières séances.
const totalSessionsCompleted = useWorkoutStore((s) => s.totalSessionsCompleted);
const [prepChoice, setPrepChoice] = useState<boolean | null>(null);
  const [sessionTab, setSessionTab] = useState<'exercise' | 'stats' | 'programme' | 'repos'>('exercise');
// Feuille « Arrêter la séance ? » — déclarée ici (avant les return conditionnels)
// pour respecter l'ordre des hooks.
const [stopSheetOpen, setStopSheetOpen] = useState(false);
const abandonAfterBack = useRef(false);
useEffect(() => {
if (!stopSheetOpen) return;
const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setStopSheetOpen(false); };
window.addEventListener('keydown', onKey);
return () => window.removeEventListener('keydown', onKey);
}, [stopSheetOpen]);

// ── Détection de record personnel (PR) ───────────────────────────────────
const [prBanner, setPrBanner] = useState<string | null>(null);
const prTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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

// Lu une seule fois, au montage : les refs ci-dessous doivent être justes dès le
// 1er rendu et le 1er tick du minuteur.
const [memo] = useState(readMemo);
// Track which exercise triggered the timer (for saving custom rest)
const timerExerciseRef = useRef<string | null>(memo?.timerExercise ?? null);
// La série (exercice + index) à laquelle le repos en cours correspond : la
// séance peut avoir déjà avancé (ou la série être rouverte) pendant ce repos.
const pendingSetKeyRef = useRef<SetKey | null>(memo?.pendingSetKey ?? null);
// Vrai si le repos s'est terminé alors que la série n'était pas encore
// validée : on n'avance pas la séance tant que ✓ n'a pas été pressé.
const timerAlreadyElapsedRef = useRef(memo?.elapsed ?? false);
// Vrai quand on vient d'avancer la séance immédiatement après la
// dernière série d'un exercice (pour débloquer le suivant tout de suite),
// sans attendre la fin du repos : évite que handleTimerComplete ne fasse
// avancer la séance une 2e fois quand ce repos se termine pour de vrai.
const skipTimerAdvanceRef = useRef(memo?.skipAdvance ?? false);
// Position réelle de la séance avant d'ouvrir l'édition d'une série déjà
// passée (bouton crayon) — non-null tant qu'une correction est en cours.
// Sert à revenir pile où on en était sans relancer de repos ni avancer/
// reculer la progression (voir handleEditSet / handleSetComplete).
// `editedKey` = la série rouverte (« exerciceId:index ») : seule SA validation
// ramène à la position mémorisée (voir handleSetComplete).
const editRestoreRef = useRef<EditRestore | null>(memo?.editRestore ?? null);
useEffect(() => {
const save = () => {
if (!session || session.isComplete) return;
try {
localStorage.setItem(MEMO_KEY, JSON.stringify({
session: sessionKey(session), timerExercise: timerExerciseRef.current, pendingSetKey: pendingSetKeyRef.current,
elapsed: timerAlreadyElapsedRef.current, skipAdvance: skipTimerAdvanceRef.current, editRestore: editRestoreRef.current,
emptied: emptiedDay === session.dayId && nothingLeft(session),
} satisfies Memo));
} catch { /* stockage plein : on garde les repères en mémoire */ }
};
save();
return save;
});

// ── Schéma corps humain, en tout début de séance ────────────────────────
const [bodyDiagramVisible, setBodyDiagramVisible] = useState(true);
// Replié au départ : déplié, il repoussait la première série sous l'écran.
const [bodyDiagramOpen, setBodyDiagramOpen] = useState(false);

// ── Échauffement cardio 3 min, en tout début de séance ──────────────────
const [warmup] = useState(readWarmup);
const [cardioVisible, setCardioVisible] = useState(!warmup?.hidden);
const [cardioRunning, setCardioRunning] = useState(!!warmup?.endAt);
const [cardioSeconds, setCardioSeconds] = useState(() => (warmup?.endAt ? Math.max(0, Math.ceil((warmup.endAt - Date.now()) / 1000)) : 180));
// Ancrage temporel (endTimestamp) plutôt qu'un décompte seconde par
// seconde : un setInterval/setTimeout est throttlé ou suspendu quand
// l'onglet/l'appli passe en arrière-plan (verrouillage tél, switch
// d'appli...), donc le minuteur "s'arrêtait" pendant l'absence. En
// recalculant à partir de Date.now() à chaque tick ET au retour au
// premier plan (visibilitychange), le compte à rebours reste juste même
// après une pause de l'exécution JS.
const cardioEndRef = useRef<number | null>(warmup?.endAt ?? null);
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
if (cardioRunning && cardioSeconds === 0) buzz([150, 80, 150]);
}, [cardioRunning, cardioSeconds]);
useEffect(() => {
if (session) warmupMemo = { startTime: session.startTime, endAt: cardioEndRef.current, hidden: !cardioVisible };
}, [session?.startTime, cardioRunning, cardioVisible]);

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
if (deloadActive && deloadRunning && deloadSeconds === 0) buzz([150, 80, 150]);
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
  // Séance libre : tout validé ne veut pas dire fini, un autre exercice peut suivre.
  if (isFreeWorkoutId(dayId) || all.length === 0 || !all.every((x) => x.completed)) return;
  if (emptiedDay === dayId) setStopSheetOpen(true);
  else st.finishSession();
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
  if (!cur || cur.dayId !== dayId || cur.isComplete || st.timer.isRunning || nothingLeft(cur)) return;
  const ex = getWorkout(dayId)?.exercises[cur.currentExerciseIndex];
  if (ex && cur.exerciseProgress[ex.id]?.[cur.currentSetIndex]?.completed) st.advanceSession();
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, []);

// Une séance oubliée (téléphone rangé sans toucher « Arrêter ») : passé 3 h, on
// demande quoi en faire, avec des boutons nommés. Rien n'est effacé par défaut.
const STALE_SESSION_MS = 3 * 60 * 60 * 1000;
const [staleSheetOpen, setStaleSheetOpen] = useState(false);
useEffect(() => {
if (!session || session.dayId !== dayId || session.isComplete) {
startSession(dayId);
// Durée réellement écoulée : une pause la fige.
} else if ((useWorkoutStore.getState().sessionPausedAt ?? Date.now()) - session.startTime - (session.idleMs ?? 0) > STALE_SESSION_MS) {
setStaleSheetOpen(true);
}
}, [dayId]);
const handleRestart = () => {
timerExerciseRef.current = null;
pendingSetKeyRef.current = null;
timerAlreadyElapsedRef.current = false;
skipTimerAdvanceRef.current = false;
editRestoreRef.current = null;
setStaleSheetOpen(false);
// On recommence la même séance : adaptation et salle comprises, sinon les
// exercices écartés pour une zone sensible reviendraient.
const st = useWorkoutStore.getState();
const s = st.session;
startSession(dayId, st.sessionAdaptation, s?.passageGym ? undefined : s?.gymId, s?.passageGym ?? null);
setOnIntro(true);
setBodyDiagramOpen(false);
cardioEndRef.current = null;
setCardioRunning(false);
setCardioSeconds(180);
setCardioVisible(true);
};

const handleTimerComplete = useCallback(() => {
// La séance a déjà été avancée immédiatement à la fin de la dernière
// série d'un exercice (déblocage anticipé du suivant) : ce repos n'est
// plus qu'un affichage, sa fin ne doit pas avancer la séance une 2e fois.
if (skipTimerAdvanceRef.current) {
skipTimerAdvanceRef.current = false;
pendingSetKeyRef.current = null;
return;
}
// La série visée a pu être rouverte au crayon pendant son repos : on ne fait
// pas avancer la séance tout de suite, on avancera quand ✓ sera pressé.
const key = pendingSetKeyRef.current;
const store = useWorkoutStore.getState();
let setDone = true;
if (key) {
setDone = !!store.session?.exerciseProgress[key.exerciseId]?.[key.setIndex]?.completed;
} else if (store.session) {
// Repères perdus (retour sur l'écran de séance après un détour par les
// Réglages…) : on se fie à la série courante. Avancer sans condition faisait
// sauter une série jamais validée.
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
}, [advanceSession]);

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
// Seulement quand la série en cours est bien à l'écran.
enabled: shakeToValidateEnabled && !timerIsRunning && sessionTab === 'exercise' && !deloadActive
&& !stopSheetOpen && !staleSheetOpen && !pickerOpen && sessionPausedAt === null && !(isDeck && onIntro),
onShake: useCallback(() => {
shakePendingRef.current = true;
setShakeSignal((n) => n + 1);
if (shakeWaitRef.current) clearTimeout(shakeWaitRef.current);
shakeWaitRef.current = setTimeout(() => {
if (!shakePendingRef.current) return;
shakePendingRef.current = false;
flashShakeToast("Secousse détectée : indique d'abord tes reps");
}, 300);
}, [flashShakeToast]),
// Sans ce message, secouer resterait sans effet et sans explication.
onDenied: () => flashToast('Capteur refusé : valide tes séries au doigt'),
});

// Passer un repos une fois n'est pas une préférence : rien n'est mémorisé.
const handleSkipRest = useCallback(() => {
skipTimer();
handleTimerComplete();
}, [skipTimer, handleTimerComplete]);

const rememberRest = useCallback((exerciseId: string, seconds: number) => {
saveCustomRest(exerciseId, seconds);
flashToast(`Repos retenu pour cet exercice : ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
}, [saveCustomRest, flashToast]);

const handleReduceRest = useCallback(() => {
reduceTimer(30);
const total = timer.totalSeconds;
// Le plancher de 30 s ne doit jamais rallonger un repos court (« −30 s » sur 15 s).
const next = Math.max(30, total - 30);
if (timerExerciseRef.current && total && next < total) rememberRest(timerExerciseRef.current, next);
}, [reduceTimer, timer.totalSeconds, rememberRest]);

const handleAddRest = useCallback(() => {
addTimer(30);
if (timerExerciseRef.current && timer.totalSeconds) {
rememberRest(timerExerciseRef.current, (timer.totalSeconds ?? 0) + 30);
}
}, [addTimer, timer.totalSeconds, rememberRest]);

const handleToggleRestPause = useCallback(() => {
if (!isPaused) { pauseTimer(); return; }
if (useWorkoutStore.getState().sessionPausedAt === null) { resumeTimer(); return; }
// « Reprendre » pendant une pause de séance relance aussi la séance : sinon le
// repos tournait avec le chrono figé.
resumeSession();
if (useWorkoutStore.getState().timer.isPaused) resumeTimer();
}, [isPaused, pauseTimer, resumeTimer, resumeSession]);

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
if (!session) return;
const editedKey = `${exerciseId}:${setIndex}`;
// Une autre série est déjà rouverte : la position à retrouver reste la
// vraie (sinon on « reviendrait » sur la première série rouverte).
const prev = editRestoreRef.current;
const originals = { ...(prev?.originals ?? {}) };
const entry = session.exerciseProgress[exerciseId]?.[setIndex];
if (entry?.completed) originals[editedKey] = { exerciseId, setIndex, entry };
editRestoreRef.current = {
exerciseIndex: prev?.exerciseIndex ?? session.currentExerciseIndex,
setIndex: prev?.setIndex ?? session.currentSetIndex,
editedKey, originals,
};
editSet(exerciseId, setIndex);
}, [session, editSet]);

// Remet telles quelles les séries rouvertes au crayon et jamais revalidées.
const restoreOriginals = useCallback(() => {
const edit = editRestoreRef.current;
const cur = useWorkoutStore.getState().session;
if (!edit || !cur) return;
const progress = { ...cur.exerciseProgress };
for (const { exerciseId, setIndex, entry } of Object.values(edit.originals)) {
const sets = progress[exerciseId];
if (!sets?.[setIndex] || sets[setIndex].completed) continue;
progress[exerciseId] = sets.map((x, i) => (i === setIndex ? entry : x));
}
useWorkoutStore.setState({ session: { ...cur, exerciseProgress: progress } });
}, []);

// Retour à la position d'avant la correction. Si c'est une série déjà validée dont
// le repos s'est terminé entre-temps, on avance : plus aucune série n'était active.
const returnFromEdit = useCallback((edit: EditRestore) => {
restoreSessionPosition(edit.exerciseIndex, edit.setIndex);
const st = useWorkoutStore.getState();
// Plus rien à faire (série retirée) : avancer terminerait la séance sans demander.
if (!isFree && nothingLeft(st.session)) { emptiedDay = dayId; setStopSheetOpen(true); return; }
const ex = workout?.exercises[edit.exerciseIndex];
if (ex && !st.timer.isRunning && st.session?.exerciseProgress[ex.id]?.[edit.setIndex]?.completed) {
pendingSetKeyRef.current = null;
timerAlreadyElapsedRef.current = false;
advanceSession();
}
}, [workout, dayId, isFree, restoreSessionPosition, advanceSession]);

// Continuer pendant une pause laissait le chrono figé, donc une durée enregistrée
// trop courte. Avant toute lecture de la séance : reprendre la modifie.
const resumeIfPaused = useCallback(() => {
if (useWorkoutStore.getState().sessionPausedAt !== null) resumeSession();
}, [resumeSession]);

// IMPORTANT : ce hook doit rester AVANT les "return" conditionnels
// ci-dessous (règle des hooks React — sinon erreur #300 "rendered fewer
// hooks than expected" dès qu'on atteint la fin d'une séance).
const handleSetComplete = useCallback(async (exerciseId: string, setIndex: number, entry: SetEntry) => {
resumeIfPaused();
if (shakePendingRef.current) {
shakePendingRef.current = false;
flashShakeToast('Série validée — secousse détectée');
}
// Détecte un record personnel AVANT de compléter la série : `history`
// ne contient que les séances déjà terminées, donc c'est bien "ton
// record d'avant aujourd'hui" qu'on compare au poids qui vient d'être
// saisi.
const liveSession = useWorkoutStore.getState().session;
const todaySets = liveSession?.exerciseProgress[exerciseId] ?? [];
const plannedEx = workout?.exercises.find((e) => e.id === exerciseId);
emptiedDay = null;
if (plannedEx && !isWarmupSet(entry) && !(todaySets[setIndex] && isWarmupSet(todaySets[setIndex]))) {
// Remplacé pendant la séance : on compare au passé du mouvement réellement fait.
const replacement = liveSession?.exerciseNameOverrides?.[exerciseId];
// Un record déjà battu plus tôt dans CETTE séance devient la barre à
// dépasser : sinon chaque série au même poids (le poids est reporté d'une
// série à l'autre) rejouait « Nouveau record ! », vibration et confettis.
const already = todaySets.filter((s, i) => i !== setIndex && isWorkingSet(s));
const record = findRecord(history, plannedEx, replacement, [entry], already);
if (record) {
if (prTimeoutRef.current) clearTimeout(prTimeoutRef.current);
setPrBanner(`${replacement ?? plannedEx.name}${record.unit === 'reps' ? ` · ${record.after} reps` : ''}`);
prTimeoutRef.current = setTimeout(() => setPrBanner(null), 3500);
buzz([80, 40, 80, 40, 160]);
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
restoreOriginals();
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
returnFromEdit(restore);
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
// Un repos encore en cours sonnerait « série suivante » sous le retour au calme.
skipTimer();
pendingSetKeyRef.current = null;
skipTimerAdvanceRef.current = false;
timerAlreadyElapsedRef.current = false;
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
skipTimerAdvanceRef.current = false;
// Séance libre (exerciseIndex null) : rien ne suit encore, on reste là.
const leaves = step.exerciseIndex === null ? !isFree : step.exerciseIndex !== exIdxNow;
if (leaves) {
skipTimerAdvanceRef.current = true;
advanceSession();
}
// Priorité : temps custom (auto-appris ou réglé à la main dans la
// liste "Temps de repos par exercice") → temps propre à l'exercice
// (workouts.ts) → défaut global des réglages.
const restSecs = customRestSeconds[exerciseId] ?? exercise.restSeconds ?? defaultRestSeconds;
// Repos nul (ex. échauffement) : startTimer(0) ne démarre rien, donc on
// avance directement plutôt que d'attendre un timer qui ne se lancera
// jamais (sinon la séance reste bloquée sur l'exercice courant).
if (restSecs <= 0) {
// Le repos précédent peut encore tourner : on le coupe, sa fin ne doit plus rien faire.
skipTimer();
pendingSetKeyRef.current = null;
skipTimerAdvanceRef.current = false;
timerAlreadyElapsedRef.current = false;
// Déjà avancé ci-dessus : avancer encore sautait la série (ou l'exercice) suivant.
if (!leaves) advanceSession();
return;
}
timerExerciseRef.current = exerciseId;
pendingSetKeyRef.current = { exerciseId, setIndex };
startTimer(restSecs);
}, [workout, completeSet, advanceSession, startTimer, customRestSeconds, defaultRestSeconds, history, ultraAnimationsEnabled, fireConfetti, isFinalSetOfSession, isFree, restoreOriginals, returnFromEdit, skipTimer, resumeIfPaused, flashShakeToast]);

// « Passer la série » : pendant le repos qui suit une série validée, la série
// « courante » du store est encore CETTE série validée (la séance n'avance qu'à
// la fin du repos) — le bouton l'écrasait en « passée », puis la fin du repos
// faisait avancer une 2e fois (une série disparaissait sans être vue). On
// avance donc d'abord, et on coupe le repos qui ne correspond plus à rien.
const handleSkipSet = useCallback(() => {
resumeIfPaused();
const cur = useWorkoutStore.getState().session;
if (!cur || !workout) return;
const curEx = workout.exercises[cur.currentExerciseIndex];
const pointerDone = !!curEx && !!cur.exerciseProgress[curEx.id]?.[cur.currentSetIndex]?.completed;
const pk = pendingSetKeyRef.current;
const restIsForPointer = !!pk && !!curEx && pk.exerciseId === curEx.id && pk.setIndex === cur.currentSetIndex;
// Série rouverte au crayon : « Passer » annule la correction, il n'efface pas
// ce qui avait été fait.
const edit = editRestoreRef.current;
if (edit && curEx && edit.originals[`${curEx.id}:${cur.currentSetIndex}`]) {
restoreOriginals();
editRestoreRef.current = null;
returnFromEdit(edit);
return;
}
restoreOriginals();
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
}, [workout, skipTimer, advanceSession, skipSet, restoreOriginals, returnFromEdit, resumeIfPaused]);

// « Passer l'exercice » : le store coupe le repos lui-même, il faut aussi
// oublier l'état d'attente associé (sinon le prochain repos était mal aiguillé).
const handleSkipExercise = useCallback(() => {
resumeIfPaused();
pendingSetKeyRef.current = null;
skipTimerAdvanceRef.current = false;
timerAlreadyElapsedRef.current = false;
restoreOriginals();
editRestoreRef.current = null;
skipExercise();
}, [skipExercise, restoreOriginals, resumeIfPaused]);

// « Annuler le repos » : la série a été validée par erreur (mauvais bouton,
// secousse involontaire, poids ou reps faux). On coupe le repos et on rouvre
// CETTE série pour la refaire ou la corriger. Différent de « Passer le repos » :
// rien n'avance, et le temps passé n'est pas retenu comme nouveau temps de repos.
const handleUndoRest = useCallback(() => {
let key = pendingSetKeyRef.current;
skipTimer();
pendingSetKeyRef.current = null;
skipTimerAdvanceRef.current = false;
timerAlreadyElapsedRef.current = false;
const edit = editRestoreRef.current;
if (edit) {
restoreOriginals();
editRestoreRef.current = null;
restoreSessionPosition(edit.exerciseIndex, edit.setIndex);
}
const cur = useWorkoutStore.getState().session;
if (!cur || !workout) return;
// Après un rechargement, le repos est restauré mais pas la série qui l'a
// lancé (gardée en mémoire vive) : pendant un repos, le pointeur est encore
// sur la série validée, on la prend donc.
if (!key) {
const curEx = workout.exercises[cur.currentExerciseIndex];
if (curEx) key = { exerciseId: curEx.id, setIndex: cur.currentSetIndex };
}
// Série déjà rouverte : couper le repos suffit, elle est prête à être refaite.
const reopened = !!key && !!cur.exerciseProgress[key.exerciseId]?.[key.setIndex]?.completed;
if (key && reopened) {
// editSet replace aussi le pointeur sur cette série, même si la séance avait
// déjà avancé à l'exercice suivant (dernière série d'un exercice).
editSet(key.exerciseId, key.setIndex);
}
setSessionTab('exercise');
flashUndoToast(reopened);
}, [workout, skipTimer, editSet, flashUndoToast, restoreOriginals, restoreSessionPosition]);

// Même chose sur l'écran de retour au calme, qui remplace le repos après la
// toute dernière série : on revient à la séance, sur cette série rouverte.
const handleDeloadUndo = useCallback(() => {
const key = deloadSetKeyRef.current;
deloadSetKeyRef.current = null;
setDeloadActive(false);
if (key) editSet(key.exerciseId, key.setIndex);
flashUndoToast();
}, [editSet, flashUndoToast]);

// Avant de retirer quelque chose : les séries rouvertes au crayon reprennent leur
// valeur, et la séance sa vraie position si on était encore sur la correction.
const leaveEdit = () => {
const edit = editRestoreRef.current;
const cur = useWorkoutStore.getState().session;
if (!edit || !cur) return;
const pointerKey = `${workout?.exercises[cur.currentExerciseIndex]?.id}:${cur.currentSetIndex}`;
restoreOriginals();
editRestoreRef.current = null;
if (pointerKey === edit.editedKey) returnFromEdit(edit);
};

// La fin du repos terminerait la séance toute seule : on coupe le repos et on demande.
const askIfNothingLeft = () => {
if (isFree) return; // séance libre : on attend l'exercice suivant
if (!nothingLeft(useWorkoutStore.getState().session)) return;
skipTimer();
pendingSetKeyRef.current = null;
skipTimerAdvanceRef.current = false;
timerAlreadyElapsedRef.current = false;
emptiedDay = dayId;
setStopSheetOpen(true);
};

const handleRemoveSet = (exerciseId: string) => {
resumeIfPaused();
leaveEdit();
const setsOf = () => useWorkoutStore.getState().session?.exerciseProgress[exerciseId] ?? [];
const before = setsOf();
const removed = before.map((s) => s.completed).lastIndexOf(false);
removeSet(exerciseId);
if (setsOf().length === before.length) return;
// Le repos en cours reste rattaché à SA série, qui a pu reculer d'un rang.
const key = pendingSetKeyRef.current;
if (key?.exerciseId === exerciseId && key.setIndex > removed) pendingSetKeyRef.current = { exerciseId, setIndex: key.setIndex - 1 };
askIfNothingLeft();
};

/** Vrai si l'exercice est maintenant celui en cours : il était déjà dans la séance. */
const handleAddExercise = (cat: CatalogExercise): boolean => {
// Une séance libre EST sa liste d'exercices : il s'y ajoute pour de bon, pas « pour aujourd'hui ».
if (isFree) { addFreeExercise({ catalog: cat }, 3); return true; }
const ex = toSessionExercise(cat);
if (addExtraExercise(ex) === 'exists') {
switchToExercise(ex.id);
flashToast('Déjà dans ta séance : le voici');
return true;
}
emptiedDay = null;
flashToast("Ajouté, seulement pour aujourd'hui");
return false;
};

const handleRemoveExtra = (exerciseId: string) => {
leaveEdit();
if (!removeExtraExercise(exerciseId)) { flashToast('Déjà commencé : il reste dans ta séance'); return; }
flashToast('Exercice retiré');
askIfNothingLeft();
};

// Programme supprimé : sans cet écran, « Chargement… » restait affiché sans issue.
if (!workout) {
return (
<div style={missingScreen}>
<p style={{ color: 'var(--text-primary)', fontSize: 17, fontWeight: 800 }}>Cette séance n'existe plus</p>
<p style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: '19px' }}>Son programme a été supprimé.</p>
{session && session.dayId === dayId && !session.isComplete && (
<button style={{ ...stopBtn, color: '#f55555' }} onClick={() => { abandonSession(); onBack(); }}>Abandonner cette séance</button>
)}
<button style={{ ...stopBtn, color: 'var(--text-muted)' }} onClick={onBack}>Retour</button>
</div>
);
}

if (!session || session.dayId !== dayId) {
return (
<div style={missingScreen}>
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
const sessionPRs = getSessionPRs(workout.exercises, session.exerciseProgress, session.exerciseNameOverrides, history).map((p) => p.name);
const currentExIdx = session.currentExerciseIndex;
const currentSetIdx = session.currentSetIndex;
const currentEx = exercises[currentExIdx];
const headerRir = (currentEx ? rirForExercise(weekData.rir, currentEx) : weekData.rir).replace('RIR ', '');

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
(ex) => session.exerciseProgress[ex.id]?.length || ex.sets,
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
// Une série rouverte au crayon reste une série faite : elle compte, et elle est
// remise telle quelle avant d'enregistrer.
const reopenedCount = Object.values(editRestoreRef.current?.originals ?? {})
.filter((o) => isPerformedSet(o.entry) && !session.exerciseProgress[o.exerciseId]?.[o.setIndex]?.completed).length;
const performedSetsCount = Object.values(session.exerciseProgress).flat().filter(isPerformedSet).length + reopenedCount;
// Le même nombre qu'en haut de l'écran, sauf s'il n'y a que des échauffements.
const shownSetsCount = Object.values(session.exerciseProgress).flat().filter(isWorkingSet).length + reopenedCount || performedSetsCount;
const handleFinish = () => {
restoreOriginals();
editRestoreRef.current = null;
finishSession();
};

const setCounts = exercises.map((ex) => countSets(session.exerciseProgress[ex.id], ex.sets));
const totalSets = setCounts.reduce((sum, c) => sum + c.total, 0);
const completedSets = setCounts.reduce((sum, c) => sum + c.done, 0);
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
// Un exercice remplacé s'annonce sous son nouveau nom, sans la note de l'ancien.
const nextOverride = nextInfo.exercise ? session.exerciseNameOverrides?.[nextInfo.exercise.id] : undefined;
// Série rouverte au crayon : la carte propose « Annuler la modification ».
const isEditing = (exerciseId: string) => !!editRestoreRef.current?.originals[`${exerciseId}:${currentSetIdx}`];
const withOverride = (ex: Exercise): Exercise => asDone(ex, session.exerciseNameOverrides?.[ex.id]);
// Pour installer la machine suivante pendant le repos : séries, cible et charge
// de la dernière fois.
const nextDetails = (ex: Exercise): string => {
const count = countSets(session.exerciseProgress[ex.id], ex.sets).total;
const goal = ex.targetReps === 'libre' ? `${count} série${count > 1 ? 's' : ''}` : `${count} x ${ex.targetReps}`;
const last = (nextOverride ? getLastSetsByName(history, nextOverride) : getLastExerciseSets(history, ex.id))?.find(isWorkingSet);
const load = formatLoad(last?.weight, weightUnit);
return ` · ${goal}${load ? ` · dernière fois ${load} x ${last!.reps}` : ''}`;
};
// Numérotée comme sur la carte : un échauffement ne compte pas dans les séries.
const nextSetLabel = (): string => {
const entries = session.exerciseProgress[nextInfo.exercise!.id] ?? [];
const index = (nextInfo.setNumber ?? 1) - 1;
if (entries[index] && isWarmupSet(entries[index])) return 'Échauffement';
return `Série ${index + 1 - entries.slice(0, index).filter(isWarmupSet).length}`;
};
const restBarLabel = nextInfo.exercise
? (stayingSameExercise ? nextSetLabel() : `Ensuite : ${nextOverride ?? nextInfo.exercise.name}${nextDetails(nextInfo.exercise)}`)
: undefined;
// Quand on change d'exercice, on affiche la note technique du prochain
// exercice pendant le repos, pour que l'utilisateur la lise avant d'attaquer.
// La sienne d'abord (réglage du siège, prise…).
const nextOwnNote = nextInfo.exercise ? exerciseNotes[noteKeyFor(nextInfo.exercise.id, nextOverride)] : undefined;
const nextCoachNote = nextInfo.exercise ? withOverride(nextInfo.exercise).notes : undefined;
const restBarNote = stayingSameExercise ? undefined
: nextOwnNote ? `Ma note : ${nextOwnNote}${nextCoachNote ? `\nNote du coach : ${nextCoachNote}` : ''}` : nextCoachNote;

// « En réserve » : pour la série qui a lancé ce repos. Sans objet pour un
// échauffement, une série passée ou un exercice au temps.
const effortKey = timerIsRunning ? pendingRestKey : null;
const effortSet = effortKey ? session.exerciseProgress[effortKey.exerciseId]?.[effortKey.setIndex] : undefined;
const restEffort = effortKey && effortSet && restRefEx && isWorkingSet(effortSet)
&& !isTimedTarget(restRefEx.targetReps) && !isTimedTarget(effortSet.reps)
&& !isTimedExercise(noteKeyFor(restRefEx.id, session.exerciseNameOverrides?.[restRefEx.id]))
? { value: effortSet.rir ?? null, onChange: (v: 1 | 2 | 3 | null) => setSetRir(effortKey.exerciseId, effortKey.setIndex, v) }
: undefined;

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
effort={restEffort}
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
// Un échauffement validé compte ici : la préparation n'a plus à s'afficher.
const nothingStarted = !Object.values(session.exerciseProgress).flat().some((s) => s.completed);
const preSessionNode = (
<>
{lastSessionNote && (isDeck || (nothingStarted && currentExIdx === 0 && currentSetIdx === 0)) && (
<div className="glass-card" style={lastNoteBanner}>
<p style={lastNoteLabel}>Note de la dernière fois</p>
<p style={lastNoteText}>{lastSessionNote}</p>
</div>
)}
{bodyDiagramEnabled && bodyDiagramVisible && (isDeck || (nothingStarted && currentExIdx === 0 && currentSetIdx === 0)) && (
<div className="glass-card" style={bodyDiagramCard}>
<div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
{isDeck ? (
<p style={bodyDiagramTitle}>MUSCLES SOLLICITÉS</p>
) : (
<button onClick={() => setBodyDiagramOpen((v) => !v)} aria-expanded={bodyDiagramOpen} style={bodyDiagramToggle}>
<span style={bodyDiagramTitle}>MUSCLES SOLLICITÉS</span>
<span aria-hidden="true" style={{ color: 'var(--text-dim)', fontSize: 12 }}>{bodyDiagramOpen ? '▾' : '▸'}</span>
</button>
)}
<button onClick={() => setBodyDiagramVisible(false)} aria-label="Masquer les muscles sollicités" style={bodyDiagramCloseBtn}><IconClose size={14} /></button>
</div>
{(isDeck || bodyDiagramOpen) && <div style={{ marginTop: 8 }}><BodyDiagram intensity={bodyIntensity} /></div>}
</div>
)}
{cardioVisible && (isDeck || (nothingStarted && currentExIdx === 0 && currentSetIdx === 0)) && (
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
const atStart = nothingStarted && currentExIdx === 0 && currentSetIdx === 0;
const prepItems = [
bodyDiagramEnabled && bodyDiagramVisible ? 'muscles' : null,
cardioVisible ? 'échauffement' : null,
].filter(Boolean);
// Un échauffement lancé reste visible : son décompte ne doit pas se cacher.
const prepOpen = cardioRunning || (prepChoice ?? totalSessionsCompleted < 3);
const sessionBanners = (
<>
{adaptationBannerNode}
{atStart && prepItems.length > 0 ? (
<>
{!prepOpen && lastSessionNote && (
<div className="glass-card" style={lastNoteBanner}>
<p style={lastNoteLabel}>Note de la dernière fois</p>
<p style={{ ...lastNoteText, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{lastSessionNote}</p>
</div>
)}
<button onClick={() => setPrepChoice(!prepOpen)} aria-expanded={prepOpen} className="glass-card" style={prepToggle}>
<span style={{ flex: 1, textAlign: 'left' }}>
<span style={{ display: 'block', color: 'var(--text-primary)', fontSize: 13, fontWeight: 800 }}>Avant de commencer</span>
<span style={{ display: 'block', color: 'var(--text-muted)', fontSize: 12, marginTop: 2 }}>{prepItems.join(' · ')}</span>
</span>
<span aria-hidden="true" style={{ color: 'var(--text-dim)', fontSize: 12 }}>{prepOpen ? '▾' : '▸'}</span>
</button>
{prepOpen && preSessionNode}
</>
) : preSessionNode}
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
const displayExercise = withOverride(exercise);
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
onRemoveSet={noop}
onToggleWarmup={noop}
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
editing={isCur && isEditing(exercise.id)}
groupActive={group ? group.some((e) => exercises.indexOf(e) === currentExIdx) : undefined}
currentWeek={currentWeek}
onSetComplete={(setIndex, entry) => handleSetComplete(exercise.id, setIndex, entry)}
onEditSet={(setIndex) => handleEditSet(exercise.id, setIndex)}
onSkipSet={isCur ? handleSkipSet : undefined}
onSkipExercise={isCur ? handleSkipExercise : undefined}
onAddSet={() => addSet(exercise.id)}
onRemoveSet={isCur ? () => handleRemoveSet(exercise.id) : undefined}
onToggleWarmup={(setIndex) => toggleSetWarmup(exercise.id, setIndex)}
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
...exercises.map((ex, i) => {
const { done: doneN, total: n } = setCounts[i];
const entries = session.exerciseProgress[ex.id] ?? [];
// Que des échauffements : sans ce cas, la carte afficherait « 0/0 séries ».
const warmupOnly = entries.length > 0 && n === 0;
return {
key: ex.id,
title: session.exerciseNameOverrides?.[ex.id] ?? ex.name,
chip: warmupOnly ? 'échauffement seul' : `${doneN}/${n} séries`,
chipOk: entries.length > 0 && entries.every((e) => e.completed),
meta: warmupOnly ? undefined : ex.targetReps === 'libre' ? `${n} série${n > 1 ? 's' : ''}` : `${n} × ${ex.targetReps}`,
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
resting={timerIsRunning}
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
onAddExercise={(cat) => { if (handleAddExercise(cat)) { setOnIntro(false); close(); } }}
onRemoveExtra={handleRemoveExtra}
/>
)}
/>
</>
);

return (
<div className={isSport ? 'session-v2 ui-sport' : isEpure ? 'session-v2 ui-epure' : isNewStyle ? 'session-v2' : 'screen-ambient'} style={{ ...container, flexDirection: isWide ? 'row' : 'column' }}>
<HeartRateKeeper dayId={session.dayId} startTime={session.startTime} pausedAt={sessionPausedAt} />
{confettiBurst && <ConfettiBurst style={ultraAnimationStyle} />}
{prBanner && (
<div style={prBannerStyle} className={ultraAnimationsEnabled ? 'ultra-pop-glow' : 'fade-in'}>
<RecordMedal size={36} />
<div>
<p style={{ color: '#fff', fontSize: 13, fontWeight: 800 }}>Nouveau record !</p>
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
<div className="sv2-header-name" style={{ flex: 1, minWidth: 0 }}>
<p className="sv2-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{isFree ? 'Libre' : workout.name}</p>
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
style={{ fontSize: 10, fontWeight: 800, width: 40 }}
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
{/* Sur toute la largeur : à côté des boutons, le repère prenait jusqu'à 8 lignes. */}
{showRir && <p style={{ color: 'var(--h-muted)', fontSize: 12, lineHeight: '16px', marginTop: -4 }}>Sem. {currentWeek} · RIR {headerRir}</p>}
{deckRestBar}
{/* Progression : un segment par exercice, à la largeur de son nombre de séries. */}
<div className="sv2-prog">
<strong>{completedSets}<i> / {totalSets} séries{!isSport && !isDeck && <HeaderClock startTime={session.startTime} pausedAt={sessionPausedAt} />}</i></strong>
<div className="sv2-segs">
{exercises.map((ex, i) => {
const { done: doneN, total: n } = setCounts[i];
return <div key={ex.id} style={{ flex: n }}><i style={{ width: `${n ? Math.min(100, (doneN / n) * 100) : 0}%` }} /></div>;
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
<div style={{ ...headerBar, flexWrap: 'wrap', rowGap: 4 }}>
<div style={{ flex: 1, minWidth: 0 }}>
<p style={{ color: 'var(--text-primary)', fontSize: 16, fontWeight: 800, lineHeight: '20px', letterSpacing: -0.3 }}>{workout.name}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 12 }}>
{completedSets}/{totalSets} séries{!isDeck && <HeaderClock startTime={session.startTime} pausedAt={sessionPausedAt} />}
</p>
</div>
<button onClick={onOpenSettings} className="glass-icon quick-zone" style={settingsBtn} title="Réglages (sans quitter la séance)"><span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><IconSettings size={18} /></span></button>
<div style={{ width: 52, height: 5, background: 'var(--bg-elevated)', borderRadius: 3, overflow: 'hidden', flexShrink: 0 }}>
<div style={{ height: '100%', width: `${progressPct}%`, background: 'linear-gradient(90deg, var(--brand-1), var(--brand-2))', borderRadius: 3, transition: 'width 0.3s', boxShadow: '0 0 8px rgba(var(--brand-1-rgb),0.4)' }} />
</div>
<span style={{ color: 'var(--text-dim)', fontSize: 11, fontWeight: 700, flexShrink: 0 }}>{Math.round(progressPct)}%</span>
{/* Sur toute la largeur : à côté des boutons, le repère prenait 4 lignes. */}
{showRir && <p style={{ flexBasis: '100%', color: 'var(--text-dim)', fontSize: 12 }}>SEM. {currentWeek} · RIR {headerRir}<InfoTip term="RIR" size={14} /></p>}
</div>

{deckRestBar}
{/* Boutons d'action rapide — accès direct à quelques réglages fréquents
sans quitter la séance (thème, bip, vibrations, écran allumé). Le ⚙️
ci-dessus reste disponible pour tout le reste des Réglages. */}
<div style={quickActionsBar}>
<button
onClick={() => setThemeMode(theme === 'dark' ? 'light' : 'dark')}
className="glass-icon quick-zone" style={quickActionBtn}
title="Mode clair / sombre"
>
{theme === 'dark' ? <IconMoon size={18} /> : <IconSun size={18} />}
</button>
<button
onClick={() => setBeepEnabled(!beepEnabled)}
className="glass-icon quick-zone" style={{ ...quickActionBtn, opacity: beepEnabled ? 1 : 0.4 }}
title={beepEnabled ? 'Bip de fin de repos activé' : 'Bip de fin de repos coupé'}
>
<span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><IconBell size={18} /></span>
</button>
<button
onClick={() => setHapticsEnabled(!hapticsEnabled)}
className="glass-icon quick-zone" style={{ ...quickActionBtn, opacity: hapticsEnabled ? 1 : 0.4 }}
title={hapticsEnabled ? 'Vibrations activées' : 'Vibrations coupées'}
>
<span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><IconVibrate size={18} /></span>
</button>
<button
onClick={() => setWakeLockEnabled(!wakeLockEnabled)}
className="glass-icon quick-zone" style={{ ...quickActionBtn, opacity: wakeLockEnabled ? 1 : 0.4 }}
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
className="glass-icon quick-zone" style={quickActionBtn}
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
<div style={{ maxWidth: 480, margin: '0 auto', padding: '16px 16px calc(90px + env(safe-area-inset-bottom))' }}>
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
const displayExercise = withOverride(exercise);
return (
<React.Fragment key={exercise.id}>
{/* Lien entre les membres du superset : une bille y circule tant que le groupe est en cours. */}
{idx > 0 && <div className="ss-link" data-play={groupIsInPlay} aria-hidden="true"><i /></div>}
<Card
exercise={displayExercise}
setEntries={session.exerciseProgress[exercise.id] ?? []}
currentSetIndex={exIdx === currentExIdx ? currentSetIdx : 0}
isActive={exIdx === currentExIdx}
editing={exIdx === currentExIdx && isEditing(exercise.id)}
groupActive={groupIsInPlay}
currentWeek={currentWeek}
onSetComplete={(setIndex, entry) => handleSetComplete(exercise.id, setIndex, entry)}
onEditSet={(setIndex) => handleEditSet(exercise.id, setIndex)}
onSkipSet={exIdx === currentExIdx ? handleSkipSet : undefined}
onSkipExercise={exIdx === currentExIdx ? handleSkipExercise : undefined}
onAddSet={() => addSet(exercise.id)}
onRemoveSet={exIdx === currentExIdx ? () => handleRemoveSet(exercise.id) : undefined}
onToggleWarmup={(setIndex) => toggleSetWarmup(exercise.id, setIndex)}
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
const displayExercise = withOverride(exercise);
return (
<Card
key={exercise.id}
exercise={displayExercise}
setEntries={session.exerciseProgress[exercise.id] ?? []}
currentSetIndex={exIdx === currentExIdx ? currentSetIdx : 0}
isActive={exIdx === currentExIdx}
editing={exIdx === currentExIdx && isEditing(exercise.id)}
currentWeek={currentWeek}
onSetComplete={(setIndex, entry) => handleSetComplete(exercise.id, setIndex, entry)}
onEditSet={(setIndex) => handleEditSet(exercise.id, setIndex)}
onSkipSet={exIdx === currentExIdx ? handleSkipSet : undefined}
onSkipExercise={exIdx === currentExIdx ? handleSkipExercise : undefined}
onAddSet={() => addSet(exercise.id)}
onRemoveSet={exIdx === currentExIdx ? () => handleRemoveSet(exercise.id) : undefined}
onToggleWarmup={(setIndex) => toggleSetWarmup(exercise.id, setIndex)}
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
        {sessionTab === 'exercise' && !isDeck && isWide && (
          <StatsPanel dayId={session.dayId} startTime={session.startTime} />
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
            onAddExercise={(cat) => { if (handleAddExercise(cat)) setSessionTab('exercise'); }}
            onRemoveExtra={handleRemoveExtra}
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
            effort={restEffort}
          />
        )}
        {sessionPausedAt !== null && (
          // Flottant : en haut de la liste, il restait hors de l'écran dès qu'on avait défilé.
          <div role="status" style={pausedBanner}>
            <span style={{ color: 'var(--text-primary)', fontSize: 13, fontWeight: 800, whiteSpace: 'nowrap' }}>Séance en pause</span>
            <button onClick={resumeSession} style={pausedResume}>Reprendre</button>
          </div>
        )}
        {shakeToast && (
          <>
            <div className="shake-flash" aria-hidden="true" />
            <div className="fade-in" style={shakeToastStyle}>
              <span className="shake-ico" aria-hidden="true"><IconVibrate size={15} /></span> {shakeToast}
            </div>
          </>
        )}
        {undoToast && (
          <div className="fade-in" style={shakeToastStyle} role="status">
            {undoToast}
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
{staleSheetOpen && (
<div style={stopOverlay}>
<div style={{ ...stopSheet, background: sheetBackground }} role="dialog" aria-label="Séance restée ouverte">
<p style={{ color: 'var(--text-primary)', fontSize: 17, fontWeight: 800, marginBottom: 6 }}>Séance restée ouverte</p>
<p style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: '19px', marginBottom: 16 }}>
Tu l'as commencée il y a plus de 3 h. Que veux-tu faire ?
</p>
{performedSetsCount > 0 && (
<button style={{ ...stopBtn, background: 'linear-gradient(135deg, #4CAF50, #3a8c3d)', color: '#fff', border: 'none' }}
onClick={() => { setStaleSheetOpen(false); handleFinish(); }}>
Terminer et enregistrer
</button>
)}
<button style={{ ...stopBtn, color: 'var(--text-primary)' }} onClick={() => setStaleSheetOpen(false)}>
Continuer
</button>
<button style={{ ...stopBtn, color: '#f55555' }} onClick={handleRestart}>
Recommencer à zéro
</button>
</div>
</div>
)}
{picker}
{stopSheetOpen && (
<div style={stopOverlay} onClick={() => setStopSheetOpen(false)}>
<div style={{ ...stopSheet, background: sheetBackground }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Arrêter la séance">
<SheetBack onBack={() => {
setStopSheetOpen(false);
if (abandonAfterBack.current) { abandonAfterBack.current = false; abandonSession(); onBack(); }
}} />
<p style={{ color: 'var(--text-primary)', fontSize: 17, fontWeight: 800, marginBottom: 6 }}>{nothingLeft(session) ? 'Il ne reste rien à faire' : 'Arrêter la séance ?'}</p>
<p style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: '19px', marginBottom: 16 }}>
{performedSetsCount > 0
? `Tu as fait ${shownSetsCount} série${shownSetsCount > 1 ? 's' : ''}. Tu peux les garder dans ton historique ou tout effacer.`
: 'Tu n\'as pas encore validé de série : rien ne sera enregistré.'}
</p>
{performedSetsCount > 0 && (
<button style={{ ...stopBtn, background: 'linear-gradient(135deg, #4CAF50, #3a8c3d)', color: '#fff', border: 'none' }}
onClick={() => { setStopSheetOpen(false); handleFinish(); }}>
Terminer et enregistrer
</button>
)}
<button style={{ ...stopBtn, color: '#f55555' }}
// La feuille retire d'abord son entrée d'historique : quitter en même temps reculerait de deux pages.
onClick={() => { if (abandonAfterBack.current) return; abandonAfterBack.current = true; window.history.back(); }}>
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

const missingScreen: React.CSSProperties = {
height: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
gap: 10, padding: 24, maxWidth: 360, margin: '0 auto', textAlign: 'center',
};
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
const bodyDiagramTitle: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5 };
const bodyDiagramToggle: React.CSSProperties = {
flex: 1, display: 'flex', alignItems: 'center', gap: 8, padding: '11px 0', margin: '-11px 0',
background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left',
};
// Grande zone à toucher (44 px) sans changer la place prise.
const bodyDiagramCloseBtn: React.CSSProperties = {
width: 44, height: 44, margin: '-11px -11px -11px 0', background: 'none', border: 'none',
color: 'var(--text-dim)', display: 'flex', alignItems: 'center',
justifyContent: 'center', cursor: 'pointer', flexShrink: 0,
};
const pausedBanner: React.CSSProperties = {
position: 'fixed', left: '50%', transform: 'translateX(-50%)',
bottom: 'calc(max(10px, env(safe-area-inset-bottom)) + 86px)', zIndex: 55,
display: 'flex', alignItems: 'center', gap: 14, borderRadius: 14, padding: '6px 6px 6px 14px',
background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
};
const pausedResume: React.CSSProperties = {
minHeight: 40, padding: '0 16px', borderRadius: 10, border: 'none', cursor: 'pointer',
background: 'linear-gradient(135deg, var(--brand-1), var(--brand-2))', color: '#fff', fontSize: 13, fontWeight: 800,
};

// ─── Échauffement cardio ─────────────────────────────────────────────────

const cardioCard: React.CSSProperties = {
borderRadius: 26, padding: '16px 16px', marginBottom: 14,
};
const prepToggle: React.CSSProperties = {
width: '100%', display: 'flex', alignItems: 'center', gap: 8, borderRadius: 18,
padding: '10px 16px', marginBottom: 14, cursor: 'pointer',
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
<div style={{ maxWidth: 380, width: '100%', textAlign: 'center', margin: 'auto 0' }}>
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
session: WorkoutSession;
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
// (Séries ajoutées ou retirées comprises, échauffements à part.)
const plannedSets = workout.exercises.reduce((sum, ex) => sum + countSets(session.exerciseProgress[ex.id], ex.sets).total, 0);
const totalSets = Object.values(session.exerciseProgress).flat().filter(isWorkingSet).length;
// Une séance d'échauffements seulement est enregistrée quand même.
const nothingDone = !Object.values(session.exerciseProgress).flat().some(isPerformedSet);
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
// Durée bornée pour la charge : une séance restée ouverte ne compte pas 20 h d'effort.
const loadMs = effectiveMinutes({ durationMs, exerciseProgress: session.exerciseProgress }) * 60000;
const cal = Math.round((caloriesPerHour / 60) * durationMin);
const tonnage = computeTonnage(session.exerciseProgress);
const comparison = compareSessionToHistory(history, session.dayId, tonnage);
// Tonnage stocké en kg : on l'affiche dans l'unité choisie (comme l'onglet Stats).
const toDisplayTonnage = (kg: number) => (weightUnit === 'lbs' ? Math.round(kgToLbs(kg)) : kg);

// Estimation du temps de repos total : le temps réel n'est pas connu, on additionne
// le repos prévu (réglé à la main, sinon celui de l'exercice, sinon le défaut) pour
// chaque série réellement faite (les séries passées ne comptent pas). Dans un groupe
// enchaîné, seul le dernier membre a un repos ; le tout dernier repos est remplacé
// par le retour au calme.
const rests = workout.exercises.flatMap((ex) => {
if (isChained(ex, session.disabledSupersetGroupIds)) {
const members = supersetMemberIndexes(workout.exercises, ex.supersetGroupId as string);
if (workout.exercises[members[members.length - 1]].id !== ex.id) return [];
}
const count = (session.exerciseProgress[ex.id] ?? []).filter(isPerformedSet).length;
return count ? [{ count, secs: customRestSeconds[ex.id] ?? ex.restSeconds ?? defaultRestSeconds }] : [];
});
const totalRestSeconds = Math.max(0, rests.reduce((s, r) => s + r.count * r.secs, 0) - (rests[rests.length - 1]?.secs ?? 0));
const restMin = Math.min(Math.round(totalRestSeconds / 60), durationMin);
// Records battus aujourd'hui, comparés aux séances d'avant.
const records = getSessionPRs(
workout.exercises, session.exerciseProgress,
session.exerciseNameOverrides,
history.filter((h) => h.id !== `${session.dayId}-${session.startTime}`),
);
const weightText = (kg: number) => `${formatWeightForDisplay(String(kg), weightUnit).replace('.', ',')} ${weightUnitLabel(weightUnit)}`;
const recordText = (value: number, unit: SessionPR['unit']) => (unit === 'reps' ? `${value} reps` : weightText(value));

const allEntries = workout.exercises.flatMap((ex) =>
(session.exerciseProgress[ex.id] ?? []).filter(isWorkingSet).map((e) => ({ reps: e.reps, targetReps: ex.targetReps }))
);
const outOfRangeCount = allEntries.filter((e) => isRepOutOfRange(e.reps, e.targetReps)).length;
const pct = allEntries.length > 0 ? outOfRangeCount / allEntries.length : 0;

const getRec = () => {
if (isFree) return { icon: <IconTarget size={20} color="#4CAF50" />, title: 'Séance enregistrée', detail: 'Tes charges sont gardées pour la prochaine fois.', color: '#4CAF50' };
if (isPartialSession) return { icon: <IconTarget size={20} color="#9b9b9b" />, title: 'Séance écourtée', detail: 'Pas grave : chaque série compte. Reprends là où tu t\'es arrêté à la prochaine séance.', color: '#9b9b9b' };
if (pct > 0.35) return { icon: <IconScale size={20} color="#f5a623" />, title: 'Calibration poids requise', detail: `${outOfRangeCount} série(s) hors plage cible. Ajuste les charges de ±2,5 kg.`, color: '#f5a623' };
if (pct > 0.1) return { icon: <IconThumbsUp size={20} color="#e8a020" />, title: 'Bonne séance, quelques ajustements', detail: `${outOfRangeCount} série(s) légèrement hors cible. Surveille la semaine prochaine.`, color: '#e8a020' };
return { icon: <IconTarget size={20} color="#4CAF50" />, title: 'Exécution parfaite !', detail: nextTime.some((n) => n.tip.tone === 'up')
? 'Toutes les séries dans la plage cible. Regarde « La prochaine fois » pour savoir où monter.'
: 'Toutes les séries dans la plage cible. Continue à cette charge et vise plus de reps.', color: '#4CAF50' };
};

// « La prochaine fois » : une suggestion par exercice fait, tirée de la
// séance qui vient de finir (marche donc dès la toute première séance).
const nextTime = workout.exercises.flatMap((ex) => {
const sets = session.exerciseProgress[ex.id] ?? [];
if (!sets.some(isWorkingSet)) return [];
const done = asDone(ex, session.exerciseNameOverrides?.[ex.id]);
const barType = usesBarbell(done);
const incrementKg = barType === 'Barre' || barType === 'Barre EZ'
? Math.min(...gym.plates) * 2
: gym.otherIncrementKg;
const tip = getNextTimeSuggestion(
sets, ex.targetReps, ex.sets,
isFinite(incrementKg) ? incrementKg : gym.otherIncrementKg,
(kg) => `${formatWeightForDisplay(String(kg), weightUnit).replace('.', ',')} ${weightUnitLabel(weightUnit)}`
);
return tip ? [{ id: ex.id, name: done.name, tip }] : [];
});

const rec = getRec();

const handleSelectRpe = (value: number) => {
setRpe(value);
const trainingLoad = computeTrainingLoad(value, loadMs);
updateLastSessionRPE(value, tonnage, trainingLoad);
};

const handleShare = async () => {
if (sharing) return;
setSharing(true);
try {
const completedSetsCount = Object.values(session.exerciseProgress).reduce(
(sum, sets) => sum + sets.filter(isWorkingSet).length,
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
prNames: records.map((r) => r.name),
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

// Rien n'a été enregistré : pas de RPE ni de note (ils iraient sur la séance
// précédente), pas de félicitations.
if (nothingDone) {
return (
<div className={screenClass} style={completeScreen}>
<div style={{ maxWidth: 380, width: '100%', textAlign: 'center', margin: 'auto 0' }}>
<h2 style={{ color: 'var(--text-primary)', fontSize: 22, fontWeight: 800, marginBottom: 8, letterSpacing: -0.5 }}>Séance arrêtée</h2>
<p style={{ color: 'var(--text-muted)', fontSize: 14, lineHeight: '20px', marginBottom: 24 }}>Aucune série faite : rien n'a été enregistré.</p>
<button style={completeBtnStyle} onClick={onBack}>Retour à l'accueil</button>
</div>
</div>
);
}

return (
<div className={screenClass} style={completeScreen}>
{showConfetti && <ConfettiBurst count={40} style={ultraAnimationStyle} />}
<div style={{ maxWidth: 400, width: '100%', margin: 'auto 0' }}>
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
{restMin > 0 && (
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

{records.length > 0 && (
<div style={progressionCard}>
<p style={{ color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5, marginBottom: 10 }}>
RECORDS DU JOUR
</p>
{records.map((r) => (
<div key={r.name} style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
<RecordMedal size={22} />
<p style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: '19px' }}>
<strong style={{ color: 'var(--text-primary)' }}>{r.name}</strong> : {recordText(r.before, r.unit)} → <strong style={{ color: 'var(--text-primary)' }}>{recordText(r.after, r.unit)}</strong>
</p>
</div>
))}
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
<div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6, marginBottom: rpe ? 8 : 0 }}>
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
{RPE_LABELS[rpe]} · charge : <strong style={{ color: 'var(--text-secondary)' }}>{computeTrainingLoad(rpe, loadMs)}</strong>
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

{/* Sans grammes ni calories : le public est jeune, et la « fenêtre de 30 minutes » est un mythe. */}
<div style={{ background: 'var(--bg-gold-tint)', borderRadius: 14, padding: 14, marginBottom: 20, border: '1px solid var(--border-gold-tint)' }}>
<p style={{ color: 'var(--text-gold-label)', fontSize: 11, fontWeight: 700, marginBottom: 6 }}><span style={{ display: 'inline-flex', verticalAlign: '-2px', marginRight: 6 }}><IconUtensils size={13} /></span>Récupération</p>
<p style={{ color: 'var(--text-secondary)', fontSize: 13, lineHeight: '19px' }}>
Bois de l'eau et prends un vrai repas dans les prochaines heures. Et dors bien : c'est là que tu récupères.
</p>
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
boxShadow: '0 8px 24px rgba(232,160,32,0.4)', width: 'max-content', maxWidth: '90%',
pointerEvents: 'none', // il passe devant les boutons du haut, qui doivent rester utilisables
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
pointerEvents: 'none', // un message ne doit pas avaler l'appui sur le bouton qu'il recouvre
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
// Pas de justifyContent:'center' : un contenu plus haut que l'écran débordait en
// haut, hors d'atteinte. Le bloc enfant se centre avec margin:'auto 0'.
display: 'flex', flexDirection: 'column', alignItems: 'center',
padding: 'calc(24px + env(safe-area-inset-top)) 20px calc(24px + env(safe-area-inset-bottom))', overflowY: 'auto',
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
// Sur 2 lignes de 5 : à 10 sur une ligne, on touchait le voisin.
height: 40, borderRadius: 9,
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

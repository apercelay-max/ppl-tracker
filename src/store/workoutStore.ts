import { useMemo } from 'react';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { saveBackup } from '../lib/localBackups';
import { Exercise, WorkoutDay, WorkoutSession, ExerciseProgress, SetEntry, HistoryEntry, TimerState, CardioActivityType, CardioEntry, CardioStats, BodyWeightEntry, MassMeasurement, NavTabKey } from '../data/types';
import { getWorkout, getBaseWorkout, setCustomWorkouts, setSessionWorkoutOverride, setFreeWorkouts, MESOCYCLE_WEEKS, MESOCYCLE_ID, getMesocycleWeekForDate } from '../data/workouts';
import { applyAdaptation, estimateWorkoutMinutes, plannedMinutes, passageAsGym, PASSAGE_GYM_ID, type Gym, type GymProfile, type SessionAdaptation } from '../utils/gymAdapt';
import { createFreeWorkout, isFreeWorkoutId, makeFreeExercise, FREE_DEFAULT_REST, type FreePick } from '../utils/freeSession';
import { Program } from '../data/programs';
import { computeTonnage, computeTrainingLoad, effectiveMinutes, getLastExerciseSets, getLastSetsByName } from '../utils/training';
import { isTimedExercise } from '../utils/muscleMap';
import { isPerformedSet, isTimedTarget } from '../utils/weight';
import { getNextStep, setDoneIn, protectedSupersetGroupIds, isCuttable } from '../utils/supersets';
import type { TrainingProfile } from '../utils/onboardingQuiz';
import { closeEndedPauses, dayNumber, STREAK_DEFAULT_REST_DAYS, STREAK_REST_DAY_CHOICES, type StreakPause } from '../utils/streak';

const notifSupported = typeof Notification !== 'undefined';
let notifTimeoutId: ReturnType<typeof setTimeout> | null = null;
// Vrai dès que le 1er chargement du stockage local a eu lieu (voir merge).
let restTimerRearmed = false;

// Sur beaucoup de navigateurs mobiles (Chrome/Android notamment), appeler
// `new Notification()` sur une page contrôlée par un service worker lève
// une exception (Illegal constructor) — silencieuse dans un setTimeout,
// donc la notif ne partait jamais quand on quittait l'appli. On passe par
// le service worker (showNotification) qui, lui, fonctionne même quand
// l'appli est en arrière-plan, avec repli sur l'ancienne méthode si besoin.
const fireRestNotification = () => {
try {
const { beepEnabled, beepTone, beepVolume } = useWorkoutStore.getState();
if (beepEnabled) playBeep(beepTone, beepVolume);
} catch (_) {}
// Le bip est joué plus haut même sans API Notification (Safari iOS hors PWA).
if (!notifSupported || Notification.permission !== 'granted') return;
const title = '\u{1F4AA} Repos terminé !';
// `renotify` est dans la spec mais absent de lib.dom : on l'ajoute au type.
const options: NotificationOptions & { renotify?: boolean } = {
body: "C'est reparti → série suivante.",
silent: false,
icon: '/icon-192.png',
badge: '/icon-192.png',
tag: 'ppl-rest-timer',
renotify: true,
};
if ('serviceWorker' in navigator) {
navigator.serviceWorker.ready
.then((reg) => reg.showNotification(title, options))
.catch(() => { try { new Notification(title, options); } catch (_) {} });
} else {
try { new Notification(title, options); } catch (_) {}
}
};

const scheduleRestNotification = (seconds: number) => {
// Pas de garde sur notifSupported : c'est aussi ce minuteur qui joue le bip
// de fin de repos, qui ne devait pas dépendre de l'API Notification.
if (notifTimeoutId) clearTimeout(notifTimeoutId);
notifTimeoutId = setTimeout(() => { notifTimeoutId = null; fireRestNotification(); }, seconds * 1000);
};

const cancelRestNotification = () => {
if (notifTimeoutId) { clearTimeout(notifTimeoutId); notifTimeoutId = null; }
};

const vibrate = () => {
try { if ('vibrate' in navigator) navigator.vibrate([100, 50, 100]); } catch (_) {}
};

// Petit retour haptique (vibration courte) pour les actions fréquentes —
// volontairement plus discret que `vibrate()` (utilisé pour le repos) pour
// ne pas fatiguer à chaque série validée.
const tapVibrate = () => {
try { if ('vibrate' in navigator) navigator.vibrate(15); } catch (_) {}
};

// Vibration un peu plus marquée pour un événement "important" (fin de
// séance) — distincte du tap léger et du motif du PR (voir SessionScreen).
const successVibrate = () => {
try { if ('vibrate' in navigator) navigator.vibrate([40, 30, 40]); } catch (_) {}
};

/** Vibration qui respecte le réglage « Vibrations », lu au moment de vibrer (il peut changer pendant un repos). */
export const buzz = (pattern: number | number[]) => {
try { if (useWorkoutStore.getState().hapticsEnabled && 'vibrate' in navigator) navigator.vibrate(pattern); } catch (_) {}
};

// ── Bip de fin de repos (Web Audio, pas besoin de fichier son) ────────────
export type BeepTone = 'doux' | 'classique' | 'urgent' | 'melodique' | 'cloche';

/** Ce que le coach vocal dit. 'court' = seulement ce qu'on ne peut pas deviner
 *  sans regarder (numéro de série, charge, fin de repos) ; 'complet' ajoute le
 *  contexte et les encouragements. Au bout de trois séances la plupart des gens
 *  passent en 'court' — d'où le réglage. */
export type VoiceVerbosity = 'court' | 'complet';
export type UiStyle = 'nouveau' | 'classique' | 'sport' | 'epure' | 'points';
// Où se range la barre de navigation : capsule en bas (historique), ou barre d'onglets
// en haut — « ruban » (une ligne qui défile) ou « sommaire » (panneau qui descend).
export type NavBarPosition = 'bottom' | 'ruban' | 'sommaire';
// Effet 3D au défilement de l'accueil (voir hooks/useScrollTilt.ts) : la carte tout en bas de l'écran s'éloigne.
export type ScrollTilt = 'off' | 'recul' | 'balancoire';
// Style « Points » : même interface que « Nouveau », mais le texte important et les
// icônes sont dessinés en petits points lumineux (voir components/DotEngine.tsx).
export type DotDensity = 'minimal' | 'complet';
export type DotSize = 'm' | 'l' | 'xl';
export type DotAnimation = 'none' | 'pop' | 'scan' | 'pulse' | 'wave' | 'ripple' | 'twinkle';
let audioCtx: AudioContext | null = null;

interface BeepNote { freq: number; delay: number; dur: number; }

// Chaque tonalité est une petite suite de notes (fréquence, décalage,
// durée) — ça permet des sons variés (bips répétés, mélodie, cloche qui
// résonne) sans avoir besoin de fichiers audio.
const BEEP_PATTERNS: Record<BeepTone, BeepNote[]> = {
doux: [{ freq: 440, delay: 0, dur: 0.18 }],
classique: [{ freq: 880, delay: 0, dur: 0.12 }, { freq: 880, delay: 0.2, dur: 0.12 }],
urgent: [{ freq: 1046, delay: 0, dur: 0.1 }, { freq: 1046, delay: 0.18, dur: 0.1 }, { freq: 1046, delay: 0.36, dur: 0.1 }],
melodique: [{ freq: 523, delay: 0, dur: 0.15 }, { freq: 659, delay: 0.16, dur: 0.15 }, { freq: 784, delay: 0.32, dur: 0.3 }],
cloche: [{ freq: 660, delay: 0, dur: 0.9 }, { freq: 990, delay: 0, dur: 0.9 }],
};

// volume : 0-100, réglable dans les Réglages
const playBeep = (tone: BeepTone, volume: number = 70) => {
try {
const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
if (!Ctx) return;
if (!audioCtx) audioCtx = new Ctx();
if (audioCtx.state === 'suspended') audioCtx.resume();
const ctx = audioCtx;
const now = ctx.currentTime;
const peak = Math.max(0, Math.min(1, volume / 100)) * 0.35;
const notes = BEEP_PATTERNS[tone] ?? BEEP_PATTERNS.classique;
for (const note of notes) {
const start = now + note.delay;
const osc = ctx.createOscillator();
const gain = ctx.createGain();
osc.type = 'sine';
osc.frequency.value = note.freq;
gain.gain.setValueAtTime(0.0001, start);
gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), start + 0.01);
gain.gain.exponentialRampToValueAtTime(0.0001, start + note.dur);
osc.connect(gain).connect(ctx.destination);
osc.start(start);
osc.stop(start + note.dur + 0.02);
}
} catch (_) {}
};

// ── Wake Lock ─────────────────────────────────────────────────────────────
let wakeLockSentinel: WakeLockSentinel | null = null;
// Deux demandes rapprochées prendraient deux verrous, dont un jamais relâché.
let wakeLockPending = false;

const requestWakeLock = async () => {
try {
if (wakeLockSentinel || wakeLockPending) return;
if ('wakeLock' in navigator) {
wakeLockPending = true;
const sentinel = await (navigator as Navigator & { wakeLock: { request: (type: string) => Promise<WakeLockSentinel> } }).wakeLock.request('screen');
wakeLockSentinel = sentinel;
sentinel.addEventListener('release', () => { if (wakeLockSentinel === sentinel) wakeLockSentinel = null; });
// Séance finie ou réglage coupé pendant l'attente : on rend le verrou tout de suite.
if (!useWorkoutStore.getState().wakeLockEnabled || !sessionInProgress()) releaseWakeLock();
}
} catch (_) {}
wakeLockPending = false;
};

const releaseWakeLock = () => {
if (wakeLockSentinel) { wakeLockSentinel.release(); wakeLockSentinel = null; }
};

// Le navigateur relâche le verrou quand la page passe en arrière-plan : on le
// reprend au retour, mais seulement si une séance est en cours et que le
// réglage est actif — sinon l'écran restait allumé en permanence, même sur
// l'accueil ou avec « Garder l'écran allumé » désactivé.
const sessionInProgress = (): boolean => {
const { session } = useWorkoutStore.getState();
return !!session && !session.isComplete;
};

/** Reprend le verrou d'écran s'il doit être tenu (séance en cours et réglage actif). */
export const ensureWakeLock = () => {
if (useWorkoutStore.getState().wakeLockEnabled && sessionInProgress()) requestWakeLock();
};

if (typeof document !== 'undefined') {
document.addEventListener('visibilitychange', () => { if (!document.hidden) ensureWakeLock(); });
// Après un rechargement en pleine séance, personne ne le redemandait : on le
// reprend au premier toucher (certains navigateurs refusent sans geste).
document.addEventListener('click', ensureWakeLock, true);
}

export interface HomeSectionsVisible {
aiCoach: boolean;
coach: boolean;
cycle: boolean;
nutrition: boolean;
supersetRule: boolean;
muscleAlert: boolean;
cardio: boolean;
weeklyGoal: boolean;
nextSession: boolean;
lastSession: boolean;
weeklyStats: boolean;
bodyWeight: boolean;
personalRecord: boolean;
exerciseProgress: boolean;
plateau: boolean;
}

export type HomeSectionKey =
| 'aiCoach' | 'coach' | 'cycle' | 'seances' | 'nutrition' | 'supersetRule' | 'muscleAlert' | 'cardio' | 'weeklyGoal' | 'nextSession'
| 'lastSession' | 'weeklyStats' | 'bodyWeight' | 'personalRecord' | 'exerciseProgress' | 'plateau';

const DEFAULT_HOME_ORDER: HomeSectionKey[] = [
'coach', 'nextSession', 'aiCoach', 'lastSession', 'weeklyStats', 'cycle', 'weeklyGoal', 'seances', 'muscleAlert', 'cardio', 'nutrition', 'supersetRule',
'bodyWeight', 'personalRecord', 'exerciseProgress', 'plateau',
];

// La « partie simple » de l'accueil : les blocs qui restent affichés en
// permanence. Les autres ne sont NI retirés NI déplacés dans les réglages —
// ils attendent derrière le bouton « Tout voir » en bas de l'écran, à un tap.
// L'utilisateur compose lui-même cette liste depuis le mode édition de l'accueil
// (l'étoile sur chaque widget), d'où un réglage persisté plutôt qu'une
// constante figée.
//
// Trois blocs seulement, choisis par l'utilisateur : ce qu'il vient faire (la prochaine
// séance), ce que le coach a repéré, et où il en est de sa semaine. Le cycle
// et la liste des séances passent derrière « Tout voir » — c'est ce qui
// occupait le plus de hauteur pour de l'information qu'on ne relit pas à
// chaque ouverture. Le coach ne coûte rien les premiers jours : il s'efface
// déjà tout seul tant qu'aucune séance n'est terminée.
const DEFAULT_HOME_ESSENTIALS: Record<HomeSectionKey, boolean> = {
aiCoach: true, coach: true, nextSession: true, weeklyGoal: true,
cycle: false, seances: false, lastSession: false, weeklyStats: false,
nutrition: false, supersetRule: false, muscleAlert: false, cardio: false,
bodyWeight: false, personalRecord: false, exerciseProgress: false, plateau: false,
};

// kcal/h par défaut pour chaque type d'activité cardio (utilisées pour
// estimer les calories brûlées, réglables dans Réglages).
const DEFAULT_CARDIO_KCAL_PER_HOUR: Record<CardioActivityType, number> = {
velo: 450,
marche: 250,
course: 600,
autre: 350,
};

// `icon` est une clé traduite en SVG par components/DataIcon.tsx (ce fichier
// ne peut pas contenir de JSX).
export const CARDIO_TYPE_LABELS: Record<CardioActivityType, { label: string; icon: string }> = {
velo: { label: 'Vélo', icon: 'bike' },
marche: { label: 'Marche', icon: 'walk' },
course: { label: 'Course à pied', icon: 'run' },
autre: { label: 'Autre', icon: 'other' },
};

// Tous les onglets possibles de la barre de navigation, activables/désactivables
// individuellement dans les Réglages — "settings" reste toujours affiché (voir
// NavBar.tsx) pour ne jamais bloquer l'accès aux réglages.
export const NAV_TAB_ORDER: NavTabKey[] = [
'home', 'objectifs', 'historique', 'cardio', 'exercices', 'catalogue', 'poids', 'dashboard', 'profil', 'settings',
];

// L'onglet « tableur » a été retiré (nov. 2026). Une sauvegarde plus ancienne peut encore
// contenir cette clé : le merge plus bas la garde telle quelle, elle n'est plus lue nulle part.
const DEFAULT_NAV_TABS_ENABLED: Record<NavTabKey, boolean> = {
home: true, objectifs: true, historique: true, cardio: true,
exercices: true, catalogue: true, poids: true, dashboard: true, coach: true, profil: true, settings: true,
};

// Parmi les onglets activés, ceux qui restent épinglés directement dans la
// barre plutôt que derrière le bouton + (voir Réglages → Apparence → Barre
// de menus). Tout épinglé par défaut : rien ne change tant que l'utilisateur ne
// personnalise pas la répartition lui-même.
const DEFAULT_NAV_TABS_PINNED: Record<NavTabKey, boolean> = {
// Seuls l'essentiel est épinglé d'origine (Accueil, Historique, Stats, et
// Réglages qui l'est toujours) : onze onglets d'un coup se coupaient sur un
// écran de 375 px. Le reste est dans le menu « Plus », à épingler dans
// Réglages si voulu. Les sauvegardes existantes gardent leur répartition.
home: true, historique: true, dashboard: true, settings: true,
objectifs: false, cardio: false, exercices: false, catalogue: false, poids: false, profil: false, coach: false,
};

// Matériel de la salle — sert au calcul des disques (« 2×10 + 2,5 par côté »)
// et au mode « salle inconnue ». Valeurs par défaut = salle française
// classique : barre olympique 20 kg, barre EZ 10 kg, disques de 1,25 à 25.
const DEFAULT_GYM_PROFILE: GymProfile = {
  barKg: 20,
  ezBarKg: 10,
  plates: [25, 20, 15, 10, 5, 2.5, 1.25],
  otherIncrementKg: 2.5,
  availableEquipment: ['Barre', 'Barre EZ', 'Haltères', 'Machine', 'Poulie', 'Poids du corps'],
  machines: [],
  machinesListComplete: false,
};

/**
 * Salle créée d'office : tant que l'utilisateur n'en a qu'une, rien ne lui est demandé
 * au démarrage d'une séance. Identifiant fixe pour la toute première, pour
 * qu'une sauvegarde d'avant les salles multiples y retombe naturellement.
 */
const INITIAL_GYM: Gym = { ...DEFAULT_GYM_PROFILE, id: 'gym-principale', name: 'Ma salle' };

const makeDefaultGym = (name = 'Ma salle'): Gym => ({
  ...DEFAULT_GYM_PROFILE,
  id: `gym-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  name,
});

/**
 * Nombre de séances gardées dans l'historique local.
 * C'était 50 — soit environ trois mois à quatre séances par semaine, après
 * quoi les plus anciennes disparaissaient définitivement, sans prévenir.
 * Passé à 500 (deux ans), puis à 1500 pour qu'un import depuis Strong ou Hevy
 * ne perde pas les premières années : ~1,5 ko l'entrée, soit 2 à 3 Mo au
 * plafond, sous le quota du stockage local (~5 Mo) mais pas négligeable pour
 * la synchro cloud, qui envoie l'état entier.
 */
export const HISTORY_LIMIT = 1500;

// Au-delà de ce trou sans aucune série validée, la séance a été oubliée : ce
// temps-là ne compte pas dans sa durée.
const FORGOTTEN_GAP_MS = 3 * 60 * 60 * 1000;

const NOTE_MAX_LENGTH = 300;
// Assez pour que deux appareils se mettent d'accord, sans grossir sans fin.
const DELETED_IDS_LIMIT = 500;

interface WorkoutStore {
session: WorkoutSession | null;
timer: TimerState;
currentWeek: number;
// Cycle de semaines auquel se rapporte `currentWeek` (voir MESOCYCLE_ID dans
// data/workouts.ts) : permet de recaler la semaine d'un téléphone qui avait
// encore l'ancien compteur quand le programme change de mésocycle.
mesocycleId: string;
history: HistoryEntry[];
theme: 'dark' | 'light';
// Préférence d'apparence choisie par l'utilisateur (Réglages → Apparence) : 'system'
// suit le thème du téléphone (clair/sombre) et se met à jour tout seul si
// l'appareil change d'heure/luminosité ; 'light'/'dark' est un choix figé
// qui prend le dessus. `theme` ci-dessus reste la valeur RÉSOLUE utilisée
// partout ailleurs dans l'appli (data-theme, AMOLED...) — c'est
// `setThemeMode` qui la garde synchronisée.
themeMode: 'system' | 'light' | 'dark';
wakeLockEnabled: boolean;
customRestSeconds: Record<string, number>;
// Notes personnelles par exercice (réglage de la machine, prise…). Clé : voir
// noteKeyFor dans utils/training.ts.
exerciseNotes: Record<string, string>;
// Éléments supprimés, pour qu'une fusion entre deux appareils ne les fasse pas
// revenir : date de suppression, ou −date si l'élément a été remis depuis.
deletedIds: Record<string, number>;
accentTheme: string;
customAccentColor: string;
amoledMode: boolean;
fontScale: 'sm' | 'md' | 'lg';
homeSections: HomeSectionsVisible;
homeSectionOrder: HomeSectionKey[];
homeEssentials: Record<HomeSectionKey, boolean>;
iconShape: 'square' | 'rounded' | 'circle';
iconSize: 'sm' | 'md' | 'lg';
defaultRestSeconds: number;
weightUnit: 'kg' | 'lbs';
  weightUnitToggleStyle: 'toast' | 'menu';
highContrast: boolean;
cycleDoneIds: string[];
beepEnabled: boolean;
beepTone: BeepTone;
beepVolume: number;
caloriesPerHour: number;
bodyDiagramEnabled: boolean;
cardioHistory: CardioEntry[];
cardioKcalPerHour: Record<CardioActivityType, number>;
weeklySessionGoal: number;
homeSectionColors: Partial<Record<HomeSectionKey, string>>;
navBarEnabled: boolean;
navBarPosition: NavBarPosition;
navBarTabsEnabled: Record<NavTabKey, boolean>;
navBarPinned: Record<NavTabKey, boolean>;
// Salles enregistrées (Réglages → Mes salles). Il y en a toujours au moins
// une ; la question « tu es dans quelle salle ? » n'apparaît au démarrage
// d'une séance qu'à partir de deux.
gyms: Gym[];
activeGymId: string;
// Affichage de l'aide au chargement des disques : c'est une préférence
// d'affichage, elle vaut pour toutes les salles.
plateHelperEnabled: boolean;
// Style de l'interface : « nouveau » (surfaces pleines, chiffres condensés,
// saisie au pouce), « classique » (verre et halo, le design d'avant septembre
// 2026), « sport » (noir, dense en chiffres, façon montre de sport) ou
// « epure » (noir et blanc, sans cadres, une seule police).
// Réglages → Apparence.
uiStyle: UiStyle;
scrollTilt: ScrollTilt;
dotDensity: DotDensity;
dotSize: DotSize;
dotAnimation: DotAnimation;
// Ancien réglage unique, conservé le temps de la migration des sauvegardes.
gymProfile: GymProfile;
// Valider une série en secouant le téléphone (mains prises/pleines de magnésie).
shakeToValidateEnabled: boolean;
// Adaptation appliquée à la séance en cours (temps dispo, forme du jour,
// matériel dispo) — null quand la séance est celle du programme.
sessionAdaptation: SessionAdaptation | null;
// Horodatage du début de la pause en cours, null si la séance tourne.
sessionPausedAt: number | null;
bodyWeightHistory: BodyWeightEntry[];
activeProgramId: string;
customPrograms: Program[];
// Programmes supprimés que l'historique cite encore : cachés des listes, gardés
// pour que les anciennes séances gardent leurs noms (voir removeCustomProgram).
archivedPrograms: Program[];
badgesEnabled: boolean;
// ─── Coach vocal ─────────────────────────────────────────────────────────
// Éteint par défaut : une appli qui se met à parler toute seule après une
// mise à jour est une mauvaise surprise, surtout dans une salle silencieuse.
voiceCoachEnabled: boolean;
voiceRate: number;
voiceNatural: boolean;
voiceSmart: boolean;
voiceVerbosity: VoiceVerbosity;
totalSessionsCompleted: number;
totalCardioSessions: number;
bestWeekStreak: number;
// ─── Série de séances (flamme de l'accueil, voir utils/streak.ts) ────────
// La série elle-même est recalculée depuis l'historique : seuls ses réglages
// sont enregistrés (et synchronisés). Les pauses finies sont gardées, car la
// série est rejouée depuis le début : oublier une pause ferait réapparaître le
// trou des vacances et casserait la série après coup.
streakPillEnabled: boolean;
streakRestDays: number;
streakPauses: StreakPause[];
hapticsEnabled: boolean;
// « Animations réduites » (Réglages → Effets) : coupe les mouvements
// décoratifs, comme le réglage Accessibilité du téléphone (voir utils/motion.ts).
reduceMotion: boolean;
ultraAnimationsEnabled: boolean;
// Style visuel des effets "Ultra animations" (confettis par défaut, ou
// feu d'artifice / étincelles — voir Réglages → Personnalisation).
ultraAnimationStyle: 'confetti' | 'fireworks' | 'sparkles';
// Style de transition entre écrans en mode "Ultra animations" (rebond par
// défaut = comportement historique, ou glissement / zoom / rotation).
ultraTransitionStyle: 'bounce' | 'slide' | 'zoom' | 'flip';
// Choix fait au tout premier lancement (voir OnboardingModal.tsx / App.tsx) :
// "aime personnaliser" ou "préfère la simplicité". `hasCompletedOnboarding`
// distingue une toute nouvelle installation (false → montre l'écran de
// choix) d'une installation déjà existante avant l'ajout de cet écran (voir
// merge() plus bas : grandfathered à true/false=simplicityMode pour ne rien
// changer au comportement déjà en place chez l'utilisateur).
hasCompletedOnboarding: boolean;
// true = "simplicité" choisi — masque les réglages de personnalisation
// cosmétique (couleurs, icônes, animations, barre de menus, accueil) dans
// SettingsScreen, en ne gardant que l'essentiel. Modifiable à tout moment
// depuis Réglages → Apparence → "Réglages avancés", pas figé après le choix
// initial.
simplicityMode: boolean;
// Réponses du quiz de démarrage (objectif, niveau, matériel, blessures...) —
// null tant que le quiz n'a jamais été rempli. Sert à pré-remplir le quiz
// quand on le refait et à expliquer d'où vient le programme généré (voir
// components/OnboardingQuiz.tsx et utils/onboardingQuiz.ts).
trainingProfile: TrainingProfile | null;
startSession: (dayId: string, adaptation?: SessionAdaptation | null, gymId?: string, passageGym?: GymProfile | null) => void;
completeSet: (exerciseId: string, setIndex: number, entry: SetEntry) => void;
editSet: (exerciseId: string, setIndex: number) => void;
restoreSessionPosition: (exerciseIndex: number, setIndex: number) => void;
skipSet: () => void;
skipExercise: () => void;
shortenSession: () => void;
switchToExercise: (exerciseId: string) => void;
setExerciseNameOverride: (exerciseId: string, name: string | null) => void;
toggleSupersetRest: (groupId: string, disabled: boolean) => void;
addSet: (exerciseId: string) => void;
removeSet: (exerciseId: string) => void;
toggleSetWarmup: (exerciseId: string, setIndex: number) => void;
setSetRir: (exerciseId: string, setIndex: number, rir: 1 | 2 | 3 | null) => void;
// Exercice en plus, pour la séance en cours seulement : le programme ne change pas.
addExtraExercise: (ex: Exercise) => 'added' | 'exists';
removeExtraExercise: (exerciseId: string) => boolean;
setExerciseNote: (key: string, text: string) => void;
finishSession: () => void;
  /** Séances libres (en cours et dans l'historique). */
  freeWorkouts: WorkoutDay[];
  startFreeSession: () => string;
  setFreeRest: (seconds: number) => void;
  addFreeExercise: (pick: FreePick, sets: number) => void;
  deleteHistoryEntry: (id: string) => void;
// Corrige une séance passée. false = rien n'a changé (séance inconnue, valeur
// impossible, ou plus aucune série faite).
updateHistoryEntry: (id: string, patch: Partial<Pick<HistoryEntry, 'exerciseProgress' | 'note' | 'rpe' | 'durationMs' | 'date'>>) => boolean;
abandonSession: () => void;
// Pause de la SÉANCE (à ne pas confondre avec pauseTimer, qui ne gèle que le
// minuteur de repos). Quand on reprend, on décale session.startTime de la
// durée de la pause : le chrono repart d'où il s'était arrêté sans qu'aucun
// autre calcul n'ait à connaître l'existence de la pause.
pauseSession: () => void;
resumeSession: () => void;
startTimer: (seconds: number) => void;
skipTimer: () => void;
// Fin naturelle du repos (compte à rebours arrivé à zéro) : sonne si ce n'est pas déjà fait.
completeTimer: () => void;
reduceTimer: (secondsToRemove: number) => void;
addTimer: (secondsToAdd: number) => void;
pauseTimer: () => void;
resumeTimer: () => void;
setCurrentWeek: (week: number) => void;
setTheme: (t: 'dark' | 'light') => void;
setThemeMode: (m: 'system' | 'light' | 'dark') => void;
setWakeLockEnabled: (enabled: boolean) => void;
advanceSession: () => void;
saveCustomRest: (exerciseId: string, seconds: number) => void;
clearCustomRest: (exerciseId: string) => void;
updateLastSessionRPE: (rpe: number, tonnage: number, trainingLoad: number) => void;
updateLastSessionNote: (note: string) => void;
setAccentTheme: (id: string) => void;
setFontScale: (s: 'sm' | 'md' | 'lg') => void;
setHomeSectionVisible: (key: keyof HomeSectionsVisible, visible: boolean) => void;
setHomeEssential: (key: HomeSectionKey, essential: boolean) => void;
moveHomeSection: (key: HomeSectionKey, direction: 'up' | 'down') => void;
setHomeSectionOrder: (order: HomeSectionKey[]) => void;
setIconShape: (shape: 'square' | 'rounded' | 'circle') => void;
setIconSize: (size: 'sm' | 'md' | 'lg') => void;
setDefaultRestSeconds: (seconds: number) => void;
setWeightUnit: (unit: 'kg' | 'lbs') => void;
  setWeightUnitToggleStyle: (style: 'toast' | 'menu') => void;
setHighContrast: (enabled: boolean) => void;
setBeepEnabled: (enabled: boolean) => void;
setBeepTone: (tone: BeepTone) => void;
setBeepVolume: (value: number) => void;
testBeep: () => void;
setCaloriesPerHour: (value: number) => void;
setCustomAccentColor: (hex: string) => void;
setAmoledMode: (enabled: boolean) => void;
setBodyDiagramEnabled: (enabled: boolean) => void;
// `date` : une activité interrompue puis enregistrée plus tard garde son vrai jour.
// `stats` et `caloriesOverride` ne servent qu'au mode vélo : quand le vélo
// annonce lui-même ses calories, elles valent mieux que notre estimation
// durée × kcal/h. Une saisie manuelle appelle la fonction sans eux.
addCardioEntry: (type: CardioActivityType, durationMin: number, rpe?: number, stats?: CardioStats, caloriesOverride?: number, date?: number) => void;
deleteCardioEntry: (id: string) => void;
setCardioKcalPerHour: (type: CardioActivityType, value: number) => void;
setWeeklySessionGoal: (value: number) => void;
setHomeSectionColor: (key: HomeSectionKey, hex: string | null) => void;
setNavBarEnabled: (enabled: boolean) => void;
setNavBarPosition: (position: NavBarPosition) => void;
setNavBarTabEnabled: (key: NavTabKey, enabled: boolean) => void;
setNavBarTabPinned: (key: NavTabKey, pinned: boolean) => void;
setGymProfile: (patch: Partial<GymProfile>) => void;
setPlateHelperEnabled: (enabled: boolean) => void;
setUiStyle: (style: UiStyle) => void;
setScrollTilt: (value: ScrollTilt) => void;
setDotDensity: (d: DotDensity) => void;
setDotSize: (z: DotSize) => void;
setDotAnimation: (a: DotAnimation) => void;
addGym: (name: string) => string;
updateGym: (id: string, patch: Partial<Gym>) => void;
removeGym: (id: string) => void;
duplicateGym: (id: string) => string;
setActiveGym: (id: string) => void;
setShakeToValidateEnabled: (enabled: boolean) => void;
addBodyWeightEntry: (weightKg: number, bodyFat?: MassMeasurement, muscleMass?: MassMeasurement) => void;
deleteBodyWeightEntry: (id: string) => void;
setActiveProgram: (id: string) => void;
addCustomProgram: (program: Program) => void;
// Reprend des séances venues d'une autre app (voir utils/historyImport.ts).
importHistory: (program: Program, entries: HistoryEntry[]) => { added: number; duplicates: number; dropped: number; evicted: number };
// Remplace le programme de même id s'il existe, sinon l'ajoute. Sert au
// programme « ajusté par le coach », qui garde un id stable d'une
// validation à l'autre : avec addCustomProgram on empilerait des copies, et
// avec remove+add on repasserait par setActiveProgram, qui remet le cycle à
// zéro (cycleDoneIds).
upsertCustomProgram: (program: Program) => void;
removeCustomProgram: (id: string) => void;
setBadgesEnabled: (enabled: boolean) => void;
setStreakPillEnabled: (enabled: boolean) => void;
setStreakRestDays: (days: number) => void;
startStreakPause: () => void;
endStreakPause: () => void;
setVoiceCoachEnabled: (enabled: boolean) => void;
setVoiceRate: (rate: number) => void;
setVoiceNatural: (on: boolean) => void;
setVoiceSmart: (on: boolean) => void;
setVoiceVerbosity: (v: VoiceVerbosity) => void;
setHapticsEnabled: (enabled: boolean) => void;
setUltraAnimationsEnabled: (enabled: boolean) => void;
setReduceMotion: (enabled: boolean) => void;
setUltraAnimationStyle: (style: 'confetti' | 'fireworks' | 'sparkles') => void;
setUltraTransitionStyle: (style: 'bounce' | 'slide' | 'zoom' | 'flip') => void;
setSimplicityMode: (enabled: boolean) => void;
completeOnboarding: (choice: 'perso' | 'simple') => void;
saveTrainingProfile: (profile: TrainingProfile) => void;
}

// Recalcule le registre des séances importées (voir data/workouts.ts →
// CUSTOM_WORKOUTS) à partir de la liste de programmes custom du store.
// Les programmes archivés passent après : à identifiant égal, le programme visible gagne.
const syncCustomWorkoutsRegistry = (customPrograms: Program[], archivedPrograms: Program[]) => {
setCustomWorkouts([...customPrograms, ...archivedPrograms].flatMap((p) => p.workouts));
};

// Séances libres encore citées par l'historique : les autres ne servent plus.
const keepUsedFreeWorkouts = (days: WorkoutDay[], history: HistoryEntry[]) => {
const used = new Set(history.map((h) => h.dayId));
return days.filter((d) => used.has(d.id));
};

// Semaines du lundi au dimanche (comme la flamme, voir streak.ts) où l'objectif
// hebdo est atteint. Des tranches de 7 jours glissants cassaient la suite d'un
// utilisateur régulier dès que ses jours d'entraînement changeaient.
const weekOf = (ts: number): number => Math.floor((dayNumber(ts) + 3) / 7); // le 1er janvier 1970 était un jeudi

const weeksAtGoal = (history: HistoryEntry[], goal: number): Set<number> => {
const today = dayNumber(Date.now());
const counts = new Map<number, number>();
for (const h of history) {
// Date future (horloge du téléphone faussée) : elle ne compte pas.
if (!Number.isFinite(h.date) || dayNumber(h.date) > today) continue;
const week = weekOf(h.date);
counts.set(week, (counts.get(week) ?? 0) + 1);
}
return new Set([...counts].filter(([, n]) => n >= goal).map(([week]) => week));
};

/** Semaines d'affilée en cours. La semaine pas encore finie ne casse pas la suite. */
export const currentWeekStreak = (history: HistoryEntry[], goal: number): number => {
const met = weeksAtGoal(history, goal);
let week = weekOf(Date.now());
if (!met.has(week)) week -= 1;
let streak = 0;
while (met.has(week - streak)) streak++;
return streak;
};

/** La plus longue suite de tout l'historique (import, suppression d'une séance). */
export const longestWeekStreak = (history: HistoryEntry[], goal: number): number => {
const met = weeksAtGoal(history, goal);
let best = 0;
for (const week of met) {
if (met.has(week - 1)) continue;
let n = 1;
while (met.has(week + n)) n++;
best = Math.max(best, n);
}
return best;
};

// Le record de régularité redescend seulement si l'historique l'expliquait
// encore en entier : après un changement d'objectif, ou avec des séances sorties
// de la limite, on ne peut pas le recalculer, donc on le garde.
const bestStreakAfter = (before: HistoryEntry[], after: HistoryEntry[], best: number, goal: number): number => {
const old = longestWeekStreak(before, goal);
const now = longestWeekStreak(after, goal);
if (now > old) return Math.max(best, now);
return before.length < HISTORY_LIMIT && old >= best && now < old ? Math.min(best, now) : best;
};

/** Note la suppression (ou le retour) d'éléments. Un retour ne se note que si
 *  l'élément avait une marque : sinon il n'y a rien à annuler. */
const markDeleted = (marks: Record<string, number>, ids: string[], restored = false): Record<string, number> => {
const concerned = restored ? ids.filter((id) => marks[id] !== undefined) : ids;
if (concerned.length === 0) return marks;
const next = { ...marks };
for (const id of concerned) {
// Toujours plus grand que la marque d'avant : c'est la plus récente qui gagne.
const at = Math.max(Date.now(), Math.abs(marks[id] ?? 0) + 1);
next[id] = restored ? -at : at;
}
return cleanDeletedIds(next);
};

const cleanDeletedIds = (raw: Record<string, unknown>): Record<string, number> => Object.fromEntries(
Object.entries(raw)
.filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] !== 0)
.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
.slice(0, DELETED_IDS_LIMIT));

const cleanNotes = (raw: Record<string, unknown>): Record<string, string> => Object.fromEntries(
Object.entries(raw)
.map(([key, text]) => [key, typeof text === 'string' ? text.trim().slice(0, NOTE_MAX_LENGTH) : ''] as const)
.filter(([, text]) => text !== ''));

// La séance telle qu'on la fait aujourd'hui : programme → adaptation → exercices
// ajoutés. Seul endroit qui la construit : sinon un exercice ajouté disparaissait au
// rechargement. À appeler AVANT le set() qui redessine l'écran.
const installSessionWorkout = (
session: Pick<WorkoutSession, 'dayId' | 'extraExercises'>,
adaptation: SessionAdaptation | null,
): WorkoutDay | undefined => {
const base = getBaseWorkout(session.dayId);
const adapted = base && applyAdaptation(base, adaptation);
// Le programme a pu gagner cet exercice entre-temps : pas de doublon.
const extras = (session.extraExercises ?? []).filter((ex) => !adapted?.exercises.some((e) => e.id === ex.id));
if (!adapted || (!adaptation && extras.length === 0)) {
setSessionWorkoutOverride(null);
return adapted;
}
const workout = extras.length === 0 ? adapted : {
...adapted,
exercises: [...adapted.exercises, ...extras],
// Sans ça, la fin estimée de la séance ne bougeait pas.
estimatedDuration: `≈ ${plannedMinutes(adapted) + estimateWorkoutMinutes(extras)} min`,
};
setSessionWorkoutOverride(workout);
return workout;
};

const isWarmup = (s: SetEntry | undefined): boolean => s?.kind === 'warmup';
const skippedSet = (s?: SetEntry): SetEntry => ({ weight: '', reps: '—', completed: true, ...(isWarmup(s) ? { kind: 'warmup' as const } : {}) });

/** Charge de la dernière fois pour la énième série de travail, null si jamais fait. */
const loadFrom = (last: SetEntry[] | null, rank: number): string | null => {
const done = (last ?? []).filter((s) => isPerformedSet(s) && !isWarmup(s));
return (done[rank] ?? done[done.length - 1])?.weight ?? null;
};

/** Charge à proposer tant que rien n'a été fait aujourd'hui sur cet exercice. */
const startingLoad = ({ session, history }: WorkoutStore, ex: Exercise, rank: number): string => {
const replacement = session?.exerciseNameOverrides?.[ex.id];
if (replacement && replacement !== ex.name) return loadFrom(getLastSetsByName(history, replacement), rank) ?? '';
if (session?.extraExercises?.some((e) => e.id === ex.id)) return loadFrom(getLastExerciseSets(history, ex.id), rank) ?? '';
return isTimedTarget(ex.targetReps) ? '' : ex.defaultWeight ?? '';
};

// Une séance finie sans rien faire n'est pas enregistrée : history[0] est alors
// la séance d'avant.
const isLastEntryOfSession = ({ history, session }: WorkoutStore): boolean =>
history.length > 0 && (!session?.isComplete || history[0].id === `${session.dayId}-${session.startTime}`);

/**
 * Salle active, c'est-à-dire celle dont on lit les disques et le matériel.
 * Il y a toujours au moins une salle, mais on retombe sur la première si
 * l'identifiant actif pointe dans le vide (sauvegarde bricolée à la main).
 */
export const useActiveGym = (): Gym => {
  // Une salle de passage en cours prime sur la salle enregistrée : c'est elle
  // qui détermine les disques pendant la séance (SetRow, ExerciseCard).
  //
  // On sélectionne les références BRUTES et on compose avec useMemo. Construire
  // l'objet dans le sélecteur renverrait un objet neuf à chaque appel : Zustand
  // le compare par identité et redemanderait un rendu à chaque changement du
  // store, jusqu'à la boucle.
  const passage = useWorkoutStore((s) =>
    s.session && !s.session.isComplete ? s.session.passageGym ?? null : null);
  const saved = useWorkoutStore((s) => s.gyms.find((g) => g.id === s.activeGymId) ?? s.gyms[0]);
  return useMemo(() => (passage ? passageAsGym(passage) : saved), [passage, saved]);
};

// ── Problèmes d'enregistrement sur le téléphone (jamais sauvegardés) ──────
const STORE_KEY = 'ppl-tracker-store';
const UNREADABLE_KEY = 'ppl-tracker-store-illisible';

/** `full` : la dernière écriture a échoué. `unreadable` : la sauvegarde n'a pas pu
 *  être relue ; on n'écrit plus rien par-dessus, et rien ne doit partir au cloud. */
export const useStorageStatus = create<{ full: boolean; unreadable: boolean }>(() => ({ full: false, unreadable: false }));

const STORAGE_MESSAGES = {
full: "Ton téléphone n'a plus de place : tes dernières modifications ne sont pas enregistrées. Exporte une sauvegarde (Réglages → Données).",
unreadable: "Tes données enregistrées sont illisibles. Rien n'a été effacé, mais rien de nouveau ne sera enregistré. Importe une sauvegarde ou reprends une copie de secours (Réglages → Données).",
};
const storageWarned = new Set<keyof typeof STORAGE_MESSAGES>();
// Une seule fois par ouverture. Un écran qui affiche son propre bandeau appelle
// preventDefault() sur l'événement 'ppl-storage' pour remplacer l'alerte.
const warnStorage = (kind: keyof typeof STORAGE_MESSAGES) => {
if (typeof window === 'undefined' || storageWarned.has(kind)) return;
storageWarned.add(kind);
setTimeout(() => {
if (window.dispatchEvent(new CustomEvent('ppl-storage', { detail: kind, cancelable: true }))) window.alert(STORAGE_MESSAGES[kind]);
}, 800);
};

// Met la sauvegarde illisible à l'abri, une seule fois : une copie à chaque
// ouverture chasserait les bonnes copies de secours.
const keepUnreadableStore = () => {
useStorageStatus.setState({ unreadable: true });
try {
const raw = localStorage.getItem(STORE_KEY);
if (raw && localStorage.getItem(UNREADABLE_KEY) !== raw) {
void saveBackup('safety', 'Sauvegarde illisible');
localStorage.setItem(UNREADABLE_KEY, raw);
}
} catch (_) {}
warnStorage('unreadable');
};

const isObject = (v: unknown): boolean => !!v && typeof v === 'object' && !Array.isArray(v);
const isProgram = (v: unknown): boolean => isObject(v)
&& Array.isArray((v as Program).workouts)
&& (v as Program).workouts.every((w) => isObject(w) && Array.isArray(w.exercises));

// Les réglages qui ont le droit de valoir null.
const NULLABLE_KEYS = ['session', 'sessionPausedAt', 'sessionAdaptation', 'trainingProfile'];

const isRir = (v: unknown): v is 1 | 2 | 3 => v === 1 || v === 2 || v === 3;
const hasValidMarks = ({ kind, rir }: SetEntry): boolean =>
(kind === undefined || kind === 'warmup') && (rir === undefined || (isRir(rir) && kind === undefined));
const isExercise = (v: unknown): v is Exercise => {
const ex = v as Exercise;
return isObject(v) && typeof ex.id === 'string' && typeof ex.name === 'string' && typeof ex.targetReps === 'string'
&& typeof ex.muscleGroup === 'string' && Number.isFinite(ex.restSeconds) && Number.isInteger(ex.sets) && ex.sets > 0;
};

// Une série ou une liste de séries abîmée ferait planter les calculs : on la
// remplace sans décaler les autres. Rend l'objet reçu s'il n'y a rien à réparer.
const repairProgress = (progress: ExerciseProgress): ExerciseProgress => {
const entries = Object.entries(progress);
if (entries.every(([, sets]) => Array.isArray(sets) && sets.every((x) => isObject(x) && hasValidMarks(x)))) return progress;
return Object.fromEntries(entries
.filter(([, sets]) => Array.isArray(sets))
.map(([id, sets]) => [id, sets.map((x) => {
if (!isObject(x)) return { weight: '', reps: '', completed: false };
if (hasValidMarks(x)) return x;
// Seule la marque abîmée s'en va, la série reste.
const { kind, rir, ...set } = x;
return { ...set, ...(kind === 'warmup' ? { kind } : isRir(rir) ? { rir } : {}) };
})]));
};

/** Écarte d'une sauvegarde les éléments abîmés qui empêcheraient de la charger. Une
 *  liste essentielle devenue autre chose lève une erreur : mieux vaut ne rien
 *  toucher que repartir d'un historique vide. */
const repairPersisted = (p: Partial<WorkoutStore>, current: WorkoutStore): Partial<WorkoutStore> => {
const out = { ...p } as Record<string, unknown>;
let damaged = false;
// Un réglage null ou d'un autre type (fichier retouché) donnait un écran blanc :
// on le retire, la valeur par défaut le remplace.
for (const [key, def] of Object.entries(current)) {
const value = out[key];
if (value === undefined || def === null || Array.isArray(def) || NULLABLE_KEYS.includes(key)) continue;
if (typeof value !== typeof def || value === null || Array.isArray(value)) {
delete out[key];
damaged = true;
}
}
const list = (key: keyof WorkoutStore, valid: (v: unknown) => boolean, essential = false) => {
const value = out[key];
if (value === undefined) return;
if (!Array.isArray(value)) {
if (essential && value !== null) throw new Error(`Sauvegarde illisible : ${key}`);
delete out[key];
damaged = true;
return;
}
const kept = value.filter(valid);
if (kept.length !== value.length) { out[key] = kept; damaged = true; }
};
const hasDate = (v: unknown) => isObject(v) && Number.isFinite((v as { date: number }).date);
const hasId = (v: unknown) => isObject(v) && typeof (v as { id: string }).id === 'string';
list('history', (h) => hasDate(h) && isObject((h as HistoryEntry).exerciseProgress), true);
list('cardioHistory', hasDate, true);
list('bodyWeightHistory', hasDate, true);
list('customPrograms', (v) => hasId(v) && isProgram(v), true);
list('archivedPrograms', (v) => hasId(v) && isProgram(v));
list('gyms', hasId);
list('homeSectionOrder', (k) => typeof k === 'string');
list('cycleDoneIds', (k) => typeof k === 'string');
if (Array.isArray(out.history)) {
out.history = (out.history as HistoryEntry[]).map((h) => {
const progress = repairProgress(h.exerciseProgress);
const badDate = h.editedAt !== undefined && !Number.isFinite(h.editedAt);
if (progress === h.exerciseProgress && !badDate) return h;
damaged = true;
const { editedAt, ...rest } = h;
return { ...rest, exerciseProgress: progress, ...(editedAt !== undefined && !badDate ? { editedAt } : {}) };
});
}
for (const key of ['customPrograms', 'archivedPrograms']) {
if (!Array.isArray(out[key])) continue;
out[key] = (out[key] as Program[]).map((pr) => (isObject(pr.dayAccents) && isObject(pr.dayTypeLabels)
? pr
: { ...pr, dayAccents: pr.dayAccents ?? {}, dayTypeLabels: pr.dayTypeLabels ?? {} }));
}
if (out.session != null) {
const s = out.session as WorkoutSession;
if (!isObject(s) || typeof s.dayId !== 'string' || !Number.isFinite(s.startTime) || !isObject(s.exerciseProgress)) {
out.session = null;
damaged = true;
} else {
const progress = repairProgress(s.exerciseProgress);
if (progress !== s.exerciseProgress) { out.session = { ...s, exerciseProgress: progress }; damaged = true; }
if (s.extraExercises !== undefined && !(Array.isArray(s.extraExercises) && s.extraExercises.every(isExercise))) {
const extras: unknown[] = Array.isArray(s.extraExercises) ? s.extraExercises : [];
out.session = { ...(out.session as WorkoutSession), extraExercises: extras.filter(isExercise) };
damaged = true;
}
}
}
// Copie de ce qui est sur le disque avant que la version réparée ne le remplace.
if (damaged) void saveBackup('safety', 'Avant réparation de données abîmées');
return out as Partial<WorkoutStore>;
};

export const useWorkoutStore = create<WorkoutStore>()(
persist(
(set, get) => ({
session: null,
timer: { isRunning: false, endTimestamp: null, totalSeconds: 0 },
currentWeek: 1,
mesocycleId: MESOCYCLE_ID,
history: [],
theme: 'dark',
themeMode: 'dark',
wakeLockEnabled: true,
customRestSeconds: {},
exerciseNotes: {},
deletedIds: {},
accentTheme: 'red',
customAccentColor: '#e03030',
amoledMode: false,
fontScale: 'md',
homeSections: {
// Le coach ouvre l'accueil : c'est ce qu'on lit avant de lancer une
// séance. Il ne s'affiche de toute façon qu'une fois une séance
// terminée — avant, il n'a rien à dire.
coach: true,
// Le coach IA (résumé du jour) : même logique, il ne s'affiche qu'une fois
// qu'il y a un historique à commenter.
aiCoach: true,
cycle: true, nutrition: true, supersetRule: true, muscleAlert: true, cardio: true, weeklyGoal: true, nextSession: true,
// Les 2 widgets demandés en priorité (séance précédente, stats de la
// semaine) sont visibles par défaut. Les 3 autres (poids du corps,
// dernier record, progression) démarrent masqués — à ajouter via le
// bouton "+ Ajouter un widget" de l'accueil pour qui les veut.
lastSession: true, weeklyStats: true, bodyWeight: false, personalRecord: false, exerciseProgress: false,
// Le plateau ne s'affiche que s'il y a vraiment une stagnation à signaler,
// et il faut plusieurs semaines de données avant qu'il ait quoi que ce soit
// à dire : visible par défaut, il ne prendra de la place que le jour où il
// sert.
plateau: true,
},
homeSectionOrder: DEFAULT_HOME_ORDER,
homeEssentials: { ...DEFAULT_HOME_ESSENTIALS },
iconShape: 'rounded',
iconSize: 'md',
defaultRestSeconds: 180,
weightUnit: 'kg',
  weightUnitToggleStyle: 'toast',
highContrast: false,
cycleDoneIds: [],
beepEnabled: true,
beepTone: 'classique',
beepVolume: 70,
caloriesPerHour: 330,
bodyDiagramEnabled: true,
cardioHistory: [],
cardioKcalPerHour: { ...DEFAULT_CARDIO_KCAL_PER_HOUR },
weeklySessionGoal: 4,
homeSectionColors: {},
navBarEnabled: false,
navBarPosition: 'bottom',
navBarTabsEnabled: { ...DEFAULT_NAV_TABS_ENABLED },
navBarPinned: { ...DEFAULT_NAV_TABS_PINNED },
gyms: [{ ...INITIAL_GYM }],
activeGymId: INITIAL_GYM.id,
plateHelperEnabled: true,
uiStyle: 'nouveau',
scrollTilt: 'recul',
dotDensity: 'minimal',
dotSize: 'l',
dotAnimation: 'pulse',
gymProfile: { ...DEFAULT_GYM_PROFILE },
shakeToValidateEnabled: false,
sessionAdaptation: null,
sessionPausedAt: null,
bodyWeightHistory: [],
activeProgramId: 'strict-v10',
customPrograms: [],
archivedPrograms: [],
badgesEnabled: true,
voiceCoachEnabled: false,
voiceRate: 1.05,
voiceNatural: false,
voiceSmart: true,
voiceVerbosity: 'court',
totalSessionsCompleted: 0,
totalCardioSessions: 0,
bestWeekStreak: 0,
streakPillEnabled: true,
streakRestDays: STREAK_DEFAULT_REST_DAYS,
streakPauses: [],
hapticsEnabled: true,
reduceMotion: false,
ultraAnimationsEnabled: false,
ultraAnimationStyle: 'confetti',
ultraTransitionStyle: 'bounce',
hasCompletedOnboarding: false,
simplicityMode: false,
trainingProfile: null,

startSession: (dayId, adaptation = null, gymId, passageGym = null) => {
// On part TOUJOURS de la séance du programme, jamais d'une éventuelle
// séance déjà adaptée encore en place : sinon relancer une séance
// appliquerait l'adaptation par-dessus une adaptation.
const base = getBaseWorkout(dayId);
if (!base) return;
const workout = applyAdaptation(base, adaptation);
// Tous les exercices retirés par l'adaptation : on ne crée pas de séance vide.
// Une séance libre, elle, commence vide : on la remplit en route.
if (workout.exercises.length === 0 && !isFreeWorkoutId(dayId)) return;
installSessionWorkout({ dayId }, adaptation);
try {
if (notifSupported && Notification.permission === 'default') Notification.requestPermission();
} catch (_) {}
const exerciseProgress: ExerciseProgress = {};
// Un exercice remplacé par l'adaptation (matériel absent, articulation sensible)
// garde l'id d'origine : sans trace, son poids et son record viendraient gonfler
// l'exercice prévu, et l'historique afficherait le mauvais nom. On le marque comme
// un remplacement fait en séance (voir wasSubstituted).
const adaptedNames: Record<string, string> = {};
for (const ex of workout.exercises) {
exerciseProgress[ex.id] = Array.from({ length: ex.sets }, () => ({
// Un exercice chronométré n'a pas de charge à préremplir.
weight: isTimedTarget(ex.targetReps) ? '' : ex.defaultWeight ?? '', reps: '', completed: false,
}));
const baseEx = base.exercises.find((b) => b.id === ex.id);
if (baseEx && baseEx.name !== ex.name) adaptedNames[ex.id] = ex.name;
}
set({
session: {
dayId, startTime: Date.now(), exerciseProgress,
currentExerciseIndex: 0, currentSetIndex: 0, isComplete: false,
...(Object.keys(adaptedNames).length > 0 ? { exerciseNameOverrides: adaptedNames } : {}),
// Salle de passage : on enregistre l'identifiant réservé plutôt qu'une
// salle existante, pour que l'historique ne l'attribue pas à tort.
gymId: passageGym ? PASSAGE_GYM_ID : (gymId ?? get().activeGymId),
...(passageGym ? { passageGym } : {}),
},
sessionAdaptation: adaptation,
// Repartir d'une séance vierge : ni pause ni repos hérités de la précédente.
sessionPausedAt: null,
timer: { isRunning: false, endTimestamp: null, totalSeconds: 0 },
});
cancelRestNotification();
if (get().wakeLockEnabled) requestWakeLock();
},

freeWorkouts: [],

startFreeSession: () => {
// On ne garde que les séances libres encore citées par l'historique.
const kept = keepUsedFreeWorkouts(get().freeWorkouts, get().history);
const workout = createFreeWorkout(Date.now());
const freeWorkouts = [...kept, workout];
setFreeWorkouts(freeWorkouts);
set({ freeWorkouts });
get().startSession(workout.id);
return workout.id;
},

setFreeRest: (seconds) => {
const { session, freeWorkouts } = get();
if (!session) return;
const next = freeWorkouts.map((w) => (w.id === session.dayId ? { ...w, freeRestSeconds: seconds } : w));
setFreeWorkouts(next);
set({ freeWorkouts: next });
},

addFreeExercise: (pick, sets) => {
const { session, freeWorkouts, history, customRestSeconds } = get();
if (!session || session.isComplete) return;
const workout = freeWorkouts.find((w) => w.id === session.dayId);
if (!workout) return;
const rest = workout.freeRestSeconds ?? FREE_DEFAULT_REST;
const made = makeFreeExercise(pick, sets, rest);
const found = workout.exercises.findIndex((e) => e.id === made.id);
const exercises = found === -1
  ? [...workout.exercises, made]
  : workout.exercises.map((e, i) => (i === found ? { ...e, restSeconds: rest } : e));
// Charge de la dernière fois, pour ne pas avoir à la retrouver de tête.
const lastWeight = history
  .flatMap((h) => h.exerciseProgress[made.id] ?? [])
  .find((s) => isPerformedSet(s) && !isWarmup(s))?.weight ?? '';
const done = session.exerciseProgress[made.id] ?? [];
const weight = done.filter((s) => !isWarmup(s)).pop()?.weight ?? lastWeight;
const entries = [...done, ...Array.from({ length: sets }, () => ({ weight, reps: '', completed: false }))];
const next = freeWorkouts.map((w) => (w.id === workout.id
  ? { ...w, exercises, muscleGroups: [...new Set(exercises.map((e) => e.muscleGroup))].join(' / ') }
  : w));
// Un ancien temps de repos retenu pour cet exercice écraserait celui qu'on vient de choisir.
const { [made.id]: _oublie, ...customRest } = customRestSeconds;
setFreeWorkouts(next);
set({
  freeWorkouts: next,
  customRestSeconds: customRest,
  session: {
    ...session,
    exerciseProgress: { ...session.exerciseProgress, [made.id]: entries },
    currentExerciseIndex: found === -1 ? exercises.length - 1 : found,
    currentSetIndex: Math.max(0, entries.findIndex((e) => !e.completed)),
  },
});
},

completeSet: (exerciseId, setIndex, entry) => {
const { session, hapticsEnabled, sessionPausedAt } = get();
if (!session) return;
const now = sessionPausedAt ?? Date.now();
const gap = now - (session.lastSetAt ?? session.startTime);
const updated = { ...session.exerciseProgress };
// `?? []` : une séance reprise après une mise à jour du programme peut citer un
// exercice absent de la progression sauvegardée — le spread d'undefined plantait.
updated[exerciseId] = [...(updated[exerciseId] ?? [])];
while (updated[exerciseId].length < setIndex) updated[exerciseId].push({ weight: '', reps: '', completed: false });
// L'échauffement et la réserve survivent à une correction au crayon.
const previous = updated[exerciseId][setIndex];
const kind = entry.kind ?? previous?.kind;
const rir = kind ? undefined : entry.rir ?? previous?.rir;
updated[exerciseId][setIndex] = { weight: entry.weight, reps: entry.reps, completed: true, ...(kind ? { kind } : {}), ...(rir ? { rir } : {}) };
// Reporter le poids sur la série suivante, mais pas celui d'un échauffement sur
// une série de travail (ni l'inverse).
const nextIdx = setIndex + 1;
if (nextIdx < updated[exerciseId].length && !updated[exerciseId][nextIdx].completed && updated[exerciseId][nextIdx].kind === kind) {
updated[exerciseId][nextIdx] = { ...updated[exerciseId][nextIdx], weight: entry.weight };
}
set({
session: {
...session,
exerciseProgress: updated,
lastSetAt: now,
...(gap > FORGOTTEN_GAP_MS ? { idleMs: (session.idleMs ?? 0) + gap } : {}),
},
});
if (hapticsEnabled) tapVibrate();
},

// Remettre une série en mode édition
editSet: (exerciseId, setIndex) => {
const { session } = get();
if (!session) return;
const workout = getWorkout(session.dayId);
if (!workout) return;
const updated = { ...session.exerciseProgress };
updated[exerciseId] = [...(updated[exerciseId] ?? [])];
// Une série « passée » (reps '—') rouverte repartirait avec '—' dans le champ reps
// (impossible à valider) : on remet le champ à vide.
const reopened = updated[exerciseId][setIndex];
if (!reopened) return;
updated[exerciseId][setIndex] = { ...reopened, completed: false, ...(reopened.reps === '—' ? { reps: '' } : {}) };
const exIdx = workout.exercises.findIndex(e => e.id === exerciseId);
set({
session: {
...session,
exerciseProgress: updated,
currentExerciseIndex: exIdx >= 0 ? exIdx : session.currentExerciseIndex,
currentSetIndex: setIndex,
},
});
},

// Remet currentExerciseIndex/currentSetIndex à une position donnée,
// sans toucher au repos ni à exerciseProgress — utilisé après avoir
// corrigé une série déjà passée (rouverte via le crayon) pour revenir
// à la position réelle de la séance sans relancer de chrono ni
// avancer/reculer la progression (voir SessionScreen.handleSetComplete).
restoreSessionPosition: (exerciseIndex, setIndex) => {
const { session } = get();
if (!session) return;
set({ session: { ...session, currentExerciseIndex: exerciseIndex, currentSetIndex: setIndex } });
},

// Passer la série courante (marquée skip)
skipSet: () => {
const { session } = get();
if (!session) return;
const workout = getWorkout(session.dayId);
if (!workout) return;
const currentEx = workout.exercises[session.currentExerciseIndex];
if (!currentEx) return;
const updated = { ...session.exerciseProgress };
updated[currentEx.id] = [...(updated[currentEx.id] ?? [])];
while (updated[currentEx.id].length < session.currentSetIndex) updated[currentEx.id].push({ weight: '', reps: '', completed: false });
// Le poids du jour passe à la série suivante, comme après une série validée.
const skipped = updated[currentEx.id][session.currentSetIndex];
const carried = skipped?.weight;
const nextSet = updated[currentEx.id][session.currentSetIndex + 1];
if (carried && nextSet && !nextSet.completed && nextSet.kind === skipped.kind) updated[currentEx.id][session.currentSetIndex + 1] = { ...nextSet, weight: carried };
updated[currentEx.id][session.currentSetIndex] = skippedSet(skipped);
set({ session: { ...session, exerciseProgress: updated } });
get().advanceSession();
},

// Passer tout l'exercice courant
skipExercise: () => {
const { session } = get();
if (!session) return;
const workout = getWorkout(session.dayId);
if (!workout) return;
const currentEx = workout.exercises[session.currentExerciseIndex];
if (!currentEx) return;
const updated = { ...session.exerciseProgress };
updated[currentEx.id] = (updated[currentEx.id] ?? []).map(e =>
e.completed ? e : skippedSet(e)
);
// Exercice suivant qui a encore une série à faire (en repartant du début s'il
// en reste derrière nous, faits dans le désordre) : sauter le dernier exercice
// de la liste terminait la séance même avec des exercices pas encore faits, et
// un exercice déjà entamé repartait de sa série 1 (déjà validée).
const total = workout.exercises.length;
let nextIdx = -1;
let nextSetIdx = 0;
for (let k = 1; k < total; k++) {
const j = (session.currentExerciseIndex + k) % total;
const entries = updated[workout.exercises[j].id] ?? [];
const open = entries.findIndex((e) => !e.completed);
if (open !== -1) { nextIdx = j; nextSetIdx = open; break; }
}
if (nextIdx === -1) {
set({ session: { ...session, exerciseProgress: updated } });
// Séance libre : on attend l'exercice suivant au lieu de terminer.
 if (!isFreeWorkoutId(session.dayId)) get().finishSession();
} else {
set({ session: { ...session, exerciseProgress: updated, currentExerciseIndex: nextIdx, currentSetIndex: nextSetIdx } });
}
get().skipTimer();
},

// Raccourcir la séance en retard : coupe tous les exercices non essentiels
// (voir Exercise.essential) qui n'ont pas encore été entamés — un exercice
// déjà commencé (au moins une série faite) n'est jamais coupé, même non
// essentiel, pour ne pas revenir en arrière sur ce que l'utilisateur est en train de
// faire. La position courante est recalculée sur le premier exercice qui
// reste réellement à faire, plutôt que de s'appuyer sur getNextStep (pensé
// pour n'avancer que d'une série à la fois, pas pour sauter plusieurs
// exercices coupés d'un coup).
shortenSession: () => {
const { session } = get();
if (!session) return;
const workout = getWorkout(session.dayId);
if (!workout) return;
const updated = { ...session.exerciseProgress };
// Un superset/tri-set se coupe en entier ou pas du tout (voir isCuttable).
const protectedGroupIds = protectedSupersetGroupIds(workout.exercises, (ex) => (updated[ex.id] ?? []).some((e) => e.completed));
for (const ex of workout.exercises) {
if (!isCuttable(ex, protectedGroupIds)) continue;
const entries = updated[ex.id] ?? [];
const alreadyStarted = entries.some((e) => e.completed);
if (alreadyStarted) continue;
updated[ex.id] = entries.map(skippedSet);
}
const firstUnfinished = workout.exercises.findIndex((ex) => {
const entries = updated[ex.id] ?? [];
const total = entries.length || ex.sets; // une série retirée ne revient pas
return entries.filter((e) => e.completed).length < total;
});
// Au sein de cet exercice, la 1ère série pas encore faite (ex: si c'est
// l'exercice en cours, il peut déjà avoir des séries validées) — sinon
// currentSetIndex retomberait sur une série déjà faite et plus aucune
// série active ne s'afficherait nulle part (voir SetRow : une entrée
// completed passe toujours en rendu "faite", jamais en actif).
const firstUnfinishedSetIndex = firstUnfinished === -1 ? 0
: Math.max(0, (updated[workout.exercises[firstUnfinished].id] ?? []).findIndex((e) => !e.completed));
set({
session: {
...session,
exerciseProgress: updated,
...(firstUnfinished === -1 ? {} : { currentExerciseIndex: firstUnfinished, currentSetIndex: firstUnfinishedSetIndex }),
},
});
get().skipTimer();
if (firstUnfinished === -1 && !isFreeWorkoutId(session.dayId)) get().finishSession();
},

// Basculer sur un autre exercice que celui en cours (ex: machine occupée
// par quelqu'un d'autre) — reprend au premier set non complété de cet
// exercice, sans rien marquer comme sauté ni toucher au minuteur de repos
// en cours (voir SessionScreen : bouton "Faire cet exercice maintenant").
switchToExercise: (exerciseId) => {
const { session } = get();
if (!session) return;
const workout = getWorkout(session.dayId);
if (!workout) return;
const exIdx = workout.exercises.findIndex((e) => e.id === exerciseId);
if (exIdx === -1) return;
const entries = session.exerciseProgress[exerciseId] ?? [];
const firstIncomplete = entries.findIndex((e) => !e.completed);
const setIdx = firstIncomplete === -1 ? Math.max(0, entries.length - 1) : firstIncomplete;
set({ session: { ...session, currentExerciseIndex: exIdx, currentSetIndex: setIdx } });
},

// Remplacer temporairement le nom affiché d'un exercice pour cette séance
// (ex: machine occupée, on fait un exercice de substitution) — ne touche pas
// au programme d'entraînement, juste à l'affichage de cette séance en cours.
setExerciseNameOverride: (exerciseId, name) => {
const { session } = get();
if (!session) return;
const updated = { ...(session.exerciseNameOverrides ?? {}) };
if (name && name.trim()) {
updated[exerciseId] = name.trim();
} else {
// Exercice remplacé par l'adaptation : « réinitialiser » revient au nom adapté.
// Retirer la marque rangerait les séries sous l'exercice d'origine.
const shown = getWorkout(session.dayId)?.exercises.find((e) => e.id === exerciseId)?.name;
const planned = getBaseWorkout(session.dayId)?.exercises.find((e) => e.id === exerciseId)?.name;
if (shown && planned && shown !== planned) updated[exerciseId] = shown;
else delete updated[exerciseId];
}
// La charge prévue pour l'autre mouvement n'a pas de sens ici : on repart de la
// dernière fois du mouvement réellement fait.
const ex = getWorkout(session.dayId)?.exercises.find((e) => e.id === exerciseId);
const done = updated[exerciseId] ?? ex?.name;
let exerciseProgress = session.exerciseProgress;
if (ex && done && done !== (session.exerciseNameOverrides?.[exerciseId] ?? ex.name)) {
const { history } = get();
const last = updated[exerciseId] ? getLastSetsByName(history, done) : getLastExerciseSets(history, exerciseId);
const planned = done === ex.name && !isTimedTarget(ex.targetReps) ? ex.defaultWeight ?? '' : '';
let rank = 0;
exerciseProgress = {
...exerciseProgress,
[exerciseId]: (exerciseProgress[exerciseId] ?? []).map((s) => {
if (isWarmup(s)) return s.completed ? s : { ...s, weight: '' };
const mine = rank++;
return s.completed ? s : { ...s, weight: loadFrom(last, mine) ?? planned };
}),
};
}
set({ session: { ...session, exerciseNameOverrides: updated, exerciseProgress } });
},

// Activer/désactiver le repos entre les 2 exercices d'un superset pour
// cette séance (ex: une des deux machines est occupée) — ne touche pas au
// programme, uniquement à la séance en cours.
toggleSupersetRest: (groupId, disabled) => {
const { session } = get();
if (!session) return;
const current = session.disabledSupersetGroupIds ?? [];
const updated = disabled
? (current.includes(groupId) ? current : [...current, groupId])
: current.filter((id) => id !== groupId);
set({ session: { ...session, disabledSupersetGroupIds: updated } });
},

// Ajouter une série à un exercice
addSet: (exerciseId) => {
const { session } = get();
if (!session) return;
const updated = { ...session.exerciseProgress };
const sets = updated[exerciseId] ?? [];
// Une série de travail, donc la charge de la dernière série de travail : ni celle
// d'un échauffement, ni le vide laissé par une série passée.
const working = sets.filter((s) => !isWarmup(s) && s.reps !== '—');
const ex = getWorkout(session.dayId)?.exercises.find((e) => e.id === exerciseId);
const weight = working[working.length - 1]?.weight ?? (ex ? startingLoad(get(), ex, 0) : '');
updated[exerciseId] = [...sets, { weight, reps: '', completed: false }];
// Séance libre : après la dernière série, rien n'avance tout seul. Sans ça la
// série ajoutée resterait inactive.
const workout = getWorkout(session.dayId);
const current = workout?.exercises[session.currentExerciseIndex];
const target = workout?.exercises.findIndex((e) => e.id === exerciseId) ?? -1;
const reactivate = isFreeWorkoutId(session.dayId) && target >= 0 && !!current
  && !!updated[current.id]?.[session.currentSetIndex]?.completed;
set({
session: {
...session,
exerciseProgress: updated,
...(reactivate ? { currentExerciseIndex: target, currentSetIndex: updated[exerciseId].findIndex((e) => !e.completed) } : {}),
},
});
},

// Retirer la dernière série pas encore faite. Ne termine jamais la séance : c'est
// à l'utilisateur de le décider (voir SessionScreen).
removeSet: (exerciseId) => {
const { session } = get();
if (!session || session.isComplete) return;
const sets = session.exerciseProgress[exerciseId] ?? [];
const removed = sets.map((s) => s.completed).lastIndexOf(false);
if (sets.length < 2 || removed === -1) return;
const kept = sets.filter((_, i) => i !== removed);
const exerciseProgress = { ...session.exerciseProgress, [exerciseId]: kept };
const exercises = getWorkout(session.dayId)?.exercises ?? [];
const exIdx = exercises.findIndex((e) => e.id === exerciseId);
let { currentExerciseIndex, currentSetIndex } = session;
if (exIdx === currentExerciseIndex && currentSetIndex > removed) {
currentSetIndex -= 1; // les séries d'après ont reculé d'un rang
} else if (exIdx === currentExerciseIndex && currentSetIndex === removed) {
const open = kept.findIndex((s) => !s.completed);
const step = open !== -1 ? { exerciseIndex: exIdx, setIndex: open } : getNextStep(
exercises, exIdx, kept.length - 1,
(ex) => exerciseProgress[ex.id]?.length || ex.sets,
session.disabledSupersetGroupIds ?? [],
setDoneIn(exerciseProgress),
);
currentExerciseIndex = step.exerciseIndex ?? exIdx;
currentSetIndex = step.exerciseIndex === null ? kept.length - 1 : step.setIndex;
}
set({ session: { ...session, exerciseProgress, currentExerciseIndex, currentSetIndex } });
},

// Échauffement ↔ série de travail, même après coup.
toggleSetWarmup: (exerciseId, setIndex) => {
const { session } = get();
const entry = session?.exerciseProgress[exerciseId]?.[setIndex];
if (!session || session.isComplete || !entry) return;
const sets = [...session.exerciseProgress[exerciseId]];
// La réserve ne concerne que les séries de travail : elle s'en va avec.
const { kind, rir: _rir, ...rest } = entry;
sets[setIndex] = kind ? rest : { ...rest, kind: 'warmup' };
// La charge de cette série a déjà été reportée sur la suivante : on annule ce
// report si c'était un échauffement, on le fait si c'était une série de travail.
const next = sets[setIndex + 1];
if (isPerformedSet(entry) && next && !next.completed && !isWarmup(next)) {
if (kind) {
sets[setIndex + 1] = { ...next, weight: entry.weight };
} else if (next.weight === entry.weight) {
const before = sets.slice(0, setIndex).filter((s) => isPerformedSet(s) && !isWarmup(s));
const ex = getWorkout(session.dayId)?.exercises.find((e) => e.id === exerciseId);
sets[setIndex + 1] = { ...next, weight: before[before.length - 1]?.weight ?? (ex ? startingLoad(get(), ex, 0) : '') };
}
}
set({ session: { ...session, exerciseProgress: { ...session.exerciseProgress, [exerciseId]: sets } } });
},

setSetRir: (exerciseId, setIndex, rir) => {
const { session } = get();
const entry = session?.exerciseProgress[exerciseId]?.[setIndex];
if (!session || session.isComplete || !entry || !isPerformedSet(entry) || isWarmup(entry)) return;
const { rir: _old, ...rest } = entry;
const sets = [...session.exerciseProgress[exerciseId]];
sets[setIndex] = rir === null ? rest : { ...rest, rir };
set({ session: { ...session, exerciseProgress: { ...session.exerciseProgress, [exerciseId]: sets } } });
},

addExtraExercise: (ex) => {
const { session, sessionAdaptation, history } = get();
if (!session || session.isComplete) return 'exists';
if (getWorkout(session.dayId)?.exercises.some((e) => e.id === ex.id)) return 'exists';
// Un gainage se compte en secondes, pas en répétitions.
const added: Exercise = isTimedExercise(ex.id) ? { ...ex, targetReps: '30-45 s' } : ex;
const last = getLastExerciseSets(history, ex.id);
const allDone = Object.values(session.exerciseProgress).flat().every((s) => s.completed);
const next: WorkoutSession = {
...session,
extraExercises: [...(session.extraExercises ?? []), added],
exerciseProgress: {
...session.exerciseProgress,
[ex.id]: Array.from({ length: added.sets }, (_, i) => ({ weight: loadFrom(last, i) ?? '', reps: '', completed: false })),
},
};
const workout = installSessionWorkout(next, sessionAdaptation);
// Tout était fait : sans ça, plus aucune série ne serait active à l'écran.
if (allDone && workout) {
next.currentExerciseIndex = workout.exercises.length - 1;
next.currentSetIndex = 0;
}
set({ session: next });
return 'added';
},

removeExtraExercise: (exerciseId) => {
const { session, sessionAdaptation } = get();
if (!session || session.isComplete || !session.extraExercises?.some((e) => e.id === exerciseId)) return false;
if ((session.exerciseProgress[exerciseId] ?? []).some(isPerformedSet)) return false;
const removed = getWorkout(session.dayId)?.exercises.findIndex((e) => e.id === exerciseId) ?? -1;
const { [exerciseId]: _sets, ...exerciseProgress } = session.exerciseProgress;
const { [exerciseId]: _name, ...exerciseNameOverrides } = session.exerciseNameOverrides ?? {};
const next: WorkoutSession = {
...session,
exerciseProgress,
extraExercises: session.extraExercises.filter((e) => e.id !== exerciseId),
...(session.exerciseNameOverrides ? { exerciseNameOverrides } : {}),
};
const exercises = installSessionWorkout(next, sessionAdaptation)?.exercises ?? [];
if (removed !== -1 && session.currentExerciseIndex > removed) {
next.currentExerciseIndex -= 1;
} else if (session.currentExerciseIndex === removed) {
// On était dessus : première série encore à faire, sinon la toute dernière.
const open = exercises.findIndex((e) => (exerciseProgress[e.id] ?? []).some((s) => !s.completed));
next.currentExerciseIndex = open !== -1 ? open : Math.max(0, exercises.length - 1);
const sets = exerciseProgress[exercises[next.currentExerciseIndex]?.id] ?? [];
next.currentSetIndex = open !== -1 ? sets.findIndex((s) => !s.completed) : Math.max(0, sets.length - 1);
}
set({ session: next });
return true;
},

setExerciseNote: (key, text) => set((state) => {
const { [key]: _old, ...others } = state.exerciseNotes;
const note = text.trim().slice(0, NOTE_MAX_LENGTH).trim();
return { exerciseNotes: note ? { ...others, [key]: note } : others };
}),

advanceSession: () => {
const { session } = get();
if (!session) return;
const workout = getWorkout(session.dayId);
if (!workout) return;
const currentEx = workout.exercises[session.currentExerciseIndex];
if (!currentEx) return;
// Déjà sur une série à faire (exercice ajouté pendant le retour au calme) : avancer
// la sauterait.
if (session.exerciseProgress[currentEx.id]?.[session.currentSetIndex]?.completed === false) return;
// Position suivante calculee par getNextStep : gere la rotation A->B->C
// des supersets/tri-sets (voir utils/supersets.ts) autant que le simple
// enchainement serie -> serie -> exercice suivant.
const step = getNextStep(
workout.exercises,
session.currentExerciseIndex,
session.currentSetIndex,
(ex) => session.exerciseProgress[ex.id]?.length || ex.sets,
session.disabledSupersetGroupIds ?? [],
setDoneIn(session.exerciseProgress),
);
if (step.exerciseIndex === null) {
// Séance libre : c'est l'utilisateur qui dit quand il a fini.
if (!isFreeWorkoutId(session.dayId)) get().finishSession();
return;
}
set({ session: { ...session, currentExerciseIndex: step.exerciseIndex, currentSetIndex: step.setIndex } });
},

finishSession: () => {
const { session, history, weeklySessionGoal, totalSessionsCompleted, bestWeekStreak, hapticsEnabled, sessionPausedAt } = get();
// Déjà terminée : un 2e appel (double tap, rechargement pile à la fin…)
// enregistrait la même séance deux fois dans l'historique.
if (!session || session.isComplete) return;
// Rien de réellement fait (tout passé) : on affiche la fin, sans rien
// enregistrer — ni historique, ni compteur, ni jour coché dans le cycle.
if (!Object.values(session.exerciseProgress).flat().some(isPerformedSet)) {
set({ session: { ...session, isComplete: true }, sessionPausedAt: null, timer: { isRunning: false, endTimestamp: null, totalSeconds: 0 } });
cancelRestNotification();
releaseWakeLock();
setSessionWorkoutOverride(null);
return;
}
// Séance terminée pendant une pause : le temps de pause ne compte pas.
let end = sessionPausedAt ?? Date.now();
// « Terminer » oublié : la séance s'arrête à la dernière série validée.
if (session.lastSetAt && end - session.lastSetAt > FORGOTTEN_GAP_MS) end = session.lastSetAt;
const durationMs = Math.max(0, end - session.startTime - (session.idleMs ?? 0));
const entry: HistoryEntry = {
id: `${session.dayId}-${session.startTime}`,
dayId: session.dayId, date: session.startTime,
exerciseProgress: session.exerciseProgress,
durationMs,
gymId: session.gymId,
// Le tonnage est calculé ici, à la fin de la séance, et plus seulement
// quand un RPE est saisi : une séance sans RPE comptait pour zéro dans
// les stats alors que les séries, elles, étaient bien enregistrées.
// (La charge d'entraînement, elle, a vraiment besoin du RPE — c'est sa
// définition : RPE × durée.)
tonnage: computeTonnage(session.exerciseProgress),
exerciseNameOverrides: session.exerciseNameOverrides,
};
// Séance libre : un exercice ajouté puis jamais fait ne doit pas rester dans l'historique.
if (isFreeWorkoutId(session.dayId)) {
const done: ExerciseProgress = {};
for (const [id, sets] of Object.entries(session.exerciseProgress)) {
  const performed = sets.filter(isPerformedSet);
  if (performed.length > 0) done[id] = performed;
}
entry.exerciseProgress = done;
const freeWorkouts = get().freeWorkouts.map((w) => {
  if (w.id !== session.dayId) return w;
  const exercises = w.exercises.filter((e) => done[e.id]).map((e) => ({ ...e, sets: Math.max(1, done[e.id].filter((s) => !isWarmup(s)).length) }));
  return { ...w, exercises, muscleGroups: [...new Set(exercises.map((e) => e.muscleGroup))].join(' / ') };
});
setFreeWorkouts(freeWorkouts);
set({ freeWorkouts });
}
const updatedHistory = [entry, ...history].slice(0, HISTORY_LIMIT);
const currentStreak = currentWeekStreak(updatedHistory, weeklySessionGoal);
set((state) => ({
session: { ...session, isComplete: true },
history: updatedHistory,
// Jour 1 du cycle (Pull A) terminé = nouveau cycle glissant, les autres séances
// se regrisent. Pas au démarrage : un « Démarrer » par erreur, puis abandon,
// effaçait tout l'avancement.
cycleDoneIds: getWorkout(session.dayId)?.dayNumber === 1
? [session.dayId]
: state.cycleDoneIds.includes(session.dayId) || isFreeWorkoutId(session.dayId)
? state.cycleDoneIds
: [...state.cycleDoneIds, session.dayId],
// Compteur vie entière — jamais tronqué, contrairement à `history`
// (plafonnée, voir HISTORY_LIMIT) — sert de base honnête aux badges de
// paliers (10/25/50/100/200 séances).
totalSessionsCompleted: totalSessionsCompleted + 1,
bestWeekStreak: Math.max(bestWeekStreak, currentStreak),
// Une séance terminée n'est plus en pause.
sessionPausedAt: null,
// Ni en repos : un minuteur resté actif (dernière série validée juste après une
// autre) tournait encore sur l'écran de fin, puis dans la séance suivante.
timer: { isRunning: false, endTimestamp: null, totalSeconds: 0 },
}));
if (hapticsEnabled) successVibrate();
cancelRestNotification();
releaseWakeLock();
// La séance adaptée ne doit plus masquer celle du programme une fois
// terminée (historique, aperçu de la prochaine séance...).
setSessionWorkoutOverride(null);
},

pauseSession: () => {
const { session, sessionPausedAt, timer } = get();
if (!session || session.isComplete || sessionPausedAt !== null) return;
// Le repos en cours se met en pause avec la séance — sinon il continuerait
// de tourner pendant que l'utilisateur est parti.
if (timer.isRunning && !timer.isPaused) {
get().pauseTimer();
set({ timer: { ...get().timer, pausedBySession: true } });
}
set({ sessionPausedAt: Date.now() });
},

resumeSession: () => {
const { session, sessionPausedAt, timer } = get();
if (!session || sessionPausedAt === null) return;
const paused = Date.now() - sessionPausedAt;
set({
session: {
...session,
startTime: session.startTime + paused,
...(session.lastSetAt ? { lastSetAt: session.lastSetAt + paused } : {}),
},
sessionPausedAt: null,
});
// Un repos mis en pause à la main reste en pause.
if (timer.isPaused && timer.pausedBySession) get().resumeTimer();
},

deleteHistoryEntry: (id) => {
  const { history, totalSessionsCompleted, cycleDoneIds, bestWeekStreak, weeklySessionGoal } = get();
  const entry = history.find((h) => h.id === id);
  if (!entry) return;
  const remaining = history.filter((h) => h.id !== id);
  // Sans ça, la séance supprimée restait cochée « faite » dans le cycle de
  // l'accueil. Mais on ne la décoche que si plus aucune séance de ce jour ne
  // reste dans le cycle en cours (qui commence à la dernière séance « jour 1 »,
  // voir finishSession) : supprimer un vieux doublon ne doit rien décocher.
  // Le début du cycle se lit AVANT suppression : sans la séance « jour 1 »
  // supprimée, on retomberait sur celle du cycle précédent.
  const cycleStart = Math.max(...history.filter((h) => getWorkout(h.dayId)?.dayNumber === 1).map((h) => h.date));
  const stillDone = entry.date < cycleStart
    || remaining.some((h) => h.dayId === entry.dayId && h.date >= cycleStart);
  set({
    bestWeekStreak: bestStreakAfter(history, remaining, bestWeekStreak, weeklySessionGoal),
    history: remaining,
    deletedIds: markDeleted(get().deletedIds, [id]),
    totalSessionsCompleted: Math.max(0, totalSessionsCompleted - 1),
    ...(stillDone ? {} : { cycleDoneIds: cycleDoneIds.filter((d) => d !== entry.dayId) }),
  });
},

updateHistoryEntry: (id, patch) => {
const { history, bestWeekStreak, weeklySessionGoal } = get();
const old = history.find((h) => h.id === id);
if (!old) return false;
// Champ par champ : l'identifiant et le jour de la séance ne changent jamais.
const entry: HistoryEntry = {
...old,
exerciseProgress: patch.exerciseProgress ?? old.exerciseProgress,
durationMs: patch.durationMs ?? old.durationMs,
date: patch.date ?? old.date,
editedAt: Date.now(),
};
if (!Object.values(entry.exerciseProgress).flat().some(isPerformedSet)) return false;
if (!Number.isFinite(entry.durationMs) || entry.durationMs < 0) return false;
if (!Number.isFinite(entry.date) || (patch.date !== undefined && patch.date > Date.now())) return false;
if ('note' in patch) {
const note = patch.note?.trim();
if (note) entry.note = note; else delete entry.note;
}
if ('rpe' in patch) {
// La charge d'entraînement vient de l'effort : sans lui, elle n'existe plus.
if (patch.rpe === undefined) { delete entry.rpe; delete entry.trainingLoad; }
else if (patch.rpe >= 1 && patch.rpe <= 10) entry.rpe = patch.rpe;
else return false;
}
entry.tonnage = computeTonnage(entry.exerciseProgress);
if (entry.rpe !== undefined) entry.trainingLoad = computeTrainingLoad(entry.rpe, effectiveMinutes(entry) * 60000);
const updated = history.map((h) => (h.id === id ? entry : h));
if (entry.date !== old.date) updated.sort((a, b) => b.date - a.date);
set({ history: updated, bestWeekStreak: bestStreakAfter(history, updated, bestWeekStreak, weeklySessionGoal) });
return true;
},

abandonSession: () => {
set({ session: null, sessionAdaptation: null, sessionPausedAt: null, timer: { isRunning: false, endTimestamp: null, totalSeconds: 0 } });
cancelRestNotification();
releaseWakeLock();
setSessionWorkoutOverride(null);
},

startTimer: (seconds) => {
if (seconds <= 0) return;
const endTimestamp = Date.now() + seconds * 1000;
set({ timer: { isRunning: true, endTimestamp, totalSeconds: seconds } });
scheduleRestNotification(seconds);
if (get().hapticsEnabled) vibrate();
},

skipTimer: () => {
set({ timer: { isRunning: false, endTimestamp: null, totalSeconds: 0 } });
cancelRestNotification();
},

// Distinct de skipTimer : l'écran peut voir la fin juste avant le minuteur du bip,
// et l'annuler ferait finir le repos en silence. Plus de 5 s après (appli
// endormie), on ne sonne plus : ça n'aurait plus de sens.
completeTimer: () => {
const { timer } = get();
if (notifTimeoutId !== null && timer.endTimestamp && timer.endTimestamp <= Date.now()) {
cancelRestNotification();
if (Date.now() - timer.endTimestamp < 5000) fireRestNotification();
}
get().skipTimer();
},

// totalSeconds suit les ajustements (−30 s / +30 s) : sans ça la barre de
// progression dépassait 100 % après un +30 s, et le repos « appris » (Passer /
// −30 s / +30 s) se calculait toujours sur la durée de départ, donc deux appuis
// sur +30 s ne cumulaient pas.
reduceTimer: (secondsToRemove) => {
const { timer } = get();
if (timer.isPaused) {
const oldRemaining = timer.pausedRemainingSeconds ?? 0;
const newRemaining = Math.max(1, oldRemaining - secondsToRemove);
set({ timer: { ...timer, pausedRemainingSeconds: newRemaining, totalSeconds: Math.max(newRemaining, timer.totalSeconds - (oldRemaining - newRemaining)) } });
return;
}
if (!timer.endTimestamp) return;
const newEnd = Math.max(Date.now() + 1000, timer.endTimestamp - secondsToRemove * 1000);
const removedSeconds = Math.round((timer.endTimestamp - newEnd) / 1000);
set({ timer: { ...timer, endTimestamp: newEnd, totalSeconds: Math.max(1, timer.totalSeconds - Math.max(0, removedSeconds)) } });
// Pas d'arrondi : une seconde de plus et l'écran finirait avant le bip.
scheduleRestNotification((newEnd - Date.now()) / 1000);
},

addTimer: (secondsToAdd) => {
const { timer } = get();
if (timer.isPaused) {
const newRemaining = (timer.pausedRemainingSeconds ?? 0) + secondsToAdd;
set({ timer: { ...timer, pausedRemainingSeconds: newRemaining, totalSeconds: timer.totalSeconds + secondsToAdd } });
return;
}
if (!timer.endTimestamp) return;
const newEnd = timer.endTimestamp + secondsToAdd * 1000;
set({ timer: { ...timer, endTimestamp: newEnd, totalSeconds: timer.totalSeconds + secondsToAdd } });
// Pas d'arrondi : une seconde de plus et l'écran finirait avant le bip.
scheduleRestNotification((newEnd - Date.now()) / 1000);
},

// Met le repos en pause : fige le temps restant, annule la notification
// programmée (sinon elle sonnerait quand même à l'heure prévue initiale) et
// bascule isPaused à vrai. Le decompte visuel reste figé jusqu a resumeTimer.
pauseTimer: () => {
const { timer } = get();
if (!timer.isRunning || !timer.endTimestamp || timer.isPaused) return;
const remaining = Math.max(0, Math.ceil((timer.endTimestamp - Date.now()) / 1000));
set({ timer: { ...timer, isPaused: true, pausedRemainingSeconds: remaining, endTimestamp: null } });
cancelRestNotification();
},

// Reprend le repos : recalcule un nouvel endTimestamp a partir du temps
// figé et reprogramme la notification de fin de repos.
resumeTimer: () => {
const { timer } = get();
if (!timer.isPaused || timer.pausedRemainingSeconds == null) return;
const seconds = timer.pausedRemainingSeconds;
const endTimestamp = Date.now() + seconds * 1000;
set({ timer: { ...timer, isPaused: false, pausedBySession: false, pausedRemainingSeconds: null, endTimestamp } });
scheduleRestNotification(seconds);
},

setCurrentWeek: (week) => set({ currentWeek: Math.min(MESOCYCLE_WEEKS, Math.max(1, week)) }),
setTheme: (t) => set({ theme: t }),
// 'system' résout tout de suite le thème actuel du téléphone — le
// suivi des changements ultérieurs (ex: passage auto en sombre le
// soir) est géré par un effet dans App.tsx qui réécoute matchMedia
// tant que themeMode reste 'system'.
setThemeMode: (m) => {
if (m === 'system') {
const prefersDark = typeof window !== 'undefined' && window.matchMedia
? window.matchMedia('(prefers-color-scheme: dark)').matches
: true;
set({ themeMode: m, theme: prefersDark ? 'dark' : 'light' });
} else {
set({ themeMode: m, theme: m });
}
},
setWakeLockEnabled: (enabled) => {
set({ wakeLockEnabled: enabled });
// Pas de verrou hors séance : l'activer dans les Réglages gardait l'écran allumé partout.
if (enabled) { if (sessionInProgress()) requestWakeLock(); } else { releaseWakeLock(); }
},

// Sauvegarder le temps de repos custom pour un exercice (appelé
// automatiquement pendant une séance, ou manuellement depuis la
// liste "Temps de repos par exercice" dans les Réglages).
saveCustomRest: (exerciseId, seconds) => {
set((state) => ({
customRestSeconds: { ...state.customRestSeconds, [exerciseId]: Math.max(30, seconds) },
}));
},

// Retire le temps custom d'un exercice → il revient à sa valeur
// d'origine définie dans workouts.ts.
clearCustomRest: (exerciseId) => {
set((state) => {
const updated = { ...state.customRestSeconds };
delete updated[exerciseId];
return { customRestSeconds: updated };
});
},

// Mettre à jour le RPE + charge d'entraînement de la dernière séance
updateLastSessionRPE: (rpe, tonnage, trainingLoad) => {
set((state) => {
if (!isLastEntryOfSession(state)) return state;
const updated = [...state.history];
updated[0] = { ...updated[0], rpe, tonnage, trainingLoad };
return { history: updated };
});
},

// Note libre (ressenti) sur la dernière séance terminée
updateLastSessionNote: (note) => {
set((state) => {
if (!isLastEntryOfSession(state)) return state;
const updated = [...state.history];
updated[0] = { ...updated[0], note };
return { history: updated };
});
},

setAccentTheme: (id) => set({ accentTheme: id }),
setFontScale: (s) => set({ fontScale: s }),
setHomeSectionVisible: (key, visible) =>
set((state) => ({ homeSections: { ...state.homeSections, [key]: visible } })),

setHomeEssential: (key, essential) =>
set((state) => ({ homeEssentials: { ...state.homeEssentials, [key]: essential } })),

moveHomeSection: (key, direction) => {
set((state) => {
const order = [...state.homeSectionOrder];
const idx = order.indexOf(key);
if (idx === -1) return state;
const swapWith = direction === 'up' ? idx - 1 : idx + 1;
if (swapWith < 0 || swapWith >= order.length) return state;
[order[idx], order[swapWith]] = [order[swapWith], order[idx]];
return { homeSectionOrder: order };
});
},

// Remplace l'ordre complet en un coup — utilisé par l'accueil pour
// réordonner un widget par rapport à ses voisins VISIBLES seulement (voir
// HomeScreen.tsx), ce que moveHomeSection ne permet pas (il échange avec le
// voisin immédiat dans l'ordre complet, même masqué).
setHomeSectionOrder: (order) => set({ homeSectionOrder: order }),

setIconShape: (shape) => set({ iconShape: shape }),
setIconSize: (size) => set({ iconSize: size }),
setDefaultRestSeconds: (seconds) => set({ defaultRestSeconds: seconds }),
setWeightUnit: (unit) => set({ weightUnit: unit }),
  setWeightUnitToggleStyle: (style) => set({ weightUnitToggleStyle: style }),
setHighContrast: (enabled) => set({ highContrast: enabled }),

setBeepEnabled: (enabled) => set({ beepEnabled: enabled }),
setBeepTone: (tone) => { set({ beepTone: tone }); playBeep(tone, get().beepVolume); },
setBeepVolume: (value) => {
const v = Math.max(0, Math.min(100, value));
set({ beepVolume: v });
},
testBeep: () => playBeep(get().beepTone, get().beepVolume),
setCaloriesPerHour: (value) => set({ caloriesPerHour: Math.max(50, Math.min(1200, value)) }),
setCustomAccentColor: (hex) => set({ customAccentColor: hex, accentTheme: 'custom' }),
setAmoledMode: (enabled) => set({ amoledMode: enabled }),
setBodyDiagramEnabled: (enabled) => set({ bodyDiagramEnabled: enabled }),

addCardioEntry: (type, durationMin, rpe, stats, caloriesOverride, date) => {
const kcalPerHour = get().cardioKcalPerHour[type] ?? DEFAULT_CARDIO_KCAL_PER_HOUR[type];
const entry: CardioEntry = {
id: `cardio-${Date.now()}`,
type,
date: date !== undefined && Number.isFinite(date) ? Math.min(date, Date.now()) : Date.now(),
durationMin,
calories: caloriesOverride != null && caloriesOverride > 0
? Math.round(caloriesOverride)
: Math.round((kcalPerHour / 60) * durationMin),
rpe,
stats,
};
set((state) => ({
// Le tri ne sert qu'à une activité enregistrée après coup.
cardioHistory: [entry, ...state.cardioHistory].sort((a, b) => b.date - a.date).slice(0, HISTORY_LIMIT),
totalCardioSessions: state.totalCardioSessions + 1,
}));
},
deleteCardioEntry: (id) => {
set((state) => {
const remaining = state.cardioHistory.filter((e) => e.id !== id);
if (remaining.length === state.cardioHistory.length) return {};
// Le compteur des badges redescend, comme pour la musculation.
return { cardioHistory: remaining, totalCardioSessions: Math.max(0, state.totalCardioSessions - 1), deletedIds: markDeleted(state.deletedIds, [id]) };
});
},
setCardioKcalPerHour: (type, value) => {
set((state) => ({
cardioKcalPerHour: { ...state.cardioKcalPerHour, [type]: Math.max(50, Math.min(1500, value)) },
}));
},
setWeeklySessionGoal: (value) => set({ weeklySessionGoal: Math.max(1, Math.min(7, value)) }),
setHomeSectionColor: (key, hex) => set((state) => {
const next = { ...state.homeSectionColors };
if (hex) next[key] = hex; else delete next[key];
return { homeSectionColors: next };
}),
setNavBarEnabled: (enabled) => set({ navBarEnabled: enabled }),
setNavBarPosition: (position) => set({ navBarPosition: position }),
setNavBarTabEnabled: (key, enabled) => {
set((state) => ({ navBarTabsEnabled: { ...state.navBarTabsEnabled, [key]: enabled } }));
},
setNavBarTabPinned: (key, pinned) => {
set((state) => ({ navBarPinned: { ...state.navBarPinned, [key]: pinned } }));
},

setGymProfile: (patch) => {
set((state) => {
const next = { ...state.gymProfile, ...patch };
// Les disques sont triés du plus lourd au plus léger et dédoublonnés :
// tout le calcul de combinaison suppose cet ordre.
next.plates = [...new Set(next.plates.filter((v) => v > 0))].sort((a, b) => b - a);
return { gymProfile: next };
});
},

setShakeToValidateEnabled: (enabled) => set({ shakeToValidateEnabled: enabled }),

setPlateHelperEnabled: (enabled) => set({ plateHelperEnabled: enabled }),
setUiStyle: (style) => set({ uiStyle: style }),
setScrollTilt: (value) => set({ scrollTilt: value }),
setDotDensity: (dotDensity) => set({ dotDensity }),
setDotSize: (dotSize) => set({ dotSize }),
setDotAnimation: (dotAnimation) => set({ dotAnimation }),

addGym: (name) => {
const gym = makeDefaultGym(name.trim() || 'Nouvelle salle');
set((state) => ({ gyms: [...state.gyms, gym] }));
return gym.id;
},

updateGym: (id, patch) => {
set((state) => ({
gyms: state.gyms.map((g) => {
if (g.id !== id) return g;
const next = { ...g, ...patch };
// Même règle que pour l'ancien profil : disques triés du plus lourd au
// plus léger et dédoublonnés, tout le calcul en dépend.
if (patch.plates) next.plates = [...new Set(patch.plates.filter((v) => v > 0))].sort((a, b) => b - a);
return next;
}),
}));
},

removeGym: (id) => {
set((state) => {
// On ne supprime jamais la dernière salle : l'appli a besoin d'un
// profil de matériel pour le calcul des disques.
if (state.gyms.length <= 1) return {};
const gyms = state.gyms.filter((g) => g.id !== id);
const activeGymId = state.activeGymId === id ? gyms[0].id : state.activeGymId;
return { gyms, activeGymId };
});
},

duplicateGym: (id) => {
const source = get().gyms.find((g) => g.id === id);
if (!source) return '';
const copie: Gym = {
...source,
plates: [...source.plates],
availableEquipment: [...source.availableEquipment],
machines: [...(source.machines ?? [])],
id: `gym-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
name: `${source.name} (copie)`,
};
set((state) => ({ gyms: [...state.gyms, copie] }));
return copie.id;
},

setActiveGym: (id) => {
if (!get().gyms.some((g) => g.id === id)) return;
set({ activeGymId: id });
},

addBodyWeightEntry: (weightKg, bodyFat, muscleMass) => {
const entry: BodyWeightEntry = {
  id: `bw-${Date.now()}`, date: Date.now(), weightKg,
  ...(bodyFat ? { bodyFat } : {}),
  ...(muscleMass ? { muscleMass } : {}),
};
set((state) => ({ bodyWeightHistory: [entry, ...state.bodyWeightHistory].slice(0, HISTORY_LIMIT) }));
},
deleteBodyWeightEntry: (id) => {
set((state) => (state.bodyWeightHistory.some((e) => e.id === id)
? { bodyWeightHistory: state.bodyWeightHistory.filter((e) => e.id !== id), deletedIds: markDeleted(state.deletedIds, [id]) }
: {}));
},

// Change le programme actif — ne touche jamais aux autres programmes
// ni à l'historique déjà enregistré. Remet à zéro les séances "faites
// ce cycle" puisque ce compteur est propre au programme actif.
// Retoucher le programme déjà actif ne doit rien décocher.
setActiveProgram: (id) => set((state) => (state.activeProgramId === id ? state : { activeProgramId: id, cycleDoneIds: [] })),

// Ajoute un programme importé (voir importParser.ts) et le rend
// immédiatement disponible pour getWorkout() partout dans l'appli.
addCustomProgram: (program) => {
set((state) => {
const customPrograms = [...state.customPrograms, program];
const archivedPrograms = state.archivedPrograms.filter((p) => p.id !== program.id);
syncCustomWorkoutsRegistry(customPrograms, archivedPrograms);
return { customPrograms, archivedPrograms, deletedIds: markDeleted(state.deletedIds, [program.id], true) };
});
},

importHistory: (program, entries) => {
void saveBackup('safety', "Avant import d'historique");
const { history, customPrograms, archivedPrograms } = get();
const known = new Set(history.map((h) => h.id));
// Notre propre export CSV revient avec d'autres identifiants : on le reconnaît à
// la date (l'export coupe à la seconde, un tableur parfois à la minute). Tant qu'il
// est lu comme du Strong, on ne compare qu'aux séances faites dans l'appli.
const comparable = program.id === 'import-ppl' ? history
: program.id === 'import-strong' ? history.filter((h) => !/^import-[a-z]+-\d/.test(h.id))
: [];
const seconds = new Set(comparable.map((h) => Math.floor(h.date / 1000)));
const minutes = new Set(comparable.map((h) => Math.floor(h.date / 60000)));
const alreadyThere = (date: number) => date % 60000 === 0
? minutes.has(date / 60000)
: seconds.has(Math.floor(date / 1000));
const fresh = entries.filter((e) => !known.has(e.id) && !alreadyThere(e.date));
const merged = [...history, ...fresh].sort((a, b) => b.date - a.date);
const kept = merged.slice(0, HISTORY_LIMIT);
// Le programme support fusionne avec celui d'un import précédent : sinon
// une séance importée la semaine dernière perdrait son jour et son nom.
const existing = customPrograms.find((p) => p.id === program.id)
?? archivedPrograms.find((p) => p.id === program.id);
const days = new Map((existing?.workouts ?? []).map((w) => [w.id, w] as const));
for (const w of program.workouts) {
const old = days.get(w.id);
if (!old) { days.set(w.id, w); continue; }
const exs = new Map(old.exercises.map((e) => [e.id, e] as const));
for (const e of w.exercises) {
const prev = exs.get(e.id);
exs.set(e.id, prev ? { ...prev, sets: Math.max(prev.sets, e.sets) } : e);
}
days.set(w.id, { ...old, exercises: [...exs.values()] });
}
const workouts = [...days.values()];
const mergedProgram: Program = {
...program,
workouts,
dayAccents: { ...program.dayAccents, ...(existing?.dayAccents ?? {}) },
dayTypeLabels: { ...program.dayTypeLabels, ...(existing?.dayTypeLabels ?? {}) },
};
// Tout était déjà là sous d'autres identifiants : pas de programme « importé » vide à créer.
// (Réimporter un fichier déjà importé, lui, fait revenir son programme supprimé.)
if (fresh.length > 0 || kept.some((h) => program.workouts.some((w) => w.id === h.dayId))) {
get().upsertCustomProgram(mergedProgram);
}
// Seules les séances réellement gardées comptent comme ajoutées : sinon réimporter
// un très gros fichier gonflait le total à chaque fois.
const keptIds = new Set(kept.map((h) => h.id));
const addedIds = fresh.filter((e) => keptIds.has(e.id)).map((e) => e.id);
const added = addedIds.length;
const dropped = merged.length - kept.length;
set((state) => ({
history: kept,
// Une séance supprimée puis réimportée est voulue : la fusion ne doit pas la retirer.
deletedIds: markDeleted(state.deletedIds, addedIds, true),
totalSessionsCompleted: state.totalSessionsCompleted + added,
bestWeekStreak: Math.max(state.bestWeekStreak, longestWeekStreak(kept, state.weeklySessionGoal)),
}));
// `evicted` : parmi les `dropped`, les séances déjà enregistrées sorties de la limite.
return { added, duplicates: entries.length - fresh.length, dropped, evicted: dropped - (fresh.length - added) };
},

upsertCustomProgram: (program) => {
set((state) => {
const exists = state.customPrograms.some((p) => p.id === program.id);
const customPrograms = exists
? state.customPrograms.map((p) => (p.id === program.id ? program : p))
: [...state.customPrograms, program];
const archivedPrograms = state.archivedPrograms.filter((p) => p.id !== program.id);
syncCustomWorkoutsRegistry(customPrograms, archivedPrograms);
return { customPrograms, archivedPrograms, deletedIds: markDeleted(state.deletedIds, [program.id], true) };
});
},
removeCustomProgram: (id) => {
set((state) => {
const program = state.customPrograms.find((p) => p.id === id);
if (!program) return {};
const days = new Set(program.workouts.map((w) => w.id));
// Une séance (passée ou en cours) s'en sert : on le cache au lieu de l'effacer,
// sinon l'historique affiche des identifiants et la séance en cours reste bloquée.
const used = state.history.some((h) => days.has(h.dayId)) || (!!state.session && days.has(state.session.dayId));
const customPrograms = state.customPrograms.filter((p) => p.id !== id);
const others = state.archivedPrograms.filter((p) => p.id !== id);
const archivedPrograms = used ? [...others, program] : others;
syncCustomWorkoutsRegistry(customPrograms, archivedPrograms);
return {
customPrograms,
archivedPrograms,
deletedIds: markDeleted(state.deletedIds, [id]),
// Si le programme actif vient d'être supprimé, on retombe sur
// Strict V10 plutôt que de laisser l'accueil sans séances.
...(state.activeProgramId === id ? { activeProgramId: 'strict-v10', cycleDoneIds: [] } : {}),
};
});
},

setBadgesEnabled: (enabled) => set({ badgesEnabled: enabled }),
setStreakPillEnabled: (enabled) => set({ streakPillEnabled: enabled }),
setStreakRestDays: (days) => set({ streakRestDays: Math.min(3, Math.max(1, Math.round(days))) }),
// Une seule pause ouverte à la fois : on ferme d'abord celles qu'une séance a
// déjà terminées (s'entraîner, c'est revenir), et on n'en empile pas une
// deuxième par-dessus une pause en cours.
startStreakPause: () => set((state) => {
const pauses = closeEndedPauses(state.streakPauses, state.history);
if (pauses.some((p) => p.to === null)) return { streakPauses: pauses };
// 100 pauses gardées, soit des années de vacances : la liste ne grossit pas sans fin.
return { streakPauses: [...pauses, { from: Date.now(), to: null }].slice(-100) };
}),
endStreakPause: () => set((state) => ({
streakPauses: closeEndedPauses(state.streakPauses, state.history).map((p) => (p.to === null ? { ...p, to: Date.now() } : p)),
})),
setVoiceCoachEnabled: (enabled) => set({ voiceCoachEnabled: enabled }),
setVoiceRate: (rate) => set({ voiceRate: rate }),
setVoiceNatural: (on) => set({ voiceNatural: on }),
setVoiceSmart: (on) => set({ voiceSmart: on }),
setVoiceVerbosity: (v) => set({ voiceVerbosity: v }),
setHapticsEnabled: (enabled) => set({ hapticsEnabled: enabled }),
setUltraAnimationsEnabled: (enabled) => set({ ultraAnimationsEnabled: enabled }),
setReduceMotion: (enabled) => set({ reduceMotion: enabled }),
setUltraAnimationStyle: (style) => set({ ultraAnimationStyle: style }),
setUltraTransitionStyle: (style) => set({ ultraTransitionStyle: style }),
setSimplicityMode: (enabled) => set({ simplicityMode: enabled }),
// Appelé une seule fois, depuis OnboardingModal, au tout premier lancement.
// La barre du bas est activée d'office : sans elle, un nouvel utilisateur
// (surtout en mode simple) ne trouvait ni l'Historique ni les Stats.
completeOnboarding: (choice) => set((state) => ({
  hasCompletedOnboarding: true,
  simplicityMode: choice === 'simple',
  // Uniquement au tout premier passage : refaire le quiz ne doit pas réactiver une barre masquée.
  ...(state.hasCompletedOnboarding ? {} : { navBarEnabled: true }),
})),

saveTrainingProfile: (profile) => set({ trainingProfile: profile }),
}),
{
name: STORE_KEY,
onRehydrateStorage: () => (state, error) => {
if (error) keepUnreadableStore();
// Appli relancée en pleine séance. (useWorkoutStore n'existe pas encore ici.)
else if (state?.wakeLockEnabled && state.session && !state.session.isComplete) requestWakeLock();
},
// Stockage tolérant : un quota dépassé (très gros historique, ~5 Mo) ou un stockage
// bloqué fait lever localStorage.setItem, et l'exception remontait dans set() — donc
// dans l'action en cours (valider une série, terminer la séance…) qui plantait.
storage: createJSONStorage(() => ({
getItem: (name: string) => localStorage.getItem(name),
setItem: (name: string, value: string) => {
if (useStorageStatus.getState().unreadable) return;
try {
localStorage.setItem(name, value);
if (useStorageStatus.getState().full) useStorageStatus.setState({ full: false });
} catch (err) {
console.warn('Sauvegarde locale impossible', err);
useStorageStatus.setState({ full: true });
warnStorage('full');
}
},
removeItem: (name: string) => { try { localStorage.removeItem(name); } catch (_) {} },
})),
partialize: (state) => ({
session: state.session,
sessionPausedAt: state.sessionPausedAt,
// Le repos en cours : sans ça, verrouiller son téléphone pendant les
// 3 minutes de repos remettait le minuteur à zéro. `endTimestamp` est une
// date absolue, il reste donc juste après un rechargement.
timer: state.timer,
currentWeek: state.currentWeek,
mesocycleId: state.mesocycleId,
history: state.history,
theme: state.theme,
themeMode: state.themeMode,
wakeLockEnabled: state.wakeLockEnabled,
customRestSeconds: state.customRestSeconds,
exerciseNotes: state.exerciseNotes,
deletedIds: state.deletedIds,
accentTheme: state.accentTheme,
fontScale: state.fontScale,
homeSections: state.homeSections,
homeSectionOrder: state.homeSectionOrder,
homeEssentials: state.homeEssentials,
iconShape: state.iconShape,
iconSize: state.iconSize,
defaultRestSeconds: state.defaultRestSeconds,
weightUnit: state.weightUnit,
      weightUnitToggleStyle: state.weightUnitToggleStyle,
highContrast: state.highContrast,
cycleDoneIds: state.cycleDoneIds,
beepEnabled: state.beepEnabled,
beepTone: state.beepTone,
beepVolume: state.beepVolume,
caloriesPerHour: state.caloriesPerHour,
customAccentColor: state.customAccentColor,
amoledMode: state.amoledMode,
bodyDiagramEnabled: state.bodyDiagramEnabled,
cardioHistory: state.cardioHistory,
cardioKcalPerHour: state.cardioKcalPerHour,
weeklySessionGoal: state.weeklySessionGoal,
homeSectionColors: state.homeSectionColors,
navBarEnabled: state.navBarEnabled,
navBarPosition: state.navBarPosition,
navBarTabsEnabled: state.navBarTabsEnabled,
navBarPinned: state.navBarPinned,
gyms: state.gyms,
activeGymId: state.activeGymId,
plateHelperEnabled: state.plateHelperEnabled,
uiStyle: state.uiStyle,
scrollTilt: state.scrollTilt,
dotDensity: state.dotDensity,
dotSize: state.dotSize,
dotAnimation: state.dotAnimation,
gymProfile: state.gymProfile,
shakeToValidateEnabled: state.shakeToValidateEnabled,
sessionAdaptation: state.sessionAdaptation,
bodyWeightHistory: state.bodyWeightHistory,
activeProgramId: state.activeProgramId,
customPrograms: state.customPrograms,
archivedPrograms: state.archivedPrograms,
freeWorkouts: state.freeWorkouts,
badgesEnabled: state.badgesEnabled,
voiceCoachEnabled: state.voiceCoachEnabled,
voiceRate: state.voiceRate,
voiceNatural: state.voiceNatural,
voiceSmart: state.voiceSmart,
voiceVerbosity: state.voiceVerbosity,
totalSessionsCompleted: state.totalSessionsCompleted,
totalCardioSessions: state.totalCardioSessions,
bestWeekStreak: state.bestWeekStreak,
streakPillEnabled: state.streakPillEnabled,
streakRestDays: state.streakRestDays,
streakPauses: state.streakPauses,
hapticsEnabled: state.hapticsEnabled,
reduceMotion: state.reduceMotion,
ultraAnimationsEnabled: state.ultraAnimationsEnabled,
ultraAnimationStyle: state.ultraAnimationStyle,
ultraTransitionStyle: state.ultraTransitionStyle,
hasCompletedOnboarding: state.hasCompletedOnboarding,
simplicityMode: state.simplicityMode,
trainingProfile: state.trainingProfile,
}),
// Merge personnalisé : par défaut, zustand/persist remplace entièrement
// les objets imbriqués (homeSections, homeSectionOrder) par la version
// sauvegardée. Si on ajoute une nouvelle section plus tard (ex:
// muscleAlert), les téléphones qui ont déjà des données perdraient
// silencieusement cette section. On merge donc à la main pour que les
// nouvelles clés apparaissent avec leur valeur par défaut.
merge: (persisted, current) => {
const hadPriorState = persisted != null;
const p = repairPersisted((persisted ?? {}) as Partial<WorkoutStore>, current);
// Un repos dont l'échéance est passée pendant que l'app était fermée n'a
// plus lieu d'être : on le nettoie plutôt que de rouvrir l'app sur un
// minuteur à zéro qui sonne dans le vide.
if (p.timer?.isRunning && p.timer.endTimestamp && p.timer.endTimestamp <= Date.now()) {
p.timer = { isRunning: false, endTimestamp: null, totalSeconds: 0 };
} else if (!restTimerRearmed && p.timer?.isRunning && p.timer.endTimestamp && !p.timer.isPaused) {
// Repos encore en cours après un rechargement (téléphone verrouillé, appli
// relancée) : le minuteur du bip/de la notification de fin n'a pas survécu.
// Uniquement au 1er chargement — pas à une resynchro cloud/autre onglet,
// qui ferait sonner ici le repos d'un autre appareil.
scheduleRestNotification((p.timer.endTimestamp - Date.now()) / 1000);
}
restTimerRearmed = true;
const merged = { ...current, ...p };
// Nouveau mésocycle (Strict V5.3, Phase 3 : 6 semaines) : l'ancien compteur
// (1-13, sèche) n'a plus de sens. Une sauvegarde qui n'a pas encore l'id du
// mésocycle en cours est recalée d'après la date du jour ; un tout nouvel
// utilisateur (aucune sauvegarde) garde la Sem 1.
if (hadPriorState && p.mesocycleId !== MESOCYCLE_ID) {
merged.currentWeek = getMesocycleWeekForDate(new Date());
}
merged.mesocycleId = MESOCYCLE_ID;
// Ajoutés le 28 décembre 2026 : absents des sauvegardes d'avant. Contenu vérifié,
// car il voyage aussi par la synchro cloud.
merged.exerciseNotes = cleanNotes(p.exerciseNotes ?? current.exerciseNotes);
merged.deletedIds = cleanDeletedIds(p.deletedIds ?? current.deletedIds);
merged.homeSections = { ...current.homeSections, ...(p.homeSections ?? {}) };
// Même précaution que pour homeSections : un bloc ajouté plus tard doit
// apparaître avec sa valeur par défaut au lieu d'être absent du réglage
// sauvegardé sur le téléphone.
merged.homeEssentials = { ...current.homeEssentials, ...(p.homeEssentials ?? {}) };
// Seules les clés connues, une fois chacune : une clé périmée ou dupliquée (sauvegarde
// d'une autre version, cloud) faisait planter l'accueil (HOME_SECTION_META[key] undefined).
const savedOrder = (p.homeSectionOrder ?? current.homeSectionOrder)
.filter((k, i, a) => current.homeSectionOrder.includes(k) && a.indexOf(k) === i);
// Une carte ajoutée après coup se glisse à sa place d'origine (juste après la carte qui la
// précède dans l'ordre par défaut) au lieu de finir tout en bas : sinon une carte pensée pour
// la tête de l'accueil resterait cachée sous les autres sur tous les téléphones qui ont déjà
// une sauvegarde.
const order = [...savedOrder];
current.homeSectionOrder.forEach((key, idx) => {
if (order.includes(key)) return;
const before = current.homeSectionOrder.slice(0, idx).reverse().find((k) => order.includes(k));
order.splice(before ? order.indexOf(before) + 1 : 0, 0, key);
});
merged.homeSectionOrder = order;
// Même logique pour les onglets de la nav bar : un nouvel onglet
// ajouté plus tard (ex: Profil) doit apparaître actif par défaut
// pour les téléphones qui ont déjà une sauvegarde, pas disparaître.
merged.navBarTabsEnabled = { ...DEFAULT_NAV_TABS_ENABLED, ...(p.navBarTabsEnabled ?? {}) };
merged.navBarPinned = { ...DEFAULT_NAV_TABS_PINNED, ...(p.navBarPinned ?? {}) };
// Position de la barre : réglage ajouté après coup, « bas » par défaut. Valeur vérifiée
// car elle voyage aussi par la synchro cloud.
merged.navBarPosition = p.navBarPosition === 'ruban' || p.navBarPosition === 'sommaire' ? p.navBarPosition : 'bottom';
merged.activeProgramId = p.activeProgramId ?? 'strict-v10';
// Profil de salle : mergé clé par clé pour qu'un réglage ajouté plus tard
// arrive avec sa valeur par défaut au lieu de rester undefined.
merged.gymProfile = { ...DEFAULT_GYM_PROFILE, ...(p.gymProfile ?? {}) };
// Migration vers les salles multiples : la sauvegarde d'avant n'avait qu'un
// seul profil de matériel, il devient la première salle sans rien perdre.
// L'aide au chargement était rangée dans l'ancien profil unique.
merged.plateHelperEnabled = p.plateHelperEnabled
  ?? (p.gymProfile as (GymProfile & { plateHelperEnabled?: boolean }) | undefined)?.plateHelperEnabled
  ?? true;
const salles = (p.gyms ?? []).map((g) => ({ ...DEFAULT_GYM_PROFILE, ...g }));
merged.gyms = salles.length > 0
? salles
: [{ ...merged.gymProfile, id: INITIAL_GYM.id, name: INITIAL_GYM.name }];
merged.activeGymId = merged.gyms.some((g) => g.id === p.activeGymId)
? (p.activeGymId as string)
: merged.gyms[0].id;
merged.shakeToValidateEnabled = p.shakeToValidateEnabled ?? false;
merged.sessionAdaptation = p.sessionAdaptation ?? null;
merged.customPrograms = p.customPrograms ?? [];
// Arrivé après coup ; un programme revenu dans la liste n'est plus archivé.
merged.archivedPrograms = (p.archivedPrograms ?? current.archivedPrograms)
.filter((a) => !merged.customPrograms.some((c) => c.id === a.id));
// Remplit tout de suite le registre des séances importées, pour que
// getWorkout() les retrouve dès le premier rendu après le chargement.
syncCustomWorkoutsRegistry(merged.customPrograms, merged.archivedPrograms);
// Séances libres : absentes des sauvegardes d'avant, et vérifiées car elles
// voyagent aussi par la synchro cloud.
merged.freeWorkouts = Array.isArray(p.freeWorkouts)
? p.freeWorkouts.filter((w) => !!w && typeof w.id === 'string' && Array.isArray(w.exercises) && w.exercises.every(isExercise))
: [];
setFreeWorkouts(merged.freeWorkouts);

// Une séance adaptée, ou avec un exercice ajouté, doit le rester après un rechargement de
// l'appli (fermeture de l'onglet, PWA relancée en pleine séance) :
// on réinstalle la surcouche tout de suite, avant le premier rendu.
// Placé APRÈS syncCustomWorkoutsRegistry pour que les séances issues
// d'un programme importé soient déjà retrouvables.
if (merged.session && !merged.session.isComplete) {
const workout = installSessionWorkout(merged.session, merged.sessionAdaptation);
// Un exercice ajouté illisible a été écarté : la position peut pointer dans le vide.
if (workout && !workout.exercises[merged.session.currentExerciseIndex]) {
merged.session = { ...merged.session, currentExerciseIndex: 0, currentSetIndex: 0 };
}
} else {
setSessionWorkoutOverride(null);
}

// Badges — compteurs vie entière introduits après coup. Pour ne pas
// pénaliser les utilisateurs qui ont déjà de l'historique, on les
// initialise une seule fois (si absents de la sauvegarde) à partir
// des données réelles déjà présentes (history/cardioHistory étant
// limités à 50 entrées, c'est une base honnête — pas un chiffre
// inventé — mais elle peut sous-compter l'activité plus ancienne).
merged.badgesEnabled = p.badgesEnabled ?? true;
merged.voiceCoachEnabled = p.voiceCoachEnabled ?? false;
merged.voiceRate = p.voiceRate ?? 1.05;
merged.voiceNatural = p.voiceNatural ?? false;
merged.voiceSmart = p.voiceSmart ?? true;
merged.voiceVerbosity = p.voiceVerbosity ?? 'court';
const baseHistory = p.history ?? current.history;
const baseCardio = p.cardioHistory ?? current.cardioHistory;
const baseGoal = p.weeklySessionGoal ?? current.weeklySessionGoal;
merged.totalSessionsCompleted = p.totalSessionsCompleted ?? baseHistory.length;
merged.totalCardioSessions = p.totalCardioSessions ?? baseCardio.length;
merged.bestWeekStreak = p.bestWeekStreak ?? longestWeekStreak(baseHistory, baseGoal);
// Série de séances (30 nov 2026) : réglages absents des anciennes sauvegardes.
// Les valeurs sont vérifiées, car elles peuvent arriver du cloud.
merged.streakPillEnabled = p.streakPillEnabled ?? true;
merged.streakRestDays = typeof p.streakRestDays === 'number' && (STREAK_REST_DAY_CHOICES as readonly number[]).includes(p.streakRestDays)
? p.streakRestDays
: STREAK_DEFAULT_REST_DAYS;
merged.streakPauses = Array.isArray(p.streakPauses)
? p.streakPauses.filter((x) => !!x && typeof x.from === 'number' && (x.to === null || typeof x.to === 'number'))
: [];
// Vibrations — activées par défaut, comme le reste des retours
// sensoriels (bip, wake lock).
merged.hapticsEnabled = p.hapticsEnabled ?? true;
// Ultra animations — désactivé par défaut (opt-in), contrairement
// aux autres retours sensoriels : c'est un effet plus voyant que
// L'utilisateur doit choisir d'activer, pas quelque chose qu'on impose.
merged.ultraAnimationsEnabled = p.ultraAnimationsEnabled ?? false;
// Réglage ajouté en décembre 2026 : absent des données plus anciennes.
merged.reduceMotion = p.reduceMotion ?? false;
merged.ultraAnimationStyle = p.ultraAnimationStyle ?? 'confetti';
merged.ultraTransitionStyle = p.ultraTransitionStyle ?? 'bounce';
// Avant le mode "Système", seul `theme` existait : on le reprend, sinon une vieille
// sauvegarde claire s'affichait « Sombre » dans les Réglages. Sombre par défaut.
merged.theme = merged.theme === 'light' ? 'light' : 'dark';
merged.themeMode = p.themeMode === 'system' || p.themeMode === 'light' || p.themeMode === 'dark'
? p.themeMode
: merged.theme;
// Une taille ou une forme d'icône inconnue faisait planter l'accueil.
merged.iconSize = p.iconSize === 'sm' || p.iconSize === 'lg' ? p.iconSize : 'md';
merged.iconShape = p.iconShape === 'square' || p.iconShape === 'circle' ? p.iconShape : 'rounded';
// Onboarding "Personnalisation ou simplicité" : n'existait pas avant.
// Une installation qui avait déjà un state sauvegardé (hadPriorState)
// est considérée comme ayant déjà "choisi" Personnalisation — c'est le
// comportement historique, tous les réglages restent visibles, rien ne
// change pour l'utilisateur. Seule une toute nouvelle installation (aucun state
// du tout) verra l'écran de choix au premier lancement.
merged.hasCompletedOnboarding = p.hasCompletedOnboarding ?? hadPriorState;
merged.weightUnit = p.weightUnit ?? 'kg';
    merged.weightUnitToggleStyle = p.weightUnitToggleStyle ?? 'toast';
merged.simplicityMode = p.simplicityMode ?? false;
merged.trainingProfile = p.trainingProfile ?? null;
// Effet au défilement : arrivé après coup, activé par défaut (style « recul »). La
// valeur est vérifiée car elle voyage aussi par la synchro cloud.
merged.scrollTilt = p.scrollTilt === 'off' || p.scrollTilt === 'balancoire' ? p.scrollTilt : 'recul';
// Des données lisibles viennent d'arriver (cloud, autre onglet) : on peut de nouveau enregistrer.
if (persisted != null && useStorageStatus.getState().unreadable) useStorageStatus.setState({ unreadable: false });

return merged;
},
}
)
);

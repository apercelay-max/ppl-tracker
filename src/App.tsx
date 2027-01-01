import { useState, useEffect, useLayoutEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { HomeScreen } from './screens/HomeScreen';
import { HomeScreenClassic } from './screens/HomeScreenClassic';
import { SessionScreen } from './screens/SessionScreen';
import type { SettingsCategory } from './screens/SettingsScreen';
import { WorkoutIntroScreen } from './screens/WorkoutIntroScreen';
import type { SessionAdaptation } from './utils/gymAdapt';
import type { CardioActivityType } from './data/types';
import { NavBar } from './components/NavBar';
import { TopNav } from './components/TopNav';
import type { NavView } from './components/NavBar';
import { SplashScreen } from './components/SplashScreen';
import { DailySummarySheet } from './components/DailySummarySheet';
import { useDailyBrief } from './hooks/useDailyBrief';
import { SyncConflictModal } from './components/SyncConflictModal';
import { runActivityBack } from './utils/activityDraft';
import { maybeAutoBackup } from './lib/localBackups';
import { OnboardingQuiz } from './components/OnboardingQuiz';
import { OnboardingIntro } from './components/OnboardingIntro';
import { WhatsNewSheet } from './components/WhatsNewSheet';
import { CHANGELOG, type ChangelogEntry } from './data/changelog';
import { useWorkoutStore } from './store/workoutStore';
import { useCloudSync } from './hooks/useCloudSync';
import { isSupabaseConfigured } from './lib/supabaseClient';
import { useVoiceCoach } from './hooks/useVoiceCoach';
import { setPendingInvite, useBinomeSync } from './hooks/useBinome';
import { clearInviteCodeFromUrl, readInviteCodeFromUrl } from './lib/binome';
import type { GymProfile } from './utils/gymAdapt';
import { getAccent, hexToRgbTriplet } from './data/accents';
import { getProgram } from './data/programs';
import { getWorkout } from './data/workouts';
import { isFreeWorkoutId } from './utils/freeSession';
import { ICON_SHAPE_RADIUS } from './data/iconPrefs';
import { revealTheme } from './utils/themeReveal';
import { transitionTo } from './utils/viewTransition';
import { DotEngine } from './components/DotEngine';
import { buildSplashStory } from './utils/splashStory';
import { QUIZ_DRAFT_KEY } from './utils/onboardingQuiz';
import { useBackNavigation } from './hooks/useBackNavigation';
import { ErrorBoundary } from './components/ErrorBoundary';
import { StorageBanner } from './components/StorageBanner';

// Écrans chargés à la demande : l'accueil et la séance (ce qu'on ouvre à la
// salle) restent dans le fichier principal, le reste n'est téléchargé et lu
// qu'au premier besoin, pour que l'appli s'ouvre plus vite.
// Le service worker ne met en cache que ce qui a déjà été demandé : on
// précharge donc ces écrans en tâche de fond juste après l'ouverture (voir
// l'effet plus bas), sinon un écran jamais ouvert depuis la dernière mise à
// jour serait introuvable sans réseau.
const SCREEN_LOADERS = {
  DashboardScreen: () => import('./screens/DashboardScreen').then((m) => ({ default: m.DashboardScreen })),
  ObjectivesScreen: () => import('./screens/ObjectivesScreen').then((m) => ({ default: m.ObjectivesScreen })),
  HistoryScreen: () => import('./screens/HistoryScreen').then((m) => ({ default: m.HistoryScreen })),
  CardioScreen: () => import('./screens/CardioScreen').then((m) => ({ default: m.CardioScreen })),
  ActivityScreen: () => import('./screens/ActivityScreen').then((m) => ({ default: m.ActivityScreen })),
  ExercicesScreen: () => import('./screens/ExercicesScreen').then((m) => ({ default: m.ExercicesScreen })),
  CatalogueScreen: () => import('./screens/CatalogueScreen').then((m) => ({ default: m.CatalogueScreen })),
  PoidsScreen: () => import('./screens/PoidsScreen').then((m) => ({ default: m.PoidsScreen })),
  CoachScreen: () => import('./screens/CoachScreen').then((m) => ({ default: m.CoachScreen })),
  ProfilScreen: () => import('./screens/ProfilScreen').then((m) => ({ default: m.ProfilScreen })),
  AuthScreen: () => import('./screens/AuthScreen').then((m) => ({ default: m.AuthScreen })),
  SettingsScreen: () => import('./screens/SettingsScreen').then((m) => ({ default: m.SettingsScreen })),
};
const DashboardScreen = lazy(SCREEN_LOADERS.DashboardScreen);
const ObjectivesScreen = lazy(SCREEN_LOADERS.ObjectivesScreen);
const HistoryScreen = lazy(SCREEN_LOADERS.HistoryScreen);
const CardioScreen = lazy(SCREEN_LOADERS.CardioScreen);
const ActivityScreen = lazy(SCREEN_LOADERS.ActivityScreen);
const ExercicesScreen = lazy(SCREEN_LOADERS.ExercicesScreen);
const CatalogueScreen = lazy(SCREEN_LOADERS.CatalogueScreen);
const PoidsScreen = lazy(SCREEN_LOADERS.PoidsScreen);
const CoachScreen = lazy(SCREEN_LOADERS.CoachScreen);
const ProfilScreen = lazy(SCREEN_LOADERS.ProfilScreen);
const AuthScreen = lazy(SCREEN_LOADERS.AuthScreen);
const SettingsScreen = lazy(SCREEN_LOADERS.SettingsScreen);

type View =
| 'home' | 'intro' | 'session' | 'dashboard' | 'settings' | 'objectifs' | 'historique'
| 'cardio' | 'activite' | 'exercices' | 'catalogue' | 'poids' | 'coach' | 'profil' | 'auth';

const NEWS_SEEN_KEY = 'ppl-news-seen';
const INTRO_SEEN_KEY = 'ppl-intro-seen';
// Durée d'affichage de l'écran de démarrage avant le fondu de sortie (voir
// .splash-fade dans index.css). Sans carte, l'animation de la barre suffit ;
// avec une carte (souvenir de séance, conseil), on laisse le temps de la lire.
// Toucher le bas de l'écran passe tout de suite, ouvrir la carte le retient.
const SPLASH_VISIBLE_MS = 2900;
const SPLASH_WITH_STORY_MS = 5600;
const SPLASH_FADE_MS = 450;
// Séance en cours : on ne fait pas attendre entre deux séries.
const SPLASH_RESUME_MS = 600;

// Lien « mot de passe oublié » reçu par e-mail : Supabase y ajoute type=recovery.
// Lu ici, à l'évaluation du module, avant que la librairie ne nettoie l'adresse :
// l'événement PASSWORD_RECOVERY part avant que l'écran Compte existe, donc
// celui-ci ne pouvait jamais proposer de choisir le nouveau mot de passe.
const OPENED_FROM_RECOVERY_LINK = typeof window !== 'undefined'
  && /[#&?]type=recovery(&|$)/.test(window.location.search + window.location.hash);
// Lien d'e-mail trop ancien ou déjà utilisé : Supabase renvoie vers l'appli avec
// l'erreur dans l'adresse. Lu au même moment, pour la même raison.
const OPENED_FROM_EXPIRED_LINK = typeof window !== 'undefined' && isSupabaseConfigured
  && /[#&?]error_code=/.test(window.location.search + window.location.hash);

// Séance restée ouverte (le téléphone a fermé l'appli en arrière-plan) : on y
// retourne directement. Un lien reçu (compte, invitation binôme) passe avant.
const resumableDayId = (): string | null => {
  if (OPENED_FROM_RECOVERY_LINK || OPENED_FROM_EXPIRED_LINK || readInviteCodeFromUrl()) return null;
  const { session, hasCompletedOnboarding } = useWorkoutStore.getState();
  if (!hasCompletedOnboarding || !session || session.isComplete) return null;
  return getWorkout(session.dayId) ? session.dayId : null;
};

export default function App() {
const [resumedDayId] = useState(resumableDayId);
const [view, setView] = useState<View>(
OPENED_FROM_RECOVERY_LINK || OPENED_FROM_EXPIRED_LINK ? 'auth' : resumedDayId ? 'session' : 'home');
const [expiredLink, setExpiredLink] = useState(OPENED_FROM_EXPIRED_LINK);
// L'erreur est lue : on la retire de l'adresse pour qu'un rechargement ne la rejoue pas.
useEffect(() => {
if (OPENED_FROM_EXPIRED_LINK) window.history.replaceState(window.history.state, '', window.location.pathname);
}, []);
// Vrai tant que l'écran Compte doit s'ouvrir sur « nouveau mot de passe ».
const [recoveryPending, setRecoveryPending] = useState(OPENED_FROM_RECOVERY_LINK);
const [selectedDayId, setSelectedDayId] = useState<string | null>(resumedDayId);
// Quelle activité l'écran cardio en direct doit afficher (vélo, marche, course).
const [activityMode, setActivityMode] = useState<CardioActivityType>('velo');
// D'où on est venu quand on ouvre les Réglages, pour y retourner sans
// jamais toucher à une séance en cours (voir handleOpenSettings).
const [settingsReturnView, setSettingsReturnView] = useState<View>('home');
// Catégorie des Réglages à ouvrir d'office. Ne sert qu'à l'arrivée par un
// lien d'invitation binôme ; remis à zéro dès qu'on ouvre les Réglages
// normalement.
const [settingsInitialCategory, setSettingsInitialCategory] = useState<SettingsCategory | undefined>(undefined);
const theme = useWorkoutStore((s) => s.theme);
// Pour l'étiquette du bouton rouge de la barre (« Commencer » vs « Reprendre »).
const session = useWorkoutStore((s) => s.session);
const themeMode = useWorkoutStore((s) => s.themeMode);
const accentTheme = useWorkoutStore((s) => s.accentTheme);
const reduceMotion = useWorkoutStore((s) => s.reduceMotion);
const customAccentColor = useWorkoutStore((s) => s.customAccentColor);
const amoledMode = useWorkoutStore((s) => s.amoledMode);
const fontScale = useWorkoutStore((s) => s.fontScale);
const iconShape = useWorkoutStore((s) => s.iconShape);
const highContrast = useWorkoutStore((s) => s.highContrast);
const navBarEnabled = useWorkoutStore((s) => s.navBarEnabled);
const navBarPosition = useWorkoutStore((s) => s.navBarPosition);
const ultraAnimationsEnabled = useWorkoutStore((s) => s.ultraAnimationsEnabled);
const ultraTransitionStyle = useWorkoutStore((s) => s.ultraTransitionStyle);
const uiStyle = useWorkoutStore((s) => s.uiStyle);
// Quiz de démarrage (objectif, niveau, matériel...), affiché une seule fois
// au tout premier lancement — voir OnboardingQuiz.tsx et workoutStore.ts.
// Il est aussi rejouable depuis les Réglages : dans ce cas `quizOpen` le
// rouvre par-dessus l'écran courant, avec un bouton pour en ressortir.
const hasCompletedOnboarding = useWorkoutStore((s) => s.hasCompletedOnboarding);
const trainingProfile = useWorkoutStore((s) => s.trainingProfile);
const [quizOpen, setQuizOpen] = useState(false);
// Intro animée (« ce que PPL fait, pourquoi elle existe ») : avant le quiz au
// tout premier lancement, et une seule fois pour ceux qui l'ont déjà passé —
// voir OnboardingIntro.tsx. Le « déjà vue » est rangé à part dans le
// localStorage (comme les nouveautés) plutôt que dans le store : pas de champ
// persisté à migrer, et chaque téléphone la voit une fois.
const [introSeen, setIntroSeen] = useState(() => {
try { return localStorage.getItem(INTRO_SEEN_KEY) === '1'; } catch { return false; }
});
const closeIntro = () => {
try { localStorage.setItem(INTRO_SEEN_KEY, '1'); } catch { /* ignoré */ }
setIntroSeen(true);
};
// Résumé du jour (écrit par l'IA) : préparé en arrière-plan dès l'ouverture, affiché
// en touchant le « Bonjour <prénom> » (et sa grosse flèche) ou la carte Coach IA de l'accueil.
const [summaryOpen, setSummaryOpen] = useState(false);

// Synchro cloud (Supabase) — se met en route toute seule dès qu'un
// utilisateur est connecté (voir hooks/useCloudSync.ts). Le modal de
// conflit est rendu plus bas, par-dessus l'écran courant quel qu'il soit.
const sync = useCloudSync();
// Monté ici et pas dans SessionScreen : le coach doit continuer de parler
// quand on quitte l'écran de séance pendant un repos (Stats, Catalogue...).
// Il ne dit rien tant qu'aucune séance n'est en cours.
useVoiceCoach();
// Binôme : charge l'état et partage chaque séance terminée (voir hooks/useBinome.ts).
useBinomeSync();

// Lien d'invitation (…/?binome=CODE). Le code est rangé pour la durée de
// l'onglet — il faut peut-être d'abord se connecter — puis retiré de la barre
// d'adresse, sinon un rechargement rejouerait l'acceptation. On ouvre les
// Réglages sur « Données & compte », où l'invitation attend.
// Copie de secours hebdomadaire, un peu après le démarrage pour ne rien ralentir.
useEffect(() => {
const t = setTimeout(() => { void maybeAutoBackup(); }, 8000);
return () => clearTimeout(t);
}, []);

// Précharge les écrans chargés à la demande une fois le splash passé, pour
// qu'ils soient en cache même hors ligne (voir SCREEN_LOADERS). Un échec
// (pas de réseau) n'est pas grave : on réessaiera à la prochaine ouverture.
useEffect(() => {
const t = setTimeout(() => {
Object.values(SCREEN_LOADERS).forEach((load) => { load().catch(() => {}); });
}, SPLASH_VISIBLE_MS + 1500);
return () => clearTimeout(t);
}, []);

useEffect(() => {
const code = readInviteCodeFromUrl();
if (!code) return;
setPendingInvite(code);
clearInviteCodeFromUrl();
setSettingsReturnView('home');
setSettingsInitialCategory('donnees');
setView('settings');
}, []);

// ── Splash de démarrage ("PPL" en grand + icône) ────────────────────────
const [splashVisible, setSplashVisible] = useState(true);
const [splashFading, setSplashFading] = useState(false);
// Le brouillon du quiz (prénom, âge, poids) ne sert plus une fois le démarrage terminé,
// y compris quand on l'a sauté en se connectant à son compte.
useEffect(() => {
if (hasCompletedOnboarding) localStorage.removeItem(QUIZ_DRAFT_KEY);
}, [hasCompletedOnboarding]);

const dailyBrief = useDailyBrief(hasCompletedOnboarding);
// Carte du démarrage, tirée une seule fois à l'ouverture (pas à chaque rendu).
// Pas de carte pour un tout nouvel utilisateur : le quiz l'attend.
const [splashStory] = useState(() => {
const st = useWorkoutStore.getState();
return st.hasCompletedOnboarding && !resumedDayId ? buildSplashStory(st.history, st.weightUnit) : null;
});
const splashTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
const clearSplashTimers = () => { splashTimers.current.forEach(clearTimeout); splashTimers.current = []; };
const dismissSplash = useCallback((delay = 0) => {
clearSplashTimers();
splashTimers.current.push(
setTimeout(() => setSplashFading(true), delay),
setTimeout(() => setSplashVisible(false), delay + SPLASH_FADE_MS),
);
}, []);
useEffect(() => {
dismissSplash(resumedDayId ? SPLASH_RESUME_MS : splashStory ? SPLASH_WITH_STORY_MS : SPLASH_VISIBLE_MS);
return clearSplashTimers;
}, [dismissSplash, splashStory, resumedDayId]);

// Nouveautés : après le splash, une seule fois par mise à jour. Un tout
// nouvel utilisateur (quiz pas encore fait) n'a rien à « rattraper » : on
// note simplement que tout est vu.
const [news, setNews] = useState<ChangelogEntry[]>([]);
useEffect(() => {
// Pas de fenêtre par-dessus une séance reprise : ce sera pour la prochaine ouverture.
if (splashVisible || resumedDayId || !CHANGELOG.length) return;
try {
if (!hasCompletedOnboarding) {
localStorage.setItem(NEWS_SEEN_KEY, CHANGELOG[0].id);
return;
}
const seen = localStorage.getItem(NEWS_SEEN_KEY);
if (seen === CHANGELOG[0].id) return;
const idx = seen ? CHANGELOG.findIndex((e) => e.id === seen) : -1;
const unseen = idx === -1 ? CHANGELOG.slice(0, 3) : CHANGELOG.slice(0, idx);
if (seen === null && unseen.length === 0) return;
setNews(unseen.slice(0, 3));
} catch { /* stockage indisponible : pas de nouveautés, tant pis */ }
}, [splashVisible, hasCompletedOnboarding, resumedDayId]);
const closeNews = () => {
try { localStorage.setItem(NEWS_SEEN_KEY, CHANGELOG[0].id); } catch { /* ignoré */ }
setNews([]);
};

useEffect(() => {
const root = document.documentElement;
const apply = () => root.setAttribute('data-theme', theme);
// Premier affichage (aucun thème posé) ou thème inchangé : pas d'animation.
// Un vrai changement part en révélation circulaire depuis le bouton touché.
if (!root.getAttribute('data-theme') || root.getAttribute('data-theme') === theme) { apply(); return; }
revealTheme(apply);
}, [theme]);

// Mode "Système" (Réglages → Apparence) : on suit en direct les
// changements de thème clair/sombre du téléphone tant que themeMode reste
// 'system'. Si l'utilisateur a choisi 'light'/'dark' explicitement, ce listener ne
// touche à rien (setThemeMode a déjà fixé `theme` en dur dans ce cas).
useEffect(() => {
if (themeMode !== 'system' || typeof window === 'undefined' || !window.matchMedia) return;
const mq = window.matchMedia('(prefers-color-scheme: dark)');
const onChange = () => {
// Recalcule et réapplique le thème résolu sans changer themeMode.
const next = mq.matches ? 'dark' : 'light';
if (useWorkoutStore.getState().theme !== next) useWorkoutStore.setState({ theme: next });
};
// Tout de suite aussi : un chargement du cloud peut apporter le thème d'un autre appareil.
onChange();
mq.addEventListener('change', onChange);
document.addEventListener('visibilitychange', onChange);
return () => {
mq.removeEventListener('change', onChange);
document.removeEventListener('visibilitychange', onChange);
};
}, [themeMode, theme]);

useEffect(() => {
const accent = getAccent(accentTheme, customAccentColor);
const root = document.documentElement.style;
root.setProperty('--brand-1', accent.c1);
root.setProperty('--brand-2', accent.c2);
root.setProperty('--brand-1-rgb', accent.rgb1);
// Utilisé par le halo d'ambiance (.screen-ambient dans index.css), qui a besoin
// de la 2e couleur du dégradé en rgb pour pouvoir l'utiliser en rgba().
root.setProperty('--brand-2-rgb', hexToRgbTriplet(accent.c2));
}, [accentTheme, customAccentColor]);

// Noir pur (AMOLED) — ne s'applique visuellement qu'en thème sombre,
// voir les overrides [data-theme="dark"][data-amoled="on"] dans index.css.
useEffect(() => {
document.documentElement.setAttribute('data-amoled', amoledMode ? 'on' : 'off');
}, [amoledMode]);

useEffect(() => {
document.documentElement.setAttribute('data-font-scale', fontScale);
}, [fontScale]);

// Animations réduites (Réglages → Apparence → Effets) : lu par la règle CSS
// [data-motion="reduce"] et par utils/motion.ts.
useEffect(() => {
document.documentElement.setAttribute('data-motion', reduceMotion ? 'reduce' : 'full');
}, [reduceMotion]);

useEffect(() => {
document.documentElement.style.setProperty('--icon-radius', ICON_SHAPE_RADIUS[iconShape]);
}, [iconShape]);

useEffect(() => {
document.documentElement.setAttribute('data-contrast', highContrast ? 'high' : 'normal');
}, [highContrast]);

const handleSelectDay = (dayId: string) => {
const state = useWorkoutStore.getState();
const hasResumableSession = state.session && state.session.dayId === dayId && !state.session.isComplete;
transitionTo(() => {
setSelectedDayId(dayId);
if (hasResumableSession) {
// Séance déjà en cours pour ce jour : on reprend direct, pas besoin
// de repasser par l'écran "Démarrer".
setView('session');
} else {
// Nouvelle séance : on montre d'abord l'aperçu (programme du jour +
// bouton Démarrer), la séance ne démarre qu'après avoir appuyé sur
// Démarrer.
setView('intro');
}
});
};

// L'écran d'aperçu peut renvoyer un plan d'adaptation (temps dispo, forme
// du jour, matériel dispo) : il est transmis tel quel au store, qui bâtit
// la séance réellement faite à partir de là.
const handleStartWorkout = (adaptation: SessionAdaptation | null = null, gymId?: string, passageGym?: GymProfile | null) => {
if (!selectedDayId) return;
const current = useWorkoutStore.getState().session;
if (current && !current.isComplete && current.dayId !== selectedDayId) {
// Une autre séance est en cours : en lancer une nouvelle l'écraserait sans un
// mot (séries validées perdues). On demande d'abord, et on l'abandonne
// proprement (minuteur, notification de repos, écran allumé).
if (!window.confirm('Une autre séance est en cours. La remplacer par celle-ci ? Les séries déjà validées de la séance en cours seront perdues.')) return;
useWorkoutStore.getState().abandonSession();
}
useWorkoutStore.getState().startSession(selectedDayId, adaptation, gymId, passageGym ?? null);
setView('session');
};

// ── Position de défilement ──────────────────────────────────────────────
// Chaque écran est recréé à chaque visite (key={view}) : on retient où on en
// était, et on y retourne quand on revient en arrière.
const screenRef = useRef<HTMLDivElement>(null);
const scrollPositions = useRef<Partial<Record<View, number>>>({});
const restoreScroll = useRef(false);
const rememberScroll = (e: React.UIEvent) => {
const el = e.target as HTMLElement;
// Seulement le défilement principal, pas les petites listes à l'intérieur.
if (el.clientHeight > window.innerHeight * 0.6) scrollPositions.current[view] = el.scrollTop;
};
useLayoutEffect(() => {
const top = restoreScroll.current ? scrollPositions.current[view] : 0;
restoreScroll.current = false;
if (!top) return;
let frame = 0;
let tries = 0;
const apply = () => {
const el = Array.from(screenRef.current?.querySelectorAll<HTMLElement>('div') ?? []).find((d) =>
d.clientHeight > window.innerHeight * 0.6 && d.scrollHeight > d.clientHeight
&& /auto|scroll/.test(getComputedStyle(d).overflowY));
if (el) el.scrollTop = top;
// Un écran chargé à la demande (ou encore en train de se remplir) arrive un peu plus tard.
if ((!el || el.scrollTop < top - 1) && tries++ < 30) frame = requestAnimationFrame(apply);
};
apply();
return () => cancelAnimationFrame(frame);
}, [view]);

const goBackTo = (v: View) => {
restoreScroll.current = true;
setView(v);
};

// Séance libre : pas d'aperçu, il n'y a pas encore d'exercices à montrer.
const handleStartFree = () => {
const state = useWorkoutStore.getState();
const current = state.session;
if (current && !current.isComplete) {
if (isFreeWorkoutId(current.dayId)) { handleSelectDay(current.dayId); return; }
if (!window.confirm('Une autre séance est en cours. La remplacer par une séance libre ? Les séries déjà validées de la séance en cours seront perdues.')) return;
state.abandonSession();
}
setSelectedDayId(useWorkoutStore.getState().startFreeSession());
setView('session');
};

const handleBack = () => {
goBackTo('home');
};

// Bouton rouge de la barre du bas : reprend la séance en cours s'il y en a
// une, sinon ouvre la prochaine séance non faite du cycle (même règle que le
// bloc "Prochaine séance" de l'accueil).
const handleStartFromNav = () => {
const state = useWorkoutStore.getState();
if (state.session && !state.session.isComplete) {
handleSelectDay(state.session.dayId);
return;
}
const program = getProgram(state.activeProgramId, state.customPrograms);
const next = program.workouts.find((w) => !state.cycleDoneIds.includes(w.id)) ?? program.workouts[0];
if (next) handleSelectDay(next.id);
};

const handleOpenDashboard = () => {
setView('dashboard');
};

const handleOpenSettings = (category?: SettingsCategory) => {
setSettingsReturnView(view);
setSettingsInitialCategory(category);
setView('settings');
};

const handleBackFromSettings = () => {
goBackTo(settingsReturnView);
};

// Écran Compte (connexion/inscription) — toujours ouvert depuis les
// Réglages, donc "retour" ramène toujours vers Réglages (pas besoin
// d'un historique de navigation dédié comme pour settingsReturnView).
const handleOpenAccount = () => {
setView('auth');
};

const handleBackFromAccount = () => {
setRecoveryPending(false);
setExpiredLink(false);
// Sinon les Réglages se rouvraient sur « Séance » : on n'y voyait ni le compte ni la synchro.
setSettingsInitialCategory('donnees');
// Pas encore d'accueil (venu du quiz ou d'un lien reçu par e-mail) : on revient au début.
goBackTo(useWorkoutStore.getState().hasCompletedOnboarding ? 'settings' : 'home');
};

// Navigation depuis la barre du bas (liquid glass, activable dans les
// Réglages) — "Réglages" passe par handleOpenSettings pour garder le
// comportement normal du bouton retour de cet écran.
const handleNavigate = (v: NavView) => {
// Déjà dans les Réglages : un 2e appui sur l'onglet ne doit pas faire de
// « Réglages » son propre écran de retour (le bouton retour ne ferait plus rien).
if (v === 'settings') { if (view !== 'settings') handleOpenSettings(); return; }
setView(v);
};

// ── Bouton / geste « retour » du téléphone ──────────────────────────────
const depthOf = (v: View): number => {
if (v === 'home') return 0;
if (v === 'settings') return depthOf(settingsReturnView === 'settings' ? 'home' : settingsReturnView) + 1;
if (v === 'auth') return depthOf('settings') + 1;
return v === 'activite' ? 2 : 1;
};
const backDepth = depthOf(view) + (summaryOpen ? 1 : 0) + (quizOpen ? 1 : 0) + (news.length > 0 ? 1 : 0);
useBackNavigation(backDepth, () => {
if (news.length > 0) closeNews();
else if (quizOpen) setQuizOpen(false);
else if (summaryOpen) setSummaryOpen(false);
else if (view === 'settings') handleBackFromSettings();
else if (view === 'auth') handleBackFromAccount();
else if (view === 'intro' && screenRef.current?.querySelector('[role="dialog"]')) {
  // Fiche d'exercice, « Adapter » ou choix de la salle : le retour ferme la fenêtre,
  // pas tout l'aperçu. Elles se ferment toutes avec Échap, animation comprise.
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
}
else if (view === 'activite') {
  // L'écran sait s'il faut fermer son résumé ou quitter (la sortie est alors gardée).
  if (!runActivityBack()) goBackTo('cardio');
}
else handleBack();
});

// L'intro et le quiz ne doivent cacher ni l'écran Compte (« j'ai déjà un
// compte », nouveau mot de passe), ni la lecture des données après connexion.
const onboardingHeldBack = !quizOpen && !hasCompletedOnboarding
&& (view === 'auth' || sync.status === 'checking' || !!sync.conflict);

let screen;
if (view === 'intro' && selectedDayId) {
screen = <WorkoutIntroScreen dayId={selectedDayId} onBack={handleBack} onStart={handleStartWorkout} />;
} else if (view === 'session' && selectedDayId) {
screen = <SessionScreen dayId={selectedDayId} onBack={handleBack} onOpenSettings={() => handleOpenSettings()} />;
} else if (view === 'dashboard') {
screen = <DashboardScreen onBack={handleBack} />;
} else if (view === 'objectifs') {
screen = <ObjectivesScreen onBack={handleBack} />;
} else if (view === 'historique') {
screen = <HistoryScreen onBack={handleBack} />;
} else if (view === 'cardio') {
screen = <CardioScreen onBack={handleBack} onStartActivity={(m) => { setActivityMode(m); setView('activite'); }} />;
} else if (view === 'activite') {
// Une activité cardio se comporte comme une séance : pas de barre de
// navigation, on en sort par « Terminer » ou par la flèche.
screen = <ActivityScreen mode={activityMode} onBack={() => goBackTo('cardio')} />;
} else if (view === 'catalogue') {
screen = <CatalogueScreen onBack={handleBack} />;
} else if (view === 'exercices') {
screen = <ExercicesScreen onBack={handleBack} />;
} else if (view === 'poids') {
screen = <PoidsScreen onBack={handleBack} />;
} else if (view === 'coach') {
screen = <CoachScreen onBack={handleBack} />;
} else if (view === 'profil') {
screen = <ProfilScreen onBack={handleBack} />;
} else if (view === 'auth') {
screen = <AuthScreen onBack={handleBackFromAccount} initialMode={recoveryPending ? 'reset' : expiredLink ? 'forgot' : undefined} />;
} else if (view === 'settings') {
screen = (
<SettingsScreen
initialCategory={settingsInitialCategory}
onBack={handleBackFromSettings}
onOpenAccount={handleOpenAccount}
onRestartQuiz={() => { setView(settingsReturnView); setQuizOpen(true); }}
syncStatus={sync.status}
lastSyncedAt={sync.lastSyncedAt}
/>
);
} else {
{
  // Réglages → Personnalisation → Style de l'interface.
  const Home = uiStyle === 'classique' ? HomeScreenClassic : HomeScreen;
  screen = <Home onOpenSummary={() => setSummaryOpen(true)} onSelectDay={handleSelectDay} onStartFree={handleStartFree} onOpenDashboard={handleOpenDashboard} onOpenSettings={() => handleOpenSettings()} onOpenSettingsCategory={handleOpenSettings} dailyBrief={dailyBrief} onOpenCoach={() => handleNavigate('coach')} />;
}
}

// La barre ne s'affiche jamais pendant une séance (intro/session) — même
// activée dans les Réglages, elle distrairait pendant l'entraînement.
const NAV_VIEWS: View[] = ['home', 'objectifs', 'historique', 'cardio', 'exercices', 'catalogue', 'poids', 'dashboard', 'coach', 'profil', 'settings'];
const showNavBar = navBarEnabled && NAV_VIEWS.includes(view);
const activeNavTab: NavView = (NAV_VIEWS.includes(view) ? view : 'home') as NavView;
// Barre du haut (Ruban / Sommaire) : elle remplace la capsule du bas. Les écrans se
// décalent de sa hauteur (46 px + 12 px d'air) pour que leur titre ne passe pas dessous.
const topNavVariant = showNavBar && navBarPosition !== 'bottom' ? navBarPosition : null;

// Classe de transition d'écran : en mode Ultra animations, on pioche parmi
// plusieurs styles réglables (Réglages → Personnalisation) au lieu du seul
// rebond historique.
const transitionClass = !ultraAnimationsEnabled
? 'fade-in'
: ultraTransitionStyle === 'slide'
? 'ultra-slide-in'
: ultraTransitionStyle === 'zoom'
? 'ultra-zoom-in'
: ultraTransitionStyle === 'flip'
? 'ultra-flip-in'
: 'ultra-fade-in';

return (
<>
<DotEngine />
<div key={view} ref={screenRef} onScrollCapture={rememberScroll} className={transitionClass} style={{ height: '100%', paddingTop: topNavVariant ? 58 : undefined }}>
<ErrorBoundary onHome={view === 'home' ? undefined : () => setView('home')}>
<Suspense fallback={<div className="screen-loading" role="status" aria-label="Chargement" />}>{screen}</Suspense>
</ErrorBoundary>
</div>
{topNavVariant && (
<TopNav
variant={topNavVariant}
active={activeNavTab}
onNavigate={handleNavigate}
onStartSession={handleStartFromNav}
hasSessionInProgress={!!session && !session.isComplete}
/>
)}
{showNavBar && !topNavVariant && (
<NavBar
active={activeNavTab}
onNavigate={handleNavigate}
onStartSession={handleStartFromNav}
hasSessionInProgress={!!session && !session.isComplete}
/>
)}
{summaryOpen && (
<DailySummarySheet firstName={trainingProfile?.firstName} state={dailyBrief} onClose={() => setSummaryOpen(false)} />
)}
{splashVisible && (
<SplashScreen
fadingOut={splashFading}
firstName={trainingProfile?.firstName}
story={splashStory}
onExpand={clearSplashTimers}
onSkip={() => dismissSplash(0)}
/>
)}
{!splashVisible && !quizOpen && !introSeen && !resumedDayId && view !== 'auth' && (
<OnboardingIntro start={!splashVisible} replay={hasCompletedOnboarding} onDone={closeIntro} />
)}
{(!hasCompletedOnboarding || quizOpen) && !onboardingHeldBack && (
<OnboardingQuiz
initialProfile={trainingProfile}
canDismiss={quizOpen}
onClose={() => setQuizOpen(false)}
onHaveAccount={isSupabaseConfigured ? () => setView('auth') : undefined}
/>
)}
{news.length > 0 && <WhatsNewSheet entries={news} onClose={closeNews} />}
<StorageBanner />
{expiredLink && view === 'auth' && (
<div role="alert" style={linkBanner}>
Ce lien a expiré ou a déjà servi. Redemandes-en un.
</div>
)}
{sync.conflict && (
<SyncConflictModal
remoteUpdatedAt={sync.conflict.remoteUpdatedAt}
onUseCloud={sync.resolveUseCloud}
onUseDevice={sync.resolveUseDevice}
onMerge={sync.resolveMerge}
/>
)}
</>
);
}

const linkBanner: React.CSSProperties = {
position: 'fixed', left: 10, right: 10, bottom: 'max(16px, env(safe-area-inset-bottom))', zIndex: 900,
maxWidth: 460, margin: '0 auto', padding: '12px 14px', borderRadius: 14, textAlign: 'center',
background: 'var(--bg-card)', color: 'var(--text-primary)', border: '1px solid #e03030', fontSize: 13,
};

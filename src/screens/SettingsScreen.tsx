import React, { useState, useRef, useEffect } from 'react';
import { DataIcon } from '../components/DataIcon';
import { useWorkoutStore } from '../store/workoutStore';
import { ACCENT_PRESETS, GYM_PRESETS } from '../data/accents';
import { HOME_SECTION_META } from '../data/homeSectionMeta';
import { ICON_SHAPE_RADIUS, ICON_SHAPE_LABEL, ICON_SIZE_LABEL } from '../data/iconPrefs';
import type { IconShape, IconSize } from '../data/iconPrefs';
import { WORKOUTS } from '../data/workouts';
import { getAllPrograms } from '../data/programs';
import { parseImportedFile, parseExcelWorkbook } from '../utils/importParser';
import type { ImportResult } from '../utils/importParser';
import { buildHistoryImport, detectHistorySource, SOURCE_LABEL } from '../utils/historyImport';
import { historyToCsv } from '../utils/historyExport';
import { saveBackup, listBackups, restoreBackup, markExported, getLastExportAt, type BackupMeta } from '../lib/localBackups';
import { useAuth } from '../hooks/useAuth';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import type { SyncStatus } from '../hooks/useCloudSync';
import { CARDIO_TYPE_LABELS } from '../store/workoutStore';
import { motionSensorSupported, requestMotionPermission } from '../hooks/useShakeToValidate';
import { GymsSettings } from '../components/GymsSettings';
import { BinomeSettings } from '../components/BinomeSettings';
import type { CardioActivityType, NavTabKey } from '../data/types';
import type { VoiceVerbosity } from '../store/workoutStore';
import { isVoiceSupported, primeVoice, speak, stopVoice } from '../utils/voiceCoach';
import { IconActivity, IconArrowRight, IconBarChart, IconBook, IconBounce, IconCalendar, IconCheck, IconClose, IconDownload, IconDumbbell, IconFireworks, IconHome, IconMonitor, IconMoon, IconPalette, IconPartyPopper, IconRefreshCw, IconRotateCcw, IconSave, IconScale, IconSearch, IconSparkles, IconSun, IconTable, IconTarget, IconUpload, IconUser } from '../components/Icons';
import { useScreenClass } from '../hooks/useScreenClass';
import { LiquidPill } from '../components/LiquidPill';
import { SyncStatusIcon } from '../components/SyncStatusIcon';
import { DotSettings } from '../components/DotSettings';
import { LANGUAGES, dateLocale, t, useLangStore, type LangPref } from '../i18n';

const CARDIO_TYPES: CardioActivityType[] = ['velo', 'marche', 'course', 'autre'];

const VAPID_PUBLIC_KEY = 'BJoSxXQJwt-i1AhuIBtDocpTSPQXj7NVsNV0104CLSqX9Uj2IP_-up_cFb6StENbdJJd4pCFZ3Wx5UspZFprQH0';

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

// Métadonnées d'affichage des onglets de la barre de navigation — même liste
// que TABS dans NavBar.tsx (sans "Réglages", qui reste toujours affiché et
// n'a donc pas besoin d'interrupteur).
const NAV_TAB_META: { id: NavTabKey; label: string; Icon: React.FC<{ size?: number; color?: string }> }[] = [
{ id: 'home', label: 'Accueil', Icon: IconHome },
{ id: 'objectifs', label: 'Objectifs', Icon: IconTarget },
{ id: 'historique', label: 'Historique', Icon: IconCalendar },
{ id: 'cardio', label: 'Cardio', Icon: IconActivity },
{ id: 'exercices', label: 'Exercices', Icon: IconDumbbell },
{ id: 'catalogue', label: 'Catalogue', Icon: IconBook },
{ id: 'poids', label: 'Poids', Icon: IconScale },
{ id: 'dashboard', label: 'Stats', Icon: IconBarChart },
{ id: 'coach', label: 'Coach', Icon: IconSparkles },
{ id: 'profil', label: 'Profil', Icon: IconUser },
{ id: 'tableur', label: 'Tableur', Icon: IconTable },
];

const formatRest = (seconds: number): string => {
const m = Math.floor(seconds / 60);
const s = seconds % 60;
return `${m}:${s.toString().padStart(2, '0')}`;
};

interface SettingsScreenProps {
onBack: () => void;
onOpenAccount: () => void;
/** Relance le quiz de démarrage (voir components/OnboardingQuiz.tsx). */
onRestartQuiz: () => void;
syncStatus?: SyncStatus;
lastSyncedAt?: number | null;
/** Catégorie ouverte à l'arrivée — un lien d'invitation binôme doit atterrir
 *  sur « Données & compte », pas sur « Séance ». */
initialCategory?: CategoryId;
}

const FONT_SCALES: { id: 'sm' | 'md' | 'lg'; label: string; preview: number }[] = [
{ id: 'sm', label: 'Petit', preview: 12 },
{ id: 'md', label: 'Normal', preview: 15 },
{ id: 'lg', label: 'Grand', preview: 18 },
];

const ICON_SHAPES: IconShape[] = ['square', 'rounded', 'circle'];
const ICON_SIZES: IconSize[] = ['sm', 'md', 'lg'];

// Sélecteur Système/Clair/Sombre (Réglages → Apparence), inspiré de la
// pilule compacte du menu de réglages de Claude.ai.
const THEME_MODES: { id: 'system' | 'light' | 'dark'; label: string; Icon: React.FC<{ size?: number; color?: string }> }[] = [
{ id: 'system', label: 'Système', Icon: IconMonitor },
{ id: 'light', label: 'Clair', Icon: IconSun },
{ id: 'dark', label: 'Sombre', Icon: IconMoon },
];

const REST_OPTIONS: { seconds: number; label: string }[] = [
{ seconds: 60, label: '1:00' },
{ seconds: 90, label: '1:30' },
{ seconds: 120, label: '2:00' },
{ seconds: 180, label: '3:00' },
{ seconds: 240, label: '4:00' },
];

const WEIGHT_UNIT_OPTIONS: { id: 'kg' | 'lbs'; label: string }[] = [
{ id: 'kg', label: 'Kilogrammes (kg)' },
{ id: 'lbs', label: 'Livres (lbs)' },
];

const WEIGHT_TOGGLE_STYLE_OPTIONS: { id: 'toast' | 'menu'; label: string }[] = [
{ id: 'toast', label: 'Bascule rapide' },
{ id: 'menu', label: 'Menu déroulant' },
];

const BEEP_TONES: { id: 'doux' | 'classique' | 'urgent' | 'melodique' | 'cloche'; label: string }[] = [
{ id: 'doux', label: 'Doux' },
{ id: 'classique', label: 'Classique' },
{ id: 'urgent', label: 'Urgent' },
{ id: 'melodique', label: 'Mélodique' },
{ id: 'cloche', label: 'Cloche' },
];

// Déplacé dans data/homeSectionMeta.ts pour être partagé avec l'accueil
// (mode édition + sélecteur "+ Ajouter un widget"), qui a besoin des mêmes
// libellés sans dupliquer cette liste à deux endroits.
const SECTION_META = HOME_SECTION_META;

// Catégories de la page Réglages — volontairement peu nombreuses et
// regroupées par usage plutôt que par type technique (avant : 9 catégories
// assez techniques ; maintenant 4, groupées comme un utilisateur y penserait :
// "tout ce qui touche à une séance", "tout ce qui touche à l'apparence", etc.)
// pour que la page reste simple à parcourir malgré le nombre de réglages.
type CategoryId = 'seance' | 'apparence' | 'objectifs' | 'donnees';
/** Exporté pour qu'App puisse ouvrir les Réglages directement sur une catégorie. */
export type SettingsCategory = CategoryId;

const CATEGORY_META: Record<CategoryId, { label: string; Icon: React.FC<{ size?: number; color?: string }>; desc: string }> = {
seance: { label: 'Séance', Icon: IconDumbbell, desc: 'Programme, repos, minuteur, muscles sollicités.' },
apparence: { label: 'Apparence', Icon: IconPalette, desc: 'Couleurs, thème, texte, icônes, navigation, animations, accueil.' },
objectifs: { label: 'Objectifs & calories', Icon: IconTarget, desc: 'Badges, calories, objectif hebdo, cardio.' },
donnees: { label: 'Données & compte', Icon: IconSave, desc: 'Export, import, sauvegarde, synchronisation, quiz de démarrage.' },
};

// Noms des styles d'interface, pour le résumé de la catégorie Apparence.
const UI_STYLE_LABELS: Record<string, string> = { nouveau: 'Nouveau', classique: 'Classique', sport: 'Sport pro', epure: 'Épuré' };

const CATEGORY_ORDER: CategoryId[] = ['seance', 'apparence', 'objectifs', 'donnees'];

// Mots-clés utilisés par la recherche (barre en haut des Réglages) pour
// retrouver une catégorie à partir d'un mot qui n'apparaît pas forcément
// dans son nom affiché (ex: "repos" → Séance, "couleur" → Apparence). Pas
// besoin d'être exhaustif : l'objectif est de retomber sur la bonne
// catégorie pour les mots que Léo taperait naturellement.
const CATEGORY_KEYWORDS: Record<CategoryId, string[]> = {
seance: [
'programme', 'entrainement', 'repos', 'minuteur', 'temps', 'chrono', 'bip', 'son', 'volume',
'vibration', 'haptique', 'muscle', 'muscles sollicites', 'schema corps', 'exercice', 'serie',
],
apparence: [
'couleur', 'accent', 'theme', 'sombre', 'clair', 'amoled', 'noir', 'texte', 'police', 'taille',
'icone', 'forme', 'contraste', 'accessibilite', 'lisibilite', 'navigation', 'barre', 'onglet',
'accueil', 'ecran d accueil', 'bloc', 'ordre', 'animation', 'ultra', 'confetti', 'feu artifice',
'etincelle', 'transition', 'rebond', 'glissement', 'zoom', 'rotation', 'salle de sport', 'gym',
],
objectifs: [
'badge', 'recompense', 'calorie', 'kcal', 'objectif', 'hebdo', 'semaine', 'cardio', 'velo',
'marche', 'course',
],
donnees: [
'export', 'import', 'sauvegarde', 'backup', 'fichier', 'excel', 'csv', 'json', 'compte',
'connexion', 'inscription', 'synchro', 'synchronisation', 'cloud', 'appareil', 'deconnexion',
'quiz', 'demarrage', 'questionnaire', 'profil', 'niveau', 'blessure',
],
};

// Libellé + couleur affichés dans la catégorie Compte, selon l'état de la
// synchro en cours (voir hooks/useCloudSync.ts pour la logique).
const SYNC_STATUS_META: Record<SyncStatus, { label: string; color: string }> = {
idle: { label: '', color: 'var(--text-dim)' },
checking: { label: 'Vérification...', color: 'var(--text-dim)' },
conflict: { label: 'Choix à faire...', color: '#f5a623' },
syncing: { label: 'Synchro en cours...', color: 'var(--text-dim)' },
synced: { label: 'Synchronisé', color: '#4CAF50' },
error: { label: 'Erreur de synchro — nouvelle tentative au prochain changement', color: '#e03030' },
};

const formatSyncTime = (ts: number | null | undefined): string | null => {
if (!ts) return null;
const diffSec = Math.round((Date.now() - ts) / 1000);
if (diffSec < 10) return t("à l'instant");
if (diffSec < 60) return t('il y a {n}s', { n: diffSec });
const diffMin = Math.round(diffSec / 60);
if (diffMin < 60) return t('il y a {n} min', { n: diffMin });
return new Date(ts).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });
};

export const SettingsScreen: React.FC<SettingsScreenProps> = ({ initialCategory, onBack, onOpenAccount, onRestartQuiz, syncStatus, lastSyncedAt }) => {
const screenClass = useScreenClass();
const { user, loading: authLoading } = useAuth();
const handleSignOut = () => { supabase?.auth.signOut(); };
const accentTheme = useWorkoutStore((s) => s.accentTheme);
const setAccentTheme = useWorkoutStore((s) => s.setAccentTheme);
const customAccentColor = useWorkoutStore((s) => s.customAccentColor);
const setCustomAccentColor = useWorkoutStore((s) => s.setCustomAccentColor);
const amoledMode = useWorkoutStore((s) => s.amoledMode);
const setAmoledMode = useWorkoutStore((s) => s.setAmoledMode);
const theme = useWorkoutStore((s) => s.theme);
const themeMode = useWorkoutStore((s) => s.themeMode);
const langPref = useLangStore((s) => s.pref);
const setLangPref = useLangStore((s) => s.setPref);
const setThemeMode = useWorkoutStore((s) => s.setThemeMode);
const fontScale = useWorkoutStore((s) => s.fontScale);
const setFontScale = useWorkoutStore((s) => s.setFontScale);
const homeSections = useWorkoutStore((s) => s.homeSections);
const setHomeSectionVisible = useWorkoutStore((s) => s.setHomeSectionVisible);
const homeSectionOrder = useWorkoutStore((s) => s.homeSectionOrder);
const moveHomeSection = useWorkoutStore((s) => s.moveHomeSection);
const homeSectionColors = useWorkoutStore((s) => s.homeSectionColors);
const setHomeSectionColor = useWorkoutStore((s) => s.setHomeSectionColor);
const iconShape = useWorkoutStore((s) => s.iconShape);
const setIconShape = useWorkoutStore((s) => s.setIconShape);
const iconSize = useWorkoutStore((s) => s.iconSize);
const setIconSize = useWorkoutStore((s) => s.setIconSize);
const defaultRestSeconds = useWorkoutStore((s) => s.defaultRestSeconds);
const setDefaultRestSeconds = useWorkoutStore((s) => s.setDefaultRestSeconds);
const weightUnit = useWorkoutStore((s) => s.weightUnit);
const importHistory = useWorkoutStore((s) => s.importHistory);
const history = useWorkoutStore((s) => s.history);
const setWeightUnit = useWorkoutStore((s) => s.setWeightUnit);
const weightUnitToggleStyle = useWorkoutStore((s) => s.weightUnitToggleStyle);
const setWeightUnitToggleStyle = useWorkoutStore((s) => s.setWeightUnitToggleStyle);
const customRestSeconds = useWorkoutStore((s) => s.customRestSeconds);
const saveCustomRest = useWorkoutStore((s) => s.saveCustomRest);
const clearCustomRest = useWorkoutStore((s) => s.clearCustomRest);
const highContrast = useWorkoutStore((s) => s.highContrast);
const setHighContrast = useWorkoutStore((s) => s.setHighContrast);
const beepEnabled = useWorkoutStore((s) => s.beepEnabled);
const setBeepEnabled = useWorkoutStore((s) => s.setBeepEnabled);
const beepTone = useWorkoutStore((s) => s.beepTone);
const setBeepTone = useWorkoutStore((s) => s.setBeepTone);
const beepVolume = useWorkoutStore((s) => s.beepVolume);
const setBeepVolume = useWorkoutStore((s) => s.setBeepVolume);
const testBeep = useWorkoutStore((s) => s.testBeep);
const hapticsEnabled = useWorkoutStore((s) => s.hapticsEnabled);
const setHapticsEnabled = useWorkoutStore((s) => s.setHapticsEnabled);
const ultraAnimationsEnabled = useWorkoutStore((s) => s.ultraAnimationsEnabled);
const setUltraAnimationsEnabled = useWorkoutStore((s) => s.setUltraAnimationsEnabled);
const reduceMotion = useWorkoutStore((s) => s.reduceMotion);
const setReduceMotion = useWorkoutStore((s) => s.setReduceMotion);
const uiStyle = useWorkoutStore((s) => s.uiStyle);
const setUiStyle = useWorkoutStore((s) => s.setUiStyle);
const scrollTilt = useWorkoutStore((s) => s.scrollTilt);
const setScrollTilt = useWorkoutStore((s) => s.setScrollTilt);
const ultraAnimationStyle = useWorkoutStore((s) => s.ultraAnimationStyle);
const setUltraAnimationStyle = useWorkoutStore((s) => s.setUltraAnimationStyle);
const ultraTransitionStyle = useWorkoutStore((s) => s.ultraTransitionStyle);
const setUltraTransitionStyle = useWorkoutStore((s) => s.setUltraTransitionStyle);
const caloriesPerHour = useWorkoutStore((s) => s.caloriesPerHour);
const setCaloriesPerHour = useWorkoutStore((s) => s.setCaloriesPerHour);
const bodyDiagramEnabled = useWorkoutStore((s) => s.bodyDiagramEnabled);
const setBodyDiagramEnabled = useWorkoutStore((s) => s.setBodyDiagramEnabled);
const cardioKcalPerHour = useWorkoutStore((s) => s.cardioKcalPerHour);
const setCardioKcalPerHour = useWorkoutStore((s) => s.setCardioKcalPerHour);
const weeklySessionGoal = useWorkoutStore((s) => s.weeklySessionGoal);
const setWeeklySessionGoal = useWorkoutStore((s) => s.setWeeklySessionGoal);
const navBarEnabled = useWorkoutStore((s) => s.navBarEnabled);
const setNavBarEnabled = useWorkoutStore((s) => s.setNavBarEnabled);
const navBarPosition = useWorkoutStore((s) => s.navBarPosition);
const setNavBarPosition = useWorkoutStore((s) => s.setNavBarPosition);
const navBarTabsEnabled = useWorkoutStore((s) => s.navBarTabsEnabled);
const setNavBarTabEnabled = useWorkoutStore((s) => s.setNavBarTabEnabled);
const navBarPinned = useWorkoutStore((s) => s.navBarPinned);
const shakeToValidateEnabled = useWorkoutStore((s) => s.shakeToValidateEnabled);
const setShakeToValidateEnabled = useWorkoutStore((s) => s.setShakeToValidateEnabled);
const [shakeError, setShakeError] = useState<string | null>(null);
const setNavBarTabPinned = useWorkoutStore((s) => s.setNavBarTabPinned);
const activeProgramId = useWorkoutStore((s) => s.activeProgramId);
const setActiveProgram = useWorkoutStore((s) => s.setActiveProgram);
const customPrograms = useWorkoutStore((s) => s.customPrograms);
const addCustomProgram = useWorkoutStore((s) => s.addCustomProgram);
const removeCustomProgram = useWorkoutStore((s) => s.removeCustomProgram);
const badgesEnabled = useWorkoutStore((s) => s.badgesEnabled);
const setBadgesEnabled = useWorkoutStore((s) => s.setBadgesEnabled);
const voiceCoachEnabled = useWorkoutStore((s) => s.voiceCoachEnabled);
const setVoiceCoachEnabled = useWorkoutStore((s) => s.setVoiceCoachEnabled);
const voiceRate = useWorkoutStore((s) => s.voiceRate);
const setVoiceRate = useWorkoutStore((s) => s.setVoiceRate);
const voiceVerbosity = useWorkoutStore((s) => s.voiceVerbosity);
const setVoiceVerbosity = useWorkoutStore((s) => s.setVoiceVerbosity);
// Mode simplifié (choisi au premier lancement, modifiable ici) : masque les
// réglages de personnalisation cosmétique (couleurs, icônes, animations,
// barre de menus, accueil) pour ne garder que l'essentiel. Voir App.tsx /
// OnboardingModal.tsx pour l'écran de premier lancement, et
// store/workoutStore.ts pour la persistance.
const simplicityMode = useWorkoutStore((s) => s.simplicityMode);
const setSimplicityMode = useWorkoutStore((s) => s.setSimplicityMode);
const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});
const toggleDay = (id: string) => setExpandedDays((d) => ({ ...d, [id]: !d[id] }));
const importInputRef = useRef<HTMLInputElement>(null);
const [importMsg, setImportMsg] = useState<string | null>(null);
const [backups, setBackups] = useState<BackupMeta[]>([]);
const [lastExportAt, setLastExportAt] = useState<number | null>(() => getLastExportAt());
useEffect(() => { void listBackups().then(setBackups); }, []);
const [pushStatus, setPushStatus] = useState<'idle' | 'requesting' | 'enabled' | 'denied' | 'unsupported' | 'error'>('idle');
const enablePushNotifications = async () => {
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    setPushStatus('unsupported');
    return;
  }
  if (!user || !supabase) {
    setPushStatus('error');
    return;
  }
  setPushStatus('requesting');
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      setPushStatus('denied');
      return;
    }
    // `ready` ne se résout jamais si l'enregistrement du service worker a
    // échoué : sans délai, le bouton resterait sur « Activation... » pour de bon.
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('sw-timeout')), 10_000)),
    ]);
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    }
    const json = subscription.toJSON();
    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: user.id,
        endpoint: json.endpoint,
        p256dh: json.keys ? json.keys.p256dh : undefined,
        auth: json.keys ? json.keys.auth : undefined,
      },
      { onConflict: 'endpoint' }
    );
    if (error) {
      setPushStatus('error');
      return;
    }
    setPushStatus('enabled');
  } catch (err) {
    setPushStatus('error');
  }
};
const allPrograms = getAllPrograms(customPrograms);

// Chaque catégorie est ouverte par défaut ; l'état ne stocke que celles
// que l'utilisateur a explicitement repliées.
const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
const toggleCategory = (id: CategoryId) =>
setCollapsedCategories((c) => ({ ...c, [id]: !c[id] }));

// Recherche dans les Réglages — filtre les catégories affichées plutôt
// que chaque réglage un par un (plus simple et fiable vu le nombre de
// réglages), et force l'ouverture d'une catégorie qui correspond, quel
// que soit son état plié/déplié.
const normalizeSearch = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const [settingsQuery, setSettingsQuery] = useState('');
const normalizedQuery = normalizeSearch(settingsQuery.trim());
const categoryMatchesQuery = (id: CategoryId) => {
if (!normalizedQuery) return true;
const meta = CATEGORY_META[id];
const haystack = normalizeSearch([meta.label, meta.desc, t(meta.label), t(meta.desc), ...CATEGORY_KEYWORDS[id]].join(' '));
return haystack.includes(normalizedQuery);
};
const visibleCategoryCount = CATEGORY_ORDER.filter(categoryMatchesQuery).length;

// Navigation rapide entre catégories (demande de Léo) : sur écran large/
// horizontal (tablette, ordi navigateur), une vraie barre latérale à
// gauche liste les 4 catégories et fait défiler jusqu'à la bonne section.
// Sur téléphone (écran étroit/vertical), on remplace le scroll par des
// onglets horizontaux qui n'affichent qu'une seule catégorie à la fois
// (plus besoin de scroller pour la trouver).
const [isLandscape, setIsLandscape] = useState(
() => typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(orientation: landscape)').matches : false
);
useEffect(() => {
if (typeof window === 'undefined' || !window.matchMedia) return;
const mq = window.matchMedia('(orientation: landscape)');
const onChange = () => setIsLandscape(mq.matches);
mq.addEventListener('change', onChange);
return () => mq.removeEventListener('change', onChange);
}, []);
const [activeTab, setActiveTab] = useState<CategoryId>(initialCategory ?? 'seance');
const categoryRefs = useRef<Record<CategoryId, HTMLDivElement | null>>({
seance: null, apparence: null, objectifs: null, donnees: null,
});
// Un clic sur la barre latérale (mode paysage) : on s'assure que la
// catégorie est dépliée puis on scrolle doucement jusqu'à elle.
const handleSidebarJump = (id: CategoryId) => {
setCollapsedCategories((c) => ({ ...c, [id]: false }));
requestAnimationFrame(() => {
categoryRefs.current[id]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
};
// En paysage toutes les catégories sont affichées : l'onglet ne suffit pas,
// il faut déplier et faire défiler jusqu'à la catégorie demandée.
useEffect(() => {
if (initialCategory && isLandscape) handleSidebarJump(initialCategory);
// eslint-disable-next-line react-hooks/exhaustive-deps
}, []);
// Une catégorie s'affiche si : elle correspond à la recherche, ET (on est
// en paysage — tout reste visible, la sidebar sert juste à naviguer — OU
// en recherche active — OU c'est l'onglet actif en mode portrait/onglets).
const shouldShowCategory = (id: CategoryId) => {
if (!categoryMatchesQuery(id)) return false;
if (normalizedQuery !== '') return true;
if (isLandscape) return true;
return activeTab === id;
};
// Le corps d'une catégorie est visible si : recherche active, OU mode
// portrait/onglets (la catégorie affichée est toujours dépliée, l'onglet
// fait déjà office de sélection), OU non repliée manuellement en paysage.
const isBodyVisible = (id: CategoryId) => {
if (normalizedQuery !== '') return true;
if (!isLandscape) return true;
return !collapsedCategories[id];
};

// Télécharge tout le contenu du store (séances, historique, réglages…)
// dans un fichier JSON, pour pouvoir le garder au chaud ou le remettre
// sur un autre téléphone.
const handleExport = () => {
const raw = localStorage.getItem('ppl-tracker-store');
if (!raw) return;
const blob = new Blob([raw], { type: 'application/json' });
const url = URL.createObjectURL(blob);
const a = document.createElement('a');
a.href = url;
a.download = `ppl-tracker-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`;
document.body.appendChild(a);
a.click();
document.body.removeChild(a);
// Libérer l'URL tout de suite peut annuler le téléchargement (Safari) : on attend un peu.
setTimeout(() => URL.revokeObjectURL(url), 4000);
markExported();
setLastExportAt(Date.now());
};

// Historique en CSV (colonnes de Strong) : lisible par un tableur et par les
// autres apps de musculation, et réimportable tel quel ici.
const handleExportCsv = () => {
if (history.length === 0) { setImportMsg(t('Rien à exporter : aucune séance dans ton historique.')); return; }
const blob = new Blob(['\uFEFF' + historyToCsv(history)], { type: 'text/csv;charset=utf-8' });
const url = URL.createObjectURL(blob);
const a = document.createElement('a');
a.href = url;
a.download = `ppl-tracker-historique-${new Date().toISOString().slice(0, 10)}.csv`;
document.body.appendChild(a);
a.click();
document.body.removeChild(a);
setTimeout(() => URL.revokeObjectURL(url), 4000);
markExported();
setLastExportAt(Date.now());
};

// Export CSV de Strong, Hevy ou Fitbod (ou de PPL Tracker) : on reprend les
// séances déjà faites. Rien n'est remplacé, et réimporter le même fichier
// n'ajoute pas de doublons.
const finishHistoryImport = (text: string, filename: string) => {
const result = buildHistoryImport(text, { assumedUnit: weightUnit });
if ('error' in result) { setImportMsg(t('Import impossible — {e}', { e: result.error })); return; }
const fmt = (ts: number) => new Date(ts).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
const unitLine = result.unitKnown
? ''
: '\n\n' + t("{src} n'indique pas l'unité dans son export : les poids sont lus en {u} (ton réglage actuel). Si ce n'est pas le bon, annule et change l'unité dans Réglages → Séance.", { src: SOURCE_LABEL[result.source], u: t(weightUnit === 'kg' ? 'kilos' : 'livres') });
const warmupLine = result.warmupsSkipped ? '\n' + t("{n} série(s) d'échauffement ignorée(s).", { n: result.warmupsSkipped }) : '';
const ok = window.confirm(
t('{src} — {n} séance(s), {sets} série(s), du {a} au {b} (fichier "{f}").', { src: SOURCE_LABEL[result.source], n: result.entries.length, sets: result.setsImported, a: fmt(result.firstDate), b: fmt(result.lastDate), f: filename }) + warmupLine + unitLine + '\n\n' + t('Ajouter ces séances à ton historique ? Tes données actuelles ne sont pas touchées.')
);
if (!ok) return;
const r = importHistory(result.program, result.entries);
setTimeout(() => { void listBackups().then(setBackups); }, 800);
const parts = [t('{n} séance(s) ajoutée(s) depuis {src}', { n: r.added, src: SOURCE_LABEL[result.source] })];
if (r.duplicates) parts.push(t('{n} déjà présente(s)', { n: r.duplicates }));
if (r.dropped) parts.push(t("{n} plus ancienne(s) non gardée(s) (l'historique est limité aux 1 500 dernières séances)", { n: r.dropped }));
setImportMsg(parts.join(' · ') + '.');
};

const daysAgo = (ts: number) => Math.floor((Date.now() - ts) / 86400000);
const agoLabel = (ts: number) => { const d = daysAgo(ts); return d <= 0 ? t("aujourd'hui") : d === 1 ? t('hier') : t('il y a {n} jours', { n: d }); };
const exportStale = history.length > 0 && (lastExportAt === null || daysAgo(lastExportAt) >= 30);

const handleRestoreBackup = async (b: BackupMeta) => {
const when = new Date(b.savedAt).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
if (!window.confirm(t('Revenir à la copie du {w} ({n} séance(s)) ? Ce qui est enregistré maintenant sera lui aussi gardé en copie, tu pourras y revenir.', { w: when, n: b.sessions }))) return;
const ok = await restoreBackup(b.id);
if (!ok) setImportMsg(t("Impossible de restaurer cette copie de secours."));
};

// Traite le résultat du parseur (texte, CSV, JSON ou Excel) une fois
// obtenu — proposition de restauration pour une sauvegarde PPL Tracker,
// ou proposition d'ajout d'un nouveau programme sans toucher aux
// programmes existants.
const finishImport = (result: ImportResult, rawText: string | null, filename: string) => {
if (result.isBackupFile) {
if (!rawText) {
setImportMsg(t('Sauvegarde détectée mais illisible — réessaie.'));
return;
}
const ok = window.confirm(
t("Ce fichier est une sauvegarde PPL Tracker. L'importer va remplacer toutes tes données actuelles (séances, historique, réglages...) par celles du fichier. Continuer ?")
);
if (!ok) return;
// Copie de l'état actuel avant de l'écraser : la restauration reste réversible.
void saveBackup('safety', 'Avant restauration d\'une sauvegarde').then(() => {
localStorage.setItem('ppl-tracker-store', rawText);
window.location.reload();
});
return;
}

if (!result.program) {
setImportMsg(t('Import impossible — {e}', { e: result.warnings[0] ?? t('aucune séance reconnue dans ce fichier.') }));
return;
}

const warningLine = result.warnings.length ? ` (${result.warnings.join(' ')})` : '';
const ok = window.confirm(
t('{d} jour(s) et {e} exercice(s) détectés dans "{f}".', { d: result.daysDetected, e: result.exercisesDetected, f: filename }) + '\n' +
t("Ça va créer le programme \"{p}\", sélectionnable dans Programme d'entraînement — sans toucher aux programmes existants.", { p: result.program.name }) + warningLine + '\n\n' +
t('Ajouter ce programme ?')
);
if (!ok) return;
addCustomProgram(result.program);
setImportMsg(t('"{p}" ajouté ({d} jour(s), {e} exercice(s)). Choisis-le dans "Programme d\'entraînement" ci-dessus.', { p: result.program.name, d: result.daysDetected, e: result.exercisesDetected }));
};

// Import "intelligent" : accepte n'importe quel format (Excel, CSV, JSON,
// texte). D'abord on vérifie si c'est une vraie sauvegarde PPL Tracker
// (JSON avec "state") → restauration complète comme avant. Sinon on
// tente d'en extraire un programme — voir importParser.ts, pas une
// vraie IA, un parseur à base de règles qui remonte des avertissements
// honnêtes plutôt que d'inventer des données.
const handleImportFile = (file: File) => {
const lower = file.name.toLowerCase();
if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
setImportMsg(t('Les fichiers PDF ne sont pas pris en charge — exporte ton programme en CSV, Excel ou JSON puis réessaie.'));
return;
}
if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
setImportMsg(t('Lecture du fichier Excel...'));
parseExcelWorkbook(file)
.then((result) => finishImport(result, null, file.name))
.catch(() => setImportMsg(t("Import impossible — le fichier Excel n'a pas pu être lu.")));
return;
}
const reader = new FileReader();
reader.onload = () => {
try {
const text = String(reader.result ?? '');
if (detectHistorySource(text)) { finishHistoryImport(text, file.name); return; }
const result = parseImportedFile(file.name, text);
finishImport(result, text, file.name);
} catch {
setImportMsg(t("Import impossible — ce fichier n'a pas pu être analysé."));
}
};
reader.onerror = () => setImportMsg(t("Import impossible — le fichier n'a pas pu être lu."));
reader.readAsText(file);
};

// Ce que contient chaque catégorie, en valeurs actuelles plutôt qu'en
// description générique : on voit son programme et son temps de repos sans
// avoir à ouvrir la catégorie.
const formatRest = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
const accentLabel = [...ACCENT_PRESETS, ...GYM_PRESETS].find((a) => a.id === accentTheme)?.label
?? (accentTheme === 'custom' ? 'perso' : accentTheme);
const CATEGORY_SUMMARY: Record<CategoryId, string> = {
seance: [
allPrograms.find((pr) => pr.id === activeProgramId)?.name,
t('repos {x}', { x: formatRest(defaultRestSeconds) }),
weightUnit === 'kg' ? t('kilos') : t('livres'),
].filter(Boolean).join(' · '),
apparence: [
t(THEME_MODES.find((m) => m.id === themeMode)?.label ?? ''),
t('accent {x}', { x: t(String(accentLabel)).toLowerCase() }),
t('style {x}', { x: t(UI_STYLE_LABELS[uiStyle] ?? String(uiStyle)).toLowerCase() }),
].filter(Boolean).join(' · '),
objectifs: t('{n} séances par semaine · {kcal} kcal/h', { n: weeklySessionGoal, kcal: caloriesPerHour }),
donnees: exportStale
? (lastExportAt === null ? t('Jamais exporté : pense à faire une sauvegarde.') : t('Dernier export {ago} : pense à sauvegarder.', { ago: agoLabel(lastExportAt) }))
: syncStatus && syncStatus !== 'idle'
? t(SYNC_STATUS_META[syncStatus].label)
: t('Export, import, sauvegarde, quiz de démarrage.'),
};

// Petit composant de tête de catégorie, réutilisé pour chacune des 4 classes.
const CategoryHeader: React.FC<{ id: CategoryId }> = ({ id }) => {
const meta = CATEGORY_META[id];
const collapsed = !!collapsedCategories[id];
return (
<button onClick={() => toggleCategory(id)} style={categoryHeaderBtn}>
<meta.Icon size={18} />
<div style={{ flex: 1, textAlign: 'left' }}>
<p style={categoryHeaderLabel}>{t(meta.label)}</p>
<p style={categoryHeaderDesc}>{CATEGORY_SUMMARY[id] || t(meta.desc)}</p>
</div>
<span style={{ color: 'var(--text-dim)', fontSize: 12, transform: collapsed ? 'rotate(-90deg)' : 'none', transition: 'transform 0.15s' }}>▾</span>
</button>
);
};

return (
<div className={screenClass} style={container}>
<div style={isLandscape ? landscapeRow : undefined}>
{isLandscape && (
<div style={landscapeSidebar}>
{CATEGORY_ORDER.map((id) => (
<button
key={id}
onClick={() => handleSidebarJump(id)}
title={t(CATEGORY_META[id].label)}
style={{
...landscapeSidebarBtn,
background: !collapsedCategories[id] ? 'var(--bg-elevated)' : 'transparent',
}}
>
{React.createElement(CATEGORY_META[id].Icon, { size: 20 })}
<span style={{ fontSize: 9, fontWeight: 700, color: 'var(--text-muted)' }}>{t(CATEGORY_META[id].label)}</span>
</button>
))}
</div>
)}
<div style={isLandscape
? { ...scroll, maxWidth: 'none', margin: 0, flex: 1, paddingBottom: navBarEnabled ? 112 : 40 }
: { ...scroll, paddingBottom: navBarEnabled ? 112 : 40 }}
>
<div style={headerRow}>
<button onClick={onBack} className="glass-icon" style={backBtn}>←</button>
<div>
<h1 style={titleStyle}>{t('Réglages')}</h1>
<p style={subtitleStyle}>{t("Personnalise l'appli")}</p>
</div>
</div>

{/* Recherche — filtre les 4 catégories ci-dessous par mot-clé. */}
<div style={settingsSearchWrap}>
<IconSearch size={14} color="var(--text-dim)" />
<input
value={settingsQuery}
onChange={(e) => setSettingsQuery(e.target.value)}
placeholder={t('Rechercher un réglage (ex: repos, couleur, export...)')}
style={settingsSearchInput}
/>
{settingsQuery !== '' && (
<button onClick={() => setSettingsQuery('')} style={settingsSearchClear}><IconClose size={14} /></button>
)}
</div>

{/* Onglets rapides (téléphone / écran vertical uniquement) — une
seule catégorie affichée à la fois, pas besoin de scroller pour
la trouver. Masqués pendant une recherche (tout reste visible). */}
{!isLandscape && normalizedQuery === '' && (
<div style={portraitTabsRow} role="tablist">
{CATEGORY_ORDER.map((id) => (
<button
key={id}
onClick={() => setActiveTab(id)}
role="tab"
aria-selected={activeTab === id}
style={{
...portraitTabBtn,
background: activeTab === id ? 'var(--bg-base)' : 'transparent',
color: activeTab === id ? 'var(--text-primary)' : 'var(--text-dim)',
boxShadow: activeTab === id ? '0 1px 3px rgba(0,0,0,0.25)' : 'none',
}}
>
{React.createElement(CATEGORY_META[id].Icon, { size: 15 })}
<span style={{ fontSize: 10, fontWeight: 700 }}>{t(CATEGORY_META[id].label)}</span>
</button>
))}
</div>
)}

{normalizedQuery !== '' && visibleCategoryCount === 0 && (
<p style={{ color: 'var(--text-dim)', fontSize: 12, textAlign: 'center', padding: '24px 0' }}>
{t('Aucune catégorie ne correspond à « {q} ».', { q: settingsQuery })}
</p>
)}

{/* ═══ Catégorie : Séance (programme, repos, minuteur, muscles) ═══ */}
{shouldShowCategory('seance') && (
<div style={categoryWrapper} ref={(el) => { categoryRefs.current.seance = el; }}>
<CategoryHeader id="seance" />
{isBodyVisible('seance') && (
<div style={categoryBody}>
{/* Unité de poids */}
<p style={subLabel}>{t('UNITÉ DE POIDS')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 10, lineHeight: '15px' }}>
{t("Les poids déjà enregistrés sont convertis automatiquement à l'affichage.")}
</p>
<div style={{ display: 'flex', gap: 6, marginBottom: 20 }}>
{WEIGHT_UNIT_OPTIONS.map((opt) => (
<button
key={opt.id}
onClick={() => setWeightUnit(opt.id)}
style={{
...restBtn,
background: weightUnit === opt.id ? 'var(--brand-1)' : 'var(--bg-elevated)',
color: weightUnit === opt.id ? '#fff' : 'var(--text-muted)',
}}
>
{t(opt.label)}
</button>
))}
</div>

{/* Type de sélecteur pour le bouton balance en haut de l'écran de séance */}
<p style={subLabel}>{t("MENU DE CHANGEMENT D'UNITÉ")}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 10, lineHeight: '15px' }}>
{t("Comportement du bouton balance en haut de l'écran de séance.")}
</p>
<div style={{ display: 'flex', gap: 6, marginBottom: 20 }}>
{WEIGHT_TOGGLE_STYLE_OPTIONS.map((opt) => (
<button
key={opt.id}
onClick={() => setWeightUnitToggleStyle(opt.id)}
style={{
...restBtn,
background: weightUnitToggleStyle === opt.id ? 'var(--brand-1)' : 'var(--bg-elevated)',
color: weightUnitToggleStyle === opt.id ? '#fff' : 'var(--text-muted)',
}}
>
{t(opt.label)}
</button>
))}
</div>

{/* Programme actif */}
<p style={subLabel}>{t("PROGRAMME D'ENTRAÎNEMENT")}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 12, lineHeight: '15px' }}>
{t("Choisis le programme actif — les autres restent disponibles, rien n'est supprimé en changeant.")}
</p>
<div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20 }}>
{allPrograms.map((program) => {
const isActive = program.id === activeProgramId;
return (
<div key={program.id} style={{ display: 'flex', alignItems: 'stretch', gap: 6 }}>
<button
onClick={() => setActiveProgram(program.id)}
style={{
...programCard,
border: isActive ? '2px solid var(--brand-1)' : '2px solid transparent',
background: isActive ? 'var(--bg-elevated)' : 'var(--bg-surface)',
}}
>
<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
<p style={{ color: 'var(--text-primary)', fontSize: 14, fontWeight: 800 }}>{program.name}</p>
{isActive && <span style={{ color: 'var(--brand-1)', fontSize: 10, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}><IconCheck size={11} />{t('ACTIF')}</span>}
</div>
<p style={{ color: 'var(--text-muted)', fontSize: 11, marginTop: 3, lineHeight: '15px' }}>{program.shortDescription}</p>
<p style={{ color: 'var(--text-micro)', fontSize: 10, marginTop: 4, fontStyle: 'italic' }}>{program.source}</p>
</button>
{program.isCustom && (
<button
onClick={() => {
const ok = window.confirm(t("Supprimer le programme importé \"{p}\" ? L'historique déjà enregistré n'est pas touché.", { p: program.name }));
if (ok) removeCustomProgram(program.id);
}}
style={programDeleteBtn}
title={t('Supprimer ce programme importé')}
><IconClose size={14} /></button>
)}
</div>
);
})}
</div>

{/* Temps de repos par défaut */}
<p style={subLabel}>{t('TEMPS DE REPOS PAR DÉFAUT')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 10, lineHeight: '15px' }}>
{t('Utilisé quand tu commences une série sans temps personnalisé. Tu peux toujours ajuster +30s/-30s pendant le repos.')}
</p>
<div style={{ display: 'flex', gap: 6, marginBottom: 20 }}>
{REST_OPTIONS.map((opt) => (
<button
key={opt.seconds}
onClick={() => setDefaultRestSeconds(opt.seconds)}
style={{
...restBtn,
background: defaultRestSeconds === opt.seconds ? 'var(--brand-1)' : 'var(--bg-elevated)',
color: defaultRestSeconds === opt.seconds ? '#fff' : 'var(--text-muted)',
}}
>
{t(opt.label)}
</button>
))}
</div>

{/* Son du minuteur */}
<p style={subLabel}>{t('SON DU MINUTEUR')}</p>
<div style={toggleRow}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{t('Bip de fin de repos')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>
{t('Joue un bip quand le repos se termine, en plus de la vibration/notification.')}
</p>
</div>
<button
onClick={() => setBeepEnabled(!beepEnabled)}
data-switch data-on={String(!!(beepEnabled))}
style={{
...switchTrack,
background: beepEnabled ? 'var(--brand-1)' : 'var(--bg-elevated)',
justifyContent: beepEnabled ? 'flex-end' : 'flex-start',
}}
>
<span style={switchThumb} />
</button>
</div>
{beepEnabled && (
<>
<div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8, marginBottom: 12 }}>
{BEEP_TONES.map((bt) => (
<button
key={bt.id}
onClick={() => setBeepTone(bt.id)}
style={{
...restBtn,
flex: '1 1 30%',
background: beepTone === bt.id ? 'var(--brand-1)' : 'var(--bg-elevated)',
color: beepTone === bt.id ? '#fff' : 'var(--text-muted)',
}}
>
{t(bt.label)}
</button>
))}
<button onClick={testBeep} style={{ ...restBtn, flex: '1 1 30%', color: 'var(--brand-1)' }}>{t('▶ Tester')}</button>
</div>
<div style={{ ...toggleRow, marginBottom: 20, flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
<div style={{ display: 'flex', justifyContent: 'space-between' }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 13, fontWeight: 700 }}>{t('Volume du bip')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 12, fontWeight: 700 }}>{beepVolume}%</p>
</div>
<input
type="range"
min={0}
max={100}
step={5}
value={beepVolume}
onChange={(e) => setBeepVolume(Number(e.target.value))}
onMouseUp={testBeep}
onTouchEnd={testBeep}
style={{ width: '100%', accentColor: 'var(--brand-1)' }}
/>
</div>
</>
)}
{!beepEnabled && <div style={{ marginBottom: 12 }} />}

{/* Vibrations */}
<div style={{ ...toggleRow, marginBottom: 20 }}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{t('Vibrations (haptique)')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>
{t('Petite vibration à chaque série validée, fin de repos et fin de séance.')}
</p>
</div>
<button
onClick={() => setHapticsEnabled(!hapticsEnabled)}
data-switch data-on={String(!!(hapticsEnabled))}
style={{
...switchTrack,
background: hapticsEnabled ? 'var(--brand-1)' : 'var(--bg-elevated)',
justifyContent: hapticsEnabled ? 'flex-end' : 'flex-start',
}}
>
<span style={switchThumb} />
</button>
</div>

{/* Notifications de récupération */}
<p style={subLabel}>{t('NOTIFICATIONS')}</p>
<div style={{ ...toggleRow, marginBottom: 20, flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
  <div style={{ flex: 1 }}>
    <p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{t('Notifications de récupération')}</p>
    <p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>
      {t('Reçois une notification (même appli fermée) quand un groupe musculaire est prêt à être retravaillé.')}
    </p>
  </div>
  <button
    onClick={enablePushNotifications}
    disabled={pushStatus === 'requesting' || pushStatus === 'enabled'}
    style={{
      ...restBtn,
      alignSelf: 'flex-start',
      background: pushStatus === 'enabled' ? 'var(--brand-1)' : 'var(--bg-elevated)',
      color: pushStatus === 'enabled' ? '#fff' : 'var(--text-muted)',
    }}
  >
    {pushStatus === 'enabled' ? t('✓ Activées') : pushStatus === 'requesting' ? t('Activation...') : t('Activer les notifications')}
  </button>
  {pushStatus === 'denied' && (
    <p style={{ color: 'var(--text-dim)', fontSize: 11, lineHeight: '15px' }}>
      {t('Permission refusée. Active les notifications pour ce site dans les réglages de ton navigateur.')}
    </p>
  )}
  {pushStatus === 'unsupported' && (
    <p style={{ color: 'var(--text-dim)', fontSize: 11, lineHeight: '15px' }}>
      {t('Les notifications push ne sont pas supportées sur cet appareil/navigateur.')}
    </p>
  )}
  {pushStatus === 'error' && (
    <p style={{ color: 'var(--text-dim)', fontSize: 11, lineHeight: '15px' }}>
      {t('Une erreur est survenue. Réessaie, ou vérifie ta connexion.')}
    </p>
  )}
</div>

{/* Schéma des muscles sollicités */}
<p style={subLabel}>{t('SÉANCE')}</p>
<div style={{ ...toggleRow, marginBottom: 20 }}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{t('Schéma muscles sollicités')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>
{t('Le corps face/dos affiché en début de séance avec les muscles travaillés.')}
</p>
</div>
<button
onClick={() => setBodyDiagramEnabled(!bodyDiagramEnabled)}
data-switch data-on={String(!!(bodyDiagramEnabled))}
style={{
...switchTrack,
background: bodyDiagramEnabled ? 'var(--brand-1)' : 'var(--bg-elevated)',
justifyContent: bodyDiagramEnabled ? 'flex-end' : 'flex-start',
}}
>
<span style={switchThumb} />
</button>
</div>

{/* Mes salles : matériel par salle, sert au calcul des disques pendant la
séance et aux remplacements quand un exercice n'est pas faisable ici. */}
<p style={subLabel}>{t('MES SALLES')}</p>
<GymsSettings />
<div style={{ marginBottom: 20 }} />

{/* Validation sans les mains */}
<p style={subLabel}>{t('VALIDER EN SECOUANT')}</p>
<div style={{ ...toggleRow, marginBottom: 8 }}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{t('Secousse = série validée')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>
{t("Deux secousses franches du téléphone valident la série en cours, sans toucher l'écran. Coupé pendant le repos. Si les reps ne sont pas saisies, le bas de la fourchette cible est enregistré.")}
</p>
</div>
<button
onClick={async () => {
if (shakeToValidateEnabled) { setShakeToValidateEnabled(false); setShakeError(null); return; }
if (!motionSensorSupported()) { setShakeError(t("Cet appareil n'a pas de capteur de mouvement accessible au navigateur.")); return; }
const ok = await requestMotionPermission();
if (!ok) { setShakeError(t("Autorisation refusée. Sur iPhone : Réglages → Safari → Mouvement et orientation, puis réessaie.")); return; }
setShakeError(null);
setShakeToValidateEnabled(true);
}}
data-switch data-on={String(!!(shakeToValidateEnabled))}
style={{
...switchTrack,
background: shakeToValidateEnabled ? 'var(--brand-1)' : 'var(--bg-elevated)',
justifyContent: shakeToValidateEnabled ? 'flex-end' : 'flex-start',
}}
>
<span style={switchThumb} />
</button>
</div>
{shakeError && (
<p style={{ color: '#f5a623', fontSize: 11, marginBottom: 16, lineHeight: '15px' }}>{shakeError}</p>
)}
<div style={{ marginBottom: 20 }} />

{/* ─── Coach vocal ───────────────────────────────────────────────────
    L'autre moitié de « Valider en secouant » : la secousse permet de
    répondre sans regarder, la voix permet de savoir quoi faire sans
    regarder. Les deux ensemble = une séance sans sortir le téléphone. */}
<p style={subLabel}>{t('COACH VOCAL')}</p>
{!isVoiceSupported() ? (
<p style={{ color: '#f5a623', fontSize: 11, marginBottom: 20, lineHeight: '15px' }}>
{t("Ce navigateur n'a pas de synthèse vocale. Le coach vocal n'est pas disponible ici.")}
</p>
) : (
<>
<div style={{ ...toggleRow, marginBottom: 8 }}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{t('Annoncer la séance à voix haute')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>
{t("Exercice, numéro de série, charge de la série précédente, durée du repos et décompte. Avec des écouteurs et la validation par secousse, tu n'as plus à sortir le téléphone.")}
</p>
</div>
<button
onClick={() => {
const next = !voiceCoachEnabled;
setVoiceCoachEnabled(next);
// Le déverrouillage DOIT partir d'un geste de l'utilisateur : sur
// iPhone, une première phrase déclenchée par du code est ignorée,
// et la file reste muette pour toute la session.
if (next) { primeVoice(); speak('Coach vocal activé.', { rate: voiceRate }); }
else stopVoice();
}}
data-switch data-on={String(!!(voiceCoachEnabled))}
style={{
...switchTrack,
background: voiceCoachEnabled ? 'var(--brand-1)' : 'var(--bg-elevated)',
justifyContent: voiceCoachEnabled ? 'flex-end' : 'flex-start',
}}
>
<span style={switchThumb} />
</button>
</div>

{voiceCoachEnabled && (
<>
<p style={{ color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.2, margin: '14px 0 8px' }}>
{t("CE QU'IL DIT")}
</p>
<div style={{ ...segmentRow, marginBottom: 14 }}>
{(['court', 'complet'] as VoiceVerbosity[]).map((v) => (
<button
key={v}
onClick={() => setVoiceVerbosity(v)}
style={{
...segmentBtn,
background: voiceVerbosity === v ? 'var(--brand-1)' : 'var(--bg-elevated)',
color: voiceVerbosity === v ? '#fff' : 'var(--text-muted)',
}}
>
<span style={{ fontSize: 13, fontWeight: 800 }}>{v === 'court' ? t('Court') : t('Complet')}</span>
<span style={{ fontSize: 10, opacity: 0.8 }}>
{v === 'court' ? t("L'essentiel") : t('+ contexte')}
</span>
</button>
))}
</div>

<p style={{ color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.2, margin: '0 0 8px' }}>
{t('VITESSE')}
</p>
<div style={{ ...toggleRow, marginBottom: 8, gap: 14 }}>
<input
type="range"
min={0.8}
max={1.5}
step={0.05}
value={voiceRate}
onChange={(e) => setVoiceRate(parseFloat(e.target.value))}
style={{ flex: 1, accentColor: 'var(--brand-1)' }}
/>
<span style={{ color: 'var(--text-secondary)', fontSize: 13, fontWeight: 700, minWidth: 42, textAlign: 'right' }}>
{voiceRate.toFixed(2)}×
</span>
</div>
<button
onClick={() => {
primeVoice();
speak('Développé couché. Série 2 sur 4. 80 kilos.', { rate: voiceRate, urgent: true });
}}
style={{ ...restBtn, padding: '12px 8px', marginBottom: 10 }}
>
{t('Écouter un exemple')}
</button>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 20, lineHeight: '15px' }}>
{t("La voix est celle de ton appareil : elle ne consomme aucune donnée et fonctionne hors ligne. Sur iPhone, garde l'écran allumé pendant la séance (Réglages → Séance → l'écran reste allumé) — Safari coupe la voix quand le téléphone est verrouillé.")}
</p>
</>
)}
</>
)}

{/* Temps de repos par exercice */}
<p style={subLabel}>{t('TEMPS DE REPOS PAR EXERCICE')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 10, lineHeight: '15px' }}>
{t('Remplace le temps par défaut pour un exercice précis (séances Strict V10). Déplie une séance pour voir ses exercices.')}
</p>
<div>
{WORKOUTS.map((workout) => {
const isOpen = !!expandedDays[workout.id];
return (
<div key={workout.id} style={dayGroup}>
<button onClick={() => toggleDay(workout.id)} style={dayHeaderBtn}>
<span style={{ color: 'var(--text-secondary)', fontSize: 13, fontWeight: 700, flex: 1, textAlign: 'left' }}>
{workout.name}
</span>
<span style={{ color: 'var(--text-dim)', fontSize: 10 }}>{t('{n} exercices', { n: workout.exercises.length })}</span>
<span style={{ color: 'var(--text-dim)', fontSize: 10, marginLeft: 8 }}>{isOpen ? '▴' : '▾'}</span>
</button>
{isOpen && (
<div style={{ padding: '4px 10px 8px' }}>
{workout.exercises.map((ex) => {
const current = customRestSeconds[ex.id] ?? ex.restSeconds;
const isCustom = customRestSeconds[ex.id] !== undefined;
return (
<div key={ex.id} style={exRestRow}>
<div style={{ flex: 1, minWidth: 0 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
{ex.name}
</p>
{isCustom && <p style={{ color: 'var(--text-micro)', fontSize: 9, marginTop: 1 }}>{t('Personnalisé')}</p>}
</div>
<button
onClick={() => saveCustomRest(ex.id, Math.max(30, current - 15))}
style={stepperBtn}
>−</button>
<span style={{ color: 'var(--text-primary)', fontSize: 13, fontWeight: 700, width: 40, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
{formatRest(current)}
</span>
<button
onClick={() => saveCustomRest(ex.id, Math.min(300, current + 15))}
style={stepperBtn}
>+</button>
{isCustom && (
<button onClick={() => clearCustomRest(ex.id)} style={resetBtn} title={t("Revenir au temps d'origine")}><IconRotateCcw size={13} /></button>
)}
</div>
);
})}
</div>
)}
</div>
);
})}
</div>
</div>
)}
</div>
)}

{/* ═══ Catégorie : Apparence (couleurs, thème, icônes, navigation, animations, accueil) ═══ */}
{shouldShowCategory('apparence') && (
<div style={categoryWrapper} ref={(el) => { categoryRefs.current.apparence = el; }}>
<CategoryHeader id="apparence" />
{isBodyVisible('apparence') && (
<div style={categoryBody}>
{/* Langue : en tête et jamais masquée (même en mode simplifié), pour qu'on la
    retrouve tout de suite si l'appli s'affiche dans une langue qu'on ne lit pas.
    Chaque langue s'écrit dans sa propre langue, jamais traduite. */}
<p style={subLabel}>{t('LANGUE · LANGUAGE')}</p>
<div style={{ ...themeModePill, marginBottom: 6 }} role="group" aria-label={t('Language')}>
{([{ id: 'auto', label: t('Auto') }, ...LANGUAGES] as { id: LangPref; label: string }[]).map((opt) => (
<button
key={opt.id}
onClick={() => setLangPref(opt.id)}
aria-pressed={langPref === opt.id}
style={{
...themeModeBtn,
background: langPref === opt.id ? 'var(--bg-base)' : 'transparent',
color: langPref === opt.id ? 'var(--text-primary)' : 'var(--text-dim)',
boxShadow: langPref === opt.id ? '0 1px 3px rgba(0,0,0,0.25)' : 'none',
}}
>
<span style={{ fontSize: 12, fontWeight: 700 }}>{t(opt.label)}</span>
</button>
))}
</div>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 20, lineHeight: '15px' }}>
{t("Auto suit la langue du téléphone. Les écrans pas encore traduits restent en français.")}
</p>

{simplicityMode && (
<div style={simplicityBanner}>
<p style={{ color: 'var(--text-secondary)', fontSize: 12, lineHeight: '17px' }}>
<IconSparkles size={12} /> {t('Mode simplifié activé — les réglages de personnalisation avancés (couleurs, icônes, animations, barre de menus, accueil) sont masqués. Tu peux les retrouver à tout moment ci-dessous.')}
</p>
</div>
)}

{/* Mode simplifié / personnalisation avancée */}
<div style={{ ...toggleRow, marginBottom: 20 }}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{t('Réglages avancés (personnalisation)')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>
{t('Désactive pour ne garder que les réglages essentiels et masquer couleurs, icônes, animations, barre de menus et accueil.')}
</p>
</div>
<button
onClick={() => setSimplicityMode(!simplicityMode)}
data-switch data-on={String(!!(!simplicityMode))}
style={{
...switchTrack,
background: !simplicityMode ? 'var(--brand-1)' : 'var(--bg-elevated)',
justifyContent: !simplicityMode ? 'flex-end' : 'flex-start',
}}
>
<span style={switchThumb} />
</button>
</div>

{!simplicityMode && (
<>
{/* Couleur d'accent — masqué en mode simplifié (pur détail cosmétique,
contrairement à la salle de sport et au thème clair/sombre juste en
dessous, qui restent visibles quel que soit le mode). */}
<p style={subLabel}>{t("COULEUR D'ACCENT")}</p>
<div style={swatchGrid}>
{ACCENT_PRESETS.map((a) => (
<button
key={a.id}
onClick={() => setAccentTheme(a.id)}
style={{
...swatchBtn,
border: accentTheme === a.id ? `2px solid ${a.c1}` : '2px solid transparent',
}}
title={t(a.label)}
>
<span style={{
display: 'block', width: 40, height: 40, borderRadius: '50%',
background: `linear-gradient(135deg, ${a.c1}, ${a.c2})`,
boxShadow: accentTheme === a.id ? `0 0 0 3px var(--bg-card), 0 0 0 5px ${a.c1}` : 'none',
}} />
<span style={{ color: 'var(--text-muted)', fontSize: 10, fontWeight: 700 }}>{t(a.label)}</span>
</button>
))}
<label
style={{
...swatchBtn,
cursor: 'pointer',
border: accentTheme === 'custom' ? `2px solid ${customAccentColor}` : '2px solid transparent',
}}
title={t('Couleur perso')}
>
<span style={{
display: 'flex', alignItems: 'center', justifyContent: 'center',
width: 40, height: 40, borderRadius: '50%',
background: accentTheme === 'custom'
? `linear-gradient(135deg, ${customAccentColor}, ${customAccentColor})`
: 'repeating-conic-gradient(#e03030 0% 25%, #2563eb 0% 50%, #16a34a 0% 75%, #ea580c 0% 100%)',
boxShadow: accentTheme === 'custom' ? `0 0 0 3px var(--bg-card), 0 0 0 5px ${customAccentColor}` : 'none',
fontSize: 16,
}}>
{accentTheme !== 'custom' && <IconPalette size={16} />}
</span>
<span style={{ color: 'var(--text-muted)', fontSize: 10, fontWeight: 700 }}>{t('Perso')}</span>
<input
type="color"
value={customAccentColor}
onChange={(e) => setCustomAccentColor(e.target.value)}
style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
/>
</label>
</div>
</>
)}

{/* Thème "salle de sport" — reste visible même en mode simplifié : c'est
juste une couleur d'ambiance rapide à choisir, pas un réglage avancé
comme la couleur d'accent perso juste au-dessus. */}
<p style={{ ...subLabel, marginTop: simplicityMode ? 0 : 20 }}>{t('SALLE DE SPORT')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 12, lineHeight: '15px' }}>
{t("Choisis ta salle et l'appli (et le logo) reprend une couleur dans son esprit. Couleurs approximatives, pas les codes officiels de la marque.")}
</p>
<div style={swatchGrid}>
{GYM_PRESETS.map((g) => (
<button
key={g.id}
onClick={() => setAccentTheme(g.id)}
style={{
...swatchBtn,
border: accentTheme === g.id ? `2px solid ${g.c1}` : '2px solid transparent',
}}
title={t(g.label)}
>
<span style={{
display: 'block', width: 40, height: 40, borderRadius: '50%',
background: `linear-gradient(135deg, ${g.c1}, ${g.c2})`,
boxShadow: accentTheme === g.id ? `0 0 0 3px var(--bg-card), 0 0 0 5px ${g.c1}` : 'none',
}} />
<span style={{ color: 'var(--text-muted)', fontSize: 10, fontWeight: 700, textAlign: 'center' }}>{t(g.label)}</span>
</button>
))}
</div>

{/* Apparence (Système/Clair/Sombre) — pilule compacte façon
menu de réglages Claude, distincte des segmentBtn colorés
utilisés ailleurs (transitions, effets...). Reste visible même
en mode simplifié : c'est un réglage essentiel, pas un gadget. */}
<p style={{ ...subLabel, marginTop: 20 }}>{t('APPARENCE')}</p>
<LiquidPill style={themeModePill}>
{THEME_MODES.map((m) => (
<button
key={m.id}
onClick={() => setThemeMode(m.id)}
aria-pressed={themeMode === m.id}
title={t(m.label)}
style={{
...themeModeBtn,
background: themeMode === m.id ? 'var(--bg-base)' : 'transparent',
color: themeMode === m.id ? 'var(--text-primary)' : 'var(--text-dim)',
boxShadow: themeMode === m.id ? '0 1px 3px rgba(0,0,0,0.25)' : 'none',
}}
>
<m.Icon size={16} />
<span style={{ fontSize: 10, fontWeight: 700 }}>{t(m.label)}</span>
</button>
))}
</LiquidPill>

{/* Style de l'interface : l'accueil et l'écran de séance existent en deux
    versions. Visible même en mode simplifié, comme l'apparence : c'est ce
    qui décide à quoi ressemble l'app au quotidien. */}
<p style={{ ...subLabel, marginTop: 20 }}>{t("STYLE DE L'INTERFACE")}</p>
<LiquidPill style={themeModePill} role="group" aria-label={t("Style de l'interface")}>
{([
{ id: 'nouveau', label: 'Nouveau', hint: 'Surfaces pleines, gros chiffres' },
{ id: 'classique', label: 'Classique', hint: 'Verre et halo de couleur' },
{ id: 'sport', label: 'Sport pro', hint: 'Noir, dense en chiffres' },
{ id: 'epure', label: 'Épuré', hint: 'Noir et blanc, sans cadres' },
{ id: 'points', label: 'Points', hint: 'Texte en petits points' },
] as const).map((opt) => (
<button
key={opt.id}
onClick={() => setUiStyle(opt.id)}
aria-pressed={uiStyle === opt.id}
title={t(opt.hint)}
style={{
...themeModeBtn,
background: uiStyle === opt.id ? 'var(--bg-base)' : 'transparent',
color: uiStyle === opt.id ? 'var(--text-primary)' : 'var(--text-dim)',
boxShadow: uiStyle === opt.id ? '0 1px 3px rgba(0,0,0,0.25)' : 'none',
}}
>
<span style={{ fontSize: 12, fontWeight: 700 }}>{t(opt.label)}</span>
<span style={{ fontSize: 10, fontWeight: 500, opacity: 0.8 }}>{t(opt.hint)}</span>
</button>
))}
</LiquidPill>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 6, lineHeight: '15px' }}>
{t("S'applique à l'accueil et à l'écran de séance.")}
</p>
{uiStyle === 'points' && <DotSettings />}

{/* Effet au défilement : la carte tout en bas de l'écran s'éloigne vers le fond
    (hooks/useScrollTilt.ts). Masqué en mode simplifié, c'est un réglage de
    personnalisation ; le style « Recul » reste actif par défaut. */}
{!simplicityMode && (
<>
<p style={{ ...subLabel, marginTop: 20 }}>{t('EFFET AU DÉFILEMENT')}</p>
<LiquidPill style={themeModePill} role="group" aria-label={t('Effet au défilement')}>
{([
{ id: 'off', label: 'Aucun', hint: 'Cartes à plat' },
{ id: 'recul', label: 'Recul', hint: 'La carte du bas s’éloigne' },
{ id: 'balancoire', label: 'Balançoire', hint: 'Le haut avance, le bas s’enfonce' },
] as const).map((opt) => (
<button
key={opt.id}
onClick={() => setScrollTilt(opt.id)}
aria-pressed={scrollTilt === opt.id}
title={t(opt.hint)}
style={{
...themeModeBtn,
background: scrollTilt === opt.id ? 'var(--bg-base)' : 'transparent',
color: scrollTilt === opt.id ? 'var(--text-primary)' : 'var(--text-dim)',
boxShadow: scrollTilt === opt.id ? '0 1px 3px rgba(0,0,0,0.25)' : 'none',
}}
>
<span style={{ fontSize: 12, fontWeight: 700 }}>{t(opt.label)}</span>
<span style={{ fontSize: 10, fontWeight: 500, opacity: 0.8 }}>{t(opt.hint)}</span>
</button>
))}
</LiquidPill>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 6, lineHeight: '15px' }}>
{t('Sur l’accueil, la carte qui arrive tout en bas de l’écran s’éloigne vers le fond. Désactivé si ton appareil réduit les animations.')}
</p>
</>
)}

{!simplicityMode && (
<>
{/* Thème (AMOLED) */}
<p style={{ ...subLabel, marginTop: 20 }}>{t('THÈME')}</p>
<div style={toggleRow}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{t('Noir pur (AMOLED)')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>
{theme === 'dark'
? t("Fond quasi noir, économise la batterie sur écran OLED.")
: t('Actif uniquement en thème sombre (☀️/🌙 sur l\'accueil).')}
</p>
</div>
<button
onClick={() => setAmoledMode(!amoledMode)}
data-switch data-on={String(!!(amoledMode))}
style={{
...switchTrack,
background: amoledMode ? 'var(--brand-1)' : 'var(--bg-elevated)',
justifyContent: amoledMode ? 'flex-end' : 'flex-start',
opacity: theme === 'dark' ? 1 : 0.5,
}}
>
<span style={switchThumb} />
</button>
</div>

{/* Taille du texte */}
<p style={{ ...subLabel, marginTop: 20 }}>{t('TAILLE DU TEXTE')}</p>
<div style={segmentRow}>
{FONT_SCALES.map((f) => (
<button
key={f.id}
onClick={() => setFontScale(f.id)}
style={{
...segmentBtn,
background: fontScale === f.id ? 'var(--brand-1)' : 'var(--bg-elevated)',
color: fontScale === f.id ? '#fff' : 'var(--text-muted)',
}}
>
<span style={{ fontSize: f.preview, fontWeight: 800 }}>{t('Aa')}</span>
<span style={{ fontSize: 10, fontWeight: 700 }}>{t(f.label)}</span>
</button>
))}
</div>

{/* Forme des icônes */}
<p style={{ ...subLabel, marginTop: 20 }}>{t('FORME DES ICÔNES')}</p>
<div style={segmentRow}>
{ICON_SHAPES.map((shape) => (
<button
key={shape}
onClick={() => setIconShape(shape)}
style={{
...segmentBtn,
background: iconShape === shape ? 'var(--brand-1)' : 'var(--bg-elevated)',
color: iconShape === shape ? '#fff' : 'var(--text-muted)',
}}
>
<span style={{
display: 'block', width: 24, height: 24,
borderRadius: ICON_SHAPE_RADIUS[shape],
background: iconShape === shape ? '#fff' : 'var(--text-muted)',
}} />
<span style={{ fontSize: 10, fontWeight: 700 }}>{t(ICON_SHAPE_LABEL[shape])}</span>
</button>
))}
</div>

{/* Taille des icônes */}
<p style={{ ...subLabel, marginTop: 20 }}>{t('TAILLE DES ICÔNES')}</p>
<div style={segmentRow}>
{ICON_SIZES.map((sz) => (
<button
key={sz}
onClick={() => setIconSize(sz)}
style={{
...segmentBtn,
background: iconSize === sz ? 'var(--brand-1)' : 'var(--bg-elevated)',
color: iconSize === sz ? '#fff' : 'var(--text-muted)',
}}
>
<span style={{
display: 'block',
width: sz === 'sm' ? 18 : sz === 'md' ? 24 : 30,
height: sz === 'sm' ? 18 : sz === 'md' ? 24 : 30,
borderRadius: ICON_SHAPE_RADIUS[iconShape],
background: iconSize === sz ? '#fff' : 'var(--text-muted)',
}} />
<span style={{ fontSize: 10, fontWeight: 700 }}>{t(ICON_SIZE_LABEL[sz])}</span>
</button>
))}
</div>

{/* Ultra animations */}
<p style={{ ...subLabel, marginTop: 20 }}>{t('EFFETS')}</p>
{/* Animations réduites : pour ceux que le mouvement fatigue ou distrait. */}
<div style={toggleRow}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{t('Animations réduites')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>
{t("Coupe les mouvements décoratifs (transitions, chiffres qui roulent, effets de défilement). L'appli reste identique, juste plus calme.")}
</p>
</div>
<button
onClick={() => setReduceMotion(!reduceMotion)}
data-switch data-on={String(!!reduceMotion)}
aria-label={t('Animations réduites')}
style={{
...switchTrack,
background: reduceMotion ? 'var(--brand-1)' : 'var(--bg-elevated)',
justifyContent: reduceMotion ? 'flex-end' : 'flex-start',
}}
>
<span style={switchThumb} />
</button>
</div>

<div style={toggleRow}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}><IconSparkles size={14} />{' '}{t('Ultra animations')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>
{t('Transitions rebondissantes entre les écrans, confettis sur les records et à la fin de séance, halo lumineux. Purement visuel, à activer si tu aimes le fun.')}
</p>
</div>
<button
onClick={() => setUltraAnimationsEnabled(!ultraAnimationsEnabled)}
data-switch data-on={String(!!(ultraAnimationsEnabled))}
style={{
...switchTrack,
background: ultraAnimationsEnabled ? 'var(--brand-1)' : 'var(--bg-elevated)',
justifyContent: ultraAnimationsEnabled ? 'flex-end' : 'flex-start',
}}
>
<span style={switchThumb} />
</button>
</div>

{ultraAnimationsEnabled && (
<>
<p style={{ ...subLabel, marginTop: 16 }}>{t("STYLE DE L'EFFET")}</p>
<div style={segmentRow}>
{(
[
{ id: 'confetti', Icon: IconPartyPopper, label: 'Confettis' },
{ id: 'fireworks', Icon: IconFireworks, label: 'Feu d\'artifice' },
{ id: 'sparkles', Icon: IconSparkles, label: 'Étincelles' },
] as const
).map((opt) => (
<button
key={opt.id}
onClick={() => setUltraAnimationStyle(opt.id)}
style={{
...segmentBtn,
background: ultraAnimationStyle === opt.id ? 'var(--brand-1)' : 'var(--bg-elevated)',
color: ultraAnimationStyle === opt.id ? '#fff' : 'var(--text-muted)',
}}
>
<opt.Icon size={20} />
<span style={{ fontSize: 10, fontWeight: 700 }}>{t(opt.label)}</span>
</button>
))}
</div>

<p style={{ ...subLabel, marginTop: 16 }}>{t('STYLE DE TRANSITION')}</p>
<div style={segmentRow}>
{(
[
{ id: 'bounce', Icon: IconBounce, label: 'Rebond' },
{ id: 'slide', Icon: IconArrowRight, label: 'Glissement' },
{ id: 'zoom', Icon: IconSearch, label: 'Zoom' },
{ id: 'flip', Icon: IconRefreshCw, label: 'Rotation' },
] as const
).map((opt) => (
<button
key={opt.id}
onClick={() => setUltraTransitionStyle(opt.id)}
style={{
...segmentBtn,background: ultraTransitionStyle === opt.id ? 'var(--brand-1)' : 'var(--bg-elevated)',
color: ultraTransitionStyle === opt.id ? '#fff' : 'var(--text-muted)',
}}
>
<opt.Icon size={20} />
<span style={{ fontSize: 10, fontWeight: 700 }}>{t(opt.label)}</span>
</button>
))}
</div>
</>
)}
</>
)}

{/* Accessibilité (ex-catégorie séparée) — reste visible même en mode
simplifié : c'est de l'accessibilité, pas un gadget de personnalisation. */}
<p style={{ ...subLabel, marginTop: 20 }}>{t('ACCESSIBILITÉ')}</p>
<div style={toggleRow}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{t('Contraste élevé')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>
{t('Textes et bordures plus marqués, pour mieux distinguer les éléments.')}
</p>
</div>
<button
onClick={() => setHighContrast(!highContrast)}
data-switch data-on={String(!!(highContrast))}
style={{
...switchTrack,
background: highContrast ? 'var(--brand-1)' : 'var(--bg-elevated)',
justifyContent: highContrast ? 'flex-end' : 'flex-start',
}}
>
<span style={switchThumb} />
</button>
</div>

{!simplicityMode && (
<>
{/* Navigation (ex-catégorie séparée) */}
<p style={{ ...subLabel, marginTop: 20 }}>{t('BARRE DE MENUS')}</p>
<div style={toggleRow}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{t('Barre de navigation (Liquid Glass)')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>
{t("Barre flottante et translucide en bas de l'écran, pour naviguer entre l'accueil, les objectifs, le dashboard et les réglages sans revenir en arrière à chaque fois. Masquée pendant une séance.")}
</p>
</div>
<button
onClick={() => setNavBarEnabled(!navBarEnabled)}
data-switch data-on={String(!!(navBarEnabled))}
style={{
...switchTrack,
background: navBarEnabled ? 'var(--brand-1)' : 'var(--bg-elevated)',
justifyContent: navBarEnabled ? 'flex-end' : 'flex-start',
}}
>
<span style={switchThumb} />
</button>
</div>

{navBarEnabled && (
<div style={{ marginTop: 8 }}>
{/* Où se range la barre : capsule en bas, ou onglets en haut (deux présentations). */}
<p style={{ color: 'var(--text-secondary)', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>{t('Position')}</p>
<div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
{([
{ id: 'bottom', label: 'En bas' },
{ id: 'ruban', label: 'Haut · Ruban' },
{ id: 'sommaire', label: 'Haut · Sommaire' },
] as const).map((opt) => {
const on = navBarPosition === opt.id;
return (
<button
key={opt.id}
onClick={() => setNavBarPosition(opt.id)}
aria-pressed={on}
style={{
...restBtn,
flex: 1, width: 'auto', padding: '9px 6px', fontSize: 12, fontWeight: on ? 700 : 500,
color: on ? 'var(--brand-1)' : 'var(--text-muted)',
borderColor: on ? 'var(--brand-1)' : undefined,
}}
>
{t(opt.label)}
</button>
);
})}
</div>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 14, lineHeight: '15px' }}>
{navBarPosition === 'bottom'
? t('La capsule flottante en bas de l’écran.')
: t('Une barre fine en haut de l’écran : touche « Onglets : » pour la déplier, avec une icône par onglet.')}
</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 10, lineHeight: '15px' }}>
{navBarPosition === 'bottom'
? t('Choisis les onglets affichés dans la barre. Pour chaque onglet actif, choisis s’il reste épinglé directement dans la barre ou s’il passe dans le bouton + (pratique quand la barre est trop chargée). Réglages reste toujours accessible, quoi qu’il arrive.')
: t('Choisis les onglets affichés dans la liste. Réglages reste toujours accessible, quoi qu’il arrive.')}
</p>
{NAV_TAB_META.map((tab) => {
const enabled = navBarTabsEnabled[tab.id];
const pinned = navBarPinned[tab.id];
return (
<div key={tab.id} style={toggleRow}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 13, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}><tab.Icon size={13} /> {t(tab.label)}</p>
</div>
{enabled && navBarPosition === 'bottom' && (
<button
onClick={() => setNavBarTabPinned(tab.id, !pinned)}
style={{
...restBtn,
flex: '0 0 auto',
width: 'auto',
padding: '6px 10px',
fontSize: 11,
color: pinned ? 'var(--text-muted)' : 'var(--brand-1)',
}}
title={pinned ? t("Dans la barre — appuie pour mettre dans le +") : t("Dans le + — appuie pour épingler dans la barre")}
>
{pinned ? t('Barre') : t('Dans le +')}
</button>
)}
<button
onClick={() => setNavBarTabEnabled(tab.id, !enabled)}
data-switch data-on={String(!!(enabled))}
style={{
...switchTrack,
background: enabled ? 'var(--brand-1)' : 'var(--bg-elevated)',
justifyContent: enabled ? 'flex-end' : 'flex-start',
}}
>
<span style={switchThumb} />
</button>
</div>
);
})}
</div>
)}

{/* Écran d'accueil (ex-catégorie séparée) */}
<p style={{ ...subLabel, marginTop: 20 }}>{t("ÉCRAN D'ACCUEIL")}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 12, lineHeight: '15px' }}>
{t("Utilise les flèches pour réordonner les blocs, et l'interrupteur pour masquer ceux que tu ne veux pas voir.")}
</p>
<div>
{homeSectionOrder.map((key, idx) => {
const meta = SECTION_META[key];
// Clé d'une ancienne sauvegarde qui n'existe plus : on l'ignore plutôt que de planter les Réglages.
if (!meta) return null;
const visible = meta.toggleable ? homeSections[key as keyof typeof homeSections] : true;
return (
<div key={key} style={toggleRow}>
<div style={reorderCol}>
<button
onClick={() => moveHomeSection(key, 'up')}
disabled={idx === 0}
style={{ ...reorderBtn, opacity: idx === 0 ? 0.25 : 1 }}
>▲</button>
<button
onClick={() => moveHomeSection(key, 'down')}
disabled={idx === homeSectionOrder.length - 1}
style={{ ...reorderBtn, opacity: idx === homeSectionOrder.length - 1 ? 0.25 : 1 }}
>▼</button>
</div>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{t(meta.label)}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>{t(meta.desc)}</p>
</div>
{key !== 'seances' && (
<div style={{ position: 'relative', flexShrink: 0 }}>
<label
style={{
...colorSwatchBtn,
background: homeSectionColors[key] ?? 'var(--brand-1)',
}}
title={t('Couleur de ce bloc')}
>
<input
type="color"
value={homeSectionColors[key] ?? '#e03030'}
onChange={(e) => setHomeSectionColor(key, e.target.value)}
style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
/>
</label>
{homeSectionColors[key] && (
<button
onClick={() => setHomeSectionColor(key, null)}
style={colorResetBtn}
title={t('Revenir à la couleur par défaut')}
><IconClose size={14} /></button>
)}
</div>
)}
{meta.toggleable ? (
<button
onClick={() => setHomeSectionVisible(key as keyof typeof homeSections, !visible)}
data-switch data-on={String(!!(visible))}
style={{
...switchTrack,
background: visible ? 'var(--brand-1)' : 'var(--bg-elevated)',
justifyContent: visible ? 'flex-end' : 'flex-start',
}}
>
<span style={switchThumb} />
</button>
) : (
<span style={{ color: 'var(--text-micro)', fontSize: 10, fontWeight: 700, flexShrink: 0, width: 44, textAlign: 'center' }}>{t('FIXE')}</span>
)}
</div>
);
})}
</div>
</>
)}
</div>
)}
</div>
)}

{/* ═══ Catégorie : Objectifs & calories ═══ */}
{shouldShowCategory('objectifs') && (
<div style={categoryWrapper} ref={(el) => { categoryRefs.current.objectifs = el; }}>
<CategoryHeader id="objectifs" />
{isBodyVisible('objectifs') && (
<div style={categoryBody}>
{/* Badges de progression */}
<p style={subLabel}>{t('BADGES & RÉCOMPENSES')}</p>
<div style={{ ...toggleRow, marginBottom: 20 }}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{t('Afficher les badges')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>
{t("Paliers de progression (séances, régularité, cardio, poids, records) sur l'écran Profil.")}
</p>
</div>
<button
onClick={() => setBadgesEnabled(!badgesEnabled)}
data-switch data-on={String(!!(badgesEnabled))}
style={{
...switchTrack,
background: badgesEnabled ? 'var(--brand-1)' : 'var(--bg-elevated)',
justifyContent: badgesEnabled ? 'flex-end' : 'flex-start',
}}
>
<span style={switchThumb} />
</button>
</div>

{/* Calories (estimation) */}
<p style={subLabel}>CALORIES (ESTIMATION)</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 10, lineHeight: '15px' }}>
{t("Utilisé pour estimer les calories brûlées quand aucun capteur de fréquence cardiaque n'est connecté.")}
</p>
<div style={{ ...toggleRow, marginBottom: 20 }}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{caloriesPerHour} kcal/h</p>
</div>
<button onClick={() => setCaloriesPerHour(caloriesPerHour - 10)} style={stepperBtn}>−</button>
<button onClick={() => setCaloriesPerHour(caloriesPerHour + 10)} style={stepperBtn}>+</button>
</div>

{/* Objectif hebdo */}
<p style={subLabel}>{t('OBJECTIF HEBDO')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 10, lineHeight: '15px' }}>
{t("Nombre de séances (muscu) visées par semaine, affiché avec l'anneau de progression sur l'accueil.")}
</p>
<div style={{ ...toggleRow, marginBottom: 20 }}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{t(weeklySessionGoal > 1 ? '{n} séances / semaine' : '{n} séance / semaine', { n: weeklySessionGoal })}</p>
</div>
<button onClick={() => setWeeklySessionGoal(weeklySessionGoal - 1)} style={stepperBtn}>−</button>
<button onClick={() => setWeeklySessionGoal(weeklySessionGoal + 1)} style={stepperBtn}>+</button>
</div>

{/* Cardio (vélo, marche, course...) */}
<p style={subLabel}>{t('CARDIO — CALORIES PAR ACTIVITÉ')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 10, lineHeight: '15px' }}>
{t("Réglage des kcal/h utilisées pour estimer les calories brûlées lors d'une activité cardio.")}
</p>
<div>
{CARDIO_TYPES.map((ct) => (
<div key={ct} style={{ ...toggleRow, marginBottom: 6 }}>
<div style={{ flex: 1 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 13, fontWeight: 700 }}>
<span style={{ display: 'inline-flex', verticalAlign: '-2px', marginRight: 6 }}><DataIcon name={CARDIO_TYPE_LABELS[ct].icon} size={13} /></span>{t(CARDIO_TYPE_LABELS[ct].label)}
</p>
</div>
<span style={{ color: 'var(--text-primary)', fontSize: 13, fontWeight: 700, width: 66, textAlign: 'center' }}>
{cardioKcalPerHour[ct]} kcal/h
</span>
<button onClick={() => setCardioKcalPerHour(ct, cardioKcalPerHour[ct] - 25)} style={stepperBtn}>−</button>
<button onClick={() => setCardioKcalPerHour(ct, cardioKcalPerHour[ct] + 25)} style={stepperBtn}>+</button>
</div>
))}
</div>
</div>
)}
</div>
)}

{/* ═══ Catégorie : Données & compte ═══ */}
{shouldShowCategory('donnees') && (
<div style={categoryWrapper} ref={(el) => { categoryRefs.current.donnees = el; }}>
<CategoryHeader id="donnees" />
{isBodyVisible('donnees') && (
<div style={categoryBody}>
<p style={subLabel}>{t('SAUVEGARDE')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 10, lineHeight: '15px' }}>
{t("Exporter : télécharge tout ton historique et tes réglages (JSON), ou tes séances seules en CSV. Importer : reprend l'historique d'un export Strong, Hevy ou Fitbod (CSV), restaure une sauvegarde PPL Tracker, ou analyse un autre fichier (Excel, CSV, JSON, texte) pour en faire un nouveau programme.")}
</p>
<div style={{ display: 'flex', gap: 8, marginBottom: importMsg ? 8 : 20 }}>
<button onClick={handleExport} style={{ ...restBtn, flex: 1, padding: '12px 8px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><IconDownload size={14} />{' '}{t('Exporter')}</button>
<button onClick={handleExportCsv} style={{ ...restBtn, flex: 1, padding: '12px 8px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><IconDownload size={14} /> CSV</button>
<button onClick={() => importInputRef.current?.click()} style={{ ...restBtn, flex: 1, padding: '12px 8px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><IconUpload size={14} />{' '}{t('Importer')}</button>
<input
ref={importInputRef}
type="file"
accept=".json,.csv,.txt,.xlsx,.xls,text/*,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
style={{ display: 'none' }}
onChange={(e) => {
const file = e.target.files?.[0];
if (file) handleImportFile(file);
e.target.value = '';
}}
/>
</div>
{importMsg && (
<p style={{ color: '#f5a623', fontSize: 11, marginBottom: 20, lineHeight: '15px' }}>{importMsg}</p>
)}

<p style={{ color: exportStale ? '#f5a623' : 'var(--text-dim)', fontSize: 11, marginBottom: 16, lineHeight: '15px' }}>
{lastExportAt === null ? t('Dernier export : jamais.') : t('Dernier export : {x}.', { x: agoLabel(lastExportAt) })}
{exportStale ? t(' Un export de temps en temps met tes séances à l\'abri si tu perds ton téléphone.') : ''}
</p>

<p style={subLabel}>{t('COPIES DE SECOURS')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 10, lineHeight: '15px' }}>
{t('Une copie est prise automatiquement chaque semaine, et juste avant toute action qui remplace tes données (restauration, cloud, import). Elles restent sur cet appareil : elles corrigent une fausse manœuvre, pas la perte du téléphone.')}
</p>
{backups.length === 0 ? (
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 20 }}>{t("Aucune copie pour l'instant.")}</p>
) : (
<div style={{ marginBottom: 20 }}>
{backups.slice(0, 6).map((b) => (
<div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', borderTop: '1px solid var(--border-subtle)' }}>
<div style={{ flex: 1, minWidth: 0 }}>
<p style={{ color: 'var(--text-primary)', fontSize: 12, fontWeight: 700 }}>{t(b.reason)}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11 }}>{new Date(b.savedAt).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · {t('{n} séance(s)', { n: b.sessions })}</p>
</div>
<button onClick={() => handleRestoreBackup(b)} style={{ ...restBtn, padding: '8px 12px' }}>{t('Restaurer')}</button>
</div>
))}
</div>
)}

{/* Quiz de démarrage — rejouable à tout moment. Rangé ici, à côté du
compte : c'est ce qui décrit l'utilisateur (objectif, niveau, matériel,
blessures), au même titre que ses données, pas un réglage de séance. */}
<p style={{ ...subLabel, marginTop: 4 }}>{t('QUIZ DE DÉMARRAGE')}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 10, lineHeight: '15px' }}>
{t("Tes réponses sont enregistrées avec le reste de tes réglages, donc elles suivent ton compte d'un appareil à l'autre.")}
</p>
<button onClick={onRestartQuiz} style={quizBtn}>
<span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
<span style={quizIcon}><IconSparkles size={16} /></span>
<span style={{ textAlign: 'left' }}>
<span style={{ display: 'block', color: 'var(--text-primary)', fontSize: 13.5, fontWeight: 700 }}>
{t('Refaire le quiz de démarrage')}
</span>
<span style={{ display: 'block', color: 'var(--text-dim)', fontSize: 11, marginTop: 2, lineHeight: '15px' }}>
{t("Objectif, niveau, matériel, blessures — et un nouveau programme construit pour toi. Rien n'est supprimé.")}
</span>
</span>
</span>
<IconArrowRight size={15} />
</button>

<p style={{ ...subLabel, marginTop: 4 }}>{t('COMPTE')}</p>
{!isSupabaseConfigured ? (
<p style={{ color: 'var(--text-dim)', fontSize: 11, lineHeight: '16px' }}>
{t("La synchronisation entre appareils n'est pas disponible pour le moment. Tes données restent enregistrées sur cet appareil : pense à faire une sauvegarde depuis « Données ».")}
</p>
) : authLoading ? (
<div role="status" aria-label={t('Vérification de la session')}>
<p style={{ color: 'var(--text-dim)', fontSize: 12, marginBottom: 8 }}>{t('Vérification de la session...')}</p>
<div className="skeleton" style={{ width: '70%', height: 12 }} />
<div className="skeleton" style={{ width: '45%', height: 12, marginTop: 8 }} />
</div>
) : user ? (
<div style={{ ...toggleRow, marginBottom: 0 }}>
<div style={{ flex: 1, minWidth: 0 }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
{user.email}
</p>
<p style={{ color: SYNC_STATUS_META[syncStatus ?? 'idle'].color, fontSize: 11, marginTop: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
<SyncStatusIcon status={syncStatus ?? 'idle'} />
{syncStatus && syncStatus !== 'idle'
? t(SYNC_STATUS_META[syncStatus].label)
: t('Connecté.')}
{syncStatus === 'synced' && formatSyncTime(lastSyncedAt) ? ` — ${formatSyncTime(lastSyncedAt)}` : ''}
</p>
</div>
<button onClick={handleSignOut} style={{ ...restBtn, flexShrink: 0, width: 'auto', padding: '10px 14px' }}>
{t('Se déconnecter')}
</button>
</div>
) : (
<>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginBottom: 12, lineHeight: '16px' }}>
{t('Crée un compte ou connecte-toi pour synchroniser tes séances et réglages entre plusieurs appareils.')}
</p>
<button onClick={onOpenAccount} style={{ ...restBtn, padding: '12px 8px' }}>
{t('Se connecter / créer un compte')}
</button>
</>
)}

{/* Binôme — juste sous le compte, parce qu'il en a besoin. */}
{isSupabaseConfigured && !authLoading && (
<BinomeSettings signedIn={!!user} onOpenAccount={onOpenAccount} />
)}
</div>
)}
</div>
)}

</div>
</div>
</div>
);
};

// ─── Styles ──────────────────────────────────────────────────────────────────

const container: React.CSSProperties = { height: '100dvh', overflowY: 'auto' };
const scroll: React.CSSProperties = { maxWidth: 480, margin: '0 auto', padding: '0 16px 40px' };
// Écran large/paysage (tablette, fenêtre navigateur large) : sidebar fixe à
// gauche + contenu scrollable à droite, plutôt que tout empiler en colonne.
const landscapeRow: React.CSSProperties = { display: 'flex', alignItems: 'flex-start', minHeight: '100%' };
const landscapeSidebar: React.CSSProperties = {
position: 'sticky', top: 0, flexShrink: 0, width: 96,
display: 'flex', flexDirection: 'column', gap: 4, padding: '24px 8px',
borderRight: '1px solid var(--border-subtle)',
};
const landscapeSidebarBtn: React.CSSProperties = {
display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
padding: '10px 4px', borderRadius: 12, cursor: 'pointer',
};
// Téléphone / écran étroit-vertical : onglets horizontaux qui filtrent sur
// une seule catégorie à la fois (façon barre d'onglets), au lieu de tout
// empiler et devoir scroller pour retrouver une section.
const portraitTabsRow: React.CSSProperties = {
display: 'flex', gap: 3, marginBottom: 16, padding: 3,
background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 14,
};
const portraitTabBtn: React.CSSProperties = {
display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
padding: '9px 6px', borderRadius: 11, cursor: 'pointer', flex: 1, minWidth: 0,
transition: 'background 0.15s ease, color 0.15s ease',
};
const headerRow: React.CSSProperties = {
display: 'flex', alignItems: 'center', gap: 14,
paddingTop: 'max(24px, env(safe-area-inset-top))', paddingBottom: 18,
borderBottom: '1px solid var(--border-subtle)', marginBottom: 20,
};
const backBtn: React.CSSProperties = {
width: 36, height: 36, color: 'var(--text-muted)', cursor: 'pointer',
flexShrink: 0,
};
const titleStyle: React.CSSProperties = { fontSize: 20, fontWeight: 800, color: 'var(--text-primary)', letterSpacing: -0.3 };
const subtitleStyle: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 12, marginTop: 2 };
const settingsSearchWrap: React.CSSProperties = {
display: 'flex', alignItems: 'center', gap: 8,
background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
borderRadius: 14, padding: '10px 14px', marginBottom: 14,
};
const settingsSearchInput: React.CSSProperties = {
flex: 1, background: 'transparent', border: 'none', outline: 'none',
color: 'var(--text-primary)', fontSize: 14,
};
const settingsSearchClear: React.CSSProperties = {
width: 22, height: 22, borderRadius: 11, flexShrink: 0,
background: 'var(--bg-higher)', border: '1px solid var(--border-strong)',
color: 'var(--text-dim)', fontSize: 11, cursor: 'pointer',
display: 'flex', alignItems: 'center', justifyContent: 'center',
};
// Les titres de section sont la seule structure d'une page aussi longue :
// assez lisibles pour être balayés du pouce, sans devenir des titres criards.
const subLabel: React.CSSProperties = { color: 'var(--text-secondary)', fontSize: 11.5, fontWeight: 700, letterSpacing: 1.1, marginBottom: 12 };
// Bandeau explicatif affiché en haut de la catégorie Apparence quand le
// mode simplifié est actif (voir Réglages avancés ci-dessus).
const simplicityBanner: React.CSSProperties = {
background: 'var(--bg-elevated)', border: '1px solid var(--border)',
borderRadius: 14, padding: '10px 14px', marginBottom: 14,
};
// Pilule Système/Clair/Sombre : fond neutre discret (pas la couleur
// d'accent) pour rester proche de la référence Claude.ai — seul l'onglet
// actif se détache, via un fond clair + légère ombre, du reste du groupe.
const themeModePill: React.CSSProperties = {
display: 'flex', gap: 2, padding: 3,
background: 'var(--bg-elevated)', borderRadius: 12,
};
const themeModeBtn: React.CSSProperties = {
flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2,
padding: '8px 4px', borderRadius: 9, cursor: 'pointer',
transition: 'background 0.15s ease, color 0.15s ease',
};
const categoryWrapper: React.CSSProperties = {
background: 'var(--bg-surface)', border: '1px solid var(--border)',
borderRadius: 16, marginBottom: 12, overflow: 'hidden',
};
const categoryHeaderBtn: React.CSSProperties = {
display: 'flex', alignItems: 'center', gap: 10, width: '100%',
padding: '14px 14px', cursor: 'pointer', background: 'transparent',
};
const categoryHeaderLabel: React.CSSProperties = { color: 'var(--text-primary)', fontSize: 15, fontWeight: 800 };
const categoryHeaderDesc: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 11, marginTop: 2 };
const categoryBody: React.CSSProperties = {
padding: '4px 14px 16px', borderTop: '1px solid var(--border-subtle)',
};
const swatchGrid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 };
const swatchBtn: React.CSSProperties = {
display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
padding: '10px 4px', borderRadius: 14, cursor: 'pointer',
background: 'var(--bg-elevated)',
};
const segmentRow: React.CSSProperties = { display: 'flex', gap: 8 };
const segmentBtn: React.CSSProperties = {
flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
padding: '12px 4px', borderRadius: 14, cursor: 'pointer',
border: '1px solid var(--border-strong)', transition: 'background 0.2s, color 0.2s',
};
const toggleRow: React.CSSProperties = {
display: 'flex', alignItems: 'center', gap: 12,
background: 'var(--bg-elevated)', border: '1px solid var(--border)',
borderRadius: 14, padding: '12px 14px', marginBottom: 8,
};
const switchTrack: React.CSSProperties = {
width: 44, height: 26, borderRadius: 13, padding: 3,
border: '1px solid var(--border-strong)', boxSizing: 'border-box',
display: 'flex', alignItems: 'center', flexShrink: 0, cursor: 'pointer',
transition: 'background 0.2s',
};
const switchThumb: React.CSSProperties = {
width: 20, height: 20, borderRadius: '50%', background: '#fff',
// La transition vient de index.css (button[data-switch] > span) : un style en
// ligne l'écraserait, et la pastille ne glisserait plus avec son rebond.
boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
};
const reorderCol: React.CSSProperties = {
display: 'flex', flexDirection: 'column', gap: 2, flexShrink: 0,
};
const restBtn: React.CSSProperties = {
flex: 1, padding: '10px 2px', borderRadius: 12, cursor: 'pointer',
fontSize: 12, fontWeight: 700, textAlign: 'center',
border: '1px solid var(--border-strong)', transition: 'background 0.2s, color 0.2s',
};
const reorderBtn: React.CSSProperties = {
width: 26, height: 20, borderRadius: 6,
background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
color: 'var(--text-muted)', fontSize: 9, cursor: 'pointer',
display: 'flex', alignItems: 'center', justifyContent: 'center',
};
const colorSwatchBtn: React.CSSProperties = {
display: 'block', width: 22, height: 22, borderRadius: '50%', cursor: 'pointer',
border: '2px solid var(--border-strong)', marginRight: 10,
};
const colorResetBtn: React.CSSProperties = {
position: 'absolute', top: -6, right: 2, width: 14, height: 14, borderRadius: 7,
background: 'var(--bg-higher)', border: '1px solid var(--border-strong)',
color: 'var(--text-dim)', fontSize: 8, cursor: 'pointer',
display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1,
};
const dayGroup: React.CSSProperties = {
background: 'var(--bg-elevated)', border: '1px solid var(--border)',
borderRadius: 14, marginBottom: 8, overflow: 'hidden',
};
const dayHeaderBtn: React.CSSProperties = {
display: 'flex', alignItems: 'center', width: '100%',
padding: '12px 14px', cursor: 'pointer',
};
const exRestRow: React.CSSProperties = {
display: 'flex', alignItems: 'center', gap: 6,
padding: '8px 2px', borderTop: '1px solid var(--border-subtle)',
};
const stepperBtn: React.CSSProperties = {
width: 28, height: 28, borderRadius: 8, flexShrink: 0,
background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
color: 'var(--text-muted)', fontSize: 15, fontWeight: 700, cursor: 'pointer',
display: 'flex', alignItems: 'center', justifyContent: 'center',
};
const resetBtn: React.CSSProperties = {
width: 28, height: 28, borderRadius: 8, flexShrink: 0, marginLeft: 2,
background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
color: 'var(--brand-1)', fontSize: 13, cursor: 'pointer',
display: 'flex', alignItems: 'center', justifyContent: 'center',
};
const programCard: React.CSSProperties = {
flex: 1, textAlign: 'left', borderRadius: 14, padding: '12px 14px',
cursor: 'pointer', transition: 'background 0.2s, border-color 0.2s',
};
const quizBtn: React.CSSProperties = {
display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
width: '100%', padding: '13px 14px', marginBottom: 20, borderRadius: 14, cursor: 'pointer',
background: 'var(--bg-surface)', border: '1px solid var(--border-mid)', color: 'var(--text-muted)',
};
const quizIcon: React.CSSProperties = {
width: 34, height: 34, borderRadius: 12, flexShrink: 0,
display: 'flex', alignItems: 'center', justifyContent: 'center',
background: 'linear-gradient(135deg, var(--brand-1), var(--brand-2))', color: '#fff',
};
const programDeleteBtn: React.CSSProperties = {
width: 32, borderRadius: 10, flexShrink: 0,
background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
color: 'var(--text-dim)', fontSize: 13, cursor: 'pointer',
display: 'flex', alignItems: 'center', justifyContent: 'center',
};

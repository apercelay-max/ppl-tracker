// ─── Coach vocal — le moteur de parole ─────────────────────────────────────
//
// POURQUOI CETTE FONCTIONNALITÉ EXISTE : à la salle, les mains sont prises et
// l'écran est le pire endroit où regarder entre deux séries. L'appli sait déjà
// valider une série en secouant le téléphone (hooks/useShakeToValidate.ts) ;
// il manquait le retour dans l'autre sens. Avec les deux, on peut faire une
// séance entière sans jamais sortir le téléphone de sa poche.
//
// CE MODULE NE DÉCIDE RIEN. Il ne sait pas ce qu'est une série ni un superset :
// il reçoit une phrase déjà écrite et la dit. Ce qu'il faut dire et quand est
// dans hooks/useVoiceCoach.ts ; comment le formuler est plus bas dans ce
// fichier (section « Phrases »). Cette séparation existe pour qu'on puisse
// relire les tournures sans toucher au moteur.
//
// Par défaut : `speechSynthesis`, dans le navigateur, gratuit et hors ligne.
// En option, la « voix naturelle » passe par /api/voice (ElevenLabs) ; au
// moindre souci (pas de réseau, pas de clé, quota vide) on revient à la voix du
// téléphone, pour ne jamais perdre une annonce en salle.
//
// Documentation de référence :
//  - https://developer.mozilla.org/docs/Web/API/SpeechSynthesis
//  - https://developer.mozilla.org/docs/Web/API/SpeechSynthesisUtterance

import { kgToLbs } from './weight';

const synth = (): SpeechSynthesis | null =>
  typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;

export const isVoiceSupported = (): boolean => synth() !== null;

// ─── Déverrouillage iOS ────────────────────────────────────────────────────
//
// Safari refuse de parler tant que l'utilisateur n'a pas interagi avec la page.
// Un premier `speak()` déclenché par du code (démarrage de séance côté store,
// fin de minuteur...) est silencieusement ignoré, ET met la file d'attente dans
// un état où les suivants le sont aussi. D'où ce déverrouillage : au tout
// premier contact de l'utilisateur avec l'écran, on prononce une chaîne vide à
// volume nul. Ça ne s'entend pas, et ça débloque tout le reste de la session.

let primed = false;

export const primeVoice = (): void => {
  primeAudio();
  const s = synth();
  if (!s || primed) return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    s.speak(u);
    primed = true;
  } catch {
    /* navigateur sans synthèse vocale : on continue sans voix */
  }
};

/** Branche le déverrouillage sur le premier contact, puis se retire. */
export const installVoicePrimer = (): void => {
  if (!isVoiceSupported() || primed) return;
  const once = () => {
    primeVoice();
    window.removeEventListener('pointerdown', once);
    window.removeEventListener('keydown', once);
  };
  window.addEventListener('pointerdown', once, { once: true });
  window.addEventListener('keydown', once, { once: true });
};

// ─── Choix de la voix ──────────────────────────────────────────────────────
//
// getVoices() est vide au premier appel sur Chrome : la liste arrive de façon
// asynchrone via `voiceschanged`. On ne la met donc pas en cache définitivement
// et on retente tant qu'on n'a rien trouvé.

let cachedVoice: SpeechSynthesisVoice | null = null;

const pickVoice = (): SpeechSynthesisVoice | null => {
  const s = synth();
  if (!s) return null;
  if (cachedVoice) return cachedVoice;

  const voices = s.getVoices();
  if (voices.length === 0) return null;

  // Une voix française d'abord ; à défaut, la voix par défaut du système.
  // On ne force aucun nom de voix précis : elles diffèrent d'un appareil à
  // l'autre et coder « Amélie » en dur donnerait du muet sur Android.
  cachedVoice =
    voices.find((v) => v.lang === 'fr-FR' && v.localService) ??
    voices.find((v) => v.lang === 'fr-FR') ??
    voices.find((v) => v.lang.startsWith('fr')) ??
    null;

  return cachedVoice;
};

if (isVoiceSupported()) {
  try {
    synth()!.addEventListener('voiceschanged', () => { cachedVoice = null; });
  } catch {
    /* certains navigateurs n'exposent pas l'évènement : pickVoice retentera */
  }
}

// ─── Parler ────────────────────────────────────────────────────────────────

export interface SpeakOptions {
  /**
   * `urgent` coupe ce qui est en cours. À réserver aux annonces qui perdent
   * tout leur sens si elles arrivent en retard : la fin du repos, le décompte.
   * Une phrase de contexte (« Développé couché, 4 séries ») ne doit jamais
   * couper une annonce de série déjà commencée.
   */
  urgent?: boolean;
  /** Vitesse de parole. 1 = normal. À la salle, 1,05-1,15 passe mieux. */
  rate?: number;
  /** Voix ElevenLabs, avec repli sur la voix du téléphone. */
  natural?: boolean;
}

const speakDevice = (text: string, rate: number): void => {
  const s = synth();
  if (!s) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'fr-FR';
    u.rate = rate;
    u.pitch = 1;
    const v = pickVoice();
    if (v) u.voice = v;
    s.speak(u);
  } catch {
    /* une phrase perdue ne doit jamais interrompre la séance */
  }
};

// ─── Voix naturelle (ElevenLabs) ───────────────────────────────────────────

const AUDIO_CACHE = 'ppl-voix';
/** Au-delà, l'annonce arriverait trop tard : la voix du téléphone prend le relais. */
const CLOUD_TIMEOUT_MS = 2500;
/** 44 octets d'en-tête WAV sans aucun son : sert à débloquer l'audio sur iPhone. */
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';

let player: HTMLAudioElement | null = null;
let unlocked = false;
/** Mis à vrai si le serveur n'a pas de clé : inutile de redemander à chaque phrase. */
let cloudOff = false;
/** File d'attente : une phrase non urgente attend la fin de la précédente. */
let queue: Promise<void> = Promise.resolve();
/** Change à chaque coupure : les phrases mises en file avant sont abandonnées. */
let generation = 0;
let release: (() => void) | null = null;

// Un seul lecteur réutilisé : iOS n'autorise que l'élément débloqué par un geste.
const getPlayer = (): HTMLAudioElement => (player ??= new Audio());

function primeAudio(): void {
  if (unlocked || typeof Audio === 'undefined') return;
  const p = getPlayer();
  p.src = SILENCE;
  p.play().then(() => { unlocked = true; }).catch(() => { /* on retentera au prochain geste */ });
}

/** Les annonces se répètent d'une séance à l'autre : on les garde pour
 *  économiser le quota et les rejouer sans réseau. */
const fetchAudio = async (text: string): Promise<Blob | null> => {
  const key = `/voix/${encodeURIComponent(text)}`;
  const cache = typeof caches === 'undefined' ? null : await caches.open(AUDIO_CACHE).catch(() => null);
  const hit = await cache?.match(key);
  if (hit) return hit.blob();
  if (cloudOff || navigator.onLine === false) return null;

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), CLOUD_TIMEOUT_MS);
  try {
    const res = await fetch('/api/voice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: abort.signal,
    });
    if (res.status === 503 || res.status === 404) cloudOff = true;
    if (!res.ok || !res.headers.get('Content-Type')?.startsWith('audio/')) return null;
    const blob = await res.blob();
    await cache?.put(key, new Response(blob)).catch(() => {});
    return blob;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

const playBlob = (blob: Blob, rate: number): Promise<void> =>
  new Promise((resolve, reject) => {
    const p = getPlayer();
    const url = URL.createObjectURL(blob);
    const done = () => { release = null; URL.revokeObjectURL(url); resolve(); };
    release = done;
    p.src = url;
    p.onended = done;
    p.onerror = done;
    p.playbackRate = rate;
    p.play().catch((e) => { release = null; URL.revokeObjectURL(url); reject(e); });
  });

const cancelAll = (): void => {
  generation++;
  queue = Promise.resolve();
  player?.pause();
  release?.();
  try { synth()?.cancel(); } catch { /* rien à faire */ }
};

export const speak = (text: string, opts: SpeakOptions = {}): void => {
  if (!text) return;
  if (opts.urgent) cancelAll();
  const rate = Math.min(2, Math.max(0.5, opts.rate ?? 1.05));
  if (!opts.natural) { speakDevice(text, rate); return; }

  const mine = generation;
  queue = queue.then(async () => {
    if (mine !== generation) return;
    const blob = await fetchAudio(text);
    if (mine !== generation) return;
    if (!blob) { speakDevice(text, rate); return; }
    await playBlob(blob, rate);
  }).catch(() => { if (mine === generation) speakDevice(text, rate); });
};

/** Coupe tout. Appelé quand on quitte la séance ou qu'on éteint le coach. */
export const stopVoice = (): void => cancelAll();

// ─── Phrases ───────────────────────────────────────────────────────────────
//
// Tout ce qui suit est de la mise en mots. Deux règles tenues partout :
//
//   1. On dit un CHIFFRE UTILE ou on se tait. « Série 2 sur 4 » aide ;
//      « vous avez sélectionné l'exercice suivant » est du bruit qu'on finit
//      par couper au bout de trois séances.
//   2. On parle comme quelqu'un qui est là, pas comme un standard
//      téléphonique. « C'est parti », pas « Démarrage de la session ».

/** « 82.5 » → « 82,5 kilos » · « PDC » → « poids du corps ». La synthèse lit
 *  mal un point décimal en français : on le remplace par une virgule. */
export const sayWeight = (raw: string | undefined, unitLabel: string): string => {
  const w = (raw ?? '').trim();
  // « — » (exercice sans charge) : rien à dire.
  if (!/[\p{L}\d]/u.test(w)) return '';
  if (/^(pdc|bw|poids du corps)$/i.test(w)) return 'poids du corps';

  // « PDC+10 » : le lest est écrit en kg dans les programmes, à convertir en mode livres.
  const lest = w.match(/^(?:pdc|bw)\s*\+\s*(\d+(?:[.,]\d+)?)\s*(?:kg)?$/i);
  if (lest) {
    const kg = Number(lest[1].replace(',', '.'));
    const value = unitLabel === 'livres' ? Math.round(kgToLbs(kg)) : kg;
    return `poids du corps plus ${String(value).replace('.', ' virgule ')} ${unitLabel}`;
  }

  const n = w.replace(',', '.');
  if (!Number.isFinite(Number(n))) return w;

  const spoken = n.replace('.', ' virgule ').replace(/\s+/g, ' ').trim();
  return `${spoken} ${unitLabel}`;
};

/** « 6-10 » → « 6 à 10 » · « 45 s /jambe » → « 45 secondes par jambe » · « 5+ » →
 *  « 5 ou plus ». La synthèse lit les tirets et les barres tels quels. */
export const sayReps = (target: string | undefined): string => {
  // « /jambe », « par bras », « /sens ×4 sens » : le côté est traité à part.
  const t = (target ?? '').trim()
    .replace(/\s*[×x]\s*(\d+)\s*sens$/i, ', sur $1 sens')
    .replace(/\s*(?:\/|\bpar\s)\s*(jambe|côté|bras|sens)(?=$|,)/i, ' par $1');
  if (!t) return '';
  if (/^amrap$/i.test(t)) return 'au maximum';

  const max = t.match(/^max\s*s(?:ec)?(?:\s+tenu)?(.*)$/i);
  if (max) return `le plus longtemps possible${max[1]}`;

  const intervalles = t.match(/^(\d+)\s*[×x]\s*\(\s*(.+?)\s*\/\s*(.+?)\s*\)$/);
  if (intervalles) {
    const [, n, a, b] = intervalles;
    return `${n} fois ${a} puis ${b}`.replace(/\b1 min\b/g, '1 minute').replace(/\bmin\b/g, 'minutes');
  }

  const m = t.match(/^(\d+)(?:\s*[-–]\s*(\d+))?(\+)?\s*(s|sec|min)?((?:[ ,].*)?)$/i);
  if (!m) return t;
  const [, from, to, plus, unit, rest] = m;
  const nombre = to ? `${from} à ${to}` : from;
  const mot = !unit ? '' : unit.toLowerCase() === 'min' ? ' minute' : ' seconde';
  const pluriel = mot && Number(to ?? from) > 1 ? 's' : '';
  return `${nombre}${mot}${pluriel}${plus ? ' ou plus' : ''}${rest}`;
};

/** « 125 » → « 2 minutes 5 » · « 120 » → « 2 minutes » · « 45 » → « 45 secondes ». */
export const sayDuration = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} seconde${s > 1 ? 's' : ''}`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  const mins = `${m} minute${m > 1 ? 's' : ''}`;
  return r === 0 ? mins : `${mins} ${r}`;
};

/**
 * Nom d'exercice prêt à être prononcé.
 *
 * Les noms du catalogue portent des précisions écrites qui se lisent très mal :
 * « Développé couché (barre) » devient « développé couché parenthèse barre ».
 * On retire les parenthèses en gardant leur contenu, et on coupe les suffixes
 * de côté qui n'apportent rien à l'oral.
 */
export const sayExerciseName = (name: string): string =>
  name
    .replace(/\((.*?)\)/g, ' $1 ')
    .replace(/\s*[-–]\s*(gauche|droite|unilatéral)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

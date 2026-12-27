// ─── Coach IA (côté client) ───────────────────────────────────────────────
//
// Fait le pont entre l'appli et la fonction serverless /api/coach : construit
// le digest (utils/coachDigest.ts), l'envoie, et range la réponse.
//
// Le moteur de règles local (utils/coach.ts) n'est PAS remplacé : il reste la
// source du conseil de charge pendant la séance, qui doit s'afficher
// instantanément et sans réseau. L'IA sert au bilan de fond, qui a le droit
// de prendre trois secondes.

import { create } from 'zustand';
import { buildCoachDigest } from './coachDigest';
import type {
  CoachAiBrief, CoachAiRequest, CoachAiResponse, CoachChatTurn, CoachDigest, CoachDigestInput,
} from './coachDigest';
import type { CoachPatchOp, CoachProgramView, NewProgramPreview, PatchChange } from './coachPatch';
import type { Program } from '../data/programs';

export const COACH_AI_ENDPOINT = '/api/coach';

/** Même limite que api/coach.ts, qui coupe sans le dire au-delà. */
export const MAX_QUESTION_CHARS = 500;

// ─── Clé d'API saisie dans l'appli ────────────────────────────────────────
//
// Volontairement rangée à part du store zustand : le store est persisté ET
// synchronisé vers Supabase, une clé d'API n'a rien à faire dans un blob qui
// part sur un serveur. Ici elle ne quitte jamais le téléphone, sauf vers
// /api/coach au moment d'un appel.
//
// À savoir : elle est stockée en clair dans le localStorage du navigateur.
// C'est acceptable pour SA clé sur SON téléphone (c'est le même niveau de
// protection que les mots de passe enregistrés par le navigateur), mais ce
// n'est pas un coffre-fort. En cas de doute, on la supprime ici et on en
// recrée une (aistudio.google.com/apikey pour Gemini, console.groq.com/keys
// pour Groq).
//
// Une seule case pour les deux fournisseurs : le serveur reconnaît Groq à son
// préfixe « gsk_ ». Le nom « gemini » est celui d'avant Groq ; on le garde tel
// quel pour que les clés déjà saisies sur les téléphones ne disparaissent pas.
const KEY_STORAGE = 'ppl-gemini-key';
const BRIEF_STORAGE = 'ppl-coach-ai-brief';
const CHAT_STORAGE = 'ppl-coach-chat';

export const readStoredApiKey = (): string => {
  try {
    return localStorage.getItem(KEY_STORAGE) ?? '';
  } catch {
    return '';
  }
};

/** Prévient l'accueil que la clé a changé. */
export const COACH_KEY_EVENT = 'ppl-coach-key';

export const writeStoredApiKey = (key: string): void => {
  try {
    const clean = key.trim();
    if (clean) localStorage.setItem(KEY_STORAGE, clean);
    else localStorage.removeItem(KEY_STORAGE);
  } catch {
    // Navigation privée ou stockage plein : on n'a pas de quoi prévenir
    // utilement ici, l'appel suivant dira simplement que la clé manque.
  }
  window.dispatchEvent(new Event(COACH_KEY_EVENT));
};

/** Masque une clé pour l'affichage : « AIza…7x4K ». */
export const maskApiKey = (key: string): string => {
  const clean = key.trim();
  if (clean.length < 12) return '••••';
  return `${clean.slice(0, 4)}…${clean.slice(-4)}`;
};

// ─── Bilan mis en cache ───────────────────────────────────────────────────
//
// Un bilan coûte un appel réseau et quelques secondes : on le garde et on ne
// le régénère qu'à la demande, ou quand une nouvelle séance est enregistrée.
// Sans ça, chaque ouverture de l'écran relancerait un appel — et le quota
// gratuit se vide pour rien.

export interface CachedBrief {
  brief: CoachAiBrief;
  /** Horodatage de génération. */
  at: number;
  model: string;
  /** Nombre de séances de l'historique au moment du bilan : sert à repérer
   *  qu'il est périmé sans avoir à comparer tout le digest. */
  sessions: number;
}

export const readCachedBrief = (): CachedBrief | null => {
  try {
    const raw = localStorage.getItem(BRIEF_STORAGE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedBrief;
    return parsed?.brief?.resume && Array.isArray(parsed.brief.points) ? parsed : null;
  } catch {
    return null;
  }
};

export const writeCachedBrief = (cached: CachedBrief | null): void => {
  try {
    if (cached) localStorage.setItem(BRIEF_STORAGE, JSON.stringify(cached));
    else localStorage.removeItem(BRIEF_STORAGE);
  } catch {
    // Idem : un cache qui ne s'écrit pas fait juste un appel de plus.
  }
};

// ─── Appel ────────────────────────────────────────────────────────────────

/** Construit le digest à partir des données du store. Séparé de l'appel pour
 *  pouvoir afficher sa taille sans rien envoyer. */
export const digestFromStore = (input: CoachDigestInput): CoachDigest => buildCoachDigest(input);

const networkError = (message: string): CoachAiResponse => ({ ok: false, code: 'RESEAU', message });

/** Délai maximal côté appli : le serveur essaie jusqu'à trois modèles de 12 s
 *  chacun. Au-delà, la connexion est bloquée — sans cette limite, le bouton
 *  resterait sur « Analyse en cours… » pour toujours. */
const CLIENT_TIMEOUT_MS = 50_000;

export const requestCoachAi = async (request: CoachAiRequest): Promise<CoachAiResponse> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CLIENT_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetch(COACH_AI_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
        signal: controller.signal,
      });
    } catch {
      if (controller.signal.aborted) {
        return { ok: false, code: 'DELAI_DEPASSE', message: 'Le coach IA met trop de temps à répondre. Réessaie dans un instant.' };
      }
      return networkError('Pas de réseau. Le bilan IA a besoin d’une connexion — le coach local, lui, marche toujours.');
    }

    // `npm run dev` (Vite) ne sert pas le dossier api/ : il renvoie l'index HTML
    // de l'appli avec un code 200. Sans ce test, on tomberait sur une erreur de
    // parsing JSON incompréhensible au lieu d'une explication.
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      // Message de développeur uniquement en `npm run dev` ; les utilisateurs
      // voient une phrase simple.
      return networkError(
        import.meta.env.DEV
          ? 'La fonction /api/coach n’a pas répondu. En local, elle n’existe qu’avec « vercel dev ».'
          : 'Le coach IA est momentanément indisponible. Réessaie dans un instant — ton coach local, lui, marche toujours.'
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return networkError('Réponse illisible du serveur.');
    }

    const parsed = payload as CoachAiResponse;
    if (!parsed || typeof parsed !== 'object' || !('ok' in parsed)) {
      return networkError('Réponse inattendue du serveur.');
    }
    return parsed;
  } finally {
    clearTimeout(timer);
  }
};

// ─── Conversation ─────────────────────────────────────────────────────────
//
// C'est Google qui garde l'historique de l'échange (`previous_interaction_id`)
// et l'appli qui garde les messages pour pouvoir les réafficher. On ne
// réexpédie donc ni les anciens messages ni le digest à chaque tour : le
// deuxième message d'une conversation coûte quelques dizaines de jetons au
// lieu de plus de mille.
//
// Groq, lui, ne garde RIEN : quand c'est lui qui répond, la réponse n'a pas
// d'identifiant d'échange, et c'est le serveur qui reconstitue la conversation
// avec les derniers messages (`history`, envoyés à chaque tour).
//
// Conséquence à connaître : l'identifiant peut expirer côté Google. Dans ce
// cas la fonction répond CONVERSATION_PERDUE, et `sendChatMessage` repart
// tout seul sur une conversation neuve avec le digest — l'utilisateur ne voit
// qu'une réponse qui arrive normalement.

/** Proposition de modification attachée à un message du coach, DÉJÀ passée
 *  par `validateProposal` : `changes` est calculé à partir du programme réel,
 *  `rejets` dit ce qui a été écarté. Rien n'est appliqué avant que
 *  l'utilisateur appuie sur « Appliquer » — d'où le statut, gardé avec la
 *  conversation pour qu'un message déjà traité ne redemande pas une décision. */
export interface ChatProposal {
  titre: string;
  raison: string;
  changes: PatchChange[];
  ops: CoachPatchOp[];
  rejets: string[];
  statut: 'en-attente' | 'appliquee' | 'refusee';
}

/** Programme complet proposé, déjà passé par `validateNewProgram`. Le
 *  `program` construit est gardé tel quel pour que « Appliquer » marche encore
 *  après un rechargement — mais seulement tant que la décision est en
 *  attente : une fois traité, on le jette (c'est une dizaine de Ko par
 *  proposition, inutile de les empiler dans le localStorage). */
export interface ChatNewProgram {
  nom: string;
  raison: string;
  apercu: NewProgramPreview[];
  volume: { groupe: string; series: number; depasse: boolean }[];
  rejets: string[];
  statut: 'en-attente' | 'appliquee' | 'refusee';
  program?: Program;
}

export interface ChatMessage {
  role: 'moi' | 'coach';
  text: string;
  at: number;
  proposition?: ChatProposal;
  nouveauProgramme?: ChatNewProgram;
}

export interface ChatState {
  messages: ChatMessage[];
  /** Dernier échange connu de Google. Absent = la prochaine question démarre
   *  une conversation neuve. */
  interactionId?: string;
  /** Empreinte du programme que cet échange connaît : s'il a changé depuis
   *  (ici ou ailleurs dans l'appli), on repart d'un échange neuf. */
  programStamp?: string;
}

/** Empreinte courte d'un programme envoyé au coach (hachage djb2). */
export const programStampOf = (program: CoachProgramView): string => {
  let hash = 5381;
  for (const char of JSON.stringify(program)) hash = (hash * 33 + char.charCodeAt(0)) | 0;
  return String(hash);
};

/** Au-delà, on oublie les plus vieux messages : c'est de l'affichage, et le
 *  contexte réel vit chez Google, pas dans cette liste. */
const CHAT_MAX_MESSAGES = 60;

const EMPTY_CHAT: ChatState = { messages: [] };

export const readChat = (): ChatState => {
  try {
    const raw = localStorage.getItem(CHAT_STORAGE);
    if (!raw) return EMPTY_CHAT;
    const parsed = JSON.parse(raw) as ChatState;
    return Array.isArray(parsed?.messages) ? parsed : EMPTY_CHAT;
  } catch {
    return EMPTY_CHAT;
  }
};

export const writeChat = (state: ChatState): void => {
  try {
    const trimmed: ChatState = {
      ...state,
      messages: state.messages.slice(-CHAT_MAX_MESSAGES).map((message) => {
        const np = message.nouveauProgramme;
        if (!np || np.statut === 'en-attente' || !np.program) return message;
        // Décision prise : l'aperçu suffit à garder une trace lisible, le
        // programme construit ne sert plus à rien.
        const { program: _drop, ...reste } = np;
        return { ...message, nouveauProgramme: reste };
      }),
    };
    localStorage.setItem(CHAT_STORAGE, JSON.stringify(trimmed));
  } catch {
    // Pas de stockage : la conversation reste à l'écran, elle ne survivra
    // juste pas à un rechargement.
  }
};

export const clearChat = (): void => {
  try {
    localStorage.removeItem(CHAT_STORAGE);
  } catch {
    // Rien à faire de plus.
  }
};

// ─── État de l'écran Coach ────────────────────────────────────────────────
//
// Une réponse peut mettre jusqu'à 50 s à arriver, et l'écran a le temps d'être
// quitté puis rouvert. La conversation et les attentes vivent donc ici, hors du
// composant : sinon la réponse tombe dans un écran démonté et le suivant
// réécrit le stockage par-dessus. Rien de tout ça n'est synchronisé.

interface CoachSession {
  chat: ChatState;
  /** Texte en cours de saisie ; reçoit aussi la question qui n'est pas partie. */
  question: string;
  asking: boolean;
  chatError: string | null;
  /** Question à renvoyer avec « Réessayer ». */
  failedQuestion: string | null;
  /** Incrémenté par « Effacer » : une réponse qui arrive après n'a plus de question. */
  epoch: number;
  brief: CachedBrief | null;
  briefLoading: boolean;
  briefError: string | null;
  needsKey: boolean;
}

export const useCoachSession = create<CoachSession>(() => ({
  chat: readChat(),
  question: '',
  asking: false,
  chatError: null,
  failedQuestion: null,
  epoch: 0,
  brief: readCachedBrief(),
  briefLoading: false,
  briefError: null,
  needsKey: false,
}));

/** Toujours partir de la conversation du moment : pendant l'attente, une
 *  proposition a pu être traitée, et elle redeviendrait « en attente ». */
export const commitChat = (update: (prev: ChatState) => ChatState): void => {
  const chat = update(useCoachSession.getState().chat);
  useCoachSession.setState({ chat });
  writeChat(chat);
};

export const resetChat = (): void => {
  clearChat();
  useCoachSession.setState((s) => ({
    chat: { messages: [] }, asking: false, chatError: null, failedQuestion: null, epoch: s.epoch + 1,
  }));
};

interface SendChatOptions {
  digest: CoachDigest;
  question: string;
  previousInteractionId?: string;
  /** Les derniers messages AVANT cette question : Groq, qui ne garde aucun historique, en a besoin. */
  history?: CoachChatTurn[];
  apiKey?: string;
  /** Programme actuel : sans lui, le coach ne peut proposer aucune
   *  modification (il n'a pas les identifiants réels). */
  program?: CoachProgramView;
  /** Index du catalogue (`buildCatalogIndex`) : sans lui le coach ne peut pas
   *  désigner un exercice existant. */
  catalog?: string[];
}

/** Envoie un message de la conversation. Repart d'une conversation neuve, une
 *  seule fois, si Google a oublié l'échange précédent. */
export const sendChatMessage = async (options: SendChatOptions): Promise<CoachAiResponse> => {
  const { digest, question, previousInteractionId, history, apiKey, program, catalog } = options;

  // Programme et catalogue partent à chaque message : en cours de conversation,
  // c'est le serveur qui sait s'il faut les transmettre (Google saturé, Groq
  // prend le relais et n'a rien gardé).
  const first = await requestCoachAi({
    mode: 'chat', digest, question, previousInteractionId, history, apiKey, program, catalog,
  });

  if (!first.ok && first.code === 'CONVERSATION_PERDUE') {
    // Conversation neuve : le programme repart avec, sinon le coach perdrait
    // la capacité de proposer des modifications au milieu d'une discussion.
    return requestCoachAi({ mode: 'chat', digest, question, history, apiKey, program, catalog });
  }
  return first;
};

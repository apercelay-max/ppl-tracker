import { supabase } from './supabaseClient';
import { useWorkoutStore } from '../store/workoutStore';

export interface RemoteRow {
  data: Record<string, unknown>;
  updated_at: string;
}

// Zustand/persist connaît déjà la liste exacte des champs à sauvegarder
// (voir `partialize` dans workoutStore.ts) — on la réutilise telle quelle
// via l'API publique `persist.getOptions()` plutôt que de la dupliquer ici
// (sinon un champ ajouté plus tard à `partialize` serait oublié côté sync).
export const getLocalSnapshot = (): Record<string, unknown> => {
  const persistApi = (useWorkoutStore as unknown as {
    persist: { getOptions: () => { partialize?: (state: unknown) => unknown } };
  }).persist;
  const state = useWorkoutStore.getState();
  const options = persistApi.getOptions();
  const snapshot = options.partialize ? options.partialize(state) : state;
  return snapshot as Record<string, unknown>;
};

// Applique un instantané reçu du cloud sur le store local. `setState` en
// mode non destructif fusionne les clés fournies avec l'état existant —
// les fonctions (actions) et les clés absentes du snapshot restent
// intactes, seules les données synchronisées sont remplacées.
//
// Le snapshot passe d'abord par le `merge` du store, comme un chargement depuis
// le stockage local : un cloud écrit par une version plus ancienne n'a pas les
// clés ajoutées depuis (salles, barre de menus…) et un setState brut les
// laissait undefined (crash à l'affichage), sans compter que le registre des
// séances importées (getWorkout) n'était pas rafraîchi.
export const applyRemoteSnapshot = (data: Record<string, unknown>) => {
  if (!data || typeof data !== 'object') return;
  const persistApi = (useWorkoutStore as unknown as {
    persist: { getOptions: () => { merge?: (persisted: unknown, current: unknown) => unknown } };
  }).persist;
  const { merge } = persistApi.getOptions();
  const next = merge ? (merge(data, useWorkoutStore.getState()) as Record<string, unknown>) : data;
  useWorkoutStore.setState(next);
};

// Clé locale (jamais synchronisée) : compte pour lequel le choix « cloud ou cet
// appareil » a été fait ici.
export const RESOLVED_KEY = 'ppl-tracker-sync-resolved-user';

/** Vrai quand les données de cet appareil sont bien celles de ce compte. Tant que
 *  ce n'est pas le cas, rien ne doit partir en son nom (cloud, binôme). */
export const isSyncResolved = (userId: string): boolean => {
  try { return localStorage.getItem(RESOLVED_KEY) === userId; } catch { return false; }
};

// Clés triées : le même état doit donner la même empreinte après un rechargement
// ou un passage par la base, qui ne gardent pas l'ordre des clés.
const stableJson = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map((x) => stableJson(x === undefined ? null : x)).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
};

/** Empreinte des données (FNV-1a), pour savoir si l'appareil a du neuf à envoyer.
 *  Sans `timer` : un minuteur de repos n'est pas une modification à sauvegarder. */
export const hashSnapshot = (data: Record<string, unknown>): string => {
  const text = stableJson({ ...data, timer: undefined });
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${(h >>> 0).toString(36)}-${text.length}`;
};

/** Ce que la fenêtre de conflit a besoin de savoir en plus de la date du cloud. */
export interface ConflictInfo {
  /** Les données de cet appareil viennent d'un autre compte. */
  otherAccount: boolean;
  /** `null` : rien dans le cloud pour ce compte. */
  cloud: { sessions: number; lastDate: number | null } | null;
}

let conflictInfo: ConflictInfo = { otherAccount: false, cloud: null };
export const getConflictInfo = (): ConflictInfo => conflictInfo;
export const setConflictInfo = (info: ConflictInfo): void => { conflictInfo = info; };

export const summarizeHistory = (history: unknown): { sessions: number; lastDate: number | null } => {
  const list = Array.isArray(history) ? (history as { date?: number }[]) : [];
  const last = list.reduce((max, e) => (typeof e?.date === 'number' && e.date > max ? e.date : max), 0);
  return { sessions: list.length, lastDate: last || null };
};

// Sans limite de temps, une requête figée bloquerait tous les envois suivants.
const timeoutSignal = (): AbortSignal => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 60_000);
  return controller.signal;
};

/** Lit la ligne du cloud. `null` = aucune donnée pour ce compte (cas normal d'une
 *  première synchro). Une lecture qui ÉCHOUE (réseau, session expirée) LÈVE : la
 *  traiter comme « rien dans le cloud » ferait pousser les données de cet
 *  appareil par-dessus celles du cloud. */
export const fetchRemoteData = async (userId: string): Promise<RemoteRow | null> => {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('app_data')
    .select('data, updated_at')
    .eq('user_id', userId)
    .abortSignal(timeoutSignal())
    .maybeSingle();
  if (error) {
    console.error('fetchRemoteData', error);
    throw new Error('remote-read-failed');
  }
  return (data as RemoteRow | null) ?? null;
};

/** Date de la ligne du cloud, sans rapatrier les données (contrôle au retour au premier plan). */
export const fetchRemoteUpdatedAt = async (userId: string): Promise<string | null> => {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('app_data')
    .select('updated_at')
    .eq('user_id', userId)
    .abortSignal(timeoutSignal())
    .maybeSingle();
  if (error) throw new Error('remote-read-failed');
  return (data as { updated_at: string } | null)?.updated_at ?? null;
};

/** `stale` : le cloud n'est plus dans l'état attendu, rien n'a été écrit. */
export type PushResult = { status: 'ok'; updatedAt: string } | { status: 'stale' } | { status: 'error' };

/** Envoie les données au cloud.
 *  - `expected` = dates du cloud que cet appareil connaît : on n'écrit que si la
 *    ligne en porte encore une, pour ne pas écraser la séance d'un autre appareil ;
 *  - `expected` vide : première synchro, on crée la ligne sans en remplacer une ;
 *  - `expected` = null : remplacement choisi par l'utilisateur. */
export const pushRemoteData = async (
  userId: string,
  data: Record<string, unknown>,
  updatedAt: string,
  expected: string[] | null,
): Promise<PushResult> => {
  if (!supabase) return { status: 'error' };
  try {
    const table = supabase.from('app_data');
    const row = { user_id: userId, data, updated_at: updatedAt };
    const query = expected && expected.length > 0
      ? table.update({ data, updated_at: updatedAt }).eq('user_id', userId).in('updated_at', expected)
      : table.upsert(row, { ignoreDuplicates: expected !== null });
    const { data: written, error } = await query.select('updated_at').abortSignal(timeoutSignal());
    if (error) {
      console.error('pushRemoteData', error);
      return { status: 'error' };
    }
    const at = (written as { updated_at: string }[] | null)?.[0]?.updated_at;
    return at ? { status: 'ok', updatedAt: at } : { status: 'stale' };
  } catch (err) {
    console.error('pushRemoteData', err);
    return { status: 'error' };
  }
};

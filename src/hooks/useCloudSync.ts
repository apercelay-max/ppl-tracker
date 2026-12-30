import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from './useAuth';
import { useStorageStatus, useWorkoutStore } from '../store/workoutStore';
import { saveBackup } from '../lib/localBackups';
import {
  RESOLVED_KEY, isSyncResolved, fetchRemoteData, fetchRemoteUpdatedAt, pushRemoteData,
  getLocalSnapshot, applyRemoteSnapshot, hashSnapshot, setConflictInfo, summarizeHistory,
} from '../lib/sync';
import type { RemoteRow, PushResult } from '../lib/sync';
import { mergeSnapshots } from '../lib/syncMerge';
import { readStoredApiKey, resetChat, useCoachSession, writeCachedBrief, writeStoredApiKey } from '../utils/coachAi';
import { writeCachedDaily } from '../utils/dailyBrief';

export type SyncStatus = 'idle' | 'checking' | 'conflict' | 'syncing' | 'synced' | 'error';

export interface SyncConflict {
  remoteUpdatedAt: string;
}

// Clé locale (jamais synchronisée) : ce que cet appareil sait du cloud.
//  - `at` / `hash` : date et empreinte à la dernière synchro réussie ;
//  - `pending` : envois partis sans réponse. Ils ont pu arriver : sans ça,
//    l'appli se croirait en conflit avec elle-même à la relance.
const SEEN_KEY = 'ppl-tracker-sync-seen-updated-at';
const PUSH_DEBOUNCE_MS = 2500;
/** En pleine séance on tape sans arrêt et tout l'état repart à chaque envoi
 *  (plus d'1 Mo avec un long historique) : on attend une vraie pause. */
const PUSH_DEBOUNCE_SESSION_MS = 20_000;
/** Nouvel essai après un échec : 30 s, puis 1 min, 2 min… jusqu'à 5 min. */
const RETRY_MS = 30_000;
const RETRY_MAX_MS = 300_000;
/** Pas plus d'un contrôle du cloud au retour au premier plan toutes les 30 s. */
const FOCUS_THROTTLE_MS = 30_000;

interface Mark { at: string; hash?: string }
interface Seen extends Mark { pending?: Mark[] }

// Stockage plein : la marque reste en mémoire. L'écrire ferait croire à la
// relance que les données (restées anciennes) sont plus neuves que le cloud.
let unsavedSeen: { userId: string; seen: Seen } | null = null;

const readSeen = (userId: string): Seen | null => {
  if (unsavedSeen?.userId === userId) return unsavedSeen.seen;
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Seen> & { userId?: string };
    if (parsed.userId !== userId || typeof parsed.at !== 'string') return null;
    return { at: parsed.at, hash: parsed.hash, pending: Array.isArray(parsed.pending) ? parsed.pending : [] };
  } catch { return null; }
};

const writeSeen = (userId: string, seen: Seen) => {
  unsavedSeen = { userId, seen };
  if (useStorageStatus.getState().full) return;
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify({ userId, ...seen }));
    unsavedSeen = null;
  } catch { /* stockage indisponible */ }
};

/** Retrouve la date du cloud parmi celles que cet appareil connaît. On compare les
 *  instants (Supabase et notre horloge n'écrivent pas la date avec le même format),
 *  à l'égalité : l'horloge d'un autre appareil peut être en retard. */
const findMark = (seen: Seen | null, remoteUpdatedAt: string): Mark | null => {
  if (!seen) return null;
  const remote = Date.parse(remoteUpdatedAt);
  return [seen, ...(seen.pending ?? [])].find((m) => Date.parse(m.at) === remote) ?? null;
};

const readResolved = (): string | null => {
  try { return localStorage.getItem(RESOLVED_KEY); } catch { return null; }
};
const markResolved = (userId: string) => {
  try { localStorage.setItem(RESOLVED_KEY, userId); } catch { /* stockage indisponible */ }
};

const localHash = () => hashSnapshot(getLocalSnapshot());

/** Une séance en cours ici ne doit pas être remplacée sans demander. */
const sessionRunning = () => {
  const s = useWorkoutStore.getState().session;
  return !!s && !s.isComplete;
};

/** Téléphone partagé : la conversation, les bilans et la clé IA du compte
 *  précédent ne doivent pas passer au suivant. */
const forgetCoachData = () => {
  resetChat();
  writeCachedBrief(null);
  writeCachedDaily(null);
  useCoachSession.setState({ brief: null, briefError: null, briefLoading: false, question: '', needsKey: false });
  if (readStoredApiKey() && window.confirm('Une clé IA de l\'autre compte est enregistrée sur cet appareil. La supprimer ? (Annuler pour la garder)')) {
    writeStoredApiKey('');
  }
};

/** Les données d'un appareil neuf (pour « Commencer à zéro »). */
const emptySnapshot = (): Record<string, unknown> => {
  const api = useWorkoutStore as unknown as {
    getInitialState: () => unknown;
    persist: { getOptions: () => { partialize?: (state: unknown) => unknown } };
  };
  const initial = api.getInitialState();
  return (api.persist.getOptions().partialize?.(initial) ?? initial) as Record<string, unknown>;
};

/** Changement de compte : un cloud ancien n'a pas tous les champs, et ceux qui
 *  manquent gardaient les valeurs du compte précédent (notes, pesées…). */
const otherAccountSnapshot = (remote: Record<string, unknown>): Record<string, unknown> => {
  const base = { ...emptySnapshot() };
  // Ceux-là, le `merge` du store les déduit des anciennes données quand ils manquent.
  for (const key of ['mesocycleId', 'themeMode', 'gyms', 'activeGymId', 'plateHelperEnabled',
    'totalSessionsCompleted', 'totalCardioSessions', 'bestWeekStreak', 'hasCompletedOnboarding']) delete base[key];
  return { ...base, ...remote };
};

export function useCloudSync() {
  const { user } = useAuth();
  // Tout dépend de l'identifiant et pas de l'objet `user` : Supabase en fournit un
  // nouveau à chaque retour dans l'appli, ce qui annulait l'envoi en attente.
  const userId = user?.id ?? null;
  const [status, setStatus] = useState<SyncStatus>('idle');
  const [conflict, setConflict] = useState<SyncConflict | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const userRef = useRef<string | null>(null);
  // Une seule opération réseau à la fois : un envoi lent ne doit pas arriver
  // après le suivant et remettre un état ancien dans le cloud.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  // Vrai seulement après une lecture du cloud réussie (ou un choix explicite) :
  // on n'envoie jamais sans avoir d'abord vu l'état réel du cloud.
  const readOk = useRef(false);
  const inConflict = useRef(false);
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failures = useRef(0);
  const lastCheck = useRef(0);
  // Déjà mis en copie de secours par une fusion : un nouvel essai après un échec
  // ne doit pas chasser la copie d'origine (on n'en garde que quelques-unes).
  const mergeSaved = useRef<{ local?: string; remote?: string }>({});

  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const next = queue.current.then(task);
    queue.current = next.catch((err) => { console.error('useCloudSync', err); });
    return next;
  }, []);

  const clearRetry = () => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
  };

  const succeed = useCallback(() => {
    failures.current = 0;
    clearRetry();
    // Une modification faite pendant l'envoi attend encore son tour.
    setStatus(pushTimer.current ? 'syncing' : 'synced');
    setLastSyncedAt(Date.now());
  }, []);

  const openConflict = useCallback((remote: RemoteRow | null, otherAccount: boolean) => {
    inConflict.current = true;
    setConflictInfo({ otherAccount, cloud: remote ? summarizeHistory(remote.data?.history) : null });
    setConflict({ remoteUpdatedAt: remote?.updated_at ?? '' });
    setStatus('conflict');
  }, []);

  const closeConflict = useCallback(() => {
    inConflict.current = false;
    readOk.current = true;
    setConflict(null);
  }, []);

  /** Envoie l'état actuel. `expected` : voir pushRemoteData. */
  const send = useCallback(async (uid: string, expected: string[] | null): Promise<PushResult['status']> => {
    // Sauvegarde illisible : l'appli tourne à vide, ne pas l'envoyer par-dessus le cloud.
    if (useStorageStatus.getState().unreadable) return 'error';
    const data = getLocalSnapshot();
    const hash = hashSnapshot(data);
    const at = new Date().toISOString();
    const seen = readSeen(uid);
    writeSeen(uid, { at: seen?.at ?? '', hash: seen?.hash, pending: [...(seen?.pending ?? []).slice(-4), { at, hash }] });
    const result = await pushRemoteData(uid, data, at, expected);
    if (result.status === 'ok' && userRef.current === uid) writeSeen(uid, { at: result.updatedAt, hash });
    return result.status;
  }, []);

  /** Lit le cloud et décide : ne rien faire, envoyer, charger ou demander. */
  const reconcile = useCallback(async (uid: string): Promise<void> => {
    // Après chaque attente : le compte a pu être déconnecté ou remplacé.
    const gone = () => userRef.current !== uid;
    if (gone() || inConflict.current) return;

    const fail = () => {
      setStatus('error');
      clearRetry();
      const delay = Math.min(RETRY_MS * 2 ** failures.current, RETRY_MAX_MS);
      failures.current += 1;
      retryTimer.current = setTimeout(() => { void enqueue(() => reconcile(uid)); }, delay);
    };
    const sendAndReport = async (expected: string[]) => {
      const result = await send(uid, expected);
      if (gone()) return;
      if (result === 'ok') { markResolved(uid); succeed(); } else fail();
    };

    let remote: RemoteRow | null;
    try {
      remote = await fetchRemoteData(uid);
    } catch {
      // Lecture impossible ≠ cloud vide : on n'envoie RIEN, on réessaiera.
      if (!gone()) fail();
      return;
    }
    if (gone()) return;

    const resolved = isSyncResolved(uid);
    const otherAccount = !resolved && readResolved() !== null;

    if (!remote) {
      // Compte neuf sur un téléphone qui a servi à quelqu'un d'autre : on demande.
      if (otherAccount) { openConflict(null, true); return; }
      readOk.current = true;
      await sendAndReport([]);
      return;
    }

    const seen = readSeen(uid);
    const mine = localHash();
    const known = findMark(seen, remote.updated_at);

    // Même contenu des deux côtés : rien à envoyer ni à demander.
    if (!otherAccount && (hashSnapshot(remote.data) === mine || (resolved && known?.hash === mine))) {
      markResolved(uid);
      writeSeen(uid, { at: remote.updated_at, hash: mine });
      readOk.current = true;
      succeed();
      return;
    }
    // Plus aucune séance ici alors que le cloud en a : sans doute des données
    // perdues sur ce téléphone plutôt que du neuf, on demande avant d'envoyer.
    if (resolved && known && !summarizeHistory(useWorkoutStore.getState().history).sessions
      && summarizeHistory(remote.data?.history).sessions) {
      openConflict(remote, false);
      return;
    }
    // Le cloud n'a pas bougé : seul cet appareil a du neuf.
    if (resolved && known) {
      readOk.current = true;
      await sendAndReport([remote.updated_at]);
      return;
    }
    // Le cloud a bougé et rien n'a changé ici depuis : on le charge.
    if (resolved && seen?.hash === mine && !sessionRunning()) {
      await saveBackup('safety', 'Avant mise à jour depuis le cloud');
      if (gone()) return;
      if (localHash() === mine) {
        applyRemoteSnapshot(remote.data);
        writeSeen(uid, { at: remote.updated_at, hash: localHash() });
        readOk.current = true;
        succeed();
        return;
      }
    }
    // Les deux côtés ont changé : on laisse l'utilisateur choisir plutôt que
    // d'écraser silencieusement l'un ou l'autre.
    openConflict(remote, otherAccount);
  }, [enqueue, send, succeed, openConflict]);

  /** Envoi d'une modification faite sur cet appareil. */
  const pushChanges = useCallback(async (uid: string): Promise<void> => {
    if (userRef.current !== uid || inConflict.current || !readOk.current || !isSyncResolved(uid)) return;
    const seen = readSeen(uid);
    if (seen?.hash === localHash() && !seen.pending?.length) { setStatus('synced'); return; }
    const expected = [seen?.at ?? '', ...(seen?.pending ?? []).map((m) => m.at)].filter(Boolean);
    if (expected.length === 0) { await reconcile(uid); return; }
    setStatus('syncing');
    const result = await send(uid, expected);
    if (userRef.current !== uid) return;
    if (result === 'ok') succeed();
    // Refusé ou raté : reconcile relit le cloud et programme un nouvel essai si besoin.
    else await reconcile(uid);
  }, [reconcile, send, succeed]);

  // Résolution initiale : dès qu'un utilisateur est détecté (connexion ou
  // session déjà active au chargement), puis suivi de ses modifications.
  useEffect(() => {
    userRef.current = userId;
    readOk.current = false;
    inConflict.current = false;
    failures.current = 0;
    mergeSaved.current = {};
    setConflict(null);
    if (!userId) { setStatus('idle'); return; }

    setStatus('checking');
    void enqueue(() => reconcile(userId));

    /** Envoie tout de suite ce qui attendait la fin du délai. */
    const flush = () => {
      if (!pushTimer.current) return;
      clearTimeout(pushTimer.current);
      pushTimer.current = null;
      void enqueue(() => pushChanges(userId));
    };

    const { partialize } = (useWorkoutStore as unknown as {
      persist: { getOptions: () => { partialize?: (state: unknown) => unknown } };
    }).persist.getOptions();
    const persisted = (state: unknown) => (partialize?.(state) ?? state) as Record<string, unknown>;

    const unsubscribe = useWorkoutStore.subscribe((state, previous) => {
      const now = persisted(state);
      const before = persisted(previous);
      if (!Object.keys(now).some((k) => k !== 'timer' && now[k] !== before[k])) return;
      if (inConflict.current || !readOk.current) return;
      if (pushTimer.current) clearTimeout(pushTimer.current);
      // Fin de séance : on envoie tout de suite. Quitter l'appli aussi (voir onVisibility).
      const running = (s: typeof state) => !!s.session && !s.session.isComplete;
      const delay = running(state) ? PUSH_DEBOUNCE_SESSION_MS : running(previous) ? 0 : PUSH_DEBOUNCE_MS;
      pushTimer.current = setTimeout(flush, delay);
      setStatus('syncing');
    });

    const retryNow = () => {
      if (!retryTimer.current) return false;
      clearRetry();
      failures.current = 0;
      void enqueue(() => reconcile(userId));
      return true;
    };

    const onVisibility = () => {
      // Téléphone verrouillé ou appli quittée : le délai ne se terminerait pas.
      if (document.visibilityState === 'hidden') { flush(); return; }
      if (retryNow() || !readOk.current || inConflict.current) return;
      if (Date.now() - lastCheck.current < FOCUS_THROTTLE_MS) return;
      lastCheck.current = Date.now();
      // Un autre appareil a pu enregistrer pendant que celui-ci dormait.
      void enqueue(async () => {
        try {
          const at = await fetchRemoteUpdatedAt(userId);
          if (userRef.current !== userId || (at && findMark(readSeen(userId), at))) return;
        } catch { return; }
        await reconcile(userId);
      });
    };
    const onOnline = () => { retryNow(); };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    window.addEventListener('online', onOnline);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('online', onOnline);
      if (pushTimer.current) clearTimeout(pushTimer.current);
      pushTimer.current = null;
      clearRetry();
    };
  }, [userId, enqueue, reconcile, pushChanges]);

  // Les deux choix renvoient `false` s'ils n'ont pas pu aller au bout : la
  // fenêtre reste alors ouverte et rien n'est marqué comme résolu.
  const resolveUseCloud = useCallback((): Promise<boolean> => enqueue(async () => {
    const uid = userRef.current;
    if (!uid) return false;
    let remote: RemoteRow | null;
    try { remote = await fetchRemoteData(uid); } catch { return false; }
    if (userRef.current !== uid) return false;

    const otherAccount = !isSyncResolved(uid) && readResolved() !== null;
    if (remote || otherAccount) {
      // Les données de cet appareil vont être remplacées : on en garde une copie.
      await saveBackup('safety', remote ? 'Avant remplacement par les données du cloud' : 'Avant de repartir de zéro');
      if (userRef.current !== uid) return false;
      applyRemoteSnapshot(!remote ? emptySnapshot()
        : otherAccount ? otherAccountSnapshot(remote.data) : remote.data);
    }
    if (otherAccount) forgetCoachData();
    if (remote) writeSeen(uid, { at: remote.updated_at, hash: localHash() });
    markResolved(uid);
    closeConflict();
    if (!remote) await reconcile(uid);
    else succeed();
    return true;
  }), [enqueue, reconcile, closeConflict, succeed]);

  const resolveUseDevice = useCallback((): Promise<boolean> => enqueue(async () => {
    const uid = userRef.current;
    if (!uid) return false;
    let remote: RemoteRow | null;
    try { remote = await fetchRemoteData(uid); } catch { return false; }
    if (userRef.current !== uid) return false;
    // Le cloud va être écrasé : on le garde d'abord en copie de secours.
    if (remote) {
      await saveBackup('safety', 'Cloud avant remplacement par cet appareil', JSON.stringify({ state: remote.data, version: 0 }));
      if (userRef.current !== uid) return false;
    }
    const result = await send(uid, null);
    if (userRef.current !== uid || result !== 'ok') return false;
    markResolved(uid);
    closeConflict();
    succeed();
    return true;
  }), [enqueue, send, closeConflict, succeed]);

  /** Garde les séances des deux côtés. Réessayer après un échec est sans danger :
   *  fusionner deux fois donne le même résultat. */
  const resolveMerge = useCallback((): Promise<boolean> => enqueue(async () => {
    const uid = userRef.current;
    if (!uid || useStorageStatus.getState().unreadable) return false;
    // Les données d'une autre personne ne se mélangent pas.
    if (!isSyncResolved(uid) && readResolved() !== null) return false;
    let remote: RemoteRow | null;
    try { remote = await fetchRemoteData(uid); } catch { return false; }
    if (!remote || userRef.current !== uid) return false;

    const saved = mergeSaved.current;
    if (saved.local !== localHash()) {
      saved.local = localHash();
      await saveBackup('safety', 'Avant fusion : cet appareil');
    }
    if (saved.remote !== remote.updated_at) {
      saved.remote = remote.updated_at;
      await saveBackup('safety', 'Avant fusion : le cloud', JSON.stringify({ state: remote.data, version: 0 }));
    }
    if (userRef.current !== uid) return false;
    try {
      applyRemoteSnapshot(mergeSnapshots(getLocalSnapshot(), remote.data));
    } catch (err) {
      console.error('resolveMerge', err);
      return false;
    }
    saved.local = localHash();
    // Seulement si le cloud n'a pas bougé depuis la lecture : sinon on relira tout.
    const result = await send(uid, [remote.updated_at]);
    if (userRef.current !== uid || result !== 'ok') return false;
    mergeSaved.current = {};
    markResolved(uid);
    closeConflict();
    succeed();
    return true;
  }), [enqueue, send, closeConflict, succeed]);

  return { status, conflict, resolveUseCloud, resolveUseDevice, resolveMerge, lastSyncedAt };
}

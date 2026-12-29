// ─── Binôme — état partagé et envoi des séances ────────────────────────────
//
// DEUX HOOKS, DEUX RÔLES :
//
//   - `useBinomeSync()` est monté UNE fois, dans App. Il charge l'état du
//     binôme, le rafraîchit quand l'app revient au premier plan, et envoie
//     chaque séance terminée. Comme le coach vocal, il n'est branché sur aucun
//     bouton : il OBSERVE l'historique et réagit quand une entrée apparaît.
//     finishSession n'a donc rien à savoir du binôme.
//
//   - `useBinome()` est appelé par les écrans (accueil, réglages) qui veulent
//     AFFICHER l'état. Il lit un mini-store Zustand non persisté : les deux
//     écrans voient exactement le même état sans contexte React, et un
//     rafraîchissement déclenché depuis les réglages met l'accueil à jour.
//
// POURQUOI UN STORE SÉPARÉ DU STORE PRINCIPAL : l'état du binôme appartient au
// serveur. Le mettre dans workoutStore le ferait persister dans localStorage
// et synchroniser dans app_data — on afficherait au démarrage l'anneau du
// partenaire d'il y a trois jours comme s'il était à jour.

import { useCallback, useEffect, useRef } from 'react';
import { create } from 'zustand';
import { useAuth } from './useAuth';
import { useWorkoutStore } from '../store/workoutStore';
import { getWorkout } from '../data/workouts';
import { fetchBinomeState, isBinomeAvailable, logSession, type BinomeState } from '../lib/binome';
import { isSyncResolved } from '../lib/sync';

interface BinomeStore {
  state: BinomeState | null;
  loading: boolean;
  error: string | null;
  set: (patch: Partial<Omit<BinomeStore, 'set'>>) => void;
}

const useBinomeStore = create<BinomeStore>((set) => ({
  state: null,
  loading: false,
  error: null,
  set: (patch) => set(patch),
}));

/** Recharge l'état depuis le serveur. Exporté pour les écrans qui viennent de
 *  modifier le binôme (accepter, quitter) et doivent voir le résultat.
 *  Renvoie le nouvel état, ou null si le serveur n'a pas répondu. */
export const refreshBinome = async (): Promise<BinomeState | null> => {
  if (!isBinomeAvailable()) return null;
  const { set } = useBinomeStore.getState();
  set({ loading: true });
  const r = await fetchBinomeState();
  if (r.ok) set({ state: r.data, loading: false, error: null });
  else set({ loading: false, error: r.message });
  return r.ok ? r.data : null;
};

export const useBinome = () => {
  const state = useBinomeStore((s) => s.state);
  const loading = useBinomeStore((s) => s.loading);
  const error = useBinomeStore((s) => s.error);
  return { state, loading, error, refresh: refreshBinome, available: isBinomeAvailable() };
};

// ─── Invitation reçue ──────────────────────────────────────────────────────
//
// Le code lu dans l'URL est rangé en sessionStorage, pas en localStorage : une
// invitation n'a pas à survivre à la fermeture de l'onglet. Et on le garde le
// temps qu'il faut pour se connecter ou créer un compte, ce qui peut prendre
// plusieurs écrans.

const PENDING_INVITE_KEY = 'ppl-binome-invite';

export const getPendingInvite = (): string | null => {
  try { return sessionStorage.getItem(PENDING_INVITE_KEY); } catch { return null; }
};
export const setPendingInvite = (code: string): void => {
  try { sessionStorage.setItem(PENDING_INVITE_KEY, code); } catch { /* navigation privée */ }
};
export const clearPendingInvite = (): void => {
  try { sessionStorage.removeItem(PENDING_INVITE_KEY); } catch { /* rien à faire */ }
};

/** Code tapé ou collé à la main, sinon null. Tirets, espaces et minuscules sont
 *  tolérés. Le lien entier aussi : c'est souvent lui qu'on copie d'un message. */
export const parseInviteCode = (saisie: string): string | null => {
  const brut = /[?&]binome=([^&#\s]*)/i.exec(saisie)?.[1] ?? saisie;
  const code = brut.toUpperCase().replace(/[^0-9A-F]/g, '');
  return code.length === 12 ? code : null;
};

// ─── Séances déjà envoyées ─────────────────────────────────────────────────
//
// Par utilisateur : deux comptes sur le même téléphone ne partagent pas cette
// liste. Elle ne vaut que pour le binôme en cours (`depuis`) : quitter un binôme
// efface l'activité côté serveur, il faut donc tout renvoyer au suivant. Le
// serveur déduplique aussi (unique user_id + session_key) — cette liste locale
// évite surtout de renvoyer 50 appels à chaque ouverture.

const LOGGED_CAP = 200;
const loggedKey = (userId: string) => `ppl-binome-logged:${userId}`;

const readLogged = (userId: string, depuis: string): Set<string> => {
  try {
    const saved = JSON.parse(localStorage.getItem(loggedKey(userId)) ?? 'null');
    return new Set(saved?.depuis === depuis ? (saved.ids as string[]) : []);
  }
  catch { return new Set(); }
};
const writeLogged = (userId: string, depuis: string, ids: Set<string>): void => {
  try { localStorage.setItem(loggedKey(userId), JSON.stringify({ depuis, ids: [...ids].slice(-LOGGED_CAP) })); }
  catch { /* stockage plein : le serveur dédupliquera */ }
};

/** Même fenêtre que binome_log_session côté serveur : au-delà, il refuse. */
const SHARE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
/** Pas plus d'un rafraîchissement au retour au premier plan toutes les 30 s. */
const FOCUS_THROTTLE_MS = 30_000;

export const useBinomeSync = (): void => {
  const { user } = useAuth();
  const history = useWorkoutStore((s) => s.history);
  const etat = useBinomeStore((s) => s.state);
  const depuis = etat?.connecte && etat.en_binome ? etat.depuis : null;

  const sending = useRef(false);
  const lastFocusRefresh = useRef(0);

  // ── Chargement, et remise à zéro à la déconnexion ──
  useEffect(() => {
    if (!user) {
      useBinomeStore.getState().set({ state: null, error: null, loading: false });
      return;
    }
    void refreshBinome();
  }, [user?.id]);

  // ── Retour au premier plan : l'anneau du partenaire a pu bouger ──
  useEffect(() => {
    if (!user) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastFocusRefresh.current < FOCUS_THROTTLE_MS) return;
      lastFocusRefresh.current = now;
      void refreshBinome();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [user?.id]);

  // ── Envoi des séances ──
  const sendPending = useCallback(async (userId: string, depuis: string) => {
    // Tant que le choix de synchro n'est pas fait, les séances de l'appareil
    // peuvent être celles d'un autre compte : rien ne part au binôme.
    if (sending.current || !isSyncResolved(userId)) return;
    sending.current = true;
    try {
      const logged = readLogged(userId, depuis);
      const cutoff = Date.now() - SHARE_WINDOW_MS;
      // Du plus ancien au plus récent : si l'envoi s'interrompt, ce qui reste
      // à envoyer est la fin de la liste, pas des trous au milieu.
      const pending = history
        .filter((e) => e.date >= cutoff && !logged.has(e.id))
        .sort((a, b) => a.date - b.date);

      let added = false;
      for (const entry of pending) {
        const r = await logSession({
          id: entry.id,
          date: entry.date,
          durationMs: entry.durationMs,
          tonnage: entry.tonnage,
          dayName: getWorkout(entry.dayId)?.name ?? 'Séance',
        });
        // Erreur réseau : on s'arrête, on réessaiera au prochain déclencheur.
        // On ne marque PAS la séance comme envoyée, sinon elle serait perdue.
        if (!r.ok) break;
        logged.add(entry.id);
        if (r.data) added = true;
      }
      writeLogged(userId, depuis, logged);
      if (added) await refreshBinome();
    } finally {
      sending.current = false;
    }
  }, [history]);

  // Déclenché quand une séance s'ajoute à l'historique, et à l'entrée en
  // binôme — ce qui remplit les anneaux dès l'association avec les séances des
  // 7 derniers jours au lieu de les laisser vides jusqu'à la prochaine.
  // `etat` change à chaque rafraîchissement : c'est ce qui relance un envoi
  // resté en attente (réseau coupé, choix de synchro fait entre-temps).
  useEffect(() => {
    if (!user || !depuis) return;
    void sendPending(user.id, depuis);
  }, [user?.id, etat, history.length, history[0]?.id, sendPending]);
};

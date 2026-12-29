import type { BodyWeightEntry, CardioEntry, HistoryEntry, WorkoutSession } from '../data/types';
import type { Program } from '../data/programs';
import { getBaseWorkout } from '../data/workouts';
import { HISTORY_LIMIT, longestWeekStreak } from '../store/workoutStore';

// ─── Fusion de deux appareils ───────────────────────────────────────────────
// Une séance notée hors ligne sur le téléphone et une autre sur l'iPad : choisir
// un côté en faisait perdre une. Chaque séance a un identifiant unique, on peut
// donc garder les deux. Fonction pure : elle ne lit et n'écrit rien d'autre que
// ce qu'on lui donne, et la refaire sur son propre résultat ne change rien.

type Snapshot = Record<string, unknown>;
type Dated = { id?: string; date: number };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isDated = (v: unknown): v is Dated => isObject(v) && Number.isFinite(v.date);
const hasId = (v: unknown): v is { id: string } => isObject(v) && typeof v.id === 'string';
const isProgram = (v: unknown): v is Program => hasId(v) && Array.isArray((v as unknown as Program).workouts);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Une liste absente est vide (vieille sauvegarde). Une liste devenue autre chose lève :
 *  la croire vide ferait disparaître ces données du cloud. */
const listOf = <T,>(data: Snapshot, key: string, valid: (v: unknown) => v is T): T[] => {
  const value = data[key];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`Fusion impossible : ${key}`);
  return value.filter(valid);
};

const recordOf = (data: Snapshot, key: string): Record<string, unknown> => {
  const value = data[key];
  return isObject(value) ? value : {};
};

const keyOf = (e: Dated): string => e.id ?? `sans-id-${e.date}`;

/** Marques de suppression (> 0) ou de remise en place (< 0) : la plus récente l'emporte. */
const mergeDeletedIds = (local: Snapshot, remote: Snapshot): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const [id, at] of [...Object.entries(recordOf(local, 'deletedIds')), ...Object.entries(recordOf(remote, 'deletedIds'))]) {
    const value = num(at);
    if (!value) continue;
    const known = out[id] ?? 0;
    // Au même instant, on garde l'élément plutôt que de l'effacer.
    if (Math.abs(value) > Math.abs(known) || value === -Math.abs(known)) out[id] = value;
  }
  return out;
};

/** La même séance des deux côtés : la dernière corrigée à la main, sinon celle d'ici,
 *  complétée par ce qui n'a été saisi que sur l'autre appareil. */
const mergeHistoryEntry = (mine: HistoryEntry, other: HistoryEntry): HistoryEntry => {
  const editedAt = (e: HistoryEntry) => num(e.editedAt);
  if (editedAt(mine) !== editedAt(other)) return editedAt(mine) > editedAt(other) ? mine : other;
  const out = { ...mine };
  if (out.rpe === undefined && other.rpe !== undefined) out.rpe = other.rpe;
  if (!out.note && other.note) out.note = other.note;
  // La charge dépend de l'effort : on ne prend pas celle d'un autre effort.
  if (out.trainingLoad === undefined && other.trainingLoad !== undefined && out.rpe === other.rpe) out.trainingLoad = other.trainingLoad;
  return out;
};

const mergeDated = <T extends Dated>(
  mine: T[], others: T[], deleted: Record<string, number>, same: (a: T, b: T) => T = (a) => a,
): T[] => {
  const byId = new Map<string, T>();
  for (const e of mine) if (!byId.has(keyOf(e))) byId.set(keyOf(e), e);
  const seen = new Set<string>();
  for (const e of others) {
    const key = keyOf(e);
    if (seen.has(key)) continue;
    seen.add(key);
    const known = byId.get(key);
    byId.set(key, known ? same(known, e) : e);
  }
  return [...byId.entries()]
    .filter(([key]) => !(deleted[key] > 0))
    // À date égale, l'identifiant départage : le résultat ne dépend pas du côté.
    .sort(([ka, a], [kb, b]) => b.date - a.date || (ka < kb ? -1 : ka > kb ? 1 : 0))
    .slice(0, HISTORY_LIMIT)
    .map(([, e]) => e);
};

const unionById = <T extends { id: string }>(...lists: T[][]): T[] => {
  const byId = new Map<string, T>();
  for (const item of lists.flat()) if (!byId.has(item.id)) byId.set(item.id, item);
  return [...byId.values()];
};

/** Compteur « depuis toujours » : il dépasse la liste quand de vieilles séances en sont sorties.
 *  Pour chaque côté : son total, moins ses séances retirées, plus celles que l'autre apporte. */
const mergeTotal = (
  key: string, sides: { data: Snapshot; list: Dated[] }[], merged: Dated[], deleted: Record<string, number>,
): number => Math.max(merged.length, ...sides.map(({ data, list }) => {
  const own = new Set(list.map(keyOf));
  const removed = [...own].filter((id) => deleted[id] > 0).length;
  const brought = merged.filter((e) => !own.has(keyOf(e))).length;
  const total = typeof data[key] === 'number' ? num(data[key]) : list.length;
  return total - removed + brought;
}));

/** Réunit les données de cet appareil (`local`) et du compte (`remote`). Les réglages
 *  restent ceux de cet appareil. */
export const mergeSnapshots = (local: Snapshot, remote: Snapshot): Snapshot => {
  const deletedIds = mergeDeletedIds(local, remote);

  const localHistory = listOf<HistoryEntry>(local, 'history', isDated as (v: unknown) => v is HistoryEntry);
  const remoteHistory = listOf<HistoryEntry>(remote, 'history', isDated as (v: unknown) => v is HistoryEntry);
  const history = mergeDated(localHistory, remoteHistory, deletedIds, mergeHistoryEntry);

  const isCardio = isDated as (v: unknown) => v is CardioEntry;
  const localCardio = listOf<CardioEntry>(local, 'cardioHistory', isCardio);
  const remoteCardio = listOf<CardioEntry>(remote, 'cardioHistory', isCardio);
  const cardioHistory = mergeDated(localCardio, remoteCardio, deletedIds);

  const isWeight = isDated as (v: unknown) => v is BodyWeightEntry;
  const bodyWeightHistory = mergeDated(
    listOf<BodyWeightEntry>(local, 'bodyWeightHistory', isWeight),
    listOf<BodyWeightEntry>(remote, 'bodyWeightHistory', isWeight),
    deletedIds,
  );

  // Séance en cours : celle d'ici d'abord, sauf si elle a déjà été terminée (ou
  // supprimée) ailleurs. Son minuteur, sa pause et son adaptation la suivent.
  const recorded = new Set(history.map((h) => h.id));
  const owner = [local, remote].find((side) => {
    const s = side.session as WorkoutSession | null | undefined;
    if (!isObject(s) || s.isComplete) return false;
    const id = `${s.dayId}-${s.startTime}`;
    return !recorded.has(id) && !(deletedIds[id] > 0);
  });
  // Séance finie, encore affichée sur l'écran de fin de cet appareil : on n'y touche pas.
  const ended = isObject(local.session) && local.session.isComplete ? local.session : null;
  const running = owner
    ? {
      session: owner.session,
      sessionPausedAt: owner.sessionPausedAt ?? null,
      sessionAdaptation: owner.sessionAdaptation ?? null,
      timer: owner.timer ?? { isRunning: false, endTimestamp: null, totalSeconds: 0 },
    }
    : { session: ended, sessionPausedAt: null, sessionAdaptation: null, timer: { isRunning: false, endTimestamp: null, totalSeconds: 0 } };

  // Programmes : un programme supprimé mais encore cité par une séance est caché, pas
  // effacé (comme removeCustomProgram), sinon l'historique perdrait ses noms.
  const allCustom = unionById(listOf(local, 'customPrograms', isProgram), listOf(remote, 'customPrograms', isProgram));
  const customPrograms = allCustom.filter((p) => !(deletedIds[p.id] > 0));
  const visible = new Set(customPrograms.map((p) => p.id));
  const usedDays = new Set(history.map((h) => h.dayId));
  if (isObject(running.session)) usedDays.add((running.session as unknown as WorkoutSession).dayId);
  const archivedPrograms = unionById(
    listOf(local, 'archivedPrograms', isProgram),
    listOf(remote, 'archivedPrograms', isProgram),
    allCustom,
  ).filter((p) => !visible.has(p.id) && (!(deletedIds[p.id] > 0) || p.workouts.some((w) => usedDays.has(w.id))));

  // Le programme actif a été supprimé sur l'autre appareil : même repli que removeCustomProgram.
  const activeLost = allCustom.some((p) => p.id === local.activeProgramId && !visible.has(p.id));
  const activeProgramId = activeLost ? 'strict-v10' : local.activeProgramId;

  // Cycle : les séances cochées des deux côtés, mais seulement celles faites depuis le dernier
  // « jour 1 ». Les programmes de l'autre appareil ne sont pas encore connus de getBaseWorkout.
  const importedDays = new Map([...archivedPrograms, ...customPrograms].flatMap((p) => p.workouts).map((w) => [w.id, w]));
  const isDayOne = (dayId: string) => (getBaseWorkout(dayId) ?? importedDays.get(dayId))?.dayNumber === 1;
  const cycleStart = history.reduce((max, h) => (h.date > max && isDayOne(h.dayId) ? h.date : max), 0);
  const doneSince = new Set(history.filter((h) => h.date >= cycleStart).map((h) => h.dayId));
  const isText = (v: unknown): v is string => typeof v === 'string';
  // Un autre programme actif là-bas : ses coches ne parlent pas du même cycle.
  const checked = activeLost ? [] : [
    ...listOf(local, 'cycleDoneIds', isText),
    ...(remote.activeProgramId === local.activeProgramId ? listOf(remote, 'cycleDoneIds', isText) : []),
  ];
  const cycleDoneIds = [...new Set(checked)].filter((d) => doneSince.has(d));

  const goal = num(local.weeklySessionGoal);
  return {
    ...local,
    ...running,
    deletedIds,
    history,
    cardioHistory,
    bodyWeightHistory,
    customPrograms,
    archivedPrograms,
    gyms: unionById(listOf(local, 'gyms', hasId), listOf(remote, 'gyms', hasId)),
    customRestSeconds: { ...recordOf(remote, 'customRestSeconds'), ...recordOf(local, 'customRestSeconds') },
    exerciseNotes: { ...recordOf(remote, 'exerciseNotes'), ...recordOf(local, 'exerciseNotes') },
    totalSessionsCompleted: mergeTotal('totalSessionsCompleted',
      [{ data: local, list: localHistory }, { data: remote, list: remoteHistory }], history, deletedIds),
    totalCardioSessions: mergeTotal('totalCardioSessions',
      [{ data: local, list: localCardio }, { data: remote, list: remoteCardio }], cardioHistory, deletedIds),
    bestWeekStreak: Math.max(num(local.bestWeekStreak), num(remote.bestWeekStreak), goal > 0 ? longestWeekStreak(history, goal) : 0),
    activeProgramId,
    cycleDoneIds,
    trainingProfile: local.trainingProfile ?? remote.trainingProfile ?? null,
  };
};

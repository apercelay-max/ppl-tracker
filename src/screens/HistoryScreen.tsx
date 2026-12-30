import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkoutStore } from '../store/workoutStore';
import { getWorkout } from '../data/workouts';
import { getDayMeta } from '../data/programs';
import type { Program } from '../data/programs';
import { lookupExercise } from '../utils/muscleMap';
import { computeTonnage } from '../utils/training';
import { isPerformedSet } from '../utils/weight';
import { formatWithUnit } from '../utils/weight';
import { SetList, exerciseInEntry } from '../components/ExerciseHistoryView';
import { HistoryEditSheet } from '../components/HistoryEditSheet';
import type { HistoryEntry } from '../data/types';
import { EmptyState } from '../components/EmptyState';
import { IconArrowLeft, IconCalendar, IconClose, IconDumbbell, IconSearch, IconZap } from '../components/Icons';
import { GlassIcon } from '../components/GlassIcon';
import { useScreenClass } from '../hooks/useScreenClass';
import { DELETED_SESSION_NAME } from '../utils/homeProgram';

// Texte coloré : --ink fonce la teinte en thème clair, où l'orange et le vert vifs se lisent mal.
const ink = (c: string): string => `color-mix(in srgb, ${c} var(--ink, 100%), #000)`;

interface HistoryScreenProps { onBack: () => void; }

const startOfDay = (ts: number): number => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
const formatDate = (ts: number): string => {
  // Jours calendaires (et non tranches de 24 h) : une séance d'hier 21 h n'est pas « aujourd'hui ».
  const diffDays = Math.round((startOfDay(Date.now()) - startOfDay(ts)) / 86400000);
  if (diffDays <= 0) return "Aujourd'hui";
  if (diffDays === 1) return 'Hier';
  if (diffDays < 7) return `Il y a ${diffDays} j`;
  return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
};

// « 12 décembre », avec l'année si ce n'est pas la nôtre.
const formatDayMonth = (ts: number): string => new Date(ts).toLocaleDateString('fr-FR', {
  day: 'numeric', month: 'long', ...(new Date(ts).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
});
// Midi ou minuit pile, à la milliseconde près : une séance importée sans heure, on n'en invente pas.
const formatTime = (ts: number): string | null => {
  const sinceMidnight = ts - startOfDay(ts);
  return sinceMidnight === 0 || sinceMidnight === 12 * 3600000 ? null
    : new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
};

const WEEKDAY_LABELS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

type DayTypeFilter = 'all' | 'pull' | 'push' | 'legs';
const DAY_TYPE_FILTERS: { id: DayTypeFilter; label: string }[] = [
  { id: 'all', label: 'Tous' },
  { id: 'pull', label: 'Pull' },
  { id: 'push', label: 'Push' },
  { id: 'legs', label: 'Legs' },
];

const normalize = (s: string): string =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const DAY_TYPE_WORDS: [DayTypeFilter, RegExp][] = [
  ['pull', /\b(pull|tirage)\b/],
  ['push', /\b(push|poussee)\b/],
  ['legs', /\b(legs?|jambes)\b/],
];

// Le nom du jour et son étiquette d'abord : l'id d'un programme généré ne dit rien,
// et celui d'un import contient le nom du fichier (« push pull legs.csv »).
const dayTypesOf = (dayId: string, programs: Program[]): DayTypeFilter[] => {
  const text = normalize(`${getWorkout(dayId)?.name ?? ''} ${getDayMeta(dayId, programs).typeLabel}`);
  const found = DAY_TYPE_WORDS.filter(([, re]) => re.test(text)).map(([id]) => id);
  if (found.length > 0 || programs.some((p) => p.workouts.some((w) => w.id === dayId))) return found;
  const parts = dayId.toLowerCase().split('-');
  return DAY_TYPE_WORDS.map(([id]) => id).filter((id) => parts.includes(id));
};

// Calendrier mensuel des séances — vivait avant dans le Dashboard, déplacé
// ici pour que tout ce qui touche à "quand j'ai fait quoi" soit regroupé
// dans Historique plutôt qu'éparpillé entre deux écrans.
const MonthCalendar: React.FC<{ history: HistoryEntry[]; programs: Program[]; selectedDay: number | null; onPickDay: (sessions: HistoryEntry[]) => void }> = ({ history, programs, selectedDay, onPickDay }) => {
  const [monthOffset, setMonthOffset] = useState(0); // 0 = mois en cours, négatif = mois précédents
  const now = new Date();
  const viewDate = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstWeekday = new Date(year, month, 1).getDay(); // 0 = dimanche
  const startOffset = (firstWeekday + 6) % 7; // décalage pour semaine commençant lundi

  const sessionsByDay: Record<number, HistoryEntry[]> = {};
  for (const entry of history) {
    const d = new Date(entry.date);
    if (d.getFullYear() === year && d.getMonth() === month) {
      const day = d.getDate();
      (sessionsByDay[day] ??= []).push(entry);
    }
  }

  const monthLabel = viewDate.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const sessionsThisMonth = Object.values(sessionsByDay).reduce((n, list) => n + list.length, 0);

  return (
    <div style={chartCard}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <button onClick={() => setMonthOffset((m) => m - 1)} style={calNavBtn} aria-label="Mois précédent">‹</button>
        <p style={{ color: 'var(--text-secondary)', fontSize: 13, fontWeight: 700, textTransform: 'capitalize' }}>{monthLabel}</p>
        <button
          onClick={() => setMonthOffset((m) => Math.min(0, m + 1))}
          disabled={monthOffset === 0}
          aria-label="Mois suivant"
          style={{ ...calNavBtn, opacity: monthOffset === 0 ? 0.3 : 1, cursor: monthOffset === 0 ? 'default' : 'pointer' }}
        >›</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4, marginBottom: 6 }}>
        {WEEKDAY_LABELS.map((d, i) => (
          <span key={i} style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 9, fontWeight: 700 }}>{d}</span>
        ))}
      </div>
      <div key={monthOffset} style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4 }}>
        {Array.from({ length: startOffset }, (_, i) => <div key={`empty-${i}`} />)}
        {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
          const sessions = sessionsByDay[day];
          const isToday = monthOffset === 0 && day === now.getDate();
          const accent = sessions ? getDayMeta(sessions[0].dayId, programs).accent : undefined;
          const selected = selectedDay === new Date(year, month, day).getTime();
          // Rang dans la vague : les jours s'allument en diagonale (colonne + ligne).
          const slot = startOffset + day - 1;
          const props = {
            className: `cal-day${isToday ? ' cal-today' : ''}`,
            style: {
              ['--w' as string]: (slot % 7) + Math.floor(slot / 7),
              aspectRatio: '1', borderRadius: 8, padding: 0, minWidth: 0,
              display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'center', justifyContent: 'center',
              background: accent ? `${accent}25` : 'var(--bg-elevated)',
              border: isToday ? '1px solid var(--brand-1)' : '1px solid transparent',
              ...(selected ? { outline: '2px solid var(--text-primary)', outlineOffset: -1 } : {}),
            } as React.CSSProperties,
            children: <>
              <span style={{ fontSize: 11, lineHeight: '13px', fontWeight: accent ? 800 : 500, color: accent ? ink(accent) : 'var(--text-secondary)' }}>{day}</span>
              {/* Un point par séance : deux séances le même jour se voient sans toucher. */}
              {sessions && <span aria-hidden="true" style={{ display: 'flex', gap: 2 }}>
                {[...sessions].reverse().slice(0, 4).map((e) => (
                  <i key={e.id} style={{ width: 4, height: 4, borderRadius: 2, background: getDayMeta(e.dayId, programs).accent }} />
                ))}
              </span>}
            </>,
          };
          if (!sessions) return <div key={day} {...props} />;
          const names = sessions.map((e) => getWorkout(e.dayId)?.name ?? DELETED_SESSION_NAME).join(', ');
          return (
            <button key={day} type="button" {...props} aria-label={`${day} ${monthLabel}, ${sessions.length} séance${sessions.length > 1 ? 's' : ''} : ${names}`}
              aria-pressed={sessions.length > 1 ? selected : undefined}
              onClick={() => onPickDay(sessions)} />
          );
        })}
      </div>
      <p style={{ color: 'var(--text-muted)', fontSize: 11, marginTop: 10, textAlign: 'center' }}>
        {sessionsThisMonth > 0 ? `${sessionsThisMonth} séance${sessionsThisMonth > 1 ? 's' : ''} ce mois-ci` : 'Aucune séance ce mois-ci'}
      </p>
    </div>
  );
};

// Des années d'historique importé font des milliers d'éléments : on les affiche par paquets.
const PAGE_SIZE = 50;

// L'historique est déjà stocké du plus récent au plus ancien (voir
// finishSession dans workoutStore.ts) — pas besoin de re-trier ici.
export const HistoryScreen: React.FC<HistoryScreenProps> = ({ onBack }) => {
const screenClass = useScreenClass();
  const history = useWorkoutStore((s) => s.history);
  const weightUnit = useWorkoutStore((s) => s.weightUnit);
  const deleteHistoryEntry = useWorkoutStore((s) => s.deleteHistoryEntry);
  const customPrograms = useWorkoutStore((s) => s.customPrograms);
  const archivedPrograms = useWorkoutStore((s) => s.archivedPrograms);
  // Programmes supprimés compris : leurs séances gardent couleur et étiquette.
  const programs = React.useMemo(() => [...customPrograms, ...archivedPrograms], [customPrograms, archivedPrograms]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [dayFilter, setDayFilter] = useState<DayTypeFilter>('all');
  // Jour choisi dans le calendrier (minuit), seulement s'il compte plusieurs séances.
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const editEntry = editId ? history.find((e) => e.id === editId) : undefined;
  const dayChipRef = useRef<HTMLButtonElement>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [scrollToId, setScrollToId] = useState<string | null>(null);
  const changeQuery = (value: string) => { setQuery(value); setVisibleCount(PAGE_SIZE); };
  const changeFilter = (value: DayTypeFilter) => { setDayFilter(value); setVisibleCount(PAGE_SIZE); };

  // Type et couleur de chaque jour calculés une seule fois, pas à chaque lettre tapée.
  const dayInfo = useMemo(() => new Map(
    [...new Set(history.map((e) => e.dayId))].map((id) => [id, { types: dayTypesOf(id, programs), meta: getDayMeta(id, programs) }]),
  ), [history, programs]);

  // Recherche par exercice (nom résolu via le programme du jour, avec repli
  // sur l'id brut pour les programmes importés/custom absents de la liste
  // statique) + filtre rapide par type de séance (voir dayTypesOf).
  const isFiltering = query.trim() !== '' || dayFilter !== 'all' || selectedDay !== null;
  const filteredHistory = useMemo(() => {
    const q = normalize(query.trim());
    return history.filter((entry) => {
      if (selectedDay !== null && startOfDay(entry.date) !== selectedDay) return false;
      if (dayFilter !== 'all' && !dayInfo.get(entry.dayId)?.types.includes(dayFilter)) return false;
      if (!q) return true;
      const workout = getWorkout(entry.dayId);
      if (workout && normalize(workout.name).includes(q)) return true;
      return Object.keys(entry.exerciseProgress).some((exId) => {
        const exName = entry.exerciseNameOverrides?.[exId] ?? workout?.exercises.find((e) => e.id === exId)?.name ?? lookupExercise(exId)?.name ?? exId;
        return normalize(exName).includes(q);
      });
    });
  }, [history, query, dayFilter, dayInfo, selectedDay]);

  // Depuis le calendrier : on lève recherche et filtre, puis on va jusqu'à la séance,
  // ou on ne montre que ce jour s'il en compte plusieurs (un 2e appui l'annule).
  const pickDay = (sessions: HistoryEntry[]) => {
    changeQuery('');
    setDayFilter('all');
    if (sessions.length > 1) {
      const day = startOfDay(sessions[0].date);
      setOpenId(null);
      setSelectedDay(day === selectedDay ? null : day);
      return;
    }
    setSelectedDay(null);
    const entryId = sessions[0].id;
    setVisibleCount(Math.max(PAGE_SIZE, history.findIndex((e) => e.id === entryId) + 1));
    setOpenId(entryId);
    setScrollToId(entryId);
  };
  useEffect(() => {
    if (!scrollToId) return;
    document.querySelector(`[data-hist="${CSS.escape(scrollToId)}"]`)?.scrollIntoView({ block: 'start' });
    setScrollToId(null);
  }, [scrollToId]);

  // Sur téléphone la liste est sous le calendrier : sans ça, le filtre ne se verrait pas.
  useEffect(() => {
    if (selectedDay !== null) dayChipRef.current?.scrollIntoView({ block: 'start' });
  }, [selectedDay]);
  // Dernière séance du jour supprimée (ou fusion d'un autre appareil) : le filtre n'a plus d'objet.
  useEffect(() => {
    if (selectedDay !== null && !history.some((e) => startOfDay(e.date) === selectedDay)) setSelectedDay(null);
  }, [history, selectedDay]);

  // Seuls les types de séance réellement présents : pas de « Pull / Push / Legs » en Full Body.
  const presentTypes = new Set([...dayInfo.values()].flatMap((d) => d.types));
  const filters = DAY_TYPE_FILTERS.filter((f) => f.id === 'all' || f.id === dayFilter || presentTypes.has(f.id));

  return (
    <div className={screenClass} style={container}>
      <div style={scroll}>

        <div style={headerRow}>
          <button onClick={onBack} className="glass-icon" style={backBtn} aria-label="Retour"><IconArrowLeft size={17} /></button>
          <GlassIcon size={38} accent><IconCalendar size={19} /></GlassIcon>
          <div>
            <h1 style={title}>Historique</h1>
            <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 2 }}>{history.length} séance{history.length > 1 ? 's' : ''} enregistrée{history.length > 1 ? 's' : ''}</p>
          </div>
        </div>

        <div className={history.length > 0 ? 'history-layout' : undefined}>
        <div className="history-cal">
          <MonthCalendar history={history} programs={programs} selectedDay={selectedDay} onPickDay={pickDay} />
        </div>
        <div style={{ minWidth: 0 }}>

        {history.length > 0 && (
          <>
            <div style={searchWrap}>
              <IconSearch size={14} color="var(--text-dim)" />
              <input
                value={query}
                onChange={(e) => changeQuery(e.target.value)}
                placeholder="Rechercher un exercice ou une séance..."
                aria-label="Rechercher dans l'historique"
                style={searchInput}
              />
              {query !== '' && (
                <button onClick={() => changeQuery('')} style={searchClear} aria-label="Effacer la recherche"><IconClose size={14} /></button>
              )}
            </div>
            {filters.length > 1 && <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
              {filters.map((f) => (
                <button
                  key={f.id}
                  aria-pressed={dayFilter === f.id}
                  onClick={() => changeFilter(f.id)}
                  style={{
                    ...filterChip,
                    background: dayFilter === f.id ? 'var(--brand-1)' : 'var(--bg-elevated)',
                    color: dayFilter === f.id ? '#fff' : 'var(--text-muted)',
                  }}
                >
                  {f.label}
                </button>
              ))}
            </div>}
          </>
        )}

        {selectedDay !== null && (
          <button ref={dayChipRef} type="button" onClick={() => setSelectedDay(null)} style={dayChip}
            aria-label={`Retirer le filtre du ${formatDayMonth(selectedDay)}`}>
            {formatDayMonth(selectedDay)} <IconClose size={13} />
          </button>
        )}

        {history.length === 0 ? (
          <div style={card}>
            <EmptyState
              icon={<IconCalendar size={22} />}
              text="Pas encore de séance terminée. Ton journal d'entraînement apparaîtra ici au fil du temps."
            />
          </div>
        ) : filteredHistory.length === 0 ? (
          <div style={card}>
            <EmptyState
              icon={<IconSearch size={22} />}
              text="Aucune séance ne correspond à cette recherche."
            />
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {isFiltering && (
              <p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: -4 }}>
                {filteredHistory.length} résultat{filteredHistory.length > 1 ? 's' : ''}
              </p>
            )}
            {filteredHistory.slice(0, visibleCount).map((entry) => {
              const workout = getWorkout(entry.dayId);
              const isOpen = openId === entry.id;
              const dayMeta = dayInfo.get(entry.dayId)!.meta;
              const accent = dayMeta.accent !== '#7a7a90' ? dayMeta.accent : 'var(--brand-1)';
              const tonnage = entry.tonnage ?? computeTonnage(entry.exerciseProgress);
              const minutes = Math.round(entry.durationMs / 60000);
              const time = formatTime(entry.date);
              return (
                <div key={entry.id} data-hist={entry.id} style={{ ...row, borderLeft: `3px solid ${accent}`, scrollMarginTop: 12 }}>
                  {/* Seul l'en-tête déplie : « Supprimer » ne doit pas être un bouton dans un bouton. */}
                  <div style={{ padding: 14, cursor: 'pointer', borderRadius: 14 }}
                    role="button" tabIndex={0} aria-expanded={isOpen}
                    onClick={() => setOpenId(isOpen ? null : entry.id)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(isOpen ? null : entry.id); } }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <p style={{ color: ink(accent), fontSize: 10, fontWeight: 700, letterSpacing: 1 }}>{dayMeta.typeLabel}</p>
                      <p style={{ color: 'var(--text-primary)', fontSize: 15, fontWeight: 800, marginTop: 2 }}>{workout?.name ?? DELETED_SESSION_NAME}</p>
                    </div>
                    <p style={{ color: 'var(--text-secondary)', fontSize: 11, whiteSpace: 'nowrap' }}>{formatDate(entry.date)}</p>
                  </div>
                  <div style={{ display: 'flex', gap: 14, marginTop: 8, flexWrap: 'wrap' }}>
                    {minutes > 0 && <span style={statChip}>⏱ {minutes} min</span>}
                    <span style={statChip}><span style={{ display: 'inline-flex', verticalAlign: '-2px', marginRight: 5 }}><IconDumbbell size={12} /></span>{formatWithUnit(Math.round(tonnage), weightUnit)}</span>
                    {entry.rpe && <span style={statChip}><span style={{ display: 'inline-flex', verticalAlign: '-2px', marginRight: 5 }}><IconZap size={12} /></span>RPE {entry.rpe}</span>}
                  </div>
                  {entry.note && (
                    <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 8, lineHeight: '17px', fontStyle: 'italic' }}>
                      "{entry.note}"
                    </p>
                  )}
                  </div>
                  {isOpen && (
                    <div style={{ margin: '0 14px', borderTop: '1px solid var(--border-subtle)', padding: '10px 0 14px' }}>
                      {time && <p style={{ color: 'var(--text-muted)', fontSize: 12, marginBottom: 8 }}>{new Date(entry.date).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}, {time}</p>}
                      {Object.entries(entry.exerciseProgress).map(([exId, sets]) => {
                        const done = sets.filter(isPerformedSet);
                        if (done.length === 0) return null;
                        const { name, load, timeUnit } = exerciseInEntry(entry, exId);
                        return (
                          <div key={exId} style={{ marginBottom: 8 }}>
                            <p style={{ color: 'var(--text-primary)', fontSize: 13, fontWeight: 700 }}>{name}</p>
                            <SetList sets={done} load={load} timeUnit={timeUnit} />
                          </div>
                        );
                      })}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                        <button type="button" onClick={() => setEditId(entry.id)} style={{ ...actionBtn, color: 'var(--text-primary)' }}>Modifier</button>
                        <button
                          onClick={() => { if (window.confirm('Supprimer cette séance de l\'historique ? Cette action est définitive.')) { deleteHistoryEntry(entry.id); setOpenId(null); } }}
                          style={{ ...actionBtn, color: '#e03030' }}
                        >Supprimer cette séance</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {filteredHistory.length > visibleCount && (
              <button type="button" onClick={() => setVisibleCount((n) => n + PAGE_SIZE)} style={{ ...filterChip, flex: 'none', background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}>
                Afficher plus ({filteredHistory.length - visibleCount} restante{filteredHistory.length - visibleCount > 1 ? 's' : ''})
              </button>
            )}
          </div>
        )}
        </div>
        </div>

      </div>
      {editEntry && <HistoryEditSheet key={editEntry.id} entry={editEntry} onClose={() => setEditId(null)} />}
    </div>
  );
};

const container: React.CSSProperties = { height: '100dvh', overflowY: 'auto' };
const scroll: React.CSSProperties = { maxWidth: 480, margin: '0 auto', padding: '0 16px 112px' };
const headerRow: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 14,
  paddingTop: 'max(24px, env(safe-area-inset-top))', paddingBottom: 18,
  borderBottom: '1px solid var(--border-subtle)', marginBottom: 18,
};
const backBtn: React.CSSProperties = {
  width: 38, height: 38, borderRadius: 12, background: 'var(--bg-elevated)',
  border: '1px solid var(--border)', color: 'var(--text-primary)', fontSize: 18, flexShrink: 0,
};
const title: React.CSSProperties = { color: 'var(--text-primary)', fontSize: 20, fontWeight: 800 };
const card: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 14, padding: 20,
  border: '1px solid var(--border-mid)',
};
const row: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 14,
  border: '1px solid var(--border-mid)',
};
const statChip: React.CSSProperties = {
  color: 'var(--text-muted)', fontSize: 11.5, fontWeight: 600,
};
const chartCard: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 16, padding: 14, marginBottom: 16,
  border: '1px solid var(--border-mid)',
};
const searchWrap: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8,
  background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
  borderRadius: 14, padding: '10px 14px', marginBottom: 10,
};
const searchInput: React.CSSProperties = {
  flex: 1, background: 'transparent', border: 'none', outline: 'none',
  color: 'var(--text-primary)', fontSize: 14,
};
const searchClear: React.CSSProperties = {
  width: 40, height: 40, margin: '-10px -10px -10px 0', borderRadius: 20, flexShrink: 0,
  background: 'var(--bg-higher)', border: '1px solid var(--border-strong)',
  color: 'var(--text-dim)', fontSize: 11, cursor: 'pointer',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
};
const filterChip: React.CSSProperties = {
  flex: 1, minHeight: 40, padding: '8px 0', borderRadius: 10, border: '1px solid var(--border-strong)',
  fontSize: 12.5, fontWeight: 700, cursor: 'pointer', textAlign: 'center',
};
const dayChip: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 40, padding: '8px 14px', marginBottom: 14, scrollMarginTop: 12,
  borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: 'pointer',
  background: 'var(--bg-elevated)', border: '1px solid var(--brand-1)', color: 'var(--text-primary)',
};
const actionBtn: React.CSSProperties = {
  minHeight: 40, padding: '8px 12px', borderRadius: 10, border: '1px solid var(--border-strong)', background: 'transparent', fontSize: 12.5, fontWeight: 700, cursor: 'pointer',
};
const calNavBtn: React.CSSProperties = {
  width: 40, height: 40, borderRadius: 10, background: 'var(--bg-elevated)',
  color: 'var(--text-secondary)', fontSize: 15, fontWeight: 700, cursor: 'pointer',
  display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid var(--border-strong)',
};

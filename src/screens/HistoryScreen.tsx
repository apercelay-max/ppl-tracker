import React, { useState } from 'react';
import { useWorkoutStore } from '../store/workoutStore';
import { getWorkout } from '../data/workouts';
import { getDayMeta } from '../data/programs';
import { lookupExercise } from '../utils/muscleMap';
import { computeTonnage } from '../utils/training';
import { isPerformedSet } from '../utils/weight';
import { formatWeightForDisplay, weightUnitLabel } from '../utils/weight';
import type { HistoryEntry } from '../data/types';
import { EmptyState } from '../components/EmptyState';
import { IconArrowLeft, IconCalendar, IconClose, IconDumbbell, IconSearch, IconZap } from '../components/Icons';
import { GlassIcon } from '../components/GlassIcon';
import { useScreenClass } from '../hooks/useScreenClass';
import { dateLocale, t, weekdayLetters } from '../i18n';

interface HistoryScreenProps { onBack: () => void; }

const startOfDay = (ts: number): number => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
const formatDate = (ts: number): string => {
  // Jours calendaires (et non tranches de 24 h) : une séance d'hier 21 h n'est pas « aujourd'hui ».
  const diffDays = Math.round((startOfDay(Date.now()) - startOfDay(ts)) / 86400000);
  if (diffDays <= 0) return t("Aujourd'hui");
  if (diffDays === 1) return t('Hier');
  if (diffDays < 7) return t('Il y a {n} j', { n: diffDays });
  return new Date(ts).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' });
};



type DayTypeFilter = 'all' | 'pull' | 'push' | 'legs';
const DAY_TYPE_FILTERS: { id: DayTypeFilter; label: string }[] = [
  { id: 'all', label: 'Tous' },
  { id: 'pull', label: 'Pull' },
  { id: 'push', label: 'Push' },
  { id: 'legs', label: 'Legs' },
];

const normalize = (s: string): string =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Calendrier mensuel des séances — vivait avant dans le Dashboard, déplacé
// ici pour que tout ce qui touche à "quand j'ai fait quoi" soit regroupé
// dans Historique plutôt qu'éparpillé entre deux écrans.
const MonthCalendar: React.FC<{ history: HistoryEntry[] }> = ({ history }) => {
  const customPrograms = useWorkoutStore((s) => s.customPrograms);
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

  const monthLabel = viewDate.toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' });
  const sessionsThisMonth = Object.values(sessionsByDay).reduce((n, list) => n + list.length, 0);

  return (
    <div style={chartCard}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <button onClick={() => setMonthOffset((m) => m - 1)} style={calNavBtn}>‹</button>
        <p style={{ color: 'var(--text-secondary)', fontSize: 13, fontWeight: 700, textTransform: 'capitalize' }}>{monthLabel}</p>
        <button
          onClick={() => setMonthOffset((m) => Math.min(0, m + 1))}
          disabled={monthOffset === 0}
          style={{ ...calNavBtn, opacity: monthOffset === 0 ? 0.3 : 1, cursor: monthOffset === 0 ? 'default' : 'pointer' }}
        >›</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4, marginBottom: 6 }}>
        {weekdayLetters().map((d, i) => (
          <span key={i} style={{ textAlign: 'center', color: 'var(--text-dim)', fontSize: 9, fontWeight: 700 }}>{d}</span>
        ))}
      </div>
      <div key={monthOffset} style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4 }}>
        {Array.from({ length: startOffset }, (_, i) => <div key={`empty-${i}`} />)}
        {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
          const sessions = sessionsByDay[day];
          const isToday = monthOffset === 0 && day === now.getDate();
          const accent = sessions ? getDayMeta(sessions[0].dayId, customPrograms).accent : undefined;
          // Rang dans la vague : les jours s'allument en diagonale (colonne + ligne).
          const slot = startOffset + day - 1;
          return (
            <div
              key={day}
              className={`cal-day${isToday ? ' cal-today' : ''}`}
              style={{
                ['--w' as string]: (slot % 7) + Math.floor(slot / 7),
                aspectRatio: '1', borderRadius: 8,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: accent ? `${accent}25` : 'var(--bg-elevated)',
                border: isToday ? '1px solid var(--brand-1)' : '1px solid transparent',
              }}
            >
              <span style={{ fontSize: 11, fontWeight: accent ? 800 : 500, color: accent ?? 'var(--text-dim)' }}>{day}</span>
            </div>
          );
        })}
      </div>
      <p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 10, textAlign: 'center' }}>
        {sessionsThisMonth > 0 ? t(sessionsThisMonth > 1 ? '{n} séances ce mois-ci' : '{n} séance ce mois-ci', { n: sessionsThisMonth }) : t('Aucune séance ce mois-ci')}
      </p>
    </div>
  );
};

// L'historique est déjà stocké du plus récent au plus ancien (voir
// finishSession dans workoutStore.ts) — pas besoin de re-trier ici.
export const HistoryScreen: React.FC<HistoryScreenProps> = ({ onBack }) => {
const screenClass = useScreenClass();
  const history = useWorkoutStore((s) => s.history);
  const weightUnit = useWorkoutStore((s) => s.weightUnit);
  const deleteHistoryEntry = useWorkoutStore((s) => s.deleteHistoryEntry);
  const customPrograms = useWorkoutStore((s) => s.customPrograms);
  const [openId, setOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [dayFilter, setDayFilter] = useState<DayTypeFilter>('all');

  // Recherche par exercice (nom résolu via le programme du jour, avec repli
  // sur l'id brut pour les programmes importés/custom absents de la liste
  // statique) + filtre rapide par type de séance (Pull/Push/Legs), déduit
  // du dayId ("pull-a", "push-b"...) — fonctionne aussi sur les programmes
  // custom puisque leurs jours sont slugifiés à partir du nom (voir
  // importParser.ts).
  const isFiltering = query.trim() !== '' || dayFilter !== 'all';
  const filteredHistory = history.filter((entry) => {
    if (dayFilter !== 'all' && !entry.dayId.toLowerCase().includes(dayFilter)) return false;
    const q = normalize(query.trim());
    if (!q) return true;
    const workout = getWorkout(entry.dayId);
    if (workout && normalize(workout.name).includes(q)) return true;
    return Object.keys(entry.exerciseProgress).some((exId) => {
      const exName = entry.exerciseNameOverrides?.[exId] ?? workout?.exercises.find((e) => e.id === exId)?.name ?? lookupExercise(exId)?.name ?? exId;
      return normalize(exName).includes(q);
    });
  });

  return (
    <div className={screenClass} style={container}>
      <div style={scroll}>

        <div style={headerRow}>
          <button onClick={onBack} className="glass-icon" style={backBtn} aria-label={t("Retour")}><IconArrowLeft size={17} /></button>
          <GlassIcon size={38} accent><IconCalendar size={19} /></GlassIcon>
          <div>
            <h1 style={title}>{t('Historique')}</h1>
            <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 2 }}>{t(history.length > 1 ? '{n} séances enregistrées' : '{n} séance enregistrée', { n: history.length })}</p>
          </div>
        </div>

        <MonthCalendar history={history} />

        {history.length > 0 && (
          <>
            <div style={searchWrap}>
              <IconSearch size={14} color="var(--text-dim)" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("Rechercher un exercice ou une séance...")}
                style={searchInput}
              />
              {query !== '' && (
                <button onClick={() => setQuery('')} style={searchClear}><IconClose size={14} /></button>
              )}
            </div>
            {/* Seuls les types de séance réellement présents : pas de « Pull / Push / Legs » en Full Body. */}
            <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
              {DAY_TYPE_FILTERS.filter((f) => f.id === 'all' || f.id === dayFilter || history.some((e) => e.dayId.toLowerCase().includes(f.id))).map((f) => (
                <button
                  key={f.id}
                  onClick={() => setDayFilter(f.id)}
                  style={{
                    ...filterChip,
                    background: dayFilter === f.id ? 'var(--brand-1)' : 'var(--bg-elevated)',
                    color: dayFilter === f.id ? '#fff' : 'var(--text-muted)',
                  }}
                >
                  {t(f.label)}
                </button>
              ))}
            </div>
          </>
        )}

        {history.length === 0 ? (
          <div style={card}>
            <EmptyState
              icon={<IconCalendar size={22} />}
              text={t("Pas encore de séance terminée. Ton journal d'entraînement apparaîtra ici au fil du temps.")}
            />
          </div>
        ) : filteredHistory.length === 0 ? (
          <div style={card}>
            <EmptyState
              icon={<IconSearch size={22} />}
              text={t("Aucune séance ne correspond à cette recherche.")}
            />
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {isFiltering && (
              <p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: -4 }}>
                {t(filteredHistory.length > 1 ? '{n} résultats' : '{n} résultat', { n: filteredHistory.length })}
              </p>
            )}
            {filteredHistory.map((entry) => {
              const workout = getWorkout(entry.dayId);
              const isOpen = openId === entry.id;
              const dayMeta = getDayMeta(entry.dayId, customPrograms);
              const accent = dayMeta.accent !== '#7a7a90' ? dayMeta.accent : 'var(--brand-1)';
              const tonnage = entry.tonnage ?? computeTonnage(entry.exerciseProgress);
              const minutes = Math.round(entry.durationMs / 60000);
              return (
                <div key={entry.id} style={{ ...row, borderLeft: `3px solid ${accent}`, cursor: 'pointer' }}
                  role="button" tabIndex={0} aria-expanded={isOpen}
                  onClick={() => setOpenId(isOpen ? null : entry.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(isOpen ? null : entry.id); } }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <p style={{ color: accent, fontSize: 10, fontWeight: 700, letterSpacing: 1 }}>{dayMeta.typeLabel}</p>
                      <p style={{ color: 'var(--text-primary)', fontSize: 15, fontWeight: 800, marginTop: 2 }}>{workout?.name ?? entry.dayId}</p>
                    </div>
                    <p style={{ color: 'var(--text-dim)', fontSize: 11, whiteSpace: 'nowrap' }}>{formatDate(entry.date)}</p>
                  </div>
                  <div style={{ display: 'flex', gap: 14, marginTop: 8, flexWrap: 'wrap' }}>
                    {minutes > 0 && <span style={statChip}>⏱ {minutes} min</span>}
                    <span style={statChip}><span style={{ display: 'inline-flex', verticalAlign: '-2px', marginRight: 5 }}><IconDumbbell size={12} /></span>{formatWeightForDisplay(String(Math.round(tonnage)), weightUnit)} {weightUnitLabel(weightUnit)}</span>
                    {entry.rpe && <span style={statChip}><span style={{ display: 'inline-flex', verticalAlign: '-2px', marginRight: 5 }}><IconZap size={12} /></span>RPE {entry.rpe}</span>}
                  </div>
                  {entry.note && (
                    <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 8, lineHeight: '17px', fontStyle: 'italic' }}>
                      "{entry.note}"
                    </p>
                  )}
                  {isOpen && (
                    <div style={{ marginTop: 12, borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }} onClick={(e) => e.stopPropagation()}>
                      {Object.entries(entry.exerciseProgress).map(([exId, sets]) => {
                        const done = sets.filter(isPerformedSet);
                        if (done.length === 0) return null;
                        const name = entry.exerciseNameOverrides?.[exId] ?? workout?.exercises.find((e) => e.id === exId)?.name ?? lookupExercise(exId)?.name ?? exId;
                        return (
                          <div key={exId} style={{ marginBottom: 8 }}>
                            <p style={{ color: 'var(--text-primary)', fontSize: 13, fontWeight: 700 }}>{name}</p>
                            <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 2 }}>
                              {done.map((s) => `${s.weight ? formatWeightForDisplay(s.weight, weightUnit).replace('.', ',') + ' ' + weightUnitLabel(weightUnit) : t('PDC')} × ${s.reps}`).join('  ·  ')}
                            </p>
                          </div>
                        );
                      })}
                      <button
                        onClick={() => { if (window.confirm(t("Supprimer cette séance de l'historique ? Cette action est définitive."))) { deleteHistoryEntry(entry.id); setOpenId(null); } }}
                        style={{ marginTop: 4, padding: '8px 12px', borderRadius: 10, border: '1px solid var(--border-strong)', background: 'transparent', color: '#e03030', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}
                      >{t('Supprimer cette séance')}</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

      </div>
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
  background: 'var(--bg-card)', borderRadius: 14, padding: 14,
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
  width: 22, height: 22, borderRadius: 11, flexShrink: 0,
  background: 'var(--bg-higher)', border: '1px solid var(--border-strong)',
  color: 'var(--text-dim)', fontSize: 11, cursor: 'pointer',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
};
const filterChip: React.CSSProperties = {
  flex: 1, padding: '8px 0', borderRadius: 10, border: '1px solid var(--border-strong)',
  fontSize: 12.5, fontWeight: 700, cursor: 'pointer', textAlign: 'center',
};
const calNavBtn: React.CSSProperties = {
  width: 28, height: 28, borderRadius: 8, background: 'var(--bg-elevated)',
  color: 'var(--text-secondary)', fontSize: 15, fontWeight: 700, cursor: 'pointer',
  display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid var(--border-strong)',
};

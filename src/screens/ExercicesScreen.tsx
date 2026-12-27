import React, { useState } from 'react';
import { IconArrowLeft, IconClose, IconDumbbell, IconSearch } from '../components/Icons';
import { GlassIcon } from '../components/GlassIcon';
import { useActiveGym, useWorkoutStore } from '../store/workoutStore';
import { getAllExercises, ALL_MUSCLE_GROUPS, getExerciseWeightHistory, getMaxWeightEver, getExerciseE1RMHistory, getMaxE1RMEver, loadForRpe, percentOf1RM, rpeToRir, wasSubstituted } from '../utils/training';
import { formatWithUnit, isPerformedSet, isTimedTarget, kgToLbs, weightUnitLabel } from '../utils/weight';
import { isTimedExercise, lookupExercise } from '../utils/muscleMap';
import { getWorkout } from '../data/workouts';
import type { HistoryEntry } from '../data/types';
import { solvePlates, describePlates, roundToAchievable, roundToIncrement } from '../utils/plates';
import { usesBarbell } from '../utils/gymAdapt';
import { MiniLineChart } from '../components/MiniLineChart';
import { useScreenClass } from '../hooks/useScreenClass';

interface ExercicesScreenProps { onBack: () => void; }

// Le catalogue d'exercices et les programmes vivent maintenant dans leur propre
// écran (onglet Catalogue de la barre du bas, voir CatalogueScreen.tsx). Cet
// écran-ci reste concentré sur une seule chose : ta progression.

const formatLastDate = (ts: number): string => {
  // Jours calendaires (et non tranches de 24 h) : une séance d'hier 21 h n'est pas « aujourd'hui ».
  const diffDays = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 86400000);
  if (diffDays <= 0) return "aujourd'hui";
  if (diffDays === 1) return 'hier';
  if (diffDays < 7) return `il y a ${diffDays} j`;
  return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
};

// Sans charge, la progression se lit en répétitions (ou en secondes pour le gainage).
// Sert aussi à dater la dernière fois, avec ou sans charge.
const getBodyweightProgress = (history: HistoryEntry[], ex: { id: string; name: string }) => {
  const points: { date: number; value: number }[] = [];
  const units = new Set<'reps' | 's'>();
  let lastDate: number | null = null;
  for (const entry of history) {
    let best = 0;
    for (const [id, sets] of Object.entries(entry.exerciseProgress)) {
      if (wasSubstituted(entry, id)) continue;
      const name = id === ex.id ? ex.name : getWorkout(entry.dayId)?.exercises.find((e) => e.id === id)?.name ?? lookupExercise(id)?.name;
      if (name !== ex.name) continue;
      for (const s of sets) {
        if (!isPerformedSet(s)) continue;
        lastDate = Math.max(lastDate ?? 0, entry.date);
        const timed = isTimedExercise(id) || isTimedTarget(s.reps);
        const n = parseInt(s.reps, 10) * (/min/i.test(s.reps) ? 60 : 1);
        if (!(n > 0)) continue;
        units.add(timed ? 's' : 'reps');
        best = Math.max(best, n);
      }
    }
    if (best > 0) points.push({ date: entry.date, value: best });
  }
  // Secondes et répétitions mélangées : ni courbe ni record comparables.
  const unit = units.size === 1 ? [...units][0] : null;
  return {
    lastDate,
    unit,
    points: unit ? points.reverse() : [], // plus ancien → plus récent
    best: unit ? Math.max(...points.map((p) => p.value)) : 0,
  };
};

// Traduit un effort visé (RPE, ou répétitions gardées en réserve) en charge à
// mettre sur la barre, à partir du 1RM estimé de l'exercice. C'est le calcul
// que font Liftosaur, Strive ou Hevy Pro : sans lui, « fais 5 reps à RPE 8 »
// ne dit rien sur ce qu'il faut charger.
const RPE_CHOICES = [10, 9.5, 9, 8.5, 8, 7.5, 7, 6.5, 6];
const REP_CHOICES = [1, 2, 3, 4, 5, 6, 8, 10, 12];

const RpeLoadPanel: React.FC<{ e1rm: number; exercise: { id: string; name: string } }> = ({ e1rm, exercise }) => {
  const [reps, setReps] = useState(5);
  const [rpe, setRpe] = useState(8);
  // La salle active, comme en séance : sa barre, ses disques, ses paliers.
  const gym = useActiveGym();
  const weightUnit = useWorkoutStore((s) => s.weightUnit);

  const load = loadForRpe(e1rm, reps, rpe);
  const pct = percentOf1RM(reps, rpe);
  // Le détail des disques n'a de sens que sur une barre : sur un exercice aux
  // haltères ou à la poulie, il induirait en erreur.
  const barType = usesBarbell(exercise);
  const barKg = barType === 'Barre' ? gym.barKg : barType === 'Barre EZ' ? gym.ezBarKg : null;
  const underBar = load !== null && barKg !== null && load < barKg;
  // Une charge qu'on peut vraiment mettre. Sous la barre à vide, on n'arrondit
  // pas vers le haut : ce serait conseiller plus lourd que l'effort visé.
  const rounded = load === null ? null
    : underBar ? Math.round(load * 2) / 2
    : barKg !== null ? roundToAchievable(load, barKg, gym.plates)
    : roundToIncrement(load, gym.otherIncrementKg) || Math.round(load * 2) / 2;
  const solution = rounded === null || barKg === null || underBar ? null : solvePlates(rounded, barKg, gym.plates);

  return (
    <div style={rpeBox}>
      <p style={rpeTitle}>QUELLE CHARGE POUR CET EFFORT ?</p>

      <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
        <label style={rpeField}>
          <span style={rpeFieldLabel}>Répétitions</span>
          <select value={reps} onChange={(e) => setReps(Number(e.target.value))} style={rpeSelect}>
            {REP_CHOICES.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <label style={rpeField}>
          <span style={rpeFieldLabel}>Effort (RPE)</span>
          <select value={rpe} onChange={(e) => setRpe(Number(e.target.value))} style={rpeSelect}>
            {RPE_CHOICES.map((r) => (
              <option key={r} value={r}>
                {r.toString().replace('.', ',')} · {rpeToRir(r) === 0 ? 'échec' : `${rpeToRir(r).toString().replace('.', ',')} en réserve`}
              </option>
            ))}
          </select>
        </label>
      </div>

      {rounded === null || pct === null ? (
        <p style={{ color: 'var(--text-muted)', fontSize: 11 }}>
          Hors de la table : au-delà d'une quinzaine de répétitions à l'échec, l'estimation ne veut plus rien dire.
        </p>
      ) : (
        <>
          <p style={{ color: 'var(--text-primary)', fontSize: 19, fontWeight: 800 }}>
            ≈ {formatWithUnit(rounded, weightUnit)}
            <span style={{ color: 'var(--text-dim)', fontSize: 12, fontWeight: 600 }}>
              {'  '}soit {Math.round(pct * 100)} % de ton 1RM estimé
            </span>
          </p>
          {solution && (
            <p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 3 }}>
              Barre de {barKg?.toLocaleString('fr-FR')} kg, par côté : {describePlates(solution)}
            </p>
          )}
          {underBar && (
            <p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 3 }}>
              C'est moins que la barre à vide ({barKg?.toLocaleString('fr-FR')} kg) : prends plus léger, par exemple des haltères.
            </p>
          )}
          <p style={{ color: 'var(--text-muted)', fontSize: 10, lineHeight: '14px', marginTop: 6 }}>
            Calculé sur un 1RM estimé de {formatWithUnit(Math.round(e1rm), weightUnit)}, lui-même estimé depuis tes séances.
            Deux estimations empilées : prends-le comme un point de départ à ajuster à la première série.
          </p>
        </>
      )}
    </div>
  );
};

export const ExercicesScreen: React.FC<ExercicesScreenProps> = ({ onBack }) => {
const screenClass = useScreenClass();
  const history = useWorkoutStore((s) => s.history);
  const weightUnit = useWorkoutStore((s) => s.weightUnit);
  const inUnit = (kg: number) => (weightUnit === 'kg' ? kg : Math.round(kgToLbs(kg) * 10) / 10);
  const [openId, setOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  // Vue affichée dans le graphique déplié : poids max soulevé, ou 1RM estimé
  // (formule d'Epley) — partagée par toutes les cartes pour rester cohérent
  // en parcourant la liste.
  const [chartMode, setChartMode] = useState<'weight' | 'e1rm'>('weight');

  // Recherche insensible à la casse et aux accents (ex: "developpe" trouve
  // "Développé couché") — pratique sur mobile où taper les accents est pénible.
  const normalize = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const normalizedQuery = normalize(query.trim());

  const knownExercises = getAllExercises(history);
  const groupNames = [
    ...ALL_MUSCLE_GROUPS,
    ...Array.from(new Set(knownExercises.map((e) => e.muscleGroup))).filter((g) => !ALL_MUSCLE_GROUPS.includes(g)),
  ];
  const groups = groupNames
    .map((group) => ({
      group,
      exercises: knownExercises.filter((ex) =>
        ex.muscleGroup === group && (normalizedQuery === '' || normalize(ex.name).includes(normalizedQuery))
      ),
    }))
    .filter((g) => g.exercises.length > 0);

  return (
    <div className={screenClass} style={container}>
      <div style={scroll}>

        <div style={headerRow}>
          <button onClick={onBack} className="glass-icon" style={backBtn} aria-label="Retour"><IconArrowLeft size={17} /></button>
          <GlassIcon size={38} accent><IconDumbbell size={19} /></GlassIcon>
          <div>
            <h1 style={title}>Exercices</h1>
            <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 2 }}>Ta progression, exercice par exercice</p>
          </div>
        </div>

            <div className="cat-search" style={searchWrap}>
              <span style={searchIcon}><IconSearch size={14} /></span>
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Rechercher un exercice..."
                aria-label="Rechercher un exercice"
                style={searchInput}
              />
              {query !== '' && (
                <button onClick={() => setQuery('')} className="cat-clear" style={searchClearBtn} aria-label="Effacer"><IconClose size={14} /></button>
              )}
            </div>

            {groups.length === 0 && (
              <p style={{ color: 'var(--text-dim)', fontSize: 13, textAlign: 'center', marginTop: 24 }}>
                {query.trim() === ''
                  ? 'Pas encore d\'exercice : ta progression apparaîtra ici après ta première séance.'
                  : `Aucun exercice ne correspond à « ${query.trim()} ».`}
              </p>
            )}

            <div style={modeSwitch}>
              <button
                aria-pressed={chartMode === 'weight'}
                onClick={() => setChartMode('weight')}
                style={{ ...modeBtn, ...(chartMode === 'weight' ? modeBtnActive : {}) }}
              >
                Poids soulevé
              </button>
              <button
                aria-pressed={chartMode === 'e1rm'}
                onClick={() => setChartMode('e1rm')}
                style={{ ...modeBtn, ...(chartMode === 'e1rm' ? modeBtnActive : {}) }}
              >
                1RM estimé
              </button>
            </div>
            {chartMode === 'e1rm' && (
              <p style={{ color: 'var(--text-dim)', fontSize: 10.5, lineHeight: '14px', marginTop: -10, marginBottom: 16 }}>
                Estimation (formule d'Epley) à partir de ton poids × reps — une tendance, pas une vraie mesure de force max.
              </p>
            )}

            {groups.map(({ group, exercises }) => (
              <div key={group} style={{ marginBottom: 18 }}>
                <p style={sectionLabel}>{group}</p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {exercises.map((ex) => {
                    const isOpen = openId === ex.id;
                    const max = getMaxWeightEver(history, ex.id);
                    const maxE1rm = getMaxE1RMEver(history, ex.id);
                    const points = getExerciseWeightHistory(history, ex.id);
                    const e1rmPoints = getExerciseE1RMHistory(history, ex.id);
                    const body = getBodyweightProgress(history, ex);
                    const unloaded = max === 0 && body.lastDate !== null;
                    const chartPoints = unloaded
                      ? (chartMode === 'weight' ? body.points : [])
                      : chartMode === 'weight'
                        ? points.map((p) => ({ date: p.date, value: inUnit(p.maxWeight) }))
                        : e1rmPoints.map((p) => ({ date: p.date, value: inUnit(p.e1rm) }));
                    const summary = unloaded
                      ? (chartMode === 'e1rm' ? '1RM non calculable au poids du corps'
                        : body.unit ? `Record : ${body.best} ${body.unit}` : 'Sans charge')
                      : chartMode === 'weight'
                        ? (max > 0 ? `Record : ${formatWithUnit(max, weightUnit)}` : 'Pas encore testé')
                        : (maxE1rm > 0 ? `1RM est. : ~${formatWithUnit(Math.round(maxE1rm), weightUnit)}` : 'Pas encore testé');
                    return (
                      <div key={ex.id} style={card}>
                        <button onClick={() => setOpenId(isOpen ? null : ex.id)} aria-expanded={isOpen} style={exRow}>
                          <div style={{ flex: 1, textAlign: 'left' }}>
                            <p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{ex.name}</p>
                            <p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2 }}>
                              {summary}
                              {body.lastDate !== null ? ` · dernière fois ${formatLastDate(body.lastDate)}` : ''}
                            </p>
                          </div>
                          <span aria-hidden="true" style={{ color: 'var(--text-dim)', fontSize: 12 }}>{isOpen ? '▴' : '▾'}</span>
                        </button>
                        {isOpen && (
                          <div style={{ padding: '4px 12px 10px' }}>
                            <MiniLineChart
                              points={chartPoints}
                              unit={unloaded ? body.unit ?? '' : weightUnitLabel(weightUnit)}
                              emptyMessage={unloaded && chartMode === 'e1rm'
                                ? 'Sans charge, pas de 1RM : la courbe est dans « Poids soulevé ».'
                                : 'Pas encore assez de séances chiffrées sur cet exercice pour voir une courbe.'}
                            />
                            {maxE1rm > 0 && <RpeLoadPanel e1rm={maxE1rm} exercise={ex} />}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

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
const sectionLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5, marginBottom: 10 };
const card: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 14,
  border: '1px solid var(--border-mid)', overflow: 'hidden',
};
const exRow: React.CSSProperties = {
  display: 'flex', alignItems: 'center', width: '100%', padding: '12px 14px', cursor: 'pointer',
};
const searchWrap: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8, background: 'var(--bg-card)',
  border: '1px solid var(--border-mid)', borderRadius: 12, padding: '10px 14px', marginBottom: 18,
};
const searchIcon: React.CSSProperties = { fontSize: 14, opacity: 0.7 };
const searchInput: React.CSSProperties = {
  flex: 1, background: 'transparent', border: 'none', outline: 'none',
  color: 'var(--text-primary)', fontSize: 14,
};
const searchClearBtn: React.CSSProperties = {
  color: 'var(--text-dim)', fontSize: 13, background: 'none', border: 'none', cursor: 'pointer',
  width: 40, height: 40, margin: '-10px -10px -10px 0', flexShrink: 0,
  display: 'flex', alignItems: 'center', justifyContent: 'center',
};
const modeSwitch: React.CSSProperties = {
  display: 'flex', gap: 6, marginBottom: 12,
};
const modeBtn: React.CSSProperties = {
  flex: 1, minHeight: 40, padding: '9px 0', borderRadius: 10, fontSize: 12.5, fontWeight: 700,
  background: 'var(--bg-elevated)', color: 'var(--text-muted)', border: '1px solid var(--border-mid)',
};
const modeBtnActive: React.CSSProperties = {
  background: 'var(--brand-1)', color: '#fff', border: '1px solid transparent',
};

const rpeBox: React.CSSProperties = {
  background: 'var(--bg-surface)', border: '1px solid var(--border)',
  borderRadius: 12, padding: 12, marginTop: 10,
};
const rpeTitle: React.CSSProperties = {
  color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.2, marginBottom: 8,
};
const rpeField: React.CSSProperties = { flex: 1, display: 'block' };
const rpeFieldLabel: React.CSSProperties = {
  display: 'block', color: 'var(--text-muted)', fontSize: 10, fontWeight: 700, marginBottom: 4,
};
const rpeSelect: React.CSSProperties = {
  width: '100%', background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
  borderRadius: 9, padding: '7px 8px', color: 'var(--text-primary)', fontSize: 13,
  fontFamily: 'inherit',
};

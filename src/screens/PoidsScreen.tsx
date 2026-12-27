import React, { useEffect, useState } from 'react';
import { IconArrowLeft, IconClose, IconScale } from '../components/Icons';
import { GlassIcon } from '../components/GlassIcon';
import { useWorkoutStore } from '../store/workoutStore';
import { MiniLineChart } from '../components/MiniLineChart';
import { MassUnit } from '../data/types';
import { useScreenClass } from '../hooks/useScreenClass';
import { removeRow } from '../utils/removeRow';
import { WeightGauge } from '../components/WeightGauge';
import { ProgressPhotos } from '../components/ProgressPhotos';

interface PoidsScreenProps { onBack: () => void; }

const formatDate = (ts: number): string => {
  // Jours calendaires (et non tranches de 24 h) : une séance d'hier 21 h n'est pas « aujourd'hui ».
  const diffDays = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 86400000);
  if (diffDays <= 0) return "Aujourd'hui";
  if (diffDays === 1) return 'Hier';
  if (diffDays < 7) return `Il y a ${diffDays} j`;
  return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
};

const formatNumber = (n: number): string => n.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
const formatMass = (value: number, unit: MassUnit): string => `${formatNumber(value)} ${unit === 'percent' ? '%' : 'kg'}`;

// Petit sélecteur % / kg réutilisé pour la masse graisseuse et la masse
// musculaire — pas de conversion entre les deux, on garde juste l'unité
// choisie par l'utilisateur au moment de la saisie.
const UnitToggle: React.FC<{ value: MassUnit; onChange: (u: MassUnit) => void }> = ({ value, onChange }) => (
  <div style={unitToggleWrap}>
    <button
      type="button"
      aria-pressed={value === 'percent'}
      onClick={() => onChange('percent')}
      style={value === 'percent' ? unitBtnActive : unitBtn}
    >
      %
    </button>
    <button
      type="button"
      aria-pressed={value === 'kg'}
      onClick={() => onChange('kg')}
      style={value === 'kg' ? unitBtnActive : unitBtn}
    >
      kg
    </button>
  </div>
);

export const PoidsScreen: React.FC<PoidsScreenProps> = ({ onBack }) => {
const screenClass = useScreenClass();
  const bodyWeightHistory = useWorkoutStore((s) => s.bodyWeightHistory);
  const addBodyWeightEntry = useWorkoutStore((s) => s.addBodyWeightEntry);
  const deleteBodyWeightEntry = useWorkoutStore((s) => s.deleteBodyWeightEntry);

  const [input, setInput] = useState('');
  const [fatInput, setFatInput] = useState('');
  const [fatUnit, setFatUnit] = useState<MassUnit>('percent');
  const [muscleInput, setMuscleInput] = useState('');
  const [muscleUnit, setMuscleUnit] = useState<MassUnit>('percent');
  const [error, setError] = useState<string | null>(null);
  // Suppression en deux touchers, comme les photos : un toucher raté en faisant
  // défiler ne doit rien effacer.
  const [confirmId, setConfirmId] = useState<string | null>(null);
  useEffect(() => {
    if (!confirmId) return;
    const timer = window.setTimeout(() => setConfirmId(null), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmId]);

  // Les bornes attrapent les fautes de frappe (705 au lieu de 70,5) qui
  // écraseraient toute la courbe. Rien n'est vidé en cas d'erreur.
  const readMass = (text: string, unit: MassUnit, weight: number) => {
    if (!text.trim()) return { value: undefined };
    const n = parseFloat(text.replace(',', '.'));
    if (unit === 'percent') {
      return n >= 1 && n <= 99 ? { value: { value: n, unit } } : { error: 'Vérifie le pourcentage : entre 1 et 99.' };
    }
    if (!(n > 0)) return { error: 'Vérifie la masse en kg.' };
    return n < weight ? { value: { value: n, unit } } : { error: 'Cette masse ne peut pas dépasser ton poids.' };
  };

  const handleAdd = () => {
    const typed = parseFloat(input.replace(',', '.'));
    if (isNaN(typed)) { setError('Entre ton poids en kg.'); return; }
    const val = Math.round(typed * 10) / 10;
    if (val < 20 || val > 350) { setError('Vérifie le poids : entre 20 et 350 kg.'); return; }
    const fat = readMass(fatInput, fatUnit, val);
    const muscle = readMass(muscleInput, muscleUnit, val);
    const problem = fat.error ?? muscle.error;
    if (problem) { setError(problem); return; }

    addBodyWeightEntry(val, fat.value, muscle.value);
    setError(null);
    setInput('');
    setFatInput('');
    setMuscleInput('');
  };

  const edit = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => { set(e.target.value); setError(null); };

  // bodyWeightHistory est stocké du plus récent au plus ancien (comme les
  // autres historiques de l'appli) — on inverse pour le graphique.
  const chartPoints = [...bodyWeightHistory].reverse().map((e) => ({ date: e.date, value: e.weightKg }));
  const last = bodyWeightHistory[0];
  // Bornes du cadran : la plage des pesées avec un quart de marge de chaque côté.
  const allWeights = bodyWeightHistory.map((e) => e.weightKg);
  const lowest = allWeights.length ? Math.min(...allWeights) : 0;
  const highest = allWeights.length ? Math.max(...allWeights) : 0;
  const margin = Math.max(6, highest - lowest) * 0.25;
  const gaugeMin = Math.floor(lowest - margin);
  const gaugeMax = Math.ceil(highest + margin);

  return (
    <div className={screenClass} style={container}>
      <div style={scroll}>

        <div style={headerRow}>
          <button onClick={onBack} className="glass-icon" style={backBtn} aria-label="Retour"><IconArrowLeft size={17} /></button>
          <GlassIcon size={38} accent><IconScale size={19} /></GlassIcon>
          <div>
            <h1 style={title}>Poids</h1>
            <p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 2 }}>Ton poids et ton physique, semaine après semaine</p>
          </div>
        </div>

        <div style={card}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              type="number"
              inputMode="decimal"
              placeholder="Ton poids (kg)"
              aria-label="Ton poids en kg"
              value={input}
              onChange={edit(setInput)}
              style={inputStyle}
            />
          </div>

          <p style={fieldLabel}>MASSE GRAISSEUSE (facultatif)</p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              type="number"
              inputMode="decimal"
              placeholder={fatUnit === 'percent' ? 'Ex : 18' : 'Ex : 12,5'}
              aria-label="Masse graisseuse"
              value={fatInput}
              onChange={edit(setFatInput)}
              style={inputStyle}
            />
            <UnitToggle value={fatUnit} onChange={(u) => { setFatUnit(u); setError(null); }} />
          </div>

          <p style={fieldLabel}>MASSE MUSCULAIRE (facultatif)</p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              type="number"
              inputMode="decimal"
              placeholder={muscleUnit === 'percent' ? 'Ex : 42' : 'Ex : 30'}
              aria-label="Masse musculaire"
              value={muscleInput}
              onChange={edit(setMuscleInput)}
              style={inputStyle}
            />
            <UnitToggle value={muscleUnit} onChange={(u) => { setMuscleUnit(u); setError(null); }} />
          </div>

          <button onClick={handleAdd} style={addBtnFull}>Enregistrer</button>
          {error && <p role="alert" style={errorText}>{error}</p>}

          {last && (
            <div style={{ marginTop: 12 }}>
              <WeightGauge key={last.id} weight={last.weightKg} min={gaugeMin} max={gaugeMax} />
              <p style={{ color: 'var(--text-dim)', fontSize: 11 }}>
                Dernière pesée : <strong style={{ color: 'var(--text-secondary)' }}>{formatNumber(last.weightKg)} kg</strong> ({formatDate(last.date)})
              </p>
              {(last.bodyFat || last.muscleMass) && (
                <p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 4 }}>
                  {last.bodyFat && (
                    <>Masse graisseuse : <strong style={{ color: 'var(--text-secondary)' }}>{formatMass(last.bodyFat.value, last.bodyFat.unit)}</strong></>
                  )}
                  {last.bodyFat && last.muscleMass && '  ·  '}
                  {last.muscleMass && (
                    <>Masse musculaire : <strong style={{ color: 'var(--text-secondary)' }}>{formatMass(last.muscleMass.value, last.muscleMass.unit)}</strong></>
                  )}
                </p>
              )}
            </div>
          )}
        </div>

        <p style={{ ...sectionLabel, marginTop: 16 }}>ÉVOLUTION</p>
        <div style={card}>
          {/* Couleur neutre : monter ou baisser n'est ni bien ni mal. */}
          <MiniLineChart points={chartPoints} unit="kg" color="var(--text-secondary)" emptyMessage="Ajoute au moins deux pesées pour voir ta courbe." />
        </div>

        <ProgressPhotos />

        <p style={{ ...sectionLabel, marginTop: 16 }}>HISTORIQUE</p>
        {bodyWeightHistory.length === 0 ? (
          <div style={card}>
            <p style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: '18px', textAlign: 'center' }}>
              Pas encore de pesée enregistrée.
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {bodyWeightHistory.map((entry) => (
              <div key={entry.id} data-row style={row}>
                <div style={{ flex: 1 }}>
                  <p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{formatNumber(entry.weightKg)} kg</p>
                  {(entry.bodyFat || entry.muscleMass) && (
                    <p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2 }}>
                      {entry.bodyFat && `Graisse ${formatMass(entry.bodyFat.value, entry.bodyFat.unit)}`}
                      {entry.bodyFat && entry.muscleMass && '  ·  '}
                      {entry.muscleMass && `Muscle ${formatMass(entry.muscleMass.value, entry.muscleMass.unit)}`}
                    </p>
                  )}
                  <p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2 }}>{formatDate(entry.date)}</p>
                </div>
                <button
                  // removeRow tout de suite : currentTarget n'existe que pendant le toucher.
                  onClick={(e) => {
                    if (confirmId !== entry.id) { setConfirmId(entry.id); return; }
                    removeRow(e.currentTarget, '[data-row]', () => deleteBodyWeightEntry(entry.id));
                    setConfirmId(null);
                  }}
                  style={confirmId === entry.id ? { ...deleteBtn, color: '#e03030', fontWeight: 800 } : deleteBtn}
                  aria-label={confirmId === entry.id ? 'Confirmer la suppression' : 'Supprimer cette pesée'}
                >
                  {confirmId === entry.id ? 'Suppr. ?' : <IconClose size={14} />}
                </button>
              </div>
            ))}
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
const sectionLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5, marginBottom: 10 };
const fieldLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.2, margin: '12px 0 6px' };
const card: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 14, padding: 14,
  border: '1px solid var(--border-mid)', marginBottom: 8,
};
const inputStyle: React.CSSProperties = {
  flex: 1, background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
  borderRadius: 10, padding: '10px 12px', color: 'var(--text-primary)', fontSize: 14, fontFamily: 'inherit',
};
const addBtnFull: React.CSSProperties = {
  width: '100%', marginTop: 14,
  background: 'linear-gradient(135deg, var(--brand-1), var(--brand-2))',
  borderRadius: 10, padding: '11px 14px', color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer',
};
const row: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10,
  background: 'var(--bg-card)', border: '1px solid var(--border-mid)',
  borderRadius: 14, padding: '10px 12px',
};
const deleteBtn: React.CSSProperties = {
  minWidth: 40, height: 40, padding: '0 8px', borderRadius: 10, flexShrink: 0,
  background: 'var(--bg-elevated)', color: 'var(--text-dim)', fontSize: 12, cursor: 'pointer',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
};
const errorText: React.CSSProperties = { color: 'var(--text-secondary)', fontSize: 12.5, fontWeight: 700, marginTop: 8, textAlign: 'center' };
const unitToggleWrap: React.CSSProperties = {
  display: 'flex', flexShrink: 0, background: 'var(--bg-elevated)',
  border: '1px solid var(--border-strong)', borderRadius: 10, overflow: 'hidden',
};
const unitBtn: React.CSSProperties = {
  minHeight: 40, minWidth: 40, padding: '9px 12px', fontSize: 12, fontWeight: 700, color: 'var(--text-dim)',
  background: 'transparent', cursor: 'pointer',
};
const unitBtnActive: React.CSSProperties = {
  ...unitBtn,
  background: 'linear-gradient(135deg, var(--brand-1), var(--brand-2))',
  color: '#fff',
};

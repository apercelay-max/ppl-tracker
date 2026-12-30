import React, { useEffect, useMemo, useState } from 'react';
import type { WorkoutDay } from '../data/types';
import { useWorkoutStore, useActiveGym } from '../store/workoutStore';
import {
  buildAdaptation, applyAdaptation, isAdaptationActive, plannedMinutes,
  ZONE_LABELS, EMPTY_OPTIONS, PASSAGE_PRESETS, PASSAGE_GYM_ID, PASSAGE_FALLBACK_PLATES, passageAsGym,
  type AdaptOptions, type GymProfile, type PassagePreset, type PassagePresetId,
  type SessionAdaptation, type SoreZone,
} from '../utils/gymAdapt';
import { CATALOG_EQUIPMENT, type Equipment } from '../data/exercisesCatalog';
import { useSheetExit } from '../hooks/useSheetExit';


// ─── « Adapter la séance » ─────────────────────────────────────────────────
// Fiche ouverte depuis l'aperçu d'une séance, avant de démarrer. Trois
// réglages, et surtout un aperçu EN DIRECT de ce que ça change : on ne
// démarre jamais une séance modifiée sans avoir vu la liste des
// modifications (c'est ce qui distingue ça d'un mode automatique opaque).

interface Props {
  workout: WorkoutDay;
  onClose: () => void;
  /** `passageGym` n'est fourni que pour une salle de passage : la séance en a
   *  besoin même sans adaptation, pour calculer les disques sur place. */
  onStart: (adaptation: SessionAdaptation | null, gymId: string, passageGym?: GymProfile | null) => void;
}

const TIME_CHOICES: (number | null)[] = [null, 30, 40, 50, 60];
const ZONES: SoreZone[] = ['epaule', 'coude-poignet', 'lombaires', 'genou'];

export const SessionAdaptSheet: React.FC<Props> = ({ workout, onClose, onStart }) => {
  const { closing, close } = useSheetExit(onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);
  const history = useWorkoutStore((s) => s.history);
  const gyms = useWorkoutStore((s) => s.gyms);
  const activeGym = useActiveGym();
  // La salle détermine le matériel disponible : les remplacements liés au
  // matériel sont donc toujours calculés (pour la salle habituelle bien
  // équipée, ça ne change simplement rien).
  const [gymId, setGymId] = useState(activeGym.id);

  // ── Salle de passage ──
  const [passageId, setPassageId] = useState<PassagePresetId>('hotel');
  const [passageEquip, setPassageEquip] = useState<Equipment[]>(PASSAGE_PRESETS[0].profile.availableEquipment);
  // À part de la liste de matériel : ce n'est pas une catégorie du catalogue
  // (les tractions y sont « Poids du corps »), c'est une contrainte de lieu.
  const [passageBar, setPassageBar] = useState<boolean>(PASSAGE_PRESETS[0].profile.pullupBar ?? false);
  const isPassage = gymId === PASSAGE_GYM_ID;
  const preset = PASSAGE_PRESETS.find((p) => p.id === passageId) ?? PASSAGE_PRESETS[0];

  const passageProfile: GymProfile = useMemo(() => ({
    ...preset.profile,
    availableEquipment: passageEquip,
    plates: passageEquip.includes('Barre') && preset.profile.plates.length === 0
      ? PASSAGE_FALLBACK_PLATES
      : preset.profile.plates,
    pullupBar: passageBar,
  }), [preset, passageEquip, passageBar]);

  const choosePreset = (p: PassagePreset) => {
    setPassageId(p.id);
    setPassageEquip(p.profile.availableEquipment);
    setPassageBar(p.profile.pullupBar ?? false);
  };
  // On ne laisse jamais la liste vide : buildAdaptation ignore une salle sans
  // matériel, et la séance aurait l'air entièrement faisable alors qu'elle ne
  // l'est pas.
  const toggleEquip = (eq: Equipment) =>
    setPassageEquip((list) =>
      list.includes(eq) ? (list.length > 1 ? list.filter((e) => e !== eq) : list) : [...list, eq]);

  // Mémorisé : passageAsGym renvoie un objet neuf, qui relancerait sinon le
  // calcul de l'adaptation à chaque rendu.
  const gym = useMemo(
    () => (isPassage ? passageAsGym(passageProfile) : gyms.find((g) => g.id === gymId) ?? activeGym),
    [isPassage, passageProfile, gyms, gymId, activeGym]
  );
  const [options, setOptions] = useState<AdaptOptions>({ ...EMPTY_OPTIONS, awayGym: true });

  const patch = (p: Partial<AdaptOptions>) => setOptions((o) => ({ ...o, ...p }));
  const toggleZone = (z: SoreZone) =>
    setOptions((o) => ({
      ...o,
      soreZones: o.soreZones.includes(z) ? o.soreZones.filter((v) => v !== z) : [...o.soreZones, z],
    }));

  // Recalculé à chaque changement d'option : c'est l'aperçu affiché en bas.
  const adaptation = useMemo(
    () => buildAdaptation(workout, options, history, gym),
    [workout, options, history, gym]
  );
  const active = isAdaptationActive(adaptation);
  const adapted = applyAdaptation(workout, adaptation);
  const baseMin = plannedMinutes(workout);
  // Une séance sans aucun exercice ne pourrait qu'être arrêtée : on ne la démarre pas.
  const empty = adapted.exercises.length === 0;

  return (
    <div className={`m-backdrop${closing ? ' is-closing' : ''}`} style={backdrop} onClick={close}>
      <div className={`m-sheet${closing ? ' is-closing' : ''}`} style={sheet} onClick={(e) => e.stopPropagation()}
        role="dialog" aria-modal="true" aria-label="Adapter la séance">
        <div style={handle} />
        <h2 style={title}>Adapter la séance</h2>
        <p style={subtitle}>
          {workout.name} · {workout.exercises.length} exercices · ≈ {baseMin} min · {gym.name.trim() || 'Salle sans nom'}
        </p>

        <div style={scroll}>
          {/* ── Temps disponible ─────────────────────────────────────────── */}
          <p style={sectionLabel}>J'AI COMBIEN DE TEMPS ?</p>
          <div style={chipRow}>
            {TIME_CHOICES.map((t) => (
              <button
                key={String(t)}
                onClick={() => patch({ timeBudgetMin: t })}
                style={chip(options.timeBudgetMin === t)}
                aria-pressed={options.timeBudgetMin === t}
              >
                {t === null ? 'Pas de limite' : `${t} min`}
              </button>
            ))}
          </div>

          {/* ── Forme du jour ────────────────────────────────────────────── */}
          <p style={sectionLabel}>LA FORME DU JOUR</p>
          <button onClick={() => patch({ tired: !options.tired })} style={toggleRow(options.tired)} role="switch" aria-checked={options.tired}>
            <span style={{ flex: 1, textAlign: 'left' }}>
              <span style={toggleTitle}>Pas en forme</span>
              <span style={toggleHint}>Charges cibles -10 %, repos +20 %</span>
            </span>
            <Switch on={options.tired} />
          </button>

          <p style={{ ...sectionLabel, marginTop: 14 }}>UNE ARTICULATION SENSIBLE ?</p>
          <div style={chipRow}>
            {ZONES.map((z) => (
              <button key={z} onClick={() => toggleZone(z)} style={chip(options.soreZones.includes(z))} aria-pressed={options.soreZones.includes(z)}>
                {ZONE_LABELS[z]}
              </button>
            ))}
          </div>

          {/* ── Salle ───────────────────────────────────────────────────── */}
          {/* Toujours affichée, même avec une seule salle enregistrée : c'est
              ici qu'on déclare une salle de passage, et ce besoin ne dépend pas
              du nombre de salles qu'on a déjà. */}
          <p style={{ ...sectionLabel, marginTop: 14 }}>DANS QUELLE SALLE ?</p>
          <div style={chipRow}>
            {gyms.map((g) => (
              <button key={g.id} onClick={() => setGymId(g.id)} style={chip(g.id === gymId)} aria-pressed={g.id === gymId}>
                {g.name.trim() || 'Salle sans nom'}
              </button>
            ))}
            <button onClick={() => setGymId(PASSAGE_GYM_ID)} style={chip(isPassage)} aria-pressed={isPassage}>
              Salle de passage
            </button>
          </div>

          {isPassage && (
            <div style={passageBox}>
              <p style={passageIntro}>
                Pour cette séance seulement — rien n'est ajouté à tes salles, et ta salle
                habituelle ne change pas.
              </p>
              <div style={chipRow}>
                {PASSAGE_PRESETS.map((p) => (
                  <button key={p.id} onClick={() => choosePreset(p)} style={chip(p.id === passageId)} aria-pressed={p.id === passageId}>
                    {p.label}
                  </button>
                ))}
              </div>
              <p style={{ ...toggleHint, marginTop: -6, marginBottom: 12 }}>{preset.hint}</p>

              <p style={sectionLabel}>CE QU'IL Y A VRAIMENT SUR PLACE</p>
              <div style={{ ...chipRow, marginBottom: 0 }}>
                {CATALOG_EQUIPMENT.filter((eq) => eq !== 'Autre').map((eq) => (
                  <button key={eq} onClick={() => toggleEquip(eq)} style={chip(passageEquip.includes(eq))} aria-pressed={passageEquip.includes(eq)}>
                    {eq}
                  </button>
                ))}
                <button onClick={() => setPassageBar((b) => !b)} style={chip(passageBar)} aria-pressed={passageBar}>
                  Barre de traction
                </button>
              </div>
            </div>
          )}

          {/* ── Aperçu ───────────────────────────────────────────────────── */}
          <div style={preview}>
            <div style={previewHead}>
              <span style={previewLabel}>CE QUE ÇA CHANGE</span>
              <span style={previewTime}>
                {baseMin} min → <strong style={{ color: active ? 'var(--brand-1)' : 'var(--text-secondary)' }}>
                  {adaptation.estimatedMin} min
                </strong>
              </span>
            </div>
            {active ? (
              <>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                  {adaptation.summary.map((line, i) => (
                    <li key={i} style={previewLine}>· {line}</li>
                  ))}
                </ul>
                {empty && (
                  <p role="alert" style={{ ...previewLine, color: 'color-mix(in srgb, #f5a623 var(--ink, 100%), #000)', fontWeight: 700, marginTop: 8 }}>
                    Aucun exercice de cette séance n'est faisable avec ces réglages. Coche le matériel
                    que tu as vraiment (barre de traction, haltères…) ou choisis une autre séance.
                  </p>
                )}
                <p style={previewFooter}>
                  {adapted.exercises.length} exercices ·{' '}
                  {adapted.exercises.reduce((n, e) => n + e.sets, 0)} séries
                </p>
              </>
            ) : (
              <p style={previewLine}>Rien pour l'instant — la séance reste celle du programme.</p>
            )}
          </div>
        </div>

        <div style={actions}>
          <button onClick={close} style={ghostBtn}>Annuler</button>
          <button
            onClick={() => onStart(active ? adaptation : null, gym.id, isPassage ? passageProfile : null)}
            disabled={empty}
            style={empty ? { ...primaryBtn, opacity: 0.4, cursor: 'default' } : primaryBtn}
          >
            {active ? 'Démarrer adaptée' : 'Démarrer'}
          </button>
        </div>
      </div>
    </div>
  );
};

// ─── Styles ────────────────────────────────────────────────────────────────

const backdrop: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 60,
  display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
};
const sheet: React.CSSProperties = {
  width: '100%', maxWidth: 480, maxHeight: '88dvh', display: 'flex', flexDirection: 'column',
  background: 'var(--bg-card-solid, var(--bg-card))', borderTopLeftRadius: 24, borderTopRightRadius: 24,
  border: '1px solid var(--border-mid)', borderBottom: 'none',
  padding: '10px 18px max(16px, env(safe-area-inset-bottom))',
};
const handle: React.CSSProperties = {
  width: 38, height: 4, borderRadius: 2, background: 'var(--border-strong)', margin: '0 auto 12px',
};
const title: React.CSSProperties = {
  color: 'var(--text-primary)', fontSize: 20, fontWeight: 800, letterSpacing: -0.3,
};
const subtitle: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 12, marginTop: 3 };
const scroll: React.CSSProperties = { overflowY: 'auto', paddingTop: 14, flex: 1 };
const sectionLabel: React.CSSProperties = {
  color: 'var(--text-dim)', fontSize: 9.5, fontWeight: 700, letterSpacing: 1.4, marginBottom: 8,
};
const chipRow: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 };
const chip = (on: boolean): React.CSSProperties => ({
  padding: '8px 12px', minHeight: 40, borderRadius: 12, fontSize: 12.5, fontWeight: 700, cursor: 'pointer',
  background: on ? 'rgba(var(--brand-1-rgb),0.16)' : 'var(--bg-elevated)',
  border: `1px solid ${on ? 'rgba(var(--brand-1-rgb),0.45)' : 'var(--border-strong)'}`,
  color: on ? 'var(--brand-1)' : 'var(--text-muted)',
});
const toggleRow = (on: boolean): React.CSSProperties => ({
  display: 'flex', alignItems: 'center', gap: 12, width: '100%',
  padding: '11px 14px', borderRadius: 14, cursor: 'pointer',
  background: on ? 'rgba(var(--brand-1-rgb),0.12)' : 'var(--bg-surface)',
  border: `1px solid ${on ? 'rgba(var(--brand-1-rgb),0.4)' : 'var(--border)'}`,
});
const toggleTitle: React.CSSProperties = {
  display: 'block', color: 'var(--text-primary)', fontSize: 14, fontWeight: 700,
};
const toggleHint: React.CSSProperties = {
  display: 'block', color: 'var(--text-dim)', fontSize: 11, marginTop: 2,
};
/** Interrupteur façon iOS — purement visuel, le clic est sur la ligne entière. */
const Switch: React.FC<{ on: boolean }> = ({ on }) => (
  <span
    aria-hidden="true"
    style={{
      width: 44, height: 26, borderRadius: 13, flexShrink: 0, position: 'relative',
      background: on ? 'var(--brand-1)' : 'var(--bg-higher)',
      border: '1px solid var(--border-strong)',
      transition: 'background 0.2s',
    }}
  >
    <span
      style={{
        position: 'absolute', top: 2, left: on ? 20 : 2,
        width: 20, height: 20, borderRadius: 10, background: '#fff',
        boxShadow: '0 1px 3px rgba(0,0,0,0.35)',
        transition: 'left 0.2s cubic-bezier(0.34, 1.4, 0.64, 1)',
      }}
    />
  </span>
);
const passageBox: React.CSSProperties = {
  marginTop: -4, marginBottom: 6, padding: '12px 12px 14px', borderRadius: 16,
  background: 'var(--bg-surface)', border: '1px solid var(--border)',
};
const passageIntro: React.CSSProperties = {
  color: 'var(--text-secondary)', fontSize: 12, lineHeight: '17px', marginBottom: 10,
};
const preview: React.CSSProperties = {
  marginTop: 16, marginBottom: 4, padding: 14, borderRadius: 16,
  background: 'var(--bg-base)', border: '1px solid var(--border)',
};
const previewHead: React.CSSProperties = {
  display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginBottom: 8,
};
const previewLabel: React.CSSProperties = {
  color: 'var(--text-dim)', fontSize: 9.5, fontWeight: 700, letterSpacing: 1.4,
};
const previewTime: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 13, fontWeight: 700 };
const previewLine: React.CSSProperties = {
  color: 'var(--text-secondary)', fontSize: 12.5, lineHeight: '18px', marginBottom: 3,
};
const previewFooter: React.CSSProperties = {
  color: 'var(--text-dim)', fontSize: 11.5, marginTop: 8,
  paddingTop: 8, borderTop: '1px solid var(--border-subtle)',
};
const actions: React.CSSProperties = {
  display: 'flex', gap: 8, paddingTop: 12, borderTop: '1px solid var(--border-subtle)', marginTop: 8,
};
const ghostBtn: React.CSSProperties = {
  padding: '14px 18px', borderRadius: 16, cursor: 'pointer',
  background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
  color: 'var(--text-muted)', fontSize: 14, fontWeight: 700,
};
const primaryBtn: React.CSSProperties = {
  flex: 1, padding: '14px', borderRadius: 16, cursor: 'pointer', border: 'none',
  background: 'linear-gradient(135deg, var(--brand-1), var(--brand-2))',
  color: '#fff', fontSize: 15, fontWeight: 800,
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { WorkoutDay, WorkoutSession } from '../data/types';
import { CATALOG_GROUPS, EXERCISE_CATALOG, EXERCISE_IMG_BASE, type CatalogExercise } from '../data/exercisesCatalog';
import { getBaseWorkout } from '../data/workouts';
import { useWorkoutStore } from '../store/workoutStore';
import { getUsedReplacements } from '../utils/training';
import { isPerformedSet, isWarmupSet } from '../utils/weight';
import { useDialog } from '../hooks/useDialog';
import { useSheetExit } from '../hooks/useSheetExit';
import { useSheetBack } from './ExerciseInfoSheet';
import { SessionTimingCard } from './SessionTimingCard';

interface SessionProgrammeProps {
workout: WorkoutDay;
session: WorkoutSession;
onSwitchTo: (exerciseId: string) => void;
onToggleSupersetRest: (groupId: string, disabled: boolean) => void;
onSetNameOverride: (exerciseId: string, name: string | null) => void;
/** Ajoute un exercice à la séance du jour, sans toucher au programme. */
onAddExercise?: (cat: CatalogExercise) => void;
/** Retire un exercice ajouté aujourd'hui et pas commencé. */
onRemoveExtra?: (exerciseId: string) => void;
}

/** Recherche insensible à la casse et aux accents. */
const normalize = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export const SessionProgramme: React.FC<SessionProgrammeProps> = ({
workout, session, onSwitchTo, onToggleSupersetRest, onSetNameOverride, onAddExercise, onRemoveExtra,
}) => {
const [modalExerciseId, setModalExerciseId] = useState<string | null>(null);
const [draft, setDraft] = useState('');
// Sélecteur d'exercice du catalogue (ouvert depuis la modale)
const [picking, setPicking] = useState(false);
// Même sélecteur, pour ajouter un exercice à la séance du jour
const [adding, setAdding] = useState(false);
const history = useWorkoutStore((s) => s.history);
const overrides = session.exerciseNameOverrides ?? {};
const disabledGroups = session.disabledSupersetGroupIds ?? [];

const modalExercise = workout.exercises.find((e) => e.id === modalExerciseId) ?? null;
const modalGroupDisabled = modalExercise?.supersetGroupId
? disabledGroups.includes(modalExercise.supersetGroupId)
: false;

const isExtra = (exerciseId: string) => !!session.extraExercises?.some((e) => e.id === exerciseId);
// Une série déjà faite serait perdue : on ne retire que ce qui n'est pas commencé.
const canRemoveModal = !!onRemoveExtra && !!modalExercise && isExtra(modalExercise.id)
&& !(session.exerciseProgress[modalExercise.id] ?? []).some(isPerformedSet);
const usedReplacements = useMemo(
() => (picking && modalExerciseId ? getUsedReplacements(history, modalExerciseId) : []),
[picking, modalExerciseId, history]
);

const openModal = (exerciseId: string) => {
setModalExerciseId(exerciseId);
setDraft(overrides[exerciseId] ?? '');
setPicking(false);
};

const closeModal = () => {
setModalExerciseId(null);
setDraft('');
setPicking(false);
};

/** Retaper le nom prévu n'est pas un remplacement : sinon l'exercice perd son historique. */
const asOverride = (exerciseId: string, name: string): string | null => {
const planned = getBaseWorkout(session.dayId)?.exercises.find((e) => e.id === exerciseId)?.name;
const shown = workout.exercises.find((e) => e.id === exerciseId)?.name;
// Exercice adapté : le nom d'origine reste marqué, `null` remettrait le nom adapté.
return planned && planned === shown && normalize(name.trim()) === normalize(planned) ? null : name;
};

const saveDraft = () => {
if (!modalExerciseId) return;
onSetNameOverride(modalExerciseId, draft.trim() ? asOverride(modalExerciseId, draft.trim()) : null);
closeModal();
};

const resetOverride = () => {
if (!modalExerciseId) return;
onSetNameOverride(modalExerciseId, null);
closeModal();
};

const goToExercise = () => {
if (!modalExerciseId) return;
onSwitchTo(modalExerciseId);
closeModal();
};

/**
 * Remplacement par un exercice du catalogue. On passe par le mécanisme
 * d'override de nom déjà en place : l'identifiant de l'exercice ne change pas,
 * donc les séries déjà faites, le minuteur et la progression de la séance sont
 * conservés. Seul l'exercice affiché change.
 */
const pickFromCatalog = (cat: CatalogExercise) => {
if (!modalExerciseId) return;
onSetNameOverride(modalExerciseId, asOverride(modalExerciseId, cat.name));
closeModal();
};

const pickUsedName = (name: string) => {
if (!modalExerciseId) return;
onSetNameOverride(modalExerciseId, asOverride(modalExerciseId, name));
closeModal();
};

const removeExtra = () => {
if (!modalExerciseId) return;
onRemoveExtra?.(modalExerciseId);
closeModal();
};

return (
<div style={scrollArea}>
<div style={inner}>
<p style={screenTitle}>{workout.name} - Programme de la séance</p>
<SessionTimingCard workout={workout} session={session} />
{workout.exercises.map((ex, idx) => {
const entries = session.exerciseProgress[ex.id] ?? [];
// Les échauffements ne sont pas des séries de travail : ils n'entrent pas dans le compte.
const work = entries.filter((e) => !isWarmupSet(e));
const doneCount = work.filter((e) => e.completed).length;
// Le nombre réel de séries, pas celui du programme : on a pu en retirer une.
const totalCount = entries.length > 0 ? work.length : ex.sets;
const isDone = entries.length > 0 && entries.every((e) => e.completed);
const isCurrent = idx === session.currentExerciseIndex && !isDone;
const statusLabel = isDone ? 'Terminé' : isCurrent ? 'En cours' : doneCount > 0 ? 'En cours' : 'À venir';
const statusColor = isDone ? '#4CAF50' : isCurrent ? 'var(--brand-1)' : doneCount > 0 ? '#FF9800' : 'var(--text-dim)';
const overrideName = overrides[ex.id];
const displayName = overrideName ?? ex.name;
const groupDisabled = ex.supersetGroupId ? disabledGroups.includes(ex.supersetGroupId) : false;
return (
<div key={ex.id} style={rowWrap}>
<button
onClick={() => openModal(ex.id)}
style={{
...row,
borderColor: isCurrent ? 'var(--brand-1)' : 'var(--border-mid)',
background: isCurrent ? 'var(--bg-elevated)' : 'var(--bg-card)',
}}
>
<div style={rowLeft}>
<span style={{ ...indexBadge, color: isDone ? '#4CAF50' : 'var(--text-dim)' }}>
{isDone ? 'OK' : idx + 1}
</span>
<div style={rowInfo}>
<p style={rowName}>
{displayName}
{overrideName && overrideName !== ex.name && <span style={substTag}> (remplace {ex.name})</span>}
</p>
<p style={rowMeta}>
{ex.muscleGroup} - {/* Que des échauffements : « 0/0 série » ne voudrait rien dire. */}
{entries.length > 0 && work.length === 0 ? 'échauffement seul' : `${doneCount}/${totalCount} ${totalCount > 1 ? 'séries' : 'série'}`}
{groupDisabled && ' – Repos ajouté'}
{isExtra(ex.id) && " – Ajouté aujourd'hui"}
</p>
</div>
</div>
<span style={{ ...statusPill, color: statusColor, borderColor: statusColor + '55' }}>
{statusLabel}
</span>
</button>
</div>
);
})}
{onAddExercise && (
<button onClick={() => setAdding(true)} style={addBtn}>+ Ajouter un exercice</button>
)}
</div>

{adding && onAddExercise && (
<ModalSheet label="Ajouter un exercice" onClose={() => setAdding(false)}>
{(close) => (
<CatalogPicker
mode="add"
onPick={(cat) => { setAdding(false); onAddExercise(cat); }}
onCancel={close}
/>
)}
</ModalSheet>
)}

{modalExercise && (
<ModalSheet label={modalExercise.name} onClose={closeModal} onBack={picking ? () => setPicking(false) : undefined}>
{(close) => picking ? (
<CatalogPicker
mode="replace"
usedNames={usedReplacements}
onPickName={pickUsedName}
muscleGroup={modalExercise.muscleGroup}
currentName={overrides[modalExercise.id] ?? modalExercise.name}
onPick={pickFromCatalog}
onCancel={() => setPicking(false)}
/>
) : (
<>
<p style={modalTitle}>{modalExercise.name}</p>
<p style={modalMeta}>{modalExercise.muscleGroup}</p>

<button onClick={() => setPicking(true)} style={modalCatalogBtn}>
Remplacer par un exercice du catalogue
</button>

<label style={modalLabel}>Nom pour cette séance</label>
<input
value={draft}
onChange={(e) => setDraft(e.target.value)}
placeholder={modalExercise.name}
style={modalInput}
/>

<div style={modalBtnRow}>
{overrides[modalExercise.id] && (
<button onClick={resetOverride} style={modalSecondaryBtn}>Réinitialiser</button>
)}
<button onClick={saveDraft} style={modalPrimaryBtn}>Enregistrer</button>
</div>

{modalExercise.isSuperset && modalExercise.supersetGroupId && (
<button
onClick={() => onToggleSupersetRest(modalExercise.supersetGroupId as string, !modalGroupDisabled)}
style={{ ...modalToggleBtn, color: modalGroupDisabled ? '#FF9800' : 'var(--text-muted)' }}
>
{modalGroupDisabled
? 'Repos ajouté – remettre l\'enchaînement'
: 'Machine occupée – ajouter du repos'}
</button>
)}

<button onClick={goToExercise} style={modalGoBtn}>Aller à cet exercice</button>
{canRemoveModal && (
<button onClick={removeExtra} style={modalRemoveBtn}>Retirer de la séance</button>
)}
<button onClick={close} style={modalCloseBtn}>Fermer</button>
</>
)}
</ModalSheet>
)}
</div>
);
};

/** Feuille du bas : se ferme à côté, avec Échap et avec le retour du téléphone. */
const ModalSheet: React.FC<{
label: string;
onClose: () => void;
/** Une étape plus loin dans la feuille : « retour » et Échap y reviennent au lieu de tout fermer. */
onBack?: () => void;
children: (close: () => void) => React.ReactNode;
}> = ({ label, onClose, onBack, children }) => {
const { closing, close } = useSheetExit(onClose);
const ref = useRef<HTMLDivElement>(null);
useDialog(ref, onBack ?? close);
useSheetBack(close);
// Changer d'étape retire le bouton qu'on vient de toucher : le clavier repart de la feuille.
const inside = !!onBack;
useEffect(() => { ref.current?.focus({ preventScroll: true }); }, [inside]);
return (
<div className={`m-backdrop${closing ? ' is-closing' : ''}`} style={modalBackdrop} onClick={close}>
{onBack && <BackStep onBack={onBack} />}
<div ref={ref} className={`m-sheet solid-surfaces${closing ? ' is-closing' : ''}`} style={modalCard} onClick={(e) => e.stopPropagation()}
// Échap ne doit pas aussi fermer le Programme ouvert derrière (vue iPad).
onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); (onBack ?? close)(); } }}
role="dialog" aria-modal="true" aria-label={label}>
{children(close)}
</div>
</div>
);
};

/** Étape intérieure d'une feuille : elle consomme son propre « retour ». */
const BackStep: React.FC<{ onBack: () => void }> = ({ onBack }) => { useSheetBack(onBack); return null; };

// ─── Sélecteur d'exercice du catalogue ───────────────────────────────────────

/**
 * Propose d'abord les exercices du même groupe musculaire (c'est le cas d'usage
 * réel : la machine est prise, il faut un remplaçant qui travaille la même
 * chose), puis tout le catalogue via la recherche.
 */
const CatalogPicker: React.FC<{
mode: 'replace' | 'add';
muscleGroup?: string;
currentName?: string;
/** Remplaçants déjà pris à la place de cet exercice, le plus récent d'abord. */
usedNames?: string[];
onPickName?: (name: string) => void;
onPick: (ex: CatalogExercise) => void;
onCancel: () => void;
}> = ({ mode, muscleGroup, currentName, usedNames = [], onPickName, onPick, onCancel }) => {
const [query, setQuery] = useState('');
// Pour ajouter, aucun muscle n'est imposé : on peut filtrer.
const [groupFilter, setGroupFilter] = useState('');
const group = mode === 'add' ? groupFilter : muscleGroup;
const shownNames = usedNames.filter((name) => name !== currentName).slice(0, 3);
const q = normalize(query.trim());

const results = useMemo(() => {
if (q !== '') {
return EXERCISE_CATALOG
.filter((ex) => (mode === 'replace' || !group || ex.group === group) && normalize(`${ex.name} ${ex.nameEn} ${ex.primary.join(' ')}`).includes(q))
.slice(0, 40);
}
// Même groupe musculaire d'abord, essentiels en tête pour tomber sur les
// remplaçants évidents sans avoir à chercher.
return EXERCISE_CATALOG
.filter((ex) => (group ? ex.group === group : ex.essential) && ex.name !== currentName)
.sort((a, b) => Number(b.essential) - Number(a.essential))
.slice(0, 40);
}, [q, mode, group, currentName]);

return (
<>
<p style={modalTitle}>{mode === 'add' ? 'Ajouter un exercice' : "Remplacer l'exercice"}</p>
{mode === 'add' && <p style={modalMeta}>Seulement pour aujourd'hui : ton programme ne change pas.</p>}
<p style={modalMeta}>
{q === '' ? (group ? `Exercices de ${group}` : 'Les exercices de base') : `${results.length} résultat${results.length > 1 ? 's' : ''}`}
</p>

<input
value={query}
onChange={(e) => setQuery(e.target.value)}
placeholder="Chercher dans tout le catalogue..."
aria-label="Chercher un exercice"
style={modalInput}
/>
{mode === 'add' && (
<select value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)} aria-label="Muscle" style={modalInput}>
<option value="">Tous les muscles</option>
{CATALOG_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}
</select>
)}

<div style={pickList}>
{q === '' && shownNames.length > 0 && (
<>
<p style={pickSection}>Déjà utilisés à sa place</p>
{shownNames.map((name) => (
<button key={name} onClick={() => onPickName?.(name)} style={{ ...pickRow, minHeight: 44 }}>
<span style={{ ...pickName, flex: 1, minWidth: 0, textAlign: 'left' }}>{name}</span>
</button>
))}
<p style={pickSection}>Autres idées</p>
</>
)}
{results.map((ex) => (
<button key={ex.id} onClick={() => onPick(ex)} style={pickRow}>
{ex.img && (
<img
src={`${EXERCISE_IMG_BASE}/${ex.img}`}
alt=""
loading="lazy"
style={pickThumb}
/>
)}
<div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
<p style={pickName}>
{ex.essential && <span style={{ color: 'var(--brand-1)' }}>★ </span>}
{ex.name}
</p>
<p style={pickMeta}>{ex.equipment} · {ex.type === 'Polyarticulaire' ? 'Poly.' : 'Isolation'}</p>
</div>
</button>
))}
{results.length === 0 && (
<p style={{ ...modalMeta, textAlign: 'center', padding: '14px 0' }}>
Aucun exercice ne correspond.
</p>
)}
</div>

<button onClick={onCancel} style={modalCloseBtn}>Retour</button>
</>
);
};

const scrollArea: React.CSSProperties = { flex: 1, overflowY: 'auto' };
const inner: React.CSSProperties = { maxWidth: 480, margin: '0 auto', padding: '16px 16px 100px' };
const screenTitle: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 12, fontWeight: 700, letterSpacing: 0.3, marginBottom: 14, textAlign: 'center' };
const rowWrap: React.CSSProperties = { marginBottom: 10 };
const row: React.CSSProperties = { width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, border: '1px solid var(--border-mid)', borderRadius: 16, padding: '14px 14px', cursor: 'pointer', textAlign: 'left' };
const rowLeft: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 };
const indexBadge: React.CSSProperties = { width: 28, height: 28, borderRadius: 14, background: 'var(--bg-elevated)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 800, flexShrink: 0 };
const rowInfo: React.CSSProperties = { minWidth: 0 };
const rowName: React.CSSProperties = { color: 'var(--text-primary)', fontSize: 15, fontWeight: 700, marginBottom: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
const substTag: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 11, fontWeight: 500 };
const rowMeta: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 12 };
const statusPill: React.CSSProperties = { fontSize: 10, fontWeight: 700, letterSpacing: 0.3, padding: '4px 10px', borderRadius: 20, border: '1px solid', flexShrink: 0, whiteSpace: 'nowrap' };

const modalBackdrop: React.CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 200 };
const modalCard: React.CSSProperties = { width: '100%', maxWidth: 480, background: 'var(--bg-card)', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: '20px 18px 28px', display: 'flex', flexDirection: 'column', gap: 10, maxHeight: '88dvh' };
const modalTitle: React.CSSProperties = { color: 'var(--text-primary)', fontSize: 17, fontWeight: 800 };
const modalMeta: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 12, marginTop: -6, marginBottom: 4 };
const modalLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 11, fontWeight: 700, letterSpacing: 0.3, marginTop: 4 };
const modalInput: React.CSSProperties = { width: '100%', background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', borderRadius: 12, padding: '12px 14px', color: 'var(--text-primary)', fontSize: 16, boxSizing: 'border-box' };
const modalBtnRow: React.CSSProperties = { display: 'flex', gap: 8 };
const modalPrimaryBtn: React.CSSProperties = { flex: 1, background: 'var(--brand-1)', border: '1px solid transparent', borderRadius: 12, padding: '12px', color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer' };
const modalSecondaryBtn: React.CSSProperties = { flex: 1, background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', borderRadius: 12, padding: '12px', color: 'var(--text-muted)', fontSize: 14, fontWeight: 700, cursor: 'pointer' };
const modalToggleBtn: React.CSSProperties = { background: 'var(--bg-elevated)', border: '1px dashed var(--border-strong)', borderRadius: 12, padding: '10px 12px', fontSize: 13, fontWeight: 700, cursor: 'pointer', textAlign: 'center' };
const modalGoBtn: React.CSSProperties = { background: 'transparent', border: '1px solid var(--border-mid)', borderRadius: 12, padding: '12px', color: 'var(--text-primary)', fontSize: 14, fontWeight: 700, cursor: 'pointer', marginTop: 4 };
const modalCloseBtn: React.CSSProperties = { background: 'transparent', border: 'none', color: 'var(--text-dim)', fontSize: 13, fontWeight: 600, cursor: 'pointer', minHeight: 40, padding: '6px', textAlign: 'center' };
const modalRemoveBtn: React.CSSProperties = { background: 'transparent', border: '1px solid var(--border-mid)', borderRadius: 12, padding: '12px', color: '#e0533d', fontSize: 14, fontWeight: 700, cursor: 'pointer' };
const addBtn: React.CSSProperties = { width: '100%', minHeight: 48, background: 'transparent', border: '1px dashed var(--border-strong)', borderRadius: 16, padding: '12px', color: 'var(--text-primary)', fontSize: 14, fontWeight: 700, cursor: 'pointer' };
const modalCatalogBtn: React.CSSProperties = { background: 'var(--brand-1)', border: '1px solid transparent', borderRadius: 12, padding: '12px', color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer' };

const pickList: React.CSSProperties = { flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, minHeight: 120, maxHeight: '48dvh' };
const pickSection: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 11, fontWeight: 700, margin: '4px 0 0' };
const pickRow: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: 8, borderRadius: 12, background: 'var(--bg-elevated)', border: '1px solid var(--border-mid)', cursor: 'pointer' };
const pickThumb: React.CSSProperties = { width: 42, height: 42, borderRadius: 9, objectFit: 'cover', flexShrink: 0, background: 'var(--bg-card)' };
const pickName: React.CSSProperties = { color: 'var(--text-primary)', fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
const pickMeta: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 11, marginTop: 1 };

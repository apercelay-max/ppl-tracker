import React, { useState, useEffect, useRef } from 'react';
import { IconClose, IconVolume, IconVolumeOff } from '../components/Icons';
import { isVoiceSupported, primeVoice, speak, stopVoice } from '../utils/voiceCoach';
import { getWorkout } from '../data/workouts';
import { getDayMeta } from '../data/programs';
import { Exercise } from '../data/types';
import { getMuscleRecoveryStatus, getLastExerciseSets } from '../utils/training';
import { getProgressionWeek } from '../data/workouts';
import { formatWeightForDisplay, weightUnitLabel } from '../utils/weight';
import { ExerciseAnimation } from '../components/ExerciseAnimation';
import { ExerciseGuide } from '../components/ExerciseGuide';
import { useWorkoutStore } from '../store/workoutStore';
import { SessionAdaptSheet } from '../components/SessionAdaptSheet';
import { GymPickerSheet } from '../components/GymPickerSheet';
import { plannedMinutes, type GymProfile, type SessionAdaptation } from '../utils/gymAdapt';
import { useScreenClass } from '../hooks/useScreenClass';

interface WorkoutIntroScreenProps {
dayId: string;
onBack: () => void;
// Reçoit le plan d'adaptation choisi dans la fiche « Adapter la séance »,
// ou null quand on démarre la séance du programme telle quelle.
onStart: (adaptation?: SessionAdaptation | null, gymId?: string, passageGym?: GymProfile | null) => void;
}

const restLabel = (seconds: number): string => {
const m = Math.floor(seconds / 60);
return m === 0 ? `${seconds} s` : seconds % 60 ? `${m} min ${seconds % 60}` : `${m} min`;
};

// Texte coloré : --ink fonce la teinte en thème clair, où l'orange et le vert vifs se lisent mal.
const ink = (c: string): string => `color-mix(in srgb, ${c} var(--ink, 100%), #000)`;

const CLOSE_DRAG_THRESHOLD = 90; // px glissés vers le bas pour fermer la fiche
const SHEET_TRANSITION = 'transform 260ms cubic-bezier(0.32, 0.72, 0, 1)';

// Écran d'aperçu affiché avant de démarrer une séance (style "Forme" /
// Apple Fitness+) : on voit le programme du jour et on ne rentre dans le
// minuteur/les séries qu'après avoir appuyé sur Démarrer. Un tap sur un
// exercice ouvre une fiche détaillée (bottom sheet, glisse depuis le bas),
// en lecture seule : y reprendre la carte de séance faisait croire qu'on
// pouvait déjà valider des séries, qui n'étaient enregistrées nulle part.
// On ferme en tapant le fond, la croix, Échap, ou en glissant la barre du haut.
export const WorkoutIntroScreen: React.FC<WorkoutIntroScreenProps> = ({ dayId, onBack, onStart }) => {
const screenClass = useScreenClass();
const history = useWorkoutStore((s) => s.history);
const customPrograms = useWorkoutStore((s) => s.customPrograms);
const currentWeek = useWorkoutStore((s) => s.currentWeek);
const uiStyle = useWorkoutStore((s) => s.uiStyle);
const weightUnit = useWorkoutStore((s) => s.weightUnit);
// Objectif du coach : replié par défaut dans le nouveau style (c'est un
// paragraphe de plusieurs lignes, pas une accroche).
const [focusOpen, setFocusOpen] = useState(false);
const workout = getWorkout(dayId);
const [detailExercise, setDetailExercise] = useState<Exercise | null>(null);
const [howOpen, setHowOpen] = useState(false);
const [sheetVisible, setSheetVisible] = useState(false);
const [adaptOpen, setAdaptOpen] = useState(false);
const voiceCoachEnabled = useWorkoutStore((s) => s.voiceCoachEnabled);
  const voiceNatural = useWorkoutStore((s) => s.voiceNatural);
const setVoiceCoachEnabled = useWorkoutStore((s) => s.setVoiceCoachEnabled);
const voiceRate = useWorkoutStore((s) => s.voiceRate);
const [gymPickerOpen, setGymPickerOpen] = useState(false);
const gyms = useWorkoutStore((s) => s.gyms);
const activeGymId = useWorkoutStore((s) => s.activeGymId);
const setActiveGym = useWorkoutStore((s) => s.setActiveGym);

// La question « tu es dans quelle salle ? » n'a de sens qu'à partir de deux
// salles enregistrées — sinon on démarre directement.
const demarrer = (adaptation: SessionAdaptation | null, gymId: string, passageGym: GymProfile | null = null) => {
// Une salle de passage ne devient JAMAIS la salle habituelle : sinon un
// week-end à l'hôtel ferait démarrer toutes les séances suivantes avec
// les haltères de l'hôtel.
if (!passageGym) setActiveGym(gymId);
onStart(adaptation, gymId, passageGym);
};
const handleStartClick = () => {
if (gyms.length > 1) { setGymPickerOpen(true); return; }
onStart(null, activeGymId);
};
const [isDragging, setIsDragging] = useState(false);
const [dragY, setDragY] = useState(0);
const dragStartY = useRef(0);
const dragYRef = useRef(0);

// Anime l'ouverture : on monte le sheet hors écran (translateY 100%) puis,
// une fois monté dans le DOM, on bascule sur place au frame suivant pour
// que la transition CSS ait quelque chose à animer.
useEffect(() => {
if (detailExercise) {
setDragY(0);
dragYRef.current = 0;
setHowOpen(false);
const id = requestAnimationFrame(() => setSheetVisible(true));
return () => cancelAnimationFrame(id);
}
setSheetVisible(false);
}, [detailExercise]);

const closeSheet = () => {
setSheetVisible(false);
setTimeout(() => setDetailExercise(null), 240);
};

useEffect(() => {
if (!detailExercise) return;
const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeSheet(); };
window.addEventListener('keydown', onKey);
return () => window.removeEventListener('keydown', onKey);
}, [detailExercise]);

// Écoute le déplacement du doigt/souris au niveau de la fenêtre (pas
// seulement sur la poignée) le temps du glissement — plus fiable que la
// capture de pointeur seule sur certains navigateurs mobiles (Safari iOS
// en PWA notamment).
useEffect(() => {
if (!isDragging) return;

const handleMove = (clientY: number) => {
const y = Math.max(0, clientY - dragStartY.current);
dragYRef.current = y;
setDragY(y);
};
const onPointerMove = (e: PointerEvent) => handleMove(e.clientY);
const onTouchMove = (e: TouchEvent) => {
if (e.touches[0]) handleMove(e.touches[0].clientY);
};
const onEnd = () => {
setIsDragging(false);
if (dragYRef.current > CLOSE_DRAG_THRESHOLD) {
closeSheet();
} else {
setDragY(0);
dragYRef.current = 0;
}
};

window.addEventListener('pointermove', onPointerMove);
window.addEventListener('pointerup', onEnd);
window.addEventListener('pointercancel', onEnd);
window.addEventListener('touchmove', onTouchMove, { passive: false });
window.addEventListener('touchend', onEnd);
window.addEventListener('touchcancel', onEnd);
return () => {
window.removeEventListener('pointermove', onPointerMove);
window.removeEventListener('pointerup', onEnd);
window.removeEventListener('pointercancel', onEnd);
window.removeEventListener('touchmove', onTouchMove);
window.removeEventListener('touchend', onEnd);
window.removeEventListener('touchcancel', onEnd);
};
// eslint-disable-next-line react-hooks/exhaustive-deps
}, [isDragging]);

const startDrag = (clientY: number) => {
dragStartY.current = clientY;
dragYRef.current = 0;
setIsDragging(true);
};
const onHandlePointerDown = (e: React.PointerEvent) => startDrag(e.clientY);
const onHandleTouchStart = (e: React.TouchEvent) => {
if (e.touches[0]) startDrag(e.touches[0].clientY);
};

if (!workout) return null;

const { accent, typeLabel } = getDayMeta(dayId, customPrograms);
const totalSets = workout.exercises.reduce((sum, ex) => sum + ex.sets, 0);

const duration = `${plannedMinutes(workout)} min`;
// Une séance vidée de ses exercices ne peut pas démarrer : startSession la refuse.
const empty = workout.exercises.length === 0;

// Groupes musculaires du programme du jour encore en récupération (voir
// Objectifs → Récupération) — alerte non bloquante, juste informative.
const dayMuscleGroups = new Set(workout.exercises.map((ex) => ex.muscleGroup));
const unrecoveredGroups = getMuscleRecoveryStatus(history).filter(
(s) => dayMuscleGroups.has(s.group) && s.hoursSince !== null && !s.recovered
);

return (
<div className={screenClass} style={container}>
<div style={scroll}>
<div style={headerRow}>
<button onClick={onBack} className="glass-icon" style={backBtn} aria-label="Retour">←</button>
<span style={{ ...typeBadge, background: `${accent}20`, color: ink(accent) }}>{typeLabel} · J{workout.dayNumber}</span>
</div>

{uiStyle === 'classique' ? (
<div style={{ ...heroCard, borderColor: `${accent}40` }}>
<h1 style={{ color: 'var(--text-primary)', fontSize: 26, fontWeight: 800, letterSpacing: -0.5 }}>{workout.name}</h1>
<p style={{ color: ink(accent), fontSize: 13, fontWeight: 700, marginTop: 4 }}>{workout.focus}</p>
<p style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 10 }}>{workout.muscleGroups}</p>
<div style={statsRow}>
<div style={statItem}>
<span style={statValue}>{workout.exercises.length}</span>
<span style={statLabel}>EXERCICES</span>
</div>
<div style={{ ...statItem, borderLeft: '1px solid var(--border-mid)', borderRight: '1px solid var(--border-mid)' }}>
<span style={statValue}>{totalSets}</span>
<span style={statLabel}>SÉRIES</span>
</div>
<div style={statItem}>
<span style={statValue}>{duration}</span>
<span style={statLabel}>DURÉE</span>
</div>
</div>
</div>
) : (
/* Nouveau style : le nom de la séance en grand, les muscles en étiquettes,
   les trois chiffres en tuiles, et l'objectif du coach replié — c'est un
   paragraphe, pas un titre. */
<section className="intro-hero">
<div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
<h1 className="home-hero-title">{workout.name}</h1>
<div className="home-chips">
{workout.muscleGroups.split(/\s*[/,·+]\s*/).map((g) => g.trim()).filter(Boolean).map((g) => (
<span key={g}>{g}</span>
))}
</div>
</div>
<div className="intro-stats">
<div className="intro-stat"><b>{workout.exercises.length}</b><span>Exercices</span></div>
<div className="intro-stat"><b>{totalSets}</b><span>Séries</span></div>
<div className="intro-stat"><b>{duration}</b><span>Durée</span></div>
</div>
{/* Deux mots ne méritent pas un bouton « déplier » : on les montre tels quels. */}
{workout.focus && workout.focus.length < 25 && <p className="intro-focus">{workout.focus}</p>}
{workout.focus && workout.focus.length >= 25 && (
<>
<button onClick={() => setFocusOpen((v) => !v)} className="intro-focus-btn" aria-expanded={focusOpen}>
{focusOpen ? "Masquer l'objectif" : 'Objectif de la séance'}
<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ transform: focusOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }}><polyline points="6 9 12 15 18 9" /></svg>
</button>
{focusOpen && <p className="intro-focus">{workout.focus}</p>}
</>
)}
</section>
)}

{unrecoveredGroups.length > 0 && (
<div style={recoveryWarning}>
<span style={{ fontSize: 18, flexShrink: 0 }}>⚠️</span>
<div>
<p style={{ color: 'color-mix(in srgb, #f5a623 calc(var(--ink, 100%) * 0.94), #000)', fontSize: 13, fontWeight: 700 }}>
Pas totalement récupéré
</p>
<p style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 3, lineHeight: '16px' }}>
{unrecoveredGroups.map((s, i) => (
<span key={s.group}>
{i > 0 && ', '}
{s.group} (encore {s.hoursRemaining >= 24 ? `${String(Math.round(s.hoursRemaining / 24 * 10) / 10).replace('.', ',')} j` : `${s.hoursRemaining} h`})
</span>
))}
</p>
</div>
</div>
)}

<p style={{ ...sectionLabel }}>AU PROGRAMME</p>
<div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 100 }}>
{workout.exercises.map((ex, i) => (
<button key={ex.id} style={exerciseRow} onClick={() => setDetailExercise(ex)}>
<span style={{ ...exerciseIndex, color: ink(accent) }}>{i + 1}</span>
<div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
<p style={{ color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700 }}>{ex.name}</p>
<p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 2 }}>{ex.muscleGroup}</p>
</div>
<span style={{ color: 'var(--text-muted)', fontSize: 12, fontWeight: 700, flexShrink: 0 }}>
{ex.sets} × {ex.targetReps}
</span>
<span style={{ color: 'var(--text-dim)', fontSize: 14, flexShrink: 0 }}>›</span>
</button>
))}
</div>
</div>

{detailExercise && (
<div
style={{ ...sheetBackdrop, opacity: sheetVisible ? 1 : 0, transition: 'opacity 240ms ease' }}
onClick={closeSheet}
>
<div
style={{
...sheetCard,
transform: sheetVisible ? `translateY(${dragY}px)` : 'translateY(100%)',
transition: isDragging ? 'none' : SHEET_TRANSITION,
}}
onClick={(e) => e.stopPropagation()}
role="dialog"
aria-modal="true"
aria-label={detailExercise.name}
>
<div
style={sheetHandleZone}
onPointerDown={onHandlePointerDown}
onTouchStart={onHandleTouchStart}
>
<div style={sheetHandle} />
<button onClick={closeSheet} style={closeBtn} aria-label="Fermer"><IconClose size={16} /></button>
</div>

<div className={uiStyle === 'classique' ? undefined : uiStyle === 'sport' ? 'sv2-tokens ui-sport' : uiStyle === 'epure' ? 'sv2-tokens ui-epure' : 'sv2-tokens'}>
{(() => {
const ex = detailExercise;
const last = getLastExerciseSets(history, ex.id)?.filter((s) => s.completed && s.reps !== '—') ?? [];
const rest = ex.restMode === 'superset' && ex.supersetOrder === 1
? 'Enchaîné avec le suivant'
: ex.restMode === 'bilateral'
? `Repos ${restLabel(ex.bilateralRestSeconds ?? 45)} entre les côtés, puis ${restLabel(ex.restSeconds)}`
: `Repos ${restLabel(ex.restSeconds)}`;
return (
<div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingBottom: 4 }}>
<p style={previewTag}>Aperçu · {ex.muscleGroup.toLowerCase()}</p>
<div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
<ExerciseAnimation exerciseId={ex.id} size={64} />
<h2 style={previewName}>{ex.name}</h2>
</div>
<div style={previewPills}>
<span style={previewPill}>{ex.sets} × {ex.targetReps}</span>
<span style={previewPill}>{rest}</span>
<span style={previewPill}>{getProgressionWeek(currentWeek).rir}</span>
</div>
{last.length > 0 && (
<p style={previewText}>
La dernière fois : {last.map((s) => (
Number.isFinite(parseFloat(s.weight))
? `${formatWeightForDisplay(s.weight, weightUnit)} ${weightUnitLabel(weightUnit)} × ${s.reps}`
: `${s.reps} reps`
)).join(', ')}
</p>
)}
{ex.notes && <p style={previewText}>Note du coach : {ex.notes}</p>}
<button onClick={() => setHowOpen((v) => !v)} style={howBtn} aria-expanded={howOpen}>
{howOpen ? 'Masquer les explications' : 'Comment faire ?'}
</button>
{howOpen && <div style={guideBox}><ExerciseGuide exerciseId={ex.id} name={ex.name} /></div>}
<button
onClick={() => { closeSheet(); handleStartClick(); }}
style={{ ...startBtn, flex: 'none', background: `linear-gradient(135deg, ${accent}, var(--brand-2))` }}
>
Démarrer la séance
</button>
</div>
);
})()}
</div>
</div>
</div>
)}

<div style={startBar}>
{/* Coach vocal, juste au-dessus de « Démarrer ».
    Deux raisons de le mettre ICI plutôt que seulement dans les réglages :
    c'est une décision qui se prend au moment d'attaquer (écouteurs ou pas,
    salle pleine ou pas), et surtout ce bouton est un GESTE UTILISATEUR —
    c'est ce que Safari exige pour autoriser la synthèse vocale. L'activer
    depuis cet écran déverrouille la voix pile avant la séance, au lieu de
    la laisser muette jusqu'au premier appui sur l'écran de séance. */}
{isVoiceSupported() && (
<button
onClick={() => {
const next = !voiceCoachEnabled;
setVoiceCoachEnabled(next);
if (next) { primeVoice(); speak('Coach vocal activé.', { rate: voiceRate, natural: voiceNatural }); }
else stopVoice();
}}
style={{
...voiceToggle,
borderColor: voiceCoachEnabled ? accent : 'var(--border-strong)',
color: voiceCoachEnabled ? ink(accent) : 'var(--text-dim)',
}}
aria-pressed={voiceCoachEnabled}
>
{voiceCoachEnabled ? <IconVolume size={15} /> : <IconVolumeOff size={15} />}
<span style={{ flex: 1, textAlign: 'left' }}>
Coach vocal
<span style={{ color: 'var(--text-dim)', fontWeight: 600 }}>
{voiceCoachEnabled ? ' — séries et repos annoncés' : ' — séance en silence'}
</span>
</span>
<span style={{ fontWeight: 800, fontSize: 11, letterSpacing: 0.6 }}>
{voiceCoachEnabled ? 'ON' : 'OFF'}
</span>
</button>
)}
{empty && (
<p style={{ maxWidth: 480, margin: '0 auto 8px', textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
Cette séance n'a aucun exercice : ajoutes-en un pour la démarrer.
</p>
)}
<div style={startRow}>
{/* Adapter avant de démarrer : temps dispo, forme du jour, matériel
disponible. Volontairement à côté de « Démarrer » et pas caché dans
les réglages — c'est une décision qui se prend au moment d'attaquer. */}
<button onClick={() => setAdaptOpen(true)} style={adaptBtn} title="Adapter la séance">
Adapter
</button>
<button onClick={handleStartClick} disabled={empty} style={{ ...startBtn, background: `linear-gradient(135deg, ${accent}, var(--brand-2))`, ...(empty ? { opacity: 0.4, cursor: 'default' } : {}) }}>
Démarrer
</button>
</div>
</div>

{adaptOpen && (
<SessionAdaptSheet
workout={workout}
onClose={() => setAdaptOpen(false)}
onStart={(adaptation, gymId, passageGym) => { setAdaptOpen(false); demarrer(adaptation, gymId, passageGym ?? null); }}
/>
)}

{gymPickerOpen && (
<GymPickerSheet
workout={workout}
onClose={() => setGymPickerOpen(false)}
onStart={(adaptation, gymId) => { setGymPickerOpen(false); demarrer(adaptation, gymId); }}
/>
)}
</div>
);
};

const container: React.CSSProperties = { height: '100dvh', overflowY: 'auto', position: 'relative' };
const scroll: React.CSSProperties = { maxWidth: 480, margin: '0 auto', padding: '0 16px' };
const headerRow: React.CSSProperties = {
display: 'flex', alignItems: 'center', gap: 14,
paddingTop: 'max(24px, env(safe-area-inset-top))', paddingBottom: 16,
};
const backBtn: React.CSSProperties = {
width: 36, height: 36, color: 'var(--text-muted)', cursor: 'pointer',
flexShrink: 0,
};
const typeBadge: React.CSSProperties = {
fontSize: 11, fontWeight: 800, letterSpacing: 1, padding: '6px 12px', borderRadius: 20,
};
const heroCard: React.CSSProperties = {
background: 'var(--bg-card)', borderRadius: 20, padding: 20, marginBottom: 24,
border: '1px solid var(--border-mid)',
};
const statsRow: React.CSSProperties = {
display: 'flex', marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--border-subtle)',
};
const statItem: React.CSSProperties = {
flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: '0 4px',
};
const statValue: React.CSSProperties = { color: 'var(--text-primary)', fontSize: 17, fontWeight: 800 };
const statLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 8, fontWeight: 700, letterSpacing: 1 };
const sectionLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5, marginBottom: 10 };
const recoveryWarning: React.CSSProperties = {
display: 'flex', alignItems: 'flex-start', gap: 10,
background: 'rgba(245, 166, 35, 0.1)', border: '1px solid rgba(245, 166, 35, 0.3)',
borderRadius: 14, padding: '12px 14px', marginBottom: 20,
};
const exerciseRow: React.CSSProperties = {
display: 'flex', alignItems: 'center', gap: 12,
background: 'var(--bg-surface)', border: '1px solid var(--border)',
borderRadius: 14, padding: '10px 14px', width: '100%', cursor: 'pointer',
};
const exerciseIndex: React.CSSProperties = { fontSize: 13, fontWeight: 800, width: 16, flexShrink: 0 };
const startBar: React.CSSProperties = {
position: 'fixed', bottom: 0, left: 0, right: 0,
padding: '14px 16px max(14px, env(safe-area-inset-bottom))',
background: 'linear-gradient(to top, var(--bg-base) 60%, transparent)',
};
const startRow: React.CSSProperties = {
display: 'flex', gap: 10, maxWidth: 480, margin: '0 auto',
};
const voiceToggle: React.CSSProperties = {
display: 'flex', alignItems: 'center', gap: 9,
maxWidth: 480, width: '100%', margin: '0 auto 8px',
padding: '10px 14px', borderRadius: 14, cursor: 'pointer',
background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
fontSize: 13, fontWeight: 700,
transition: 'border-color 0.2s, color 0.2s',
};
const startBtn: React.CSSProperties = {
flex: 1,
padding: '16px', borderRadius: 18, color: '#fff', fontSize: 16, fontWeight: 800,
cursor: 'pointer', boxShadow: '0 8px 24px rgba(0,0,0,0.3)',
};
const adaptBtn: React.CSSProperties = {
padding: '16px 18px', borderRadius: 18, flexShrink: 0,
background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)',
color: 'var(--text-secondary)', fontSize: 14, fontWeight: 700, cursor: 'pointer',
};
const sheetBackdrop: React.CSSProperties = {
position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)',
display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 50,
};
const sheetCard: React.CSSProperties = {
width: '100%', maxWidth: 480, background: 'var(--bg-card-solid, var(--bg-card))',
borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: '0 20px max(20px, env(safe-area-inset-bottom))',
border: '1px solid var(--border-mid)', borderBottom: 'none',
maxHeight: '85vh', overflowY: 'auto', willChange: 'transform',
};
const sheetHandleZone: React.CSSProperties = {
padding: '14px 0 12px', margin: '0 -20px 4px', touchAction: 'none', cursor: 'grab',
display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 44,
// Collée en haut : la fiche dépliée est longue, et la croix doit rester à portée.
position: 'sticky', top: 0, zIndex: 1, background: 'var(--bg-card-solid, var(--bg-card))',
};
const sheetHandle: React.CSSProperties = {
width: 36, height: 4, borderRadius: 2, background: 'var(--border-strong)',
};
const closeBtn: React.CSSProperties = {
position: 'absolute', right: 14, top: 0,
width: 44, height: 44, borderRadius: 22, background: 'var(--bg-elevated)',
color: 'var(--text-muted)', fontSize: 13, cursor: 'pointer', flexShrink: 0,
border: '1px solid var(--border-strong)',
};
// Les variables --h-* n'existent que dans les styles récents, d'où le repli.
const previewTag: React.CSSProperties = {
fontSize: 11, fontWeight: 700, letterSpacing: 1.2, textTransform: 'uppercase',
color: 'var(--h-muted, var(--text-dim))', margin: 0,
};
const previewName: React.CSSProperties = {
margin: 0, fontSize: 22, fontWeight: 800, lineHeight: 1.15, minWidth: 0, overflowWrap: 'anywhere',
color: 'var(--h-text, var(--text-primary))',
};
const previewPills: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6 };
const previewPill: React.CSSProperties = {
fontSize: 12, fontWeight: 600, padding: '6px 12px', borderRadius: 999,
border: '1px solid var(--h-line, var(--border-mid))', color: 'var(--h-text2, var(--text-secondary))',
};
const previewText: React.CSSProperties = {
margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--h-text2, var(--text-secondary))',
};
// Même couleur que la note juste au-dessus : le gris du guide était trop pâle ici en style Sport.
const guideBox = { '--text-muted': 'var(--h-text2, var(--text-secondary))' } as React.CSSProperties;
const howBtn: React.CSSProperties = {
alignSelf: 'flex-start', minHeight: 40, fontSize: 13, fontWeight: 700, cursor: 'pointer',
color: 'var(--h-text2, var(--text-secondary))', textDecoration: 'underline',
};

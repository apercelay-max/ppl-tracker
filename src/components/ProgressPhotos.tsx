import React, { useEffect, useState } from 'react';
import { addPhoto, deletePhoto, listPhotos, updatePhotoDate, type ProgressPhoto } from '../lib/progressPhotos';

// Photos de progression (écran Poids) : on les ajoute au fil des semaines et on
// compare deux dates côte à côte. Rangées sur le téléphone seulement, voir
// lib/progressPhotos.ts.

const formatDay = (ts: number) => new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

const gapLabel = (from: number, to: number): string => {
  const days = Math.round(Math.abs(to - from) / 86400000);
  if (days === 0) return 'Le même jour';
  if (days < 14) return `${days} jour${days > 1 ? 's' : ''} d'écart`;
  if (days < 61) return `${Math.round(days / 7)} semaines d'écart`;
  return `${Math.round(days / 30.4)} mois d'écart`;
};

/** Date au format d'un champ `<input type="date">`, à l'heure locale. */
const toDateInput = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const ProgressPhotos: React.FC = () => {
  const [photos, setPhotos] = useState<ProgressPhoto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leftId, setLeftId] = useState<string | null>(null);
  const [rightId, setRightId] = useState<string | null>(null);
  // Côté de la comparaison en train d'être choisi : le prochain toucher sur une
  // vignette le remplit.
  const [picking, setPicking] = useState<'left' | 'right' | null>(null);
  // Suppression en deux touchers (pas de fenêtre de confirmation native).
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const reload = () => listPhotos().then(setPhotos).catch(() => { setPhotos([]); setError('Les photos ne sont pas disponibles sur ce navigateur.'); });
  useEffect(() => { void reload(); }, []);

  // Un « Suppr. ? » oublié à l'écran ne doit pas rester armé : une photo effacée est perdue.
  useEffect(() => {
    if (!confirmDelete) return;
    const t = setTimeout(() => setConfirmDelete(null), 4000);
    return () => clearTimeout(t);
  }, [confirmDelete]);

  // Une adresse locale par photo, créée et libérée dans le même effet (sinon
  // le double montage du mode développement les libérerait trop tôt).
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    const m = new Map<string, string>();
    (photos ?? []).forEach((p) => m.set(p.id, URL.createObjectURL(p.blob)));
    setUrls(m);
    return () => m.forEach((u) => URL.revokeObjectURL(u));
  }, [photos]);

  if (photos === null) return null;

  // Par défaut : la toute première photo à gauche, la plus récente à droite.
  const byId = (id: string | null) => photos.find((p) => p.id === id);
  const one = byId(leftId) ?? photos[0];
  const two = byId(rightId) ?? photos[photos.length - 1];
  // La plus ancienne toujours à gauche, quel que soit l'ordre du choix.
  const [left, right] = one && two && one.takenAt > two.takenAt ? [two, one] : [one, two];

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true); setError(null);
    try {
      // La date du fichier vaut mieux que celle de l'import ; elle reste corrigeable.
      const takenAt = file.lastModified > 0 && file.lastModified <= Date.now() ? file.lastModified : Date.now();
      const added = await addPhoto(file, takenAt);
      await reload();
      // La nouvelle photo face à la plus ancienne (ou à la plus récente si c'est elle la plus ancienne).
      setLeftId(null);
      setRightId(null);
      const all = await listPhotos();
      if (all[0]?.id === added.id) setLeftId(added.id); else setRightId(added.id);
    } catch {
      setError("La photo n'a pas pu être enregistrée (format non lu ou plus de place).");
    } finally {
      setBusy(false);
    }
  };

  const handleThumb = (id: string) => {
    // L'autre côté garde sa photo, même si les deux échangent leurs places ensuite.
    const keep = picking === 'left' ? right : left;
    setLeftId(keep?.id ?? null);
    setRightId(id);
    setPicking(null);
    setConfirmDelete(null);
  };

  const handleDelete = async (id: string) => {
    if (confirmDelete !== id) { setConfirmDelete(id); return; }
    setConfirmDelete(null);
    setError(null);
    try {
      await deletePhoto(id);
    } catch {
      setError("La photo n'a pas pu être supprimée. Réessaie.");
      return;
    }
    if (leftId === id) setLeftId(null);
    if (rightId === id) setRightId(null);
    await reload();
  };

  const handleDate = async (id: string, value: string) => {
    const [y, m, d] = value.split('-').map(Number);
    // Saisie au clavier : l'année passe par 0002, 0020… avant d'être complète.
    if (!y || y < 2000 || value > toDateInput(Date.now())) return;
    setError(null);
    try {
      await updatePhotoDate(id, new Date(y, m - 1, d, 12).getTime());
      await reload();
    } catch {
      setError("La date n'a pas pu être enregistrée. Réessaie.");
    }
  };

  // Sous la grande photo : sa date et sa suppression (une croix sur la vignette se touchait par erreur).
  const tools = (p: ProgressPhoto) => (
    <>
      <input
        key={p.id}
        type="date"
        defaultValue={toDateInput(p.takenAt)}
        max={toDateInput(Date.now())}
        onChange={(e) => void handleDate(p.id, e.target.value)}
        style={dateInput}
        aria-label={`Date de la photo du ${formatDay(p.takenAt)}`}
      />
      <button
        type="button"
        onClick={() => void handleDelete(p.id)}
        style={{ ...delBtn, ...(confirmDelete === p.id ? delBtnConfirm : {}) }}
      >
        {confirmDelete === p.id ? 'Confirmer la suppression' : 'Supprimer'}
      </button>
    </>
  );

  const side = (which: 'left' | 'right', p: ProgressPhoto | undefined, label: string) => (
    <div style={{ flex: 1, minWidth: 0 }}>
      <button
        type="button"
        onClick={() => setPicking(picking === which ? null : which)}
        style={{ ...frame, outline: picking === which ? '2px solid var(--brand-1)' : 'none' }}
        aria-label={`Changer la photo « ${label} »`}
      >
        {p && <img src={urls.get(p.id)} alt={`${label}, ${formatDay(p.takenAt)}`} style={img} />}
      </button>
      <p style={caption}><b style={{ color: 'var(--text-secondary)' }}>{label}</b> · {p ? formatDay(p.takenAt) : '—'}</p>
      {p && tools(p)}
    </div>
  );

  return (
    <div>
      <p style={sectionLabel}>PHOTOS</p>
      <div style={card}>
        {photos.length >= 2 && left && right && (
          <>
            <div style={{ display: 'flex', gap: 8 }}>
              {side('left', left, 'Avant')}
              {side('right', right, 'Après')}
            </div>
            <p style={{ ...hint, textAlign: 'center', marginTop: 6 }}>
              {picking ? 'Touche une vignette ci-dessous pour la mettre à la place.' : gapLabel(left.takenAt, right.takenAt)}
            </p>
          </>
        )}
        {photos.length === 1 && (
          <>
            <div style={{ ...frame, cursor: 'default' }}><img src={urls.get(photos[0].id)} alt={`Photo du ${formatDay(photos[0].takenAt)}`} style={img} /></div>
            <p style={caption}>{formatDay(photos[0].takenAt)}</p>
            {tools(photos[0])}
          </>
        )}

        {photos.length > 0 && (
          <div style={thumbRow}>
            {[...photos].reverse().map((p) => (
              <button key={p.id} type="button" onClick={() => handleThumb(p.id)} style={{ ...thumb, outline: p.id === left?.id || p.id === right?.id ? '2px solid var(--brand-1)' : 'none' }} aria-label={`Photo du ${formatDay(p.takenAt)}`}>
                <img src={urls.get(p.id)} alt="" style={img} />
              </button>
            ))}
          </div>
        )}

        <p style={hint}>
          {photos.length < 2
            ? 'Prends-toi en photo toutes les 2 à 4 semaines, même pose et même lumière : la comparaison montre ce que la balance ne dit pas.'
            : 'Même pose, même lumière, même heure : c’est ce qui rend la comparaison parlante.'}
          {' '}Tes photos restent sur ce téléphone : elles ne sont ni synchronisées ni envoyées.
        </p>
        {error && <p style={{ ...hint, color: '#f5a623' }}>{error}</p>}
        <label style={{ ...addBtn, opacity: busy ? 0.6 : 1 }}>
          {busy ? 'Enregistrement…' : 'Ajouter une photo'}
          <input type="file" accept="image/*" onChange={handleFile} disabled={busy} style={{ display: 'none' }} />
        </label>
      </div>
    </div>
  );
};

const sectionLabel: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5, marginBottom: 10, marginTop: 16 };
const card: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 14, padding: 14,
  border: '1px solid var(--border-mid)', marginBottom: 8,
};
const frame: React.CSSProperties = {
  display: 'block', width: '100%', aspectRatio: '3 / 4', borderRadius: 10, overflow: 'hidden',
  background: 'var(--bg-elevated)', padding: 0, cursor: 'pointer', outlineOffset: 2,
};
const img: React.CSSProperties = { width: '100%', height: '100%', objectFit: 'cover', display: 'block' };
const caption: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 11, marginTop: 6, textAlign: 'center' };
const hint: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 11, lineHeight: '15px', marginTop: 10 };
const thumbRow: React.CSSProperties = { display: 'flex', gap: 8, overflowX: 'auto', marginTop: 12, padding: '2px 2px 4px' };
const thumb: React.CSSProperties = {
  display: 'block', flexShrink: 0, width: 56, height: 74, borderRadius: 8, overflow: 'hidden', padding: 0,
  background: 'var(--bg-elevated)', cursor: 'pointer', outlineOffset: 1,
};
const dateInput: React.CSSProperties = {
  display: 'block', width: '100%', minWidth: 0, minHeight: 40, marginTop: 6, padding: '6px 8px', borderRadius: 10,
  background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', color: 'var(--text-primary)',
  fontSize: 16, fontFamily: 'inherit', textAlign: 'center',
};
const delBtn: React.CSSProperties = {
  display: 'block', width: '100%', minHeight: 40, marginTop: 4, borderRadius: 10,
  color: 'var(--text-muted)', fontSize: 12, textDecoration: 'underline', cursor: 'pointer',
};
const delBtnConfirm: React.CSSProperties = { background: '#e53935', color: '#fff', fontWeight: 700, textDecoration: 'none' };
const addBtn: React.CSSProperties = {
  display: 'block', width: '100%', marginTop: 12, textAlign: 'center',
  background: 'linear-gradient(135deg, var(--brand-1), var(--brand-2))',
  borderRadius: 10, padding: '11px 14px', color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer',
};

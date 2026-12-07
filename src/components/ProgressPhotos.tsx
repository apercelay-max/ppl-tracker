import React, { useEffect, useState } from 'react';
import { addPhoto, deletePhoto, listPhotos, type ProgressPhoto } from '../lib/progressPhotos';
import { dateLocale } from '../i18n';

// Photos de progression (écran Poids) : on les ajoute au fil des semaines et on
// compare deux dates côte à côte. Rangées sur le téléphone seulement, voir
// lib/progressPhotos.ts.

const formatDay = (ts: number) => new Date(ts).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });

const gapLabel = (from: number, to: number): string => {
  const days = Math.round(Math.abs(to - from) / 86400000);
  if (days === 0) return 'Le même jour';
  if (days < 14) return `${days} jour${days > 1 ? 's' : ''} d'écart`;
  if (days < 61) return `${Math.round(days / 7)} semaines d'écart`;
  return `${Math.round(days / 30.4)} mois d'écart`;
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
  const left = byId(leftId) ?? photos[0];
  const right = byId(rightId) ?? photos[photos.length - 1];

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true); setError(null);
    try {
      const added = await addPhoto(file);
      await reload();
      setRightId(added.id);
    } catch {
      setError("La photo n'a pas pu être enregistrée (format non lu ou plus de place).");
    } finally {
      setBusy(false);
    }
  };

  const handleThumb = (id: string) => {
    if (picking === 'left') setLeftId(id);
    else if (picking === 'right') setRightId(id);
    else setRightId(id);
    setPicking(null);
  };

  const handleDelete = async (id: string) => {
    if (confirmDelete !== id) { setConfirmDelete(id); return; }
    setConfirmDelete(null);
    await deletePhoto(id).catch(() => {});
    if (leftId === id) setLeftId(null);
    if (rightId === id) setRightId(null);
    await reload();
  };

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
          <div style={{ ...frame, cursor: 'default' }}><img src={urls.get(photos[0].id)} alt={`Photo du ${formatDay(photos[0].takenAt)}`} style={img} /></div>
        )}

        {photos.length > 0 && (
          <div style={thumbRow}>
            {[...photos].reverse().map((p) => (
              <div key={p.id} style={{ position: 'relative', flexShrink: 0 }}>
                <button type="button" onClick={() => handleThumb(p.id)} style={{ ...thumb, outline: p.id === left?.id || p.id === right?.id ? '2px solid var(--brand-1)' : 'none' }} aria-label={`Photo du ${formatDay(p.takenAt)}`}>
                  <img src={urls.get(p.id)} alt="" style={img} />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(p.id)}
                  style={{ ...delBtn, ...(confirmDelete === p.id ? delBtnConfirm : {}) }}
                  aria-label={confirmDelete === p.id ? 'Confirmer la suppression' : 'Supprimer cette photo'}
                >
                  {confirmDelete === p.id ? 'Suppr. ?' : '×'}
                </button>
              </div>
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
const thumbRow: React.CSSProperties = { display: 'flex', gap: 8, overflowX: 'auto', marginTop: 12, paddingBottom: 4, paddingTop: 2 };
const thumb: React.CSSProperties = {
  display: 'block', width: 56, height: 74, borderRadius: 8, overflow: 'hidden', padding: 0,
  background: 'var(--bg-elevated)', cursor: 'pointer', outlineOffset: 1,
};
const delBtn: React.CSSProperties = {
  position: 'absolute', top: 2, right: 2, minWidth: 20, height: 20, borderRadius: 10, padding: '0 5px',
  background: 'rgba(0,0,0,0.6)', color: '#fff', fontSize: 12, lineHeight: '20px', cursor: 'pointer',
};
const delBtnConfirm: React.CSSProperties = { background: '#e53935', fontSize: 9, fontWeight: 700 };
const addBtn: React.CSSProperties = {
  display: 'block', width: '100%', marginTop: 12, textAlign: 'center',
  background: 'linear-gradient(135deg, var(--brand-1), var(--brand-2))',
  borderRadius: 10, padding: '11px 14px', color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer',
};

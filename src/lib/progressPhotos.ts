// ─── Photos de progression ──────────────────────────────────────────────────
// Rangées dans IndexedDB, sur ce téléphone uniquement : ce sont des photos du
// corps, donc des données très personnelles. Elles ne passent ni par le store
// (qui est synchronisé vers Supabase et exporté en JSON), ni par le cloud.
// Contrepartie assumée : changer de téléphone ou vider les données du
// navigateur les fait disparaître (c'est dit dans l'écran).
//
// Chaque photo est réduite avant d'être rangée (voir shrinkImage) : une photo
// d'iPhone pèse plusieurs Mo, et le navigateur peut limiter la place.

export interface ProgressPhoto {
  id: string;
  takenAt: number;
  blob: Blob;
}

const DB_NAME = 'ppl-tracker-photos';
const STORE = 'photos';
const MAX_SIDE = 1280;

const openDb = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('indexedDB indisponible')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
};

/** Toutes les photos, de la plus ancienne à la plus récente. */
export const listPhotos = async (): Promise<ProgressPhoto[]> => {
  const all = await run<ProgressPhoto[]>('readonly', (s) => s.getAll() as IDBRequest<ProgressPhoto[]>);
  return all.sort((a, b) => a.takenAt - b.takenAt);
};

export const deletePhoto = (id: string): Promise<undefined> => run('readwrite', (s) => s.delete(id) as IDBRequest<undefined>);

/** Corrige la date d'une photo (celle d'une photo importée n'est pas toujours la bonne). */
export const updatePhotoDate = async (id: string, takenAt: number): Promise<void> => {
  const photo = await run<ProgressPhoto | undefined>('readonly', (s) => s.get(id) as IDBRequest<ProgressPhoto | undefined>);
  if (photo) await run('readwrite', (s) => s.put({ ...photo, takenAt }));
};

/** Réduit l'image (côté le plus long : MAX_SIDE px) et la ré-encode en JPEG. */
const shrinkImage = (file: Blob): Promise<Blob> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      // Les navigateurs récents appliquent déjà l'orientation EXIF à <img> :
      // naturalWidth/Height sont ceux de la photo telle qu'on la voit.
      const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) { resolve(file); return; }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((b) => resolve(b ?? file), 'image/jpeg', 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image illisible')); };
    img.src = url;
  });

export const addPhoto = async (file: Blob, takenAt: number = Date.now()): Promise<ProgressPhoto> => {
  const blob = await shrinkImage(file);
  const photo: ProgressPhoto = { id: `photo-${takenAt}-${Math.random().toString(36).slice(2, 8)}`, takenAt, blob };
  await run('readwrite', (s) => s.put(photo));
  return photo;
};

import React, { useEffect, useState } from 'react';
import { useStorageStatus } from '../store/workoutStore';

// Remplace l'alerte du store quand le téléphone n'arrive plus à enregistrer.
export const StorageBanner: React.FC = () => {
  const full = useStorageStatus((s) => s.full);
  const unreadable = useStorageStatus((s) => s.unreadable);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const silence = (e: Event) => { e.preventDefault(); setHidden(false); };
    window.addEventListener('ppl-storage', silence);
    return () => window.removeEventListener('ppl-storage', silence);
  }, []);

  if (hidden || (!full && !unreadable)) return null;
  return (
    <div role="alert" style={banner}>
      <span style={{ flex: 1 }}>
        {unreadable
          ? 'Tes données enregistrées sont illisibles. Rien n\'a été effacé, mais rien de nouveau ne sera enregistré. Importe une sauvegarde ou reprends une copie de secours (Réglages → Données).'
          : 'Ton téléphone n\'a plus de place : tes dernières modifications ne sont pas enregistrées. Exporte une sauvegarde (Réglages → Données).'}
      </span>
      <button style={close} onClick={() => setHidden(true)} aria-label="Masquer le message">✕</button>
    </div>
  );
};

const banner: React.CSSProperties = {
  position: 'fixed', left: 10, right: 10, top: 'max(10px, env(safe-area-inset-top))', zIndex: 900,
  display: 'flex', gap: 10, alignItems: 'flex-start', maxWidth: 460, margin: '0 auto',
  background: 'var(--bg-card)', color: 'var(--text-primary)', border: '1px solid #e03030',
  borderRadius: 14, padding: '10px 12px', fontSize: 12.5, lineHeight: '18px',
};
const close: React.CSSProperties = { minWidth: 32, minHeight: 32, cursor: 'pointer', color: 'var(--text-muted)' };

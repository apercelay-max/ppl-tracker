import React, { useState } from 'react';
import { useStorageStatus, useWorkoutStore } from '../store/workoutStore';
import { getConflictInfo, summarizeHistory } from '../lib/sync';
import { markExported } from '../lib/localBackups';
import { supabase } from '../lib/supabaseClient';

interface SyncConflictModalProps {
  remoteUpdatedAt: string;
  /** Une réponse `false` signale que le choix n'a pas pu être appliqué. */
  onUseCloud: () => unknown;
  onUseDevice: () => unknown;
}

const describe = ({ sessions, lastDate }: { sessions: number; lastDate: number | null }): string => {
  const day = lastDate ? `, dernière le ${new Date(lastDate).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : '';
  return `${sessions} séance${sessions > 1 ? 's' : ''}${day}`;
};

// La fenêtre couvre tout l'écran : l'export doit être ici, les Réglages sont hors d'atteinte.
const exportDevice = () => {
  const raw = localStorage.getItem('ppl-tracker-store');
  if (!raw) return;
  const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `ppl-tracker-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  markExported();
};

export const SyncConflictModal: React.FC<SyncConflictModalProps> = ({ remoteUpdatedAt, onUseCloud, onUseDevice }) => {
  const history = useWorkoutStore((s) => s.history);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // Fermée pour cette ouverture seulement : rien n'est envoyé tant que le choix n'est pas fait.
  const [later, setLater] = useState(false);
  // Sauvegarde illisible : rien ne peut partir de cet appareil, seul le cloud est proposé.
  const unreadable = useStorageStatus((s) => s.unreadable);
  const { otherAccount, cloud } = getConflictInfo();
  const device = summarizeHistory(history);
  const dateLabel = remoteUpdatedAt
    ? new Date(remoteUpdatedAt).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
    : '';

  const choose = async (action: () => unknown, warning: string | null) => {
    if (warning && !window.confirm(warning)) return;
    setBusy(true);
    setFailed(false);
    if ((await action()) === false) setFailed(true);
    setBusy(false);
  };

  // On ne demande confirmation que si le choix fait perdre des séances.
  const useCloud = () => choose(onUseCloud, !cloud
    ? `Repartir de zéro sur cet appareil ? Ses ${device.sessions} séance(s) seront retirées (une copie de secours reste dans les Réglages).`
    : device.sessions > cloud.sessions
      ? `Cet appareil a ${device.sessions} séance(s), le cloud ${cloud.sessions}. Remplacer quand même celles de l'appareil ?`
      : null);
  const useDevice = () => choose(onUseDevice, cloud && cloud.sessions > device.sessions
    ? `Le cloud a ${cloud.sessions} séance(s), cet appareil ${device.sessions}. Remplacer quand même le cloud ?`
    : null);

  if (later) return null;

  return (
    <div className="m-backdrop" style={overlay}>
      <div className="m-modal" style={card} role="dialog" aria-modal="true" aria-labelledby="sync-conflict-title">
        <h2 id="sync-conflict-title" style={title}>
          {otherAccount ? 'Ces données viennent d\'un autre compte' : 'Données trouvées dans le cloud'}
        </h2>
        <p style={text}>
          {otherAccount
            ? 'Un autre compte s\'est servi de cet appareil. Ne garde ses données que si elles sont à toi.'
            : 'Ce compte et cet appareil ont chacun leurs données. Que veux-tu garder ?'}
        </p>
        <p style={text}>
          {cloud && <>Cloud : {describe(cloud)} (enregistré le {dateLabel}).<br /></>}
          Cet appareil : {describe(device)}.
        </p>
        <button style={{ ...btn, ...btnPrimary }} onClick={useCloud} disabled={busy}>
          {cloud ? 'Charger les données du cloud sur cet appareil' : 'Commencer à zéro dans ce compte'}
        </button>
        {!unreadable && (
          <button style={btn} onClick={useDevice} disabled={busy}>
            {cloud ? 'Garder les données de cet appareil (remplace le cloud)' : 'Copier ces données dans ce compte'}
          </button>
        )}
        {failed && <p role="alert" style={{ ...note, color: '#e03030', marginBottom: 10 }}>Pas de réponse du cloud. Vérifie ta connexion et réessaie.</p>}
        <button style={btn} onClick={exportDevice}>Exporter une sauvegarde de cet appareil</button>
        <button style={btn} onClick={() => setLater(true)} disabled={busy}>
          Décider plus tard (la synchro reste en pause)
        </button>
        <button style={btn} onClick={() => { void supabase?.auth.signOut({ scope: 'local' }); }}>
          Annuler et me déconnecter
        </button>
        <p style={note}>Avant tout remplacement, une copie de secours est gardée dans les Réglages.</p>
      </div>
    </div>
  );
};

const overlay: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.72)', zIndex: 1000,
  display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
};
const card: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 18, padding: 22, maxWidth: 420, width: '100%',
  border: '1px solid var(--border-mid)', maxHeight: '100%', overflowY: 'auto',
};
const title: React.CSSProperties = { color: 'var(--text-primary)', fontSize: 17, fontWeight: 800, marginBottom: 10 };
const text: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 13, lineHeight: '19px', marginBottom: 16 };
const btn: React.CSSProperties = {
  width: '100%', padding: '12px 0', borderRadius: 12, marginBottom: 10, fontSize: 13.5, fontWeight: 700,
  background: 'var(--bg-elevated)', color: 'var(--text-primary)', border: '1px solid var(--border-strong)', cursor: 'pointer',
};
const btnPrimary: React.CSSProperties = { background: 'var(--brand-1)', color: '#fff', border: 'none' };
const note: React.CSSProperties = { color: 'var(--text-dim)', fontSize: 11, lineHeight: '15px', marginTop: 4 };

import React from 'react';

interface Props { children: React.ReactNode; onHome?: () => void }

// Un écran qui n'arrive pas à se télécharger (pas de réseau, nouvelle version
// publiée) ou qui plante démontait toute l'appli : écran vide, plus aucun bouton.
export class ErrorBoundary extends React.Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  componentDidCatch(error: unknown) { console.error('Écran en erreur', error); }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" style={box}>
        <h1 style={title}>Impossible d'ouvrir cet écran</h1>
        <p style={text}>Vérifie ta connexion, puis réessaie. Tes données restent sur ton téléphone.</p>
        {/* Recharger la page : un fichier qui a échoué n'est pas redemandé sans ça. */}
        <button style={{ ...btn, ...primary }} onClick={() => window.location.reload()}>Réessayer</button>
        {this.props.onHome && <button style={btn} onClick={this.props.onHome}>Retour à l'accueil</button>}
      </div>
    );
  }
}

const box: React.CSSProperties = {
  height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
  gap: 10, padding: 24, textAlign: 'center', background: 'var(--bg-base)',
};
const title: React.CSSProperties = { color: 'var(--text-primary)', fontSize: 18, fontWeight: 800 };
const text: React.CSSProperties = { color: 'var(--text-muted)', fontSize: 13, lineHeight: '19px', maxWidth: 320, marginBottom: 6 };
const btn: React.CSSProperties = {
  width: '100%', maxWidth: 260, padding: '12px 0', borderRadius: 12, fontSize: 13.5, fontWeight: 700, cursor: 'pointer',
  background: 'var(--bg-elevated)', color: 'var(--text-primary)', border: '1px solid var(--border-strong)',
};
const primary: React.CSSProperties = { background: 'var(--brand-1)', color: '#fff', border: 'none' };

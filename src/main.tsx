import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useWorkoutStore } from './store/workoutStore';

// Plusieurs onglets / la PWA et le navigateur partagent le même stockage : sans
// ça, chacun écrase silencieusement les données de l'autre à sa prochaine écriture.
window.addEventListener('storage', (e) => {
  if (e.key === 'ppl-tracker-store' && e.newValue) void useWorkoutStore.persist.rehydrate();
});

// Mode « Système » : le thème enregistré peut dater d'avant la fermeture. Corrigé
// avant le premier affichage pour éviter un passage d'un thème à l'autre.
if (useWorkoutStore.getState().themeMode === 'system' && window.matchMedia) {
  const theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  if (useWorkoutStore.getState().theme !== theme) useWorkoutStore.setState({ theme });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);

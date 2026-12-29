import React from 'react';
import { getGuide } from '../data/exercisesCatalog';
import { findGuideMatch } from '../utils/catalogMatch';

/**
 * « Comment faire ? » : la fiche du catalogue, au même endroit pour le catalogue,
 * l'aperçu et la séance. Aucun texte n'est inventé ici : sans fiche assez proche,
 * on le dit plutôt que d'expliquer un autre mouvement.
 */
export const ExerciseGuide: React.FC<{ exerciseId: string; name: string }> = ({ exerciseId, name }) => {
  const match = findGuideMatch(exerciseId, name);
  if (!match) {
    return (
      <p style={bodyText}>
        Pas de fiche fiable pour cet exercice : demande à quelqu'un de la salle de te montrer.
      </p>
    );
  }
  const guide = getGuide(match.exercise);
  return (
    <div>
      {!match.exact && (
        <p style={{ ...bodyText, marginBottom: 14 }}>
          Fiche la plus proche : <b style={{ color: 'var(--text-secondary)' }}>{match.exercise.name}</b>
        </p>
      )}

      <Section title="Exécution">
        <ol style={{ paddingLeft: 18, margin: 0 }}>
          {guide.steps.map((s, i) => (
            <li key={i} style={{ ...bodyText, marginBottom: 6 }}>{s}</li>
          ))}
        </ol>
      </Section>

      <Section title="Conseils">
        {guide.tips.map((s, i) => (
          <p key={i} style={{ ...bodyText, marginBottom: 5 }}>• {s}</p>
        ))}
      </Section>

      <Section title="Erreurs courantes">
        {guide.mistakes.map((s, i) => (
          <p key={i} style={{ ...bodyText, marginBottom: 5 }}>⚠️ {s}</p>
        ))}
      </Section>

      <p style={{ ...bodyText, color: 'var(--text-secondary)', fontWeight: 600 }}>
        Commence léger. Arrête si tu as mal, et demande de l'aide si tu as un doute.
      </p>
    </div>
  );
};

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div style={{ marginBottom: 18 }}>
    <p style={sectionLabel}>{title}</p>
    {children}
  </div>
);

// Seulement des variables générales : le guide s'affiche aussi dans des fenêtres
// où les couleurs --h-* n'existent pas.
const sectionLabel: React.CSSProperties = {
  color: 'var(--text-dim)', fontSize: 10, fontWeight: 700, letterSpacing: 1.5, marginBottom: 8,
};
const bodyText: React.CSSProperties = {
  color: 'var(--text-muted)', fontSize: 13, lineHeight: '19px', margin: 0,
};

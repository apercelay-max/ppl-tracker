import React, { useState } from 'react';
import type { SplashStory } from '../utils/splashStory';

interface SplashScreenProps {
  fadingOut: boolean;
  firstName?: string;
  story: SplashStory | null;
  /** La carte a été ouverte : l'écran ne doit plus partir tout seul. */
  onExpand: () => void;
  /** Toucher le bas de l'écran : on passe directement à l'accueil. */
  onSkip: () => void;
}

// Écran de démarrage : les disques glissent sur la barre (rouge puis violet),
// la barre « claque », puis monte et laisse place à « PPL » et au bonjour.
// Une carte apparaît ensuite avec un souvenir de la dernière séance ou un
// conseil ; la toucher l'ouvre pour voir le détail. Le bas de l'écran sert à
// passer. Tout le mouvement est en CSS (index.css, section « Écran de
// démarrage ») : le réglage « Animations réduites » le coupe sans code en plus.
export const SplashScreen: React.FC<SplashScreenProps> = ({ fadingOut, firstName, story, onExpand, onSkip }) => {
  const [open, setOpen] = useState(false);
  const name = (firstName ?? '').trim();

  const toggle = () => {
    if (!open) onExpand();
    setOpen((o) => !o);
  };

  return (
    <div className={`splash-screen${fadingOut ? ' splash-fade' : ''}`}>
      <div className="splash-stack">
        <div className="splash-bb" aria-hidden="true">
          <div className="splash-bbi">
            <div className="splash-bar" />
            <div className="splash-plate big l1" />
            <div className="splash-plate small l2" />
            <div className="splash-plate big r1" />
            <div className="splash-plate small r2" />
          </div>
        </div>
        <h1 className="splash-title">
          <span className="splash-ppl titre-irise">PPL</span>
          <span className="splash-hello">{name ? `Bonjour ${name}` : 'Bonjour'}</span>
        </h1>
        {story && (
          <button
            type="button"
            className={`splash-card${open ? ' open' : ''}`}
            onClick={toggle}
            aria-expanded={open}
          >
            <span className="splash-card-head">
              <span className={`splash-card-label k-${story.kind}`}>{story.label}</span>
              <span className="splash-card-chev" aria-hidden="true">›</span>
            </span>
            <span className="splash-card-title">{story.title}</span>
            <span className="splash-card-more">
              <span className="splash-card-inner">
                {story.text && <span className="splash-card-text">{story.text}</span>}
                {story.details.map((d) => (
                  <span key={d.label} className="splash-card-row">
                    <span>{d.label}</span>
                    <b>{d.value}</b>
                  </span>
                ))}
              </span>
            </span>
            {!open && <span className="splash-card-hint">Toucher pour voir le détail</span>}
          </button>
        )}
      </div>
      <button type="button" className={`splash-skip${open ? ' strong' : ''}`} onClick={onSkip}>
        <span>{open ? 'Toucher ici pour continuer' : 'Toucher ici pour passer'}</span>
      </button>
    </div>
  );
};

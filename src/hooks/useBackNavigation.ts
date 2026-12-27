import { useEffect, useRef, useState } from 'react';

/**
 * Fait marcher le bouton / geste « retour » du téléphone alors que l'appli n'a
 * pas de routeur : on garde dans l'historique du navigateur autant d'entrées
 * qu'il y a de niveaux ouverts (`depth`), et un retour appelle `onBack`.
 * L'adresse ne change jamais (liens d'invitation et de récupération intacts).
 */
export function useBackNavigation(depth: number, onBack: () => void) {
  const position = useRef(0);
  // Retour demandé par nous (flèche de l'écran) : son popstate est à ignorer.
  const rewinding = useRef(false);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const [tick, setTick] = useState(0);

  useEffect(() => {
    // Après un rechargement, l'entrée courante peut garder un ancien niveau.
    window.history.replaceState({ ppl: 0 }, '');
    position.current = 0;
    const onPop = (e: PopStateEvent) => {
      // Entrée sans niveau : ce n'est pas un retour mais un changement d'ancre
      // (Supabase vide l'adresse après le lien « mot de passe oublié »).
      // La prendre pour un retour fermait l'écran avant la saisie.
      if (e.state === null) {
        window.history.replaceState({ ppl: position.current }, '');
        return;
      }
      const target: number = e.state.ppl ?? 0;
      if (rewinding.current) {
        rewinding.current = false;
        position.current = target;
      } else if (target > 0 && target === position.current) {
        // Deux entrées au même niveau (laissées par ce changement d'ancre) :
        // on saute la deuxième, sinon le premier « retour » ne ferait rien.
        window.history.back();
        return;
      } else {
        const wentBack = target < position.current;
        position.current = target;
        if (wentBack) onBackRef.current();
      }
      // Force une resynchronisation même si rien n'a changé à l'écran (retour refusé).
      setTick((t) => t + 1);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (rewinding.current) return;
    if (depth > position.current) {
      while (position.current < depth) window.history.pushState({ ppl: ++position.current }, '');
    } else if (depth < position.current) {
      rewinding.current = true;
      window.history.go(depth - position.current);
    }
  }, [depth, tick]);
}

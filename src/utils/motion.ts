// « Moins d'animations » : soit le réglage du téléphone (Accessibilité →
// Réduire les animations), soit le réglage de l'appli (Réglages →
// Personnalisation → Effets), qui pose data-motion="reduce" sur <html>
// (voir App.tsx). Les deux doivent avoir le même effet partout : les
// animations en JavaScript passent par cette fonction, celles en CSS par
// la règle [data-motion="reduce"] de index.css.
export const prefersReducedMotion = (): boolean => {
  if (typeof window === 'undefined') return false;
  if (document.documentElement.getAttribute('data-motion') === 'reduce') return true;
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
};

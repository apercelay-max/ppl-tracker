import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]';

// Fenêtres ouvertes, de la plus ancienne à la plus récente : seule la dernière répond au clavier.
const stack: object[] = [];

/**
 * Comportement clavier d'une fenêtre : le focus y entre, Tab y reste, Échap la
 * ferme (si `onClose` est fourni), et le focus revient ensuite d'où il venait.
 * Sans ça, Tab allait sur les boutons cachés derrière.
 */
export function useDialog(ref: RefObject<HTMLElement>, onClose?: () => void) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const me = {};
    stack.push(me);
    const opener = document.activeElement as HTMLElement | null;
    // La fenêtre elle-même, pas un champ : le clavier du téléphone ne doit pas surgir.
    const box = ref.current;
    if (box) { box.tabIndex = -1; box.style.outline = 'none'; box.focus({ preventScroll: true }); }

    const onKey = (e: KeyboardEvent) => {
      const el = ref.current;
      if (!el || stack[stack.length - 1] !== me) return;
      if (e.key === 'Escape' && onCloseRef.current) { e.preventDefault(); onCloseRef.current(); return; }
      if (e.key !== 'Tab') return;
      const items = el.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!items.length) { e.preventDefault(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = !el.contains(active) || active === el;
      if (e.shiftKey && (outside || active === first)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (!el.contains(active) || active === last)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      stack.splice(stack.indexOf(me), 1);
      opener?.focus?.({ preventScroll: true });
    };
  }, [ref]);
}

import React, { useEffect, useRef } from 'react';
import { prefersReducedMotion } from '../utils/motion';

// En-tête de séance qui s'efface quand on ne touche plus l'écran, pour laisser
// toute la place aux séries, et qui revient dès qu'on retouche.
//
// On peut aussi le commander au doigt : le balayer vers le haut le range pour de
// bon (les touchers suivants ne le rappellent plus, sinon le geste ne servirait à
// rien), et balayer vers le bas à sa place, en haut de l'écran, le ressort.
//
// Il est posé en « sticky » DANS la zone qui défile : le contenu passe dessous.
// Le cacher ou le montrer ne déplace donc rien à l'écran — sinon le bouton visé
// bougerait sous le doigt au moment précis où l'en-tête réapparaît.
//
// L'animation : l'en-tête se change en mosaïque (gros pixels à ses vraies
// couleurs), puis les pixels s'éteignent un à un, du bas vers le haut. Le retour
// est le même film à l'envers, en plus rapide. On ne peut pas « photographier »
// du HTML dans un navigateur : la mosaïque est repeinte à partir de la position
// et de la couleur de chaque élément (voir paintMosaic).

/** Temps sans toucher l'écran avant que l'en-tête s'efface. */
const IDLE_MS = 1000;
/** Distance du doigt, en px, à partir de laquelle un toucher devient un balayage. */
const SWIPE_PX = 24;
const HIDE_MS = 850;
/** Retour plus rapide : on a touché l'écran, on attend l'en-tête. */
const SHOW_MS = 400;
/** Côté d'un pixel de la mosaïque, en px CSS. */
const CELL = 8;
/** Part de l'animation où la mosaïque recouvre l'en-tête ; le reste, elle s'éteint. */
const COVER = 0.4;

// Pas de clavier ici : à 1 s de délai, l'en-tête clignoterait à chaque chiffre tapé.
const WAKE_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'touchmove', 'touchend', 'wheel'] as const;

/** L'en-tête en miniature : une case = la couleur moyenne de ce qu'elle recouvre. */
const paintMosaic = (root: HTMLElement, content: HTMLElement, cols: number, rows: number): HTMLCanvasElement | null => {
  const mini = document.createElement('canvas');
  mini.width = cols;
  mini.height = rows;
  const ctx = mini.getContext('2d');
  if (!ctx) return null;
  const box = root.getBoundingClientRect();
  ctx.scale(1 / CELL, 1 / CELL);
  const fill = (r: DOMRect, color: string, alpha: number) => {
    ctx.fillStyle = 'transparent'; // couleur non comprise par le canvas = rien, pas la précédente
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha;
    ctx.fillRect(r.left - box.left, r.top - box.top, r.width, r.height);
  };
  // Fond pris sur la bande de l'encoche, toujours opaque (celui de l'en-tête est
  // du verre en style classique : le texte se verrait à travers les pixels).
  const safe = root.querySelector('.px-head-safe');
  if (safe) fill(box, getComputedStyle(safe).backgroundColor, 1);

  const walk = (el: Element) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none') return;
    const alpha = Number(cs.opacity);
    const rect = el.getBoundingClientRect();
    if (el instanceof HTMLCanvasElement) {
      // Style « Points » : les textes sont déjà dessinés dans des canvas.
      if (el.width && el.height && rect.width) {
        ctx.globalAlpha = 1;
        ctx.drawImage(el, rect.left - box.left, rect.top - box.top, rect.width, rect.height);
      }
      return;
    }
    if (el instanceof SVGElement) { fill(rect, cs.color, alpha * 0.45); return; }
    // Dégradé : sa première couleur suffit à cette échelle.
    const bg = cs.backgroundImage.includes('gradient')
      ? cs.backgroundImage.match(/(?:rgba?|color)\([^)]*\)/)?.[0] ?? cs.backgroundColor
      : cs.backgroundColor;
    fill(rect, bg, alpha);
    el.childNodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE && n.textContent?.trim()) {
        const range = document.createRange();
        range.selectNodeContents(n);
        Array.from(range.getClientRects()).forEach((r) => fill(r, cs.color, alpha * 0.5));
      } else if (n instanceof Element) walk(n);
    });
  };
  Array.from(content.children).forEach(walk);
  return mini;
};

interface Props {
  /** false : l'en-tête reste un en-tête ordinaire (vue iPad en cartes). */
  enabled: boolean;
  /** Vrai tant qu'il ne faut pas l'effacer (menu ouvert…). */
  hold?: boolean;
  children: React.ReactNode;
}

export const PixelHeader: React.FC<Props> = ({ enabled, hold = false, children }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const holdRef = useRef(hold);
  const wakeRef = useRef<() => void>(() => {});

  useEffect(() => {
    holdRef.current = hold;
    wakeRef.current();
  }, [hold]);

  // Tout est fait hors de React : l'animation ne doit pas redessiner l'écran de
  // séance (et ses champs en cours de saisie) à chaque image.
  useEffect(() => {
    const root = rootRef.current;
    const content = contentRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!enabled || !root || !content || !canvas || !ctx) return;

    let p = 0; // 0 = en-tête visible, 1 = effacé
    let target = 0;
    let raf = 0;
    let last = 0;
    let idle: ReturnType<typeof setTimeout> | undefined;
    let stowed = false; // rangé d'un balayage vers le haut
    let swipe: { x: number; y: number; shown: boolean } | null = null;
    let swiped = false;
    let cols = 0;
    let rows = 0;
    let order: number[] = [];
    let mini: HTMLCanvasElement | null = null;

    const prepare = () => {
      const w = root.offsetWidth;
      const h = root.offsetHeight;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      cols = Math.ceil(w / CELL);
      rows = Math.ceil(h / CELL);
      mini = paintMosaic(root, content, cols, rows);
      // Ordre d'extinction : au hasard, avec une avance pour les lignes du bas.
      order = Array.from({ length: cols * rows }, (_, i) =>
        Math.random() * 0.6 + (1 - (Math.floor(i / cols) + 1) / rows) * 0.25);
    };

    const draw = () => {
      const moving = p > 0 && p < 1;
      root.dataset.state = p === 0 ? 'on' : p < COVER ? 'cover' : 'off';
      // Ses boutons répondent tant qu'il n'a pas disparu (sinon un doigt déjà en
      // route vers les réglages toucherait la série dessous), puis plus du tout
      // avant qu'il soit entièrement revenu : le doigt qui le réveille ne doit pas
      // actionner un bouton apparu juste dessous.
      if (p === 0) root.style.pointerEvents = '';
      else if (p >= COVER) root.style.pointerEvents = 'none';
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!moving || !mini) return;
      const s = (CELL * canvas.width) / root.offsetWidth;
      ctx.imageSmoothingEnabled = false;
      const covering = p < COVER;
      const t = covering ? p / COVER : (p - COVER) / (1 - COVER);
      for (let i = 0; i < order.length; i++) {
        // Chaque pixel met 15 % de la phase à grandir (ou à rétrécir).
        const k = Math.min(1, Math.max(0, (t - order[i]) / 0.15));
        const size = covering ? k : 1 - k;
        if (size <= 0) continue;
        const x = i % cols;
        const y = Math.floor(i / cols);
        // Bords arrondis au pixel près, sinon un quadrillage apparaît entre les cases.
        const x0 = Math.round((x + (1 - size) / 2) * s);
        const y0 = Math.round((y + (1 - size) / 2) * s);
        const x1 = Math.round((x + (1 + size) / 2) * s);
        const y1 = Math.round((y + (1 + size) / 2) * s);
        ctx.drawImage(mini, x, y, 1, 1, x0, y0, x1 - x0, y1 - y0);
      }
    };

    const step = (now: number) => {
      const dt = Math.min(50, now - last);
      last = now;
      p = target === 1 ? Math.min(1, p + dt / HIDE_MS) : Math.max(0, p - dt / SHOW_MS);
      draw();
      raf = p === target ? 0 : requestAnimationFrame(step);
    };

    const go = (to: 0 | 1) => {
      if (target === to) return;
      target = to;
      if (prefersReducedMotion()) {
        cancelAnimationFrame(raf);
        raf = 0;
        p = to;
        draw();
        return;
      }
      if (raf) return; // déjà en route : elle fait demi-tour d'où elle en est
      prepare();
      last = performance.now();
      raf = requestAnimationFrame(step);
    };

    const hide = () => {
      // Menu ouvert, ou en-tête parcouru au clavier : on attend.
      if (holdRef.current || content.querySelector(':focus-visible')) { wake(); return; }
      go(1);
      // Tout en haut de la liste, l'en-tête effacé laisserait un trou : la liste
      // remonte à sa place. La bande de l'encoche, elle, reste couverte.
      const scroller = root.parentElement;
      const room = root.offsetHeight - (root.querySelector<HTMLElement>('.px-head-safe')?.offsetHeight ?? 0);
      if (scroller && scroller.scrollTop < room) {
        scroller.scrollTo({ top: room, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      }
    };

    const wake = () => {
      if (stowed) return;
      const back = p * SHOW_MS; // le délai compte à partir de l'en-tête entièrement revenu
      go(0);
      clearTimeout(idle);
      idle = setTimeout(hide, IDLE_MS + back);
    };
    const onVisible = () => { if (!document.hidden) wake(); };

    // ── Balayage ──────────────────────────────────────────────────────────
    // Au doigt, le mouvement se suit avec « touchmove » : le navigateur coupe les
    // « pointermove » dès que la liste se met à défiler. Le départ, lui, se lit
    // toujours sur « pointerdown », qui arrive en premier : on y voit si l'en-tête
    // était visible AVANT que ce même toucher ne le réveille.
    const swipeStart = (x: number, y: number) => {
      swiped = false;
      const inside = y <= root.getBoundingClientRect().bottom;
      swipe = inside ? { x, y, shown: target === 0 || p < COVER } : null;
    };
    const swipeMove = (x: number, y: number) => {
      if (!swipe) return;
      const dy = y - swipe.y;
      if (Math.abs(dy) < SWIPE_PX || Math.abs(dy) < Math.abs(x - swipe.x)) return;
      const { shown } = swipe;
      swipe = null;
      if (dy > 0) {
        stowed = false;
        wake();
      } else if (shown && !holdRef.current && !content.querySelector(':focus-visible')) {
        // « shown » : en-tête déjà effacé, ce geste fait simplement défiler la liste.
        // Même condition que hide() : sinon elle rangerait le balayage (stowed = true)
        // alors que hide() refuse de le cacher et rappelle wake(), qui ne fait plus
        // rien tant que stowed est vrai — l'en-tête resterait coincé sans jamais
        // s'effacer tout seul, jusqu'au prochain balayage vers le bas.
        stowed = true;
        swiped = true;
        clearTimeout(idle);
        hide();
      }
    };
    const swipeEnd = () => { swipe = null; };
    const onPointerDown = (e: PointerEvent) => {
      if (e.isPrimary) swipeStart(e.clientX, e.clientY);
      else swipeEnd(); // deuxième doigt : un zoom, pas un balayage
    };
    const onTouchMove = (e: TouchEvent) => swipeMove(e.touches[0].clientX, e.touches[0].clientY);
    const onPointerMove = (e: PointerEvent) => { if (e.pointerType !== 'touch' && e.buttons) swipeMove(e.clientX, e.clientY); };
    // Un balayage parti d'un bouton ne doit pas l'actionner en relevant le doigt.
    const onClick = (e: MouseEvent) => {
      if (!swiped) return;
      swiped = false;
      e.preventDefault();
      e.stopPropagation();
    };
    // Clavier ou VoiceOver entré dans l'en-tête : il doit se voir, même rangé.
    const onFocus = (e: FocusEvent) => {
      if (!(e.target as HTMLElement).matches(':focus-visible')) return;
      stowed = false;
      wake();
    };

    wakeRef.current = wake;
    draw();
    wake();
    // À brancher avant WAKE_EVENTS (voir « Balayage » plus haut).
    const opts = { capture: true, passive: true };
    window.addEventListener('pointerdown', onPointerDown, opts);
    window.addEventListener('pointermove', onPointerMove, opts);
    window.addEventListener('pointerup', swipeEnd, opts);
    window.addEventListener('touchmove', onTouchMove, opts);
    window.addEventListener('touchend', swipeEnd, opts);
    window.addEventListener('touchcancel', swipeEnd, opts);
    root.addEventListener('click', onClick, true);
    root.addEventListener('focusin', onFocus);
    WAKE_EVENTS.forEach((e) => window.addEventListener(e, wake, { capture: true, passive: true }));
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      wakeRef.current = () => {};
      clearTimeout(idle);
      cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', onPointerDown, opts);
      window.removeEventListener('pointermove', onPointerMove, opts);
      window.removeEventListener('pointerup', swipeEnd, opts);
      window.removeEventListener('touchmove', onTouchMove, opts);
      window.removeEventListener('touchend', swipeEnd, opts);
      window.removeEventListener('touchcancel', swipeEnd, opts);
      root.removeEventListener('click', onClick, true);
      root.removeEventListener('focusin', onFocus);
      WAKE_EVENTS.forEach((e) => window.removeEventListener(e, wake, { capture: true }));
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled]);

  if (!enabled) return <>{children}</>;
  return (
    <div ref={rootRef} className="px-head">
      <div ref={contentRef} className="px-head-content">{children}</div>
      <canvas ref={canvasRef} className="px-head-canvas" aria-hidden="true" />
      <div className="px-head-safe" aria-hidden="true" />
    </div>
  );
};

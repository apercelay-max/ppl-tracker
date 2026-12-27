import React, { useLayoutEffect, useRef, useState } from 'react';

export interface MiniLineChartPoint {
  date: number;
  value: number;
}

interface MiniLineChartProps {
  points: MiniLineChartPoint[];
  unit?: string;
  emptyMessage?: string;
  /** Couleur imposée. Sans elle : vert si ça monte, orange si ça baisse. */
  color?: string;
}

const PAD_TOP = 10;
const PAD_BOTTOM = 20;
const AXIS_W = 34; // largeur réservée aux libellés de l'axe Y
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

// Petit graphique en ligne réutilisable (progression d'un exercice, poids du
// corps...), partagé par Stats, Exercices et Poids.
export const MiniLineChart: React.FC<MiniLineChartProps> = ({
  points: rawPoints,
  unit = '',
  emptyMessage = 'Pas encore assez de données pour voir une courbe.',
  color,
}) => {
  // Largeur réelle du conteneur : 1 unité du dessin = 1 px, sinon les textes
  // rétrécissent sur téléphone et la courbe reste minuscule sur iPad.
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(300);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => { const w = Math.round(el.clientWidth); if (w > 0) setWidth(w); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  if (rawPoints.length < 2) {
    return (
      <div ref={boxRef}>
        <p style={{ color: 'var(--text-muted)', fontSize: 12, textAlign: 'center', padding: '20px 0' }}>
          {emptyMessage}
        </p>
      </div>
    );
  }

  const points = [...rawPoints].sort((a, b) => a.date - b.date);
  const chartW = width;
  const chartH = width > 600 ? 160 : 110;
  const fontSize = width > 600 ? 11 : 10;

  const values = points.map((p) => p.value);
  const dataMin = Math.min(...values);
  const dataMax = Math.max(...values);
  const pad = (dataMax - dataMin) * 0.15 || dataMax * 0.1 || 1;
  const min = Math.max(0, dataMin - pad);
  const max = dataMax + pad;
  const range = max - min || 1;
  const plotX0 = AXIS_W;
  const plotW = chartW - AXIS_W - 8;
  const yFor = (v: number) => chartH - PAD_BOTTOM - ((v - min) / range) * (chartH - PAD_TOP - PAD_BOTTOM);
  const last = points[points.length - 1];
  const first = points[0];
  // Abscisse selon la date : deux pesées à un jour d'écart ne doivent pas peser
  // autant que six mois. Toutes à la même date : espacement régulier.
  const span = last.date - first.date;
  const at = (i: number) => (span > 0 ? (points[i].date - first.date) / span : i / (points.length - 1));
  const coords = points.map((p, i) => ({ x: plotX0 + at(i) * plotW, y: yFor(p.value) }));
  const path = coords.map((c) => `${c.x},${c.y}`).join(' ');
  const trendUp = last.value >= first.value;
  const lineColor = color ?? (trendUp ? '#4CAF50' : '#f5a623');
  const midVal = (min + max) / 2;
  const dateFmt = (ts: number) => new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(span > YEAR_MS ? { year: '2-digit' } : {}) });
  // Sur une plage étroite (poids du corps : 70,1 → 70,6), arrondir à l'entier
  // donnait trois repères identiques « 70 · 70 · 70 » : on garde une décimale.
  const axisFmt = (v: number) => (range < 6 ? (Math.round(v * 10) / 10).toLocaleString('fr-FR') : String(Math.round(v)));

  return (
    <div ref={boxRef}>
      <svg viewBox={`0 0 ${chartW} ${chartH}`} style={{ width: '100%', height: chartH, display: 'block' }}>
        {[max, midVal, min].map((v, i) => {
          const y = yFor(v);
          return (
            <g key={i}>
              <line x1={plotX0} y1={y} x2={chartW} y2={y} stroke="var(--border-subtle)" strokeWidth={1} />
              <text x={plotX0 - 4} y={y + 3} textAnchor="end" fontSize={fontSize} fill="var(--text-dim)">{axisFmt(v)}</text>
            </g>
          );
        })}
        {/* Tracé qui se dessine de gauche à droite ; l'aire se teinte en fin de course,
            chaque point apparaît quand la ligne le traverse, et le dernier pulse. */}
        <polygon className="chart-area" points={`${coords[0].x},${chartH - PAD_BOTTOM} ${path} ${coords[coords.length - 1].x},${chartH - PAD_BOTTOM}`} fill={lineColor} />
        <polyline className="chart-draw" pathLength={100} points={path} fill="none" stroke={lineColor} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {coords.map((c, i) => (
          <circle key={i} className="chart-dot" style={{ '--f': at(i) } as React.CSSProperties} cx={c.x} cy={c.y} r={i === coords.length - 1 ? 3.5 : 2} fill={lineColor} />
        ))}
        <circle className="chart-pulse" cx={coords[coords.length - 1].x} cy={coords[coords.length - 1].y} r={3.5} fill={lineColor} />
        <text x={plotX0} y={chartH - 4} textAnchor="start" fontSize={fontSize} fill="var(--text-dim)">{dateFmt(first.date)}</text>
        <text x={chartW} y={chartH - 4} textAnchor="end" fontSize={fontSize} fill="var(--text-dim)">{dateFmt(last.date)}</text>
      </svg>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 2 }}>
        <span style={{ color: lineColor, fontSize: 11, fontWeight: 800 }}>{last.value.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}{unit ? ` ${unit}` : ''}</span>
      </div>
    </div>
  );
};

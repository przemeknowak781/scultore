import type { RGB } from './render-svg';

/** Utilisation ramp: calm blue at rest, through green and yellow, to red at the limit and magenta beyond. */
const RAMP: [number, RGB][] = [
  [0.0, [44, 86, 168]],
  [0.25, [38, 160, 190]],
  [0.5, [74, 184, 104]],
  [0.75, [238, 200, 60]],
  [1.0, [222, 62, 44]],
  [1.4, [176, 28, 120]],
];

export function utilColor(u: number): RGB {
  if (!(u > 0)) return RAMP[0][1];
  for (let i = 1; i < RAMP.length; i++) {
    if (u <= RAMP[i][0]) {
      const [u0, c0] = RAMP[i - 1];
      const [u1, c1] = RAMP[i];
      const t = (u - u0) / (u1 - u0);
      return [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t];
    }
  }
  return RAMP[RAMP.length - 1][1];
}

/** Distinct, evenly spaced part colours (golden-angle hues). */
export function partColor(i: number, sat = 0.55, light = 0.6): RGB {
  const h = ((i * 137.508) % 360) / 60;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = light - c / 2;
  const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

export const rgbHex = (c: RGB): string => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

export const FINISH: Record<string, { color: RGB; metalness: number; roughness: number; label: string }> = {
  corten: { color: [176, 98, 58], metalness: 0.35, roughness: 0.82, label: 'Weathering steel' },
  raw: { color: [112, 118, 126], metalness: 0.85, roughness: 0.48, label: 'Mill-finish steel' },
  stainless: { color: [214, 218, 224], metalness: 1.0, roughness: 0.22, label: 'Brushed stainless' },
  painted: { color: [226, 74, 46], metalness: 0.1, roughness: 0.55, label: 'Painted' },
};

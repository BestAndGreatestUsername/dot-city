// The time of day, from the game clock: long days, a golden dusk, a blue night lit by the
// cities' windows and fires, and a pink dawn. It only changes how the map looks.

/** Game seconds in one whole day. */
export const DAY_SECONDS = 480;

/** [share of the day, red, green, blue]: the light falling on the map, as a multiply colour. */
const KEYS: Array<[number, number, number, number]> = [
  [0, 255, 255, 255],
  [0.56, 255, 255, 255],
  [0.61, 255, 200, 150],
  [0.67, 84, 92, 160],
  [0.88, 84, 92, 160],
  [0.94, 236, 184, 196],
  [1, 255, 255, 255],
];

/** How dark the deepest night is, as 1 minus its average brightness. */
const NIGHT_DARK = 1 - (84 + 92 + 160) / (3 * 255);

export interface Daylight {
  r: number;
  g: number;
  b: number;
  /** 0 in full day, 1 at the dead of night. */
  dark: number;
  /** How far through the day, 0 to 1 (0 is morning). */
  phase: number;
}

/** The light at a moment of the game, in game seconds. */
export function daylight(seconds: number): Daylight {
  const phase = (((seconds / DAY_SECONDS) % 1) + 1) % 1;
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1][0] <= phase) i++;
  const [p0, r0, g0, b0] = KEYS[i];
  const [p1, r1, g1, b1] = KEYS[i + 1];
  const k = p1 > p0 ? Math.min(1, Math.max(0, (phase - p0) / (p1 - p0))) : 0;
  // Ease in and out, so dusk does not start or end with a jolt.
  const e = k * k * (3 - 2 * k);
  const r = r0 + (r1 - r0) * e;
  const g = g0 + (g1 - g0) * e;
  const b = b0 + (b1 - b0) * e;
  const dark = Math.min(1, Math.max(0, (1 - (r + g + b) / (3 * 255)) / NIGHT_DARK));
  return { r, g, b, dark, phase };
}

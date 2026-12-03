// Changing the land at runtime without ever cutting anybody off.

import { refreshAround } from './state';
import { cellAt } from './topo';
import { Kind, Terrain, type GameState, type SimEvent } from './types';

/** Ground nobody can walk on, at least for now. Off the map counts as blocked. */
function blocked(s: GameState, c: number): boolean {
  return c < 0 || s.terrain[c] === Terrain.Water || s.terrain[c] === Terrain.Mountain;
}

// The eight cells round a square, in order round the ring: each is beside the next.
const RING: Array<[number, number]> = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];

/**
 * Could this square turn to rock without cutting any two places off from each other? Units step
 * between squares that share a side. The square can go if the open squares sharing a side with
 * it are all joined to one another round the ring of its eight neighbours: then any path that
 * ran through it can step round it instead, so nothing anywhere on the map becomes unreachable.
 */
export function canBlock(s: GameState, c: number): boolean {
  const x = c % s.width;
  const y = (c / s.width) | 0;
  const open = RING.map(([dx, dy]) => !blocked(s, cellAt(s, x + dx, y + dy)));
  // Label the runs of open squares round the ring (the ring wraps, so the last run may join the first).
  const run = new Array<number>(8).fill(-1);
  let label = 0;
  for (let i = 0; i < 8; i++) {
    if (!open[i]) continue;
    run[i] = i > 0 && open[i - 1] ? run[i - 1] : label++;
  }
  if (open[0] && open[7] && run[7] !== run[0]) {
    const from = run[7];
    for (let i = 0; i < 8; i++) if (run[i] === from) run[i] = run[0];
  }
  // The squares sharing a side: ring positions 0, 2, 4 and 6.
  const sides = [0, 2, 4, 6].filter((i) => open[i]).map((i) => run[i]);
  return sides.every((r) => r === sides[0]);
}

/**
 * Raise mountains round a point (a fallen Titan): up to `count` empty, unowned squares nearest
 * it turn to rock, one at a time, each only if that cuts nobody off and nobody stands on it.
 * Returns the squares changed.
 */
export function raiseMountains(s: GameState, x: number, y: number, count: number, events: SimEvent[]): number[] {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const spots: Array<[number, number]> = [];
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const c = cellAt(s, cx + dx, cy + dy);
      if (c >= 0) spots.push([c, Math.hypot(dx, dy)]);
    }
  }
  spots.sort((a, b) => a[1] - b[1]);
  const raised: number[] = [];
  for (const [c] of spots) {
    if (raised.length >= count) break;
    if (s.kind[c] !== Kind.Empty || s.owner[c] !== 0 || blocked(s, c)) continue;
    const px = (c % s.width) + 0.5;
    const py = ((c / s.width) | 0) + 0.5;
    if (s.units.some((u) => u.hp > 0 && Math.abs(u.x - px) < 0.9 && Math.abs(u.y - py) < 0.9)) continue;
    if (!canBlock(s, c)) continue;
    s.terrain[c] = Terrain.Mountain;
    raised.push(c);
    refreshAround(s, c);
    events.push({ type: 'terrain', cell: c });
  }
  if (raised.length > 0) s.navDirty = true;
  return raised;
}

// The restless dead: a fair, neutral pressure that makes every city defend itself.
//
// Every few minutes the dead claw out of the open ground just beyond EVERY living city at once:
// the same rule for the player and every rival. Great cities draw great hordes (the count grows
// with the city's size), every horde is bigger than the last, and the dead grow tougher as the
// game goes on, so even a runaway leader with a huge army has to hold its walls now and then.
// The dead belong to nobody: they shamble at the city they rose beside, bite anyone in reach and
// chew through whatever they touch.

import { unitTuning } from './catalog';
import { deadField } from './modes';
import { nextFloat, nextInt } from './rng';
import { colonySize } from './state';
import { cellAt } from './topo';
import { UnitType, type GameState, type SimEvent, type Tuning } from './types';

export function stepHordes(s: GameState, t: Tuning, events: SimEvent[]): void {
  const h = t.ai.hordes;
  if (!h || !s.aiAttacks || s.mode === 'apocalypse' || s.mode === 'sandbox' || s.mode === 'laststand') return;
  const level = s.aiLevel;
  const rate = t.tickRate;
  if (s.nextHorde === 0) s.nextHorde = Math.round((h.firstSeconds[level] ?? 480) * rate);

  // While a horde walks, keep each city's reach map fresh so the dead find their way in.
  if (s.hordeUntil > s.tick && s.tick % Math.round(t.modes.fieldSeconds * rate) === 0) {
    for (const c of s.colonies) if (c.alive) s.deadFields[c.id - 1] = deadField(s, c.id);
  }
  if (s.tick < s.nextHorde) return;

  s.hordes++;
  const n = s.hordes;
  s.nextHorde = s.tick + Math.round((h.everySeconds[level] ?? 240) * (0.85 + 0.3 * nextFloat(s)) * rate);
  s.hordeUntil = s.tick + Math.round(120 * rate);
  const minutes = s.tick / rate / 60;
  // Tougher as the game wears on (towers grow stronger too), and with every horde.
  const might = (1 + minutes * h.mightPerMinute) * (1 + h.mightPerHorde * (n - 1));
  const zombie = unitTuning(t, UnitType.Zombie);
  const brute = unitTuning(t, UnitType.Brute);
  const m = t.modes;
  const w = s.width;
  let walking = 0;
  for (const u of s.units) if (u.owner === 0) walking++;
  const alive = s.colonies.filter((c) => c.alive);
  const room = Math.max(0, h.maxDead - walking);
  for (const colony of alive) {
    const field = deadField(s, colony.id);
    s.deadFields[colony.id - 1] = field;
    const spots: number[] = [];
    for (let c = 0; c < field.length; c++) if (field[c] >= m.riseMin && field[c] <= m.riseMax) spots.push(c);
    if (spots.length === 0) continue;
    // Bigger cities draw bigger hordes, and every horde is bigger than the last.
    let count = Math.round(((h.base[level] ?? 4) + colonySize(colony) * (h.perSize[level] ?? 0.02)) * (1 + h.growth * (n - 1)));
    count = Math.min(count, Math.floor(room / alive.length));
    if (count <= 0) continue;
    const bruteEvery = Math.max(2, Math.round(1 / Math.max(0.01, h.bruteShare[level] ?? 0.2)));
    const tx = (colony.tower % w) + 1;
    // Two to four packs, from different sides.
    const packs = Math.min(4, 2 + Math.floor((n - 1) / 2));
    const chosen: number[] = [];
    for (let p = 0; p < packs; p++) {
      let spot = spots[nextInt(s, spots.length)];
      if (chosen.length > 0) {
        let bestGap = -1;
        for (let k = 0; k < 16; k++) {
          const c = spots[nextInt(s, spots.length)];
          let gap = Infinity;
          for (const q of chosen) gap = Math.min(gap, Math.hypot((c % w) - (q % w), ((c / w) | 0) - ((q / w) | 0)));
          if (gap > bestGap) {
            bestGap = gap;
            spot = c;
          }
        }
      }
      chosen.push(spot);
      const sx = (spot % w) + 0.5;
      const sy = ((spot / w) | 0) + 0.5;
      const share = Math.max(1, Math.round(count / packs));
      for (let i = 0; i < share; i++) {
        const big = (i + p) % bruteEvery === bruteEvery - 1;
        const def = big ? brute : zombie;
        let x = sx;
        let y = sy;
        for (let k = 0; k < 6; k++) {
          const cx = sx + (nextFloat(s) - 0.5) * 3;
          const cy = sy + (nextFloat(s) - 0.5) * 3;
          const c = cellAt(s, Math.floor(cx), Math.floor(cy));
          if (c >= 0 && field[c] >= 2) {
            x = cx;
            y = cy;
            break;
          }
        }
        const hp = def.hp * might;
        s.units.push({
          id: s.nextUnitId++,
          owner: 0,
          type: big ? UnitType.Brute : UnitType.Zombie,
          x,
          y,
          hp,
          home: -1,
          cooldown: nextInt(s, 10),
          facing: x < tx ? 1 : -1,
          noChaseUntil: 0,
          slowUntil: 0,
          slowFactor: 1,
          lastHp: hp,
          spearReady: 0,
          charge: 0,
          vx: 0,
          vy: 0,
          target: colony.id,
          might,
        });
        events.push({ type: 'rise', x, y });
      }
    }
    events.push({ type: 'horde', n, target: colony.id, count });
  }
  s.navDirty = true;
}

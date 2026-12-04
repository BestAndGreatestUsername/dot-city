// Hauling landmarks home. Click Ancient Ruins or a Treasure chest and a few of your troops walk
// out, rope it up and drag it, very slowly, back to your city. Rivals do the same, and a load two
// colonies are pulling on goes whichever way has more hands on it. It pays out once it is dragged
// onto its hauler's land. (A city that grows onto a landmark still claims it as before.)

import { offGround } from './catalog';
import { cellOfPoint, dist } from './topo';
import { TOWER_SIZE, UnitType, type GameState, type SimEvent, type Tuning, type Unit } from './types';
import { walkTo } from './units';

/** Troops each colony puts on a rope. */
export const HAULERS = 3;
/** Squares a second a load moves with a full crew pulling. */
const HAUL_SPEED = 0.3;
/** How close a hauler must be to count as pulling. */
const ROPE = 1.4;

/** Start (or call off) hauling the landmark on this cell. Returns false if there is none. */
export function startHaul(s: GameState, owner: number, cell: number, events: SimEvent[]): boolean {
  const colony = s.colonies[owner - 1];
  if (!colony?.alive || cell < 0 || cell >= s.feature.length) return false;
  const w = s.width;
  const cx = (cell % w) + 0.5;
  const cy = ((cell / w) | 0) + 0.5;
  let load = s.loads.find((l) => dist(s, l.x, l.y, cx, cy) < 1.2);
  if (!load) {
    if (s.feature[cell] === 0) return false;
    load = { id: s.nextLoadId++, feature: s.feature[cell], x: cx, y: cy, owner: 0, body: rope(cx, cy) };
    s.feature[cell] = 0;
    s.loads.push(load);
    events.push({ type: 'terrain', cell });
  }
  // A second click on the same load calls the haulers back.
  if (colony.haul === load.id) {
    colony.haul = 0;
    for (const u of s.units) if (u.owner === owner && u.drag === load.id) u.drag = 0;
    return true;
  }
  colony.haul = load.id;
  return true;
}

/** The invisible thing the load's path is worked out for: it walks the way a unit would. */
function rope(x: number, y: number): Unit {
  return { id: -1, owner: 0, type: UnitType.Warrior, x, y, hp: 1, home: -1, cooldown: 0, facing: 1, vx: 0, vy: 0, target: -1 };
}

/** Can this unit be put on a rope? Ground troops only, not champions or their skeletons. */
function canHaul(t: Tuning, u: Unit): boolean {
  return u.hp > 0 && u.home > -2 && !offGround(t, u.type) && u.type !== UnitType.Skeleton && !(u.drag ?? 0);
}

export function stepHauls(s: GameState, t: Tuning, events: SimEvent[]): void {
  if (s.loads.length === 0) {
    for (const colony of s.colonies) colony.haul = 0;
    return;
  }
  // Every colony hauling keeps a full crew on its rope.
  for (const colony of s.colonies) {
    if (!colony.haul) continue;
    const load = s.loads.find((l) => l.id === colony.haul);
    if (!colony.alive || !load) {
      colony.haul = 0;
      continue;
    }
    let crew = 0;
    for (const u of s.units) if (u.owner === colony.id && u.drag === load.id && u.hp > 0) crew++;
    while (crew < HAULERS) {
      let best: Unit | null = null;
      let bestD = Infinity;
      for (const u of s.units) {
        if (u.owner !== colony.id || !canHaul(t, u)) continue;
        const d = dist(s, u.x, u.y, load.x, load.y);
        if (d < bestD) {
          bestD = d;
          best = u;
        }
      }
      if (!best) break;
      best.drag = load.id;
      crew++;
    }
  }
  // Each load goes the way of whoever has the most hands on it, slower if someone pulls back.
  const w = s.width;
  let keep = 0;
  for (const load of s.loads) {
    const pull = new Map<number, number>();
    for (const u of s.units) {
      if (u.hp <= 0 || u.drag !== load.id || dist(s, u.x, u.y, load.x, load.y) > ROPE) continue;
      pull.set(u.owner, (pull.get(u.owner) ?? 0) + 1);
    }
    let leader = 0;
    let most = 0;
    let rest = 0;
    for (const [owner, n] of pull) {
      rest += n;
      if (n > most || (n === most && owner === load.owner)) {
        most = n;
        leader = owner;
      }
    }
    rest -= most;
    load.owner = leader;
    const colony = leader > 0 ? s.colonies[leader - 1] : undefined;
    if (colony && most > rest) {
      const tx = (colony.tower % w) + TOWER_SIZE / 2;
      const ty = ((colony.tower / w) | 0) + TOWER_SIZE / 2;
      const speed = (HAUL_SPEED * Math.min(HAULERS, most - rest)) / HAULERS;
      load.body.owner = leader;
      load.body.x = load.x;
      load.body.y = load.y;
      walkTo(s, t, load.body, tx, ty, speed / Math.max(0.01, colony.mods.unitSpeed), undefined, 20);
      load.x = load.body.x;
      load.y = load.body.y;
      // Home: it pays out on the hauler's own land.
      const cell = cellOfPoint(s, load.x, load.y);
      if (cell >= 0 && s.owner[cell] === leader) {
        let gold = 0;
        if (load.feature === 1) colony.pendingDraws++;
        else {
          gold = t.map.treasureGold;
          colony.gold += gold;
        }
        events.push({ type: 'landmark', cell, owner: leader, feature: load.feature, gold });
        for (const u of s.units) if (u.drag === load.id) u.drag = 0;
        for (const c of s.colonies) if (c.haul === load.id) c.haul = 0;
        continue;
      }
    }
    s.loads[keep++] = load;
  }
  s.loads.length = keep;
}

/** Where a hauler stands: round the load, each at its own spot on the rope. */
export function haulSpot(s: GameState, u: Unit): [number, number] | null {
  const load = s.loads.find((l) => l.id === u.drag);
  if (!load) return null;
  const a = (u.id * 2.399) % (Math.PI * 2);
  return [load.x + Math.cos(a) * 0.75, load.y + Math.sin(a) * 0.75];
}


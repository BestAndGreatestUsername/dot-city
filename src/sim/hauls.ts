// Hauling landmarks home. Click Ancient Ruins or a Treasure chest and a few of your troops walk
// out, rope it up and drag it, very slowly, back to your city. Rivals do the same, and a load two
// colonies are pulling on goes whichever way has more hands on it. It pays out once it is dragged
// onto its hauler's land. (A city that grows onto a landmark still claims it as before.)

import { offGround } from './catalog';
import { passableFor } from './nav';
import { cellOfPoint, deltaX, deltaY, dist, step, wrapPoint } from './topo';
import { UnitType, type GameState, type Load, type SimEvent, type Tuning, type Unit } from './types';

/** Troops each colony puts on a rope. */
export const HAULERS = 3;
/** Squares a second a load moves with a full crew pulling. */
const HAUL_SPEED = 0.3;
/** How close a hauler must be to count as pulling. */
const ROPE = 2;

/**
 * Start hauling the landmark on (or right beside) this cell. Clicking it again keeps the haul
 * going; cell -1 calls the haulers off. Returns false if there is nothing to haul.
 */
export function startHaul(s: GameState, owner: number, cell: number, events: SimEvent[]): boolean {
  const colony = s.colonies[owner - 1];
  if (!colony?.alive) return false;
  if (cell < 0) {
    if (!colony.haul) return false;
    for (const u of s.units) if (u.owner === owner && u.drag === colony.haul) u.drag = 0;
    colony.haul = 0;
    return true;
  }
  if (cell >= s.feature.length) return false;
  const w = s.width;
  let load = s.loads.find((l) => dist(s, l.x, l.y, (cell % w) + 0.5, ((cell / w) | 0) + 0.5) < 1.6);
  if (!load) {
    // A click a square off still finds it.
    if (s.feature[cell] === 0) {
      const near = [0, -1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1].map((d) => cell + d).find((c) => c >= 0 && c < s.feature.length && s.feature[c] !== 0 && Math.abs((c % w) - (cell % w)) <= 1);
      if (near === undefined) return false;
      cell = near;
    }
    const cx = (cell % w) + 0.5;
    const cy = ((cell / w) | 0) + 0.5;
    load = { id: s.nextLoadId++, feature: s.feature[cell], x: cx, y: cy, owner: 0, body: rope(cx, cy) };
    s.feature[cell] = 0;
    s.loads.push(load);
    events.push({ type: 'terrain', cell });
  }
  // Hauling something else: those haulers drop it first.
  if (colony.haul && colony.haul !== load.id) for (const u of s.units) if (u.owner === owner && u.drag === colony.haul) u.drag = 0;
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
      // Along the shortest way onto the hauler's land, round water, rock, camps and rivals.
      const next = homeward(s, load, leader);
      if (!next) {
        // No way home at all (an island, say): the haulers give up.
        for (const u of s.units) if (u.owner === leader && u.drag === load.id) u.drag = 0;
        colony.haul = 0;
        s.loads[keep++] = load;
        continue;
      }
      const speed = ((HAUL_SPEED * Math.min(HAULERS, most - rest)) / HAULERS) * colony.mods.unitSpeed;
      const dx = deltaX(s, load.x, next[0]);
      const dy = deltaY(s, load.y, next[1]);
      const d = Math.hypot(dx, dy);
      const stepLength = Math.min(d, speed / t.tickRate);
      if (d > 1e-6) {
        load.x += (dx / d) * stepLength;
        load.y += (dy / d) * stepLength;
        wrapPoint(s, load);
        // Which way it is going, smoothed: the haulers walk ahead of it that way.
        load.hx = (load.hx ?? dx / d) * 0.9 + (dx / d) * 0.1;
        load.hy = (load.hy ?? dy / d) * 0.9 + (dy / d) * 0.1;
      }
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

/** Distances (in steps) from the goals over ground this colony can walk; -1 where it cannot get. */
function walkField(s: GameState, goals: number[], owner: number): Int32Array {
  const field = new Int32Array(s.kind.length).fill(-1);
  const queue: number[] = [];
  for (const g of goals) {
    if (field[g] !== 0) {
      field[g] = 0;
      queue.push(g);
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i];
    for (let dir = 0; dir < 4; dir++) {
      const n = step(s, c, dir);
      if (n < 0 || field[n] >= 0 || !passableFor(s, n, owner)) continue;
      field[n] = field[c] + 1;
      queue.push(n);
    }
  }
  return field;
}

/** The next square on the way down a field from (x, y): its centre, or null if there is no way. */
function downhill(s: GameState, field: Int32Array, x: number, y: number): [number, number] | null {
  const cell = cellOfPoint(s, x, y);
  if (cell < 0) return null;
  const here = field[cell];
  if (here === 0) return [(cell % s.width) + 0.5, ((cell / s.width) | 0) + 0.5];
  let best = -1;
  let bestD = here < 0 ? Infinity : here;
  for (let dir = 0; dir < 4; dir++) {
    const n = step(s, cell, dir);
    if (n < 0 || field[n] < 0 || field[n] >= bestD) continue;
    bestD = field[n];
    best = n;
  }
  if (best < 0) return null;
  return [(best % s.width) + 0.5, ((best / s.width) | 0) + 0.5];
}

/** Ways worked out for each load: home for its hauler, and to it for each colony on its rope. */
interface LoadPaths {
  home: Int32Array | null;
  homeFor: number;
  homeTick: number;
  to: Map<number, { cell: number; field: Int32Array }>;
}
const PATHS = new WeakMap<Load, LoadPaths>();
const REFRESH_TICKS = 50;

function pathsOf(load: Load): LoadPaths {
  let p = PATHS.get(load);
  if (!p) {
    p = { home: null, homeFor: 0, homeTick: -1e9, to: new Map() };
    PATHS.set(load, p);
  }
  return p;
}

/** Where a load goes next, dragged by colony `owner`: towards the nearest of its squares. */
function homeward(s: GameState, load: Load, owner: number): [number, number] | null {
  const p = pathsOf(load);
  if (!p.home || p.homeFor !== owner || s.tick - p.homeTick >= REFRESH_TICKS) {
    const goals: number[] = [];
    for (let c = 0; c < s.owner.length; c++) if (s.owner[c] === owner && passableFor(s, c, owner)) goals.push(c);
    p.home = walkField(s, goals, owner);
    p.homeFor = owner;
    p.homeTick = s.tick;
  }
  return downhill(s, p.home, load.x, load.y);
}

/**
 * Where a hauler heads next: straight for its spot on the rope once close, otherwise the next
 * square on the way to the load, round anything in between. Null if it is no longer hauling.
 */
export function haulWaypoint(s: GameState, u: Unit): [number, number] | null {
  const load = s.loads.find((l) => l.id === u.drag);
  if (!load) return null;
  const spot = haulSpot(s, u) as [number, number];
  if (dist(s, u.x, u.y, load.x, load.y) < 2.5) return spot;
  const p = pathsOf(load);
  const cell = cellOfPoint(s, load.x, load.y);
  let way = p.to.get(u.owner);
  if (!way || way.cell !== cell) {
    // The load's own square and the squares round it are all ways in.
    const goals = [cell, ...[0, 1, 2, 3].map((d) => step(s, cell, d))].filter((c) => c >= 0);
    way = { cell, field: walkField(s, goals, u.owner) };
    p.to.set(u.owner, way);
  }
  return downhill(s, way.field, u.x, u.y) ?? spot;
}

/** Where a hauler stands: round the load, each at its own spot on the rope. */
export function haulSpot(s: GameState, u: Unit): [number, number] | null {
  const load = s.loads.find((l) => l.id === u.drag);
  if (!load) return null;
  // Out in front, the way it is going (or, for a crew pulling against it, the way home), with
  // the crew fanned out side by side.
  let hx = 0;
  let hy = 0;
  if (load.owner === u.owner && load.hx !== undefined && load.hy !== undefined) {
    hx = load.hx;
    hy = load.hy;
  } else {
    const colony = s.colonies[u.owner - 1];
    if (colony) {
      hx = deltaX(s, load.x, (colony.tower % s.width) + 1);
      hy = deltaY(s, load.y, ((colony.tower / s.width) | 0) + 1);
    }
  }
  const len = Math.hypot(hx, hy) || 1;
  hx /= len;
  hy /= len;
  let rank = 0;
  let crew = 0;
  for (const o of s.units) {
    if (o.drag !== load.id || o.owner !== u.owner || o.hp <= 0) continue;
    crew++;
    if (o.id < u.id) rank++;
  }
  // Pulled in closer where water or rock is in the way, so nobody is left stranded off the rope.
  for (const k of [1, 0.6, 0.3, 0]) {
    const side = (rank - (crew - 1) / 2) * 0.5 * k;
    const ahead = (1.3 + (rank % 2) * 0.15) * k;
    const x = load.x + hx * ahead - hy * side;
    const y = load.y + hy * ahead + hx * side;
    const c = cellOfPoint(s, x, y);
    if (k === 0 || (c >= 0 && passableFor(s, c, u.owner))) return [x, y];
  }
  return [load.x, load.y];
}


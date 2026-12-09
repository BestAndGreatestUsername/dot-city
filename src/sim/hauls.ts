// Hauling landmarks home. Click Ancient Ruins or a Treasure chest and your army (every unit on
// Hold, and every new one, the way an attack order works) walks out, ropes it up and drags it,
// very slowly, back to your city; then it is on Hold. Click another and only the free hands go
// for that one: crews already on a rope see their load home first. Rivals do the same, and a load two
// colonies are pulling on goes whichever way has more hands on it. It pays out once it is dragged
// onto its hauler's land. (A city that grows onto a landmark still claims it as before.)

import { offGround } from './catalog';
import { groundFor, passableFor } from './nav';
import { cellOfPoint, deltaX, deltaY, dist, step, wrapPoint } from './topo';
import { UnitType, type GameState, type Load, type SimEvent, type Tuning, type Unit } from './types';

/** Hands on a rope for full speed (each one past that pulls it 10% faster, up to a dozen). */
export const HAULERS = 3;
/** Squares a second a load moves with a full crew pulling. */
const HAUL_SPEED = 0.3;
/** How close a hauler must be to count as pulling. */
const ROPE = 2.6;
/** Each hand past the first three adds this much speed, up to EXTRA_HANDS of them. */
const EXTRA_PULL = 0.1;
const EXTRA_HANDS = 9;
/** Haulers side by side in each row of the crew. */
const ROW = 4;

/**
 * Start hauling the landmark on (or right beside) this cell. It works like an attack order: from
 * now on every unit on Hold, and every new one, goes for it, while troops already out (on an
 * attack, or on a rope to another load) see that through. As an order (`asOrder`, the player's
 * way) it also takes the place of any attack or raid. Cell -1 stops sending more hands; the
 * crews on the rope bring their load home. Returns false if there is nothing to haul.
 */
export function startHaul(s: GameState, owner: number, cell: number, events: SimEvent[], asOrder = false): boolean {
  const colony = s.colonies[owner - 1];
  if (!colony?.alive) return false;
  if (cell < 0) {
    if (!colony.haul) return false;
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
  colony.haul = load.id;
  if (asOrder && (colony.order !== 0 || colony.campOrder !== 0)) {
    // In place of the attack: the army is on Hold, every free hand on the rope.
    colony.order = 0;
    colony.campOrder = 0;
    colony.orderTick = s.tick;
    colony.launchStrength = 0;
    events.push({ type: 'order', owner: colony.id, target: 0 });
    s.navDirty = true;
    s.navTick = -1000000;
  }
  return true;
}

/** The invisible thing the load's path is worked out for: it walks the way a unit would. */
function rope(x: number, y: number): Unit {
  return { id: -1, owner: 0, type: UnitType.Warrior, x, y, hp: 1, home: -1, cooldown: 0, facing: 1, vx: 0, vy: 0, target: -1 };
}

/** Can this unit be put on a rope? Ground troops only, not champions or their skeletons. */
export function canHaul(t: Tuning, u: Unit): boolean {
  return u.hp > 0 && u.home > -2 && !offGround(t, u.type) && u.type !== UnitType.Skeleton && !(u.drag ?? 0);
}

/**
 * Does this colony's crew break a rival's city in its way? Always, except a computer colony in a
 * game where the computer never attacks: its crews slip through cities instead.
 */
export function breaksThrough(s: GameState, owner: number): boolean {
  return s.aiAttacks || !s.bots.includes(owner);
}

/** The way a colony's crew pulls a load: the way it is going, or (not under way yet) towards home. */
function pullWay(s: GameState, load: Load, owner: number): [number, number] {
  let hx = 0;
  let hy = 0;
  if (load.owner === owner && load.hx !== undefined && load.hy !== undefined) {
    hx = load.hx;
    hy = load.hy;
  } else {
    const colony = s.colonies[owner - 1];
    if (colony) {
      hx = deltaX(s, load.x, (colony.tower % s.width) + 1);
      hy = deltaY(s, load.y, ((colony.tower / s.width) | 0) + 1);
    }
  }
  const len = Math.hypot(hx, hy) || 1;
  return [hx / len, hy / len];
}

/** Is this hauler pulling: close to the load, and on the side it is pulling towards? */
function pulling(s: GameState, u: Unit, load: Load): boolean {
  const dx = deltaX(s, load.x, u.x);
  const dy = deltaY(s, load.y, u.y);
  const d = Math.hypot(dx, dy);
  if (d > ROPE) return false;
  if (d < 0.4) return true;
  const [hx, hy] = pullWay(s, load, u.owner);
  return (dx * hx + dy * hy) / d > -0.3;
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
    // The whole army on Hold goes, and every new unit joins; units out on an order see it through.
    for (const u of s.units) if (u.owner === colony.id && !u.assign && canHaul(t, u)) u.drag = load.id;
  }
  // Each load goes the way of whoever has the most hands on it, slower if someone pulls back.
  let keep = 0;
  for (const load of s.loads) {
    const wasX = load.x;
    const wasY = load.y;
    if (!stepLoad(s, t, load, events)) continue;
    // Sat still for a long while with a crew on it (wedged, or two crews pulling evenly): every
    // crew lets go, so nobody stands frozen at it for good.
    // (Only once a crew has reached it: the long walk out does not count.)
    const crewed = s.units.some((u) => u.drag === load.id && u.hp > 0 && dist(s, u.x, u.y, load.x, load.y) < ROPE + 1);
    if (!crewed || load.blocked !== undefined || load.x !== wasX || load.y !== wasY) load.still = 0;
    else if ((load.still = (load.still ?? 0) + 1) > STUCK_SECONDS * t.tickRate) {
      for (const u of s.units) if (u.drag === load.id) u.drag = 0;
      for (const c of s.colonies) if (c.haul === load.id) c.haul = 0;
      load.still = 0;
      load.restUntil = s.tick + Math.round(STUCK_SECONDS * t.tickRate);
    }
    s.loads[keep++] = load;
  }
  s.loads.length = keep;
}

/** How long a crewed load may sit still before its crews give up on it. */
const STUCK_SECONDS = 90;

/** One load's tick of hauling. Returns false once it has been dragged home (and is gone). */
function stepLoad(s: GameState, t: Tuning, load: Load, events: SimEvent[]): boolean {
  const pull = new Map<number, number>();
  for (const u of s.units) {
    if (u.hp <= 0 || u.drag !== load.id || !pulling(s, u, load)) continue;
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
  load.blocked = undefined;
  const colony = leader > 0 ? s.colonies[leader - 1] : undefined;
  if (colony && most > rest) {
    // Along the shortest way onto the hauler's land, round water, rock, camps and rivals.
    const next = homeward(s, load, leader);
    if (!next) {
      // No way home at all (an island, say): the haulers give up.
      for (const u of s.units) if (u.owner === leader && u.drag === load.id) u.drag = 0;
      colony.haul = 0;
      return true;
    }
    // A rival's city in the way: it waits while its crew breaks through.
    const ahead = cellOfPoint(s, next[0], next[1]);
    if (ahead >= 0 && s.owner[ahead] !== 0 && s.owner[ahead] !== leader && breaksThrough(s, leader)) {
      load.blocked = ahead;
      return true;
    }
    const hands = most - rest;
    const speed = HAUL_SPEED * (Math.min(HAULERS, hands) / HAULERS) * (1 + EXTRA_PULL * Math.min(EXTRA_HANDS, Math.max(0, hands - HAULERS))) * colony.mods.unitSpeed;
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
      return false;
    }
  }
  return true;
}

/** Steps a square costs a hauler: open ground 1; a city is gone round if at all possible. */
const OPEN_COST = 1;
const OWN_COST = 3;
const RIVAL_COST = 20;

function stepCost(s: GameState, c: number, owner: number): number {
  const o = s.owner[c];
  return o === 0 ? OPEN_COST : o === owner ? OWN_COST : RIVAL_COST;
}

/**
 * Cost of the cheapest way from each square to the goals over open ground (cities count, but
 * cost more, so haulers go round them unless there is no other way); -1 where it cannot get.
 */
function walkField(s: GameState, goals: number[], owner: number): Int32Array {
  const field = new Int32Array(s.kind.length).fill(-1);
  // Costs are small whole numbers, so a ring of buckets is all the queue it needs.
  const buckets: number[][] = Array.from({ length: RIVAL_COST + 1 }, () => []);
  for (const g of goals) {
    if (field[g] !== 0) {
      field[g] = 0;
      buckets[0].push(g);
    }
  }
  let d = 0;
  let pending = buckets[0].length;
  while (pending > 0) {
    const bucket = buckets[d % buckets.length];
    while (bucket.length > 0) {
      const c = bucket.pop() as number;
      pending--;
      if (field[c] !== d) continue;
      for (let dir = 0; dir < 4; dir++) {
        const n = step(s, c, dir);
        if (n < 0 || !groundFor(s, n, owner)) continue;
        // (A square's cost goes on the square itself, so a way down the field steps round cities.)
        const nd = d + stepCost(s, n, owner);
        if (field[n] >= 0 && field[n] <= nd) continue;
        field[n] = nd;
        buckets[nd % buckets.length].push(n);
        pending++;
      }
    }
    d++;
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
    for (let c = 0; c < s.owner.length; c++) if (s.owner[c] === owner && groundFor(s, c, owner)) goals.push(c);
    p.home = walkField(s, goals, owner);
    p.homeFor = owner;
    p.homeTick = s.tick;
  }
  return downhill(s, p.home, load.x, load.y);
}

/**
 * Where a hauler heads next: straight for its spot on the rope once close, otherwise the next
 * square on the way to the load, round anything in between. The third number is a rival's square
 * it must break first (its own way, or the load's, runs through a city), or -1. Null if it is no
 * longer hauling.
 */
export function haulWaypoint(s: GameState, u: Unit): [number, number, number] | null {
  const load = s.loads.find((l) => l.id === u.drag);
  if (!load) return null;
  const breaks = breaksThrough(s, u.owner);
  const rival = (c: number) => breaks && c >= 0 && s.owner[c] !== 0 && s.owner[c] !== u.owner;
  const near = dist(s, u.x, u.y, load.x, load.y);
  if (load.blocked !== undefined && load.owner === u.owner && near < ROPE + 1 && rival(load.blocked)) {
    const b = load.blocked;
    return [(b % s.width) + 0.5, ((b / s.width) | 0) + 0.5, b];
  }
  const spot = haulSpot(s, u) as [number, number];
  if (near < 2.5 && clearWalk(s, u, spot[0], spot[1])) return [spot[0], spot[1], -1];
  const p = pathsOf(load);
  const cell = cellOfPoint(s, load.x, load.y);
  let way = p.to.get(u.owner);
  if (!way || way.cell !== cell) {
    // The load's own square and the squares round it are all ways in.
    const goals = [cell, ...[0, 1, 2, 3].map((d) => step(s, cell, d))].filter((c) => c >= 0);
    way = { cell, field: walkField(s, goals, u.owner) };
    p.to.set(u.owner, way);
  }
  const next = downhill(s, way.field, u.x, u.y) ?? spot;
  const c = cellOfPoint(s, next[0], next[1]);
  return [next[0], next[1], rival(c) && c !== cellOfPoint(s, u.x, u.y) ? c : -1];
}

/** Can this hauler walk straight to (x, y) without stepping on water, rock or a city? */
function clearWalk(s: GameState, u: Unit, x: number, y: number): boolean {
  const dx = deltaX(s, u.x, x);
  const dy = deltaY(s, u.y, y);
  const n = Math.ceil(Math.hypot(dx, dy) * 4);
  for (let i = 1; i <= n; i++) {
    const c = cellOfPoint(s, u.x + (dx * i) / n, u.y + (dy * i) / n);
    if (c < 0 || !passableFor(s, c, u.owner)) return false;
  }
  return true;
}

/** Where a hauler stands: round the load, each at its own spot on the rope. */
export function haulSpot(s: GameState, u: Unit): [number, number] | null {
  const load = s.loads.find((l) => l.id === u.drag);
  if (!load) return null;
  // Out in front, the way it is going (or, for a crew pulling against it, the way home), in rows
  // of crew side by side; the first two rows are on the rope, the rest march ahead of it.
  const [hx, hy] = pullWay(s, load, u.owner);
  let rank = 0;
  let crew = 0;
  for (const o of s.units) {
    if (o.drag !== load.id || o.owner !== u.owner || o.hp <= 0) continue;
    crew++;
    if (o.id < u.id) rank++;
  }
  const row = Math.floor(rank / ROW);
  const inRow = Math.min(ROW, crew - row * ROW);
  // Pulled in closer where water or rock is in the way, so nobody is left stranded off the rope.
  for (const k of [1, 0.6, 0.3, 0]) {
    const side = ((rank % ROW) - (inRow - 1) / 2) * 0.5 * k;
    const ahead = (1.3 + row * 0.55 + (rank % 2) * 0.1) * k;
    const x = load.x + hx * ahead - hy * side;
    const y = load.y + hy * ahead + hx * side;
    const c = cellOfPoint(s, x, y);
    // (Off the city squares too, unless the load itself is crossing one.)
    if (k === 0 || (c >= 0 && groundFor(s, c, u.owner) && (s.owner[c] === 0 || s.owner[c] === u.owner))) return [x, y];
  }
  return [load.x, load.y];
}


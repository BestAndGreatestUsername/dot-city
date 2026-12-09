// Boats. They sail only on water, and only towers, other boats and aircraft can hit them.
//
//   Longship    fast; fire arrows at enemy units and at buildings near the shore
//   Frigate     cannon broadsides that burst over buildings and crowds 5 squares inland
//   Battleship  one huge, slow ship whose shells land 8 squares inland
//   Fishing boat  from a Wharf: sails out, fishes for a while, and brings gold home. The farther
//               out it fishes, the bigger the catch. Never fights; easy prey.
//
// Warships follow their colony's orders: on the attack they sail to the target's coast (over
// water only) and shell whatever they can reach from there; on Hold they wait in the water by
// their yards and shoot any enemy that comes close. Sent at a rival they cannot reach by sea,
// they roam the coasts instead and shell any rival city they come across.

import { campCentre } from './camps';
import { isAttacking, unitMaxHp, unitTuning } from './catalog';
import { isActive } from './health';
import { nextInt } from './rng';
import { fireShell } from './shells';
import { forEachNearby, type Blocks } from './spatial';
import { cellAt, cellOfPoint, deltaX, deltaY, dist, step, wrapPoint } from './topo';
import { Kind, Terrain, UnitType, type Camp, type Colony, type GameState, type ShotStyle, type BlastStyle, type SimEvent, type Tuning, type Unit, type UnitTuning } from './types';

const AROUND = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
  [1, -1],
  [1, 1],
  [-1, 1],
  [-1, -1],
];

/** Does this square touch water (the eight around it)? */
export function touchesWater(s: GameState, cell: number): boolean {
  return shoreWater(s, cell) >= 0;
}

/** The first square of water beside this one (straight neighbours first), or -1. */
export function shoreWater(s: GameState, cell: number): number {
  const w = s.width;
  const x = cell % w;
  const y = (cell / w) | 0;
  for (const [dx, dy] of AROUND) {
    const n = cellAt(s, x + dx, y + dy);
    if (n >= 0 && s.terrain[n] === Terrain.Water) return n;
  }
  return -1;
}

/** Sailing time (in squares) to the nearest goal, over water only; Infinity where no boat can get. */
export function seaField(s: GameState, goals: number[]): Float32Array {
  const field = new Float32Array(s.kind.length).fill(Infinity);
  const queue = new Int32Array(s.kind.length);
  let head = 0;
  let tail = 0;
  for (const g of goals) {
    if (s.terrain[g] !== Terrain.Water || field[g] === 0) continue;
    field[g] = 0;
    queue[tail++] = g;
  }
  while (head < tail) {
    const c = queue[head++];
    for (let dir = 0; dir < 4; dir++) {
      const n = step(s, c, dir);
      if (n < 0 || s.terrain[n] !== Terrain.Water || field[n] !== Infinity) continue;
      field[n] = field[c] + 1;
      queue[tail++] = n;
    }
  }
  return field;
}

/** The water within two squares of the target colony's land: where its coast can be shelled from. */
export function coastGoals(s: GameState, target: number): number[] {
  const w = s.width;
  const mark = new Uint8Array(s.kind.length);
  const goals: number[] = [];
  for (let c = 0; c < s.owner.length; c++) {
    if (s.owner[c] !== target) continue;
    const x = c % w;
    const y = (c / w) | 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const n = cellAt(s, x + dx, y + dy);
        if (n < 0 || mark[n] || s.terrain[n] !== Terrain.Water) continue;
        mark[n] = 1;
        goals.push(n);
      }
    }
  }
  return goals;
}

/** Water close enough to a barbarian camp for a warship there to shell its stockade. */
export function campWater(s: GameState, camp: Camp): number[] {
  const [cx, cy] = campCentre(s, camp);
  const goals: number[] = [];
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      if (Math.hypot(dx, dy) > CAMP_REACH) continue;
      const n = cellAt(s, Math.floor(cx) + dx, Math.floor(cy) + dy);
      if (n >= 0 && s.terrain[n] === Terrain.Water) goals.push(n);
    }
  }
  return goals;
}

/** How far out from a camp's middle a warship may lie and still shell it. */
const CAMP_REACH = 3.5;

/** The water right beside a colony's finished yards, where its warships wait on Hold. */
export function yardWater(s: GameState, owner: number): number[] {
  const goals: number[] = [];
  for (const c of s.military) {
    if (s.owner[c] !== owner || !isActive(s, c) || unitYard(s.kind[c]) === 0) continue;
    const w = s.width;
    for (const [dx, dy] of AROUND) {
      const n = cellAt(s, (c % w) + dx, ((c / w) | 0) + dy);
      if (n >= 0 && s.terrain[n] === Terrain.Water) goals.push(n);
    }
  }
  return goals;
}

/** 1 for a yard that launches warships, else 0. */
function unitYard(kind: number): number {
  return kind === Kind.Dock || kind === Kind.Shipyard || kind === Kind.DryDock ? 1 : 0;
}

/** A new unit with every field set, in the same order as everywhere else (see stepProduction). */
function launch(s: GameState, owner: number, type: number, x: number, y: number, hp: number, home: number): Unit {
  const u: Unit = {
    id: s.nextUnitId++,
    owner,
    type,
    x,
    y,
    hp,
    home,
    cooldown: 0,
    facing: 1,
    noChaseUntil: 0,
    slowUntil: 0,
    slowFactor: 1,
    lastHp: hp,
    spearReady: 0,
    charge: 0,
    vx: 0,
    vy: 0,
    target: -1,
  };
  s.units.push(u);
  return u;
}

/** Sail toward a point, never onto land: slides along the shore if the straight way is blocked. */
function sail(s: GameState, t: Tuning, u: Unit, tx: number, ty: number, speed: number): void {
  const dx = deltaX(s, u.x, tx);
  const dy = deltaY(s, u.y, ty);
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return;
  const slow = (u.slowUntil ?? 0) > s.tick ? (u.slowFactor ?? 1) : 1;
  const stepLen = Math.min(len, (speed * slow) / t.tickRate);
  const mx = (dx / len) * stepLen;
  const my = (dy / len) * stepLen;
  const wet = (x: number, y: number) => {
    const c = cellOfPoint(s, x, y);
    return c >= 0 && s.terrain[c] === Terrain.Water;
  };
  if (wet(u.x + mx, u.y + my)) {
    u.x += mx;
    u.y += my;
  } else if (Math.abs(mx) > 1e-6 && wet(u.x + mx, u.y)) {
    u.x += mx;
  } else if (Math.abs(my) > 1e-6 && wet(u.x, u.y + my)) {
    u.y += my;
  }
  u.vx = mx / Math.max(1e-6, stepLen);
  u.vy = my / Math.max(1e-6, stepLen);
  if (Math.abs(mx) > 0.002) u.facing = mx > 0 ? 1 : -1;
  wrapPoint(s, u);
}

/** Each boat keeps to its own spot in a square, so a fleet spreads out instead of stacking. */
function spread(u: Unit): [number, number] {
  return [(((u.id * 37) % 7) / 7 - 0.43) * 0.8, (((u.id * 53) % 5) / 5 - 0.4) * 0.8];
}

/** Follow a sea field one square downhill. False if there is no way from here. */
function follow(s: GameState, t: Tuning, u: Unit, field: Float32Array | null | undefined, speed: number): boolean {
  if (!field) return false;
  const cell = cellOfPoint(s, u.x, u.y);
  if (cell < 0 || field[cell] === Infinity) return false;
  if (field[cell] === 0) {
    const [ox, oy] = spread(u);
    sail(s, t, u, (cell % s.width) + 0.5 + ox, ((cell / s.width) | 0) + 0.5 + oy, speed * 0.4);
    return true;
  }
  let best = -1;
  let bestTime = field[cell];
  for (let dir = 0; dir < 4; dir++) {
    const n = step(s, cell, dir);
    if (n >= 0 && field[n] < bestTime) {
      bestTime = field[n];
      best = n;
    }
  }
  if (best < 0) return false;
  const [ox, oy] = spread(u);
  sail(s, t, u, (best % s.width) + 0.5 + ox, ((best / s.width) | 0) + 0.5 + oy, speed);
  return true;
}

/** How each warship fires: the shot drawn, the burst where it lands. */
const GUNS: Record<number, { shot: ShotStyle; blast: BlastStyle }> = {
  [UnitType.Longship]: { shot: 'arrow', blast: 'fire' },
  [UnitType.Frigate]: { shot: 'cannon', blast: 'cannon' },
  [UnitType.Battleship]: { shot: 'mortar', blast: 'cannon' },
};

/** One warship's tick: shoot what it can reach, else sail where its orders say. */
export function stepBoat(s: GameState, t: Tuning, u: Unit, def: UnitTuning, colony: Colony, cooldownTicks: number, blocks: Blocks, events: SimEvent[]): void {
  if (u.type === UnitType.FishingBoat) {
    stepFisher(s, t, u, def, colony, events);
    return;
  }
  if (u.cooldown > 0) u.cooldown--;
  const range = def.range ?? 4;
  const gun = GUNS[u.type] ?? GUNS[UnitType.Longship];
  const damage = def.damage * colony.mods.unitDamage;
  const attacking = colony.order > 0 && s.colonies[colony.order - 1]?.alive;
  // Sent against a barbarian camp it can reach by sea: it shells the stockade from the water.
  const campIndex = colony.order === 0 && colony.campOrder > 0 ? colony.campOrder - 1 : -1;
  const camp = campIndex >= 0 ? s.camps[campIndex] : undefined;
  const raiding = !!camp && camp.alive && !!colony.nav.sea;

  // Enemy units first (boats above all, so fleets fight each other), never aircraft, nor
  // barbarians (except the guards of a camp it was sent against).
  let foe: Unit | null = null;
  let foeScore = Infinity;
  forEachNearby(blocks, u.x, u.y, range, (o) => {
    if (o.owner === u.owner || o.hp <= 0) return;
    if (o.owner === 0 && o.camp !== undefined && o.camp >= 0 && !(raiding && o.camp === campIndex)) return;
    const odef = unitTuning(t, o.type);
    if (odef.flies) return;
    const d = dist(s, u.x, u.y, o.x, o.y);
    if (d > range) return;
    const score = d - (odef.naval ? 4 : 0);
    if (score < foeScore) {
      foeScore = score;
      foe = o;
    }
  });
  // No way by sea to the target's coast (it has none on this water): roam, and hit any rival.
  const here = cellOfPoint(s, u.x, u.y);
  const roaming = attacking && (!colony.nav.sea || here < 0 || colony.nav.sea[here] === Infinity);
  // Then, on the attack, the target's buildings within reach: towers that shoot back first.
  let square = -1;
  if (!foe && attacking) square = buildingInReach(s, u, roaming ? -1 : colony.order, range);
  let stockade: [number, number] | null = null;
  if (!foe && raiding && camp) {
    const [cx, cy] = campCentre(s, camp);
    if (dist(s, u.x, u.y, cx, cy) <= range + 1) stockade = [cx, cy];
  }
  const fighting = foe !== null || square >= 0 || stockade !== null;

  if (fighting && u.cooldown === 0) {
    const w = s.width;
    const enemy = foe as Unit | null;
    const tx = enemy ? enemy.x : stockade ? stockade[0] : (square % w) + 0.5;
    const ty = enemy ? enemy.y : stockade ? stockade[1] : ((square / w) | 0) + 0.5;
    const splash = def.splash ?? 0.45;
    const siege = (def.siege ?? 1) * colony.mods.siege;
    if (stockade) {
      fireShell(s, { owner: u.owner, x0: u.x, y0: u.y, x: tx, y: ty, radius: Math.max(splash, 1), units: damage, squares: 0, camp: campIndex + 1, campDamage: damage * siege, shot: gun.shot, blast: gun.blast }, events);
    } else if (u.type === UnitType.Longship && enemy) {
      // Arrows strike at once.
      events.push({ type: 'shot', x0: u.x, y0: u.y, x1: tx, y1: ty, owner: u.owner, style: 'arrow' });
      enemy.hp -= damage * (def.vsUnits ?? 1) * (unitTuning(t, enemy.type).armor ?? 1);
    } else {
      fireShell(s, { owner: u.owner, x0: u.x, y0: u.y, x: tx, y: ty, radius: splash, units: damage, squares: attacking ? damage * siege : 0, shot: gun.shot, blast: gun.blast }, events);
    }
    u.cooldown = cooldownTicks;
    const toward = deltaX(s, u.x, tx);
    if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
  }
  // Ships give each other room, so a fleet fans out along the coast instead of piling up.
  keepApart(s, u, blocks);
  // A ship in a fight holds its spot; otherwise it sails to the enemy's coast, or home.
  if (fighting) return;
  const speed = def.speed * colony.mods.unitSpeed;
  if ((attacking || raiding) && !roaming && follow(s, t, u, colony.nav.sea, speed)) return;
  if (roaming) {
    roam(s, t, u, here, speed);
    return;
  }
  u.roam = -1;
  follow(s, t, u, colony.nav.seaHome, speed);
}

/** How far out (in squares of water) a roaming warship looks for its next stretch of coast. */
const ROAM_REACH = 16;

/** Wander from one stretch of coast to another, rivals' shores most of all. */
function roam(s: GameState, t: Tuning, u: Unit, here: number, speed: number): void {
  if (here < 0) return;
  if (u.roam === undefined || u.roam < 0 || here === u.roam || s.tick >= (u.roamUntil ?? 0)) {
    u.roam = coastSpot(s, u, here);
    u.roamUntil = s.tick + Math.round(40 * t.tickRate);
  }
  if (u.roam < 0) return;
  // The way there, worked out once per stretch of coast.
  let way = ROAM_WAYS.get(u);
  if (!way || way.goal !== u.roam) {
    way = { goal: u.roam, field: localField(s, u.roam, ROAM_REACH + 2) };
    ROAM_WAYS.set(u, way);
  }
  const d = way.field.get(here);
  if (d === undefined) {
    u.roam = -1;
    return;
  }
  let best = here;
  let bestD = d;
  for (let dir = 0; dir < 4; dir++) {
    const n = step(s, here, dir);
    const nd = n >= 0 ? way.field.get(n) : undefined;
    if (nd !== undefined && nd < bestD) {
      bestD = nd;
      best = n;
    }
  }
  const [ox, oy] = spread(u);
  sail(s, t, u, (best % s.width) + 0.5 + ox, ((best / s.width) | 0) + 0.5 + oy, speed);
}

const ROAM_WAYS = new WeakMap<Unit, { goal: number; field: Map<number, number> }>();

/** A random bit of water by a shore, a few squares off; by a rival's land more often than not. */
function coastSpot(s: GameState, u: Unit, here: number): number {
  const w = s.width;
  const options: number[] = [];
  for (const [c, d] of localField(s, here, ROAM_REACH)) {
    if (d < 5) continue;
    let shore = false;
    let rival = false;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const n = cellAt(s, (c % w) + dx, ((c / w) | 0) + dy);
        if (n < 0 || s.terrain[n] === Terrain.Water) continue;
        if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) shore = true;
        const o = s.owner[n];
        if (o !== 0 && o !== u.owner) rival = true;
      }
    }
    if (!shore && !rival) continue;
    options.push(c);
    if (rival) options.push(c, c, c);
  }
  return options.length > 0 ? options[nextInt(s, options.length)] : -1;
}

/** Nudge a warship away from friendly ships crowding it, onto open water only. */
function keepApart(s: GameState, u: Unit, blocks: Blocks): void {
  const room = 1.1;
  let px = 0;
  let py = 0;
  forEachNearby(blocks, u.x, u.y, room, (o) => {
    if (o === u || o.owner !== u.owner || o.hp <= 0 || o.type === UnitType.FishingBoat) return;
    if (o.type !== UnitType.Longship && o.type !== UnitType.Frigate && o.type !== UnitType.Battleship) return;
    const dx = deltaX(s, o.x, u.x);
    const dy = deltaY(s, o.y, u.y);
    const d = Math.hypot(dx, dy);
    if (d >= room) return;
    // Exactly on top of each other: part by id.
    const [nx, ny] = d > 1e-3 ? [dx / d, dy / d] : [Math.cos(u.id), Math.sin(u.id)];
    px += nx * (room - d) * 0.12;
    py += ny * (room - d) * 0.12;
  });
  if (px === 0 && py === 0) return;
  const c = cellOfPoint(s, u.x + px, u.y + py);
  if (c < 0 || s.terrain[c] !== Terrain.Water) return;
  u.x += px;
  u.y += py;
  wrapPoint(s, u);
}

/** Which squares warships are already shelling this tick, and how many on each. */
const SHELLED = new WeakMap<GameState, { tick: number; count: Map<number, number> }>();

function shelled(s: GameState): Map<number, number> {
  let entry = SHELLED.get(s);
  if (!entry || entry.tick !== s.tick) {
    entry = { tick: s.tick, count: new Map() };
    SHELLED.set(s, entry);
  }
  return entry.count;
}

/**
 * The square of colony `target` (any rival, if -1) this warship shells: the one it was already
 * shelling while that still stands in reach, else the nearest, an attacking tower first. Squares
 * other ships are already on count as farther off, so a fleet spreads its fire over the city.
 */
function buildingInReach(s: GameState, u: Unit, target: number, range: number): number {
  const counts = shelled(s);
  const fits = (c: number) => c >= 0 && c < s.owner.length && (target < 0 ? s.owner[c] !== 0 && s.owner[c] !== u.owner : s.owner[c] === target);
  const kept = u.shellAt ?? -1;
  if (fits(kept) && dist(s, u.x, u.y, (kept % s.width) + 0.5, ((kept / s.width) | 0) + 0.5) <= range + 0.5) {
    counts.set(kept, (counts.get(kept) ?? 0) + 1);
    return kept;
  }
  const r = Math.ceil(range);
  const ux = Math.floor(u.x);
  const uy = Math.floor(u.y);
  let best = -1;
  let bestScore = Infinity;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const c = cellAt(s, ux + dx, uy + dy);
      if (c < 0 || (target < 0 ? s.owner[c] === 0 || s.owner[c] === u.owner : s.owner[c] !== target)) continue;
      const d = Math.hypot(dx, dy);
      if (d > range) continue;
      const kind = s.kind[c];
      const score = d - (isAttacking(kind) || kind === Kind.Tower ? 6 : kind === Kind.House ? 0 : 2) + (counts.get(c) ?? 0) * 3;
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
  }
  u.shellAt = best;
  if (best >= 0) counts.set(best, (counts.get(best) ?? 0) + 1);
  return best;
}

/**
 * A fishing boat: out to a spot (phase 0), fishing there (1), then home to its Wharf (2), where
 * the catch is landed as gold. It sinks if its Wharf is lost.
 */
function stepFisher(s: GameState, t: Tuning, u: Unit, def: UnitTuning, colony: Colony, events: SimEvent[]): void {
  const wharf = u.home;
  if (wharf < 0 || s.kind[wharf] !== Kind.Wharf || s.owner[wharf] !== u.owner) {
    u.hp = 0;
    return;
  }
  const dock = shoreWater(s, wharf);
  if (dock < 0) {
    u.hp = 0;
    return;
  }
  const w = s.width;
  const sea = t.sea;
  if (u.charge === 0) {
    if ((u.target ?? -1) < 0) u.target = fishingSpot(s, t, dock);
    const spot = u.target ?? -1;
    if (spot < 0) return;
    if (dist(s, u.x, u.y, (spot % w) + 0.5, ((spot / w) | 0) + 0.5) < 0.4) {
      u.charge = 1;
      u.spearReady = s.tick + Math.round(sea.fishSeconds * t.tickRate);
      return;
    }
    if (!steer(s, t, u, spot, def.speed)) u.target = -1;
    return;
  }
  if (u.charge === 1) {
    // Rocking at the spot while the nets are out.
    if (s.tick >= (u.spearReady ?? 0)) u.charge = 2;
    return;
  }
  if (dist(s, u.x, u.y, (dock % w) + 0.5, ((dock / w) | 0) + 0.5) < 0.5) {
    // Home with the catch: more for a spot farther out.
    const spot = u.target ?? dock;
    const out = Math.hypot(deltaX(s, wharf % w, spot % w), deltaY(s, (wharf / w) | 0, (spot / w) | 0));
    const gold = (sea.fishGold + sea.fishPerSquare * out) * colony.mods.gold;
    colony.gold += gold;
    // Kept per Fishery, so the income view can show what it brings in.
    const book = (s.catches ??= {});
    const entry = book[wharf];
    if (!entry || entry[1] !== s.readyTick[wharf]) book[wharf] = [gold, s.readyTick[wharf]];
    else entry[0] += gold;
    events.push({ type: 'loot', x: (wharf % w) + 0.5, y: ((wharf / w) | 0) + 0.5, owner: u.owner, gold: Math.round(gold) });
    u.charge = 0;
    u.target = -1;
    return;
  }
  steer(s, t, u, dock, def.speed);
}

/** A spot to fish: open water a few squares out from the Wharf, as far out as reach allows. */
function fishingSpot(s: GameState, t: Tuning, dock: number): number {
  const field = localField(s, dock, t.sea.fishReach);
  const options: number[] = [];
  for (const [c, d] of field) if (d >= Math.min(3, t.sea.fishReach) && d <= t.sea.fishReach) options.push(c);
  if (options.length === 0) for (const [c, d] of field) if (d >= 1) options.push(c);
  if (options.length === 0) return -1;
  return options[nextInt(s, options.length)];
}

/** Sailing distances over water from `from`, out to `reach` squares. */
function localField(s: GameState, from: number, reach: number): Map<number, number> {
  const seen = new Map<number, number>([[from, 0]]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i];
    const d = seen.get(c) as number;
    if (d >= reach) continue;
    for (let dir = 0; dir < 4; dir++) {
      const n = step(s, c, dir);
      if (n < 0 || s.terrain[n] !== Terrain.Water || seen.has(n)) continue;
      seen.set(n, d + 1);
      queue.push(n);
    }
  }
  return seen;
}

/** Sail one step along the shortest way over water to `goal`. False if there is none nearby. */
function steer(s: GameState, t: Tuning, u: Unit, goal: number, speed: number): boolean {
  const w = s.width;
  const here = cellOfPoint(s, u.x, u.y);
  if (here === goal || here < 0) {
    sail(s, t, u, (goal % w) + 0.5, ((goal / w) | 0) + 0.5, speed);
    return true;
  }
  const field = localField(s, goal, t.sea.fishReach + 4);
  const d = field.get(here);
  if (d === undefined) return false;
  let best = -1;
  let bestD = d;
  for (let dir = 0; dir < 4; dir++) {
    const n = step(s, here, dir);
    const nd = n >= 0 ? field.get(n) : undefined;
    if (nd !== undefined && nd < bestD) {
      bestD = nd;
      best = n;
    }
  }
  if (best < 0) return false;
  sail(s, t, u, (best % w) + 0.5, ((best / w) | 0) + 0.5, speed);
  return true;
}

/** Every finished Wharf keeps its fishing boats afloat, building a new one now and then. */
export function stepWharves(s: GameState, t: Tuning): void {
  let afloat: Map<number, number> | null = null;
  for (const c of s.military) {
    if (s.kind[c] !== Kind.Wharf || !isActive(s, c) || s.cutOff[c]) continue;
    if (!afloat) {
      afloat = new Map();
      for (const u of s.units) if (u.type === UnitType.FishingBoat && u.hp > 0) afloat.set(u.home, (afloat.get(u.home) ?? 0) + 1);
    }
    if ((afloat.get(c) ?? 0) >= t.sea.fishBoats) {
      s.timer[c] = 0;
      continue;
    }
    s.timer[c] += 1 / t.tickRate;
    if (s.timer[c] < t.sea.boatSeconds) continue;
    const dock = shoreWater(s, c);
    if (dock < 0) continue;
    s.timer[c] = 0;
    const colony = s.colonies[s.owner[c] - 1];
    const w = s.width;
    launch(s, colony.id, UnitType.FishingBoat, (dock % w) + 0.5, ((dock / w) | 0) + 0.5, unitMaxHp(t, colony, UnitType.FishingBoat), c);
    afloat.set(c, (afloat.get(c) ?? 0) + 1);
  }
}

/**
 * What a Fishery's boats bring in, in gold a second, on average since it was finished (counted
 * over at least a minute, so its first catch does not look like a fortune).
 */
export function catchPerSecond(s: GameState, t: Tuning, wharf: number): number {
  const entry = s.catches?.[wharf];
  if (!entry || entry[1] !== s.readyTick[wharf] || s.kind[wharf] !== Kind.Wharf) return 0;
  const seconds = Math.max(60, (s.tick - entry[1]) / t.tickRate);
  return entry[0] / seconds;
}

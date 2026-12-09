// Units: production, movement and fighting. Everything here is automatic (the GDD's "automated
// at the tactical level"); the player only chooses the colony-wide order (D12).
// The towers that shoot at units live in towers.ts.
//
// Every unit changes the battle in its own way, with a strength and a weakness:
//   Warrior   the mob: hits harder for every warrior fighting beside it
//   Shield    the escort: enemy towers shoot it first, and it shrugs off half of every tower shot;
//             it hits weakly
//   Hound     the raider: fast, bites only houses, and loots gold from every house it destroys;
//             useless in a fight
//   Archer    the defender: shoots enemy units from range and hits them hard; nearly harmless to
//             buildings
//   Spearman  the line-breaker: every few seconds (and whenever struck) hurls a spear that
//             pierces every building in a straight line; poor against other units
//   Knight    the hunter: spots enemy units from far off and rides them down, the first strike
//             after a gallop three times as hard; poor against buildings
//   Catapult  the artillery: lobs boulders at buildings from beyond crossbow range; never fights
//   Monk      the healer: never fights; heals the army around it
//   Sapper    the demolisher: runs at the enemy's squares and blows them up, itself included
//   Giant     the juggernaut: its stomp hits every enemy around it and crushes the squares too
//   Bearer    the standard bearer: never fights; every friend near its banner hits harder and
//             moves faster
//   Ram       the battering ram: armoured, smashes squares three times as hard; never fights units
//   Mage      fireballs that burst over a whole group of enemy units; fragile
//   Assassin  enemy towers only see it up close; fast and deadly
//   Gunship   flies; rakes enemy units with fire; never touches buildings

import { ECONOMY, isAttacking, isProducer, isTower, isWall, offGround, producedAt, SCIENCE, unitMaxHp, unitTuning, unlockTuning } from './catalog';
import { buildingTuning } from './economy';
import { damageCell, healthAt, isActive, maxHealthAt } from './health';
import { defaultMods } from './research';
import { nextInt } from './rng';
import { fireShell, FLIGHT_TICKS } from './shells';
import { raiseMountains } from './terrain';
import { wakeVolcano } from './disasters';
import { groundFor, orderCode, passableFor, solidFor, targetStands, terrainSpeed } from './nav';
import { buildBlocks, forEachNearby, type Blocks } from './spatial';
import { cellAt, cellOfPoint, deltaX, deltaY, dist, step as neighbour, wrapPoint } from './topo';
import { Kind, Terrain, TOWER_SIZE, UnitType, type Camp, type Colony, type ColonyNav, type GameState, type ShotStyle, type SimEvent, type Tuning, type Unit, type UnitTuning } from './types';
import { breaksThrough, canHaul, haulWaypoint } from './hauls';
import { campCentre, campGap, guardMaxHp, guardPost, hitCamp } from './camps';
import { campWater, shoreWater, stepBoat } from './sea';

/** D13: every finished army building keeps a fixed number of units alive, for free. */
export function stepProduction(s: GameState, t: Tuning): void {
  if (s.military.length === 0) return;
  const living = new Map<number, number>();
  for (const u of s.units) if (u.home >= 0) living.set(u.home, (living.get(u.home) ?? 0) + 1);

  // Finished Factories, by owner: army buildings near one raise their units faster.
  const factories = new Map<number, number[]>();
  for (const c of s.military) {
    if (s.kind[c] !== Kind.Factory || !isActive(s, c) || s.cutOff[c]) continue;
    const list = factories.get(s.owner[c]);
    if (list) list.push(c);
    else factories.set(s.owner[c], [c]);
  }
  const factory = unlockTuning(t, Kind.Factory);
  const w = s.width;
  for (const c of s.military) {
    const kind = s.kind[c];
    if (!isProducer(kind) || !isActive(s, c)) continue;
    const type = producedAt(s, c);
    const def = unitTuning(t, type);
    // D5: a barracks cut off from the tower raises nobody.
    if (s.cutOff[c]) continue;
    const colony = s.colonies[s.owner[c] - 1];
    const mods = colony.mods;
    const cap = def.cap + mods.armySize;
    if ((living.get(c) ?? 0) >= cap) {
      s.timer[c] = 0;
      continue;
    }
    let rate = 1;
    for (const f of factories.get(s.owner[c]) ?? []) {
      const reach = factory?.radius ?? 0;
      if (Math.abs(deltaX(s, c % w, f % w)) <= reach && Math.abs(deltaY(s, (c / w) | 0, (f / w) | 0)) <= reach) {
        rate = 1 + (factory?.boost ?? 0);
        break;
      }
    }
    s.timer[c] += rate / t.tickRate;
    if (s.timer[c] < def.spawnSeconds * mods.spawnTime) continue;
    // A warship is launched onto the water beside its yard.
    const dock = def.naval ? shoreWater(s, c) : c;
    if (dock < 0) continue;
    s.timer[c] = 0;
    const hp = unitMaxHp(t, colony, type);
    // Every field is set from the start, in the same order, so all units share one object
    // shape. (Adding fields later, unit by unit, makes every loop over units slower and slower.)
    s.units.push({
      id: s.nextUnitId++,
      owner: colony.id,
      type,
      x: (dock % s.width) + 0.5,
      y: ((dock / s.width) | 0) + 0.5,
      hp,
      home: c,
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
    });
    // A colony's first unit (and its first warship) needs its fields built.
    if (!colony.nav.home || (def.naval && !colony.nav.seaHome)) s.navDirty = true;
  }
}

/** How far (radians) a unit's heading can swing in one tick: nimble troops turn fast, machines slowly. */
function turnRate(t: Tuning, type: number): number {
  const def = unitTuning(t, type);
  if (def.mech || def.unstoppable) return 0.22;
  if (type === UnitType.Knight || type === UnitType.Elephant) return 0.3;
  if (type === UnitType.Hound || type === UnitType.Assassin || type === UnitType.Zombie) return 0.75;
  return 0.45;
}

/**
 * After a new order, each unit takes up to a second to notice it (some quicker than others), so
 * an army does not wheel round all at once.
 */
function orderLag(u: Unit): number {
  return (u.id * 37) % 11;
}

function isSlowed(s: GameState, u: Unit): boolean {
  return (u.slowUntil ?? 0) > s.tick;
}

/**
 * Move a unit toward a point, never leaving the map and never entering a cell it may not stand on.
 * If the straight step is blocked (a corner of water or of an enemy square), the unit slides
 * along whichever axis is free. Returns true only when the straight step itself was possible.
 */
function moveToward(s: GameState, t: Tuning, u: Unit, tx: number, ty: number, speed: number, push?: [number, number]): boolean {
  let dx = deltaX(s, u.x, tx);
  let dy = deltaY(s, u.y, ty);
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) return true;
  // Steering: the direction to the target, nudged away from crowding friends, and blended with
  // the current heading so units curve round corners instead of snapping between directions.
  let hx = dx / dist;
  let hy = dy / dist;
  if (push) {
    hx += push[0];
    hy += push[1];
  }
  let len = Math.hypot(hx, hy) || 1;
  hx /= len;
  hy /= len;
  // Turning takes time: the heading swings toward the wanted one at a limited rate (heavy
  // machines slowest), and a unit facing the wrong way slows down while it comes round.
  let pace = 1;
  const vx = u.vx ?? 0;
  const vy = u.vy ?? 0;
  if ((vx !== 0 || vy !== 0) && dist > 0.35) {
    const cos = Math.max(-1, Math.min(1, vx * hx + vy * hy));
    const turn = turnRate(t, u.type);
    if (cos < Math.cos(turn)) {
      // Rotate the old heading by `turn` toward the new one.
      const side = vx * hy - vy * hx >= 0 ? 1 : -1;
      const c = Math.cos(turn);
      const sn = Math.sin(turn) * side;
      hx = vx * c - vy * sn;
      hy = vx * sn + vy * c;
    }
    pace = 0.35 + 0.65 * Math.max(0, (cos + 1) / 2) ** 2;
    if (cos > 0.7) pace = 1;
  }
  len = Math.hypot(hx, hy) || 1;
  hx /= len;
  hy /= len;
  u.vx = hx;
  u.vy = hy;
  dx = hx * dist;
  dy = hy * dist;
  // Knights build up a charge while they move.
  u.charge = (u.charge ?? 0) + 1;
  const here = cellOfPoint(s, u.x, u.y);
  const mods = s.colonies[u.owner - 1]?.mods ?? DEAD_MODS;
  const ground = mods.roads > 0 ? 1 : terrainSpeed(s, t, here);
  // Frost Towers chill: a slowed unit moves at a fraction of its speed.
  const chill = isSlowed(s, u) ? (u.slowFactor ?? 1) : 1;
  const stepLength = Math.min(dist, (speed * pace * mods.unitSpeed * ground * chill) / t.tickRate);
  // The next position, looped back onto the map (or held inside its edges).
  const next = { x: u.x + (dx / dist) * stepLength, y: u.y + (dy / dist) * stepLength };
  wrapPoint(s, next);
  const nx = next.x;
  const ny = next.y;
  // A hauler caught on a city square (it grew under them) may still walk off it; a crew that
  // never breaks cities slips through them.
  const aim = u.drag ? cellOfPoint(s, tx, ty) : -1;
  const crossing = u.drag ? (here >= 0 && !passableFor(s, here, u.owner)) || (aim >= 0 && !passableFor(s, aim, u.owner) && !breaksThrough(s, u.owner)) : false;
  const open = (x: number, y: number) => {
    const there = cellOfPoint(s, x, y);
    // Haulers keep to the rope: they cross a city when their way leads through one (it avoids them if it can).
    return there === here || (there >= 0 && (crossing ? groundFor(s, there, u.owner) : passableFor(s, there, u.owner)));
  };
  if (Math.abs(dx) > 0.01) u.facing = dx > 0 ? 1 : -1;
  if (open(nx, ny)) {
    u.x = nx;
    u.y = ny;
    return true;
  }
  // Blocked diagonally: slide along the axis with more ground to cover first.
  const slideX = Math.abs(nx - u.x) > 1e-4 && open(nx, u.y);
  const slideY = Math.abs(ny - u.y) > 1e-4 && open(u.x, ny);
  if (slideX && (!slideY || Math.abs(dx) >= Math.abs(dy))) u.x = nx;
  else if (slideY) u.y = ny;
  return false;
}

/** Push away from friends standing too close, so a group spreads into a crowd instead of a queue. */
function separation(s: GameState, blocks: Blocks, u: Unit): [number, number] {
  const reach = 0.8;
  let px = 0;
  let py = 0;
  forEachNearby(blocks, u.x, u.y, reach, (o) => {
    if (o === u || o.owner !== u.owner || o.hp <= 0) return;
    const dx = deltaX(s, o.x, u.x);
    const dy = deltaY(s, o.y, u.y);
    const d = Math.hypot(dx, dy);
    if (d >= reach) return;
    if (d < 1e-4) {
      // Exactly on top of each other: split along a direction fixed by the unit's id.
      const a = (u.id * 2.399) % (Math.PI * 2);
      px += Math.cos(a) * 0.5;
      py += Math.sin(a) * 0.5;
      return;
    }
    const f = (reach - d) / reach;
    px += (dx / d) * f;
    py += (dy / d) * f;
  });
  // Assassins slip round enemy troops: every enemy soldier close by pushes them away, so they
  // skirt the fighting on their way to the money and science buildings.
  if (u.type === UnitType.Assassin) {
    const wide = ASSASSIN_EVADE;
    forEachNearby(blocks, u.x, u.y, wide, (o) => {
      if (o.owner === u.owner || o.hp <= 0) return;
      const dx = deltaX(s, o.x, u.x);
      const dy = deltaY(s, o.y, u.y);
      const d = Math.hypot(dx, dy);
      if (d >= wide || d < 1e-4) return;
      // Away from it a little, and mostly round it: sideways, on whichever side keeps the
      // assassin heading the way it was going.
      const f = (wide - d) / wide;
      const ax = dx / d;
      const ay = dy / d;
      let sx = -ay;
      let sy = ax;
      if ((u.vx ?? 1) * sx + (u.vy ?? 0) * sy < 0) {
        sx = -sx;
        sy = -sy;
      }
      px += ax * f * 0.8 + sx * f * 2;
      py += ay * f * 0.8 + sy * f * 2;
    });
  }
  return [px * 0.9, py * 0.9];
}

/** The nearest finished Decoy of the colony being attacked within its lure range, or -1. */
function decoyNear(s: GameState, t: Tuning, u: Unit, victim: number): number {
  const target = s.colonies[victim - 1];
  if (!target || target.counts[Kind.Decoy] === 0) return -1;
  const reach = unlockTuning(t, Kind.Decoy)?.lure ?? 0;
  const w = s.width;
  let best = -1;
  let bestD = reach;
  for (const c of s.military) {
    if (s.kind[c] !== Kind.Decoy || s.owner[c] !== victim) continue;
    const d = dist(s, u.x, u.y, (c % w) + 0.5, ((c / w) | 0) + 0.5);
    if (d <= bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

/** The back line snipers pick off first. */
const BACK_LINE: number[] = [UnitType.Monk, UnitType.Bearer, UnitType.Sapper, UnitType.Catapult, UnitType.Artillery, UnitType.Mage, UnitType.Engineer, UnitType.Sniper];

/** How far off an assassin keeps from enemy troops; it only fights what it cannot slip past. */
const ASSASSIN_EVADE = 3.5;

/** Is an enemy ground unit right on top of this one (close enough that there is no slipping away)? */
function cornered(s: GameState, blocks: Blocks, u: Unit): boolean {
  let close = false;
  forEachNearby(blocks, u.x, u.y, 1.1, (o) => {
    if (!close && o.owner !== u.owner && o.hp > 0 && dist(s, u.x, u.y, o.x, o.y) <= 1.1) close = true;
  });
  return close;
}

/** Can a unit walk in a straight line between two points? */
function clearLine(s: GameState, x0: number, y0: number, x1: number, y1: number, owner: number): boolean {
  const dx = deltaX(s, x0, x1);
  const dy = deltaY(s, y0, y1);
  const steps = Math.ceil(Math.hypot(dx, dy) / 0.25);
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const c = cellOfPoint(s, x0 + dx * k, y0 + dy * k);
    if (c < 0 || !passableFor(s, c, owner)) return false;
  }
  return true;
}

/** Is the straight line between two points free of water (and of stone, unless this colony has Roads)? Buildings don't count. */
function groundLine(s: GameState, x0: number, y0: number, x1: number, y1: number, owner: number): boolean {
  const roads = (s.colonies[owner - 1]?.mods.roads ?? 0) > 0;
  const dx = deltaX(s, x0, x1);
  const dy = deltaY(s, y0, y1);
  const steps = Math.ceil(Math.hypot(dx, dy) / 0.25);
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const c = cellOfPoint(s, x0 + dx * k, y0 + dy * k);
    if (c < 0) return false;
    const ground = s.terrain[c];
    if (ground === Terrain.Water || (ground === Terrain.Mountain && !roads)) return false;
  }
  return true;
}

// Scratch space for pathStep's search, reused between calls.
let seen = new Int32Array(0);
let seenStamp = 0;

/**
 * The first cell to step to on the shortest walk to `goal` (or to beside it, if it is a building),
 * round water, stone and other colonies' squares. -1 if it is more than `depth` steps away.
 */
function pathStep(s: GameState, u: Unit, start: number, goal: number, depth: number): number {
  if (seen.length !== s.kind.length) {
    seen = new Int32Array(s.kind.length);
    seenStamp = 0;
  }
  const stamp = ++seenStamp;
  seen[start] = stamp;
  let frontier = [start];
  let firsts = [-1];
  for (let d = 0; d < depth && frontier.length > 0; d++) {
    const next: number[] = [];
    const nextFirsts: number[] = [];
    for (let i = 0; i < frontier.length; i++) {
      const c = frontier[i];
      const first = firsts[i];
      for (let dir = 0; dir < 4; dir++) {
        const n = neighbour(s, c, dir);
        if (n < 0 || seen[n] === stamp) continue;
        seen[n] = stamp;
        const step = first < 0 ? n : first;
        if (n === goal) return first < 0 ? n : first;
        if (!passableFor(s, n, u.owner)) continue;
        next.push(n);
        nextFirsts.push(step);
      }
    }
    frontier = next;
    firsts = nextFirsts;
  }
  return -1;
}

/**
 * Walk towards a point: straight there if no water or stone is in the way, otherwise along the
 * shortest way round (if there is one close enough). Returns false if the unit could not move on.
 */
export function walkTo(s: GameState, t: Tuning, u: Unit, tx: number, ty: number, speed: number, push?: [number, number], depth = 14): boolean {
  if (groundLine(s, u.x, u.y, tx, ty, u.owner)) return moveToward(s, t, u, tx, ty, speed, push);
  const here = cellOfPoint(s, u.x, u.y);
  const goal = cellOfPoint(s, tx, ty);
  if (here < 0 || goal < 0) return false;
  // The way round is worked out again only every few ticks, or once its next step is reached.
  // (A target that has moved a square or two still counts as the same one.)
  const w0 = s.width;
  const sameGoal =
    u.pathGoal !== undefined &&
    Math.abs(deltaX(s, u.pathGoal % w0, goal % w0)) <= 2 &&
    Math.abs(deltaY(s, (u.pathGoal / w0) | 0, (goal / w0) | 0)) <= 2;
  let step: number;
  if (sameGoal && s.tick - (u.pathTick ?? -100) < 8 && u.pathStep !== here) {
    step = u.pathStep ?? -1;
  } else {
    step = pathStep(s, u, here, goal, depth);
    u.pathGoal = goal;
    u.pathStep = step;
    u.pathTick = s.tick;
  }
  if (step < 0) return false;
  const w = s.width;
  return moveToward(s, t, u, (step % w) + 0.5, ((step / w) | 0) + 0.5, speed, push);
}

/**
 * Look ahead along the flow field: follow it downhill (diagonals allowed) for a few cells, as far
 * as the unit can see in a straight line, and aim there. Units then cut corners and walk
 * diagonals instead of tracing the grid.
 */
function lookahead(s: GameState, field: Float32Array, start: number, u: Unit, steps: number): number {
  const w = s.width;
  let cur = start;
  let aim = start;
  for (let k = 0; k < steps; k++) {
    const x = cur % w;
    const y = (cur / w) | 0;
    let next = -1;
    let best = field[cur];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const n = cellAt(s, x + dx, y + dy);
        if (n < 0 || field[n] >= best || !passableFor(s, n, u.owner)) continue;
        // A diagonal step needs both of the squares it slips between to be open.
        if (dx !== 0 && dy !== 0 && (!passableFor(s, cellAt(s, x + dx, y), u.owner) || !passableFor(s, cellAt(s, x, y + dy), u.owner))) continue;
        best = field[n];
        next = n;
      }
    }
    if (next < 0) break;
    if (!clearLine(s, u.x, u.y, (next % w) + 0.5, ((next / w) | 0) + 0.5, u.owner)) break;
    aim = next;
    cur = next;
  }
  return aim;
}

/** How long a unit ignores chases after one was blocked. */
const CHASE_PAUSE_TICKS = 40;

/** Units that go out of their way to trample farms: the fighters, not the specialists. */
const FARM_WRECKERS: number[] = [UnitType.Warrior, UnitType.Shield, UnitType.Hound, UnitType.Spearman, UnitType.Knight, UnitType.Giant, UnitType.Tank];

/** A small fixed offset per unit, so a group spreads out inside a cell instead of stacking. */
function offsetX(u: Unit): number {
  return (((u.id * 37) % 7) - 3) / 10;
}

function offsetY(u: Unit): number {
  return (((u.id * 53) % 7) - 3) / 10;
}

/** Knights: a strike after a long enough gallop is multiplied. Every strike resets the charge. */
function strikeMultiplier(t: Tuning, u: Unit, def: UnitTuning): number {
  let mult = 1;
  if ((u.type === UnitType.Knight || u.type === UnitType.BoarRider) && (u.charge ?? 0) >= (def.chargeSeconds ?? Infinity) * t.tickRate) mult = def.chargeMultiplier ?? 1;
  // A bear fights harder once it is badly hurt.
  if (def.rage && u.hp < def.hp * 0.5) mult *= def.rage;
  u.charge = 0;
  return mult;
}

/** Distance from a point to a line segment. */
function segmentDistance(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy;
  const k = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len2));
  return Math.hypot(px - (x0 + k * dx), py - (y0 + k * dy));
}

/**
 * The nearest enemy square within range: towers that shoot first, then anything of `only` (if
 * given). With `kindOnly`, only squares of that kind count.
 */
function nearestEnemySquare(s: GameState, u: Unit, range: number, only: number, prefer: (kind: number) => boolean, kindOnly = -1): number {
  const r = Math.ceil(range);
  const cx = Math.floor(u.x);
  const cy = Math.floor(u.y);
  let best = -1;
  let bestScore = Infinity;
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      const c = cellAt(s, x, y);
      if (c < 0) continue;
      const owner = s.owner[c];
      if (owner === 0 || owner === u.owner || (only > 0 && owner !== only)) continue;
      if (kindOnly >= 0 && s.kind[c] !== kindOnly) continue;
      const d = Math.hypot(x + 0.5 - u.x, y + 0.5 - u.y);
      if (d > range) continue;
      const score = d - (prefer(s.kind[c]) ? 100 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
  }
  return best;
}

/**
 * Spearman: hurl his one spear in a straight line through every enemy square, up to its range. It is
 * made for buildings: it aims at the enemy's squares (towers first), carries on through
 * everything behind them, and only grazes the units it passes.
 * Returns false if there was nothing to throw at.
 */
function throwSpear(s: GameState, t: Tuning, u: Unit, def: UnitTuning, colony: Colony, blocks: Blocks, events: SimEvent[], squaresOnly: boolean): boolean {
  const range = def.spearRange ?? 0;
  const damage = (def.spearDamage ?? 0) * colony.mods.unitDamage;
  // Aim at the target colony's squares (any enemy's while holding), shooting towers first;
  // with no square in reach, at the nearest enemy unit.
  let ax = 0;
  let ay = 0;
  const c = nearestEnemySquare(s, u, range, colony.order, (k) => isAttacking(k) || k === Kind.Tower);
  if (c >= 0) {
    ax = u.x + deltaX(s, u.x, (c % s.width) + 0.5);
    ay = u.y + deltaY(s, u.y, ((c / s.width) | 0) + 0.5);
  } else if (squaresOnly) {
    return false;
  } else {
    let nearest = range;
    let aimed = false;
    forEachNearby(blocks, u.x, u.y, range, (o) => {
      if (o.owner === u.owner || o.hp <= 0) return;
      const d = dist(s, u.x, u.y, o.x, o.y);
      if (d <= nearest) {
        nearest = d;
        ax = u.x + deltaX(s, u.x, o.x);
        ay = u.y + deltaY(s, u.y, o.y);
        aimed = true;
      }
    });
    if (!aimed) return false;
  }
  const len = Math.hypot(ax - u.x, ay - u.y) || 1;
  const ex = u.x + ((ax - u.x) / len) * range;
  const ey = u.y + ((ay - u.y) / len) * range;

  const graze = damage * (def.spearVsUnits ?? 1);
  forEachNearby(blocks, (u.x + ex) / 2, (u.y + ey) / 2, range, (o) => {
    if (o.owner === u.owner || o.hp <= 0) return;
    // The target's position as seen from the thrower, the short way round.
    const ox = u.x + deltaX(s, u.x, o.x);
    const oy = u.y + deltaY(s, u.y, o.y);
    if (segmentDistance(ox, oy, u.x, u.y, ex, ey) <= 0.6) o.hp -= graze;
  });
  const struck = new Set<number>();
  for (let k = 0.5; k <= range; k += 0.25) {
    const c = cellOfPoint(s, u.x + ((ex - u.x) * k) / range, u.y + ((ey - u.y) * k) / range);
    if (c < 0) break;
    if (struck.has(c)) continue;
    struck.add(c);
    const owner = s.owner[c];
    // Only the colony it is marching on: a spear thrown in defence never wrecks a neighbour's town.
    if (owner !== 0 && owner !== u.owner && owner === colony.order) damageCell(s, t, c, damage * colony.mods.siege, events);
  }
  events.push({ type: 'shot', x0: u.x, y0: u.y, x1: ex, y1: ey, owner: u.owner, style: 'spear' });
  u.spent = true;
  u.facing = ex > u.x ? 1 : -1;
  return true;
}

/** Standard Bearer: is one of this unit's colony's banners close enough to inspire it? */
function underBanner(s: GameState, t: Tuning, blocks: Blocks, u: Unit): boolean {
  const aura = unitTuning(t, UnitType.Bearer).aura ?? 0;
  let found = false;
  forEachNearby(blocks, u.x, u.y, aura, (o) => {
    if (!found && o !== u && o.owner === u.owner && o.type === UnitType.Bearer && o.hp > 0 && dist(s, u.x, u.y, o.x, o.y) <= aura) found = true;
  });
  return found;
}

/** Warrior: every other warrior of the same colony fighting close by adds to its strikes. */
function rallyMultiplier(s: GameState, blocks: Blocks, u: Unit, def: UnitTuning): number {
  if (!def.rally) return 1;
  let friends = 0;
  forEachNearby(blocks, u.x, u.y, 2, (o) => {
    if (o !== u && o.owner === u.owner && o.type === u.type && o.hp > 0 && dist(s, u.x, u.y, o.x, o.y) <= 2) friends++;
  });
  return 1 + Math.min(def.rallyCap ?? Infinity, friends * def.rally);
}

/**
 * Damage a square, and report whether that destroyed a house (hounds loot those). Giants crush
 * every enemy square around the one they strike.
 */
function strikeSquare(s: GameState, t: Tuning, u: Unit, def: UnitTuning, colony: Colony, c: number, damage: number, events: SimEvent[]): void {
  // Towers shrug off part of an ordinary soldier's blow, until the late game: by then armies are
  // veterans with siege gear, and a long war must be able to end.
  if (isTower(s.kind[c]) && (def.siege ?? 1) < 2 && s.tick < t.ai.lateGameSeconds * t.tickRate) damage *= t.combat.towerHardness;
  const wasHouse = s.kind[c] === Kind.House;
  const victim = s.owner[c];
  // Thorn Walls cut whoever strikes them.
  if (s.kind[c] === Kind.Thorns) {
    u.hp -= unlockTuning(t, Kind.Thorns)?.thorns ?? 0;
    events.push({ type: 'thorns', x: u.x, y: u.y, owner: victim });
  }
  const x = (c % s.width) + 0.5;
  const y = ((c / s.width) | 0) + 0.5;
  // Only a blow struck up close counts as melee: the Center Tower shrugs off most fire from afar.
  const melee = !def.shoots;
  if (def.crush) {
    blastSquares(s, t, u.owner, x, y, def.splash ?? 1, damage, events, melee);
  } else {
    damageCell(s, t, c, damage, events, melee);
  }
  if (def.plunder && wasHouse && s.owner[c] !== victim) {
    const gold = def.plunder;
    colony.gold += gold;
    events.push({ type: 'loot', x, y, owner: u.owner, gold });
  }
}

/** Damage every enemy square within a radius of a point (catapult boulders, sapper charges). */
export function blastSquares(s: GameState, t: Tuning, owner: number, x: number, y: number, radius: number, damage: number, events: SimEvent[], melee = false): void {
  const r = Math.ceil(radius);
  for (let cy = Math.floor(y) - r; cy <= Math.floor(y) + r; cy++) {
    for (let cx = Math.floor(x) - r; cx <= Math.floor(x) + r; cx++) {
      const c = cellAt(s, cx, cy);
      if (c < 0) continue;
      const o = s.owner[c];
      if (o === 0 || o === owner) continue;
      const d = Math.hypot(cx + 0.5 - x, cy + 0.5 - y);
      if (d > radius) continue;
      // Full damage at the centre, half at the rim.
      damageCell(s, t, c, damage * (1 - (0.5 * d) / radius), events, melee);
    }
  }
}

export function stepUnits(s: GameState, t: Tuning, events: SimEvent[]): void {
  if (s.units.length === 0) return;
  const w = s.width;

  // Units are bucketed into coarse blocks so "who is near me" only looks at a few lists.
  const blocks = buildBlocks(s);

  // How many units are already working on each enemy square this tick. A square only needs
  // so many attackers; the rest of a group picks other squares instead of piling on.
  const claims = new Map<number, number>();
  const isFree = (c: number, damage: number) => (claims.get(c) ?? 0) < Math.max(1, Math.ceil(healthAt(s, c) / (damage * 5)));
  const claim = (c: number) => claims.set(c, (claims.get(c) ?? 0) + 1);

  // Intruders: enemy ground units on each colony's land or closing in on it (within
  // `defendMargin` squares). A colony on Hold sends its units after them.
  const intruders = new Map<number, Unit[]>();
  const margin = t.combat.defendMargin;
  for (const v of s.units) {
    if (v.hp <= 0 || offGround(t, v.type)) continue;
    // Barbarians at their camp are nobody's intruders; out on a raid they are.
    if (v.owner === 0 && v.camp !== undefined && v.camp >= 0 && !v.raid) continue;
    const vx = Math.floor(v.x);
    const vy = Math.floor(v.y);
    let marked = 0;
    for (let dy = -margin; dy <= margin; dy++) {
      for (let dx = -margin; dx <= margin; dx++) {
        const n = cellAt(s, vx + dx, vy + dy);
        if (n < 0) continue;
        const o = s.owner[n];
        if (o === 0 || o === v.owner || (marked & (1 << o)) !== 0) continue;
        marked |= 1 << o;
        const list = intruders.get(o);
        if (list) list.push(v);
        else intruders.set(o, [v]);
      }
    }
  }

  // A unit still out on an earlier order: its colony's order and paths are swapped to that target
  // while it moves, and put back before the next unit.
  let swapped: { colony: Colony; order: number; campOrder: number; nav: ColonyNav } | null = null;
  const unswap = () => {
    if (!swapped) return;
    // (Its own target may have fallen meanwhile.)
    swapped.colony.order = targetStands(s, swapped.order) ? swapped.order : 0;
    swapped.colony.campOrder = targetStands(s, -swapped.campOrder) ? swapped.campOrder : 0;
    swapped.colony.nav = swapped.nav;
    swapped = null;
  };

  for (const u of s.units) {
    unswap();
    if (u.hp <= 0) continue;
    const def = unitTuning(t, u.type);
    // A juggernaut shrugs off every stun, chill, daze and fright.
    if (def.unstoppable) {
      u.stunUntil = 0;
      u.slowUntil = 0;
      u.fleeUntil = 0;
    }
    // Stunned by a Tesla Coil or an EMP: it does nothing at all (an aircraft hangs in the air).
    if ((u.stunUntil ?? 0) > s.tick) continue;
    // A war elephant tramples every enemy it walks through.
    if (def.trample) {
      const hurtNow = def.trample / t.tickRate;
      forEachNearby(blocks, u.x, u.y, 0.9, (o) => {
        if (o.owner === u.owner || o.hp <= 0 || offGround(t, o.type) || dist(s, u.x, u.y, o.x, o.y) > 0.9) return;
        o.hp -= hurtNow * (unitTuning(t, o.type).armor ?? 1);
      });
    }
    // Terrified by a Dread Totem: it runs straight away from it until the fear passes.
    if ((u.fleeUntil ?? 0) > s.tick && u.owner !== 0 && !def.flies && !def.naval) {
      const ax = deltaX(s, u.fleeX ?? u.x, u.x);
      const ay = deltaY(s, u.fleeY ?? u.y, u.y);
      const len = Math.hypot(ax, ay) || 1;
      moveToward(s, t, u, u.x + (ax / len) * 3, u.y + (ay / len) * 3, def.speed, separation(s, blocks, u));
      if (u.cooldown > 0) u.cooldown--;
      continue;
    }
    // The dead belong to nobody, and go their own way.
    if (u.owner === 0) {
      if (u.camp !== undefined && u.camp >= 0) stepBarbarian(s, t, u, def, blocks, events);
      else stepZombie(s, t, u, def, blocks, events);
      continue;
    }
    const colony = s.colonies[u.owner - 1];
    const cooldownTicks = Math.round(def.cooldownSeconds * t.tickRate);

    // A Necromancer's skeletons guard the tower too, until they crumble.
    if (u.type === UnitType.Skeleton) {
      stepSkeleton(s, t, u, def, colony, blocks, events);
      continue;
    }
    // Champions answer to nobody's orders: they guard their Center Tower.
    if (u.home <= -2) {
      stepChampion(s, t, u, def, colony, cooldownTicks, blocks, events);
      continue;
    }

    // Sent somewhere, a unit sees it through: a later order (Hold too) only moves units that
    // were on Hold. Once its target falls it is free again.
    if (u.assign && !targetStands(s, u.assign)) u.assign = 0;
    const now = orderCode(colony);
    // A warship only takes on a camp it can shell from the water; otherwise it stays on Hold,
    // free for the next order, instead of waiting for good on a camp it will never reach.
    const shoreCamp = (code: number) => code >= 0 || !def.naval || campWater(s, s.camps[-code - 1]).length > 0;
    if ((u.assign ?? 0) < 0 && !shoreCamp(u.assign ?? 0)) u.assign = 0;
    // (A unit on a rope sees its load home first; while its colony hauls, a unit on Hold goes to the rope.)
    const roped = !!u.drag || ((colony.haul ?? 0) > 0 && canHaul(t, u));
    if (!u.assign && now !== 0 && shoreCamp(now) && !roped) u.assign = now;
    if (u.assign && u.assign !== now) {
      const held = colony.nav.held?.get(u.assign);
      if (!held) s.navDirty = true;
      swapped = { colony, order: colony.order, campOrder: colony.campOrder, nav: colony.nav };
      colony.order = u.assign > 0 ? u.assign : 0;
      colony.campOrder = u.assign < 0 ? -u.assign : 0;
      colony.nav = held ?? { tower: null, raid: null, home: swapped.nav.home, seaHome: swapped.nav.seaHome };
    }

    // Boats keep to the water (sea.ts).
    if (def.naval) {
      stepBoat(s, t, u, def, colony, cooldownTicks, blocks, events);
      continue;
    }

    // Aircraft fly straight over everything and are not part of the ground battle.
    if (def.flies) {
      if (u.cooldown > 0) u.cooldown--;
      if (u.type === UnitType.Gunship || u.type === UnitType.Dragon || u.type === UnitType.SkyFortress) stepGunship(s, t, u, def, colony, cooldownTicks, blocks, intruders.get(u.owner) ?? [], events);
      else stepBomber(s, t, u, def, colony, cooldownTicks, events);
      continue;
    }

    // Spearman: he carries one spear. Struck since last tick, he hurls it; on the attack he
    // hurls it at the first of the enemy's buildings in reach, carving a line through them.
    // After that he fights on bare-handed.
    if (u.type === UnitType.Spearman) {
      if (!u.spent) {
        const struck = u.lastHp !== undefined && u.hp < u.lastHp;
        if (struck) throwSpear(s, t, u, def, colony, blocks, events, false);
        else if (colony.order > 0) throwSpear(s, t, u, def, colony, blocks, events, true);
      }
      u.lastHp = u.hp;
    }
    // A chilled unit also strikes at half speed: its cooldown runs down every other tick.
    if (u.cooldown > 0 && !(isSlowed(s, u) && s.tick % 2 === 1)) u.cooldown--;

    // (Only colonies that have a Banner Hall can have a banner nearby: skip the search otherwise.)
    const banner = u.type !== UnitType.Bearer && colony.counts[Kind.BannerHall] > 0 && underBanner(s, t, blocks, u);
    u.inspired = banner;
    const bearer = unitTuning(t, UnitType.Bearer);
    const baseDamage = def.damage * colony.mods.unitDamage * rallyMultiplier(s, blocks, u, def) * (banner ? 1 + (bearer.auraDamage ?? 0) : 1);
    const speed = def.speed * (banner ? 1 + (bearer.auraSpeed ?? 0) : 1);
    const siege = (def.siege ?? 1) * colony.mods.siege;
    const vsUnits = def.vsUnits ?? 1;
    const cx = Math.floor(u.x);
    const cy = Math.floor(u.y);
    const cell = cy * w + cx;

    // Monk: heal the army around it. It never fights.
    if (u.type === UnitType.Monk && u.cooldown === 0) {
      let healed = 0;
      forEachNearby(blocks, u.x, u.y, def.range ?? 0, (o) => {
        if (o.owner !== u.owner || dist(s, u.x, u.y, o.x, o.y) > (def.range ?? 0)) return;
        const full = unitMaxHp(t, colony, o.type);
        if (o.hp < full) {
          const before = o.hp;
          o.hp = Math.min(full, o.hp + (def.heal ?? 0));
          healed += o.hp - before;
        }
      });
      if (healed > 0) {
        events.push({ type: 'blast', x: u.x, y: u.y, radius: def.range ?? 0, style: 'heal' });
        events.push({ type: 'mend', x: u.x, y: u.y, amount: healed, owner: u.owner });
      }
      u.cooldown = cooldownTicks;
    }

    // Engineer: mends the colony's damaged squares around it, and its machines (tanks, rams,
    // artillery and the like).
    if (u.type === UnitType.Engineer && u.cooldown === 0) {
      const reach = def.range ?? 0;
      const amount = def.heal ?? 0;
      let mended = 0;
      const r = Math.ceil(reach);
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const c = cellAt(s, cx + dx, cy + dy);
          if (c < 0 || s.owner[c] !== u.owner || s.kind[c] === Kind.Tower || s.tick < s.readyTick[c]) continue;
          if (Math.hypot(dx, dy) > reach) continue;
          const full = maxHealthAt(s, t, c);
          if (s.hp[c] < full) {
            mended += Math.min(amount, full - s.hp[c]);
            s.hp[c] = Math.min(full, s.hp[c] + amount);
          }
        }
      }
      forEachNearby(blocks, u.x, u.y, reach, (o) => {
        if (o.owner !== u.owner || o.hp <= 0 || !unitTuning(t, o.type).mech || dist(s, u.x, u.y, o.x, o.y) > reach) return;
        const full = unitMaxHp(t, colony, o.type);
        if (o.hp < full) {
          mended += Math.min(amount, full - o.hp);
          o.hp = Math.min(full, o.hp + amount);
        }
      });
      if (mended > 0) events.push({ type: 'mend', x: u.x, y: u.y, amount: mended, owner: u.owner });
      u.cooldown = cooldownTicks;
    }

    // 1. Any enemy unit close by takes priority over the order. Catapults, monks and sappers
    // have other work: they ignore enemy units and carry on. So do hounds on a raid: they dodge
    // fights and go for the houses.
    const fights =
      u.type !== UnitType.Catapult &&
      u.type !== UnitType.Artillery &&
      u.type !== UnitType.Monk &&
      u.type !== UnitType.Sapper &&
      u.type !== UnitType.Bearer &&
      !def.noFight &&
      !(u.type === UnitType.Hound && colony.order > 0) &&
      // On the attack an assassin only fights an enemy that has caught up with it.
      !(u.type === UnitType.Assassin && colony.order > 0 && !cornered(s, blocks, u));
    if (fights) {
      let foe: Unit | null = null;
      // Units on Hold are defenders: they notice intruders from further away. Archers see as far
      // as they shoot; knights hunt from further still.
      // Anyone shooting at it from further off (a camp's archers, say) is answered too.
      const notice = Math.max(colony.order > 0 ? t.combat.aggroRange : t.combat.holdAggroRange, def.range ?? 0, def.hunt ?? 0);
      // Only anti-air troops (Archers, the Ranger) can hit aircraft; the rest leave them to towers.
      const skyShot = def.antiAir === true;
      let foeDist = Infinity;
      forEachNearby(
        blocks,
        u.x,
        u.y,
        Math.max(notice, 7),
        (other) => {
          if (other.owner === u.owner || other.hp <= 0) return;
          // Haulers keep their hands on the rope, except to fight a rival's crew for the same load.
          if (u.drag && other.drag !== u.drag) return;
          // Anti-air troops shoot down aircraft in range too (boats stay out of the land fight).
          const above = offGround(t, other.type);
          if (above && !(skyShot && unitTuning(t, other.type).flies)) return;
          const d = dist(s, u.x, u.y, other.x, other.y);
          if (above && d > (def.range ?? 0)) return;
          if (d >= foeDist) return;
          if (d > notice) {
            const theirs = Math.max(unitTuning(t, other.type).range ?? 0, other.owner === 0 ? 5 : 0);
            if (d > theirs + 0.5) return;
          }
          foeDist = d;
          foe = other;
        },
        u.owner,
      );
      // Snipers pick off the back line first (healers, banners, siege crews) if any is in range.
      if (u.type === UnitType.Sniper && !u.drag) {
        let mark: Unit | null = null;
        let markD = def.range ?? 0;
        forEachNearby(blocks, u.x, u.y, markD, (o) => {
          if (o.owner === u.owner || o.hp <= 0 || !BACK_LINE.includes(o.type) || offGround(t, o.type)) return;
          const d = dist(s, u.x, u.y, o.x, o.y);
          if (d <= markD) {
            markD = d;
            mark = o;
          }
        });
        const marked = mark as Unit | null;
        if (marked) {
          foe = marked;
          foeDist = markD;
        }
      }
      // (The closure above hides the assignment from the type checker.)
      const enemy = foe as Unit | null;
      if (enemy) {
        const reach = def.shoots ? (def.range ?? 0) : t.combat.meleeRange;
        if (foeDist <= reach) {
          if (u.cooldown === 0) {
            const foeDef = unitTuning(t, enemy.type);
            // Musketeers pierce armour, and hit heavy units (full health of 60 or more) far harder.
            const heavy = def.antiHeavy && unitMaxHp(t, s.colonies[enemy.owner - 1], enemy.type) >= 60 ? def.antiHeavy : 1;
            const armor = def.antiHeavy ? 1 : (foeDef.armor ?? 1);
            const damage = baseDamage * strikeMultiplier(t, u, def) * vsUnits * heavy * armor;
            if (u.type === UnitType.Dreadnought) {
              // Each turret shells a target of its own: the foe first, then the nearest others.
              const marks: Unit[] = [enemy];
              const reachD = def.range ?? 0;
              const others: Array<[number, Unit]> = [];
              forEachNearby(blocks, u.x, u.y, reachD, (o) => {
                if (o === enemy || o.owner === u.owner || o.hp <= 0 || offGround(t, o.type)) return;
                const d = dist(s, u.x, u.y, o.x, o.y);
                if (d <= reachD) others.push([d, o]);
              });
              others.sort((a, b) => a[0] - b[0]);
              for (const [, o] of others) {
                if (marks.length >= (def.turrets ?? 1)) break;
                marks.push(o);
              }
              for (const m of marks) {
                fireShell(s, { owner: u.owner, x0: u.x, y0: u.y - 0.6, x: m.x, y: m.y, radius: def.splash ?? 1, units: baseDamage * vsUnits, shot: 'cannon', blast: 'cannon' }, events);
              }
            } else if (u.type === UnitType.Tank) {
              // A tank shell bursts where it lands: everyone near is hit (through their own armour).
              fireShell(
                s,
                { owner: u.owner, x0: u.x, y0: u.y, x: enemy.x, y: enemy.y, radius: def.splash ?? 1, units: baseDamage * vsUnits, shot: 'cannon', blast: 'cannon' },
                events,
              );
            } else if (u.type === UnitType.Giant || u.type === UnitType.Titan) {
              // Stomp: everyone around the giant feels it, and so do the squares it stands among.
              forEachNearby(blocks, u.x, u.y, def.splash ?? 1, (o) => {
                if (o.owner !== u.owner && dist(s, u.x, u.y, o.x, o.y) <= (def.splash ?? 1)) o.hp -= damage;
              });
              // (A rival that never attacks never crushes anyone's city either, even fighting beside it.)
              if (def.crush && breaksThrough(s, u.owner)) blastSquares(s, t, u.owner, u.x, u.y, def.splash ?? 1, baseDamage * siege * 0.5, events, true);
              events.push({ type: 'blast', x: u.x, y: u.y, radius: def.splash ?? 1, style: 'cannon' });
            } else if (u.type === UnitType.Mage) {
              // A fireball bursts over the whole group around its target, when it gets there.
              fireShell(
                s,
                { owner: u.owner, x0: u.x, y0: u.y, x: enemy.x, y: enemy.y, radius: def.splash ?? 1, units: damage / armor, target: enemy.id, falloff: 0.7, air: foeDef.flies === true, shot: 'magic', blast: 'magic' },
                events,
              );
            } else if (u.type === UnitType.BogLurker) {
              // A gob of bog-slime that splashes over everyone round its target.
              fireShell(
                s,
                { owner: u.owner, x0: u.x, y0: u.y, x: enemy.x, y: enemy.y, radius: def.splash ?? 1, units: damage / armor, target: enemy.id, falloff: 0.6, air: foeDef.flies === true, shot: 'hex', blast: 'hex' },
                events,
              );
            } else if (u.type === UnitType.Flamer || def.flamer) {
              // A gout of flame over the target and everyone huddled round it.
              const splash = def.splash ?? 1;
              forEachNearby(blocks, enemy.x, enemy.y, splash, (o) => {
                if (o.owner === u.owner || o.hp <= 0 || offGround(t, o.type) || dist(s, enemy.x, enemy.y, o.x, o.y) > splash) return;
                o.hp -= (damage / armor) * (unitTuning(t, o.type).armor ?? 1);
              });
              events.push({ type: 'shot', x0: u.x, y0: u.y, x1: enemy.x, y1: enemy.y, owner: u.owner, style: 'flame' });
              events.push({ type: 'blast', x: enemy.x, y: enemy.y, radius: splash, style: 'fire' });
            } else if (u.type === UnitType.Sniper) {
              enemy.hp -= damage;
              events.push({ type: 'shot', x0: u.x, y0: u.y, x1: enemy.x, y1: enemy.y, owner: u.owner, style: 'sniper' });
            } else if (u.type === UnitType.Rocketeer) {
              // A rocket: lands a moment later and wrecks whatever heavy thing it was fired at.
              fireShell(
                s,
                { owner: u.owner, x0: u.x, y0: u.y, x: enemy.x, y: enemy.y, radius: def.splash ?? 0.8, units: damage, pierce: true, target: enemy.id, falloff: 0.4, air: foeDef.flies === true, shot: 'rocket', blast: 'cannon' },
                events,
              );
            } else if (u.type !== UnitType.Tank && u.type !== UnitType.Dreadnought) {
              enemy.hp -= damage;
            }
            if (!def.shoots) {
              events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: enemy.x, ty: enemy.y, owner: u.owner, heavy: damage > def.damage * 1.5 || u.type === UnitType.Giant });
            }
            // A yeti's blow chills: the foe slows for a couple of seconds.
            if (def.chill && !foeDef.unstoppable) {
              enemy.slowFactor = Math.min((enemy.slowUntil ?? 0) > s.tick ? (enemy.slowFactor ?? 1) : 1, def.chill);
              enemy.slowUntil = s.tick + 2 * t.tickRate;
            }
            if (u.type === UnitType.Archer || u.type === UnitType.CamelArcher) events.push({ type: 'shot', x0: u.x, y0: u.y, x1: enemy.x, y1: enemy.y, owner: u.owner, style: 'arrow' });
            if (u.type === UnitType.Musketeer) events.push({ type: 'shot', x0: u.x, y0: u.y, x1: enemy.x, y1: enemy.y, owner: u.owner, style: 'bolt' });
            u.cooldown = cooldownTicks;
          }
          const toward = deltaX(s, u.x, enemy.x);
          if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
          continue;
        }
        // Chase it, unless a chase was blocked a moment ago. If water or an enemy square is in
        // the way, give up for a few seconds and carry on with the order: otherwise two units
        // on opposite sides of a lake would press against its edge forever.
        // A foe across a river is followed the short way round, or not at all.
        if (s.tick >= (u.noChaseUntil ?? 0)) {
          if (walkTo(s, t, u, enemy.x, enemy.y, speed, separation(s, blocks, u), 10)) continue;
          u.noChaseUntil = s.tick + CHASE_PAUSE_TICKS;
        }
      }
      // Defend the land. On Hold, any intruder on or beside our squares, within reach, is hunted
      // down. Whatever the order, a unit still on home ground turns on intruders close by.
      const guarding = colony.order === 0 || s.owner[cell] === u.owner;
      if (!enemy && guarding && !u.drag && s.tick >= (u.noChaseUntil ?? 0)) {
        let target: Unit | null = null;
        let nearest = colony.order === 0 && colony.campOrder === 0 ? t.combat.defendRange : t.combat.guardRange;
        for (const v of intruders.get(u.owner) ?? []) {
          if (v.hp <= 0) continue;
          const d = dist(s, u.x, u.y, v.x, v.y);
          if (d < nearest) {
            nearest = d;
            target = v;
          }
        }
        if (target) {
          if (walkTo(s, t, u, target.x, target.y, speed, separation(s, blocks, u), 18)) continue;
          u.noChaseUntil = s.tick + CHASE_PAUSE_TICKS;
        }
      }
    }

    // A fresh order: each unit takes a moment to notice it, so the army does not wheel as one.
    const since = s.tick - (colony.orderTick ?? -1000);
    if (since >= 0 && since < orderLag(u)) continue;

    // On a rope: walk to the landmark being hauled and pull it along.
    // A rival's city in the way (of the hauler, or of the load) is not walked through: broken.
    if (u.drag) {
      const way = haulWaypoint(s, u);
      if (!way) u.drag = 0;
      else {
        const breach = way[2];
        if (breach >= 0 && dist(s, u.x, u.y, way[0], way[1]) <= 1.3 + (def.shoots ? (def.range ?? 0) : 0)) {
          if (u.cooldown === 0) {
            const mult = strikeMultiplier(t, u, def);
            strikeSquare(s, t, u, def, colony, breach, baseDamage * siege * mult, events);
            events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: way[0], ty: way[1], owner: u.owner, heavy: mult > 1 });
            u.cooldown = cooldownTicks;
          }
          const toward = deltaX(s, u.x, way[0]);
          if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
          continue;
        }
        if (dist(s, u.x, u.y, way[0], way[1]) > 0.2) moveToward(s, t, u, way[0], way[1], speed, separation(s, blocks, u));
        continue;
      }
    }

    // 2. Otherwise follow the colony's order.
    const attacking = colony.order > 0;
    if (!attacking) u.laneFor = 0;

    // Healers and standard bearers keep with the army: monks go to whoever is hurt most,
    // bearers to the thick of it. They never lead the way.
    // Engineers at home go to whatever of theirs is most damaged.
    if (u.type === UnitType.Engineer && !attacking && repairMove(s, t, u, blocks, speed)) continue;
    if ((u.type === UnitType.Monk || u.type === UnitType.Bearer || u.type === UnitType.Engineer) && supportMove(s, t, u, colony, blocks, speed, (intruders.get(u.owner)?.length ?? 0) > 0)) continue;

    // Sent against a barbarian camp: march there and break its stockade.
    if (!attacking && colony.campOrder > 0 && campMove(s, t, u, def, colony, cooldownTicks, blocks, speed, baseDamage * siege, events)) continue;

    // Catapult: anything of the target colony within range gets a boulder, shooting towers first.
    // Artillery outranges every tower and shells nothing but towers.
    // Rocket troopers, with no enemy unit about, put rockets into the nearest building, towers first.
    if ((u.type === UnitType.Catapult || u.type === UnitType.Artillery || u.type === UnitType.Rocketeer) && attacking) {
      let c = nearestEnemySquare(s, u, def.range ?? 0, colony.order, (k) => isAttacking(k) || k === Kind.Tower);
      if (c >= 0 && def.towersOnly && !(isAttacking(s.kind[c]) || s.kind[c] === Kind.Tower)) c = -1;
      if (c >= 0) {
        if (u.cooldown === 0) {
          const tx = u.x + deltaX(s, u.x, (c % w) + 0.5);
          const ty = u.y + deltaY(s, u.y, ((c / w) | 0) + 0.5);
          // The boulder (or shell) smashes the squares where it lands, a moment later.
          const shot = u.type === UnitType.Artillery ? 'cannon' : u.type === UnitType.Rocketeer ? 'rocket' : 'rock';
          fireShell(s, { owner: u.owner, x0: u.x, y0: u.y, x: tx, y: ty, radius: def.splash ?? 1, squares: baseDamage * siege, shot, blast: 'cannon' }, events);
          u.cooldown = cooldownTicks;
          u.facing = tx > u.x ? 1 : -1;
        }
        continue;
      }
    }

    // Farms are fragile and feed the enemy: on the attack, fighters go a little out of their way
    // to trample any farm of the target close by. A farm they cannot reach is given up for a while.
    if (attacking && FARM_WRECKERS.includes(u.type) && s.tick >= (u.noChaseUntil ?? 0)) {
      const farm = nearestEnemySquare(s, u, t.combat.farmDetour, colony.order, () => false, Kind.Farm);
      if (farm >= 0) {
        const fx = farm % w;
        const fy = (farm / w) | 0;
        const touching = Math.abs(deltaX(s, cx, fx)) <= 1 && Math.abs(deltaY(s, cy, fy)) <= 1;
        if (touching) {
          claim(farm);
          if (u.cooldown === 0) {
            strikeSquare(s, t, u, def, colony, farm, baseDamage * siege, events);
            events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: fx + 0.5, ty: fy + 0.5, owner: u.owner, heavy: false });
            u.cooldown = cooldownTicks;
          }
          const toward = deltaX(s, u.x, fx + 0.5);
          if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
          continue;
        }
        if (walkTo(s, t, u, fx + 0.5, fy + 0.5, speed, separation(s, blocks, u), 10)) continue;
        u.noChaseUntil = s.tick + CHASE_PAUSE_TICKS;
      }
    }

    // Some units go for one kind of building before anything else: sappers for walls, rams for
    // towers, assassins for money and science, knights for the army buildings that raise defenders.
    // A Decoy of the enemy close by draws every fighter (but not the siege engines) to it first.
    const lure = attacking && !def.noFight && u.type !== UnitType.Catapult && u.type !== UnitType.Artillery ? decoyNear(s, t, u, colony.order) : -1;
    if (attacking && (def.goal || lure >= 0) && s.tick >= (u.noChaseUntil ?? 0)) {
      const goal = lure >= 0 ? lure : goalSquare(s, u, colony.order, def.goal!);
      if (goal >= 0) {
        const gx = goal % w;
        const gy = (goal / w) | 0;
        const ddx = deltaX(s, cx, gx);
        const ddy = deltaY(s, cy, gy);
        if (Math.abs(ddx) + Math.abs(ddy) <= 1) {
          claim(goal);
          if (u.type === UnitType.Sapper) {
            detonate(s, t, u, def, goal, baseDamage * siege, blocks, events);
            continue;
          }
          if (u.cooldown === 0) {
            const mult = strikeMultiplier(t, u, def);
            strikeSquare(s, t, u, def, colony, goal, baseDamage * siege * mult, events);
            events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: gx + 0.5, ty: gy + 0.5, owner: u.owner, heavy: mult > 1 || u.type === UnitType.Ram });
            u.cooldown = cooldownTicks;
          }
          if (Math.abs(ddx) > 0) u.facing = ddx > 0 ? 1 : -1;
          continue;
        }
        // Water or stone between: go round it if the way round is short, else follow the usual
        // path for a while. Only buildings between: walk on, and break through them if blocked.
        const overLand = groundLine(s, u.x, u.y, gx + 0.5, gy + 0.5, u.owner);
        if (!overLand) {
          if (walkTo(s, t, u, gx + 0.5, gy + 0.5, speed, separation(s, blocks, u), 14)) continue;
          u.noChaseUntil = s.tick + CHASE_PAUSE_TICKS;
        } else if (moveToward(s, t, u, gx + 0.5, gy + 0.5, speed, separation(s, blocks, u))) continue;
        const dir = Math.abs(ddx) >= Math.abs(ddy) ? (ddx > 0 ? 1 : 3) : ddy > 0 ? 2 : 0;
        const wall = overLand ? neighbour(s, cell, dir) : -1;
        if (wall >= 0 && solidFor(s, wall, u.owner)) {
          claim(wall);
          if (u.type === UnitType.Sapper) {
            detonate(s, t, u, def, wall, baseDamage * siege, blocks, events);
            continue;
          }
          if (u.cooldown === 0) {
            strikeSquare(s, t, u, def, colony, wall, baseDamage * siege, events);
            events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: (wall % w) + 0.5, ty: ((wall / w) | 0) + 0.5, owner: u.owner, heavy: false });
            u.cooldown = cooldownTicks;
          }
          continue;
        }
        // No way through from here: follow the usual path for a while.
        u.noChaseUntil = s.tick + CHASE_PAUSE_TICKS;
      }
    }

    // Lanes: an attacking army does not march in single file. Each unit takes one of five
    // approaches, out to the left or right of the straight line to the target, and only joins
    // the common path once past its turning point (or once it is blocked there for a while).
    if (attacking && u.type !== UnitType.Hound && u.type !== UnitType.Sapper && u.type !== UnitType.Monk && u.type !== UnitType.Bearer) {
      if (u.laneFor !== colony.order) assignLane(s, u, s.colonies[colony.order - 1]);
      if (u.laneX !== undefined && u.laneX >= 0) {
        const lx = u.laneX;
        const ly = u.laneY ?? 0;
        // Every second, check the way there is still clear of water and stone (the crowd may have
        // pushed the unit round a lake): if not, the lane is given up for the common path.
        if (dist(s, u.x, u.y, lx, ly) < 1.5) {
          u.laneX = -1;
        } else if ((s.tick + u.id) % 10 === 0 && !groundLine(s, u.x, u.y, lx, ly, u.owner)) {
          u.laneX = -1;
        } else if (moveToward(s, t, u, lx, ly, speed, separation(s, blocks, u))) {
          continue;
        } else {
          // Blocked ticks add up over the whole lane, so sliding along a bank cannot go on forever.
          u.laneStuck = (u.laneStuck ?? 0) + 1;
          if (u.laneStuck > 20) u.laneX = -1;
          else continue;
        }
      }
    }

    // At the city's edge, spread along it: each unit takes the nearest square of the target
    // within reach that still needs hands, instead of queueing at one breach.
    if (attacking && !def.noFight && u.type !== UnitType.Hound && u.type !== UnitType.Sapper && u.type !== UnitType.Catapult && u.type !== UnitType.Artillery && u.type !== UnitType.Monk && u.type !== UnitType.Bearer) {
      let edge = -1;
      let edgeD = 3.2;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const c = cellAt(s, cx + dx, cy + dy);
          if (c < 0 || s.owner[c] !== colony.order || !isFree(c, baseDamage)) continue;
          const d = Math.hypot(cx + dx + 0.5 - u.x, cy + dy + 0.5 - u.y);
          if (d < edgeD && groundLine(s, u.x, u.y, cx + dx + 0.5, cy + dy + 0.5, u.owner)) {
            edgeD = d;
            edge = c;
          }
        }
      }
      if (edge >= 0) {
        const ex = edge % w;
        const ey = (edge / w) | 0;
        if (Math.abs(deltaX(s, cx, ex)) + Math.abs(deltaY(s, cy, ey)) <= 1) {
          claim(edge);
          if (u.cooldown === 0) {
            const mult = strikeMultiplier(t, u, def);
            strikeSquare(s, t, u, def, colony, edge, baseDamage * siege * mult, events);
            events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: ex + 0.5, ty: ey + 0.5, owner: u.owner, heavy: mult > 1 || u.type === UnitType.Giant });
            u.cooldown = cooldownTicks;
          }
          const toward = deltaX(s, u.x, ex + 0.5);
          if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
          continue;
        }
        if (moveToward(s, t, u, ex + 0.5, ey + 0.5, speed, separation(s, blocks, u))) continue;
      }
    }

    const field = attacking
      ? u.type === UnitType.Hound && colony.nav.raid
        ? colony.nav.raid
        : u.type === UnitType.Sapper && colony.nav.rock
          ? colony.nav.rock
          : colony.nav.tower
      : colony.nav.home;
    // Somewhere the way home does not reach (yet): make for the tower directly, never stand frozen.
    const here = field ? field[cell] : Infinity;
    if (!field || here === Infinity) {
      if (!attacking && colony.alive) {
        const tx = (colony.tower % w) + 1;
        const ty = ((colony.tower / w) | 0) + 1;
        if (dist(s, u.x, u.y, tx, ty) > 3) walkTo(s, t, u, tx, ty, speed, separation(s, blocks, u), 24);
      }
      continue;
    }
    // On Hold, a unit that has reached its barracks stays put, drifting apart from its friends.
    if (!attacking && here < 1.5 / def.speed) {
      const [px, py] = separation(s, blocks, u);
      const nx = u.x + px * 0.04;
      const ny = u.y + py * 0.04;
      const there = { x: nx, y: ny };
      wrapPoint(s, there);
      const c = cellOfPoint(s, there.x, there.y);
      if (c >= 0 && passableFor(s, c, u.owner)) {
        u.x = there.x;
        u.y = there.y;
      }
      continue;
    }

    let best = -1;
    let bestTime = here;
    for (let dir = 0; dir < 4; dir++) {
      const n = neighbour(s, cell, dir);
      if (n < 0) continue;
      // Units on Hold never start a fight with a building.
      if (!attacking && !passableFor(s, n, u.owner)) continue;
      if (field[n] < bestTime) {
        bestTime = field[n];
        best = n;
      }
    }
    if (best < 0) continue;

    // Sapper: the moment it reaches the enemy's squares, it lights the fuse.
    if (u.type === UnitType.Sapper) {
      const touching = [0, 1, 2, 3].map((d) => neighbour(s, cell, d)).find((n) => n >= 0 && s.owner[n] === colony.order);
      // A mountain in the way: blast it into open ground.
      if (attacking && touching === undefined && s.terrain[best] === Terrain.Mountain && colony.mods.roads <= 0) {
        const radius = def.splash ?? 1;
        const bx = (best % w) + 0.5;
        const by = ((best / w) | 0) + 0.5;
        for (let dy = -Math.ceil(radius); dy <= Math.ceil(radius); dy++) {
          for (let dx = -Math.ceil(radius); dx <= Math.ceil(radius); dx++) {
            const c = cellAt(s, Math.floor(bx) + dx, Math.floor(by) + dy);
            if (c < 0 || s.terrain[c] !== Terrain.Mountain || Math.hypot(dx, dy) > radius) continue;
            s.terrain[c] = Terrain.Grass;
            events.push({ type: 'terrain', cell: c });
          }
        }
        s.navDirty = true;
        events.push({ type: 'blast', x: bx, y: by, radius, style: 'cannon' });
        u.hp = 0;
        continue;
      }
      const at = touching ?? (solidFor(s, best, u.owner) ? best : -1);
      if (attacking && at >= 0) {
        // The charge goes off against the square it reached.
        const radius = def.splash ?? 1;
        const bx = (at % w) + 0.5;
        const by = ((at / w) | 0) + 0.5;
        blastSquares(s, t, u.owner, bx, by, radius, baseDamage * siege, events, true);
        forEachNearby(blocks, bx, by, radius, (o) => {
          if (o.owner !== u.owner && dist(s, bx, by, o.x, o.y) <= radius) o.hp -= baseDamage / 3;
        });
        events.push({ type: 'blast', x: bx, y: by, radius, style: 'cannon' });
        u.hp = 0;
        continue;
      }
    }
    // Catapults, monks and standard bearers never break squares themselves: they wait for the way to open.
    if ((u.type === UnitType.Catapult || u.type === UnitType.Artillery || u.type === UnitType.Monk || u.type === UnitType.Bearer || u.type === UnitType.Engineer) && solidFor(s, best, u.owner)) continue;

    // Hounds are raiders (D14): the raid field marks the houses worth raiding with time 0.
    // A hound attacks any such house beside it that still needs attackers, wherever it stands.
    const raiding = attacking && field === colony.nav.raid;
    const wanted = (c: number) => s.owner[c] === colony.order && field[c] === 0 && isFree(c, baseDamage);
    let target = -1;
    if (raiding) {
      for (const n of [0, 1, 2, 3].map((d) => neighbour(s, cell, d))) {
        if (n < 0) continue;
        if (wanted(n)) {
          target = n;
          break;
        }
      }
      if (target < 0) {
        // None beside it: head for the nearest house that still needs attackers. Houses that
        // already have enough hounds on them are skipped, so a pack fans out instead of piling up.
        const step = spreadStep(s, u, cell, 8, wanted);
        if (step >= 0) {
          moveToward(s, t, u, (step % w) + 0.5 + offsetX(u), ((step / w) | 0) + 0.5 + offsetY(u), speed, separation(s, blocks, u));
          continue;
        }
      }
    }

    if (target < 0 && solidFor(s, best, u.owner)) {
      // D11: an enemy square is in the way. Break it — unless enough units are on it already.
      if (isFree(best, baseDamage)) target = best;
      if (target < 0 && !raiding) {
        // Widen the breach: another square of the target beside them that needs hands.
        let targetTime = Infinity;
        for (const n of [0, 1, 2, 3].map((d) => neighbour(s, cell, d))) {
          if (n < 0) continue;
          if (s.owner[n] !== colony.order || !isFree(n, baseDamage)) continue;
          if (field[n] < targetTime) {
            targetTime = field[n];
            target = n;
          }
        }
      }
      // Nowhere better to go: help with the square in front after all. A raiding hound waits
      // instead, so a pack never piles more hounds onto one house than it needs.
      if (target < 0 && raiding) continue;
      if (target < 0) target = best;
    }

    if (target >= 0) {
      claim(target);
      if (u.cooldown === 0) {
        const mult = strikeMultiplier(t, u, def);
        strikeSquare(s, t, u, def, colony, target, baseDamage * siege * mult, events);
        events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: (target % w) + 0.5, ty: ((target / w) | 0) + 0.5, owner: u.owner, heavy: mult > 1 || u.type === UnitType.Giant });
        u.cooldown = cooldownTicks;
      }
      const toward = deltaX(s, u.x, (target % w) + 0.5);
      if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
      continue;
    }
    // Aim as far along the path as the unit can see, and steer there.
    const aim = lookahead(s, field, cell, u, 4);
    const goal = aim === cell ? best : aim;
    moveToward(s, t, u, (goal % w) + 0.5 + offsetX(u) * 0.6, ((goal / w) | 0) + 0.5 + offsetY(u) * 0.6, speed, separation(s, blocks, u));
  }
  unswap();
}

/**
 * Breadth-first search over ground this unit can walk on, looking for a place to stand next to
 * a wanted square (a house worth raiding that still needs attackers). Returns the first cell to step to,
 * or -1 if there is none within `depth` steps.
 */
function spreadStep(s: GameState, u: Unit, start: number, depth: number, wanted: (c: number) => boolean): number {
  const seen = new Set<number>([start]);
  // Each entry: the cell, and the first step that led towards it.
  let frontier: Array<[number, number]> = [[start, -1]];
  for (let d = 0; d < depth && frontier.length > 0; d++) {
    const next: Array<[number, number]> = [];
    for (const [c, first] of frontier) {
      for (let dir = 0; dir < 4; dir++) {
        const n = neighbour(s, c, dir);
        if (n < 0 || seen.has(n) || !passableFor(s, n, u.owner)) continue;
        seen.add(n);
        const step = first < 0 ? n : first;
        // Is there work beside this cell?
        for (let side = 0; side < 4; side++) {
          const m = neighbour(s, n, side);
          if (m >= 0 && wanted(m)) return step;
        }
        next.push([n, step]);
      }
    }
    frontier = next;
  }
  return -1;
}

/**
 * Bomber: on the attack it flies straight to the most valuable building of the target colony
 * (never the tower while anything else stands), bombs it, and flies home to rearm. On Hold it
 * waits over its airfield. It crosses walls, water and mountains alike.
 */
function stepBomber(s: GameState, t: Tuning, u: Unit, def: UnitTuning, colony: Colony, cooldownTicks: number, events: SimEvent[]): void {
  const w = s.width;
  const fly = (tx: number, ty: number): number => {
    const dx = deltaX(s, u.x, tx);
    const dy = deltaY(s, u.y, ty);
    const d = Math.hypot(dx, dy);
    const stepLength = Math.min(d, (def.speed * colony.mods.unitSpeed) / t.tickRate);
    if (d > 1e-6) {
      u.x += (dx / d) * stepLength;
      u.y += (dy / d) * stepLength;
      wrapPoint(s, u);
      if (Math.abs(dx) > 0.01) u.facing = dx > 0 ? 1 : -1;
    }
    return d - stepLength;
  };
  const homeX = u.home >= 0 ? (u.home % w) + 0.5 : (colony.tower % w) + 1;
  const homeY = u.home >= 0 ? ((u.home / w) | 0) + 0.5 : ((colony.tower / w) | 0) + 1;
  let victim = colony.order > 0 ? s.colonies[colony.order - 1] : null;
  if (victim) u.strikeAt = victim.id;
  // Bombers and drones cannot defend anything, so Hold does not call them home: they keep
  // striking the colony they were last sent at until it falls (or a new order comes).
  if (!victim && colony.order === 0 && colony.campOrder === 0 && u.strikeAt) {
    const was = s.colonies[u.strikeAt - 1];
    if (was?.alive && was.id !== u.owner) victim = was;
    else u.strikeAt = 0;
  }
  // Already on a run when the army is called home: it finishes the run first.
  if ((!victim || !victim.alive) && u.cooldown === 0 && u.target !== undefined && u.target >= 0) {
    const o = s.owner[u.target];
    const was = o > 0 && o !== u.owner ? s.colonies[o - 1] : null;
    if (was && was.alive) victim = was;
  }
  if (!victim || !victim.alive || u.cooldown > 0) {
    u.target = -1;
    fly(homeX, homeY);
    return;
  }
  // A target that is gone (or no longer the enemy's) is chosen again.
  if (u.target === undefined || u.target < 0 || s.owner[u.target] !== victim.id) u.target = def.kamikaze ? droneTarget(s, u, victim.id) : bomberTarget(s, t, u, victim.id);
  if (u.target < 0) return;
  const tx = (u.target % w) + 0.5;
  const ty = ((u.target / w) | 0) + 0.5;
  if (fly(tx, ty) > 0.05) return;
  const radius = def.splash ?? 1;
  const damage = def.damage * colony.mods.unitDamage * colony.mods.siege;
  if (def.kamikaze) {
    // A drone hits only the one building it dived at.
    damageCell(s, t, u.target, damage, events);
    events.push({ type: 'blast', x: tx, y: ty, radius: 0.5, style: 'cannon' });
  } else {
    blastSquares(s, t, u.owner, tx, ty, radius, damage, events);
    events.push({ type: 'blast', x: tx, y: ty, radius, style: 'cannon' });
  }
  u.cooldown = cooldownTicks;
  u.target = -1;
  // A drone goes up with its target.
  if (def.kamikaze) u.hp = 0;
}

/**
 * Drone: the enemy tower that shoots nearest to it, at most two drones to a tower, so a swarm
 * picks a city's defences apart one by one.
 */
function droneTarget(s: GameState, u: Unit, victim: number): number {
  const taken = new Map<number, number>();
  for (const o of s.units) if (o !== u && o.owner === u.owner && o.type === UnitType.Drone && o.target !== undefined && o.target >= 0) taken.set(o.target, (taken.get(o.target) ?? 0) + 1);
  const w = s.width;
  let best = -1;
  let bestD = Infinity;
  for (const c of s.military) {
    if (s.owner[c] !== victim || !isAttacking(s.kind[c]) || (taken.get(c) ?? 0) >= 2) continue;
    const d = dist(s, u.x, u.y, (c % w) + 0.5, ((c / w) | 0) + 0.5);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  // No towers left: whatever else is most valuable.
  if (best < 0) {
    for (const c of s.military) {
      if (s.owner[c] !== victim || (taken.get(c) ?? 0) >= 2) continue;
      const d = dist(s, u.x, u.y, (c % w) + 0.5, ((c / w) | 0) + 0.5);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
  }
  return best >= 0 ? best : s.colonies[victim - 1].tower;
}

/**
 * Gunship: hunts enemy units from the air. On the attack it flies at the target colony and
 * rakes any of its units it finds on the way (or around that colony's tower); on Hold it
 * guards home and goes after intruders. It never touches buildings.
 */
/**
 * The Sky Fortress's next mark: the enemy city's building nearest to it (towers that shoot count
 * as a little nearer), or the Center Tower if nothing else is left.
 */
function cityTarget(s: GameState, u: Unit, victim: number): number {
  const w = s.width;
  let best = -1;
  let bestD = Infinity;
  for (let c = 0; c < s.owner.length; c++) {
    if (s.owner[c] !== victim) continue;
    const d = dist(s, u.x, u.y, (c % w) + 0.5, ((c / w) | 0) + 0.5) - (isAttacking(s.kind[c]) ? 2 : 0);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best >= 0 ? best : s.colonies[victim - 1].tower;
}

/** How long a dragon takes to go from keeping strictly with its army to roaming well ahead of it. */
const DRAGON_STRAY_SECONDS = 40;

function stepGunship(
  s: GameState,
  t: Tuning,
  u: Unit,
  def: UnitTuning,
  colony: Colony,
  cooldownTicks: number,
  blocks: Blocks,
  intruders: Unit[],
  events: SimEvent[],
): void {
  const w = s.width;
  const range = def.range ?? 3;
  // On the attack it flies escort: it keeps with a fighter of its own near the front of the
  // army (each gunship or dragon with a different one), circling round it, and only goes for
  // enemies close to that part of the army. Without a ground army out, it attacks on its own.
  const homeTX = (colony.tower % w) + 1;
  const homeTY = ((colony.tower / w) | 0) + 1;
  let escort: Unit | undefined;
  // (The Sky Fortress escorts nobody: it makes straight for the enemy's Center Tower.)
  if (colony.order > 0 && !def.bombs) {
    escort = u.buddy !== undefined && (s.tick + u.id) % 20 !== 0 ? s.units.find((o) => o.id === u.buddy && o.hp > 0) : undefined;
    if (!escort) {
      const isSupport = (o: Unit) => o.type === UnitType.Monk || o.type === UnitType.Bearer || o.type === UnitType.Engineer;
      const out = (o: { x: number; y: number }) => Math.hypot(deltaX(s, o.x, homeTX), deltaY(s, o.y, homeTY));
      escort = pickCharge(s, t, u, isSupport, out);
      // (Fresh recruits standing about at home are no army to escort.)
      if (escort && out(escort) < 8) escort = undefined;
      u.buddy = escort?.id;
    }
  } else u.buddy = undefined;
  // A dragon keeps close to the army at first, then strays further and further from it, ahead
  // towards the enemy city, the longer the attack goes on: a pull, not a chain.
  if (u.flightFor !== colony.order) {
    u.flightFor = colony.order;
    u.flightSince = s.tick;
  }
  const loose = u.type === UnitType.Dragon && escort ? Math.min(1, Math.max(0, (s.tick - (u.flightSince ?? s.tick)) / (DRAGON_STRAY_SECONDS * t.tickRate))) : 0;
  const leash = (def.hunt ?? 8) * (0.7 + 0.9 * loose);
  // The nearest enemy ground unit it can see: near its escort on the attack, near itself otherwise.
  let prey: Unit | null = null;
  let best = Infinity;
  const fromX = escort ? escort.x + deltaX(s, escort.x, u.x) * loose : u.x;
  const fromY = escort ? escort.y + deltaY(s, escort.y, u.y) * loose : u.y;
  const reach = escort ? leash : (def.hunt ?? 8);
  const consider = (o: Unit) => {
    if (o.owner === u.owner || o.hp <= 0 || unitTuning(t, o.type).flies) return;
    const d = dist(s, fromX, fromY, o.x, o.y);
    if (d > reach) return;
    // Any enemy close by is fair game (a third army in the way, raiders at home); the colony it
    // is marching on comes first.
    const score = d + 0.3 * dist(s, u.x, u.y, o.x, o.y) + (colony.order > 0 && o.owner !== colony.order ? 3 : 0);
    if (score < best) {
      best = score;
      prey = o;
    }
  };
  forEachNearby(blocks, fromX, fromY, reach, consider);
  if (!prey && colony.order === 0) for (const v of intruders) consider(v);
  const target = prey as Unit | null;
  const fly = (tx: number, ty: number, stopAt: number) => {
    const dx = deltaX(s, u.x, tx);
    const dy = deltaY(s, u.y, ty);
    const d = Math.hypot(dx, dy);
    if (d <= stopAt) return;
    const stepLength = Math.min(d - stopAt, (def.speed * colony.mods.unitSpeed) / t.tickRate);
    u.x += (dx / d) * stepLength;
    u.y += (dy / d) * stepLength;
    wrapPoint(s, u);
    if (Math.abs(dx) > 0.01) u.facing = dx > 0 ? 1 : -1;
  };
  // Dragons breathe fire; the Sky Fortress drops bombs. Both hit buildings too.
  const dragon = u.type === UnitType.Dragon || def.bombs === true;
  /** A gout of fire (or a bomb) that hits units and buildings where it lands; fire leaves it burning. */
  const breathe = (tx: number, ty: number) => {
    const damage = def.damage * colony.mods.unitDamage;
    const siege = damage * colony.mods.siege * (def.siege ?? 1);
    fireShell(
      s,
      def.bombs
        ? { owner: u.owner, x0: u.x, y0: u.y - 1.2, x: tx, y: ty, radius: def.splash ?? 1.5, units: damage, squares: siege, shot: 'mortar', blast: 'cannon' }
        : { owner: u.owner, x0: u.x, y0: u.y - 0.9, x: tx, y: ty, radius: def.splash ?? 1.5, units: damage, squares: siege, shot: 'napalm', blast: 'fire', fire: { seconds: 4, dps: 6 } },
      events,
    );
    u.cooldown = cooldownTicks;
  };
  /** Circling: a point on a ring round (cx, cy), sweeping round as time goes on. */
  const circle = (cx: number, cy: number, radius: number): [number, number] => {
    const a = s.tick * 0.05 * (u.id % 2 === 0 ? 1 : -1) + u.id * 1.7;
    return [cx + Math.cos(a) * radius, cy + Math.sin(a) * radius * 0.8];
  };
  const victim = colony.order > 0 ? s.colonies[colony.order - 1] : null;
  if (def.bombs && victim && victim.alive) {
    // Straight for the enemy city: over its nearest buildings, carpet-bombing them one after
    // another (and any of its troops below), on and on through the city.
    let mark = u.target ?? -1;
    if (mark < 0 || s.owner[mark] !== victim.id || (s.tick + u.id) % 30 === 0) mark = u.target = cityTarget(s, u, victim.id);
    const tx = (mark % w) + 0.5;
    const ty = ((mark / w) | 0) + 0.5;
    fly(tx, ty, 0.3);
    if (u.cooldown === 0) {
      if (dist(s, u.x, u.y, tx, ty) <= range) breathe(tx, ty);
      else if (target && target.owner === colony.order && dist(s, u.x, u.y, target.x, target.y) <= range) breathe(target.x, target.y);
      else {
        const c = nearestEnemySquare(s, u, range, colony.order, () => true);
        if (c >= 0) breathe((c % w) + 0.5, ((c / w) | 0) + 0.5);
      }
    }
    return;
  }
  if (target) {
    if (dist(s, u.x, u.y, target.x, target.y) <= range) {
      if (u.cooldown === 0 && dragon) breathe(target.x, target.y);
      else if (u.cooldown === 0) {
        target.hp -= def.damage * colony.mods.unitDamage * (unitTuning(t, target.type).armor ?? 1);
        events.push({ type: 'shot', x0: u.x, y0: u.y - 0.9, x1: target.x, y1: target.y, owner: u.owner, style: 'gun' });
        u.cooldown = cooldownTicks;
      }
      const toward = deltaX(s, u.x, target.x);
      if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
      // Strafe round it while firing.
      const [px, py] = circle(target.x, target.y, range * 0.75);
      fly(px, py, 0.1);
      if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
      return;
    }
    fly(target.x, target.y, range * 0.7);
    return;
  }
  if (escort) {
    // Nothing to shoot near the army: sweep round it. A dragon scorches any enemy building the
    // army has reached (or, once it strays, any it flies over), and later circles wider, out
    // ahead of the army towards the enemy city.
    if (dragon && u.cooldown === 0) {
      const c = nearestEnemySquare(s, loose > 0.3 ? u : escort, range + 1, colony.order, () => true);
      if (c >= 0) breathe((c % w) + 0.5, ((c / w) | 0) + 0.5);
    }
    let cx = escort.x;
    let cy = escort.y;
    if (loose > 0 && victim && victim.alive) {
      const vx = deltaX(s, escort.x, (victim.tower % w) + 1);
      const vy = deltaY(s, escort.y, ((victim.tower / w) | 0) + 1);
      const ahead = Math.min(Math.hypot(vx, vy), 9 * loose) / (Math.hypot(vx, vy) || 1);
      cx += vx * ahead;
      cy += vy * ahead;
    }
    const [px, py] = circle(cx, cy, 2.2 + 3 * loose);
    fly(px, py, 0.1);
    return;
  }
  if (victim && victim.alive) {
    const tx = (victim.tower % w) + 1;
    const ty = ((victim.tower / w) | 0) + 1;
    fly(tx, ty, 2);
    // A dragon over the enemy city sets it ablaze, the Center Tower and all around it.
    if (dragon && u.cooldown === 0 && dist(s, u.x, u.y, tx, ty) <= range + 0.5) breathe(tx, ty);
    return;
  }
  const homeX = u.home >= 0 ? (u.home % w) + 0.5 : (colony.tower % w) + 1;
  const homeY = u.home >= 0 ? ((u.home / w) | 0) + 0.5 : ((colony.tower / w) | 0) + 1;
  fly(homeX, homeY, 0.5);
}

/**
 * Lanes: a turning point to the left or right of the straight line from this unit to the target
 * colony's tower, about halfway there. A fifth of units take the straight path; the rest spread
 * over four lanes, two on each side, further out the longer the march. The point must be open
 * ground the unit may stand on, or the lane is narrowed (or dropped).
 */
function assignLane(s: GameState, u: Unit, victim: Colony): void {
  u.laneX = -1;
  u.laneStuck = 0;
  // (No path worked out yet: try again next tick.)
  if (!s.colonies[u.owner - 1]?.nav.tower) return;
  u.laneFor = victim.id;
  const w = s.width;
  const tx = (victim.tower % w) + 1;
  const ty = ((victim.tower / w) | 0) + 1;
  const dx = deltaX(s, u.x, tx);
  const dy = deltaY(s, u.y, ty);
  const len = Math.hypot(dx, dy);
  if (len < 10) return;
  const lane = ((u.id * 7) % 5) - 2;
  if (lane === 0) return;
  const px = -dy / len;
  const py = dx / len;
  // The turning point must be reachable in a straight line over land, and must bring the unit
  // closer to the target along the real path: never across a river from the way on.
  const field = s.colonies[u.owner - 1]?.nav.tower;
  const here = cellOfPoint(s, u.x, u.y);
  if (!field || here < 0 || field[here] === Infinity) return;
  let spread = lane * Math.max(3, Math.min(10, len * 0.15));
  for (let tries = 0; tries < 3; tries++, spread *= 0.6) {
    const p = { x: u.x + dx * 0.5 + px * spread, y: u.y + dy * 0.5 + py * spread };
    wrapPoint(s, p);
    const c = cellOfPoint(s, p.x, p.y);
    if (c < 0 || !passableFor(s, c, u.owner)) continue;
    if (!(field[c] < field[here] * 0.9) || !groundLine(s, u.x, u.y, p.x, p.y, u.owner)) continue;
    u.laneX = p.x;
    u.laneY = p.y;
    return;
  }
}

/**
 * A support unit's fighter to shadow on the attack: well out towards the front, not far from it,
 * no quicker than it can keep up with, and not one that another of its kind is already beside.
 */
function pickCharge(s: GameState, t: Tuning, u: Unit, isSupport: (o: Unit) => boolean, out: (o: { x: number; y: number }) => number): Unit | undefined {
  const pace = unitTuning(t, u.type).speed * 1.6;
  const reach = u.type === UnitType.Bearer ? (unitTuning(t, UnitType.Bearer).aura ?? 2.5) : (unitTuning(t, u.type).range ?? 2.5);
  const spacing = reach * 1.6;
  // Where the others of its kind are: beside the fighters they shadow (or where they stand).
  const byId = new Map<number, Unit>();
  for (const o of s.units) if (o.owner === u.owner) byId.set(o.id, o);
  const kin: Unit[] = [];
  for (const o of s.units) {
    if (o === u || o.owner !== u.owner || o.type !== u.type || o.hp <= 0) continue;
    const lead = o.buddy !== undefined ? byId.get(o.buddy) : undefined;
    kin.push(lead && lead.hp > 0 ? lead : o);
  }
  let best: Unit | undefined;
  let bestScore = -Infinity;
  for (const o of s.units) {
    if (o.owner !== u.owner || o.hp <= 0 || isSupport(o) || offGround(t, o.type)) continue;
    if (o.type === UnitType.Hound || o.type === UnitType.Assassin || unitTuning(t, o.type).speed > pace) continue;
    let score = out(o) - 0.3 * dist(s, u.x, u.y, o.x, o.y);
    for (const k of kin) if (dist(s, k.x, k.y, o.x, o.y) < spacing) score -= 25;
    if (score > bestScore) {
      bestScore = score;
      best = o;
    }
  }
  return best;
}

/**
 * Monks and standard bearers keep with their army. On the attack each one shadows a fighter of
 * its own near the front, a step behind it, picked away from the others of its kind, so banners
 * and healing spread along the whole front line instead of piling up behind the middle of it.
 * A monk breaks off for a badly hurt friend close by. Otherwise (on Hold, called out to defend)
 * they stay a step behind the middle of the nearest group of fighters. Returns false when no
 * fighter of theirs is anywhere about.
 */
function supportMove(s: GameState, t: Tuning, u: Unit, colony: Colony, blocks: Blocks, speed: number, alert: boolean): boolean {
  const isSupport = (o: Unit) => o.type === UnitType.Monk || o.type === UnitType.Bearer || o.type === UnitType.Engineer;
  const w0 = s.width;
  const homeX = (colony.tower % w0) + 1;
  const homeY = ((colony.tower / w0) | 0) + 1;
  const out = (o: { x: number; y: number }) => Math.hypot(deltaX(s, o.x, homeX), deltaY(s, o.y, homeY));
  if (colony.order > 0) {
    let lead = u.buddy !== undefined && (s.tick + u.id) % 20 !== 0 ? s.units.find((o) => o.id === u.buddy && o.hp > 0) : undefined;
    if (!lead) {
      lead = pickCharge(s, t, u, isSupport, out);
      u.buddy = lead?.id;
    }
    if (lead) {
      if (u.type === UnitType.Monk) {
        // A badly hurt friend within a few steps comes first.
        const def = unitTuning(t, u.type);
        let patient: Unit | null = null;
        let worst = 0.7;
        forEachNearby(blocks, u.x, u.y, 4, (o) => {
          if (o === u || o.owner !== u.owner || o.hp <= 0 || offGround(t, o.type) || dist(s, u.x, u.y, o.x, o.y) > 4) return;
          const share = o.hp / unitMaxHp(t, colony, o.type);
          if (share < worst) {
            worst = share;
            patient = o;
          }
        });
        const p = patient as Unit | null;
        if (p) {
          if (dist(s, u.x, u.y, p.x, p.y) <= (def.range ?? 1) * 0.6) return true;
          if (walkTo(s, t, u, p.x, p.y, speed, separation(s, blocks, u), 12)) return true;
        }
      }
      // A step behind its fighter, on the side towards home.
      const hx = deltaX(s, lead.x, homeX);
      const hy = deltaY(s, lead.y, homeY);
      const hl = Math.hypot(hx, hy) || 1;
      let gx = lead.x + (hx / hl) * 1.1;
      let gy = lead.y + (hy / hl) * 1.1;
      for (let k = 0; k < 5; k++) {
        const p = { x: gx, y: gy };
        wrapPoint(s, p);
        const c = cellOfPoint(s, p.x, p.y);
        if (c >= 0 && passableFor(s, c, u.owner)) break;
        gx += hx / hl;
        gy += hy / hl;
      }
      const gap = dist(s, u.x, u.y, gx, gy);
      if (gap <= 0.4) return true;
      if (walkTo(s, t, u, gx, gy, speed * (gap > 4 ? 1.5 : 1.1), separation(s, blocks, u), 12)) return true;
    }
  } else u.buddy = undefined;
  const ax = u.x;
  const ay = u.y;
  let sx = 0;
  let sy = 0;
  let n = 0;
  let hurt: Unit | null = null;
  let worst = 0.95;
  forEachNearby(blocks, ax, ay, 12, (o) => {
    if (o === u || o.owner !== u.owner || o.hp <= 0 || isSupport(o) || offGround(t, o.type)) return;
    const d = dist(s, ax, ay, o.x, o.y);
    if (d > 8 && (ax !== u.x || d > 12)) return;
    sx += deltaX(s, u.x, o.x);
    sy += deltaY(s, u.y, o.y);
    n++;
    const share = o.hp / unitMaxHp(t, colony, o.type);
    if (u.type === UnitType.Monk && share < worst && d < 10) {
      worst = share;
      hurt = o;
    }
  });
  const patient = hurt as Unit | null;
  if (patient) {
    if (dist(s, u.x, u.y, patient.x, patient.y) <= 1.2) return true;
    if (walkTo(s, t, u, patient.x, patient.y, speed, separation(s, blocks, u), 12)) return true;
  }
  // On Hold with nobody to fight, they rest at home like everyone else.
  if (colony.order === 0 && !alert) return false;
  if (n === 0) {
    // Nobody close: catch up with the nearest fighter of ours anywhere, or let the order decide.
    let near: Unit | null = null;
    let best = Infinity;
    for (const o of s.units) {
      if (o.owner !== u.owner || o.hp <= 0 || isSupport(o) || offGround(t, o.type)) continue;
      const d = dist(s, u.x, u.y, o.x, o.y);
      if (d < best) {
        best = d;
        near = o;
      }
    }
    const lead = near as Unit | null;
    if (!lead || colony.order === 0) return false;
    // Left behind (by knights, say): hurry to catch up.
    return walkTo(s, t, u, lead.x, lead.y, speed * 1.5, separation(s, blocks, u), 20);
  }
  // Behind the middle of the group (towards home), each in a spot of its own around that point,
  // so several bearers and monks fan out behind the line instead of piling onto one square.
  const w = s.width;
  const mx = u.x + sx / n;
  const my = u.y + sy / n;
  const hx = deltaX(s, mx, (colony.tower % w) + 1);
  const hy = deltaY(s, my, ((colony.tower / w) | 0) + 1);
  const hl = Math.hypot(hx, hy) || 1;
  const angle = (u.id * 2.399) % (Math.PI * 2);
  const ring = 0.8 + ((u.id * 13) % 5) * 0.35;
  let gx = mx + (hx / hl) * 1.6 + Math.cos(angle) * ring;
  let gy = my + (hy / hl) * 1.6 + Math.sin(angle) * ring;
  // A spot inside a building or the river is moved back towards home until it is open ground.
  for (let k = 0; k < 5; k++) {
    const p = { x: gx, y: gy };
    wrapPoint(s, p);
    const c = cellOfPoint(s, p.x, p.y);
    if (c >= 0 && passableFor(s, c, u.owner)) break;
    gx += hx / hl;
    gy += hy / hl;
  }
  const gap = dist(s, u.x, u.y, gx, gy);
  if (gap <= 0.6) return true;
  // Far behind the front: hurry. (No short way there: march with the army's own path instead.)
  return walkTo(s, t, u, gx, gy, speed * (gap > 5 ? 1.5 : 1.1), separation(s, blocks, u), 12);
}

/**
 * Engineer at home: walk to the most damaged square of the colony within a dozen squares (worked
 * out again every couple of seconds) and stay beside it while it mends. False when nothing needs work.
 */
function repairMove(s: GameState, t: Tuning, u: Unit, blocks: Blocks, speed: number): boolean {
  const w = s.width;
  if (u.target === undefined || u.target < 0 || (s.tick + u.id) % 20 === 0) {
    let best = -1;
    let worst = 0.97;
    const cx = Math.floor(u.x);
    const cy = Math.floor(u.y);
    for (let dy = -12; dy <= 12; dy++) {
      for (let dx = -12; dx <= 12; dx++) {
        const c = cellAt(s, cx + dx, cy + dy);
        if (c < 0 || s.owner[c] !== u.owner || s.kind[c] === Kind.Tower || s.tick < s.readyTick[c]) continue;
        const share = s.hp[c] / Math.max(1, maxHealthAt(s, t, c));
        if (share < worst) {
          worst = share;
          best = c;
        }
      }
    }
    u.target = best;
  }
  const c = u.target ?? -1;
  if (c < 0 || s.owner[c] !== u.owner) {
    u.target = -1;
    return false;
  }
  const tx = (c % w) + 0.5;
  const ty = ((c / w) | 0) + 0.5;
  if (dist(s, u.x, u.y, tx, ty) <= 1.6) return true;
  return walkTo(s, t, u, tx, ty, speed, separation(s, blocks, u), 16);
}

/** Modifiers for units that belong to no colony (the dead): none. */
const DEAD_MODS = defaultMods();

/** What a unit's shot at a camp's stockade looks like, for those that shoot from range. */
const CAMP_SHOT: Record<number, ShotStyle> = {
  [UnitType.Archer]: 'arrow',
  [UnitType.Musketeer]: 'bolt',
  [UnitType.Catapult]: 'rock',
  [UnitType.Artillery]: 'cannon',
  [UnitType.Rocketeer]: 'rocket',
  [UnitType.Mage]: 'magic',
  [UnitType.Tank]: 'cannon',
  [UnitType.Sniper]: 'sniper',
  [UnitType.Flamer]: 'flame',
};

/**
 * A colony's unit sent against a barbarian camp: it follows the way there and breaks the
 * stockade, from range if it shoots. Healers and bearers keep close behind. Returns false when
 * there is nothing to do (the camp is gone).
 */
function campMove(s: GameState, t: Tuning, u: Unit, def: UnitTuning, colony: Colony, cooldownTicks: number, blocks: Blocks, speed: number, damage: number, events: SimEvent[]): boolean {
  const index = colony.campOrder - 1;
  const camp = s.camps[index];
  if (!camp || !camp.alive) return false;
  const w = s.width;
  const [cx, cy] = campCentre(s, camp);
  const gap = campGap(s, camp, u.x, u.y);
  const support = u.type === UnitType.Monk || u.type === UnitType.Bearer || u.type === UnitType.Engineer || (def.noFight && u.type !== UnitType.Ram);
  const style = CAMP_SHOT[u.type];
  const reach = support ? 2.5 : style && def.range ? def.range : t.combat.meleeRange + 0.2;
  if (gap <= reach) {
    if (!support && u.cooldown === 0) {
      if (u.type === UnitType.Sapper) {
        hitCamp(s, t, index, colony.id, damage * 2, events);
        events.push({ type: 'blast', x: u.x, y: u.y, radius: def.splash ?? 1, style: 'cannon' });
        u.hp = 0;
        return true;
      }
      const tx = cx + Math.max(-0.8, Math.min(0.8, deltaX(s, cx, u.x)));
      const ty = cy + Math.max(-0.8, Math.min(0.8, deltaY(s, cy, u.y)));
      const dealt = damage * strikeMultiplier(t, u, def);
      if (style && FLIGHT_TICKS[style]) {
        // Boulders, shells, rockets and fireballs hit the stockade when they land, not when fired.
        fireShell(s, { owner: u.owner, x0: u.x, y0: u.y, x: tx, y: ty, radius: 0.6, camp: index + 1, campDamage: dealt, shot: style, blast: style === 'magic' ? 'magic' : 'cannon' }, events);
      } else {
        if (style) events.push({ type: 'shot', x0: u.x, y0: u.y, x1: tx, y1: ty, owner: u.owner, style });
        else events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx, ty, owner: u.owner, heavy: u.type === UnitType.Giant || u.type === UnitType.Ram });
        hitCamp(s, t, index, colony.id, dealt, events);
      }
      u.cooldown = cooldownTicks;
    }
    const toward = deltaX(s, u.x, cx);
    if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
    return true;
  }
  // On the way: follow the field round water and rock to the ground by the stockade.
  const field = colony.nav.camp;
  const cell = cellOfPoint(s, u.x, u.y);
  if (field && cell >= 0 && field[cell] !== Infinity) {
    let best = -1;
    let bestTime = field[cell];
    for (let dir = 0; dir < 4; dir++) {
      const n = neighbour(s, cell, dir);
      if (n < 0 || !passableFor(s, n, u.owner)) continue;
      if (field[n] < bestTime) {
        bestTime = field[n];
        best = n;
      }
    }
    if (best >= 0) {
      const aim = lookahead(s, field, cell, u, 4);
      const goal = aim === cell ? best : aim;
      moveToward(s, t, u, (goal % w) + 0.5 + offsetX(u) * 0.6, ((goal / w) | 0) + 0.5 + offsetY(u) * 0.6, speed, separation(s, blocks, u));
      return true;
    }
  }
  walkTo(s, t, u, cx, cy, speed, separation(s, blocks, u), 14);
  return true;
}

/**
 * A barbarian guard: it fights any colony's unit that comes near its camp, chases no further than
 * its leash, and otherwise walks back to its post. It never raids and never touches a city.
 */
function stepBarbarian(s: GameState, t: Tuning, u: Unit, def: UnitTuning, blocks: Blocks, events: SimEvent[]): void {
  const camp = s.camps[u.camp as number];
  if (u.cooldown > 0 && !(isSlowed(s, u) && s.tick % 2 === 1)) u.cooldown--;
  if (!camp || !camp.alive) {
    u.hp = 0;
    return;
  }
  const ct = t.camps;
  const [cx, cy] = campCentre(s, camp);
  // Out on a raid: fight whoever comes at them, break the nearest squares of the raided city, and
  // head home once the raid has run its time or they are badly hurt.
  if (u.raid) {
    const victim = s.colonies[u.raid - 1];
    if (!victim?.alive || s.tick >= (u.raidUntil ?? 0) || u.hp < guardMaxHp(t, s, u) * 0.4) {
      u.raid = 0;
      u.target = -1;
    } else {
      stepRaider(s, t, u, def, camp, victim.id, blocks, events);
      return;
    }
  }
  // Heading home from a raid: walk back to the camp first.
  if (campGap(s, camp, u.x, u.y) > ct.leash + 1) {
    const [px, py] = guardPost(s, camp, u.id);
    if (!walkTo(s, t, u, px, py, def.speed, separation(s, blocks, u), 24)) moveToward(s, t, u, px, py, def.speed, separation(s, blocks, u));
    return;
  }
  let foe: Unit | null = null;
  let best = Infinity;
  forEachNearby(
    blocks,
    cx,
    cy,
    ct.sight + 1,
    (o) => {
      if (o.owner === 0 || o.hp <= 0 || offGround(t, o.type) || dist(s, cx, cy, o.x, o.y) > ct.sight) return;
      const d = dist(s, u.x, u.y, o.x, o.y);
      if (d < best) {
        best = d;
        foe = o;
      }
    },
    0,
  );
  const enemy = foe as Unit | null;
  if (enemy) {
    camp.lastHit = s.tick;
    const reach = def.shoots ? (def.range ?? 0) : t.combat.meleeRange;
    if (best <= reach) {
      if (u.cooldown === 0) {
        const damage = def.damage * (ct.guardDamage[camp.tier - 1] ?? 1) * (def.vsUnits ?? 1);
        if (u.type === UnitType.Giant) {
          const splash = def.splash ?? 1;
          forEachNearby(blocks, u.x, u.y, splash, (o) => {
            if (o.owner !== 0 && o.hp > 0 && !offGround(t, o.type) && dist(s, u.x, u.y, o.x, o.y) <= splash) o.hp -= damage * (unitTuning(t, o.type).armor ?? 1);
          });
          events.push({ type: 'blast', x: u.x, y: u.y, radius: splash, style: 'cannon' });
        } else if (u.type === UnitType.Mage) {
          // The fireball bursts over the group round its target when it gets there.
          fireShell(s, { owner: 0, x0: u.x, y0: u.y, x: enemy.x, y: enemy.y, radius: def.splash ?? 1, units: damage, pierce: true, target: enemy.id, falloff: 0.7, shot: 'magic', blast: 'magic' }, events);
        } else {
          enemy.hp -= damage * (unitTuning(t, enemy.type).armor ?? 1);
        }
        if (u.type === UnitType.Archer) events.push({ type: 'shot', x0: u.x, y0: u.y, x1: enemy.x, y1: enemy.y, owner: 0, style: 'arrow' });
        else if (!def.shoots) events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: enemy.x, ty: enemy.y, owner: 0, heavy: u.type === UnitType.Giant || u.type === UnitType.Knight });
        u.cooldown = Math.round(def.cooldownSeconds * t.tickRate);
      }
      const toward = deltaX(s, u.x, enemy.x);
      if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
      return;
    }
    // Chase, but never past the leash.
    if (dist(s, cx, cy, enemy.x, enemy.y) <= ct.leash) {
      moveToward(s, t, u, enemy.x, enemy.y, def.speed, separation(s, blocks, u));
      return;
    }
  }
  const [px, py] = guardPost(s, camp, u.id);
  if (dist(s, u.x, u.y, px, py) > 0.35) moveToward(s, t, u, px, py, def.speed * 0.6, separation(s, blocks, u));
}

/**
 * A barbarian out raiding: it fights any colony unit that comes at it, and otherwise walks to the
 * raided city's nearest square and smashes it. It never steps onto a city's squares.
 */
function stepRaider(s: GameState, t: Tuning, u: Unit, def: UnitTuning, camp: Camp, victim: number, blocks: Blocks, events: SimEvent[]): void {
  const w = s.width;
  const scale = t.camps.guardDamage[camp.tier - 1] ?? 1;
  // 1. A foe close by.
  let foe: Unit | null = null;
  let best = Math.max(3, def.range ?? 0);
  forEachNearby(
    blocks,
    u.x,
    u.y,
    best,
    (o) => {
      if (o.owner === 0 || o.hp <= 0 || offGround(t, o.type)) return;
      const d = dist(s, u.x, u.y, o.x, o.y);
      if (d < best) {
        best = d;
        foe = o;
      }
    },
    0,
  );
  const enemy = foe as Unit | null;
  if (enemy) {
    const reach = def.shoots ? (def.range ?? 0) : t.combat.meleeRange;
    if (best <= reach) {
      if (u.cooldown === 0) {
        enemy.hp -= def.damage * scale * (def.vsUnits ?? 1) * (unitTuning(t, enemy.type).armor ?? 1);
        if (def.shoots) events.push({ type: 'shot', x0: u.x, y0: u.y, x1: enemy.x, y1: enemy.y, owner: 0, style: u.type === UnitType.Mage ? 'magic' : 'arrow' });
        else events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: enemy.x, ty: enemy.y, owner: 0, heavy: u.type === UnitType.Knight });
        u.cooldown = Math.round(def.cooldownSeconds * t.tickRate);
      }
      const toward = deltaX(s, u.x, enemy.x);
      if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
      return;
    }
    moveToward(s, t, u, enemy.x, enemy.y, def.speed, separation(s, blocks, u));
    return;
  }
  // 2. The square it is after: still the victim's? Otherwise the nearest one around it.
  if (u.target === undefined || u.target < 0 || s.owner[u.target] !== victim) {
    u.target = -1;
    const colony = s.colonies[victim - 1];
    let near = Infinity;
    const cx = Math.floor(u.x);
    const cy = Math.floor(u.y);
    for (let dy = -5; dy <= 5; dy++) {
      for (let dx = -5; dx <= 5; dx++) {
        const c = cellAt(s, cx + dx, cy + dy);
        if (c < 0 || s.owner[c] !== victim || s.kind[c] === Kind.Tower) continue;
        const d = Math.hypot(dx, dy);
        if (d < near) {
          near = d;
          u.target = c;
        }
      }
    }
    if (u.target < 0) {
      for (const c of colony.edge) {
        const d = dist(s, u.x, u.y, (c % w) + 0.5, ((c / w) | 0) + 0.5);
        if (d < near) {
          near = d;
          u.target = c;
        }
      }
    }
    if (u.target < 0) {
      u.raid = 0;
      return;
    }
  }
  const tx = (u.target % w) + 0.5;
  const ty = ((u.target / w) | 0) + 0.5;
  const gap = dist(s, u.x, u.y, tx, ty);
  const reach = def.shoots ? Math.min(def.range ?? 0, 3) : 1.25;
  if (gap <= reach) {
    if (u.cooldown === 0) {
      damageCell(s, t, u.target, def.damage * scale * 1.5, events, !def.shoots);
      if (def.shoots) events.push({ type: 'shot', x0: u.x, y0: u.y, x1: tx, y1: ty, owner: 0, style: 'arrow' });
      else events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx, ty, owner: 0, heavy: false });
      u.cooldown = Math.round(def.cooldownSeconds * t.tickRate);
    }
    const toward = deltaX(s, u.x, tx);
    if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
    return;
  }
  if (!walkTo(s, t, u, tx, ty, def.speed, separation(s, blocks, u), 24)) moveToward(s, t, u, tx, ty, def.speed, separation(s, blocks, u));
}

/**
 * A champion: it stands guard beside its Center Tower and fights every enemy that comes near it,
 * each in its own way, but never marches off with the army. Each has two attacks:
 *   Warlord      cleaves all the foes around him    | leaps onto a far crowd and slams down
 *   Stormcaller  lightning that leaps foe to foe     | a thunderstorm: bolts on many foes, spread out
 *   Ranger       long-range arrows, aircraft too     | a rain of arrows over a crowd
 *   Behemoth     a stomp that hits everyone around   | hurls a boulder at a far crowd
 *   Necromancer  soul bolts that mend him            | raises skeletons to fight for him
 *   Wyrm Knight  breathes fire over a whole group    | sets the ground under a crowd ablaze
 */
function stepChampion(s: GameState, t: Tuning, u: Unit, def: UnitTuning, colony: Colony, cooldownTicks: number, blocks: Blocks, events: SimEvent[]): void {
  if (u.cooldown > 0 && !(isSlowed(s, u) && s.tick % 2 === 1)) u.cooldown--;
  const w = s.width;
  const tx = (colony.tower % w) + TOWER_SIZE / 2;
  const ty = ((colony.tower / w) | 0) + TOWER_SIZE / 2;
  // It patrols a loop round the city, wider as the city grows, and guards all of it.
  const patrolR = Math.max(3, Math.min(14, Math.sqrt((colony.houses + colony.buildings) / Math.PI) * 0.7));
  const guard = Math.max(t.camps.championReach, patrolR + 5);
  const damage = def.damage * colony.mods.unitDamage;
  const armorOf = (o: Unit) => unitTuning(t, o.type).armor ?? 1;
  const hits = (o: Unit) => o.owner !== u.owner && o.hp > 0 && (def.antiAir || !unitTuning(t, o.type).flies);

  // The Warlord in mid-leap: through the air, then down with a slam.
  if ((u.leapUntil ?? 0) > s.tick) {
    const left = (u.leapUntil ?? 0) - s.tick;
    u.x += deltaX(s, u.x, u.leapX ?? u.x) / left;
    u.y += deltaY(s, u.y, u.leapY ?? u.y) / left;
    wrapPoint(s, u);
    if (left === 1 && def.special) {
      const sp = def.special;
      forEachNearby(blocks, u.x, u.y, sp.radius + 0.5, (o) => {
        if (!hits(o) || dist(s, u.x, u.y, o.x, o.y) > sp.radius) return;
        o.hp -= sp.damage * colony.mods.unitDamage * armorOf(o);
        if (!unitTuning(t, o.type).unstoppable) o.stunUntil = Math.max(o.stunUntil ?? 0, s.tick + t.tickRate);
      });
      events.push({ type: 'blast', x: u.x, y: u.y, radius: sp.radius, style: 'meteor' });
      events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: u.x, ty: u.y + 0.5, owner: u.owner, heavy: true });
    }
    return;
  }

  // The second attack, every few seconds, when something worth it is in reach.
  if (def.special && s.tick >= (u.spearReady ?? 0) && championSpecial(s, t, u, def, colony, blocks, hits, events)) {
    u.spearReady = s.tick + Math.round(def.special.seconds * t.tickRate);
    u.firedAt = s.tick;
  }

  let foe: Unit | null = null;
  let best = Infinity;
  forEachNearby(
    blocks,
    tx,
    ty,
    guard,
    (o) => {
      if (!hits(o) || dist(s, tx, ty, o.x, o.y) > guard) return;
      const d = dist(s, u.x, u.y, o.x, o.y);
      if (d < best) {
        best = d;
        foe = o;
      }
    },
    u.owner,
  );
  const enemy = foe as Unit | null;
  if (enemy) {
    const reach = def.shoots ? (def.range ?? 0) : t.combat.meleeRange + 0.25;
    if (best <= reach) {
      if (u.cooldown === 0) {
        if (u.type === UnitType.Warlord || u.type === UnitType.Behemoth) {
          // A cleave or a stomp: everyone close takes the full blow.
          const radius = def.cleave ?? def.splash ?? 1;
          forEachNearby(blocks, u.x, u.y, radius + 0.5, (o) => {
            if (hits(o) && dist(s, u.x, u.y, o.x, o.y) <= radius) o.hp -= damage * armorOf(o);
          });
          events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: enemy.x, ty: enemy.y, owner: u.owner, heavy: true });
          events.push({ type: 'blast', x: u.type === UnitType.Behemoth ? u.x : enemy.x, y: u.type === UnitType.Behemoth ? u.y : enemy.y, radius, style: 'cannon' });
        } else if (u.type === UnitType.Stormcaller) {
          // Lightning: it strikes the foe, then leaps to the next nearest, and the next.
          const struck = new Set<Unit>([enemy]);
          let from: Unit = enemy;
          let hit = damage;
          events.push({ type: 'shot', x0: u.x, y0: u.y - 0.4, x1: enemy.x, y1: enemy.y, owner: u.owner, style: 'lightning' });
          enemy.hp -= hit;
          for (let j = 0; j < (def.jumps ?? 0); j++) {
            let next: Unit | null = null;
            let nearest = 2.8;
            forEachNearby(blocks, from.x, from.y, nearest, (o) => {
              if (!hits(o) || struck.has(o)) return;
              const d = dist(s, from.x, from.y, o.x, o.y);
              if (d < nearest) {
                nearest = d;
                next = o;
              }
            });
            const jump = next as Unit | null;
            if (!jump) break;
            hit *= 0.8;
            jump.hp -= hit;
            struck.add(jump);
            events.push({ type: 'shot', x0: from.x, y0: from.y, x1: jump.x, y1: jump.y, owner: u.owner, style: 'lightning' });
            from = jump;
          }
        } else if (u.type === UnitType.Wyrmknight) {
          const splash = def.splash ?? 1;
          forEachNearby(blocks, enemy.x, enemy.y, splash + 0.5, (o) => {
            if (hits(o) && dist(s, enemy.x, enemy.y, o.x, o.y) <= splash) o.hp -= damage * armorOf(o);
          });
          events.push({ type: 'shot', x0: u.x, y0: u.y, x1: enemy.x, y1: enemy.y, owner: u.owner, style: 'flame' });
          events.push({ type: 'blast', x: enemy.x, y: enemy.y, radius: splash, style: 'fire' });
        } else if (u.type === UnitType.Necromancer) {
          // A soul bolt: what it tears out of the foe mends the Necromancer.
          // The bolt follows its foe and hurts it when it lands.
          const dealt = damage * armorOf(enemy);
          u.hp = Math.min(unitMaxHp(t, colony, u.type), u.hp + dealt * (def.heal ?? 0));
          fireShell(s, { owner: u.owner, x0: u.x, y0: u.y - 0.3, x: enemy.x, y: enemy.y, radius: 0.5, units: dealt, pierce: true, target: enemy.id, falloff: 0, homing: true, air: offGround(t, enemy.type), shot: 'hex', blast: 'hex' }, events);
        } else {
          enemy.hp -= damage * armorOf(enemy);
          if (u.type === UnitType.Ranger) events.push({ type: 'shot', x0: u.x, y0: u.y, x1: enemy.x, y1: enemy.y, owner: u.owner, style: 'ballista' });
          else events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: enemy.x, ty: enemy.y, owner: u.owner, heavy: true });
        }
        u.cooldown = cooldownTicks;
      }
      const toward = deltaX(s, u.x, enemy.x);
      if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
      return;
    }
    if (!offGround(t, enemy.type) && walkTo(s, t, u, enemy.x, enemy.y, def.speed, separation(s, blocks, u), 12)) return;
  }
  // Nothing to fight: walk the patrol, a stroll from one point on the loop to the next.
  if (u.patrol === undefined) u.patrol = (-2 - u.home) * 2.2 + 0.6;
  let [px, py] = patrolPoint(s, colony, tx, ty, u.patrol, patrolR);
  if (dist(s, u.x, u.y, px, py) < 0.8) {
    u.patrol += 0.55;
    [px, py] = patrolPoint(s, colony, tx, ty, u.patrol, patrolR);
  }
  if (!walkTo(s, t, u, px, py, def.speed * 0.55, separation(s, blocks, u), 14)) u.patrol += 0.55;
}

/**
 * A point on a champion's patrol loop: round the tower at the given angle, pulled in until it
 * stands on the colony's own open land (never out over water, rock or a rival's squares).
 */
function patrolPoint(s: GameState, colony: Colony, tx: number, ty: number, angle: number, radius: number): [number, number] {
  for (let r = radius; r > 2.2; r -= 0.75) {
    const x = tx + Math.cos(angle) * r;
    const y = ty + Math.sin(angle) * r;
    const c = cellOfPoint(s, x, y);
    if (c >= 0 && s.owner[c] === colony.id && s.terrain[c] !== Terrain.Water && s.terrain[c] !== Terrain.Mountain && s.kind[c] !== Kind.Tower) return [x, y];
  }
  return [tx + Math.cos(angle) * 2.2, ty + Math.sin(angle) * 2.2];
}

/**
 * A champion's special attack. Returns false (and waits) when nothing is worth it. It aims at the
 * thickest crowd of foes within its reach.
 */
function championSpecial(
  s: GameState,
  t: Tuning,
  u: Unit,
  def: UnitTuning,
  colony: Colony,
  blocks: Blocks,
  hits: (o: Unit) => boolean,
  events: SimEvent[],
): boolean {
  const sp = def.special;
  if (!sp) return false;
  // The foe with the most other foes around it.
  const foes: Unit[] = [];
  forEachNearby(
    blocks,
    u.x,
    u.y,
    sp.range,
    (o) => {
      if (foes.length < 48 && hits(o) && !unitTuning(t, o.type).flies && dist(s, u.x, u.y, o.x, o.y) <= sp.range) foes.push(o);
    },
    u.owner,
  );
  if (foes.length === 0) return false;
  let aim = foes[0];
  let crowd = -1;
  for (const f of foes) {
    let n = 0;
    for (const o of foes) if (dist(s, f.x, f.y, o.x, o.y) <= sp.radius) n++;
    if (n > crowd) {
      crowd = n;
      aim = f;
    }
  }
  const power = sp.damage * colony.mods.unitDamage;
  const d = dist(s, u.x, u.y, aim.x, aim.y);
  switch (u.type) {
    case UnitType.Warlord: {
      // Only worth a leap if the crowd is not already at his feet, and he can land there.
      if (d < 2.5) return false;
      const land = cellOfPoint(s, aim.x, aim.y);
      if (land < 0 || !passableFor(s, land, u.owner)) return false;
      u.leapX = aim.x;
      u.leapY = aim.y;
      u.leapUntil = s.tick + Math.max(3, Math.round(d * 0.9));
      return true;
    }
    case UnitType.Stormcaller: {
      // A thunderstorm: bolts out of the sky on many foes at once, each a light blow, and spread
      // out over its whole reach (never two on one knot of troops), so no crowd takes it all.
      const bolts = sp.bolts ?? 6;
      const gap = 1.6;
      const struck: Unit[] = [];
      const order = foes.slice().sort((a, b) => dist(s, u.x, u.y, a.x, a.y) - dist(s, u.x, u.y, b.x, b.y));
      for (const f of order) {
        if (struck.length >= bolts) break;
        if (struck.some((o) => dist(s, f.x, f.y, o.x, o.y) < gap)) continue;
        struck.push(f);
      }
      for (const f of struck) {
        forEachNearby(blocks, f.x, f.y, sp.radius + 0.5, (o) => {
          if (hits(o) && dist(s, f.x, f.y, o.x, o.y) <= sp.radius) o.hp -= power * (unitTuning(t, o.type).armor ?? 1);
        });
        // Jagged, from the clouds straight down.
        const sx = f.x + ((f.id % 5) - 2) * 0.3;
        events.push({ type: 'shot', x0: sx, y0: f.y - 6, x1: f.x, y1: f.y, owner: u.owner, style: 'lightning' });
        events.push({ type: 'blast', x: f.x, y: f.y, radius: Math.max(0.6, sp.radius), style: 'tesla' });
      }
      // It calls the storm down with its staff raised.
      events.push({ type: 'shot', x0: u.x, y0: u.y - 0.6, x1: u.x, y1: u.y - 3, owner: u.owner, style: 'lightning' });
      return struck.length > 0;
    }
    case UnitType.Ranger: {
      // A rain of arrows: everyone under it is hit, and the sky fills with shafts.
      forEachNearby(blocks, aim.x, aim.y, sp.radius + 0.5, (o) => {
        if (hits(o) && dist(s, aim.x, aim.y, o.x, o.y) <= sp.radius) o.hp -= power * (unitTuning(t, o.type).armor ?? 1);
      });
      for (let i = 0; i < 9; i++) {
        const a = (u.id * 1.7 + i * 2.39 + s.tick) % (Math.PI * 2);
        const r = sp.radius * (((i * 37) % 10) / 10);
        const x1 = aim.x + Math.cos(a) * r;
        const y1 = aim.y + Math.sin(a) * r;
        events.push({ type: 'shot', x0: x1 - 1.5, y0: y1 - 5, x1, y1, owner: u.owner, style: 'arrow' });
      }
      events.push({ type: 'shot', x0: u.x, y0: u.y, x1: u.x + (aim.x - u.x) * 0.3, y1: u.y - 4, owner: u.owner, style: 'arrow' });
      return true;
    }
    case UnitType.Behemoth:
      if (d < 2.5) return false;
      fireShell(s, { owner: u.owner, x0: u.x, y0: u.y - 0.8, x: aim.x, y: aim.y, radius: sp.radius, units: power, pierce: true, falloff: 0.7, target: aim.id, shot: 'rock', blast: 'meteor' }, events);
      return true;
    case UnitType.Necromancer: {
      // Raise skeletons from the ground around him (no more than six of his at once).
      let mine = 0;
      for (const o of s.units) if (o.owner === u.owner && o.type === UnitType.Skeleton && o.hp > 0) mine++;
      const raise = Math.min(Math.round(sp.damage), 6 - mine);
      if (raise <= 0) return false;
      const bone = unitTuning(t, UnitType.Skeleton);
      for (let i = 0; i < raise; i++) {
        const a = (i / raise) * Math.PI * 2 + u.id;
        let x = u.x + Math.cos(a) * sp.radius;
        let y = u.y + Math.sin(a) * sp.radius;
        const c = cellOfPoint(s, x, y);
        if (c < 0 || !passableFor(s, c, u.owner)) {
          x = u.x;
          y = u.y;
        }
        s.units.push({
          id: s.nextUnitId++,
          owner: u.owner,
          type: UnitType.Skeleton,
          x,
          y,
          hp: bone.hp,
          home: -1,
          cooldown: 0,
          facing: u.facing,
          noChaseUntil: 0,
          slowUntil: 0,
          slowFactor: 1,
          lastHp: bone.hp,
          spearReady: 0,
          charge: 0,
          vx: 0,
          vy: 0,
          target: -1,
          expires: s.tick + Math.round(20 * t.tickRate),
        });
        events.push({ type: 'blast', x, y, radius: 0.6, style: 'hex' });
      }
      return true;
    }
    case UnitType.Wyrmknight:
      fireShell(
        s,
        { owner: u.owner, x0: u.x, y0: u.y - 0.6, x: aim.x, y: aim.y, radius: sp.radius, units: power, falloff: 0.8, shot: 'napalm', blast: 'napalm', fire: { seconds: 6, dps: sp.damage } },
        events,
      );
      return true;
  }
  return false;
}

/**
 * A skeleton raised by a Necromancer: it fights whatever foe is nearest its master's tower, and
 * crumbles after a while.
 */
function stepSkeleton(s: GameState, t: Tuning, u: Unit, def: UnitTuning, colony: Colony, blocks: Blocks, events: SimEvent[]): void {
  if (s.tick >= (u.expires ?? 0)) {
    u.hp = 0;
    events.push({ type: 'blast', x: u.x, y: u.y, radius: 0.5, style: 'hex' });
    return;
  }
  if (u.cooldown > 0) u.cooldown--;
  let foe: Unit | null = null;
  let best = 7;
  forEachNearby(
    blocks,
    u.x,
    u.y,
    best,
    (o) => {
      if (o.owner === u.owner || o.hp <= 0 || offGround(t, o.type)) return;
      const d = dist(s, u.x, u.y, o.x, o.y);
      if (d < best) {
        best = d;
        foe = o;
      }
    },
    u.owner,
  );
  const enemy = foe as Unit | null;
  if (enemy) {
    if (best <= t.combat.meleeRange) {
      if (u.cooldown === 0) {
        enemy.hp -= def.damage * colony.mods.unitDamage * (unitTuning(t, enemy.type).armor ?? 1);
        events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: enemy.x, ty: enemy.y, owner: u.owner, heavy: false });
        u.cooldown = Math.round(def.cooldownSeconds * t.tickRate);
      }
      const toward = deltaX(s, u.x, enemy.x);
      if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
      return;
    }
    if (walkTo(s, t, u, enemy.x, enemy.y, def.speed, separation(s, blocks, u), 10)) return;
  }
  // Nothing to fight: shuffle back toward the tower.
  const w = s.width;
  const tx = (colony.tower % w) + 1;
  const ty = ((colony.tower / w) | 0) + 1;
  if (dist(s, u.x, u.y, tx, ty) > 3.5) walkTo(s, t, u, tx, ty, def.speed * 0.7, separation(s, blocks, u), 14);
}

/**
 * A zombie: bites any living unit within reach, chews on any square of any colony it touches,
 * lurches towards the living it can see, and otherwise shambles towards the city it rose beside
 * (or the nearest one left). Blocked by water or rock, it stumbles sideways for a while.
 */
function stepZombie(s: GameState, t: Tuning, u: Unit, def: UnitTuning, blocks: Blocks, events: SimEvent[]): void {
  const w = s.width;
  if (u.cooldown > 0) u.cooldown--;
  const cooldownTicks = Math.round(def.cooldownSeconds * t.tickRate);
  // 1. Bite the living.
  let prey: Unit | null = null;
  let best = def.hunt ?? 5;
  forEachNearby(
    blocks,
    u.x,
    u.y,
    best,
    (o) => {
      if (o.owner === 0 || o.hp <= 0 || unitTuning(t, o.type).flies) return;
      const d = dist(s, u.x, u.y, o.x, o.y);
      if (d < best) {
        best = d;
        prey = o;
      }
    },
    0,
  );
  const victim = prey as Unit | null;
  if (victim && best <= t.combat.meleeRange + 0.15) {
    if (u.cooldown === 0) {
      victim.hp -= def.damage * (unitTuning(t, victim.type).armor ?? 1);
      events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: victim.x, ty: victim.y, owner: 0, heavy: u.type === UnitType.Brute });
      u.cooldown = cooldownTicks;
    }
    const toward = deltaX(s, u.x, victim.x);
    if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
    return;
  }
  // 2. Chew on any colony's square it is touching.
  const cell = cellOfPoint(s, u.x, u.y);
  if (cell >= 0) {
    for (let d = -1; d < 4; d++) {
      const n = d < 0 ? cell : neighbour(s, cell, d);
      if (n < 0 || s.owner[n] === 0) continue;
      if (u.cooldown === 0) {
        if (s.kind[n] === Kind.Thorns) u.hp -= unlockTuning(t, Kind.Thorns)?.thorns ?? 0;
        damageCell(s, t, n, def.damage * (def.siege ?? 1), events, true);
        events.push({ type: 'strike', id: u.id, x: u.x, y: u.y, tx: (n % w) + 0.5, ty: ((n / w) | 0) + 0.5, owner: 0, heavy: u.type === UnitType.Brute });
        u.cooldown = cooldownTicks;
      }
      const toward = deltaX(s, u.x, (n % w) + 0.5);
      if (Math.abs(toward) > 0.01) u.facing = toward > 0 ? 1 : -1;
      return;
    }
  }
  // 3. Lurch towards the living in sight, or else the city it rose beside (or the nearest left).
  let gx: number;
  let gy: number;
  if (victim) {
    gx = victim.x;
    gy = victim.y;
  } else {
    let home = u.target !== undefined && u.target > 0 ? s.colonies[u.target - 1] : undefined;
    if (!home || !home.alive) {
      let far = Infinity;
      home = undefined;
      for (const c of s.colonies) {
        if (!c.alive) continue;
        const d = dist(s, u.x, u.y, (c.tower % w) + 1, ((c.tower / w) | 0) + 1);
        if (d < far) {
          far = d;
          home = c;
        }
      }
      u.target = home ? home.id : -1;
    }
    if (!home) return;
    gx = (home.tower % w) + 1;
    gy = ((home.tower / w) | 0) + 1;
  }
  // Without the living in sight, follow the reach map in, step by step, round water and rock.
  const field = !victim && u.target !== undefined && u.target > 0 ? s.deadFields[u.target - 1] : null;
  if (field && cell >= 0 && field[cell] > 0) {
    let best = -1;
    let bestValue = field[cell];
    for (let d = 0; d < 4; d++) {
      const n = neighbour(s, cell, d);
      if (n < 0 || field[n] < 0 || field[n] >= bestValue) continue;
      bestValue = field[n];
      best = n;
    }
    if (best >= 0) {
      moveToward(s, t, u, (best % w) + 0.5 + ((u.id % 5) - 2) * 0.08, ((best / w) | 0) + 0.5 + ((u.id % 7) - 3) * 0.06, def.speed);
      return;
    }
  }
  if ((u.wanderUntil ?? 0) > s.tick) {
    // Stumble sideways round whatever was in the way.
    const dx = deltaX(s, u.x, gx);
    const dy = deltaY(s, u.y, gy);
    const side = u.id % 2 === 0 ? 1 : -1;
    gx = u.x - dy * side;
    gy = u.y + dx * side;
  }
  if (!moveToward(s, t, u, gx, gy, def.speed) && (u.wanderUntil ?? 0) <= s.tick) u.wanderUntil = s.tick + 15 + (u.id % 10);
}

/** Does this kind of square match what a unit goes for? */
function matchesGoal(kind: number, goal: NonNullable<UnitTuning['goal']>): boolean {
  switch (goal) {
    case 'walls':
      return isWall(kind);
    case 'defences':
      return isTower(kind);
    case 'economy':
      return ECONOMY.includes(kind) || SCIENCE.includes(kind) || kind === Kind.Research;
    case 'army':
      return isProducer(kind);
  }
}

/**
 * The nearest square of the target colony a unit goes for (walls, defences, economy or army
 * buildings), within 12 squares, or -1. Remembered, and looked for again every two seconds.
 */
function goalSquare(s: GameState, u: Unit, victim: number, goal: NonNullable<UnitTuning['goal']>): number {
  const keep = u.target !== undefined && u.target >= 0 && s.owner[u.target] === victim && matchesGoal(s.kind[u.target], goal);
  if (keep && (s.tick + u.id) % 20 !== 0) return u.target as number;
  const r = 12;
  const cx = Math.floor(u.x);
  const cy = Math.floor(u.y);
  let best = -1;
  let bestD = Infinity;
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      const c = cellAt(s, x, y);
      if (c < 0 || s.owner[c] !== victim || !matchesGoal(s.kind[c], goal)) continue;
      const d = Math.hypot(x + 0.5 - u.x, y + 0.5 - u.y);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
  }
  u.target = best;
  return best;
}

/** A sapper's charge goes off against a square: the squares around it, and the enemies near it. */
function detonate(s: GameState, t: Tuning, u: Unit, def: UnitTuning, at: number, damage: number, blocks: Blocks, events: SimEvent[]): void {
  const w = s.width;
  const radius = def.splash ?? 1;
  const bx = (at % w) + 0.5;
  const by = ((at / w) | 0) + 0.5;
  blastSquares(s, t, u.owner, bx, by, radius, damage, events, true);
  forEachNearby(blocks, bx, by, radius, (o) => {
    if (o.owner !== u.owner && dist(s, bx, by, o.x, o.y) <= radius) o.hp -= damage / 3;
  });
  events.push({ type: 'blast', x: bx, y: by, radius, style: 'cannon' });
  u.hp = 0;
}

/**
 * A bomber's next target: one of the target colony's dearest buildings that no other bomber of
 * its colony is already flying at, so a squadron spreads its bombs instead of piling onto one.
 */
function bomberTarget(s: GameState, t: Tuning, u: Unit, victim: number): number {
  const taken = new Set<number>();
  for (const o of s.units) if (o !== u && o.owner === u.owner && o.type === UnitType.Bomber && o.target !== undefined && o.target >= 0) taken.add(o.target);
  const options: Array<[number, number]> = [];
  for (let c = 0; c < s.kind.length; c++) {
    if (s.owner[c] !== victim || taken.has(c)) continue;
    const kind = s.kind[c];
    if (kind === Kind.House || kind === Kind.Farm || kind === Kind.Tower || kind === Kind.Wall) continue;
    options.push([c, buildingTuning(t, kind)?.cost ?? 0]);
  }
  if (options.length === 0) return mostValuableBuilding(s, t, victim);
  options.sort((p, q) => q[1] - p[1]);
  return options[nextInt(s, Math.min(5, options.length))][0];
}

/** The most valuable building of a colony: the dearest one; the Center Tower only when nothing else is left. */
export function mostValuableBuilding(s: GameState, t: Tuning, owner: number): number {
  let best = -1;
  let bestValue = -1;
  for (let c = 0; c < s.kind.length; c++) {
    if (s.owner[c] !== owner) continue;
    const kind = s.kind[c];
    if (kind === Kind.House || kind === Kind.Farm) continue;
    const value = kind === Kind.Tower ? 0 : (buildingTuning(t, kind)?.cost ?? 0);
    if (value > bestValue) {
      bestValue = value;
      best = c;
    }
  }
  return best;
}

/** Drop every unit that died this tick. A fallen Titan turns to a volcano where it lies. */
export function removeDeadUnits(s: GameState, events: SimEvent[], t?: Tuning): void {
  let keep = 0;
  const titans: Unit[] = [];
  for (const u of s.units) {
    if (u.hp <= 0) {
      events.push({ type: 'unitDied', x: u.x, y: u.y, owner: u.owner, unitType: u.type });
      if (u.type === UnitType.Titan) titans.push(u);
      continue;
    }
    s.units[keep++] = u;
  }
  s.units.length = keep;
  for (const u of titans) {
    const raised = raiseMountains(s, u.x, u.y, (t ? unitTuning(t, UnitType.Titan).mountains : undefined) ?? 6, events);
    if (raised.length > 0) events.push({ type: 'blast', x: u.x, y: u.y, radius: 2.2, style: 'terrain' });
    // ...and erupts: a blast, then burning rocks raining on its enemies around it.
    // (The crater sits on the peak nearest where it fell.)
    const peak = raised[0];
    const vx = peak !== undefined ? (peak % s.width) + 0.5 : u.x;
    const vy = peak !== undefined ? ((peak / s.width) | 0) + 0.5 : u.y;
    if (t && u.owner > 0) wakeVolcano(s, t, vx, vy, u.owner, events);
  }
}

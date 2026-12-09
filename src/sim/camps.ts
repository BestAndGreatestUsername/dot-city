// Barbarian camps: stockades out in the wild, each guarded by a war band. They fight whoever
// comes close, and now and then a few go on a little raid against the nearest city. Any colony may send its army
// against a camp (the 'raid' order). Whoever lands the last blow chooses one of two champions:
// a mighty unit that stands guard beside its Center Tower for the rest of the game, and comes
// back a while after it falls.

import { NATIVE, unitMaxHp, unitTuning } from './catalog';
import { nextInt } from './rng';
import { refreshAround } from './state';
import { cellAt, cellOfPoint, deltaX, deltaY } from './topo';
import { CHAMPIONS, Kind, Terrain, TOWER_SIZE, UnitType, type Camp, type Colony, type GameState, type SimEvent, type Tuning, type Unit } from './types';

const { Warrior: W, Archer: A, Shield: S, Spearman: P, Knight: K, Giant: G, Mage: M } = UnitType;

/** Who guards a camp, by tier, in the order they turn out. */
const BANDS: number[][] = [
  [W, A, W, S, A, W, P, A],
  [W, A, P, W, K, A, S, W, A, P, K, W],
  [G, W, A, K, W, A, M, S, W, K, A, P, W, A, G, M],
];

/** The middle of a camp's stockade. */
export function campCentre(s: GameState, camp: Camp): [number, number] {
  return [(camp.cell % s.width) + 1, ((camp.cell / s.width) | 0) + 1];
}

/** How far a point is from a camp's stockade (0 inside it). */
export function campGap(s: GameState, camp: Camp, x: number, y: number): number {
  const [cx, cy] = campCentre(s, camp);
  // (The short way round, on a looping map.)
  const dx = Math.max(0, Math.abs(deltaX(s, cx, x)) - 1);
  const dy = Math.max(0, Math.abs(deltaY(s, cy, y)) - 1);
  return Math.hypot(dx, dy);
}

/** The open ground right round a camp's stockade: where an army stands to break it. */
export function campRing(s: GameState, camp: Camp): number[] {
  const w = s.width;
  const x0 = camp.cell % w;
  const y0 = (camp.cell / w) | 0;
  const ring: number[] = [];
  for (let dy = -1; dy <= 2; dy++) {
    for (let dx = -1; dx <= 2; dx++) {
      if (dx >= 0 && dx <= 1 && dy >= 0 && dy <= 1) continue;
      const c = cellAt(s, x0 + dx, y0 + dy);
      if (c >= 0 && (s.terrain[c] === Terrain.Grass || s.terrain[c] === Terrain.Forest)) ring.push(c);
    }
  }
  return ring;
}

/** Raise a camp with its 2x2 stockade at `cell`, and turn out its whole war band. */
export function addCamp(s: GameState, t: Tuning, cell: number, tier: number): Camp {
  const k = Math.max(1, Math.min(3, tier)) - 1;
  const camp: Camp = {
    cell,
    tier: k + 1,
    hp: t.camps.hp[k],
    maxHp: t.camps.hp[k],
    alive: true,
    guards: t.camps.guards[k],
    lastHitBy: 0,
    lastHit: -1000000,
    nextGuard: 0,
  };
  s.camps.push(camp);
  const index = s.camps.length;
  const w = s.width;
  const x0 = cell % w;
  const y0 = (cell / w) | 0;
  // No city grows within three squares of a standing camp.
  for (let dy = -3; dy <= 4; dy++) {
    for (let dx = -3; dx <= 4; dx++) {
      const c = cellAt(s, x0 + dx, y0 + dy);
      if (c < 0) continue;
      s.campZone[c] = index;
      if (dx >= 0 && dx <= 1 && dy >= 0 && dy <= 1) {
        s.campAt[c] = index;
        s.terrain[c] = Terrain.Grass;
      }
    }
  }
  for (let i = 0; i < camp.guards; i++) spawnGuard(s, t, index - 1, i);
  s.navDirty = true;
  return camp;
}

/** A guard's post: a spot on a ring round the camp, fixed by its id. */
export function guardPost(s: GameState, camp: Camp, id: number): [number, number] {
  const [cx, cy] = campCentre(s, camp);
  const a = (id * 2.399) % (Math.PI * 2);
  const r = 2.1 + (id % 3) * 0.45;
  return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
}

function standable(s: GameState, x: number, y: number): boolean {
  const c = cellOfPoint(s, x, y);
  return c >= 0 && s.campAt[c] === 0 && s.owner[c] === 0 && (s.terrain[c] === Terrain.Grass || s.terrain[c] === Terrain.Forest);
}

/** One guard comes out of the camp: the `slot`-th of its band. */
function spawnGuard(s: GameState, t: Tuning, campIndex: number, slot: number): void {
  const camp = s.camps[campIndex];
  const band = BANDS[camp.tier - 1];
  // Every fourth guard is a beast of the land round the camp: yetis in the snow, bears in autumn woods.
  const type = slot % 4 === 3 ? (NATIVE[s.biome[camp.cell]] ?? band[slot % band.length]) : band[slot % band.length];
  const id = s.nextUnitId++;
  let [x, y] = guardPost(s, camp, id);
  if (!standable(s, x, y)) {
    // Its post is under water or rock: take the first open spot round the stockade instead.
    const ring = campRing(s, camp);
    if (ring.length === 0) return;
    const c = ring[id % ring.length];
    x = (c % s.width) + 0.5;
    y = ((c / s.width) | 0) + 0.5;
  }
  const hp = unitTuning(t, type).hp * (t.camps.guardHealth[camp.tier - 1] ?? 1);
  s.units.push({
    id,
    owner: 0,
    type,
    x,
    y,
    hp,
    home: -1,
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
    camp: campIndex,
  });
}

/** Full health of a barbarian guard. */
export function guardMaxHp(t: Tuning, s: GameState, u: Unit): number {
  const camp = u.camp !== undefined && u.camp >= 0 ? s.camps[u.camp] : undefined;
  return unitTuning(t, u.type).hp * (camp ? (t.camps.guardHealth[camp.tier - 1] ?? 1) : 1);
}

/** A colony's unit strikes a camp's stockade. */
export function hitCamp(s: GameState, t: Tuning, index: number, owner: number, damage: number, events: SimEvent[]): void {
  const camp = s.camps[index];
  if (!camp || !camp.alive || damage <= 0) return;
  camp.hp -= damage;
  camp.lastHitBy = owner;
  camp.lastHit = s.tick;
  if (camp.hp <= 0) destroyCamp(s, t, index, events);
}

/** A camp falls: its band scatters, the ground opens to cities, and its destroyer wins a champion. */
function destroyCamp(s: GameState, t: Tuning, index: number, events: SimEvent[]): void {
  const camp = s.camps[index];
  camp.alive = false;
  camp.hp = 0;
  for (const u of s.units) if (u.owner === 0 && u.camp === index) u.hp = 0;
  const zone: number[] = [];
  for (let c = 0; c < s.campZone.length; c++) {
    if (s.campZone[c] !== index + 1) continue;
    s.campZone[c] = 0;
    s.campAt[c] = 0;
    zone.push(c);
  }
  // The ground round it can be grown into now.
  for (const c of zone) refreshAround(s, c);
  for (const colony of s.colonies) {
    if (colony.campOrder === index + 1) {
      colony.campOrder = 0;
      colony.nav.camp = null;
    }
    // The way home is worked out again too: the camp's ground is open now.
    colony.nav.homeTick = -1000000;
  }
  s.navDirty = true;
  s.navTick = -1000000;
  const [x, y] = campCentre(s, camp);
  events.push({ type: 'campDestroyed', camp: index, owner: camp.lastHitBy, x, y });
  const winner = s.colonies[camp.lastHitBy - 1];
  if (!winner || !winner.alive) return;
  // An offer still waiting is settled first (its first champion), so none is ever lost.
  if (winner.championOffer) takeChampion(s, t, winner, 0, events);
  winner.championOffer = rollChampions(s, winner);
}

/** Two different champions, favouring ones the colony does not have yet. */
function rollChampions(s: GameState, colony: Colony): number[] {
  const owned = new Set(colony.champions.map((c) => c.type));
  const fresh = CHAMPIONS.filter((c) => !owned.has(c));
  const pool = fresh.length >= 2 ? fresh : CHAMPIONS.slice();
  const first = pool.splice(nextInt(s, pool.length), 1)[0];
  const second = pool[nextInt(s, pool.length)];
  return [first, second];
}

/** The colony takes champion `choice` of its offer. Returns false if there is no such offer. */
export function takeChampion(s: GameState, t: Tuning, colony: Colony, choice: number, events: SimEvent[]): boolean {
  const offer = colony.championOffer;
  if (!offer || choice < 0 || choice >= offer.length) return false;
  colony.championOffer = null;
  colony.champions.push({ type: offer[choice], back: 0 });
  spawnChampion(s, t, colony, colony.champions.length - 1, events);
  return true;
}

/** Is this unit a champion? (Champions are kept by a slot, not a barracks: home is -2 - slot.) */
export function isChampion(u: Unit): boolean {
  return u.home <= -2;
}

/** Where a champion stands guard: beside the Center Tower, each on its own side. */
export function championPost(s: GameState, colony: Colony, slot: number): [number, number] {
  const w = s.width;
  const cx = (colony.tower % w) + TOWER_SIZE / 2;
  const cy = ((colony.tower / w) | 0) + TOWER_SIZE / 2;
  const a = slot * 2.2 + 0.6;
  return [cx + Math.cos(a) * 2.1, cy + Math.sin(a) * 2.1];
}

function spawnChampion(s: GameState, t: Tuning, colony: Colony, slot: number, events: SimEvent[]): void {
  const type = colony.champions[slot].type;
  let [x, y] = championPost(s, colony, slot);
  const w = s.width;
  // Its post is built over or under water: step out of the tower's ring until there is room.
  const open = (px: number, py: number) => {
    const c = cellOfPoint(s, px, py);
    return c >= 0 && (s.owner[c] === 0 || s.owner[c] === colony.id) && s.terrain[c] !== Terrain.Water && s.terrain[c] !== Terrain.Mountain && s.kind[c] !== Kind.Tower;
  };
  if (!open(x, y)) {
    const tx = (colony.tower % w) + 1;
    const ty = ((colony.tower / w) | 0) + 1;
    for (let r = 1.6; r < 6 && !open(x, y); r += 0.7) {
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2 + slot;
        if (open(tx + Math.cos(a) * r, ty + Math.sin(a) * r)) {
          x = tx + Math.cos(a) * r;
          y = ty + Math.sin(a) * r;
          break;
        }
      }
    }
  }
  const hp = unitMaxHp(t, colony, type);
  s.units.push({
    id: s.nextUnitId++,
    owner: colony.id,
    type,
    x,
    y,
    hp,
    home: -2 - slot,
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
  if (!colony.nav.home) s.navDirty = true;
  events.push({ type: 'champion', owner: colony.id, unitType: type, x, y });
}

/**
 * Every tick: camps left alone mend and turn out new guards; fallen champions come back after a
 * while. (Rivals take a champion as soon as one is offered.)
 */
export function stepCamps(s: GameState, t: Tuning, events: SimEvent[]): void {
  const ct = t.camps;
  if (s.camps.length > 0) {
    const standing = new Array<number>(s.camps.length).fill(0);
    for (const u of s.units) if (u.owner === 0 && u.camp !== undefined && u.camp >= 0 && u.hp > 0) standing[u.camp]++;
    const quiet = ct.quietSeconds * t.tickRate;
    s.camps.forEach((camp, i) => {
      if (!camp.alive || s.tick - camp.lastHit < quiet) return;
      camp.hp = Math.min(camp.maxHp, camp.hp + (camp.maxHp * ct.regenPerSecond) / t.tickRate);
      if (standing[i] < camp.guards && s.tick >= camp.nextGuard) {
        spawnGuard(s, t, i, standing[i]);
        camp.nextGuard = s.tick + Math.round(ct.respawnSeconds * t.tickRate);
      }
      stepRaids(s, t, camp, i, standing[i]);
    });
  }
  let any = false;
  for (const colony of s.colonies) if (colony.champions.length > 0 || colony.championOffer) any = true;
  if (!any) return;
  const living = new Set<string>();
  for (const u of s.units) if (u.home <= -2 && u.hp > 0) living.add(`${u.owner}:${-2 - u.home}`);
  for (const colony of s.colonies) {
    if (!colony.alive) continue;
    if (colony.championOffer && s.bots.includes(colony.id)) takeChampion(s, t, colony, nextInt(s, 2), events);
    colony.champions.forEach((slot, i) => {
      if (living.has(`${colony.id}:${i}`)) return;
      if (slot.back === 0) slot.back = s.tick + Math.round(ct.championBackSeconds * t.tickRate);
      else if (s.tick >= slot.back) {
        slot.back = 0;
        spawnChampion(s, t, colony, i, events);
      }
    });
  }
}

/**
 * Now and then a camp sends a few of its guards on a little raid against the nearest city: they
 * break some of its outer squares and go home. Not in the first minutes, and never in Sandbox.
 */
function stepRaids(s: GameState, t: Tuning, camp: Camp, index: number, standing: number): void {
  const ct = t.camps;
  const every = ct.raidEverySeconds;
  if (!every || s.mode === 'sandbox' || s.mapType === 'custom') return;
  const rate = t.tickRate;
  const gap = () => Math.round((every[0] + nextInt(s, Math.max(1, every[1] - every[0] + 1))) * rate);
  if (!camp.nextRaid) {
    camp.nextRaid = Math.round((ct.raidGraceSeconds ?? 0) * rate) + gap();
    return;
  }
  if (s.tick < camp.nextRaid) return;
  camp.nextRaid = s.tick + gap();
  if (standing < 3) return;
  // The nearest city within reach, measured to its outermost squares.
  const [cx, cy] = campCentre(s, camp);
  const reach = ct.raidReach ?? 24;
  let victim = 0;
  let best = reach;
  for (const colony of s.colonies) {
    if (!colony.alive) continue;
    for (const c of colony.edge) {
      const d = Math.hypot(deltaX(s, cx, (c % s.width) + 0.5), deltaY(s, cy, ((c / s.width) | 0) + 0.5));
      if (d < best) {
        best = d;
        victim = colony.id;
      }
    }
  }
  if (victim === 0) return;
  // A small band: one more than the camp's tier, from the guards still at their posts.
  let sent = 0;
  const band = camp.tier + 1;
  const until = s.tick + Math.round((ct.raidSeconds ?? 30) * rate);
  for (const u of s.units) {
    if (sent >= band) break;
    if (u.owner !== 0 || u.camp !== index || u.hp <= 0 || u.raid || u.type === UnitType.Giant) continue;
    u.raid = victim;
    u.raidUntil = until;
    u.target = -1;
    sent++;
  }
}

/** How strong a camp's band is, in the AI's army weights (see ai.ts). */
export function campStrength(s: GameState, index: number, weight: (type: number) => number): number {
  let total = 0;
  for (const u of s.units) if (u.owner === 0 && u.camp === index && u.hp > 0) total += weight(u.type);
  const camp = s.camps[index];
  return total * (1 + (camp.tier - 1) * 0.35);
}

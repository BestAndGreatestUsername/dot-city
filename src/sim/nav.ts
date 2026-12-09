// Pathfinding. Each colony's units share a few "flow fields": for every cell, the time it
// takes to reach the goal from there. A unit simply steps to the neighbour with the lowest time.
//
// D11: a unit walks freely over its own colony's squares (walls included) and over empty
// ground and rubble. Another colony's square is solid. Rather than treating solid squares as
// impassable, the field charges the time needed to destroy them, so "go around the wall" and
// "break through the wall" are compared by the same search.

import { campRing } from './camps';
import { isAttacking, isProducer, towerRange, unitTuning } from './catalog';
import { campWater, coastGoals, seaField, yardWater } from './sea';
import { healthAt, isActive } from './health';
import { cellAt, step } from './topo';
import { Kind, Terrain, TOWER_SIZE, UnitType, type Colony, type ColonyNav, type GameState, type Tuning, type UnitTuning } from './types';

/** Could a unit of this colony stand on this cell right now? */
export function passableFor(s: GameState, c: number, owner: number): boolean {
  // Water and stone stop every ground unit. (Aircraft fly over both; sappers blast stone away.)
  // A colony with the Roads breakthrough has cut passes through the mountains.
  const ground = s.terrain[c];
  if (ground === Terrain.Water) return false;
  if (ground === Terrain.Mountain && !((s.colonies[owner - 1]?.mods.roads ?? 0) > 0)) return false;
  // A barbarian camp's stockade: nobody walks through it.
  if (s.campAt[c] !== 0) return false;
  const o = s.owner[c];
  return o === 0 || o === owner;
}

/** Open ground underfoot, whoever's land it is: no water, rock (unless Roads) or stockade. Haulers walk on this. */
export function groundFor(s: GameState, c: number, owner: number): boolean {
  const ground = s.terrain[c];
  if (ground === Terrain.Water) return false;
  if (ground === Terrain.Mountain && !((s.colonies[owner - 1]?.mods.roads ?? 0) > 0)) return false;
  return s.campAt[c] === 0;
}

/** Is this cell a square of some other colony, which must be destroyed to get through? */
export function solidFor(s: GameState, c: number, owner: number): boolean {
  const o = s.owner[c];
  return o !== 0 && o !== owner;
}

export function terrainSpeed(s: GameState, t: Tuning, c: number): number {
  const terrain = s.terrain[c];
  if (terrain === Terrain.Forest) return t.combat.forestSpeed;
  if (terrain === Terrain.Mountain) return t.combat.mountainSpeed;
  return 1;
}

// A small binary heap of (time, cell) pairs.
class Heap {
  private time: Float32Array;
  private cell: Int32Array;
  size = 0;

  constructor(capacity: number) {
    this.time = new Float32Array(capacity);
    this.cell = new Int32Array(capacity);
  }

  push(time: number, cell: number): void {
    if (this.size === this.time.length) {
      const moreTime = new Float32Array(this.size * 2);
      const moreCell = new Int32Array(this.size * 2);
      moreTime.set(this.time);
      moreCell.set(this.cell);
      this.time = moreTime;
      this.cell = moreCell;
    }
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.time[parent] <= time) break;
      this.time[i] = this.time[parent];
      this.cell[i] = this.cell[parent];
      i = parent;
    }
    this.time[i] = time;
    this.cell[i] = cell;
  }

  /** Removes the smallest entry and returns its cell; its time is left in `lastTime`. */
  lastTime = 0;
  pop(): number {
    const topCell = this.cell[0];
    this.lastTime = this.time[0];
    const n = --this.size;
    const time = this.time[n];
    const cell = this.cell[n];
    if (n > 0) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= n) break;
        if (child + 1 < n && this.time[child + 1] < this.time[child]) child++;
        if (this.time[child] >= time) break;
        this.time[i] = this.time[child];
        this.cell[i] = this.cell[child];
        i = child;
      }
      this.time[i] = time;
      this.cell[i] = cell;
    }
    return topCell;
  }
}

export interface FieldOptions {
  owner: number;
  unit: UnitTuning;
  /** Squares of this colony are broken through at normal cost; others cost more. 0 = break nothing. */
  target: number;
  /** Sappers: mountains are not walls but ground they blast open, at this extra time each (walked like grass). */
  rock?: number;
  /** Roads breakthrough: mountains are open ground for this colony. */
  roads?: boolean;
}

/**
 * Time-to-goal for every cell, by Dijkstra outward from the goals.
 * Cells from which the goal cannot be reached keep Infinity.
 */
export function computeField(s: GameState, t: Tuning, goals: number[], o: FieldOptions): Float32Array {
  const n = s.kind.length;
  const field = new Float32Array(n).fill(Infinity);
  const isGoal = new Uint8Array(n);
  const heap = new Heap(n);
  for (const g of goals) {
    if (isGoal[g]) continue;
    isGoal[g] = 1;
    field[g] = 0;
    heap.push(0, g);
  }
  const dps = (o.unit.damage / o.unit.cooldownSeconds) * t.combat.breachGroup;

  /** Time for a unit standing next to `c` to end up standing on it. */
  const enterCost = (c: number): number => {
    if (isGoal[c]) return 0.01;
    const blast = s.terrain[c] === Terrain.Mountain && !o.roads && o.rock !== undefined;
    let cost = 1 / (o.unit.speed * (o.roads || blast ? 1 : terrainSpeed(s, t, c)));
    if (blast) cost += o.rock ?? 0;
    const owner = s.owner[c];
    if (owner !== 0 && owner !== o.owner) {
      if (o.target === 0) return Infinity;
      const penalty = owner === o.target ? 1 : t.combat.thirdPartyPenalty;
      cost += (healthAt(s, c) / dps) * penalty;
    }
    return cost;
  };

  while (heap.size > 0) {
    const u = heap.pop();
    const du = heap.lastTime;
    if (du > field[u]) continue;
    const cost = enterCost(u);
    if (cost === Infinity) continue;
    // The field stores 32-bit floats: round here too, or the stale-entry check above
    // would compare a 64-bit time against its own rounded copy and reject it.
    const next = Math.fround(du + cost);
    for (let dir = 0; dir < 4; dir++) {
      const v = step(s, u, dir);
      if (v < 0) continue;
      // Nobody can ever stand in water, so no path may pass through it.
      // Nobody walks on water; only sappers' fields go through stone.
      if (s.terrain[v] === Terrain.Mountain && o.rock === undefined && !o.roads) continue;
      if (s.terrain[v] === Terrain.Water || s.campAt[v] !== 0) continue;
      if (next < field[v]) {
        field[v] = next;
        heap.push(next, v);
      }
    }
  }
  return field;
}

/** Cells a colony's defences can currently shoot at: around its tower and its finished crossbow towers. */
export function defendedCells(s: GameState, t: Tuning, owner: number): Uint8Array {
  const covered = new Uint8Array(s.kind.length);
  const colony = s.colonies[owner - 1];
  if (!colony.alive) return covered;
  const w = s.width;
  const mark = (cx: number, cy: number, range: number) => {
    const r = Math.ceil(range);
    const x0 = Math.floor(cx);
    const y0 = Math.floor(cy);
    for (let y = y0 - r; y <= y0 + r; y++) {
      for (let x = x0 - r; x <= x0 + r; x++) {
        const c = cellAt(s, x, y);
        if (c >= 0 && Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= range) covered[c] = 1;
      }
    }
  };
  mark((colony.tower % w) + TOWER_SIZE / 2, ((colony.tower / w) | 0) + TOWER_SIZE / 2, t.defence.tower.range);
  for (const c of s.military) {
    if (s.owner[c] !== owner || !isAttacking(s.kind[c]) || !isActive(s, c)) continue;
    mark((c % w) + 0.5, ((c / w) | 0) + 0.5, towerRange(t, colony, s.kind[c]));
  }
  return covered;
}

/** D14: the houses hounds go for: the target's houses that no defence can reach, if there are any. */
export function raidGoals(s: GameState, t: Tuning, target: number): number[] {
  const covered = defendedCells(s, t, target);
  const exposed: number[] = [];
  const all: number[] = [];
  for (let c = 0; c < s.kind.length; c++) {
    if (s.owner[c] !== target || s.kind[c] !== Kind.House) continue;
    all.push(c);
    if (!covered[c]) exposed.push(c);
  }
  return exposed.length > 0 ? exposed : all;
}

const HOME_REFRESH_TICKS = 50;

/** Rebuild every colony's fields if the map changed, at most once per interval. */
export function refreshNav(s: GameState, t: Tuning): void {
  if (!s.navDirty || s.tick - s.navTick < t.combat.navIntervalTicks) return;
  s.navDirty = false;
  s.navTick = s.tick;

  const hasUnits = new Uint8Array(s.colonies.length + 1);
  for (const u of s.units) hasUnits[u.owner] = 1;

  for (const colony of s.colonies) {
    if (!colony.alive || !hasUnits[colony.id]) {
      colony.nav = { tower: null, raid: null, home: null };
      continue;
    }
    // Home: this colony's own barracks and yards, or its tower if it has none left.
    // The way home runs through a colony's own land, which rarely changes in a way that
    // matters, so this field is refreshed far less often than the attack fields.
    if (!colony.nav.home || s.tick - (colony.nav.homeTick ?? -1000000) >= HOME_REFRESH_TICKS) {
      const homes = s.military.filter((c) => s.owner[c] === colony.id && isProducer(s.kind[c]));
      colony.nav.home = computeField(s, t, homes.length > 0 ? homes : colony.towerCells, {
        owner: colony.id,
        unit: t.units.shield,
        target: 0,
        roads: colony.mods.roads > 0,
      });
      colony.nav.homeTick = s.tick;
    }

    // Warships sail by fields of their own, over water only: home to their yards, out to the target's coast.
    const warships = s.units.some((u) => u.owner === colony.id && u.type !== UnitType.FishingBoat && unitTuning(t, u.type).naval === true);
    colony.nav.seaHome = warships ? seaField(s, yardWater(s, colony.id)) : null;
    const sappers = s.units.some((u) => u.owner === colony.id && u.type === UnitType.Sapper);
    targetFields(s, t, colony, colony.nav, colony.order, colony.campOrder, warships, sappers);
    // Units still out on an earlier order keep going there: fields for those targets too.
    const now = orderCode(colony);
    const held = new Map<number, ColonyNav>();
    for (const u of s.units) {
      const code = u.owner === colony.id && u.hp > 0 ? (u.assign ?? 0) : 0;
      if (code === 0 || code === now || held.has(code)) continue;
      const nav: ColonyNav = { tower: null, raid: null, home: colony.nav.home, seaHome: colony.nav.seaHome, homeTick: colony.nav.homeTick };
      targetFields(s, t, colony, nav, code > 0 ? code : 0, code < 0 ? -code : 0, warships, sappers);
      held.set(code, nav);
    }
    colony.nav.held = held;
  }
}

/** A colony's order as one number: the colony it attacks, minus the camp it raids, or 0 on Hold. */
export function orderCode(colony: Colony): number {
  return colony.order > 0 ? colony.order : colony.campOrder > 0 ? -colony.campOrder : 0;
}

/** Is the target behind this order code still standing? */
export function targetStands(s: GameState, code: number): boolean {
  if (code > 0) return s.colonies[code - 1]?.alive === true;
  if (code < 0) return s.camps[-code - 1]?.alive === true;
  return false;
}

/** The ways out to one target (a colony, or a camp), for a colony's units. */
function targetFields(s: GameState, t: Tuning, colony: Colony, nav: ColonyNav, order: number, campOrder: number, warships: boolean, sappers: boolean): void {
  const roads = colony.mods.roads > 0;
  // Sent against a barbarian camp: the way to the ground round its stockade.
  const camp = order === 0 && campOrder > 0 ? s.camps[campOrder - 1] : undefined;
  nav.camp = camp && camp.alive ? computeField(s, t, campRing(s, camp), { owner: colony.id, unit: t.units.shield, target: 0, roads }) : null;
  const target = order > 0 ? s.colonies[order - 1] : null;
  // Warships go for the target's coast, or for the water by a camp (if any is close enough).
  const campSea = warships && camp && camp.alive ? campWater(s, camp) : [];
  nav.sea = warships && target && target.alive ? seaField(s, coastGoals(s, target.id)) : campSea.length > 0 ? seaField(s, campSea) : null;
  if (!target || !target.alive) {
    nav.tower = null;
    nav.rock = null;
    nav.raid = null;
    return;
  }
  nav.tower = computeField(s, t, target.towerCells, { owner: colony.id, unit: t.units.shield, target: target.id, roads });
  // Sappers get a field of their own that runs straight through mountains: a ridge in the way
  // is blasted open rather than walked round, unless going round is barely longer.
  nav.rock = sappers ? computeField(s, t, target.towerCells, { owner: colony.id, unit: t.units.sapper, target: target.id, rock: 0.4, roads }) : null;
  const houses = raidGoals(s, t, target.id);
  nav.raid = houses.length > 0 ? computeField(s, t, houses, { owner: colony.id, unit: t.units.hound, target: target.id, roads }) : null;
}

export { unitTuning };

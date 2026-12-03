// The fifth wave: growth that keeps going, heavy units, and buildings that change how enemies
// act and how the land lies.

import { describe, expect, it } from 'vitest';
import tuningJson from '../src/data/tuning.json';
import { PRODUCERS, unitTuning } from '../src/sim/catalog';
import { buildingYield } from '../src/sim/economy';
import { sprawlFactor, sprawlSizeOf } from '../src/sim/growth';
import { maxHealthAt } from '../src/sim/health';
import { step } from '../src/sim/sim';
import { addColony, createEmptyState, refreshAround } from '../src/sim/state';
import { stepDefences } from '../src/sim/towers';
import { Kind, Terrain, UnitType, type GameState, type SimEvent, type Tuning, type Unit } from '../src/sim/types';

const tuning = tuningJson as Tuning;
const calm: Tuning = structuredClone(tuning);
calm.growth.localEdgeRatePerSecond = 0;

const W = 40;
const H = 12;
const at = (x: number, y: number) => y * W + x;

function board(): GameState {
  const s = createEmptyState(W, H, 33, 'local');
  addColony(s, at(1, 5), calm);
  addColony(s, at(37, 5), calm);
  return s;
}

function place(s: GameState, x: number, y: number, owner: number, kind: number): number {
  const c = at(x, y);
  const colony = s.colonies[owner - 1];
  s.kind[c] = kind;
  s.owner[c] = owner;
  if (kind === Kind.House) colony.houses++;
  else {
    colony.buildings++;
    colony.counts[kind]++;
    if (!colony.unlocked.includes(kind)) colony.unlocked.push(kind);
    if (PRODUCERS.includes(kind) || kind >= Kind.Ballista || kind === Kind.Crossbow) s.military.push(c);
  }
  s.hp[c] = maxHealthAt(s, calm, c);
  s.vigor[c] = 1;
  refreshAround(s, c);
  s.navDirty = true;
  return c;
}

function unit(s: GameState, owner: number, type: number, x: number, y: number, hp?: number): Unit {
  const u: Unit = { id: s.nextUnitId++, owner, type, x, y, hp: hp ?? unitTuning(calm, type).hp, home: -1, cooldown: 0, facing: 1 };
  s.units.push(u);
  s.navDirty = true;
  return u;
}

function run(s: GameState, ticks: number): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) step(s, calm, events);
  return events;
}

function defend(s: GameState, ticks: number): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    stepDefences(s, calm, events);
    s.tick++;
  }
  return events;
}

describe('growth instead of a discovery', () => {
  it('also moves out the size at which the city slows down', () => {
    const s = board();
    const colony = s.colonies[0];
    const base = sprawlSizeOf(colony, calm);
    colony.houses = 300;
    const before = sprawlFactor(colony, calm);
    colony.boosts = 2;
    expect(sprawlSizeOf(colony, calm)).toBeCloseTo(base * (1 + 2 * calm.research.growthSprawl!), 5);
    expect(sprawlFactor(colony, calm)).toBeGreaterThan(before);
  });
});

describe('heavy units', () => {
  it('a golem mends itself even in battle', () => {
    const s = board();
    const golem = unit(s, 1, UnitType.Golem, 10.5, 5.5, 100);
    run(s, 30);
    expect(golem.hp).toBeGreaterThan(100 + 2 * unitTuning(calm, UnitType.Golem).regen!);
  });

  it('a war elephant tramples the enemies it walks through', () => {
    const s = board();
    s.colonies[0].order = 2;
    unit(s, 1, UnitType.Elephant, 12.5, 5.5);
    const foe = unit(s, 2, UnitType.Warrior, 13.2, 5.5, 500);
    foe.stunUntil = 1000;
    run(s, 20);
    expect(foe.hp).toBeLessThan(500 - 2 * unitTuning(calm, UnitType.Elephant).damage);
  });

  it('nothing stuns or frightens a juggernaut', () => {
    const s = board();
    place(s, 12, 5, 2, Kind.EMP);
    place(s, 12, 7, 2, Kind.DreadTotem);
    const jug = unit(s, 1, UnitType.Juggernaut, 14.5, 5.5, 5000);
    const warrior = unit(s, 1, UnitType.Warrior, 14.5, 6.5, 5000);
    defend(s, 1);
    expect(warrior.stunUntil).toBeGreaterThan(0);
    run(s, 1);
    expect(jug.stunUntil).toBe(0);
    expect(jug.fleeUntil).toBe(0);
  });

  it('a mech burns the whole crowd round its target', () => {
    const s = board();
    unit(s, 1, UnitType.Mech, 15.5, 5.5);
    const crowd = [unit(s, 2, UnitType.Warrior, 17.5, 5.5, 500), unit(s, 2, UnitType.Warrior, 17.9, 5.9, 500), unit(s, 2, UnitType.Warrior, 17.6, 5.0, 500)];
    for (const u of crowd) u.stunUntil = 1000;
    run(s, 12);
    for (const u of crowd) expect(u.hp).toBeLessThan(500);
  });
});

describe('buildings that change how enemies act', () => {
  it('attackers go for a Decoy near them first', () => {
    const s = board();
    const decoy = place(s, 24, 5, 2, Kind.Decoy);
    s.colonies[0].order = 2;
    unit(s, 1, UnitType.Warrior, 21.5, 5.5);
    const before = s.hp[decoy];
    run(s, 60);
    expect(s.hp[decoy]).toBeLessThan(before);
  });

  it('a Dread Totem sends attackers running', () => {
    const s = board();
    place(s, 12, 5, 1, Kind.DreadTotem);
    s.colonies[1].order = 1;
    const foe = unit(s, 2, UnitType.Warrior, 14.5, 5.5, 500);
    defend(s, 1);
    expect(foe.fleeUntil).toBeGreaterThan(0);
    const x = foe.x;
    for (let i = 0; i < 10; i++) step(s, calm, []);
    expect(foe.x).toBeGreaterThan(x);
  });
});

describe('buildings that change the land', () => {
  it('land shapers pay for every square they reshape, and earn a steady income too', () => {
    const s = board();
    s.terrain[at(16, 6)] = Terrain.Mountain;
    const quarry = place(s, 15, 5, 1, Kind.Terraformer);
    const before = s.colonies[0].gold;
    defend(s, 1);
    expect(s.colonies[0].gold - before).toBeCloseTo(calm.unlockables.terraformer.yield!, 5);
    expect(buildingYield(s, calm, quarry, 1, Kind.Terraformer).gold).toBeCloseTo(calm.unlockables.terraformer.gold!, 5);
  });

  it('a Causeway fills in water from the shore out', () => {
    const s = board();
    for (let y = 0; y < H; y++) for (const x of [17, 18]) s.terrain[at(x, y)] = Terrain.Water;
    place(s, 15, 5, 1, Kind.Causeway);
    const events = defend(s, 1);
    expect(s.terrain[at(17, 5)]).toBe(Terrain.Grass);
    expect(s.terrain[at(18, 5)]).toBe(Terrain.Water);
    expect(events.some((e) => e.type === 'terrain')).toBe(true);
  });

  it('a Terraformer levels the mountains around it', () => {
    const s = board();
    s.terrain[at(16, 6)] = Terrain.Mountain;
    place(s, 15, 5, 1, Kind.Terraformer);
    defend(s, 1);
    expect(s.terrain[at(16, 6)]).toBe(Terrain.Grass);
  });
});

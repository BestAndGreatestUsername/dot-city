// The fourth wave: evasive assassins, wall-based playstyles, new units, buildings and modifiers.

import { describe, expect, it } from 'vitest';
import tuningJson from '../src/data/tuning.json';
import { DOCTRINES } from '../src/sim/ai';
import { PRODUCERS, unitTuning } from '../src/sim/catalog';
import { buildingYield } from '../src/sim/economy';
import { maxHealthAt } from '../src/sim/health';
import { applyChoice, RESEARCH } from '../src/sim/research';
import { step } from '../src/sim/sim';
import { addColony, createEmptyState, createGame, refreshAround } from '../src/sim/state';
import { stepDefences } from '../src/sim/towers';
import { DOCTRINE_COUNT, Kind, Terrain, UnitType, type GameState, type SimEvent, type Tuning, type Unit } from '../src/sim/types';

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

const U = calm.unlockables;

/** The player takes a discovery (or modifier) at once. */
function take(s: GameState, id: string): void {
  const colony = s.colonies[0];
  colony.offer = [id];
  colony.pendingDraws++;
  applyChoice(s, calm, colony, 0, []);
}

describe('assassins', () => {
  it('slip round enemy troops on the attack instead of fighting them', () => {
    const s = board();
    s.colonies[0].order = 2;
    const sneak = unit(s, 1, UnitType.Assassin, 14.5, 5.5);
    // A guard standing right on the way, frozen in place so it cannot give chase.
    const guard = unit(s, 2, UnitType.Shield, 18.5, 5.5, 1000);
    guard.stunUntil = 100000;
    let closest = Infinity;
    for (let i = 0; i < 80; i++) {
      step(s, calm, []);
      closest = Math.min(closest, Math.hypot(sneak.x - guard.x, sneak.y - guard.y));
    }
    expect(guard.hp).toBe(1000);
    expect(closest).toBeGreaterThan(1.2);
    expect(sneak.x).toBeGreaterThan(20);
  });
});

describe('playstyles', () => {
  it('sixteen playstyles, each its own, with many ways to use walls (or not)', () => {
    expect(DOCTRINES.length).toBe(DOCTRINE_COUNT);
    expect(new Set(DOCTRINES.map((d) => d.name)).size).toBe(DOCTRINES.length);
    const styles = new Set(DOCTRINES.map((d) => d.walls ?? 'keep'));
    for (const w of ['keep', 'rings', 'border', 'maze', 'nests', 'none']) expect(styles.has(w as never), w).toBe(true);
  });

  it('every rival in a seven-rival game gets a different playstyle', () => {
    const s = createGame({ seed: 12, model: 'local', colonies: 8, tuning, bots: [2, 3, 4, 5, 6, 7, 8] });
    const picked = s.colonies.slice(1).map((c) => c.doctrine);
    expect(new Set(picked).size).toBe(7);
  });

  it('in a real game, wall-loving and wall-less rivals build their cities very differently', () => {
    const s = createGame({ seed: 21, model: 'local', colonies: 6, tuning, bots: [1, 2, 3, 4, 5, 6], aiAttacks: false });
    const by = (name: string) => DOCTRINES.findIndex((d) => d.name === name);
    const names = ['Citadel', 'Palisade', 'Labyrinth', 'Saboteurs', 'Sprawl', 'Gunline'];
    names.forEach((n, i) => (s.colonies[i].doctrine = by(n)));
    for (let i = 0; i < 6000; i++) step(s, tuning, []);
    const walls = (i: number) => s.colonies[i].counts[Kind.Wall] + s.colonies[i].counts[Kind.Bastion] + s.colonies[i].counts[Kind.Thorns];
    expect(walls(3)).toBe(0); // Saboteurs
    expect(walls(4)).toBe(0); // Sprawl
    expect(walls(0)).toBeGreaterThan(10); // Citadel
    expect(walls(1) + walls(2) + walls(5)).toBeGreaterThan(10);
    // The Sprawl keeps far more of its city as houses than the Citadel.
    const houseShare = (i: number) => s.colonies[i].houses / (s.colonies[i].houses + s.colonies[i].buildings);
    expect(houseShare(4)).toBeGreaterThan(houseShare(0));
  }, 120000);
});

describe('new units', () => {
  it('a flamethrower burns the whole crowd round its target', () => {
    const s = board();
    unit(s, 1, UnitType.Flamer, 15.5, 5.5);
    const crowd = [unit(s, 2, UnitType.Warrior, 17.5, 5.5, 500), unit(s, 2, UnitType.Warrior, 17.9, 5.9, 500), unit(s, 2, UnitType.Warrior, 17.2, 5.2, 500)];
    for (const u of crowd) u.stunUntil = 1000;
    run(s, 12);
    for (const u of crowd) expect(u.hp).toBeLessThan(500);
  });

  it('a sniper picks off the healer behind the front line first', () => {
    const s = board();
    unit(s, 1, UnitType.Sniper, 12.5, 5.5);
    const front = unit(s, 2, UnitType.Warrior, 17.5, 5.5, 500);
    const monk = unit(s, 2, UnitType.Monk, 19.0, 5.5, 500);
    front.stunUntil = 1000;
    monk.stunUntil = 1000;
    run(s, 5);
    expect(monk.hp).toBeLessThan(500);
    expect(front.hp).toBe(500);
  });

  it('engineers mend damaged buildings at home', () => {
    const s = board();
    const wall = place(s, 8, 5, 1, Kind.Wall);
    s.hp[wall] = 100;
    unit(s, 1, UnitType.Engineer, 5.5, 5.5);
    run(s, 60);
    expect(s.hp[wall]).toBeGreaterThan(200);
  });
});

describe('new buildings', () => {
  it('the Volley Tower shoots three enemies at once', () => {
    const s = board();
    place(s, 12, 5, 1, Kind.Volley);
    const foes = [unit(s, 2, UnitType.Warrior, 15.5, 5.5, 500), unit(s, 2, UnitType.Warrior, 15.5, 6.5, 500), unit(s, 2, UnitType.Warrior, 14.5, 4.5, 500), unit(s, 2, UnitType.Warrior, 16.5, 7.5, 500)];
    const events: SimEvent[] = [];
    stepDefences(s, calm, events);
    expect(foes.filter((u) => u.hp < 500).length).toBe(3);
  });

  it('a Harbor earns for every square of water within 3; an Archive for every discovery made', () => {
    const s = board();
    for (let x = 10; x <= 16; x++) s.terrain[at(x, 10)] = Terrain.Water;
    const harbor = place(s, 13, 8, 1, Kind.Harbor);
    expect(buildingYield(s, calm, harbor, 1, Kind.Harbor).gold).toBeCloseTo(U.harbor.gold! + 7 * U.harbor.per!, 5);
    const archive = place(s, 20, 5, 1, Kind.Archive);
    s.colonies[0].picks.push('ballista', 'flame', 'bell');
    expect(buildingYield(s, calm, archive, 1, Kind.Archive).science).toBeCloseTo(U.archive.science! + 3 * U.archive.per!, 5);
  });
});

describe('new modifiers', () => {
  it('there are at least 44 modifiers, all general', () => {
    expect(RESEARCH.filter((o) => o.kind === 'modifier').length).toBeGreaterThanOrEqual(44);
  });

  it('Keystones double the health of every wall, the ones standing included', () => {
    const s = board();
    const wall = place(s, 8, 5, 1, Kind.Wall);
    const before = s.hp[wall];
    take(s, 'keystone');
    expect(s.hp[wall]).toBeCloseTo(before * 2, 5);
    expect(maxHealthAt(s, calm, wall)).toBeCloseTo(before * 2, 5);
  });

  it('Shadow Drills: enemy towers see your units only from closer in', () => {
    const plain = board();
    place(plain, 12, 5, 2, Kind.Crossbow);
    const seen = unit(plain, 1, UnitType.Shield, 16.3, 5.5, 500);
    stepDefences(plain, calm, []);
    expect(seen.hp).toBeLessThan(500);

    const sneaky = board();
    place(sneaky, 12, 5, 2, Kind.Crossbow);
    take(sneaky, 'shadows');
    const hidden = unit(sneaky, 1, UnitType.Shield, 16.3, 5.5, 500);
    stepDefences(sneaky, calm, []);
    expect(hidden.hp).toBe(500);
  });
});

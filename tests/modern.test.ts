// The third wave: starter buildings, modern towers, their combos and counters, and rival styles.

import { describe, expect, it } from 'vitest';
import tuningJson from '../src/data/tuning.json';
import { DOCTRINES } from '../src/sim/ai';
import { isLocked, PRODUCERS, STARTERS, unitTuning } from '../src/sim/catalog';
import { buildingYield, costOf, earningAt } from '../src/sim/economy';
import { damageCell, maxHealthAt } from '../src/sim/health';
import { step } from '../src/sim/sim';
import { addColony, createEmptyState, createGame, refreshAround } from '../src/sim/state';
import { markFactor, stepDefences } from '../src/sim/towers';
import { Kind, UnitType, type GameState, type SimEvent, type Tuning, type Unit } from '../src/sim/types';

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

function defend(s: GameState, ticks: number): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    stepDefences(s, calm, events);
    s.tick++;
  }
  return events;
}

const U = calm.unlockables;

describe('starter buildings', () => {
  it('everyone starts with the Trading Post; the Beacon Tower must be discovered', () => {
    const s = board();
    for (const k of STARTERS) expect(isLocked(s.colonies[0], k)).toBe(false);
    expect(isLocked(s.colonies[0], Kind.Watchtower)).toBe(true);
    expect(isLocked(s.colonies[0], Kind.Mortar)).toBe(true);
  });

  it('a Trading Post earns the same small sum wherever it stands, with no bonus from neighbours', () => {
    const s = board();
    const a = place(s, 10, 5, 1, Kind.TradingPost);
    const alone = buildingYield(s, calm, a, 1, Kind.TradingPost).gold;
    place(s, 12, 5, 1, Kind.TradingPost);
    place(s, 10, 8, 1, Kind.TradingPost);
    const linked = buildingYield(s, calm, a, 1, Kind.TradingPost).gold;
    expect(alone).toBeCloseTo(U.tradingpost.gold!, 5);
    expect(linked).toBeCloseTo(U.tradingpost.gold!, 5);
  });

  it('each money or science building costs 10% more than the last, but farms, markets and towers stay flat', () => {
    const s = board();
    s.colonies[0].mods.cost = 1;
    const price = (kind: number) => costOf(s, calm, 1, kind);
    const first = price(Kind.TradingPost);
    place(s, 10, 5, 1, Kind.TradingPost);
    place(s, 12, 5, 1, Kind.TradingPost);
    expect(price(Kind.TradingPost)).toBe(Math.ceil(U.tradingpost.cost * 1.1 * 1.1));
    expect(first).toBe(U.tradingpost.cost);
    const granary = price(Kind.Granary);
    place(s, 14, 5, 1, Kind.Granary);
    expect(price(Kind.Granary)).toBeGreaterThan(granary);
    const market = price(Kind.Market);
    place(s, 16, 5, 1, Kind.Market);
    expect(price(Kind.Market)).toBe(market);
    const crossbow = price(Kind.Crossbow);
    place(s, 10, 8, 1, Kind.Crossbow);
    expect(price(Kind.Crossbow)).toBe(crossbow);
  });

  it('a Beacon Tower spots assassins for every tower around it', () => {
    const blind = board();
    place(blind, 14, 5, 1, Kind.Crossbow);
    const sneak = unit(blind, 2, UnitType.Assassin, 17.5, 5.5, 500);
    defend(blind, 20);
    expect(sneak.hp).toBe(500);

    const watched = board();
    place(watched, 14, 5, 1, Kind.Crossbow);
    place(watched, 15, 7, 1, Kind.Watchtower);
    const seen = unit(watched, 2, UnitType.Assassin, 17.5, 5.5, 500);
    defend(watched, 20);
    expect(seen.hp).toBeLessThan(500 - 2 * calm.defence.crossbow.damage);
  });
  it('a Beacon Tower lights enemies up: only towers of its own colony hit them harder', () => {
    const s = board();
    place(s, 15, 7, 1, Kind.Watchtower);
    const foe = unit(s, 2, UnitType.Warrior, 17.5, 6.5, 1000);
    defend(s, 3);
    expect(foe.markedBy).toBe(1);
    expect(markFactor(calm, foe, 1, s.tick)).toBeCloseTo(1 + U.watchtower.markBonus!, 5);
    expect(markFactor(calm, foe, 3, s.tick)).toBe(1);
    expect(markFactor(calm, foe, 1, s.tick + 1000)).toBe(1);
  });
});
describe('modern towers', () => {
  it('the Mortar shells the thickest crowd in reach, but nothing too close', () => {
    const s = board();
    place(s, 10, 5, 1, Kind.Mortar);
    const close = unit(s, 2, UnitType.Warrior, 11.5, 5.5, 1000);
    const lone = unit(s, 2, UnitType.Warrior, 15.5, 2.5, 1000);
    const crowd = [unit(s, 2, UnitType.Warrior, 17.5, 8.5, 1000), unit(s, 2, UnitType.Warrior, 17.9, 8.9, 1000), unit(s, 2, UnitType.Warrior, 18.2, 8.3, 1000)];
    defend(s, 15);
    expect(close.hp).toBe(1000);
    expect(lone.hp).toBe(1000);
    for (const u of crowd) expect(u.hp).toBeLessThan(1000);
  });

  it('Shatter: frozen enemies take half as much again from shells', () => {
    const hit = (frozen: boolean) => {
      const s = board();
      place(s, 12, 5, 1, Kind.Cannon);
      const u = unit(s, 2, UnitType.Warrior, 17.5, 5.5, 1000);
      if (frozen) {
        u.slowUntil = 1000;
        u.slowFactor = 0.5;
      }
      defend(s, 6);
      return 1000 - u.hp;
    };
    expect(hit(true)).toBeCloseTo(hit(false) * 1.5, 5);
  });

  it('the Tesla Coil zaps everyone near it through armour and stuns them', () => {
    const s = board();
    place(s, 12, 5, 1, Kind.Tesla);
    const tank = unit(s, 2, UnitType.Tank, 14.5, 5.5, 1000);
    const warrior = unit(s, 2, UnitType.Warrior, 12.5, 7.5, 1000);
    defend(s, 1);
    expect(1000 - tank.hp).toBeCloseTo(U.tesla.damage!, 5);
    expect(warrior.hp).toBeLessThan(1000);
    expect(tank.stunUntil).toBeGreaterThan(0);
  });

  it('Tesla Arc: two coils fry everything on the line between them', () => {
    const s = board();
    place(s, 10, 5, 1, Kind.Tesla);
    place(s, 16, 5, 1, Kind.Tesla);
    // Out of both coils' own reach, but right between them.
    const between = unit(s, 2, UnitType.Warrior, 13.5, 5.5, 1000);
    const trigger = unit(s, 2, UnitType.Warrior, 10.5, 7.5, 1000);
    defend(s, 1);
    expect(trigger.hp).toBeLessThan(1000);
    expect(between.hp).toBeLessThan(1000);
  });

  it('Napalm sets the ground burning, twice as hot near a Flame Tower (Wildfire)', () => {
    const burn = (flame: boolean) => {
      const s = board();
      place(s, 12, 5, 1, Kind.Napalm);
      if (flame) place(s, 18, 6, 1, Kind.Flame);
      // Out of the Flame Tower's own reach, so only the fire hurts it.
      const u = unit(s, 2, UnitType.Shield, 18.5, 3.2, 10000);
      defend(s, 60);
      expect(s.fires.length).toBeGreaterThan(0);
      return 10000 - u.hp;
    };
    const plain = burn(false);
    expect(plain).toBeGreaterThan(0);
    expect(burn(true)).toBeGreaterThan(plain * 1.6);
  });

  it('the SAM Site shoots aircraft first and hits them hard', () => {
    const s = board();
    place(s, 12, 5, 1, Kind.SAM);
    const bomber = unit(s, 2, UnitType.Bomber, 18.5, 3.5, 1000);
    const walker = unit(s, 2, UnitType.Warrior, 16.5, 7.5, 1000);
    defend(s, 8);
    expect(1000 - bomber.hp).toBeCloseTo(U.sam.damage! * U.sam.vsAir!, 3);
    expect(walker.hp).toBe(1000);
  });

  it('the EMP Tower stuns everyone near it; machines stay down twice as long', () => {
    const s = board();
    place(s, 12, 5, 1, Kind.EMP);
    const tank = unit(s, 2, UnitType.Tank, 14.5, 5.5, 1000);
    const warrior = unit(s, 2, UnitType.Warrior, 14.5, 6.5, 1000);
    const gunship = unit(s, 2, UnitType.Gunship, 13.5, 4.5, 1000);
    defend(s, 1);
    expect(tank.stunUntil).toBe(Math.round(U.emp.mechStunSeconds! * calm.tickRate));
    expect(warrior.stunUntil).toBe(Math.round(U.emp.stunSeconds! * calm.tickRate));
    expect(gunship.stunUntil).toBeGreaterThan(0);
  });

  it('a stunned unit does nothing at all', () => {
    const s = board();
    const u = unit(s, 2, UnitType.Warrior, 20.5, 5.5);
    s.colonies[1].order = 1;
    u.stunUntil = 50;
    const x = u.x;
    for (let i = 0; i < 30; i++) step(s, calm, []);
    expect(u.x).toBe(x);
  });

  it('the Laser Turret burns through armour and hits aircraft', () => {
    const s = board();
    place(s, 12, 5, 1, Kind.Laser);
    const gunship = unit(s, 2, UnitType.Gunship, 15.5, 5.5, 1000);
    defend(s, 10);
    expect(1000 - gunship.hp).toBeCloseTo(U.laser.damage!, 3);
  });

  it('the Power Grid: a Tesla Coil near a Power Plant fires faster', () => {
    const shots = (grid: boolean) => {
      const s = board();
      place(s, 12, 5, 1, Kind.Tesla);
      if (grid) place(s, 11, 6, 1, Kind.PowerPlant);
      unit(s, 2, UnitType.Shield, 13.5, 5.5, 100000);
      return defend(s, 100).filter((e) => e.type === 'blast' && e.style === 'tesla').length;
    };
    expect(shots(true)).toBeGreaterThan(shots(false));
  });

  it('the Shield Generator halves the damage to everything around it', () => {
    const s = board();
    const wall = place(s, 10, 5, 1, Kind.Wall);
    const far = place(s, 20, 5, 1, Kind.Wall);
    place(s, 11, 6, 1, Kind.ShieldGen);
    const full = s.hp[wall];
    damageCell(s, calm, wall, 100, []);
    damageCell(s, calm, far, 100, []);
    expect(full - s.hp[wall]).toBeCloseTo(100 * U.shieldgen.shield!, 5);
    expect(full - s.hp[far]).toBe(100);
  });

  it('the Bunker is as tough as a bastion and shoots back', () => {
    const s = board();
    const bunker = place(s, 12, 5, 1, Kind.Bunker);
    expect(s.hp[bunker]).toBeGreaterThanOrEqual(U.bunker.health!);
    const u = unit(s, 2, UnitType.Warrior, 14.5, 5.5, 1000);
    defend(s, 10);
    expect(u.hp).toBeLessThan(1000);
  });
});

describe('modern armies and economy', () => {
  it('drones fly into one enemy tower and damage only that building', () => {
    const s = board();
    const tower = place(s, 30, 5, 2, Kind.Crossbow);
    const beside = place(s, 31, 5, 2, Kind.Wall);
    s.colonies[0].order = 2;
    const drone = unit(s, 1, UnitType.Drone, 20.5, 5.5);
    const before = s.hp[tower];
    const wallBefore = s.hp[beside];
    const events: SimEvent[] = [];
    for (let i = 0; i < 60 && drone.hp > 0; i++) step(s, calm, events);
    expect(drone.hp).toBeLessThanOrEqual(0);
    expect(s.hp[tower]).toBeLessThan(before);
    expect(s.kind[tower]).toBe(Kind.Crossbow); // damaged, not destroyed
    expect(s.hp[beside]).toBe(wallBefore);
  });

  it('rocket troopers wreck heavy units', () => {
    const s = board();
    const rocket = unit(s, 1, UnitType.Rocketeer, 16.5, 5.5);
    const tank = unit(s, 2, UnitType.Tank, 20.5, 5.5);
    tank.stunUntil = 1000;
    const hp = tank.hp;
    // (Two rockets: one now, one after its reload.)
    for (let i = 0; i < 40; i++) step(s, calm, []);
    expect(rocket.hp).toBeGreaterThan(0);
    expect(hp - tank.hp).toBeGreaterThan(unitTuning(calm, UnitType.Rocketeer).damage * 2);
  });

  it('a Data Center on a Power Plant grid computes half as much again', () => {
    const s = board();
    const dc = place(s, 10, 5, 1, Kind.DataCenter);
    const plain = earningAt(s, calm, dc).science;
    place(s, 11, 6, 1, Kind.PowerPlant);
    expect(earningAt(s, calm, dc).science).toBeCloseTo(plain * (1 + U.datacenter.boost!), 5);
  });
});

describe('rivals with styles of their own', () => {
  it('there are many playstyles, including a Warlord without walls and a Gunline that packs its guns', () => {
    expect(DOCTRINES.length).toBeGreaterThanOrEqual(9);
    const warlord = DOCTRINES.find((d) => d.name === 'Warlord');
    expect(warlord?.wallScale).toBe(0);
    expect(warlord!.defenceScale).toBeLessThan(0.5);
    expect(DOCTRINES.find((d) => d.name === 'Gunline')?.cluster).toBe(true);
    expect(DOCTRINES.find((d) => d.name === 'Scholars')!.scienceScale).toBeGreaterThan(2);
    expect(DOCTRINES.find((d) => d.name === 'Breadbasket')!.farmScale).toBeGreaterThan(2);
  });

  it('in a real game, rivals build visibly different cities', () => {
    const s = createGame({ seed: 8, model: 'local', colonies: 6, tuning, bots: [1, 2, 3, 4, 5, 6] });
    for (let i = 0; i < 5000; i++) step(s, tuning, []);
    const shares = s.colonies.filter((c) => c.alive && c.houses > 30).map((c) => {
      const size = c.houses + c.buildings;
      return { farms: c.counts[Kind.Farm] / size, research: c.counts[Kind.Research] / size, walls: (c.counts[Kind.Wall] + c.counts[Kind.Bastion] + c.counts[Kind.Thorns]) / size };
    });
    expect(shares.length).toBeGreaterThan(2);
    const spread = (k: 'farms' | 'research' | 'walls') => Math.max(...shares.map((x) => x[k])) - Math.min(...shares.map((x) => x[k]));
    expect(spread('farms')).toBeGreaterThan(0.08);
  }, 120000);
});

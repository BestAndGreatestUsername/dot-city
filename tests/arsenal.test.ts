// The buildings research unlocks: towers, money and science buildings, and the army.

import { describe, expect, it } from 'vitest';
import tuningJson from '../src/data/tuning.json';
import { CATALOG_KEY, isLocked, PRODUCERS, PRODUCES, UNLOCK_KEY, unitTuning } from '../src/sim/catalog';
import { buildingYield, goldPerSecond, sciencePerSecond } from '../src/sim/economy';
import { damageCell, maxHealthAt } from '../src/sim/health';
import { nextThreshold, RESEARCH } from '../src/sim/research';
import { applyCommand, step } from '../src/sim/sim';
import { addColony, createEmptyState, createGame, refreshAround } from '../src/sim/state';
import { addCamp, campCentre } from '../src/sim/camps';
import { stepDefences } from '../src/sim/towers';
import { Kind, Terrain, UnitType, type GameState, type SimEvent, type Tuning, type Unit } from '../src/sim/types';

const tuning = tuningJson as Tuning;
const calm: Tuning = structuredClone(tuning);
calm.growth.localEdgeRatePerSecond = 0;

const W = 40;
const H = 12;
const at = (x: number, y: number) => y * W + x;

/** Player's tower at the far left, enemy's at the far right: the middle is out of both towers' reach. */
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

/** Run only the towers, for `ticks` ticks: units stand still, so damage is easy to measure. */
function defend(s: GameState, ticks: number): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    stepDefences(s, calm, events);
    s.tick++;
  }
  return events;
}

function run(s: GameState, ticks: number): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) step(s, calm, events);
  return events;
}

describe('the catalog', () => {
  it('every unlockable building has tuning, a research option, and a price', () => {
    for (const [kind, key] of Object.entries(UNLOCK_KEY)) {
      const option = RESEARCH.find((o) => o.unlock === key);
      expect(option, key).toBeDefined();
      if (Number(kind) !== Kind.Barracks && Number(kind) !== Kind.Kennel) expect(calm.unlockables[key], key).toBeDefined();
    }
    for (const key of Object.values(CATALOG_KEY)) expect(calm.unlockables[key].cost, key).toBeGreaterThan(0);
    // Every army building raises a unit type that has tuning.
    for (const kind of PRODUCERS) expect(unitTuning(calm, PRODUCES[kind]).hp).toBeGreaterThan(0);
    // There are lots of them: at least 8 towers and 10 unit types.
    expect(PRODUCERS.length).toBeGreaterThanOrEqual(10);
  });

  it('a colony starts with the Warrior Camp but not the Shield Barracks, Hound Yard or anything researched', () => {
    const s = board();
    const colony = s.colonies[0];
    expect(isLocked(colony, Kind.Camp)).toBe(false);
    expect(isLocked(colony, Kind.Crossbow)).toBe(false);
    for (const kind of Object.keys(UNLOCK_KEY).map(Number)) expect(isLocked(colony, kind)).toBe(true);
  });

  it('farms are free and fragile; alone a farm earns less than a house, in a full block nearly three times as much', () => {
    const s = board();
    const colony = s.colonies[0];
    colony.gold = 0;
    const cell = place(s, 10, 5, 1, Kind.House);
    expect(applyCommand(s, calm, { type: 'convert', owner: 1, cell, to: Kind.Farm }, [])).toBe(true);
    expect(colony.gold).toBe(0);
    expect(calm.health.farm).toBeLessThan(calm.health.house);
    const e = calm.economy;
    expect(e.farmGoldPerSecond).toBeLessThan(e.houseGoldPerSecond);
    const block = e.farmGoldPerSecond + 4 * e.farmNeighbourBonus;
    expect(block).toBeGreaterThan(2.5 * e.houseGoldPerSecond);
    expect(block).toBeLessThan(3 * e.houseGoldPerSecond);
  });

  it('units on the attack go a little out of their way to trample enemy farms, but not far', () => {
    const s = board();
    s.colonies[0].order = 2;
    const near = place(s, 16, 7, 2, Kind.Farm); // two squares off the road
    const far = place(s, 16, 11, 2, Kind.Farm); // well off it
    unit(s, 1, UnitType.Warrior, 14.5, 5.5);
    run(s, 60);
    expect(s.kind[near]).not.toBe(Kind.Farm);
    expect(s.kind[far]).toBe(Kind.Farm);
  });

  it('a locked building cannot be built; taking its research unlocks it', () => {
    const s = board();
    const colony = s.colonies[0];
    colony.gold = 1000;
    const cell = place(s, 10, 5, 1, Kind.House);
    expect(applyCommand(s, calm, { type: 'convert', owner: 1, cell, to: Kind.Cannon }, [])).toBe(false);
    colony.offer = ['cannon'];
    colony.pendingDraws = 1;
    expect(applyCommand(s, calm, { type: 'research', owner: 1, choice: 0 }, [])).toBe(true);
    expect(isLocked(colony, Kind.Cannon)).toBe(false);
    expect(applyCommand(s, calm, { type: 'convert', owner: 1, cell, to: Kind.Cannon }, [])).toBe(true);
    expect(colony.gold).toBe(1000 - calm.unlockables.cannon.cost);
  });

});

describe('towers', () => {
  it('the Ballista outranges the Crossbow and picks the toughest target', () => {
    const s = board();
    place(s, 10, 5, 1, Kind.Ballista);
    const weak = unit(s, 2, UnitType.Hound, 16.5, 5.5, 10);
    const tough = unit(s, 2, UnitType.Knight, 17.5, 5.5, 500); // 7 squares away: beyond any crossbow
    const events = defend(s, 5);
    expect(events.some((e) => e.type === 'shot' && e.style === 'ballista')).toBe(true);
    expect(tough.hp).toBe(500 - calm.unlockables.ballista.damage!);
    expect(weak.hp).toBe(10);
  });

  it('the Flame Tower scorches every enemy near it at once, and nobody further out', () => {
    const s = board();
    place(s, 15, 5, 1, Kind.Flame);
    const near = [unit(s, 2, UnitType.Warrior, 16.5, 5.5, 100), unit(s, 2, UnitType.Warrior, 14.5, 6.5, 100), unit(s, 2, UnitType.Hound, 15.5, 7.2, 100)];
    const far = unit(s, 2, UnitType.Warrior, 19.5, 5.5, 100);
    defend(s, 1);
    for (const u of near) expect(u.hp).toBe(100 - calm.unlockables.flame.damage!);
    expect(far.hp).toBe(100);
  });

  it('the Frost Tower slows enemies down', () => {
    const march = (frost: boolean) => {
      const s = board();
      if (frost) place(s, 18, 3, 1, Kind.Frost);
      // An enemy warrior walking west along row 5 on an attack order.
      const u = unit(s, 2, UnitType.Warrior, 22.5, 5.5);
      s.colonies[1].order = 1;
      run(s, 40);
      return 22.5 - u.x;
    };
    const free = march(false);
    const chilled = march(true);
    expect(free).toBeGreaterThan(3);
    expect(chilled).toBeLessThan(free * 0.8);
  });

  it('the Lightning Tower strikes one enemy and leaps on to others', () => {
    const s = board();
    place(s, 12, 5, 1, Kind.Lightning);
    const line = [15, 17, 19, 21].map((x) => unit(s, 2, UnitType.Warrior, x + 0.5, 5.5, 100));
    const events = defend(s, 1);
    expect(events.filter((e) => e.type === 'shot' && e.style === 'lightning').length).toBe(4);
    for (const u of line) expect(u.hp).toBeLessThan(100);
    // Each leap is weaker than the one before.
    expect(line[0].hp).toBeLessThan(line[3].hp);
  });

  it('the Cannon Tower blasts everyone near where the shell lands', () => {
    const s = board();
    place(s, 12, 5, 1, Kind.Cannon);
    const clump = [unit(s, 2, UnitType.Warrior, 17.5, 5.5, 100), unit(s, 2, UnitType.Warrior, 18.3, 5.9, 100), unit(s, 2, UnitType.Warrior, 17.9, 6.6, 100)];
    const apart = unit(s, 2, UnitType.Warrior, 17.5, 9.5, 100);
    // Fired: the shell is in the air, and nobody is hurt yet.
    const fired = defend(s, 1);
    expect(fired.some((e) => e.type === 'shot' && e.style === 'cannon')).toBe(true);
    for (const u of clump) expect(u.hp).toBe(100);
    // It lands a few ticks later: the damage and the explosion come together.
    const events = defend(s, 4);
    for (const u of clump) expect(u.hp).toBe(100 - calm.unlockables.cannon.damage!);
    expect(apart.hp).toBe(100);
    expect(events.some((e) => e.type === 'blast' && e.style === 'cannon')).toBe(true);
  });

  it('the Obelisk beam burns hotter the longer it holds one target', () => {
    const s = board();
    place(s, 12, 5, 1, Kind.Obelisk);
    const u = unit(s, 2, UnitType.Giant, 16.5, 5.5, 100000);
    defend(s, 10);
    const firstSecond = 100000 - u.hp;
    const before = u.hp;
    defend(s, 40);
    defend(s, 10);
    const later = before - u.hp;
    expect(firstSecond).toBeGreaterThan(0);
    // Average over seconds 2-6 far above the first second's.
    expect(later / 5).toBeGreaterThan(firstSecond * 4);
  });

  it('the Bell Tower makes nearby towers reload faster', () => {
    const shots = (bell: boolean) => {
      const s = board();
      place(s, 12, 5, 1, Kind.Crossbow);
      if (bell) place(s, 12, 6, 1, Kind.Bell);
      unit(s, 2, UnitType.Giant, 15.5, 5.5, 100000);
      return defend(s, 100).filter((e) => e.type === 'shot').length;
    };
    expect(shots(true)).toBeGreaterThan(shots(false) * 1.4);
  });

  it('the Shrine heals its own squares, tower and units, never above full, and never the enemy', () => {
    const s = board();
    place(s, 12, 5, 1, Kind.Shrine);
    const wall = place(s, 13, 5, 1, Kind.Wall);
    s.hp[wall] = 50;
    const friend = unit(s, 1, UnitType.Warrior, 12.5, 6.5, 10);
    const foe = unit(s, 2, UnitType.Warrior, 11.5, 6.5, 10);
    defend(s, 100);
    expect(s.hp[wall]).toBeGreaterThan(50);
    expect(s.hp[wall]).toBeLessThanOrEqual(calm.health.wall);
    expect(friend.hp).toBe(unitTuning(calm, UnitType.Warrior).hp);
    expect(foe.hp).toBe(10);
  });
});

describe('money and science buildings', () => {
  it('a mine earns more beside mountains', () => {
    const s = board();
    const cell = at(10, 5);
    const bare = buildingYield(s, calm, cell, 1, Kind.Mine).gold;
    for (const [x, y] of [[9, 4], [10, 4], [11, 4]]) s.terrain[at(x, y)] = Terrain.Mountain;
    const rocky = buildingYield(s, calm, cell, 1, Kind.Mine).gold;
    expect(rocky).toBeCloseTo(bare + 3 * calm.unlockables.mine.per!, 9);
  });

  it('a market earns a little on its own, and more from the houses around it', () => {
    const s = board();
    for (let x = 8; x <= 12; x++) for (let y = 3; y <= 7; y++) if (!(x === 10 && y === 5)) place(s, x, y, 1, Kind.House);
    expect(buildingYield(s, calm, at(10, 5), 1, Kind.Market).gold).toBeCloseTo(calm.unlockables.market.gold! + 24 * calm.unlockables.market.per!, 9);
  });

  it('a bank pays interest on saved gold, up to its cap', () => {
    const s = board();
    const colony = s.colonies[0];
    colony.gold = 100;
    expect(buildingYield(s, calm, at(10, 5), 1, Kind.Bank).gold).toBeCloseTo(100 * calm.unlockables.bank.rate!, 9);
    colony.gold = 1e6;
    expect(buildingYield(s, calm, at(10, 5), 1, Kind.Bank).gold).toBe(calm.unlockables.bank.cap);
  });

  it('libraries make more science in a cluster of science buildings', () => {
    const s = board();
    const alone = buildingYield(s, calm, at(10, 5), 1, Kind.Library).science;
    place(s, 9, 5, 1, Kind.Research);
    place(s, 11, 5, 1, Kind.Library);
    expect(buildingYield(s, calm, at(10, 5), 1, Kind.Library).science).toBeCloseTo(alone + 2 * calm.unlockables.library.per!, 9);
  });

  it('standing buildings feed the colony income, but not while under construction or cut off', () => {
    const s = board();
    const colony = s.colonies[0];
    for (let x = 3; x <= 9; x++) place(s, x, 5, 1, Kind.House);
    const academy = place(s, 10, 5, 1, Kind.Academy);
    const science = () => {
      run(s, 1);
      return sciencePerSecond(colony, calm);
    };
    expect(science()).toBeCloseTo(calm.unlockables.academy.science!, 9);
    s.readyTick[academy] = s.tick + 100; // as if still being built
    expect(science()).toBe(0);
    s.readyTick[academy] = 0;
    damageCell(s, calm, at(6, 5), 9999, []); // cut the street
    expect(science()).toBe(0);
    expect(goldPerSecond(colony, calm)).toBeGreaterThan(0);
  });
});

describe('the army', () => {
  it('every army building raises its own unit type', () => {
    for (const kind of PRODUCERS) {
      const s = board();
      const def = unitTuning(calm, PRODUCES[kind]);
      // A warship needs water beside its yard.
      if (def.naval) s.terrain[5 * s.width + 6] = 3; // Terrain.Water
      place(s, 5, 5, 1, kind);
      run(s, Math.round((calm.combat.buildSeconds + def.spawnSeconds + 1) * calm.tickRate));
      expect(s.units.length, String(kind)).toBe(1);
      expect(s.units[0].type).toBe(PRODUCES[kind]);
    }
  });

  it('archers shoot enemy units from range', () => {
    const s = board();
    place(s, 15, 5, 1, Kind.Archery); // keeps the archer at home on Hold
    const archer = unit(s, 1, UnitType.Archer, 15.5, 5.5);
    const foe = unit(s, 2, UnitType.Warrior, 18.8, 5.5, 1000);
    s.colonies[1].order = 0;
    const events = run(s, 20);
    expect(foe.hp).toBeLessThan(1000);
    expect(events.some((e) => e.type === 'shot' && e.style === 'arrow')).toBe(true);
    expect(Math.abs(archer.x - 15.5)).toBeLessThan(1.5);
  });

  it('a spearman who is struck hurls a spear through every building in a line; units are only grazed', () => {
    const s = board();
    const spear = unit(s, 1, UnitType.Spearman, 14.5, 5.5);
    place(s, 14, 6, 1, Kind.SpearHall);
    const line = [16.5, 17.5].map((x) => unit(s, 2, UnitType.Warrior, x, 5.5, 1000));
    const walls = [18, 19, 20].map((x) => place(s, x, 5, 2, Kind.Wall));
    s.colonies[0].order = 2;
    const first = run(s, 1);
    spear.hp -= 5; // struck
    const events = [...first, ...run(s, 1)];
    const def = unitTuning(calm, UnitType.Spearman);
    for (const wall of walls) expect(s.hp[wall]).toBeLessThanOrEqual(calm.health.wall - def.spearDamage!);
    // The units it passes take only a share of it.
    for (const u of line) {
      expect(u.hp).toBeLessThan(1000);
      expect(u.hp).toBeGreaterThanOrEqual(1000 - def.spearDamage! * def.spearVsUnits! - 1e-6);
    }
    expect(events.some((e) => e.type === 'shot' && e.style === 'spear')).toBe(true);
    // He has only the one spear: struck again, or later on the attack, he throws nothing.
    expect(spear.spent).toBe(true);
    spear.hp -= 5;
    let again = 0;
    for (let i = 0; i < 60 && s.units.includes(spear); i++) {
      spear.hp = Math.max(spear.hp, 20);
      again += run(s, 1).filter((e) => e.type === 'shot' && e.style === 'spear').length;
      spear.hp -= 1; // struck again
    }
    expect(s.units.includes(spear)).toBe(true);
    expect(again).toBe(0);
  });

  it("a spearman on Hold defends with his spear but never wrecks a neighbour's buildings", () => {
    const s = board();
    const spear = unit(s, 1, UnitType.Spearman, 14.5, 5.5);
    place(s, 14, 6, 1, Kind.SpearHall);
    unit(s, 2, UnitType.Warrior, 16.5, 5.5, 1000);
    const wall = place(s, 18, 5, 2, Kind.Wall);
    run(s, 1);
    spear.hp -= 5;
    const events = run(s, 1);
    expect(events.some((e) => e.type === 'shot' && e.style === 'spear')).toBe(true);
    expect(s.hp[wall]).toBe(calm.health.wall);
  });

  it("a knight's first strike after a gallop hits several times as hard", () => {
    const s = board();
    const knight = unit(s, 1, UnitType.Knight, 10.5, 5.5);
    const foe = unit(s, 2, UnitType.Giant, 18.5, 5.5, 10000);
    // The knight rides out on an attack order, meets the giant on the way, and charges it.
    s.colonies[0].order = 2;
    for (let i = 0; i < 120 && foe.hp === 10000; i++) {
      step(s, calm, []);
      foe.x = 18.5;
      foe.y = 5.5;
    }
    const def = unitTuning(calm, UnitType.Knight);
    // (A giant's hide is armour: it takes only part of the blow.)
    expect(10000 - foe.hp).toBeCloseTo(def.damage * def.chargeMultiplier! * (unitTuning(calm, UnitType.Giant).armor ?? 1));
    expect(knight.charge).toBe(0);
  });

  it('a catapult lobs boulders at buildings from beyond crossbow range', () => {
    const s = board();
    const cat = unit(s, 1, UnitType.Catapult, 20.5, 5.5);
    const tower = place(s, 26, 5, 2, Kind.Crossbow);
    s.colonies[0].order = 2;
    const events = run(s, 40);
    expect(s.hp[tower]).toBeLessThan(calm.health.crossbow);
    expect(events.some((e) => e.type === 'shot' && e.style === 'rock')).toBe(true);
    // It stayed put to shoot, out of the crossbow's reach.
    expect(26.5 - cat.x).toBeGreaterThan(calm.defence.crossbow.range);
  });

  it('a monk heals the army around it and never fights', () => {
    const s = board();
    place(s, 12, 5, 1, Kind.Monastery);
    unit(s, 1, UnitType.Monk, 12.5, 5.5);
    // A wounded monk of its own, and an enemy monk beside them: none of them fights.
    const hurt = unit(s, 1, UnitType.Monk, 13.5, 5.5, 5);
    const foe = unit(s, 2, UnitType.Monk, 12.5, 6.3, 1000);
    run(s, 30);
    expect(hurt.hp).toBeGreaterThan(5);
    expect(foe.hp).toBe(1000);
  });

  it('a sapper blows up the squares it reaches, and itself', () => {
    const s = board();
    const sapper = unit(s, 1, UnitType.Sapper, 20.5, 5.5);
    for (let y = 0; y < H; y++) place(s, 24, y, 2, Kind.Wall);
    s.colonies[0].order = 2;
    const events: SimEvent[] = [];
    for (let i = 0; i < 100 && s.units.includes(sapper); i++) step(s, calm, events);
    expect(s.units.includes(sapper)).toBe(false);
    expect(events.some((e) => e.type === 'blast')).toBe(true);
    const hurt = Array.from({ length: H }, (_, y) => at(24, y)).filter((c) => s.kind[c] !== Kind.Wall || s.hp[c] < calm.health.wall);
    expect(hurt.length).toBeGreaterThanOrEqual(2);
  });

  it("a giant's stomp hits every enemy around it", () => {
    const s = board();
    place(s, 15, 5, 1, Kind.GiantLair);
    unit(s, 1, UnitType.Giant, 15.5, 5.5);
    const ring = [unit(s, 2, UnitType.Warrior, 16.2, 5.5, 1000), unit(s, 2, UnitType.Warrior, 15.5, 6.3, 1000), unit(s, 2, UnitType.Warrior, 14.8, 5.2, 1000)];
    run(s, 3);
    const damage = unitTuning(calm, UnitType.Giant).damage;
    for (const u of ring) expect(u.hp).toBeLessThanOrEqual(1000 - damage);
  });
});

describe('plazas, thorn walls and banners', () => {
  it('a Plaza makes the city grow much faster around it', () => {
    const grown = (withPlaza: boolean) => {
      let total = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const s = createEmptyState(W, H, seed, 'local');
        addColony(s, at(1, 5), tuning);
        const own = s.colonies[0];
        for (let x = 3; x <= 8; x++) for (let y = 4; y <= 7; y++) place(s, x, y, 1, Kind.House);
        if (withPlaza) {
          own.unlocked.push(Kind.Plaza);
          const c = place(s, 7, 5, 1, Kind.Plaza);
          s.military.push(c);
        }
        const before = own.houses;
        for (let i = 0; i < 300; i++) step(s, tuning, []);
        total += own.houses - before;
      }
      return total;
    };
    const plain = grown(false);
    const boosted = grown(true);
    expect(boosted).toBeGreaterThan(plain * 1.5);
  });

  it('a Thorn Wall cuts every unit that strikes it', () => {
    const s = board();
    s.colonies[0].order = 2;
    for (let y = 0; y < H; y++) place(s, 20, y, 2, Kind.Thorns);
    const w = unit(s, 1, UnitType.Warrior, 18.5, 5.5, 1000);
    const events = run(s, 60);
    expect(events.some((e) => e.type === 'thorns')).toBe(true);
    expect(w.hp).toBeLessThanOrEqual(1000 - calm.unlockables.thorns.thorns!);
  });

  it('units near a Standard Bearer hit harder and move faster; the bearer itself never fights', () => {
    const strike = (withBanner: boolean) => {
      const s = board();
      const foe = unit(s, 2, UnitType.Monk, 15.5, 5.5, 10000);
      unit(s, 1, UnitType.Shield, 14.8, 5.5);
      if (withBanner) {
        s.colonies[0].counts[Kind.BannerHall] = 1;
        unit(s, 1, UnitType.Bearer, 14.5, 6.2);
      }
      run(s, 1);
      return 10000 - foe.hp;
    };
    const plain = strike(false);
    const inspired = strike(true);
    const bearer = unitTuning(calm, UnitType.Bearer);
    expect(inspired).toBeCloseTo(plain * (1 + bearer.auraDamage!));

    const walk = (withBanner: boolean) => {
      const s = board();
      s.colonies[0].order = 2;
      const u = unit(s, 1, UnitType.Shield, 8.5, 5.5);
      if (withBanner) {
        s.colonies[0].counts[Kind.BannerHall] = 1;
        const b = unit(s, 1, UnitType.Bearer, 8.5, 6.2);
        // Keep the bearer at the shield's side.
        for (let i = 0; i < 30; i++) {
          step(s, calm, []);
          b.x = u.x;
          b.y = u.y + 0.7;
        }
      } else {
        for (let i = 0; i < 30; i++) step(s, calm, []);
      }
      return u.x - 8.5;
    };
    expect(walk(true)).toBeGreaterThan(walk(false) * 1.1);

    // The bearer never strikes.
    const s = board();
    const foe = unit(s, 2, UnitType.Warrior, 15.5, 5.5, 1000);
    unit(s, 1, UnitType.Bearer, 15.0, 5.5);
    run(s, 20);
    expect(foe.hp).toBe(1000);
  });

  it('on the attack, bearers and monks spread along the front instead of bunching behind the middle', () => {
    const s = board();
    s.colonies[0].order = 2;
    s.colonies[0].counts[Kind.BannerHall] = 1;
    // A deep column: eight ranks of six shields marching right.
    const army: Unit[] = [];
    for (let x = 0; x < 8; x++) for (let y = 0; y < 6; y++) army.push(unit(s, 1, UnitType.Shield, 4.5 + x * 0.8, 3.2 + y * 1.1));
    const bearers = [unit(s, 1, UnitType.Bearer, 3.5, 4.5), unit(s, 1, UnitType.Bearer, 3.5, 7.5)];
    const monks = [unit(s, 1, UnitType.Monk, 3.0, 5.5), unit(s, 1, UnitType.Monk, 3.0, 6.5)];
    run(s, 100);
    const front = Math.max(...army.map((u) => u.x));
    // The banners reach the very front of the column...
    expect(army.filter((u) => u.x > front - 1).some((u) => u.inspired)).toBe(true);
    for (const b of bearers) expect(b.x).toBeGreaterThan(front - 3);
    for (const m of monks) expect(m.x).toBeGreaterThan(front - 3);
    // ...and the two bearers, like the two monks, stand apart.
    const apart = (a: Unit, b: Unit) => Math.hypot(a.x - b.x, a.y - b.y);
    expect(apart(bearers[0], bearers[1])).toBeGreaterThan(2);
    expect(apart(monks[0], monks[1])).toBeGreaterThan(2);
  });
});

describe('the later ages: every new thing has its own job', () => {
  it('musketeers punch through heavy armour; machine guns barely scratch it', () => {
    const shot = (shooter: number, target: number) => {
      const s = board();
      const foe = unit(s, 2, target, 18.5, 5.5, 10000);
      unit(s, 1, shooter, 15.5, 5.5);
      run(s, 1);
      return 10000 - foe.hp;
    };
    const musket = unitTuning(calm, UnitType.Musketeer);
    expect(shot(UnitType.Musketeer, UnitType.Tank)).toBeCloseTo(musket.damage * musket.antiHeavy!);
    expect(shot(UnitType.Musketeer, UnitType.Warrior)).toBeCloseTo(musket.damage);

    const s = board();
    place(s, 15, 5, 1, Kind.MachineGun);
    const tank = unit(s, 2, UnitType.Tank, 18.5, 5.5, 1000);
    const swarm = unit(s, 2, UnitType.Warrior, 18.5, 2.5, 1000);
    defend(s, 20);
    // Shield-like taunting aside, the warrior takes full damage and the tank a fraction.
    const mg = calm.unlockables.mgnest;
    expect(1000 - swarm.hp + (1000 - tank.hp)).toBeGreaterThan(0);
    expect(1000 - tank.hp).toBeLessThanOrEqual(10 * (mg.damage ?? 0) * (unitTuning(calm, UnitType.Tank).armor ?? 1) + 1e-6);
  });

  it('bombers fly over walls to the dearest buildings, each to a different one; shells cannot touch them, anti-air hits them hard', () => {
    const s = board();
    s.colonies[0].order = 2;
    for (let y = 0; y < H; y++) place(s, 22, y, 2, Kind.Wall);
    for (let y = 0; y < H; y++) place(s, 23, y, 2, Kind.Mortar);
    place(s, 30, 5, 2, Kind.Cannon);
    place(s, 30, 8, 2, Kind.Cannon);
    const bomber = unit(s, 1, UnitType.Bomber, 18.5, 5.5);
    const wingman = unit(s, 1, UnitType.Bomber, 18.5, 6.5);
    bomber.target = -1;
    wingman.target = -1;
    const events = run(s, 2);
    expect(bomber.target).toBeGreaterThanOrEqual(0);
    expect(wingman.target).not.toBe(bomber.target); // a squadron spreads its bombs
    events.push(...run(s, 80));
    expect(bomber.hp).toBe(unitTuning(calm, UnitType.Bomber).hp); // mortar shells cannot touch it
    // Crossbows (and every tower that shoots bolts or arrows) can.
    const s3 = board();
    place(s3, 15, 5, 1, Kind.Crossbow);
    const target = unit(s3, 2, UnitType.Bomber, 17.5, 5.5, 1000);
    defend(s3, 15);
    expect(target.hp).toBeLessThan(1000);
    expect(events.some((e) => e.type === 'blast')).toBe(true);

    const s2 = board();
    place(s2, 15, 5, 1, Kind.AABattery);
    const plane = unit(s2, 2, UnitType.Bomber, 18.5, 5.5, 1000);
    const walker = unit(s2, 2, UnitType.Warrior, 17.5, 5.5, 1000);
    defend(s2, 15);
    expect(plane.hp).toBeLessThan(1000);
    expect(walker.hp).toBe(1000);
  });

  it('Hold does not call bombers or drones home: they cannot defend, so they keep striking', () => {
    const s = board();
    s.colonies[0].order = 2;
    place(s, 30, 5, 2, Kind.Cannon);
    place(s, 30, 8, 2, Kind.Cannon);
    const bomber = unit(s, 1, UnitType.Bomber, 18.5, 5.5);
    const drone = unit(s, 1, UnitType.Drone, 18.5, 7.5);
    run(s, 2);
    s.colonies[0].order = 0;
    const before = bomber.x;
    const events = run(s, 60);
    expect(bomber.x).toBeGreaterThan(before); // still heading for the enemy, not home
    expect(drone.hp <= 0 || drone.x > 18.5).toBe(true);
    expect(events.some((e) => e.type === 'blast')).toBe(true);
  });

  it('artillery outranges every tower and shells only towers', () => {
    const s = board();
    s.colonies[0].order = 2;
    const tower = place(s, 26, 5, 2, Kind.Ballista);
    const house = place(s, 20, 5, 2, Kind.House);
    unit(s, 1, UnitType.Artillery, 17.5, 5.5);
    run(s, 60);
    expect(s.hp[tower]).toBeLessThan(calm.unlockables.ballista.health);
    expect(s.hp[house]).toBe(calm.health.house);
    expect(unitTuning(calm, UnitType.Artillery).range!).toBeGreaterThan(calm.unlockables.ballista.range!);
  });

  it('factories speed up army buildings; printing presses cheapen discoveries; power plants boost money buildings', () => {
    const raised = (withFactory: boolean) => {
      const s = board();
      place(s, 10, 5, 1, Kind.Camp);
      if (withFactory) place(s, 11, 5, 1, Kind.Factory);
      run(s, Math.round((calm.combat.buildSeconds + unitTuning(calm, UnitType.Warrior).spawnSeconds * 0.9) * calm.tickRate));
      return s.units.length;
    };
    expect(raised(true)).toBeGreaterThan(raised(false));

    const s = board();
    const colony = s.colonies[0];
    const before = nextThreshold(calm, colony);
    place(s, 12, 5, 1, Kind.PrintingPress);
    expect(nextThreshold(calm, colony)).toBeLessThan(before);

    const gold = (withPlant: boolean) => {
      const b = board();
      b.terrain[at(14, 4)] = Terrain.Mountain;
      b.terrain[at(14, 6)] = Terrain.Mountain;
      place(b, 14, 5, 1, Kind.Mine);
      if (withPlant) place(b, 15, 5, 1, Kind.PowerPlant);
      run(b, Math.round((calm.combat.buildSeconds + 1) * calm.tickRate));
      return b.colonies[0].bonusGold;
    };
    expect(gold(true)).toBeCloseTo(gold(false) * (1 + (calm.unlockables.power.boost ?? 0)));
  });

  it('a missile silo strikes a random building of the colony your army attacks, anywhere on the map', () => {
    const s = board();
    s.colonies[0].order = 2;
    place(s, 3, 9, 1, Kind.MissileSilo);
    place(s, 34, 2, 2, Kind.Cannon);
    const events: SimEvent[] = [];
    for (let i = 0; i < 200 && !events.some((e) => e.type === 'launch'); i++) step(s, calm, events);
    const launch = events.find((e) => e.type === 'launch');
    expect(launch).toBeDefined();
    // It is in the air for a while, aimed at one of the target colony's buildings (never the tower)...
    expect(s.strikes.length).toBe(1);
    const strike = s.strikes[0];
    expect(s.kind[at(Math.floor(strike.x), Math.floor(strike.y))]).toBe(Kind.Cannon);
    const hp = s.hp[at(34, 2)];
    // ...and only does its damage when it lands.
    const later = run(s, Math.round((calm.unlockables.silo.flightSeconds ?? 2) * calm.tickRate) + 1);
    expect(s.strikes.length).toBe(0);
    expect(later.some((e) => e.type === 'blast')).toBe(true);
    expect(s.kind[at(34, 2)] !== Kind.Cannon || s.hp[at(34, 2)] < hp).toBe(true);
  });

  it('a Shield Generator catches missiles outright and most of a nuke', () => {
    const fire = (nuke: boolean, shielded: boolean) => {
      const s = board();
      const target = place(s, 32, 5, 2, Kind.Bastion);
      if (shielded) place(s, 33, 6, 2, Kind.ShieldGen);
      const spec = nuke ? calm.unlockables.nuke : calm.unlockables.silo;
      s.strikes.push({ owner: 1, victim: 2, x0: 3, y0: 5, x: 32.5, y: 5.5, launch: 0, land: 1, radius: spec.splash ?? 1, damage: spec.damage ?? 0, nuke });
      const hp = s.hp[target];
      const events = run(s, 2);
      return { lost: s.kind[target] === Kind.Bastion ? hp - s.hp[target] : hp, caught: events.some((e) => e.type === 'intercept') };
    };
    expect(fire(false, true)).toEqual({ lost: 0, caught: true });
    expect(fire(false, false).lost).toBeGreaterThan(0);
    const open = fire(true, false);
    const domed = fire(true, true);
    expect(open.caught).toBe(false);
    expect(domed.caught).toBe(true);
    expect(domed.lost).toBeLessThan(open.lost * 0.5);
  });

  it('a catapult hits a barbarian camp when its boulder lands, not when it is thrown', () => {
    const s = board();
    addCamp(s, calm, at(20, 5), 1);
    const camp = s.camps[0];
    s.colonies[0].campOrder = 1;
    // Clear the guards away and put a catapult in range of the stockade.
    s.units = s.units.filter((u) => u.owner !== 0);
    const [cx, cy] = campCentre(s, camp);
    const cat = unit(s, 1, UnitType.Catapult, cx + 3, cy);
    const hp = camp.hp;
    const events: SimEvent[] = [];
    for (let i = 0; i < 40 && !events.some((e) => e.type === 'shot'); i++) step(s, calm, events);
    expect(events.some((e) => e.type === 'shot' && e.owner === 1)).toBe(true);
    expect(cat.hp).toBeGreaterThan(0);
    // Thrown, but not landed yet: the stockade is untouched.
    expect(camp.hp).toBe(hp);
    run(s, 8);
    expect(camp.hp).toBeLessThan(hp);
  });

  it('a nuke flattens a whole district, armies included, but only scratches the Center Tower', () => {
    const s = board();
    s.colonies[0].order = 2;
    place(s, 3, 9, 1, Kind.NukeSilo);
    place(s, 30, 2, 2, Kind.Cannon);
    place(s, 31, 3, 2, Kind.Crossbow);
    const tower = s.colonies[1].towerHp;
    const events = run(s, Math.round((calm.combat.buildSeconds + 1 + (calm.unlockables.nuke.flightSeconds ?? 3)) * calm.tickRate) + 2);
    expect(events.some((e) => e.type === 'nuke')).toBe(true);
    expect(s.kind[at(30, 2)]).not.toBe(Kind.Cannon);
    expect(s.colonies[1].alive).toBe(true);
    expect(s.colonies[1].towerHp).toBeGreaterThan(tower * 0.5);
  });

  it('a hex tower shoots nothing, but enemies killed by towers in its aura rise on your side', () => {
    const s = board();
    place(s, 6, 6, 1, Kind.Hex);
    place(s, 7, 6, 1, Kind.Crossbow);
    // Far from the hex, a second crossbow: its kills stay dead.
    place(s, 6, 1, 1, Kind.Crossbow);
    const near = unit(s, 2, UnitType.Warrior, 9.5, 6.5, 1);
    const far = unit(s, 2, UnitType.Warrior, 8.5, 0.5, 1);
    const events = defend(s, 2);
    expect(events.some((e) => e.type === 'charm')).toBe(true);
    expect(near.owner).toBe(1);
    expect(near.hp).toBeGreaterThan(0);
    // Pulled across to stand right beside the Hex Tower, in a streak of its magic.
    expect(Math.max(Math.abs(near.x - 6.5), Math.abs(near.y - 6.5))).toBeLessThanOrEqual(2.01);
    expect(events.some((e) => e.type === 'teleport')).toBe(true);
    expect(far.owner).toBe(2);
    expect(far.hp).toBeLessThanOrEqual(0);
  });

  it('a bewitched attacker forgets its old orders and never turns on its new colony', () => {
    const s = board();
    s.colonies[1].order = 1;
    place(s, 6, 6, 1, Kind.Hex);
    place(s, 7, 6, 1, Kind.Crossbow);
    for (let y = 4; y <= 8; y++) for (let x = 3; x <= 8; x++) if (s.owner[at(x, y)] === 0) place(s, x, y, 1, Kind.House);
    const raider = unit(s, 2, UnitType.Warrior, 9.5, 6.5, 1);
    raider.assign = 1;
    defend(s, 2);
    expect(raider.owner).toBe(1);
    expect(raider.assign ?? 0).toBe(0);
    let struck = 0;
    for (let i = 0; i < 200; i++) {
      const events: SimEvent[] = [];
      step(s, calm, events);
      struck += events.filter((e) => e.type === 'strike' && e.id === raider.id && s.owner[at(Math.floor(e.tx), Math.floor(e.ty))] === 1).length;
      struck += events.filter((e) => e.type === 'hit' && s.owner[e.cell] === 1).length;
    }
    expect(struck).toBe(0);
  });

  it('a teleport tower flings a group of attackers far from the city, dazed', () => {
    const s = board();
    place(s, 8, 6, 1, Kind.Teleport);
    const group = [unit(s, 2, UnitType.Warrior, 11.5, 6.5), unit(s, 2, UnitType.Warrior, 12, 6.8), unit(s, 2, UnitType.Shield, 11.2, 7.1)];
    const events = defend(s, 2);
    expect(events.filter((e) => e.type === 'teleport').length).toBe(3);
    for (const u of group) {
      expect(Math.hypot(u.x - 8.5, u.y - 6.5)).toBeGreaterThan(8);
      expect(u.slowUntil ?? 0).toBeGreaterThan(s.tick);
    }
  });

  it('a tower shrugs off part of every ordinary soldier blow; a ram does full damage', () => {
    const s = board();
    const tower = place(s, 10, 6, 2, Kind.Crossbow);
    s.colonies[0].order = 2;
    unit(s, 1, UnitType.Warrior, 9.5, 6.5, 1000).cooldown = 0;
    run(s, 1);
    expect(calm.health.crossbow - s.hp[tower]).toBeCloseTo(unitTuning(calm, UnitType.Warrior).damage * calm.combat.towerHardness, 0);
  });

  it('a teleport tower never strands anyone: they land on ground that walks back to the city', () => {
    const s = board();
    // A moat of water cuts off the whole east side: no landing over there.
    for (let y = 0; y < H; y++) s.terrain[at(20, y)] = Terrain.Water;
    place(s, 8, 6, 1, Kind.Teleport);
    const group = [unit(s, 2, UnitType.Warrior, 11.5, 6.5), unit(s, 2, UnitType.Warrior, 12, 6.8)];
    defend(s, 2);
    for (const u of group) expect(u.x).toBeLessThan(20);
  });

  it('sappers go for walls, assassins for money buildings', () => {
    const s = board();
    s.colonies[0].order = 2;
    const wall = place(s, 16, 2, 2, Kind.Wall);
    const mine = place(s, 16, 9, 2, Kind.Mine);
    const sapper = unit(s, 1, UnitType.Sapper, 12.5, 5.5);
    const assassin = unit(s, 1, UnitType.Assassin, 12.5, 5.5);
    const d0 = [Math.hypot(sapper.x - 16.5, sapper.y - 2.5), Math.hypot(assassin.x - 16.5, assassin.y - 9.5)];
    run(s, 12);
    expect(Math.hypot(sapper.x - 16.5, sapper.y - 2.5)).toBeLessThan(d0[0]);
    expect(Math.hypot(assassin.x - 16.5, assassin.y - 9.5)).toBeLessThan(d0[1]);
    void wall;
    void mine;
  });

  it('a marksman shoots the healer behind the line first; a railgun pierces the whole line', () => {
    const s = board();
    place(s, 6, 6, 1, Kind.Marksman);
    run(s, Math.round((calm.combat.buildSeconds + 0.5) * calm.tickRate));
    const front = unit(s, 2, UnitType.Warrior, 9.5, 6.5);
    const monk = unit(s, 2, UnitType.Monk, 12.5, 6.5);
    defend(s, 2);
    expect(monk.hp).toBeLessThan(unitTuning(calm, UnitType.Monk).hp);
    expect(front.hp).toBe(unitTuning(calm, UnitType.Warrior).hp);

    const r = board();
    place(r, 6, 6, 1, Kind.Railgun);
    run(r, Math.round((calm.combat.buildSeconds + 0.5) * calm.tickRate));
    const line = [9.5, 11.5, 13.5].map((x) => unit(r, 2, UnitType.Giant, x, 6.5));
    defend(r, 2);
    for (const g of line) expect(g.hp).toBeLessThan(unitTuning(calm, UnitType.Giant).hp);
  });

  it('towers cannot see an assassin until it is right beside them', () => {
    const s = board();
    place(s, 6, 6, 1, Kind.Crossbow);
    run(s, Math.round((calm.combat.buildSeconds + 0.5) * calm.tickRate));
    const sneak = unit(s, 2, UnitType.Assassin, 9.5, 6.5);
    sneak.cooldown = 1000;
    s.colonies[1].order = 0;
    const full = sneak.hp;
    defend(s, 3);
    expect(sneak.hp).toBe(full);
  });

  it('new money and science buildings earn what they say', () => {
    const s = board();
    const spies = place(s, 8, 8, 1, Kind.SpyDen);
    expect(buildingYield(s, calm, spies, 1, Kind.SpyDen).science).toBeCloseTo(calm.unlockables.spyden.per ?? 0);
    s.colonies[0].gold = 0;
    const alchemist = place(s, 9, 9, 1, Kind.Alchemist);
    expect(buildingYield(s, calm, alchemist, 1, Kind.Alchemist).science).toBe(0);
    s.colonies[0].gold = 100;
    expect(buildingYield(s, calm, alchemist, 1, Kind.Alchemist).science).toBeGreaterThan(0);
    expect(buildingYield(s, calm, alchemist, 1, Kind.Alchemist).gold).toBeLessThan(0);
  });
});

describe('every unit has its own role', () => {
  it('each has a clear strength and a clear weakness', () => {
    const u = (type: number) => unitTuning(calm, type);
    expect(u(UnitType.Archer).siege!).toBeLessThan(0.5); // archers: hopeless against buildings...
    expect(u(UnitType.Archer).vsUnits!).toBeGreaterThan(1); // ...deadly against units
    expect(u(UnitType.Spearman).vsUnits!).toBeLessThan(0.5); // spearmen: poor fighters...
    expect(u(UnitType.Knight).siege!).toBeLessThan(0.5); // knights: poor at buildings...
    expect(u(UnitType.Shield).vsUnits!).toBeLessThan(1); // shields: weak hitters
    expect(u(UnitType.Hound).vsUnits!).toBeLessThan(1); // hounds: useless in a fight
  });

  it('warriors hit harder together', () => {
    const lone = board();
    // The foe is a monk: it never strikes back, so nobody dies before striking.
    const foe1 = unit(lone, 2, UnitType.Monk, 15.5, 5.5, 10000);
    unit(lone, 1, UnitType.Warrior, 14.8, 5.5);
    run(lone, 1);
    const alone = 10000 - foe1.hp;

    const mob = board();
    const foe2 = unit(mob, 2, UnitType.Monk, 15.5, 5.5, 10000);
    for (const [x, y] of [[14.8, 5.5], [16.2, 5.5], [15.5, 4.8], [15.5, 6.2]]) unit(mob, 1, UnitType.Warrior, x, y);
    run(mob, 1);
    const together = 10000 - foe2.hp;
    expect(alone).toBeCloseTo(unitTuning(calm, UnitType.Warrior).damage);
    expect(together).toBeGreaterThan(4 * alone * 1.2);
  });

  it('towers shoot shields first, and shields shrug off half the damage', () => {
    const s = board();
    place(s, 15, 5, 1, Kind.Crossbow);
    const near = unit(s, 2, UnitType.Warrior, 16.5, 5.5, 1000);
    const shield = unit(s, 2, UnitType.Shield, 19.5, 5.5, 1000); // further away, still in range
    defend(s, 1);
    expect(near.hp).toBe(1000);
    expect(shield.hp).toBeCloseTo(1000 - calm.defence.crossbow.damage * unitTuning(calm, UnitType.Shield).towerArmor!);
  });

  it('hounds on a raid ignore fights, and loot gold from every house they destroy', () => {
    const s = board();
    s.colonies[0].order = 2;
    s.colonies[0].gold = 0;
    const house = place(s, 20, 5, 2, Kind.House);
    s.hp[house] = 1;
    const guard = unit(s, 2, UnitType.Warrior, 19.5, 6.3, 1000);
    unit(s, 1, UnitType.Hound, 19.5, 5.5);
    const events: SimEvent[] = [];
    for (let i = 0; i < 60 && s.owner[house] === 2; i++) {
      for (const u of s.units) if (u.owner === 2) u.cooldown = 99; // keep the guard from biting back
      step(s, calm, events);
    }
    expect(s.owner[house]).not.toBe(2);
    expect(events.some((e) => e.type === 'loot')).toBe(true);
    expect(s.colonies[0].gold).toBeGreaterThanOrEqual(unitTuning(calm, UnitType.Hound).plunder!);
    expect(guard.hp).toBe(1000);
  });

  it('spearmen on the attack throw spears that carve a line through buildings, unprovoked', () => {
    const s = board();
    s.colonies[0].order = 2;
    const row = [18, 19, 20, 21].map((x) => place(s, x, 5, 2, Kind.Wall));
    unit(s, 1, UnitType.Spearman, 16.5, 5.5);
    const events = run(s, 30);
    expect(events.some((e) => e.type === 'shot' && e.style === 'spear')).toBe(true);
    // Every wall in the line took a spear, not just the first.
    for (const c of row) expect(s.hp[c]).toBeLessThanOrEqual(calm.health.wall - unitTuning(calm, UnitType.Spearman).spearDamage!);
  });

  it('knights hunt enemy units from much further than others notice them', () => {
    const sees = (type: number) => {
      const s = board();
      s.colonies[0].order = 2;
      // An enemy 5 squares off to the side of the road to the enemy tower.
      const foe = unit(s, 2, UnitType.Giant, 12.5, 10.5, 10000);
      const u = unit(s, 1, type, 12.5, 5.5);
      for (let i = 0; i < 10; i++) {
        step(s, calm, []);
        foe.x = 12.5;
        foe.y = 10.5;
      }
      return u.y; // moved towards the foe?
    };
    // (A warrior may drift a little sideways on its lane; the knight rides straight at the foe.)
    expect(sees(UnitType.Knight)).toBeGreaterThan(6.5);
    expect(sees(UnitType.Knight)).toBeGreaterThan(sees(UnitType.Warrior) + 0.3);
  });

  it("a giant's stomp crushes the enemy squares around it too", () => {
    const s = board();
    place(s, 15, 3, 1, Kind.GiantLair);
    unit(s, 1, UnitType.Giant, 15.5, 5.5);
    unit(s, 2, UnitType.Warrior, 16.2, 5.5, 1000);
    const houses = [place(s, 15, 6, 2, Kind.House), place(s, 14, 5, 2, Kind.House)];
    run(s, 3);
    for (const c of houses) expect(s.owner[c] !== 2 || s.hp[c] < calm.health.house).toBe(true);
  });
});

describe('the AI uses its research', () => {
  it('in a long match rivals specialise: a handful of discoveries each, and they build what they unlock', () => {
    const s = createGame({ seed: 77, model: 'local', colonies: 4, tuning, bots: [2, 3, 4], aiAttacks: false });
    for (let i = 0; i < 12000; i++) step(s, tuning, []);
    for (const colony of s.colonies.slice(1)) {
      // Rivals keep discovering for as long as they make science: there is no cap.
      expect(colony.unlocked.length).toBeGreaterThanOrEqual(2);
      expect(colony.unlocked.some((k) => colony.counts[k] > 0)).toBe(true);
    }
    // Between them, the rivals field new army buildings and new towers.
    const all = (kinds: number[]) => s.colonies.slice(1).reduce((n, c) => n + kinds.reduce((m, k) => m + c.counts[k], 0), 0);
    expect(all(PRODUCERS.filter((k) => k !== Kind.Camp)) + all([Kind.Ballista, Kind.Flame, Kind.Frost, Kind.Lightning, Kind.Cannon, Kind.Obelisk, Kind.MachineGun])).toBeGreaterThan(0);
    // It never builds what it has not unlocked.
    for (const colony of s.colonies.slice(1)) {
      for (const kind of Object.keys(UNLOCK_KEY).map(Number)) if (colony.counts[kind] > 0) expect(isLocked(colony, kind)).toBe(false);
    }
  }, 300000);
});

describe('late-game wonders', () => {
  it('a Storm Spire brings lightning down on the thickest crowd, leaping through it', () => {
    const s = board();
    place(s, 10, 5, 1, Kind.StormSpire);
    const loner = unit(s, 2, UnitType.Shield, 13.5, 5.5, 10000);
    const crowd: Unit[] = [];
    for (let i = 0; i < 6; i++) crowd.push(unit(s, 2, UnitType.Shield, 20.5 + (i % 3) * 0.6, 4.5 + Math.floor(i / 3) * 0.8, 10000));
    const events = defend(s, 1);
    expect(crowd.filter((u) => u.hp < 10000).length).toBeGreaterThanOrEqual(5);
    expect(events.filter((e) => e.type === 'shot' && e.style === 'lightning').length).toBeGreaterThanOrEqual(6);
    expect(loner.hp).toBeLessThanOrEqual(10000);
  });

  it('an Earthshaker batters enemy buildings around it and knocks attackers flat, sparing its own', () => {
    const s = board();
    place(s, 12, 5, 1, Kind.Earthshaker);
    const theirs = place(s, 18, 5, 2, Kind.Wall);
    const ours = place(s, 14, 5, 1, Kind.Wall);
    const foe = unit(s, 2, UnitType.Warrior, 16.5, 6.5, 1000);
    const events = defend(s, 1);
    expect(s.hp[theirs]).toBeLessThan(maxHealthAt(s, calm, theirs));
    expect(s.hp[ours]).toBe(maxHealthAt(s, calm, ours));
    expect(foe.hp).toBeLessThan(1000);
    expect(foe.stunUntil ?? 0).toBeGreaterThan(s.tick);
    expect(events.some((e) => e.type === 'blast' && e.style === 'quake')).toBe(true);
  });

  it('the Colossus earns gold for every house, and a city can have only one', () => {
    const s = board();
    const colony = s.colonies[0];
    colony.unlocked.push(Kind.Colossus);
    const c = place(s, 6, 5, 1, Kind.Colossus);
    const spec = calm.unlockables.colossus;
    colony.houses = 200;
    expect(buildingYield(s, calm, c, 1, Kind.Colossus).gold).toBeCloseTo((spec.gold! + spec.per! * 200) * colony.mods.gold, 3);
    colony.gold = 100000;
    const open = at(6, 8);
    s.owner[open] = 1;
    s.kind[open] = Kind.House;
    expect(applyCommand(s, calm, { type: 'convert', owner: 1, cell: open, to: Kind.Colossus }, [])).toBe(false);
    // (Only because it already has one.)
    colony.counts[Kind.Colossus] = 0;
    expect(applyCommand(s, calm, { type: 'convert', owner: 1, cell: open, to: Kind.Colossus }, [])).toBe(true);
  });
});

describe('aircraft fly escort', () => {
  it('on the attack, a gunship keeps with the army, circling it, instead of chasing strays or racing ahead', () => {
    const s = board();
    s.colonies[0].order = 2;
    const army: Unit[] = [];
    for (let i = 0; i < 12; i++) army.push(unit(s, 1, UnitType.Shield, 12.5 + (i % 4) * 0.7, 4.5 + Math.floor(i / 4) * 0.8, 5000));
    const gunship = unit(s, 1, UnitType.Gunship, 13.5, 5.5, 5000);
    // A stray far off to the side of the army, but within the gunship's own hunting reach.
    const stray = unit(s, 2, UnitType.Warrior, 13.5, 11.5, 5000);
    let worst = 0;
    const seen = new Set<string>();
    for (let i = 0; i < 80; i++) {
      step(s, calm, []);
      stray.x = 13.5;
      stray.y = 11.5;
      const cx = army.reduce((a, u) => a + u.x, 0) / army.length;
      const cy = army.reduce((a, u) => a + u.y, 0) / army.length;
      worst = Math.max(worst, Math.hypot(gunship.x - cx, gunship.y - cy));
      seen.add(`${Math.round(gunship.x)},${Math.round(gunship.y)}`);
    }
    expect(worst).toBeLessThan(5);
    expect(stray.hp).toBe(5000);
    // It moves about round the army rather than hanging in one spot.
    expect(seen.size).toBeGreaterThan(3);
  });
  it("a dragon at war with one colony still burns a third colony's troops that come near its army", () => {
    const s = board();
    addColony(s, at(20, H - 2), calm);
    s.colonies[1].order = 3;
    const army: Unit[] = [];
    for (let i = 0; i < 8; i++) army.push(unit(s, 2, UnitType.Shield, 20.5 + (i % 4) * 0.7, 5.5 + Math.floor(i / 4) * 0.8, 5000));
    unit(s, 2, UnitType.Dragon, 21.5, 6.5, 5000);
    // The player's troops, right beside that army.
    const mine = unit(s, 1, UnitType.Shield, 22.5, 7.5, 5000);
    let breaths = 0;
    for (let i = 0; i < 60; i++) {
      const events: SimEvent[] = [];
      step(s, calm, events);
      breaths += events.filter((e) => e.type === 'shot' && e.style === 'napalm' && e.owner === 2 && Math.hypot(e.x1 - 22.5, e.y1 - 7.5) < 1).length;
      mine.x = 22.5;
      mine.y = 7.5;
      mine.hp = 5000;
      for (const a of army) a.hp = 5000;
    }
    expect(breaths).toBeGreaterThan(0);
  });
});

describe('premium units', () => {
  it('a dragon keeps close to its army at first, then strays out ahead towards the enemy city', () => {
    const s = board();
    s.colonies[0].order = 2;
    const army: Unit[] = [];
    for (let i = 0; i < 4; i++) {
      const a = unit(s, 1, UnitType.Shield, 14.5 + (i % 2) * 0.7, 9.5 + Math.floor(i / 2) * 0.7, 5000);
      a.stunUntil = 1e9;
      army.push(a);
    }
    const dragon = unit(s, 1, UnitType.Dragon, 15.5, 8.5, 1e6);
    const gap = () => Math.min(...army.map((a) => Math.hypot(a.x - dragon.x, a.y - dragon.y)));
    const towerX = 38;
    let early = 0;
    for (let i = 0; i < 6 * calm.tickRate; i++) {
      run(s, 1);
      early = Math.max(early, gap());
    }
    expect(early).toBeLessThan(4);
    run(s, 45 * calm.tickRate);
    let late = 0;
    let ahead = 0;
    for (let i = 0; i < 10 * calm.tickRate; i++) {
      run(s, 1);
      late += gap();
      ahead += dragon.x;
    }
    late /= 10 * calm.tickRate;
    ahead /= 10 * calm.tickRate;
    expect(late).toBeGreaterThan(early + 2);
    // Out ahead, towards the enemy (but still not far off from its army).
    expect(ahead).toBeGreaterThan(17);
    expect(ahead).toBeLessThan(towerX);
  });

  it("a Dreadnought's turrets shell three different targets at once", () => {
    const s = board();
    s.colonies[0].order = 2;
    unit(s, 1, UnitType.Dreadnought, 12.5, 5.5);
    const foes = [unit(s, 2, UnitType.Shield, 17.5, 3.5, 5000), unit(s, 2, UnitType.Shield, 17.5, 5.5, 5000), unit(s, 2, UnitType.Shield, 17.5, 8.5, 5000)];
    const events = run(s, 12);
    expect(events.filter((e) => e.type === 'shot' && e.style === 'cannon').length).toBeGreaterThanOrEqual(3);
    for (const f of foes) expect(f.hp).toBeLessThan(5000);
  });

  it('a Sky Fortress makes for the enemy city, bombing its nearest buildings first, but takes a while to level it', () => {
    const s = board();
    s.colonies[0].order = 2;
    // Its own army off to one side (held there): it does not stay with them.
    for (let i = 0; i < 6; i++) unit(s, 1, UnitType.Shield, 8.5 + (i % 3) * 0.7, 9.5 + Math.floor(i / 3) * 0.5, 5000).stunUntil = 1e9;
    const fort = unit(s, 1, UnitType.SkyFortress, 20.5, 5.5, 1e6);
    // A house of the enemy city, nearer than its Center Tower.
    const house = place(s, 28, 11, 2, Kind.House);
    const full = s.hp[house];
    const tower = s.colonies[1];
    const hp = tower.towerHp;
    const events: SimEvent[] = [];
    for (let i = 0; i < 40 * calm.tickRate && s.owner[house] === 2; i++) step(s, calm, events);
    // It went for the house, not the tower, and bombed it flat.
    expect(s.owner[house]).not.toBe(2);
    expect(Math.hypot(fort.x - 28.5, fort.y - 11.5)).toBeLessThan(3);
    expect(events.some((e) => e.type === 'shot' && e.style === 'mortar')).toBe(true);
    expect(tower.towerHp).toBe(hp);
    expect(full).toBeGreaterThan(0);
    // Over the tower on its own, it takes well over a minute to bring it down.
    const tx = (tower.tower % W) + 1;
    const ty = ((tower.tower / W) | 0) + 1;
    fort.x = tx;
    fort.y = ty;
    run(s, 60 * calm.tickRate);
    expect(tower.alive).toBe(true);
    expect(tower.towerHp).toBeLessThan(hp);
  });
});

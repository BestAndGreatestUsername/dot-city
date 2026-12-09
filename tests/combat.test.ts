import { describe, expect, it } from 'vitest';
import tuningJson from '../src/data/tuning.json';
import { chooseTarget, doctrineOf, militaryOrder } from '../src/sim/ai';
import { stepCampaign } from '../src/sim/campaign';
import { addCamp } from '../src/sim/camps';
import { enableDisasters } from '../src/sim/disasters';
import { ATTACKING, PRODUCERS } from '../src/sim/catalog';
import { countFarmLinks } from '../src/sim/economy';
import { growInto } from '../src/sim/growth';
import { damageCell, isActive, maxHealth } from '../src/sim/health';
import { passableFor, raidGoals, solidFor } from '../src/sim/nav';
import { coastGoals } from '../src/sim/sea';
import { applyCommand, step } from '../src/sim/sim';
import { addColony, createEmptyState, createGame, hashState, isGrowable, refreshAround } from '../src/sim/state';
import { Kind, Terrain, UnitType, type GameState, type SimEvent, type Tuning, type Unit } from '../src/sim/types';

const tuning = tuningJson as Tuning;

/** Same rules, but nothing grows, so a test board stays exactly as it was laid out. */
const calm: Tuning = structuredClone(tuning);
calm.growth.localEdgeRatePerSecond = 0;

const W = 30;
const H = 10;
const at = (x: number, y: number) => y * W + x;

/** A grass board with the player's tower on the left and an enemy tower on the right. */
function arena(): GameState {
  const s = createEmptyState(W, H, 11, 'local');
  addColony(s, at(3, 4), calm);
  addColony(s, at(24, 4), calm);
  return s;
}

function run(s: GameState, ticks: number, t: Tuning = calm): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) step(s, t, events);
  return events;
}

function placeHouse(s: GameState, x: number, y: number, owner: number): number {
  const c = at(x, y);
  s.kind[c] = Kind.House;
  s.owner[c] = owner;
  s.hp[c] = calm.health.house;
  s.vigor[c] = 1;
  s.colonies[owner - 1].houses++;
  refreshAround(s, c);
  s.navDirty = true;
  return c;
}

/** A finished building, placed directly. */
function placeBuilding(s: GameState, x: number, y: number, owner: number, kind: number): number {
  const c = at(x, y);
  const colony = s.colonies[owner - 1];
  s.kind[c] = kind;
  s.owner[c] = owner;
  s.hp[c] = maxHealth(calm, kind);
  s.readyTick[c] = 0;
  colony.buildings++;
  colony.counts[kind]++;
  if (kind === Kind.Crossbow || kind === Kind.Barracks || kind === Kind.Kennel || kind === Kind.Lodge) s.military.push(c);
  refreshAround(s, c);
  s.navDirty = true;
  return c;
}

function spawn(s: GameState, owner: number, type: number, x: number, y: number): Unit {
  const def = type === UnitType.Hound ? calm.units.hound : calm.units.shield;
  const unit: Unit = { id: s.nextUnitId++, owner, type, x, y, hp: def.hp, home: -1, cooldown: 0, facing: 1 };
  s.units.push(unit);
  s.navDirty = true;
  return unit;
}

function order(s: GameState, owner: number, target: number): boolean {
  return applyCommand(s, calm, { type: 'order', owner, target }, []);
}

/** Three finished barracks for the player; waits on Hold until all twelve shield units exist. */
function armyOfTwelve(s: GameState): void {
  placeBuilding(s, 6, 3, 1, Kind.Barracks);
  placeBuilding(s, 6, 4, 1, Kind.Barracks);
  placeBuilding(s, 6, 5, 1, Kind.Barracks);
  for (let i = 0; i < 3000 && s.units.length < 12; i++) step(s, calm, []);
  expect(s.units.length).toBe(12);
}

function ticksToDefeat(s: GameState, limit: number): number {
  for (let i = 0; i < limit; i++) {
    step(s, calm, []);
    if (!s.colonies[1].alive) return i + 1;
  }
  return Infinity;
}

describe('build-up time (D9)', () => {
  it('a new building starts weak, strengthens over time and is inactive until finished', () => {
    const s = arena();
    s.colonies[0].gold = 1000;
    const cell = placeHouse(s, 8, 2, 1);
    expect(applyCommand(s, calm, { type: 'convert', owner: 1, cell, to: Kind.Crossbow }, [])).toBe(true);
    const full = calm.health.crossbow;
    expect(s.hp[cell]).toBeCloseTo(full * calm.combat.buildStartHealth, 4);
    expect(isActive(s, cell)).toBe(false);
    run(s, 25);
    expect(s.hp[cell]).toBeGreaterThan(full * 0.5);
    expect(s.hp[cell]).toBeLessThan(full);
    expect(isActive(s, cell)).toBe(false);
    run(s, 26);
    expect(s.hp[cell]).toBeCloseTo(full, 2);
    expect(isActive(s, cell)).toBe(true);
  });

  it('an unfinished crossbow tower does not shoot', () => {
    const s = arena();
    s.colonies[1].gold = 1000;
    const cell = placeHouse(s, 20, 1, 2);
    applyCommand(s, calm, { type: 'convert', owner: 2, cell, to: Kind.Crossbow }, []);
    // A yard of the player's right beside it, so the hound on Hold stays put within range.
    placeBuilding(s, 18, 1, 1, Kind.Kennel);
    const hound = spawn(s, 1, UnitType.Hound, 18.5, 1.5);
    const early = run(s, 30);
    expect(early.some((e) => e.type === 'shot')).toBe(false);
    expect(hound.hp).toBe(calm.units.hound.hp);
    const later = run(s, 60);
    expect(later.some((e) => e.type === 'shot')).toBe(true);
  });
});

describe('unit production (D13)', () => {
  it('a barracks keeps exactly its cap of units alive and replaces losses for free', () => {
    const s = arena();
    const colony = s.colonies[0];
    colony.gold = 1000;
    const cell = placeHouse(s, 6, 4, 1);
    // The Shield Barracks has to be researched first.
    expect(applyCommand(s, calm, { type: 'convert', owner: 1, cell, to: Kind.Barracks }, [])).toBe(false);
    colony.unlocked.push(Kind.Barracks);
    expect(applyCommand(s, calm, { type: 'convert', owner: 1, cell, to: Kind.Barracks }, [])).toBe(true);
    const goldAfterBuying = colony.gold;
    run(s, 40);
    expect(s.units.length).toBe(0); // still under construction
    const cap = calm.units.shield.cap;
    run(s, Math.round(((calm.combat.armyBuildSeconds ?? calm.combat.buildSeconds) + cap * calm.units.shield.spawnSeconds + 5) * calm.tickRate));
    expect(s.units.length).toBe(cap);
    run(s, 600);
    expect(s.units.length).toBe(cap);
    // Units cost nothing: gold only went up from income.
    expect(colony.gold).toBeGreaterThan(goldAfterBuying);

    s.units[0].hp = 0;
    run(s, 1);
    expect(s.units.length).toBe(cap - 1);
    run(s, Math.round((calm.units.shield.spawnSeconds + 1) * calm.tickRate));
    expect(s.units.length).toBe(cap);
    expect(s.units.every((u) => u.type === UnitType.Shield && u.home === cell)).toBe(true);
  });

  it('a hound yard produces hounds', () => {
    const s = arena();
    placeBuilding(s, 6, 4, 1, Kind.Kennel);
    run(s, Math.round((calm.units.hound.cap * calm.units.hound.spawnSeconds + 5) * calm.tickRate));
    expect(s.units.length).toBe(calm.units.hound.cap);
    expect(s.units.every((u) => u.type === UnitType.Hound)).toBe(true);
  });
});

describe('the military order (D12)', () => {
  it('accepts Hold or a living enemy, and nothing else', () => {
    const s = arena();
    expect(order(s, 1, 1)).toBe(false); // itself
    expect(order(s, 1, 7)).toBe(false); // nobody
    expect(order(s, 1, 0)).toBe(false); // already holding
    expect(order(s, 1, 2)).toBe(true);
    expect(s.colonies[0].order).toBe(2);
    expect(order(s, 1, 2)).toBe(false); // no change
    expect(order(s, 1, 0)).toBe(true);
  });

  it('units on Hold gather at their barracks and never attack buildings', () => {
    const s = arena();
    placeBuilding(s, 6, 4, 1, Kind.Barracks);
    placeHouse(s, 15, 4, 2);
    const unit = spawn(s, 1, UnitType.Shield, 14.5, 4.5);
    const events = run(s, 400);
    expect(Math.hypot(unit.x - 6.5, unit.y - 4.5)).toBeLessThan(2.5);
    expect(events.some((e) => e.type === 'hit' || e.type === 'destroy')).toBe(false);
  });
});

describe('movement through squares (D11)', () => {
  it('own squares are open, walls included; enemy squares are solid', () => {
    const s = arena();
    const mine = placeBuilding(s, 10, 4, 1, Kind.Wall);
    const theirs = placeBuilding(s, 12, 4, 2, Kind.Wall);
    expect(passableFor(s, mine, 1)).toBe(true);
    expect(solidFor(s, mine, 1)).toBe(false);
    expect(passableFor(s, theirs, 1)).toBe(false);
    expect(solidFor(s, theirs, 1)).toBe(true);
    expect(passableFor(s, at(11, 4), 1)).toBe(true); // empty ground
  });

  it('a unit walks home straight through its own wall line', () => {
    const s = arena();
    placeBuilding(s, 6, 4, 1, Kind.Barracks);
    for (let y = 0; y < H; y++) placeBuilding(s, 10, y, 1, Kind.Wall);
    const unit = spawn(s, 1, UnitType.Shield, 16.5, 4.5);
    run(s, 300);
    expect(unit.x).toBeLessThan(9);
  });

  it('an enemy wall line across the whole map has to be broken to get through', () => {
    const s = arena();
    for (let y = 0; y < H; y++) placeBuilding(s, 15, y, 2, Kind.Wall);
    const unit = spawn(s, 1, UnitType.Shield, 10.5, 4.5);
    order(s, 1, 2);
    const events = run(s, 100);
    expect(unit.x).toBeLessThan(15); // still on the near side
    expect(events.some((e) => e.type === 'hit' && e.cell % W === 15)).toBe(true);
  });
});

describe('attacking (D11, D14, D15)', () => {
  it('twelve shield units destroy an undefended tower, and the colony falls with it', () => {
    const s = arena();
    const enemyHouse = placeHouse(s, 26, 6, 2);
    armyOfTwelve(s);
    order(s, 1, 2);
    const events: SimEvent[] = [];
    for (let i = 0; i < 4000 && s.colonies[1].alive; i++) step(s, calm, events);

    const enemy = s.colonies[1];
    expect(enemy.alive).toBe(false);
    expect(events.some((e) => e.type === 'defeat' && e.owner === 2)).toBe(true);
    expect(events.some((e) => e.type === 'shot' && e.owner === 2)).toBe(true); // the tower fought back
    // D16: every square of the fallen colony is rubble, and the attackers stand down.
    for (const cell of [...enemy.towerCells, enemyHouse]) {
      expect(s.kind[cell]).toBe(Kind.Rubble);
      expect(s.owner[cell]).toBe(0);
    }
    expect(s.colonies[0].order).toBe(0);
    expect(order(s, 1, 2)).toBe(false);

    // The rubble clears and the land is open again.
    run(s, Math.round(calm.combat.defeatRubbleSeconds * calm.tickRate) + 2);
    expect(s.kind[enemyHouse]).toBe(Kind.Empty);
    expect(isGrowable(s, enemyHouse)).toBe(true);
  });

  it('walls around the tower measurably slow the same attack down', () => {
    const open = arena();
    armyOfTwelve(open);
    order(open, 1, 2);
    const openTicks = ticksToDefeat(open, 6000);

    const walled = arena();
    for (const cell of walled.colonies[1].towerCells) {
      for (const n of [cell - W, cell + 1, cell + W, cell - 1]) {
        if (walled.kind[n] === Kind.Empty) placeBuilding(walled, n % W, (n / W) | 0, 2, Kind.Wall);
      }
    }
    armyOfTwelve(walled);
    order(walled, 1, 2);
    const walledTicks = ticksToDefeat(walled, 6000);

    expect(openTicks).toBeLessThan(Infinity);
    expect(walledTicks).toBeGreaterThan(openTicks + 15);
  });

  it('crossbow towers measurably slow the same attack down', () => {
    const open = arena();
    armyOfTwelve(open);
    order(open, 1, 2);
    const openTicks = ticksToDefeat(open, 6000);

    const guarded = arena();
    for (const [x, y] of [[22, 3], [22, 6], [27, 3], [27, 6]]) placeBuilding(guarded, x, y, 2, Kind.Crossbow);
    armyOfTwelve(guarded);
    order(guarded, 1, 2);
    const guardedTicks = ticksToDefeat(guarded, 6000);

    expect(guardedTicks).toBeGreaterThan(openTicks + 15);
  });

  it('the Center Tower stops a rush of six hounds by itself', () => {
    const s = arena();
    for (let i = 0; i < 6; i++) spawn(s, 1, UnitType.Hound, 18.5, 2.5 + i * 0.8);
    order(s, 1, 2);
    run(s, 600);
    expect(s.units.length).toBe(0);
    expect(s.colonies[1].alive).toBe(true);
    expect(s.colonies[1].towerHp).toBeGreaterThan(calm.health.tower * 0.5);
  });

  it('hounds go for houses the defences cannot reach', () => {
    const s = arena();
    const guarded = placeHouse(s, 23, 4, 2); // right beside the tower
    const exposed = placeHouse(s, 16, 8, 2); // far outside its range
    expect(raidGoals(s, calm, 2)).toEqual([exposed]);
    spawn(s, 1, UnitType.Hound, 10.5, 4.5);
    order(s, 1, 2);
    for (let i = 0; i < 600 && s.kind[exposed] === Kind.House; i++) step(s, calm, []);
    expect(s.kind[exposed]).toBe(Kind.Rubble);
    expect(s.kind[guarded]).toBe(Kind.House);
  });

  it('units fight enemy units that come near', () => {
    const s = arena();
    const shield = spawn(s, 1, UnitType.Shield, 12.5, 4.5);
    spawn(s, 2, UnitType.Hound, 14.5, 4.5);
    const events = run(s, 200);
    expect(events.some((e) => e.type === 'unitDied' && e.owner === 2)).toBe(true);
    expect(s.units).toEqual([shield]);
    expect(shield.hp).toBeLessThan(calm.units.shield.hp);
  });
});

describe('units do not get stuck', () => {
  it('enemies on opposite sides of water do not stand and stare: each carries on with its order', () => {
    const s = arena();
    // A lake two squares wide between them, open ground above and below it.
    for (let y = 2; y <= 7; y++) for (const x of [14, 15]) s.terrain[at(x, y)] = Terrain.Water;
    placeBuilding(s, 6, 4, 1, Kind.Barracks);
    const mine = spawn(s, 1, UnitType.Shield, 13.5, 4.5);
    const theirs = spawn(s, 2, UnitType.Shield, 16.5, 4.5);
    order(s, 2, 1);
    const start = theirs.x;
    run(s, 150);
    // The attacker went around the lake instead of pressing against it.
    expect(Math.hypot(theirs.x - start, theirs.y - 4.5)).toBeGreaterThan(2);
    // The defender is not pressed against the water either (it went home, or round the lake to
    // meet the attacker coming round).
    const pressed = mine.x > 13 && mine.x < 14 && mine.y > 2 && mine.y < 8;
    expect(pressed).toBe(false);
  });

  it('a unit slides around the corner of an enemy square to reach an enemy unit', () => {
    const s = arena();
    placeBuilding(s, 12, 4, 2, Kind.Wall);
    // The foe is diagonally across the wall's corner.
    const hunter = spawn(s, 1, UnitType.Shield, 11.5, 4.5);
    const prey = spawn(s, 2, UnitType.Hound, 12.6, 5.6);
    prey.hp = 1000; // keeps it alive and in place long enough to be reached
    const before = Math.hypot(prey.x - hunter.x, prey.y - hunter.y);
    for (let i = 0; i < 40; i++) {
      step(s, calm, []);
      prey.x = 12.6;
      prey.y = 5.6;
    }
    expect(Math.hypot(prey.x - hunter.x, prey.y - hunter.y)).toBeLessThan(Math.min(before, calm.combat.meleeRange + 0.1));
  });
});

describe('destruction and rubble (D4)', () => {
  it('a destroyed square becomes rubble that nothing can grow on, then clears', () => {
    const s = arena();
    const cell = placeHouse(s, 5, 4, 1);
    const events: SimEvent[] = [];
    expect(damageCell(s, calm, cell, 5, events)).toBe(false);
    expect(s.kind[cell]).toBe(Kind.House);
    expect(damageCell(s, calm, cell, 500, events)).toBe(true);
    expect(s.kind[cell]).toBe(Kind.Rubble);
    expect(s.owner[cell]).toBe(0);
    expect(s.colonies[0].houses).toBe(0);
    expect(isGrowable(s, cell)).toBe(false);
    expect(passableFor(s, cell, 2)).toBe(true);

    const waiting = run(s, Math.round(calm.combat.rubbleSeconds * calm.tickRate) - 2);
    expect(s.kind[cell]).toBe(Kind.Rubble);
    expect(waiting.some((e) => e.type === 'clear')).toBe(false);
    const after = run(s, 4);
    expect(s.kind[cell]).toBe(Kind.Empty);
    expect(after.some((e) => e.type === 'clear' && e.cell === cell)).toBe(true);
    expect(isGrowable(s, cell)).toBe(true);
  });

  it('with growth on, the city grows back over cleared rubble but not before', () => {
    const s = arena();
    const cell = at(5, 4); // touches the player's tower
    placeHouse(s, 5, 4, 1);
    damageCell(s, tuning, cell, 500, []);
    const rubbleTicks = Math.round(tuning.combat.rubbleSeconds * tuning.tickRate);
    for (let i = 0; i < rubbleTicks - 1; i++) {
      step(s, tuning, []);
      expect(s.kind[cell]).toBe(Kind.Rubble);
    }
    run(s, 6000, tuning);
    expect(s.kind[cell]).toBe(Kind.House);
    expect(s.owner[cell]).toBe(1);
  });

  it('keeps the farm links right when a farm in a block is destroyed', () => {
    const s = arena();
    const colony = s.colonies[0];
    // A row of three farms: the middle one links to both ends.
    placeBuilding(s, 9, 2, 1, Kind.Farm);
    const middle = placeBuilding(s, 10, 2, 1, Kind.Farm);
    placeBuilding(s, 11, 2, 1, Kind.Farm);
    colony.farmLinks = countFarmLinks(s, 1);
    expect(colony.farmLinks).toBe(4);

    damageCell(s, calm, middle, 500, []);
    expect(colony.farmLinks).toBe(0); // the two ends no longer touch anything
    expect(colony.farmLinks).toBe(countFarmLinks(s, 1));
    expect(colony.counts[Kind.Farm]).toBe(2);
    expect(colony.buildings).toBe(2);
  });

  it('a barracks that is destroyed stops replacing its units, which fight on', () => {
    const s = arena();
    const cell = placeBuilding(s, 6, 4, 1, Kind.Barracks);
    run(s, Math.round((calm.units.shield.cap * calm.units.shield.spawnSeconds + 5) * calm.tickRate));
    expect(s.units.length).toBe(calm.units.shield.cap);
    damageCell(s, calm, cell, 5000, []);
    expect(s.military.length).toBe(0);
    expect(s.units.every((u) => u.home === -1)).toBe(true);
    s.units[0].hp = 0;
    run(s, 400);
    expect(s.units.length).toBe(calm.units.shield.cap - 1);
  });
});

describe('attackers spread out', () => {
  it('a pack of hounds raids several houses at once instead of piling onto one', () => {
    const s = arena();
    // A row of exposed enemy houses far from the tower.
    const houses = [10, 11, 12, 13, 14, 15].map((x) => placeHouse(s, x, 8, 2));
    for (let i = 0; i < 6; i++) spawn(s, 1, UnitType.Hound, 9.5 + i * 0.1, 6.5);
    order(s, 1, 2);
    const events: SimEvent[] = [];
    const struck = new Set<number>();
    for (let i = 0; i < 400 && !events.some((e) => e.type === 'destroy'); i++) {
      step(s, calm, events);
      for (const e of events) if (e.type === 'hit') struck.add(e.cell);
    }
    // Before the first house fell, at least three different houses were under attack.
    expect(struck.size).toBeGreaterThanOrEqual(3);
    for (const cell of struck) expect(houses).toContain(cell);
  });

  it('never puts more hounds on a house than it needs', () => {
    const s = arena();
    const houses = [10, 11, 12, 13, 14, 15].map((x) => placeHouse(s, x, 8, 2));
    for (let i = 0; i < 6; i++) spawn(s, 1, UnitType.Hound, 9.5 + i * 0.1, 6.5);
    order(s, 1, 2);
    // A house (20 health) needs two hounds (2 damage a bite): count bites per house per tick.
    // (Once the houses are gone the pack moves on to the tower, which is big enough for everyone.)
    let worst = 0;
    for (let i = 0; i < 300; i++) {
      const events: SimEvent[] = [];
      step(s, calm, events);
      const perCell = new Map<number, number>();
      for (const e of events) if (e.type === 'hit' && houses.includes(e.cell)) perCell.set(e.cell, (perCell.get(e.cell) ?? 0) + 1);
      for (const n of perCell.values()) worst = Math.max(worst, n);
    }
    expect(worst).toBeLessThanOrEqual(2);
  });

  it('shield units still mass on the tower itself', () => {
    const s = arena();
    armyOfTwelve(s);
    order(s, 1, 2);
    // Every shield unit that reaches the tower joins in: count how many different ones strike it.
    const tower = s.colonies[1].towerCells;
    const strikers = new Set<number>();
    for (let i = 0; i < 4000 && s.colonies[1].alive; i++) {
      const events: SimEvent[] = [];
      step(s, calm, events);
      for (const e of events) {
        if (e.type === 'strike' && tower.includes(Math.floor(e.ty) * W + Math.floor(e.tx))) strikers.add(e.id);
      }
    }
    expect(s.colonies[1].alive).toBe(false);
    expect(strikers.size).toBeGreaterThanOrEqual(6);
  });
});

describe('the builder AI', () => {
  const play = (seed: number) => {
    // Attacks are off here so these tests look at building alone.
    const s = createGame({ seed, model: 'local', colonies: 4, tuning, bots: [2, 3, 4], aiAttacks: false });
    for (let i = 0; i < 7200; i++) step(s, tuning, []);
    return s;
  };

  it('builds an economy of grouped farms, defences and an army, and keeps most squares as houses', () => {
    const s = play(2026);
    for (const id of [2, 3, 4]) {
      const colony = s.colonies[id - 1];
      const farms = colony.counts[Kind.Farm];
      expect(farms).toBeGreaterThanOrEqual(10);
      // Grouped: on average every farm touches at least two other farms.
      expect(colony.farmLinks / farms).toBeGreaterThanOrEqual(2);
      // Towers and walls as its playstyle wants them: a Warlord or Saboteur builds hardly any
      // towers and no walls at all; everyone else has both.
      const style = doctrineOf(colony);
      const towers = ATTACKING.reduce((n, k) => n + colony.counts[k], 0);
      const walls = colony.counts[Kind.Wall] + colony.counts[Kind.Bastion] + colony.counts[Kind.Thorns];
      expect(towers).toBeGreaterThanOrEqual(style.defenceScale < 0.5 ? 1 : 3);
      expect(PRODUCERS.reduce((n, k) => n + colony.counts[k], 0)).toBeGreaterThanOrEqual(1);
      if (style.walls === 'none' || style.wallScale === 0) expect(walls).toBe(0);
      else expect(walls).toBeGreaterThanOrEqual(4);
      expect(colony.houses / (colony.houses + colony.buildings)).toBeGreaterThanOrEqual(tuning.ai.minHouseShare - 0.05);
      expect(s.units.some((u) => u.owner === id)).toBe(true);
      expect(colony.order).toBe(0); // attacks are switched off in this test
    }
    expect(s.colonies[0].buildings).toBe(0); // the player's colony is never touched
  }, 300000);

  it('converts interior houses for its economy, so it does not choke its own growth', () => {
    const withAi = play(77);
    const without = createGame({ seed: 77, model: 'local', colonies: 4, tuning });
    for (let i = 0; i < 7200; i++) step(without, tuning, []);
    for (const id of [2, 3, 4]) {
      const a = withAi.colonies[id - 1];
      const b = without.colonies[id - 1];
      // Total squares stay close to what the colony reaches when it converts nothing at all.
      expect(a.houses + a.buildings).toBeGreaterThan((b.houses + b.buildings) * 0.8);
    }
  }, 300000);

  it('pays for everything: it never goes into debt', () => {
    const s = createGame({ seed: 9, model: 'local', colonies: 4, tuning, bots: [2, 3, 4] });
    for (let i = 0; i < 4000; i++) {
      step(s, tuning, []);
      for (const colony of s.colonies) expect(colony.gold).toBeGreaterThanOrEqual(0);
    }
  }, 300000);
});

describe('stone, hold and grudges', () => {
  it('mountains stop ground units, but a sapper blasts a way through', () => {
    const s = arena();
    const rock = 6 * W + 20;
    s.terrain[rock] = Terrain.Mountain;
    expect(passableFor(s, rock, 1)).toBe(false);
    // A wall of rock across the whole arena between the sapper and the enemy.
    for (let y = 0; y < s.height; y++) s.terrain[y * W + 20] = Terrain.Mountain;
    s.colonies[0].order = 2;
    spawn(s, 1, UnitType.Sapper, 18.5, 6.5);
    const events: SimEvent[] = [];
    for (let i = 0; i < 200; i++) step(s, calm, events);
    expect(events.some((e) => e.type === 'terrain')).toBe(true);
    let open = 0;
    for (let y = 0; y < s.height; y++) if (s.terrain[y * W + 20] !== Terrain.Mountain) open++;
    expect(open).toBeGreaterThan(0);
  });

  it('a sapper blasts a ridge in its way even when there is a pass further round', () => {
    const s = arena();
    // A wall of rock with a single pass at the row farthest from the sapper.
    const pass = (6 + (s.height >> 1)) % s.height;
    for (let y = 0; y < s.height; y++) if (y !== pass) s.terrain[y * W + 20] = Terrain.Mountain;
    s.colonies[0].order = 2;
    spawn(s, 1, UnitType.Sapper, 18.5, 6.5);
    const events: SimEvent[] = [];
    for (let i = 0; i < 200; i++) step(s, calm, events);
    const blasted = events.filter((e) => e.type === 'terrain').map((e) => (e.type === 'terrain' ? (e.cell / W) | 0 : -1));
    expect(blasted.length).toBeGreaterThan(0);
    expect(blasted.every((y) => Math.abs(y - 6) <= 2)).toBe(true);
  });

  it('on Hold, units go out to fight intruders anywhere on their land', () => {
    const s = arena();
    // A row of houses far from the barracks, and an intruder chewing on it.
    for (let x = 4; x < 16; x++) placeHouse(s, x, 8, 1);
    const defender = spawn(s, 1, UnitType.Warrior, 4.5, 2.5);
    const intruder = spawn(s, 2, UnitType.Warrior, 15.5, 7.5);
    intruder.hp = 1000;
    s.colonies[0].order = 0;
    const start = Math.hypot(defender.x - 15.5, defender.y - 7.5);
    for (let i = 0; i < 40; i++) {
      step(s, calm, []);
      // The intruder stays put, chewing on the houses.
      intruder.x = 15.5;
      intruder.y = 7.5;
    }
    expect(Math.hypot(defender.x - 15.5, defender.y - 7.5)).toBeLessThan(start - 2);
  });

  it('on Hold, units also go out to meet enemies closing in, a few squares off their land', () => {
    const s = arena();
    for (let x = 4; x < 16; x++) placeHouse(s, x, 8, 1);
    const defender = spawn(s, 1, UnitType.Warrior, 4.5, 2.5);
    // Three squares from the nearest house, and nowhere near the defender.
    const lurker = spawn(s, 2, UnitType.Warrior, 18.5, 5.5);
    lurker.hp = 1000;
    s.colonies[0].order = 0;
    const start = Math.hypot(defender.x - 18.5, defender.y - 5.5);
    for (let i = 0; i < 40; i++) {
      step(s, calm, []);
      lurker.x = 18.5;
      lurker.y = 5.5;
    }
    expect(Math.hypot(defender.x - 18.5, defender.y - 5.5)).toBeLessThan(start - 2);
  });

  it('rivals hit back at whoever is attacking them', () => {
    const s = createGame({ seed: 12, model: 'local', colonies: 5, tuning, bots: [2, 3, 4, 5] });
    const rival = s.colonies[1];
    // Colony 4 is attacking our rival: the rival should pick it as its target.
    s.colonies[3].order = rival.id;
    s.tick = 2000;
    militaryOrder(s, calm, rival);
    expect(rival.grudge).toBe(4);
    expect(chooseTarget(s, calm, rival, 0, rival.grudge)).toBe(4);
  });

  it('a discovery card can be traded for faster city growth instead', () => {
    const s = createGame({ seed: 12, model: 'local', colonies: 2, tuning });
    const colony = s.colonies[0];
    colony.offer = ['ballista', 'flame'];
    colony.pendingDraws = 1;
    expect(applyCommand(s, calm, { type: 'research', owner: 1, choice: 2 }, [])).toBe(true);
    expect(colony.mods.growth).toBeCloseTo(1 + calm.research.growthChoice);
    expect(colony.picks.length).toBe(0); // not a discovery...
    expect(colony.boosts).toBe(1); // ...but a step towards the next age all the same
    expect(colony.offer).toBeNull();
  });

  it('taking growth instead of discoveries still brings the next age', () => {
    const s = createGame({ seed: 12, model: 'local', colonies: 2, tuning });
    const colony = s.colonies[0];
    const events: SimEvent[] = [];
    for (let i = 0; i < calm.ages[1].discoveries; i++) {
      colony.offer = ['ballista', 'flame'];
      colony.pendingDraws = 1;
      applyCommand(s, calm, { type: 'research', owner: 1, choice: 2 }, events);
    }
    expect(colony.age).toBe(2);
    expect(events.some((e) => e.type === 'age' && e.owner === 1)).toBe(true);
  });
});

describe('plunder', () => {
  it("whoever takes a tower shares half its colony's gold; bystanders get nothing", () => {
    const s = createEmptyState(40, 12, 3, 'local');
    addColony(s, 5 * 40 + 2, calm);
    addColony(s, 5 * 40 + 20, calm);
    addColony(s, 5 * 40 + 36, calm);
    const [a, victim, c] = s.colonies;
    a.gold = 0;
    c.gold = 0;
    victim.gold = 400;
    // Only the first colony is attacking the victim.
    a.order = victim.id;
    const events: SimEvent[] = [];
    damageCell(s, calm, victim.tower, victim.towerHp + 1, events, true);
    const defeat = events.find((e) => e.type === 'defeat');
    expect(defeat).toMatchObject({ owner: victim.id, by: [a.id], plunder: 400 * calm.combat.plunderShare });
    expect(a.gold).toBeCloseTo(400 * calm.combat.plunderShare);
    expect(c.gold).toBe(0);
    expect(victim.gold).toBe(0);
    expect(a.order).toBe(0);
  });
});

describe('the Center Tower', () => {
  it('shrugs off most fire from afar, but not blows struck up close', () => {
    const s = createEmptyState(40, 12, 3, 'local');
    addColony(s, 5 * 40 + 5, calm);
    const colony = s.colonies[0];
    const full = colony.towerHp;
    const events: SimEvent[] = [];
    damageCell(s, calm, colony.tower, 100, events);
    const ranged = full - colony.towerHp;
    expect(ranged).toBeCloseTo(100 * (calm.combat.towerRangedShare ?? 1));
    expect(ranged).toBeLessThanOrEqual(30);
    damageCell(s, calm, colony.tower, 100, events, true);
    expect(full - colony.towerHp - ranged).toBeCloseTo(100);
  });
});

describe('the AI at war', () => {
  /** A real match where the player does nothing. Returns every order the AI gave, with its tick. */
  const war = (seed: number, ticks: number, aiAttacks = true) => {
    const s = createGame({ seed, model: 'local', colonies: 4, tuning, bots: [2, 3, 4], aiAttacks });
    const orders: Array<{ tick: number; owner: number; target: number }> = [];
    let hits = 0;
    for (let i = 0; i < ticks; i++) {
      const events: SimEvent[] = [];
      step(s, tuning, events);
      for (const e of events) {
        if (e.type === 'order') orders.push({ tick: s.tick, owner: e.owner, target: e.target });
        else if (e.type === 'hit') hits++;
      }
    }
    return { s, orders, hits };
  };

  it('gathers an army first, then attacks, and real fighting follows', () => {
    const { s, orders, hits } = war(2026, 9000);
    const attacks = orders.filter((o) => o.target !== 0);
    expect(attacks.length).toBeGreaterThan(0);
    // Never before the short grace period is over; after it, whenever an army is ready.
    for (const o of attacks) expect(o.tick).toBeGreaterThanOrEqual(tuning.ai.graceSeconds * tuning.ai.levelAttackDelay[s.aiLevel] * tuning.tickRate);
    void doctrineOf;
    // Nobody attacks themselves or a colony that does not exist.
    for (const o of attacks) {
      expect(o.target).not.toBe(o.owner);
      expect(o.target).toBeGreaterThanOrEqual(1);
      expect(o.target).toBeLessThanOrEqual(4);
    }
    expect(hits).toBeGreaterThan(50);
  }, 300000);

  it('never attacks when attacks are switched off', () => {
    const { orders, hits } = war(2026, 6000, false);
    expect(orders.length).toBe(0);
    expect(hits).toBe(0);
  }, 300000);

  it('retreats to regroup once most of the army it set out with is gone', () => {
    const s = arena();
    s.bots = [2];
    const colony = s.colonies[1];
    placeBuilding(s, 22, 2, 2, Kind.Barracks);
    colony.order = 1;
    colony.launchStrength = 30;
    spawn(s, 2, UnitType.Shield, 20.5, 2.5); // strength 3 of the 30 it launched with
    expect(militaryOrder(s, calm, colony)).toEqual({ type: 'order', owner: 2, target: 0 });
    // With most of its army intact it presses on.
    for (let i = 0; i < 6; i++) spawn(s, 2, UnitType.Shield, 20.5, 2.5);
    expect(militaryOrder(s, calm, colony)).toBeNull();
  });

  it('does not flip back to Hold when enemies reach its tower: units at home defend by themselves', () => {
    const s = arena();
    const colony = s.colonies[1];
    colony.order = 1;
    colony.launchStrength = 9;
    for (let i = 0; i < 3; i++) spawn(s, 2, UnitType.Shield, 12.5, 4.5);
    expect(militaryOrder(s, calm, colony)).toBeNull();
    for (let i = 0; i < calm.ai.recallThreat; i++) spawn(s, 1, UnitType.Hound, 22.5, 6.5);
    expect(militaryOrder(s, calm, colony)).toBeNull();
  });

  it('troops sent to a treasure chest drag it slowly home, and it pays out there', () => {
    const s = arena();
    const chest = at(15, 5);
    s.feature[chest] = 2;
    for (let i = 0; i < 3; i++) spawn(s, 2, UnitType.Shield, 20.5, 4.5 + i * 0.3);
    const gold = s.colonies[1].gold;
    const events: SimEvent[] = [];
    expect(applyCommand(s, calm, { type: 'haul', owner: 2, cell: chest }, events)).toBe(true);
    expect(s.feature[chest]).toBe(0);
    expect(s.loads).toHaveLength(1);
    run(s, 100);
    // Slowly: after ten seconds it has moved, but is not home yet.
    expect(s.loads).toHaveLength(1);
    expect(s.loads[0].x).toBeGreaterThan(15.6);
    run(s, 900);
    expect(s.loads).toHaveLength(0);
    expect(s.colonies[1].gold).toBeGreaterThanOrEqual(gold + calm.map.treasureGold);
  });

  it('haulers find their way round water between them, the load and home', () => {
    const s = arena();
    // A lake wall across the map between the chest and colony 2, open only at the far bottom.
    for (let y = 0; y < H - 1; y++) s.terrain[at(18, y)] = Terrain.Water;
    s.navDirty = true;
    const chest = at(14, 2);
    s.feature[chest] = 2;
    for (let i = 0; i < 3; i++) spawn(s, 2, UnitType.Shield, 21.5, 2.5 + i * 0.3);
    const gold = s.colonies[1].gold;
    expect(applyCommand(s, calm, { type: 'haul', owner: 2, cell: chest }, [])).toBe(true);
    let paid = false;
    for (let k = 0; k < 10 * 240 && !paid; k++) paid = run(s, 1).some((e) => e.type === 'landmark');
    expect(paid).toBe(true);
    expect(s.colonies[1].gold).toBeGreaterThanOrEqual(gold + calm.map.treasureGold);
    // Never through the water.
    for (const u of s.units) expect(s.terrain[at(Math.floor(u.x), Math.floor(u.y))]).not.toBe(Terrain.Water);
  });

  it('haulers go round a rival city if they can, and break their way through it if they must', () => {
    const haulPast = (gap: boolean) => {
      const s = arena();
      // A line of the rival's houses between the chest and colony 2 (with or without a gap at the bottom).
      for (let y = 0; y < (gap ? H - 2 : H); y++) placeHouse(s, 18, y, 1);
      const chest = at(14, 2);
      s.feature[chest] = 2;
      for (let i = 0; i < 3; i++) spawn(s, 2, UnitType.Shield, 21.5, 2.5 + i * 0.3);
      expect(applyCommand(s, calm, { type: 'haul', owner: 2, cell: chest }, [])).toBe(true);
      let paid = false;
      let crossed = false;
      for (let k = 0; k < 10 * 300 && !paid; k++) {
        paid = run(s, 1).some((e) => e.type === 'landmark');
        for (const u of s.units) if (u.owner === 2 && s.owner[at(Math.floor(u.x), Math.floor(u.y))] === 1) crossed = true;
      }
      let broken = 0;
      for (let y = 0; y < H; y++) if (s.owner[at(18, y)] !== 1) broken++;
      return { paid, crossed, broken: gap ? broken - 2 : broken };
    };
    expect(haulPast(true)).toEqual({ paid: true, crossed: false, broken: 0 });
    // Walled in: they smash a way through the houses rather than walking over them.
    const walled = haulPast(false);
    expect(walled.paid).toBe(true);
    expect(walled.broken).toBeGreaterThan(0);
    expect(walled.crossed).toBe(false);
  });

  it('a haul takes the whole army on Hold and every new unit, but not troops out on an attack', () => {
    const s = arena();
    const chest = at(15, 5);
    s.feature[chest] = 2;
    const away = spawn(s, 2, UnitType.Shield, 20.5, 8.5);
    away.assign = 1;
    const held = [0, 1, 2, 3, 4, 5, 6].map((i) => spawn(s, 2, UnitType.Shield, 20.5, 3.5 + i * 0.3));
    expect(applyCommand(s, calm, { type: 'haul', owner: 2, cell: chest }, [])).toBe(true);
    run(s, 2);
    for (const u of held) expect(u.drag).toBe(s.colonies[1].haul);
    expect(away.drag ?? 0).toBe(0);
    s.colonies[1].order = 1;
    const fresh = spawn(s, 2, UnitType.Shield, 21.5, 4.5);
    run(s, 2);
    expect(fresh.drag).toBe(s.colonies[1].haul);
  });

  it('a haul works like an attack order: Hold for the rest, crews see their load home, only free hands take the next one', () => {
    const s = arena();
    const colony = s.colonies[1];
    const chestA = at(15, 5);
    const chestB = at(15, 8);
    s.feature[chestA] = 2;
    s.feature[chestB] = 1;
    colony.order = 1;
    const away = spawn(s, 2, UnitType.Shield, 20.5, 8.5);
    away.assign = 1;
    const crewA = [0, 1, 2].map((i) => spawn(s, 2, UnitType.Shield, 20.5, 3.5 + i * 0.3));
    expect(applyCommand(s, calm, { type: 'haul', owner: 2, cell: chestA }, [])).toBe(true);
    // In place of the attack: the colony is on Hold (the HOLD button lights up), the troops already out carry on.
    expect(colony.order).toBe(0);
    expect(colony.campOrder).toBe(0);
    run(s, 2);
    const loadA = colony.haul;
    for (const u of crewA) expect(u.drag).toBe(loadA);
    expect(away.drag ?? 0).toBe(0);
    expect(away.assign).toBe(1);
    // The next chest: only new hands go for it; the first crew does not switch mid-route.
    expect(applyCommand(s, calm, { type: 'haul', owner: 2, cell: chestB }, [])).toBe(true);
    const fresh = spawn(s, 2, UnitType.Shield, 21.5, 6.5);
    run(s, 2);
    const loadB = colony.haul;
    expect(loadB).not.toBe(loadA);
    for (const u of crewA) expect(u.drag).toBe(loadA);
    expect(fresh.drag).toBe(loadB);
    // Both brought home: everyone is free, and the colony is on Hold.
    let landed = 0;
    for (let k = 0; k < 10 * 240 && landed < 2; k++) landed += run(s, 1).filter((e) => e.type === 'landmark').length;
    expect(landed).toBe(2);
    expect(colony.haul).toBe(0);
    expect(colony.order).toBe(0);
    for (const u of [...crewA, fresh]) {
      expect(u.drag ?? 0).toBe(0);
      expect(u.assign ?? 0).toBe(0);
    }
  });

  it('an attack order after a haul sends no more hands to the rope, but the crew on it brings it home', () => {
    const s = arena();
    const colony = s.colonies[1];
    const chest = at(15, 5);
    s.feature[chest] = 2;
    const crew = [0, 1, 2].map((i) => spawn(s, 2, UnitType.Shield, 20.5, 3.5 + i * 0.3));
    expect(applyCommand(s, calm, { type: 'haul', owner: 2, cell: chest }, [])).toBe(true);
    run(s, 2);
    const load = colony.haul;
    expect(applyCommand(s, calm, { type: 'order', owner: 2, target: 1 }, [])).toBe(true);
    expect(colony.haul).toBe(0);
    const fresh = spawn(s, 2, UnitType.Shield, 21.5, 6.5);
    run(s, 2);
    for (const u of crew) expect(u.drag).toBe(load);
    expect(fresh.drag ?? 0).toBe(0);
    expect(fresh.assign).toBe(1);
  });

  it('more than three hands pull a load a little faster, the more the faster', () => {
    const pulled = (n: number) => {
      const s = arena();
      const chest = at(15, 5);
      s.feature[chest] = 2;
      for (let i = 0; i < n; i++) spawn(s, 2, UnitType.Shield, 16.5 + (i % 4) * 0.3, 4.5 + Math.floor(i / 4) * 0.4);
      expect(applyCommand(s, calm, { type: 'haul', owner: 2, cell: chest }, [])).toBe(true);
      run(s, 30);
      const x0 = s.loads[0].x;
      run(s, 60);
      return s.loads[0].x - x0;
    };
    const three = pulled(3);
    const six = pulled(6);
    const twelve = pulled(12);
    expect(three).toBeGreaterThan(0);
    expect(six).toBeGreaterThan(three * 1.15);
    expect(twelve).toBeGreaterThan(six * 1.15);
    // Only a little faster: a dozen hands are not four times as quick as three.
    expect(twelve).toBeLessThan(three * 2.2);
  });

  it('a crew stuck at a load that will not budge lets it go after a while, instead of standing there for good', () => {
    const s = arena();
    const chest = at(15, 5);
    s.feature[chest] = 2;
    const crew = [0, 1, 2].map((i) => spawn(s, 2, UnitType.Shield, 20.5, 4.5 + i * 0.3));
    expect(applyCommand(s, calm, { type: 'haul', owner: 2, cell: chest }, [])).toBe(true);
    // Wedged behind it: nobody can pull.
    const pin = () => crew.forEach((u, i) => ((u.x = 13.6), (u.y = 5 + i * 0.3)));
    for (let i = 0; i < 60 * calm.tickRate; i++) {
      pin();
      run(s, 1);
    }
    expect(s.colonies[1].haul).toBeGreaterThan(0);
    for (let i = 0; i < 40 * calm.tickRate; i++) {
      pin();
      run(s, 1);
    }
    expect(s.colonies[1].haul).toBe(0);
    for (const u of crew) expect(u.drag ?? 0).toBe(0);
    // Rivals leave it alone for a while.
    expect(s.loads[0].restUntil ?? 0).toBeGreaterThan(s.tick);
  });

  it('only troops close by, on the side it is pulled towards, pull a load', () => {
    const s = arena();
    const chest = at(15, 5);
    s.feature[chest] = 2;
    const crew = [0, 1, 2].map((i) => spawn(s, 2, UnitType.Shield, 20.5, 4.5 + i * 0.3));
    expect(applyCommand(s, calm, { type: 'haul', owner: 2, cell: chest }, [])).toBe(true);
    // Pinned behind it (away from home): it does not budge.
    const pin = () => crew.forEach((u, i) => ((u.x = 13.6), (u.y = 5 + i * 0.3)));
    for (let i = 0; i < 40; i++) {
      pin();
      run(s, 1);
    }
    pin();
    expect(s.loads[0].x).toBeCloseTo(15.5, 1);
  });

  it('rival crews on the same load fight for it, and the winners drag it home', () => {
    const s = arena();
    const chest = at(14, 4);
    s.feature[chest] = 2;
    const mine = [0, 1, 2].map((i) => spawn(s, 1, UnitType.Shield, 10.5, 3.5 + i * 0.5));
    const theirs = [0, 1, 2].map((i) => spawn(s, 2, UnitType.Shield, 18.5, 3.5 + i * 0.5));
    for (const u of theirs) u.hp = 10;
    expect(applyCommand(s, calm, { type: 'haul', owner: 1, cell: chest }, [])).toBe(true);
    expect(applyCommand(s, calm, { type: 'haul', owner: 2, cell: chest }, [])).toBe(true);
    let paid: SimEvent | undefined;
    let hurt = false;
    for (let k = 0; k < 10 * 300 && !paid; k++) {
      paid = run(s, 1).find((e) => e.type === 'landmark');
      hurt ||= mine.some((u) => u.hp < calm.units.shield.hp);
    }
    // The weak crew was cut down on the rope, and the chest went to the side left standing.
    expect(theirs.every((u) => u.hp <= 0)).toBe(true);
    expect(hurt).toBe(true); // they fought back
    expect(paid && paid.type === 'landmark' ? paid.owner : 0).toBe(1);
  });

  it('a Wild Lodge trains the beast native to the ground it stands on', () => {
    const s = arena();
    const c = placeBuilding(s, 22, 2, 2, Kind.Lodge);
    s.biome[c] = 1; // snow
    run(s, Math.ceil(calm.units.yeti.spawnSeconds * calm.tickRate) + 20);
    expect(s.units.some((u) => u.owner === 2 && u.type === UnitType.Yeti)).toBe(true);
  });

  it('each climate brings storms of its own', () => {
    const s = arena();
    s.biome.fill(1); // all snow
    enableDisasters(s, calm);
    const kinds = new Set<string>();
    for (let i = 0; i < 12; i++) {
      s.nextDisaster = s.tick;
      run(s, 1);
      for (const d of s.disasters) kinds.add(d.kind);
      s.disasters.length = 0;
    }
    expect(kinds.has('blizzard')).toBe(true);
  });

  it("a Stormcaller's storm strikes many foes spread far apart, each lightly", () => {
    const s = arena();
    const hp = calm.units.stormcaller.hp;
    const champ: Unit = { id: s.nextUnitId++, owner: 2, type: UnitType.Stormcaller, x: 22.5, y: 5.5, hp, home: -2, cooldown: 0, facing: -1 };
    s.units.push(champ);
    // Foes scattered well apart, none near another, some far off.
    const spots = [[18.5, 1.5], [14.5, 3.5], [11.5, 6.5], [16.5, 9.5], [9.5, 1.5], [13.5, 9.5]];
    const foes = spots.map(([x, y]) => {
      const f = spawn(s, 1, UnitType.Shield, x, y);
      f.hp = 5000;
      f.stunUntil = 1_000_000;
      return f;
    });
    champ.cooldown = 1_000_000;
    let bolts = 0;
    for (let i = 0; i < 25; i++) {
      const events = run(s, 1);
      bolts += events.filter((e) => e.type === 'shot' && e.style === 'lightning' && e.y1 - e.y0 > 5).length;
    }
    expect(bolts).toBeGreaterThanOrEqual(5);
    const hurt = foes.filter((f) => f.hp < 5000);
    expect(hurt.length).toBeGreaterThanOrEqual(5);
    for (const f of hurt) expect(5000 - f.hp).toBeLessThan(80);
  });

  it('every champion has a second, special attack', () => {
    const tryChampion = (type: number) => {
      const s = arena();
      const hp = calm.units[Object.keys(calm.units).find((k) => k === ({ 32: 'warlord', 33: 'stormcaller', 34: 'ranger', 35: 'behemoth', 36: 'necromancer', 37: 'wyrmknight' } as Record<number, string>)[type])!].hp;
      const champ: Unit = { id: s.nextUnitId++, owner: 2, type, x: 22.5, y: 5.5, hp, home: -2, cooldown: 0, facing: -1 };
      s.units.push(champ);
      // A crowd of foes some way off (not at its feet).
      for (let i = 0; i < 4; i++) {
        const foe = spawn(s, 1, UnitType.Shield, 18.5 + (i % 2) * 0.4, 4.5 + i * 0.4);
        foe.hp = 5000;
        foe.stunUntil = 1_000_000;
      }
      const events = run(s, 25);
      return { s, champ, events };
    };
    expect(tryChampion(UnitType.Necromancer).s.units.some((u) => u.type === UnitType.Skeleton)).toBe(true);
    expect(tryChampion(UnitType.Stormcaller).events.some((e) => e.type === 'shot' && e.style === 'lightning' && e.y1 - e.y0 > 5)).toBe(true);
    expect(tryChampion(UnitType.Behemoth).events.some((e) => e.type === 'shot' && e.style === 'rock')).toBe(true);
    expect(tryChampion(UnitType.Wyrmknight).events.some((e) => e.type === 'shot' && e.style === 'napalm')).toBe(true);
    expect(tryChampion(UnitType.Ranger).events.filter((e) => e.type === 'shot' && e.style === 'arrow').length).toBeGreaterThan(5);
    const { champ } = tryChampion(UnitType.Warlord);
    expect(champ.leapUntil).toBeGreaterThan(0);
  });

  it('barbarian camps send a few guards on little raids against the nearest city', () => {
    const s = arena();
    s.mapType = 'wilds';
    addCamp(s, calm, at(13, 1), 1);
    s.camps[0].nextRaid = 1;
    run(s, 3);
    const raiders = s.units.filter((u) => u.owner === 0 && u.raid);
    expect(raiders.length).toBe(2);
    const start = raiders.map((u) => u.x);
    run(s, 40);
    expect(raiders.some((u, i) => Math.abs(u.x - start[i]) > 1)).toBe(true);
  });

  it('a unit on home ground turns on intruders even while its colony is attacking', () => {
    const s = arena();
    s.colonies[1].order = 1;
    if (s.owner[at(22, 4)] !== 2) placeHouse(s, 22, 4, 2);
    const guard = spawn(s, 2, UnitType.Shield, 22.5, 4.5);
    const raider = spawn(s, 1, UnitType.Hound, 18.5, 8.5);
    raider.stunUntil = 1_000_000;
    const before = Math.hypot(guard.x - raider.x, guard.y - raider.y);
    s.colonies[1].orderTick = -1000;
    run(s, 10);
    expect(Math.hypot(guard.x - raider.x, guard.y - raider.y)).toBeLessThan(before - 0.5);
  });

  it('waits on Hold until its army is nearly as big as its buildings allow', () => {
    const s = arena();
    const colony = s.colonies[1];
    s.tick = doctrineOf(colony).attackAfter * calm.ai.levelAttackDelay[s.aiLevel] * calm.tickRate + 1;
    // The target has some towers, so a half-built army does not outnumber it.
    placeBuilding(s, 4, 2, 1, Kind.Crossbow);
    placeBuilding(s, 4, 7, 1, Kind.Crossbow);
    placeBuilding(s, 22, 2, 2, Kind.Barracks);
    placeBuilding(s, 22, 7, 2, Kind.Barracks); // room for 8 shield units = strength 24
    for (let i = 0; i < 4; i++) spawn(s, 2, UnitType.Shield, 22.5, 2.5);
    expect(militaryOrder(s, calm, colony)).toBeNull(); // 12 of 24: not ready
    for (let i = 0; i < 3; i++) spawn(s, 2, UnitType.Shield, 22.5, 7.5);
    expect(militaryOrder(s, calm, colony)).toEqual({ type: 'order', owner: 2, target: 1 }); // 21 of 24
    expect(colony.launchStrength).toBe(21);
  });

  it('sets out early against a target it badly outnumbers', () => {
    const s = arena();
    const colony = s.colonies[1];
    s.tick = doctrineOf(colony).attackAfter * calm.ai.levelAttackDelay[s.aiLevel] * calm.tickRate + 1;
    placeBuilding(s, 22, 2, 2, Kind.Barracks);
    placeBuilding(s, 22, 7, 2, Kind.Barracks);
    // 15 of 24, short of ready, but the target has no towers and no army at all.
    for (let i = 0; i < 5; i++) spawn(s, 2, UnitType.Shield, 22.5, 2.5);
    expect(militaryOrder(s, calm, colony)).toEqual({ type: 'order', owner: 2, target: 1 });
  });

  it('goes to war of its own accord: arms and holds its army at home, then marches with all of it and keeps pressing', () => {
    const s = arena();
    s.bots = [2];
    const colony = s.colonies[1];
    const k = calm.ai.campaign!;
    const rate = calm.tickRate;
    stepCampaign(s, calm, colony);
    // The first campaign is scheduled, not started at once.
    expect(colony.nextCampaign).toBeGreaterThan(0);
    expect(colony.campaign).toBe(0);
    s.tick = colony.nextCampaign;
    stepCampaign(s, calm, colony);
    expect(colony.campaign).toBe(1);
    expect(colony.campaignTarget).toBe(1);
    // Arming: even out on an attack, its army is called home to mass.
    for (let i = 0; i < 8; i++) spawn(s, 2, UnitType.Shield, 22.5, 2.5);
    colony.order = 1;
    expect(militaryOrder(s, calm, colony)).toEqual({ type: 'order', owner: 2, target: 0 });
    colony.order = 0;
    expect(militaryOrder(s, calm, colony)).toBeNull();
    // Then it marches with the lot.
    s.tick = colony.campaignUntil;
    stepCampaign(s, calm, colony);
    expect(colony.campaign).toBe(2);
    expect(militaryOrder(s, calm, colony)).toEqual({ type: 'order', owner: 2, target: 1 });
    colony.order = 1;
    // Far past the usual retreat point (30% of what set out), it presses on.
    s.units.splice(0, 6);
    expect(militaryOrder(s, calm, colony)).toBeNull();
    // Down to its last few, it falls back, and the next campaign is a few minutes away.
    s.units.splice(0, 1);
    expect(militaryOrder(s, calm, colony)).toEqual({ type: 'order', owner: 2, target: 0 });
    expect(colony.campaign).toBe(0);
    expect(colony.nextCampaign).toBeGreaterThanOrEqual(s.tick + k.everySeconds[s.aiLevel] * 0.8 * rate);
  });

  it('builds more army buildings while arming, from its own gold', () => {
    const s = arena();
    s.bots = [2];
    const colony = s.colonies[1];
    for (let x = 17; x <= 28; x++) for (let y = 0; y < 10; y++) if (s.kind[at(x, y)] === Kind.Empty) placeHouse(s, x, y, 2);
    colony.gold = 2000;
    const producers = () => PRODUCERS.reduce((n, k) => n + colony.counts[k], 0);
    const quiet = structuredClone(s);
    run(quiet, 300);
    colony.campaign = 1;
    colony.campaignTarget = 1;
    colony.campaignUntil = 1_000_000;
    colony.nextCampaign = 1_000_000;
    run(s, 300);
    const peace = PRODUCERS.reduce((n, k) => n + quiet.colonies[1].counts[k], 0);
    expect(producers()).toBeGreaterThan(peace);
  });

  it('picks on whoever has been left alone longest, so nobody is spared for long', () => {
    // Three colonies in a row: 2 in the middle, the same distance from 1 and 3.
    const s = createEmptyState(W, H, 11, 'local');
    addColony(s, at(1, 4), calm);
    addColony(s, at(13, 4), calm);
    addColony(s, at(25, 4), calm);
    s.bots = [2];
    const colony = s.colonies[1];
    s.tick = 50_000;
    s.colonies[0].targetedAt = 49_900; // just attacked
    colony.nextCampaign = 1;
    stepCampaign(s, calm, colony);
    expect(colony.campaignTarget).toBe(3);
    expect(s.colonies[2].targetedAt).toBe(s.tick);
  });

  it('prefers a weakly defended neighbour, and turns on whoever is attacking it', () => {
    // Three colonies in a row: 2 sits in the middle, the same distance from 1 and 3.
    const s = createEmptyState(40, 10, 3, 'local');
    addColony(s, at(4, 4), calm);
    addColony(s, at(19, 4), calm);
    addColony(s, at(34, 4), calm);
    const fortify = (x: number, y: number, owner: number) => {
      const c = y * 40 + x;
      s.kind[c] = Kind.Crossbow;
      s.owner[c] = owner;
      s.colonies[owner - 1].counts[Kind.Crossbow]++;
    };
    for (let i = 0; i < 6; i++) fortify(30 + i, 1, 3);
    // Colony 3 is fortified, colony 1 is not: pick 1, whatever the dice say.
    for (let roll = 0; roll < 20; roll++) expect(chooseTarget(s, calm, s.colonies[1], 0)).toBe(1);
    // But if colony 3 is the one attacking, strike back at 3.
    for (let roll = 0; roll < 20; roll++) expect(chooseTarget(s, calm, s.colonies[1], 3)).toBe(3);
  });
});

describe('determinism with combat', () => {
  it('replays a whole war identically', () => {
    const play = () => {
      const s = createGame({ seed: 555, model: 'local', colonies: 4, tuning, bots: [2, 3, 4] });
      const events: SimEvent[] = [];
      for (let i = 0; i < 5000; i++) {
        step(s, tuning, events);
        if (i === 900 || i === 1300 || i === 1700) {
          s.colonies[0].gold += 300;
          const house = s.owner.findIndex((o, c) => o === 1 && s.kind[c] === Kind.House);
          applyCommand(s, tuning, { type: 'convert', owner: 1, cell: house, to: Kind.Camp }, events);
        }
        if (i === 2600) applyCommand(s, tuning, { type: 'order', owner: 1, target: 2 }, events);
      }
      return { hash: hashState(s), hits: events.filter((e) => e.type === 'hit').length, units: s.units.length };
    };
    const a = play();
    const b = play();
    expect(a).toEqual(b);
    expect(a.hits).toBeGreaterThan(0); // the war actually happened
  }, 300000);
});

describe('armies spread out, healers keep up', () => {
  /** A wide open field: our tower on the left, the enemy's far to the right. */
  function field(): GameState {
    const s = createEmptyState(64, 40, 21, 'local');
    addColony(s, 19 * 64 + 4, calm);
    addColony(s, 19 * 64 + 58, calm);
    return s;
  }

  it('an attacking army fans out over several lanes instead of marching in single file', () => {
    const s = field();
    s.colonies[0].order = 2;
    const army: Unit[] = [];
    for (let i = 0; i < 15; i++) army.push(spawn(s, 1, UnitType.Warrior, 8.5, 19.5 + (i % 3) * 0.3));
    for (let i = 0; i < 120; i++) step(s, calm, []);
    const ys = army.map((u) => u.y);
    // Marching right across the field, they spread far up and down it.
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(6);
    expect(army.every((u) => u.x > 10)).toBe(true);
  });

  it('a monk goes to the most hurt soldier and heals him', () => {
    const s = field();
    const hurt = spawn(s, 1, UnitType.Warrior, 16.5, 25.5);
    hurt.hp = 5;
    spawn(s, 1, UnitType.Warrior, 14.5, 20.5);
    const monk = spawn(s, 1, UnitType.Monk, 10.5, 20.5);
    monk.hp = 30;
    const events: SimEvent[] = [];
    for (let i = 0; i < 80; i++) step(s, calm, events);
    expect(Math.hypot(monk.x - hurt.x, monk.y - hurt.y)).toBeLessThan(3);
    expect(hurt.hp).toBeGreaterThan(5);
    expect(events.some((e) => e.type === 'mend')).toBe(true);
  });

  it('standard bearers march with the army, each in a spot of its own', () => {
    const s = field();
    s.colonies[0].order = 2;
    for (let i = 0; i < 10; i++) spawn(s, 1, UnitType.Warrior, 9.5, 17.5 + (i % 5));
    const bearers: Unit[] = [];
    for (let i = 0; i < 4; i++) bearers.push(spawn(s, 1, UnitType.Bearer, 7.5, 19.5));
    // Over the march, how close do the two nearest bearers stand on average?
    let closest = 0;
    let samples = 0;
    for (let i = 0; i < 200; i++) {
      step(s, calm, []);
      if (i < 60) continue;
      let least = Infinity;
      for (let a = 0; a < bearers.length; a++) {
        for (let b = a + 1; b < bearers.length; b++) least = Math.min(least, Math.hypot(bearers[a].x - bearers[b].x, bearers[a].y - bearers[b].y));
      }
      closest += least;
      samples++;
    }
    // They kept up with the march...
    expect(bearers.every((b) => b.x > 14)).toBe(true);
    // ...each in a spot of its own, not shoulder to shoulder.
    expect(closest / samples).toBeGreaterThan(1);
  });

  it('on Hold with nothing to fight, bearers rest at home instead of crowding the soldiers', () => {
    const s = field();
    placeBuilding(s, 8, 19, 1, Kind.Barracks);
    const bearer = spawn(s, 1, UnitType.Bearer, 20.5, 19.5);
    for (let i = 0; i < 6; i++) spawn(s, 1, UnitType.Warrior, 22.5, 17.5 + i);
    for (let i = 0; i < 300; i++) step(s, calm, []);
    expect(bearer.x).toBeLessThan(12);
  });

  it('an army beside a river finds the ford instead of pressing against the bank', () => {
    const s = field();
    // A river right in front of the barracks, with a ford only at the far bottom.
    for (let y = 0; y < 36; y++) s.terrain[y * 64 + 11] = Terrain.Water;
    s.navDirty = true;
    s.colonies[0].order = 2;
    const army: Unit[] = [];
    for (let i = 0; i < 10; i++) army.push(spawn(s, 1, UnitType.Warrior, 9.5, 17.5 + (i % 5)));
    for (let i = 0; i < 900; i++) step(s, calm, []);
    expect(army.every((u) => u.hp <= 0 || u.x > 14)).toBe(true);
  });

  it('the Roads breakthrough lets every unit march over mountains', () => {
    const s = field();
    // A ridge from top to bottom between the two cities.
    for (let y = 0; y < 40; y++) s.terrain[y * 64 + 30] = Terrain.Mountain;
    s.navDirty = true;
    s.colonies[0].order = 2;
    const stuck = spawn(s, 1, UnitType.Warrior, 25.5, 19.5);
    for (let i = 0; i < 200; i++) step(s, calm, []);
    expect(stuck.x).toBeLessThan(30);

    const t = structuredClone(s);
    t.colonies[0].mods.roads = 1;
    t.navDirty = true;
    const walker = t.units.find((u) => u.id === stuck.id)!;
    expect(passableFor(t, 19 * 64 + 30, 1)).toBe(true);
    expect(passableFor(t, 19 * 64 + 30, 2)).toBe(false);
    for (let i = 0; i < 200; i++) step(t, calm, []);
    expect(walker.x).toBeGreaterThan(31);
  });
});

describe('timber', () => {
  it('forest the city grows onto pays timber', () => {
    const s = createEmptyState(30, 30, 5, 'local');
    addColony(s, 5 * 30 + 5, tuning);
    const colony = s.colonies[0];
    const forest = 5 * 30 + 7;
    s.terrain[forest] = Terrain.Forest;
    const before = colony.gold;
    const events: SimEvent[] = [];
    growInto(s, forest, 1, tuning, events);
    expect(colony.gold - before).toBe(tuning.economy.lumberGold);
    expect(s.terrain[forest]).toBe(Terrain.Grass);
  });
});

describe('orders stick', () => {
  it('troops already sent keep their target when the order changes; troops on Hold take the new one', () => {
    const s = arena();
    const out = spawn(s, 1, UnitType.Shield, 8.5, 4.5);
    expect(order(s, 1, 2)).toBe(true);
    run(s, 30);
    expect(out.assign).toBe(2);
    // Called home: the troop already out keeps marching on the rival.
    expect(order(s, 1, 0)).toBe(true);
    const x0 = out.x;
    run(s, 40);
    expect(out.assign).toBe(2);
    expect(out.x).toBeGreaterThan(x0 + 1);
    // A new troop raised on Hold stays free.
    const fresh = spawn(s, 1, UnitType.Shield, 6.5, 4.5);
    run(s, 10);
    expect(fresh.assign ?? 0).toBe(0);
  });
});

describe('warships', () => {
  it('sent at a rival with no coast, they roam the shores and shell another city', () => {
    const s = arena();
    addColony(s, at(10, 7), calm);
    for (let y = 0; y <= 2; y++) for (let x = 6; x <= 18; x++) s.terrain[at(x, y)] = Terrain.Water;
    const house = placeHouse(s, 8, 3, 3);
    expect(coastGoals(s, 2)).toHaveLength(0);
    const ship: Unit = { id: s.nextUnitId++, owner: 1, type: UnitType.Frigate, x: 17.5, y: 0.5, hp: calm.units.frigate.hp, home: -1, cooldown: 0, facing: 1 };
    s.units.push(ship);
    s.navDirty = true;
    expect(order(s, 1, 2)).toBe(true);
    let hit = false;
    for (let k = 0; k < 1500 && !hit; k++) {
      run(s, 1);
      // Its town or its Center Tower (which shrugs off most fire from afar, so it stands).
      hit = s.kind[house] !== Kind.House || s.hp[house] < calm.health.house || s.colonies[2].towerHp < calm.health.tower;
    }
    expect(hit).toBe(true);
  });
});

describe('warships and camps', () => {
  it('sent at a camp by the water, they sail over and shell its stockade', () => {
    const s = arena();
    for (let y = 0; y < H; y++) for (let x = 12; x <= 16; x++) s.terrain[at(x, y)] = Terrain.Water;
    const camp = addCamp(s, calm, at(17, 4), 1);
    for (const g of s.units) if (g.owner === 0) g.hp = 0;
    const ship: Unit = { id: s.nextUnitId++, owner: 1, type: UnitType.Frigate, x: 12.5, y: 0.5, hp: calm.units.frigate.hp, home: -1, cooldown: 0, facing: 1 };
    s.units.push(ship);
    s.navDirty = true;
    const full = camp.hp;
    expect(applyCommand(s, calm, { type: 'raid', owner: 1, camp: 1 }, [])).toBe(true);
    run(s, 300);
    expect(camp.hp < full || !camp.alive).toBe(true);
  });

  it('sent at a camp far from any water, they stay on Hold and still take the next order', () => {
    const s = arena();
    for (let y = 0; y <= 1; y++) for (let x = 6; x <= 18; x++) s.terrain[at(x, y)] = Terrain.Water;
    addCamp(s, calm, at(13, 7), 1);
    const ship: Unit = { id: s.nextUnitId++, owner: 1, type: UnitType.Frigate, x: 12.5, y: 0.5, hp: calm.units.frigate.hp, home: -1, cooldown: 0, facing: 1 };
    s.units.push(ship);
    s.navDirty = true;
    expect(applyCommand(s, calm, { type: 'raid', owner: 1, camp: 1 }, [])).toBe(true);
    run(s, 20);
    expect(ship.assign ?? 0).toBe(0);
    expect(order(s, 1, 2)).toBe(true);
    run(s, 5);
    expect(ship.assign).toBe(2);
  });
});

describe('fleet fire', () => {
  it('a fleet spreads its fire over the city instead of all shelling one house', () => {
    const s = arena();
    for (let y = 0; y < H; y++) for (let x = 11; x <= 13; x++) s.terrain[at(x, y)] = Terrain.Water;
    for (let y = 0; y < H; y++) for (let x = 14; x <= 16; x++) placeHouse(s, x, y, 2);
    const fleet: Unit[] = [];
    for (let i = 0; i < 4; i++) {
      const ship: Unit = { id: s.nextUnitId++, owner: 1, type: UnitType.Frigate, x: 12.5, y: 4.5, hp: calm.units.frigate.hp, home: -1, cooldown: 0, facing: 1 };
      s.units.push(ship);
      fleet.push(ship);
    }
    s.navDirty = true;
    expect(order(s, 1, 2)).toBe(true);
    run(s, 20);
    const aims = new Set(fleet.map((u) => u.shellAt));
    expect(aims.has(-1)).toBe(false);
    expect(aims.size).toBeGreaterThanOrEqual(3);
  });
});

describe('anti-air', () => {
  function skyTest(type: number): number {
    const s = arena();
    const bomber: Unit = { id: s.nextUnitId++, owner: 2, type: UnitType.Bomber, x: 14.5, y: 4.5, hp: calm.units.bomber.hp, home: -1, cooldown: 0, facing: 1, stunUntil: 1e9 };
    s.units.push(bomber);
    spawn(s, 1, type, 11.5, 4.5).hp = 1000;
    run(s, 60);
    return calm.units.bomber.hp - bomber.hp;
  }
  it('only anti-air troops (Archers) hit aircraft; other shooters leave them alone', () => {
    expect(skyTest(UnitType.Musketeer)).toBe(0);
    expect(skyTest(UnitType.Archer)).toBeGreaterThan(0);
  });
});
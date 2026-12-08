// The Titan's mountains (never closing off a path) and rare natural disasters.

import { describe, expect, it } from 'vitest';
import tuningJson from '../src/data/tuning.json';
import { unitTuning } from '../src/sim/catalog';
import { enableDisasters, fogFactor, stepDisasters } from '../src/sim/disasters';
import { maxHealthAt } from '../src/sim/health';
import { step } from '../src/sim/sim';
import { addColony, createEmptyState, createGame, refreshAround } from '../src/sim/state';
import { canBlock, raiseMountains } from '../src/sim/terrain';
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

function unit(s: GameState, owner: number, type: number, x: number, y: number, hp?: number): Unit {
  const u: Unit = { id: s.nextUnitId++, owner, type, x, y, hp: hp ?? unitTuning(calm, type).hp, home: -1, cooldown: 0, facing: 1 };
  s.units.push(u);
  s.navDirty = true;
  return u;
}

/** Can you walk (sharing sides, over anything but water and rock) from one square to another? */
function reachable(s: GameState, from: number, to: number): boolean {
  const seen = new Uint8Array(s.kind.length);
  const queue = [from];
  seen[from] = 1;
  while (queue.length > 0) {
    const c = queue.pop()!;
    if (c === to) return true;
    const x = c % s.width;
    const y = (c / s.width) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= s.width || ny >= s.height) continue;
      const n = ny * s.width + nx;
      if (seen[n] || s.terrain[n] === Terrain.Water || s.terrain[n] === Terrain.Mountain) continue;
      seen[n] = 1;
      queue.push(n);
    }
  }
  return false;
}

describe('the Titan', () => {
  it('raises mountains where it falls', () => {
    const s = board();
    const titan = unit(s, 1, UnitType.Titan, 20.5, 5.5);
    titan.hp = 0;
    const events: SimEvent[] = [];
    step(s, calm, events);
    let rock = 0;
    for (let c = 0; c < s.terrain.length; c++) if (s.terrain[c] === Terrain.Mountain) rock++;
    expect(rock).toBe(unitTuning(calm, UnitType.Titan).mountains);
    expect(events.some((e) => e.type === 'terrain')).toBe(true);
  });

  it('wakes a volcano where it falls: it erupts on its enemies, and spares its own side', () => {
    const s = board();
    const wall = (x: number, y: number, owner: number) => {
      const c = at(x, y);
      s.kind[c] = Kind.Wall;
      s.owner[c] = owner;
      s.colonies[owner - 1].buildings++;
      s.colonies[owner - 1].counts[Kind.Wall]++;
      s.hp[c] = maxHealthAt(s, calm, c);
      s.vigor[c] = 1;
      refreshAround(s, c);
      return c;
    };
    const theirs = [wall(23, 5, 2), wall(23, 4, 2), wall(23, 6, 2), wall(17, 5, 2)];
    const ours = [wall(16, 5, 1), wall(16, 4, 1), wall(24, 5, 1)];
    const foe = unit(s, 2, UnitType.Shield, 22.5, 7.5, 100000);
    const friend = unit(s, 1, UnitType.Shield, 18.5, 7.5, 100000);
    const titan = unit(s, 1, UnitType.Titan, 20.5, 5.5);
    titan.hp = 0;
    const events: SimEvent[] = [];
    step(s, calm, events);
    expect(events.some((e) => e.type === 'eruption' && e.owner === 1)).toBe(true);
    expect(s.disasters.some((d) => d.kind === 'volcano' && d.owner === 1)).toBe(true);
    const seconds = calm.disasters.titanVolcano!.seconds;
    for (let i = 0; i < seconds * calm.tickRate; i++) {
      // Hold everyone still, so only the volcano does anything.
      foe.x = 22.5;
      foe.y = 7.5;
      friend.x = 18.5;
      friend.y = 7.5;
      step(s, calm, events);
    }
    expect(s.disasters.some((d) => d.owner === 1)).toBe(false);
    expect(foe.hp).toBeLessThan(100000);
    expect(friend.hp).toBe(100000);
    const hurt = (c: number) => s.kind[c] !== Kind.Wall || s.hp[c] < maxHealthAt(s, calm, c);
    expect(theirs.filter(hurt).length).toBeGreaterThan(0);
    for (const c of ours) expect(hurt(c)).toBe(false);
  });

  it('never closes a gap: a one-square pass through a ridge stays open', () => {
    const s = board();
    // A ridge across the whole board with a single gap at (20, 5).
    for (let y = 0; y < H; y++) if (y !== 5) s.terrain[at(20, y)] = Terrain.Mountain;
    expect(canBlock(s, at(20, 5))).toBe(false);
    raiseMountains(s, 20.5, 5.5, 25, []);
    expect(s.terrain[at(20, 5)]).not.toBe(Terrain.Mountain);
    expect(reachable(s, at(5, 5), at(35, 5))).toBe(true);
  });

  it('never cuts anyone off, however many mountains rise, wherever they fall', () => {
    const s = createGame({ seed: 4, model: 'local', colonies: 4, tuning });
    const towers = s.colonies.map((c) => c.tower);
    for (let i = 0; i < 40; i++) {
      const x = (i * 37) % s.width;
      const y = (i * 53) % s.height;
      raiseMountains(s, x + 0.5, y + 0.5, 12, []);
    }
    // Every colony can still walk to every other (its tower's squares are never touched).
    for (const a of towers) for (const b of towers) expect(reachable(s, a, b)).toBe(true);
  });
});

describe('disasters', () => {
  it('are off unless asked for, and rare when on', () => {
    const quiet = createGame({ seed: 7, model: 'local', colonies: 3, tuning });
    expect(quiet.disastersOn).toBe(false);
    const wild = createGame({ seed: 7, model: 'local', colonies: 3, tuning, disasters: true });
    expect(wild.disastersOn).toBe(true);
    expect(wild.nextDisaster).toBe(tuning.disasters.firstSeconds * tuning.tickRate);
  });

  it('start near a living city, are announced, and pass', () => {
    const s = createGame({ seed: 7, model: 'local', colonies: 3, tuning });
    enableDisasters(s, tuning);
    s.nextDisaster = 0;
    const events: SimEvent[] = [];
    stepDisasters(s, tuning, events);
    expect(s.disasters.length).toBe(1);
    expect(events.some((e) => e.type === 'disaster')).toBe(true);
    const until = s.disasters[0].until;
    while (s.tick <= until) {
      stepDisasters(s, tuning, []);
      s.tick++;
    }
    expect(s.disasters.length).toBe(0);
    // The next one is a few minutes away.
    expect(s.nextDisaster).toBeGreaterThan(tuning.disasters.everyMinSeconds * tuning.tickRate - 1);
  });

  it('a volcano lobs burning rocks that hit whoever is there', () => {
    const s = board();
    s.terrain[at(20, 5)] = Terrain.Mountain;
    // Houses all round the volcano.
    for (let y = 0; y < H; y++) {
      for (let x = 12; x <= 28; x++) {
        const c = at(x, y);
        if (s.terrain[c] !== Terrain.Grass) continue;
        s.kind[c] = Kind.House;
        s.owner[c] = 1;
        s.hp[c] = maxHealthAt(s, calm, c);
        s.colonies[0].houses++;
        refreshAround(s, c);
      }
    }
    s.disasters.push({ kind: 'volcano', x: 20.5, y: 5.5, cell: at(20, 5), start: 0, until: 600, next: 0, radius: 9 });
    s.disastersOn = true;
    s.nextDisaster = 1e9;
    const events: SimEvent[] = [];
    for (let i = 0; i < 120; i++) step(s, calm, events);
    expect(events.some((e) => e.type === 'blast' && e.style === 'meteor')).toBe(true);
    expect(events.some((e) => e.type === 'hit' || e.type === 'destroy')).toBe(true);
    // The Center Towers are never hit by the land itself.
    expect(s.colonies.every((c) => c.towerHp === maxHealthAt(s, calm, c.tower))).toBe(true);
  });

  it('a tornado moves across the land; fog shortens towers\' sight', () => {
    const s = board();
    // Already formed (a tornado spends its first seconds forming, harmless).
    s.disasters.push({ kind: 'tornado', x: 20.5, y: 5.5, vx: 1, vy: 0, start: -1000, until: 100, radius: 1.3 });
    s.disasters.push({ kind: 'fog', x: 10.5, y: 5.5, start: 0, until: 100, radius: 6 });
    s.disastersOn = true;
    s.nextDisaster = 1e9;
    const victim = unit(s, 1, UnitType.Warrior, 20.5, 5.5, 500);
    victim.stunUntil = 1000;
    for (let i = 0; i < 10; i++) {
      stepDisasters(s, calm, []);
      s.tick++;
    }
    expect(victim.hp).toBeLessThan(500);
    expect(Math.hypot(s.disasters[0].x - 20.5, s.disasters[0].y - 5.5)).toBeGreaterThan(0.5);
    expect(fogFactor(s, calm, 10.5, 5.5)).toBe(calm.disasters.fog.rangeShare);
    expect(fogFactor(s, calm, 30.5, 5.5)).toBe(1);
  });
});

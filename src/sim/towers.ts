// Every tower, and how it fights (D14, D15). The Crossbow Tower and Center Tower exist from the
// start; research unlocks the rest:
//
//   Ballista   very long range, slow, huge bolts at the toughest enemy in range
//   Flame      short range, scorches every enemy near it at once
//   Bell       does not shoot: towers near it reload faster
//   Frost      chills every enemy in range: slower to move and to strike
//   Lightning  a bolt that jumps from enemy to enemy, weakening with each jump
//   Shrine     does not shoot: heals its own squares and units nearby
//   Cannon     long range shells that blast everyone near where they land
//   Obelisk    a beam that locks on and burns hotter the longer it holds
//   Hex        does not shoot: whatever towers near it kill rises again on your side
//   Teleport   flings a whole group of attackers far away from the city, dazed
//   Marksman   long range, armour-piercing; picks off the back line first
//   Railgun    a slug through every enemy in a straight line
//   Radar      does not shoot: towers near it reach further
//   Silos      missiles (and, rarely, nukes) at the colony you attack, anywhere on the map
//
// Towers do nothing while under construction (D9). Cut-off towers keep firing (D5).

import { GRID_TOWERS, isProducer, TERRAIN, towerRange, unitMaxHp, unitTuning, unlockTuning } from './catalog';
import { refreshAround } from './state';
import { powered } from './economy';
import { damageCell, isActive, maxHealthAt, towerMaxHealth, underShield } from './health';
import { buildBlocks, forEachNearby, type Blocks } from './spatial';
import { cellAt, deltaX, deltaY, dist, step as stepCell, wrapPoint } from './topo';
import { deadField } from './modes';
import { nextFloat, nextInt } from './rng';
import { blastSquares } from './units';
import { fireShell } from './shells';
import { hitCamp } from './camps';
import { fogFactor } from './disasters';
import { passableFor } from './nav';
import { Kind, Terrain, TOWER_SIZE, UnitType, type Colony, type GameState, type SimEvent, type Tuning, type Unit } from './types';

/** Reload multiplier from the colony's finished Bell Towers that reach this point (they do not stack). */
function bellFactor(s: GameState, t: Tuning, owner: number, x: number, y: number): number {
  const colony = s.colonies[owner - 1];
  if (colony.counts[Kind.Bell] === 0) return 1;
  const spec = unlockTuning(t, Kind.Bell);
  if (!spec) return 1;
  const range = towerRange(t, colony, Kind.Bell);
  const w = s.width;
  for (const c of s.military) {
    if (s.kind[c] !== Kind.Bell || s.owner[c] !== owner || !isActive(s, c)) continue;
    if (dist(s, x, y, (c % w) + 0.5, ((c / w) | 0) + 0.5) <= range) return spec.boost ?? 1;
  }
  return 1;
}

/** Extra reach from the colony's finished Radars whose square area covers this point (they do not stack). */
export function radarBonus(s: GameState, t: Tuning, owner: number, x: number, y: number): number {
  const colony = s.colonies[owner - 1];
  if (!colony || colony.counts[Kind.Radar] === 0) return 0;
  const spec = unlockTuning(t, Kind.Radar);
  if (!spec) return 0;
  const reach = spec.radius ?? 0;
  const w = s.width;
  for (const c of s.military) {
    if (s.kind[c] !== Kind.Radar || s.owner[c] !== owner || !isActive(s, c)) continue;
    if (Math.abs(deltaX(s, Math.floor(x), c % w)) <= reach && Math.abs(deltaY(s, Math.floor(y), (c / w) | 0)) <= reach) return spec.boost ?? 0;
  }
  return 0;
}

/**
 * How far a tower on this spot really reaches right now: its own range (with the colony's
 * research), plus any Radar covering it, cut short in fog, blizzards and sandstorms.
 */
export function reachAt(s: GameState, t: Tuning, owner: number, kind: number, x: number, y: number): number {
  const colony = s.colonies[owner - 1];
  if (!colony) return 0;
  const base = towerRange(t, colony, kind);
  if (base <= 0) return 0;
  return (base + radarBonus(s, t, owner, x, y)) * fogFactor(s, t, x, y);
}

/** Distance from a point to a line segment. */
function segmentDistance(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy;
  const k = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len2));
  return Math.hypot(px - (x0 + k * dx), py - (y0 + k * dy));
}

/** Back-line units a Marksman picks off first. */
/** How high aircraft fly above their place on the ground, in squares (as they are drawn). */
const FLIGHT_HEIGHT = 0.9;

const BACK_LINE: number[] = [UnitType.Monk, UnitType.Bearer, UnitType.Sapper, UnitType.Catapult, UnitType.Artillery, UnitType.Mage];

/**
 * A silo's target: a random building (not a house, not the Center Tower) of the colony its
 * army is attacking, or else of the nearest rival. -1 when there is none.
 */
function siloTarget(s: GameState, colony: Colony, x: number, y: number): { victim: Colony; cell: number } | null {
  const w = s.width;
  let enemy = colony.order > 0 && s.colonies[colony.order - 1].alive ? s.colonies[colony.order - 1] : null;
  if (!enemy) {
    let far = Infinity;
    for (const other of s.colonies) {
      if (!other.alive || other.id === colony.id) continue;
      const d = dist(s, x, y, (other.tower % w) + 1, ((other.tower / w) | 0) + 1);
      if (d < far) {
        far = d;
        enemy = other;
      }
    }
  }
  if (!enemy) return null;
  const targets: number[] = [];
  for (let k = 0; k < s.kind.length; k++) if (s.owner[k] === enemy.id && s.kind[k] !== Kind.House && s.kind[k] !== Kind.Tower) targets.push(k);
  if (targets.length === 0) return null;
  return { victim: enemy, cell: targets[nextInt(s, targets.length)] };
}

/**
 * Warheads land: a missile blasts the squares around it; a nuke flattens a whole district and
 * everyone in it. The Center Tower takes a nuke's blast once (not once for each of its squares).
 */
function stepStrikes(s: GameState, t: Tuning, events: SimEvent[]): void {
  if (s.strikes.length === 0) return;
  let keep = 0;
  for (const strike of s.strikes) {
    if (s.tick < strike.land) {
      s.strikes[keep++] = strike;
      continue;
    }
    if (strike.meteor) {
      // A volcano's burning rock: it smashes every square it lands on (Center Towers excepted)
      // and everyone standing there, whoever they belong to.
      const r = Math.ceil(strike.radius);
      for (let cy = Math.floor(strike.y) - r; cy <= Math.floor(strike.y) + r; cy++) {
        for (let cx = Math.floor(strike.x) - r; cx <= Math.floor(strike.x) + r; cx++) {
          const c = cellAt(s, cx, cy);
          if (c < 0 || s.owner[c] === 0 || s.kind[c] === Kind.Tower || (strike.owner > 0 && s.owner[c] === strike.owner)) continue;
          const d = Math.hypot(cx + 0.5 - strike.x, cy + 0.5 - strike.y);
          if (d <= strike.radius) damageCell(s, t, c, strike.damage * (1 - (0.5 * d) / strike.radius), events);
        }
      }
      // (A Titan's volcano spares its own colony's people.)
      const hurtUnits = strike.unitDamage ?? t.disasters.volcano.unitDamage;
      for (const u of s.units) if (u.hp > 0 && (strike.owner === 0 || u.owner !== strike.owner) && dist(s, strike.x, strike.y, u.x, u.y) <= strike.radius) u.hp -= hurtUnits;
      events.push({ type: 'blast', x: strike.x, y: strike.y, radius: strike.radius, style: 'meteor' });
      continue;
    }
    // A warhead that comes down under the victim's Shield Generator dome is caught by it: a
    // missile is stopped outright, a nuke only partly gets through.
    const ground = cellAt(s, Math.floor(strike.x), Math.floor(strike.y));
    if (ground >= 0 && strike.victim > 0 && underShield(s, t, ground, strike.victim)) {
      const spec = unlockTuning(t, Kind.ShieldGen);
      const through = strike.nuke ? (spec?.nukeShield ?? 1) : (spec?.missileShield ?? 1);
      events.push({ type: 'intercept', owner: strike.owner, victim: strike.victim, x: strike.x, y: strike.y, nuke: strike.nuke });
      events.push({ type: 'blast', x: strike.x, y: strike.y, radius: spec?.radius ?? 3, style: 'emp' });
      if (through <= 0) continue;
      strike.damage *= through;
    }
    if (!strike.nuke) {
      blastSquares(s, t, strike.owner, strike.x, strike.y, strike.radius, strike.damage, events);
      events.push({ type: 'blast', x: strike.x, y: strike.y, radius: strike.radius, style: 'cannon' });
      continue;
    }
    const r = Math.ceil(strike.radius);
    const towersHit = new Set<number>();
    for (let cy = Math.floor(strike.y) - r; cy <= Math.floor(strike.y) + r; cy++) {
      for (let cx = Math.floor(strike.x) - r; cx <= Math.floor(strike.x) + r; cx++) {
        const c = cellAt(s, cx, cy);
        if (c < 0) continue;
        const o = s.owner[c];
        if (o === 0 || o === strike.owner) continue;
        const d = Math.hypot(cx + 0.5 - strike.x, cy + 0.5 - strike.y);
        if (d > strike.radius) continue;
        const damage = strike.damage * (1 - (0.5 * d) / strike.radius);
        if (s.kind[c] === Kind.Tower) {
          if (towersHit.has(o)) continue;
          towersHit.add(o);
          damageCell(s, t, c, damage * 0.3, events);
          continue;
        }
        damageCell(s, t, c, damage, events);
      }
    }
    for (const u of s.units) {
      if (u.owner === strike.owner || u.hp <= 0) continue;
      if (dist(s, strike.x, strike.y, u.x, u.y) <= strike.radius) u.hp -= strike.damage * 0.25;
    }
    events.push({ type: 'blast', x: strike.x, y: strike.y, radius: strike.radius, style: 'nuke' });
    events.push({ type: 'nuke', owner: strike.owner, victim: strike.victim, x: strike.x, y: strike.y });
  }
  s.strikes.length = keep;
}

/** Shells, boulders and fireballs that land this tick do their damage now, with the explosion. */
function stepShells(s: GameState, t: Tuning, blocks: Blocks | null, events: SimEvent[]): void {
  if (s.shells.length === 0) return;
  let keep = 0;
  for (const sh of s.shells) {
    if (s.tick < sh.land) {
      s.shells[keep++] = sh;
      continue;
    }
    // Missiles home in: an anti-air missile lands wherever its aircraft has got to.
    if ((sh.air || sh.homing) && sh.target > 0) {
      const aimed = s.units.find((u) => u.id === sh.target && u.hp > 0);
      if (aimed) {
        sh.x = aimed.x;
        sh.y = aimed.y;
      }
    }
    if (sh.camp) hitCamp(s, t, sh.camp - 1, sh.owner, sh.campDamage ?? 0, events);
    if (sh.squares > 0) blastSquares(s, t, sh.owner, sh.x, sh.y, sh.radius, sh.squares, events);
    if (sh.units > 0 && blocks) {
      if (sh.tower) setHex(s, t, events, sh.hex);
      firer.owner = sh.owner;
      firer.tick = s.tick;
      forEachNearby(blocks, sh.x, sh.y, sh.radius + (sh.air ? 0.6 : 0), (u) => {
        if (u.owner === sh.owner || u.hp <= 0) return;
        const def = unitTuning(t, u.type);
        if ((def.flies && !sh.air) || dist(s, sh.x, sh.y, u.x, u.y) > sh.radius + (def.flies ? 0.6 : 0)) return;
        let damage = sh.units * (sh.target === 0 || u.id === sh.target ? 1 : sh.falloff);
        // Shatter: shells hit a frozen enemy half as hard again.
        if (sh.shatter && (u.slowUntil ?? 0) > s.tick) damage *= SHATTER;
        if (def.flies) damage *= unlockTuning(t, Kind.SAM)?.vsAir ?? 1;
        if (sh.tower) hurt(t, u, damage, sh.pierce);
        else u.hp -= damage * (sh.pierce ? 1 : (def.armor ?? 1));
      });
      if (sh.tower) setHex(s, t, events, 0);
    }
    if (sh.fire) {
      // Napalm: the ground keeps burning, and twice as hot within a Flame Tower's reach (Wildfire).
      const wild = flameNear(s, t, sh.owner, sh.x, sh.y);
      s.fires.push({ owner: sh.owner, x: sh.x, y: sh.y, radius: sh.radius, until: s.tick + Math.round(sh.fire.seconds * t.tickRate), dps: sh.fire.dps * (wild ? 2 : 1) });
      events.push({ type: 'fire', x: sh.x, y: sh.y, radius: sh.radius, seconds: sh.fire.seconds, owner: sh.owner, wild });
    }
    events.push({ type: 'blast', x: sh.x, y: sh.y, radius: sh.radius, style: sh.style });
  }
  s.shells.length = keep;
}

/**
 * The land shapers. The nearest square within reach that this kind of building works on:
 *   Causeway     water becomes grass (it only fills water that touches land, so it builds out
 *                from the shore)
 *   Terraformer  a mountain becomes grass
 * Returns the cell changed, or -1 when there is nothing left to do.
 */
function reshapeLand(s: GameState, kind: number, c: number, radius: number): number {
  const w = s.width;
  const cx = c % w;
  const cy = (c / w) | 0;
  let best = -1;
  let bestD = Infinity;
  const r = Math.ceil(radius);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const n = cellAt(s, cx + dx, cy + dy);
      if (n < 0) continue;
      // The square area its outline shows; nearest squares first.
      const d = Math.hypot(dx, dy);
      if (Math.max(Math.abs(dx), Math.abs(dy)) > radius || d >= bestD) continue;
      const ground = s.terrain[n];
      let fits = false;
      if (kind === Kind.Terraformer) fits = ground === Terrain.Mountain;
      else if (kind === Kind.Causeway && ground === Terrain.Water) {
        for (let k = 0; k < 4 && !fits; k++) {
          const m = stepCell(s, n, k);
          if (m >= 0 && s.terrain[m] !== Terrain.Water) fits = true;
        }
      }
      if (!fits) continue;
      bestD = d;
      best = n;
    }
  }
  if (best < 0) return -1;
  s.terrain[best] = Terrain.Grass;
  // New land may be grown onto, and paths may have changed.
  refreshAround(s, best);
  s.navDirty = true;
  return best;
}

/** Shatter combo: damage multiplier of shells against a chilled enemy. */
export const SHATTER = 1.5;
/** Power Grid combo: reload multiplier for modern towers near a Power Plant. */
export const GRID_RELOAD = 0.7;

/** Wildfire combo: is this point within reach of one of the colony's finished Flame Towers? */
function flameNear(s: GameState, t: Tuning, owner: number, x: number, y: number): boolean {
  const colony = s.colonies[owner - 1];
  if (!colony || colony.counts[Kind.Flame] === 0) return false;
  const range = towerRange(t, colony, Kind.Flame) + 1;
  const w = s.width;
  for (const c of s.military) {
    if (s.kind[c] !== Kind.Flame || s.owner[c] !== owner || !isActive(s, c)) continue;
    if (dist(s, x, y, (c % w) + 0.5, ((c / w) | 0) + 0.5) <= range) return true;
  }
  return false;
}

/** Burning ground hurts every enemy ground unit standing in it, every tick, until it dies down. */
function stepFires(s: GameState, t: Tuning, blocks: Blocks | null): void {
  if (s.fires.length === 0) return;
  let keep = 0;
  for (const f of s.fires) {
    if (s.tick >= f.until) continue;
    s.fires[keep++] = f;
    if (!blocks) continue;
    forEachNearby(blocks, f.x, f.y, f.radius, (u) => {
      if (u.owner === f.owner || u.hp <= 0 || unitTuning(t, u.type).flies) return;
      if (dist(s, f.x, f.y, u.x, u.y) <= f.radius) u.hp -= f.dps / t.tickRate;
    });
  }
  s.fires.length = keep;
}

/**
 * Spotters: assassins are seen as soon as they come within reach of one of the colony's
 * Watchtowers or Radars, by every tower of that colony.
 */
function spotted(s: GameState, t: Tuning, owner: number, u: Unit): boolean {
  const colony = s.colonies[owner - 1];
  if (u.markedBy === owner && (u.markedUntil ?? 0) > s.tick) return true;
  if (!colony || (colony.counts[Kind.Watchtower] === 0 && colony.counts[Kind.Radar] === 0)) return false;
  const w = s.width;
  for (const c of s.military) {
    const k = s.kind[c];
    if ((k !== Kind.Watchtower && k !== Kind.Radar) || s.owner[c] !== owner || !isActive(s, c)) continue;
    const reach = k === Kind.Radar ? (unlockTuning(t, Kind.Radar)?.radius ?? 3) + 2 : towerRange(t, colony, k);
    if (dist(s, u.x, u.y, (c % w) + 0.5, ((c / w) | 0) + 0.5) <= reach) return true;
  }
  return false;
}

export function stepDefences(s: GameState, t: Tuning, events: SimEvent[]): void {
  const dt = 1 / t.tickRate;
  const w = s.width;
  stepStrikes(s, t, events);
  const blocks: Blocks | null = s.units.length > 0 ? buildBlocks(s) : null;
  stepShells(s, t, blocks, events);
  stepFires(s, t, blocks);

  /**
   * Enemy units in range. Shells and flames see only ground units, AA Batteries only aircraft;
   * towers that shoot bolts, arrows and bullets see both.
   */
  const enemiesIn = (x: number, y: number, owner: number, range: number, visit: (u: Unit, d: number) => void, air: 'ground' | 'air' | 'both' = 'ground') => {
    if (!blocks) return;
    forEachNearby(
      blocks,
      x,
      y,
      range,
      (u) => {
        if (u.owner === owner || u.hp <= 0) return;
        const def = unitTuning(t, u.type);
        const flies = def.flies === true;
        if ((air === 'ground' && flies) || (air === 'air' && !flies)) return;
        const d = dist(s, x, y, u.x, u.y);
        // Assassins: towers only see them up close, or once a Watchtower or Radar has spotted
        // them. (Healing your own, owner 0, sees everyone.)
        if (owner !== 0 && def.stealth !== undefined && d > def.stealth && !spotted(s, t, owner, u)) return;
        // Shadow Drills: towers see this colony's units only from a little closer in.
        const hidden = owner !== 0 ? (s.colonies[u.owner - 1]?.mods.stealth ?? 0) : 0;
        if (d <= range - hidden) visit(u, d);
      },
      owner,
    );
  };
  /** The nearest enemy in range; shield units draw the fire, so any shield in range comes first. */
  const nearest = (x: number, y: number, owner: number, range: number, air: 'ground' | 'air' | 'both' = 'ground'): Unit | null => {
    let found: Unit | null = null;
    let best = Infinity;
    enemiesIn(
      x,
      y,
      owner,
      range,
      (u, d) => {
        const score = d - (unitTuning(t, u.type).towerArmor !== undefined ? 1000 : 0);
        if (score < best) {
          best = score;
          found = u;
        }
      },
      air,
    );
    return found;
  };
  /** The enemy with the most health left: the one worth a huge bolt. */
  const toughest = (x: number, y: number, owner: number, range: number, air: 'ground' | 'air' | 'both' = 'ground'): Unit | null => {
    let found: Unit | null = null;
    let best = -Infinity;
    enemiesIn(x, y, owner, range, (u, d) => {
      const score = u.hp - d * 0.01;
      if (score > best) {
        best = score;
        found = u;
      }
    }, air);
    return found;
  };

  for (const c of s.military) {
    const kind = s.kind[c];
    // (A Wharf's timer counts towards its next fishing boat: see sea.ts.)
    if (isProducer(kind) || kind === Kind.Bell || kind === Kind.Wharf || !isActive(s, c)) continue;
    const spec = unlockTuning(t, kind);
    if (kind !== Kind.Crossbow && !spec) continue; // money and science buildings
    const owner = s.owner[c];
    const colony = s.colonies[owner - 1];
    const m = colony.mods;
    const x = (c % w) + 0.5;
    const y = ((c / w) | 0) + 0.5;
    // (In fog a tower sees only part of its usual distance.)
    const range = reachAt(s, t, owner, kind, x, y);
    // Inside a Hex Tower's aura, whatever this tower kills rises again on its side.
    setHex(s, t, events, hexAura(s, t, owner, x, y) ? owner : 0);
    firer.owner = owner;
    firer.tick = s.tick;

    if (kind === Kind.Obelisk) {
      fireObelisk(s, t, c, owner, x, y, range, enemiesIn, toughest);
      continue;
    }
    if (kind === Kind.Laser) {
      fireLaser(s, t, c, owner, x, y, range, enemiesIn, nearest);
      continue;
    }
    // Support towers that act through others (and aircraft yards) do nothing here.
    if (kind === Kind.ShieldGen || kind === Kind.Radar || kind === Kind.Hex) continue;
    // Reloading. A tower fires on the very tick its reload runs out, so a 1-second reload
    // means one shot every 10 ticks, not 11.
    if (s.timer[c] > 0) {
      s.timer[c] -= dt;
      if (s.timer[c] > 1e-6) continue;
    }
    // Shrines and missile silos work with or without enemies about; everything else needs a target.
    if (!blocks && kind !== Kind.Shrine && kind !== Kind.MissileSilo && kind !== Kind.NukeSilo && !TERRAIN.includes(kind)) continue;

    let reload = 0;
    switch (kind) {
      case Kind.Crossbow: {
        const target = nearest(x, y, owner, range, 'both');
        if (!target) break;
        hurt(t, target, t.defence.crossbow.damage * m.towerDamage);
        events.push({ type: 'shot', x0: x, y0: y, x1: target.x, y1: target.y, owner, style: 'bolt' });
        reload = t.defence.crossbow.cooldownSeconds;
        break;
      }
      case Kind.Ballista: {
        const target = toughest(x, y, owner, range, 'both');
        if (!target || !spec) break;
        // A ballista bolt goes straight through armour.
        hurt(t, target, (spec.damage ?? 0) * m.towerDamage, true);
        events.push({ type: 'shot', x0: x, y0: y, x1: target.x, y1: target.y, owner, style: 'ballista' });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Flame: {
        if (!spec) break;
        let hit = 0;
        const damage = (spec.damage ?? 0) * m.towerDamage;
        enemiesIn(x, y, owner, range, (u) => {
          hurt(t, u, damage);
          hit++;
        });
        if (hit === 0) break;
        events.push({ type: 'blast', x, y, radius: range, style: 'fire' });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Frost: {
        if (!spec) break;
        let hit = 0;
        const factor = spec.slow ?? 1;
        const until = s.tick + Math.round((spec.slowSeconds ?? 1) * t.tickRate);
        enemiesIn(x, y, owner, range, (u) => {
          hurt(t, u, spec.damage ?? 0);
          // Overlapping frost does not stack: the strongest chill applies.
          const stillCold = (u.slowUntil ?? 0) > s.tick;
          u.slowFactor = stillCold ? Math.min(u.slowFactor ?? 1, factor) : factor;
          u.slowUntil = until;
          hit++;
        });
        if (hit === 0) break;
        // A visible pulse every other firing is plenty.
        if (s.tick % 2 === 0) events.push({ type: 'blast', x, y, radius: range, style: 'frost' });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Lightning: {
        if (!spec) break;
        let target = nearest(x, y, owner, range, 'both');
        if (!target) break;
        const struck = new Set<number>();
        let damage = (spec.damage ?? 0) * m.towerDamage;
        let fromX = x;
        let fromY = y;
        const jumps = spec.jumps ?? 0;
        for (let j = 0; j <= jumps && target; j++) {
          struck.add(target.id);
          hurt(t, target, damage);
          events.push({ type: 'shot', x0: fromX, y0: fromY, x1: target.x, y1: target.y, owner, style: 'lightning' });
          fromX = target.x;
          fromY = target.y;
          damage *= spec.falloff ?? 1;
          let next: Unit | null = null;
          let best = Infinity;
          enemiesIn(fromX, fromY, owner, spec.jumpRange ?? 0, (u, d) => {
            if (!struck.has(u.id) && d < best) {
              best = d;
              next = u;
            }
          }, 'both');
          target = next;
        }
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Cannon: {
        if (!spec) break;
        const target = nearest(x, y, owner, range);
        if (!target) break;
        // The shell does its damage where it lands, a moment later.
        fireShell(
          s,
          { owner, x0: x, y0: y, x: target.x, y: target.y, radius: spec.splash ?? 1, units: (spec.damage ?? 0) * m.towerDamage, tower: true, hex: hex.owner, shot: 'cannon', blast: 'cannon', shatter: true },
          events,
        );
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.DreadTotem: {
        // Terror: every attacker near it turns and runs for a moment (juggernauts excepted).
        if (!spec) break;
        const until = s.tick + Math.round((spec.fearSeconds ?? 2) * t.tickRate);
        let scared = 0;
        enemiesIn(x, y, owner, range, (u) => {
          if (unitTuning(t, u.type).unstoppable) return;
          u.fleeUntil = until;
          u.fleeX = x;
          u.fleeY = y;
          scared++;
        });
        if (scared === 0) break;
        events.push({ type: 'blast', x, y, radius: range, style: 'fear' });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Causeway:
      case Kind.Terraformer: {
        // Reshape one square of land near it, and sell what comes out of it: fill in water
        // (reclaimed land), or level a mountain (quarried stone).
        if (!spec) break;
        const changed = reshapeLand(s, kind, c, spec.radius ?? 3);
        if (changed >= 0) {
          const cx = (changed % w) + 0.5;
          const cy = ((changed / w) | 0) + 0.5;
          const gold = (spec.yield ?? 0) * m.gold;
          colony.gold += gold;
          events.push({ type: 'terrain', cell: changed });
          events.push({ type: 'blast', x: cx, y: cy, radius: 0.8, style: 'terrain' });
          if (gold > 0) events.push({ type: 'loot', x: cx, y: cy, owner, gold: Math.round(gold) });
        }
        reload = spec.cooldownSeconds ?? 10;
        break;
      }
      case Kind.Volley: {
        // Three arrows at once, each at a different enemy: the nearest ones first.
        if (!spec) break;
        const marks: Array<[Unit, number]> = [];
        enemiesIn(x, y, owner, range, (u, d) => marks.push([u, d]), 'both');
        if (marks.length === 0) break;
        marks.sort((a, b) => a[1] - b[1]);
        for (const [u] of marks.slice(0, spec.jumps ?? 3)) {
          hurt(t, u, (spec.damage ?? 0) * m.towerDamage);
          events.push({ type: 'shot', x0: x, y0: y, x1: u.x, y1: u.y, owner, style: 'arrow' });
        }
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Watchtower: {
        // Beacon: a flare at the nearest enemy not already lit, so a group gets marked one by
        // one. A lit enemy takes extra damage from every tower of this colony for a while.
        if (!spec) break;
        let target: Unit | null = null;
        let best = Infinity;
        enemiesIn(x, y, owner, range, (u, d) => {
          const lit = u.markedBy === owner && (u.markedUntil ?? 0) > s.tick + t.tickRate;
          const score = d + (lit ? 1000 : 0);
          if (score < best) {
            best = score;
            target = u;
          }
        }, 'both');
        if (!target) break;
        const lit: Unit = target;
        hurt(t, lit, (spec.damage ?? 0) * m.towerDamage);
        lit.markedBy = owner;
        lit.markedUntil = s.tick + Math.round((spec.markSeconds ?? 5) * t.tickRate);
        events.push({ type: 'shot', x0: x, y0: y - 0.5, x1: lit.x, y1: lit.y, owner, style: 'flare' });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Bunker: {
        // Light, steady fire: a bunker's machine gun.
        const target = nearest(x, y, owner, range, 'both');
        if (!target || !spec) break;
        hurt(t, target, (spec.damage ?? 0) * m.towerDamage);
        events.push({ type: 'shot', x0: x, y0: y, x1: target.x, y1: target.y, owner, style: kind === Kind.Bunker ? 'gun' : 'bolt' });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Mortar: {
        // Lobs a heavy shell onto the thickest crowd it can see, but never at anything close.
        if (!spec) break;
        const near = spec.minRange ?? 0;
        const splash = spec.splash ?? 1;
        let aim: Unit | null = null;
        let crowd = 0;
        enemiesIn(x, y, owner, range, (u, d) => {
          if (d < near) return;
          let n = 0;
          enemiesIn(u.x, u.y, owner, splash, () => n++);
          if (n > crowd) {
            crowd = n;
            aim = u;
          }
        });
        const shell = aim as Unit | null;
        if (!shell) break;
        fireShell(
          s,
          { owner, x0: x, y0: y, x: shell.x, y: shell.y, radius: splash, units: (spec.damage ?? 0) * m.towerDamage, tower: true, hex: hex.owner, shot: 'mortar', blast: 'cannon', shatter: true },
          events,
        );
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.StormSpire: {
        // Premium: a thunderstorm on call. Lightning comes down out of the sky on the thickest
        // crowd of attackers in a huge reach, then leaps from one to the next through the crowd.
        if (!spec) break;
        const foes: Unit[] = [];
        enemiesIn(x, y, owner, range, (u) => foes.push(u), 'both');
        if (foes.length === 0) break;
        let target = foes[0];
        let most = -1;
        const stride = Math.max(1, Math.floor(foes.length / 30));
        for (let i = 0; i < foes.length; i += stride) {
          const a = foes[i];
          let near = 0;
          for (const b of foes) if (Math.abs(b.x - a.x) < 2 && Math.abs(b.y - a.y) < 2) near++;
          if (near > most) {
            most = near;
            target = a;
          }
        }
        const struck = new Set<number>();
        let damage = (spec.damage ?? 0) * m.towerDamage;
        let fromX = target.x;
        let fromY = target.y - 12;
        let hit: Unit | null = target;
        for (let j = 0; j <= (spec.jumps ?? 0) && hit; j++) {
          const now: Unit = hit;
          struck.add(now.id);
          hurt(t, now, damage);
          events.push({ type: 'shot', x0: fromX, y0: fromY, x1: now.x, y1: now.y, owner, style: 'lightning' });
          fromX = now.x;
          fromY = now.y;
          damage *= spec.falloff ?? 1;
          hit = null;
          let best = Infinity;
          enemiesIn(fromX, fromY, owner, spec.jumpRange ?? 0, (u, d) => {
            if (!struck.has(u.id) && d < best) {
              best = d;
              hit = u;
            }
          }, 'both');
        }
        events.push({ type: 'blast', x: target.x, y: target.y, radius: 1.2, style: 'tesla' });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Earthshaker: {
        // Premium: every so often the ground heaves for a wide ring around it. Every enemy
        // building in reach is battered and every attacker on the ground is knocked flat.
        if (!spec) break;
        const victims: Unit[] = [];
        enemiesIn(x, y, owner, range, (u) => victims.push(u));
        let buildings = 0;
        const r = Math.ceil(range);
        const quake = (spec.quake ?? 0) * m.towerDamage;
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const n = cellAt(s, Math.floor(x) + dx, Math.floor(y) + dy);
            if (n < 0 || s.owner[n] === 0 || s.owner[n] === owner || s.kind[n] === Kind.Tower || Math.hypot(dx, dy) > range) continue;
            damageCell(s, t, n, quake * (1 - (0.4 * Math.hypot(dx, dy)) / range), events);
            buildings++;
          }
        }
        if (victims.length === 0 && buildings === 0) break;
        for (const u of victims) {
          hurt(t, u, (spec.damage ?? 0) * m.towerDamage);
          if (unitTuning(t, u.type).unstoppable !== true) u.stunUntil = Math.max(u.stunUntil ?? 0, s.tick + Math.round((spec.stunSeconds ?? 1) * t.tickRate));
        }
        events.push({ type: 'blast', x, y, radius: range, style: 'quake' });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.IonCannon: {
        // Premium: a beam from orbit on the toughest enemy in a huge reach, hurting all around it.
        if (!spec) break;
        const prey = toughest(x, y, owner, range);
        if (!prey) break;
        const splash = spec.splash ?? 1;
        fireShell(
          s,
          { owner, x0: prey.x, y0: prey.y - 14, x: prey.x, y: prey.y, radius: splash, units: (spec.damage ?? 0) * m.towerDamage, target: prey.id, falloff: 0.25, pierce: true, tower: true, hex: hex.owner, shot: 'ion', blast: 'emp' },
          events,
        );
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Napalm: {
        // Sets the ground ablaze under the nearest crowd of attackers.
        if (!spec) break;
        const target = nearest(x, y, owner, range);
        if (!target) break;
        fireShell(
          s,
          {
            owner,
            x0: x,
            y0: y,
            x: target.x,
            y: target.y,
            radius: spec.splash ?? 1,
            units: 4 * m.towerDamage,
            tower: true,
            hex: hex.owner,
            shot: 'napalm',
            blast: 'napalm',
            fire: { seconds: spec.burnSeconds ?? 5, dps: (spec.burnDps ?? 5) * m.towerDamage },
          },
          events,
        );
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Tesla: {
        // Zaps everyone close by, through any armour, and stuns them for a moment.
        if (!spec) break;
        const damage = (spec.damage ?? 0) * m.towerDamage;
        const stun = Math.round((spec.stunSeconds ?? 0) * t.tickRate);
        let hit = 0;
        enemiesIn(x, y, owner, range, (u) => {
          hurt(t, u, damage, true);
          u.stunUntil = Math.max(u.stunUntil ?? 0, s.tick + stun);
          events.push({ type: 'shot', x0: x, y0: y - 0.4, x1: u.x, y1: u.y, owner, style: 'tesla' });
          hit++;
        });
        // Tesla Arc: a bolt jumps to every other coil close enough, frying everyone in between.
        let arced = false;
        if (hit > 0 || colony.counts[Kind.Tesla] > 1) {
          const reach = spec.arcRange ?? 0;
          for (const o of s.military) {
            if (o === c || s.kind[o] !== Kind.Tesla || s.owner[o] !== owner || !isActive(s, o)) continue;
            const ox = (o % w) + 0.5;
            const oy = ((o / w) | 0) + 0.5;
            const ex = x + deltaX(s, x, ox);
            const ey = y + deltaY(s, y, oy);
            if (Math.hypot(ex - x, ey - y) > reach) continue;
            let zapped = 0;
            enemiesIn((x + ex) / 2, (y + ey) / 2, owner, reach / 2 + 0.7, (u) => {
              const ux = x + deltaX(s, x, u.x);
              const uy = y + deltaY(s, y, u.y);
              if (segmentDistance(ux, uy, x, y, ex, ey) > 0.7) return;
              hurt(t, u, damage, true);
              u.stunUntil = Math.max(u.stunUntil ?? 0, s.tick + stun);
              zapped++;
            });
            if (zapped > 0) {
              events.push({ type: 'shot', x0: x, y0: y - 0.4, x1: ex, y1: ey - 0.4, owner, style: 'lightning' });
              arced = true;
            }
          }
        }
        if (hit === 0 && !arced) break;
        events.push({ type: 'blast', x, y, radius: range, style: 'tesla' });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.SAM: {
        // Homing missiles: aircraft first, then anything on the ground.
        if (!spec) break;
        const target = nearest(x, y, owner, range, 'air') ?? nearest(x, y, owner, range);
        if (!target) break;
        fireShell(
          s,
          {
            owner,
            x0: x,
            y0: y,
            x: target.x,
            y: target.y,
            radius: spec.splash ?? 0.8,
            units: (spec.damage ?? 0) * m.towerDamage,
            pierce: true,
            target: target.id,
            falloff: 0.5,
            air: true,
            tower: true,
            hex: hex.owner,
            shot: 'sam',
            blast: 'cannon',
          },
          events,
        );
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.EMP: {
        // A pulse that stuns everyone near it, aircraft included; machines stay down twice as long.
        if (!spec) break;
        const victims: Unit[] = [];
        enemiesIn(x, y, owner, range, (u) => victims.push(u), 'both');
        if (victims.length === 0) break;
        for (const u of victims) {
          const mech = unitTuning(t, u.type).mech === true;
          hurt(t, u, (spec.damage ?? 0) * m.towerDamage, true);
          u.stunUntil = Math.max(u.stunUntil ?? 0, s.tick + Math.round(((mech ? spec.mechStunSeconds : spec.stunSeconds) ?? 1) * t.tickRate));
        }
        events.push({ type: 'blast', x, y, radius: range, style: 'emp' });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.MachineGun: {
        // A hail of light bullets: very fast, very little each. Armour shrugs it off.
        const target = nearest(x, y, owner, range, 'both');
        if (!target || !spec) break;
        hurt(t, target, (spec.damage ?? 0) * m.towerDamage);
        if (s.tick % 2 === 0) events.push({ type: 'shot', x0: x, y0: y, x1: target.x, y1: target.y, owner, style: 'bolt' });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.AABattery: {
        // Anti-air: the far-reaching specialist. It shoots only aircraft, and its flak bursts
        // hurt every other aircraft close to the one it hits.
        const target = nearest(x, y, owner, range, 'air');
        if (!target || !spec) break;
        const flak = (spec.damage ?? 0) * m.towerDamage;
        hurt(t, target, flak, true);
        enemiesIn(target.x, target.y, owner, 1.4, (u) => { if (u !== target) hurt(t, u, flak * 0.5, true); }, 'air');
        // Tracers climb to the aircraft (drawn that high above its shadow), and a black flak burst.
        events.push({ type: 'shot', x0: x, y0: y - 0.3, x1: target.x, y1: target.y - FLIGHT_HEIGHT, owner, style: 'flak' });
        events.push({ type: 'blast', x: target.x, y: target.y - FLIGHT_HEIGHT, radius: 1, style: 'flak' });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.MissileSilo:
      case Kind.NukeSilo: {
        // A warhead at a random building of the colony your army is attacking (or else the
        // nearest rival), anywhere on the map. It flies for a few seconds, then lands.
        if (!spec) break;
        const aim = siloTarget(s, colony, x, y);
        if (!aim) break;
        const nuke = kind === Kind.NukeSilo;
        const tx = (aim.cell % w) + 0.5;
        const ty = ((aim.cell / w) | 0) + 0.5;
        s.strikes.push({
          owner,
          victim: aim.victim.id,
          x0: x,
          y0: y,
          x: tx,
          y: ty,
          launch: s.tick,
          land: s.tick + Math.max(1, Math.round((spec.flightSeconds ?? 2) * t.tickRate)),
          radius: spec.splash ?? 1,
          damage: (spec.damage ?? 0) * m.towerDamage,
          nuke,
        });
        events.push({ type: 'launch', owner, victim: aim.victim.id, x: tx, y: ty, nuke });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Marksman: {
        // Picks off the back line first: healers, bearers, sappers, mages and siege engines.
        if (!spec) break;
        let target: Unit | null = null;
        let best = Infinity;
        enemiesIn(x, y, owner, range, (u, d) => {
          const score = d - (BACK_LINE.includes(u.type) ? 100 : 0);
          if (score < best) {
            best = score;
            target = u;
          }
        });
        const aimed = target as Unit | null;
        if (!aimed) break;
        hurt(t, aimed, (spec.damage ?? 0) * m.towerDamage, true);
        events.push({ type: 'shot', x0: x, y0: y, x1: aimed.x, y1: aimed.y, owner, style: 'sniper' });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Railgun: {
        // A slug through every enemy in a straight line, out to the end of its reach.
        if (!spec) break;
        const first = nearest(x, y, owner, range);
        if (!first) break;
        const fx = x + deltaX(s, x, first.x);
        const fy = y + deltaY(s, y, first.y);
        const len = Math.hypot(fx - x, fy - y) || 1;
        const ex = x + ((fx - x) / len) * range;
        const ey = y + ((fy - y) / len) * range;
        const damage = (spec.damage ?? 0) * m.towerDamage;
        enemiesIn((x + ex) / 2, (y + ey) / 2, owner, range / 2 + 1, (u) => {
          const ux = x + deltaX(s, x, u.x);
          const uy = y + deltaY(s, y, u.y);
          if (segmentDistance(ux, uy, x, y, ex, ey) <= 0.6) hurt(t, u, damage, true);
        });
        events.push({ type: 'shot', x0: x, y0: y, x1: ex, y1: ey, owner, style: 'rail' });
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Teleport: {
        // Fling the nearest group of attackers far away, out from the city, and leave them dazed.
        if (!spec) break;
        const first = nearest(x, y, owner, range);
        if (!first) break;
        const group: Unit[] = [];
        enemiesIn(first.x, first.y, owner, spec.splash ?? 2, (u) => group.push(u));
        // Away from home: the direction from the Center Tower out through the group.
        const hx = (colony.tower % w) + 1;
        const hy = ((colony.tower / w) | 0) + 1;
        let ax = deltaX(s, hx, first.x);
        let ay = deltaY(s, hy, first.y);
        const len = Math.hypot(ax, ay) || 1;
        ax /= len;
        ay /= len;
        const out = Math.atan2(ay, ax);
        // Only ground that connects on foot to this colony's land: nobody is stranded on an island
        // or behind a wall of rock.
        const reach = deadField(s, owner);
        for (const u of group) {
          for (let tries = 0; tries < 24; tries++) {
            // The first tries fan out away from the city; later ones look all round.
            const angle = out + (nextFloat(s) - 0.5) * (tries < 12 ? 1.8 : Math.PI * 2);
            const jump = (spec.jumpMin ?? 12) + nextFloat(s) * ((spec.jumpMax ?? 20) - (spec.jumpMin ?? 12));
            const nx = first.x + Math.cos(angle) * jump;
            const ny = first.y + Math.sin(angle) * jump;
            const cell = cellAt(s, Math.floor(nx), Math.floor(ny));
            if (cell < 0 || reach[cell] < 1) continue;
            const p = { x: Math.floor(nx) + 0.5, y: Math.floor(ny) + 0.5 };
            wrapPoint(s, p);
            events.push({ type: 'teleport', x0: u.x, y0: u.y, x1: p.x, y1: p.y, owner });
            u.x = p.x;
            u.y = p.y;
            // Dazed: slow for a few seconds.
            u.slowFactor = 0.4;
            u.slowUntil = s.tick + 3 * t.tickRate;
            break;
          }
        }
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
      case Kind.Shrine: {
        if (!spec) break;
        if (healAround(s, t, colony, x, y, range, (spec.heal ?? 0), enemiesIn)) {
          events.push({ type: 'blast', x, y, radius: range, style: 'heal' });
        }
        reload = spec.cooldownSeconds ?? 1;
        break;
      }
    }
    // Power Grid: modern towers on a Power Plant's grid reload 30% faster.
    if (reload > 0 && GRID_TOWERS.includes(kind) && powered(s, t, c, owner)) reload *= GRID_RELOAD;
    if (reload > 0) s.timer[c] = reload * m.towerReload * bellFactor(s, t, owner, x, y);
  }
  setHex(s, t, events, 0);

  // Every Center Tower defends itself (D15).
  for (const colony of s.colonies) {
    if (!colony.alive) continue;
    if (colony.towerReload > 0) {
      colony.towerReload -= dt;
      if (colony.towerReload > 1e-6) continue;
    }
    if (!blocks) continue;
    const def = t.defence.tower;
    const x = (colony.tower % w) + TOWER_SIZE / 2;
    const y = ((colony.tower / w) | 0) + TOWER_SIZE / 2;
    // The Center Tower shoots at anything, aircraft included.
    const target = nearest(x, y, colony.id, (def.range + colony.mods.towerRange) * fogFactor(s, t, x, y), 'both');
    if (!target) continue;
    setHex(s, t, events, hexAura(s, t, colony.id, x, y) ? colony.id : 0);
    firer.owner = colony.id;
    firer.tick = s.tick;
    hurt(t, target, def.damage * colony.mods.towerDamage);
    setHex(s, t, events, 0);
    events.push({ type: 'shot', x0: x, y0: y, x1: target.x, y1: target.y, owner: colony.id, style: 'bolt' });
    colony.towerReload = def.cooldownSeconds * colony.mods.towerReload * bellFactor(s, t, colony.id, x, y);
  }
}

/** The tower firing right now, if a Hex Tower's aura covers it: its kills rise on its side. */
const hex = { owner: 0, s: null as GameState | null, t: null as Tuning | null, events: null as SimEvent[] | null };

function setHex(s: GameState, t: Tuning, events: SimEvent[], owner: number): void {
  hex.owner = owner;
  hex.s = s;
  hex.t = t;
  hex.events = events;
}

/** Is this point inside the aura of one of the colony's finished Hex Towers? */
function hexAura(s: GameState, t: Tuning, owner: number, x: number, y: number): boolean {
  const colony = s.colonies[owner - 1];
  if (!colony || colony.counts[Kind.Hex] === 0) return false;
  const range = towerRange(t, colony, Kind.Hex);
  const w = s.width;
  for (const c of s.military) {
    if (s.kind[c] !== Kind.Hex || s.owner[c] !== owner || !isActive(s, c)) continue;
    if (dist(s, x, y, (c % w) + 0.5, ((c / w) | 0) + 0.5) <= range + 0.01) return true;
  }
  return false;
}

/**
 * Where a bewitched unit is pulled to: open ground right beside the nearest of the colony's Hex
 * Towers (a free square if there is one), or null if there is nowhere to stand.
 */
function hexLanding(s: GameState, owner: number, u: Unit): [number, number] | null {
  const w = s.width;
  let best = -1;
  let bestD = Infinity;
  for (const c of s.military) {
    if (s.kind[c] !== Kind.Hex || s.owner[c] !== owner || !isActive(s, c)) continue;
    const d = dist(s, u.x, u.y, (c % w) + 0.5, ((c / w) | 0) + 0.5);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  if (best < 0) return null;
  const hx = best % w;
  const hy = (best / w) | 0;
  // The ring of squares round it, then the ring beyond: the first one nobody is standing on.
  let fallback: [number, number] | null = null;
  for (const r of [1, 2]) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const c = cellAt(s, hx + dx, hy + dy);
        if (c < 0 || !passableFor(s, c, owner)) continue;
        const x = ((hx + dx + w) % w) + 0.5;
        const y = hy + dy + 0.5;
        fallback ??= [x, y];
        if (!s.units.some((o) => o !== u && o.hp > 0 && Math.abs(o.x - x) < 0.5 && Math.abs(o.y - y) < 0.5)) return [x, y];
      }
    }
  }
  return fallback;
}

/**
 * Hexed: the unit a tower just killed gets up again, bewitched, is pulled across to the Hex
 * Tower that caught it, and fights for that tower's colony.
 */
function hypnotize(u: Unit): void {
  const s = hex.s;
  const t = hex.t;
  if (!s || !t) return;
  const colony = s.colonies[hex.owner - 1];
  const from = u.owner;
  const land = unitTuning(t, u.type).naval ? null : hexLanding(s, hex.owner, u);
  if (land) {
    // Dragged through the air in a streak of violet, to the tower's side.
    hex.events?.push({ type: 'blast', x: u.x, y: u.y, radius: 0.8, style: 'hex' });
    hex.events?.push({ type: 'shot', x0: u.x, y0: u.y, x1: land[0], y1: land[1], owner: hex.owner, style: 'hex' });
    hex.events?.push({ type: 'teleport', x0: u.x, y0: u.y, x1: land[0], y1: land[1], owner: hex.owner });
    u.x = land[0];
    u.y = land[1];
    wrapPoint(s, u);
  }
  u.owner = hex.owner;
  u.hp = unitMaxHp(t, colony, u.type) * (unlockTuning(t, Kind.Hex)?.hypnoHealth ?? 0.5);
  u.home = -1;
  u.target = -1;
  u.cooldown = 10;
  // It forgets everything its old side told it: above all the order it was on, which would
  // otherwise send it on against its new colony. It starts on Hold, and takes its new side's
  // next order like any fresh unit.
  u.assign = 0;
  u.drag = 0;
  u.camp = undefined;
  u.raid = undefined;
  u.raidUntil = undefined;
  u.buddy = undefined;
  u.laneFor = 0;
  u.laneX = -1;
  u.laneStuck = 0;
  u.pathGoal = undefined;
  u.patrol = undefined;
  u.roam = undefined;
  u.markedBy = undefined;
  u.markedUntil = undefined;
  u.fleeUntil = 0;
  u.wanderUntil = 0;
  s.navDirty = true;
  hex.events?.push({ type: 'blast', x: u.x, y: u.y, radius: 0.8, style: 'hex' });
  hex.events?.push({ type: 'charm', owner: hex.owner, from, x: u.x, y: u.y });
}

/** The colony whose tower is firing right now, and the tick: Beacon marks count only for their own colony. */
const firer = { owner: 0, tick: 0 };

/** Beacon Tower: a unit lit by this colony's flare takes extra damage from its towers. */
export function markFactor(t: Tuning, u: Unit, owner: number, tick: number): number {
  if (owner === 0 || u.markedBy !== owner || (u.markedUntil ?? 0) <= tick) return 1;
  return 1 + (unlockTuning(t, Kind.Watchtower)?.markBonus ?? 0);
}

/** Tower damage to a unit. Shields take only part of it; so do armoured units, unless the shot pierces armour. */
function hurt(t: Tuning, u: Unit, damage: number, pierce = false): void {
  const def = unitTuning(t, u.type);
  const was = u.hp;
  u.hp -= damage * (def.towerArmor ?? 1) * (pierce ? 1 : (def.armor ?? 1)) * markFactor(t, u, firer.owner, firer.tick);
  if (hex.owner > 0 && was > 0 && u.hp <= 0 && u.owner !== hex.owner && !def.flies) hypnotize(u);
}

/** Obelisk: hold the beam on one enemy; the longer it holds, the more it burns. */
function fireObelisk(
  s: GameState,
  t: Tuning,
  c: number,
  owner: number,
  x: number,
  y: number,
  range: number,
  enemiesIn: (x: number, y: number, owner: number, range: number, visit: (u: Unit, d: number) => void) => void,
  toughest: (x: number, y: number, owner: number, range: number) => Unit | null,
): void {
  const spec = unlockTuning(t, Kind.Obelisk);
  if (!spec) return;
  const dt = 1 / t.tickRate;
  let target: Unit | null = null;
  const locked = s.lock[c];
  if (locked > 0) {
    enemiesIn(x, y, owner, range, (u) => {
      if (u.id === locked) target = u;
    });
  }
  const held = target as Unit | null;
  if (held) {
    s.heat[c] += dt;
  } else {
    const fresh = toughest(x, y, owner, range);
    s.lock[c] = fresh ? fresh.id : 0;
    s.heat[c] = 0;
    target = fresh;
  }
  const victim = target as Unit | null;
  if (!victim) return;
  const ramp = spec.rampSeconds ?? 1;
  const start = spec.damage ?? 0;
  const dps = start + ((spec.maxDamage ?? start) - start) * Math.min(1, s.heat[c] / ramp);
  hurt(t, victim, dps * s.colonies[owner - 1].mods.towerDamage * dt);
}

/**
 * Laser Turret: a steady beam on the nearest enemy, aircraft included, through any armour. It
 * burns hotter on a Power Plant's grid. Uses the same lock as the Obelisk, so it is drawn alike.
 */
function fireLaser(
  s: GameState,
  t: Tuning,
  c: number,
  owner: number,
  x: number,
  y: number,
  range: number,
  enemiesIn: (x: number, y: number, owner: number, range: number, visit: (u: Unit, d: number) => void, air?: 'ground' | 'air' | 'both') => void,
  nearest: (x: number, y: number, owner: number, range: number, air?: 'ground' | 'air' | 'both') => Unit | null,
): void {
  const spec = unlockTuning(t, Kind.Laser);
  if (!spec) return;
  const dt = 1 / t.tickRate;
  let target: Unit | null = null;
  const locked = s.lock[c];
  if (locked > 0) {
    enemiesIn(
      x,
      y,
      owner,
      range,
      (u) => {
        if (u.id === locked) target = u;
      },
      'both',
    );
  }
  if (!target) {
    target = nearest(x, y, owner, range, 'both');
    s.lock[c] = target ? target.id : 0;
    s.heat[c] = 0;
  } else {
    s.heat[c] += dt;
  }
  const victim = target as Unit | null;
  if (!victim) return;
  const grid = powered(s, t, c, owner) ? 1 / GRID_RELOAD : 1;
  hurt(t, victim, (spec.damage ?? 0) * grid * s.colonies[owner - 1].mods.towerDamage * dt, true);
}

/** Shrine: restore health to the colony's own squares and units in range. Returns true if anything healed. */
function healAround(
  s: GameState,
  t: Tuning,
  colony: Colony,
  x: number,
  y: number,
  range: number,
  amount: number,
  enemiesIn: (x: number, y: number, owner: number, range: number, visit: (u: Unit, d: number) => void) => void,
): boolean {
  const id = colony.id;
  let healed = false;
  const r = Math.ceil(range);
  let towerInRange = false;
  for (let cy = Math.floor(y) - r; cy <= Math.floor(y) + r; cy++) {
    for (let cx = Math.floor(x) - r; cx <= Math.floor(x) + r; cx++) {
      const c = cellAt(s, cx, cy);
      if (c < 0 || s.owner[c] !== id || Math.hypot(cx + 0.5 - x, cy + 0.5 - y) > range) continue;
      if (s.kind[c] === Kind.Tower) {
        towerInRange = true;
        continue;
      }
      // Buildings still going up mend themselves; the shrine leaves them alone.
      if (s.tick < s.readyTick[c]) continue;
      const full = maxHealthAt(s, t, c);
      if (s.hp[c] < full) {
        s.hp[c] = Math.min(full, s.hp[c] + amount);
        healed = true;
      }
    }
  }
  if (towerInRange) {
    const full = towerMaxHealth(t, colony);
    if (colony.towerHp < full) {
      colony.towerHp = Math.min(full, colony.towerHp + amount);
      healed = true;
    }
  }
  // Own units: enemiesIn skips its owner, so look them up as "enemies of nobody" and filter.
  enemiesIn(x, y, 0, range, (u) => {
    if (u.owner !== id) return;
    const full = unitMaxHp(t, colony, u.type);
    if (u.hp < full) {
      u.hp = Math.min(full, u.hp + amount);
      healed = true;
    }
  });
  return healed;
}

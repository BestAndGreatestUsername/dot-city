// Rare natural disasters. Every few minutes, near one of the colonies still standing, the land
// itself turns on everybody:
//
//   Volcano  a mountain wakes and for a minute lobs burning rocks onto the land around it
//   Tornado  a twister wanders across the land, tearing up squares and battering units
//   Hail     a storm cloud pounds the squares beneath it and slows everyone under it
//   Fog      a thick fog rolls in: towers inside it see only half as far
//
// They are rare (the first after a few minutes, then one every four to seven minutes) and
// they belong to nobody: they hurt every colony alike.

import { damageCell } from './health';
import { nextFloat, nextInt } from './rng';
import { cellAt, dist, wrapPoint } from './topo';
import { Kind, Terrain, TOWER_SIZE, type Disaster, type DisasterKind, type GameState, type SimEvent, type Tuning } from './types';

/**
 * Tornadoes, hail and fog take a few seconds to form before they do any harm: a funnel reaches
 * down out of a cloud, storm clouds gather, fog rolls in from the edges. You see them coming.
 */
export const FORM_SECONDS = 4;

/** How far along a disaster is in forming (0 just begun, 1 fully formed). */
export function formed(s: GameState, t: Tuning, d: Disaster): number {
  if (d.kind === 'volcano') return 1;
  return Math.min(1, (s.tick - d.start) / (FORM_SECONDS * t.tickRate));
}

/** Turn disasters on for a game: the first one comes after `firstSeconds`. */
export function enableDisasters(s: GameState, t: Tuning): void {
  s.disastersOn = true;
  s.nextDisaster = Math.round(t.disasters.firstSeconds * t.tickRate);
}

export function stepDisasters(s: GameState, t: Tuning, events: SimEvent[]): void {
  if (!s.disastersOn) return;
  if (s.tick >= s.nextDisaster) {
    startDisaster(s, t, events);
    const d = t.disasters;
    s.nextDisaster = s.tick + Math.round((d.everyMinSeconds + nextFloat(s) * (d.everyMaxSeconds - d.everyMinSeconds)) * t.tickRate);
  }
  if (s.disasters.length === 0) return;
  let keep = 0;
  for (const d of s.disasters) {
    if (s.tick >= d.until) continue;
    s.disasters[keep++] = d;
    if (formed(s, t, d) < 1) continue;
    if (d.kind === 'volcano') stepVolcano(s, t, d);
    else if (d.kind === 'tornado') stepTornado(s, t, d, events);
    else if (d.kind === 'hail') stepHail(s, t, d, events);
  }
  s.disasters.length = keep;
}

/** Fog: the share of their reach towers keep at this point (1 outside any fog). */
export function fogFactor(s: GameState, t: Tuning, x: number, y: number): number {
  for (const d of s.disasters) {
    // Fog rolls in from its edge to its heart as it forms.
    if (d.kind === 'fog' && dist(s, x, y, d.x, d.y) <= d.radius * formed(s, t, d)) return t.disasters.fog.rangeShare;
  }
  return 1;
}

function startDisaster(s: GameState, t: Tuning, events: SimEvent[]): void {
  const alive = s.colonies.filter((c) => c.alive);
  if (alive.length === 0) return;
  // Somewhere near a living city: close enough to matter, not on top of the tower.
  const near = alive[nextInt(s, alive.length)];
  const w = s.width;
  const angle = nextFloat(s) * Math.PI * 2;
  const far = 6 + nextFloat(s) * 10;
  const p = { x: (near.tower % w) + TOWER_SIZE / 2 + Math.cos(angle) * far, y: ((near.tower / w) | 0) + TOWER_SIZE / 2 + Math.sin(angle) * far };
  wrapPoint(s, p);
  const kinds: DisasterKind[] = ['volcano', 'tornado', 'hail', 'fog'];
  let kind = kinds[nextInt(s, kinds.length)];
  const d = t.disasters;
  let disaster: Disaster | null = null;
  if (kind === 'volcano') {
    const cell = nearestMountain(s, p.x, p.y, 22);
    if (cell >= 0) {
      disaster = { kind, x: (cell % w) + 0.5, y: ((cell / w) | 0) + 0.5, cell, start: s.tick, until: s.tick + Math.round(d.volcano.seconds * t.tickRate), next: s.tick + 2 * t.tickRate, radius: d.volcano.reach };
    } else {
      // No mountain close enough to wake: the sky turns instead.
      kind = 'hail';
    }
  }
  if (!disaster && kind === 'tornado') {
    const heading = nextFloat(s) * Math.PI * 2;
    disaster = { kind, x: p.x, y: p.y, vx: Math.cos(heading), vy: Math.sin(heading), start: s.tick, until: s.tick + Math.round((d.tornado.seconds + FORM_SECONDS) * t.tickRate), radius: d.tornado.radius };
  }
  if (!disaster && kind === 'hail') disaster = { kind, x: p.x, y: p.y, start: s.tick, until: s.tick + Math.round((d.hail.seconds + FORM_SECONDS) * t.tickRate), radius: d.hail.radius };
  if (!disaster) disaster = { kind: 'fog', x: p.x, y: p.y, start: s.tick, until: s.tick + Math.round(d.fog.seconds * t.tickRate), radius: d.fog.radius };
  s.disasters.push(disaster);
  events.push({ type: 'disaster', kind: disaster.kind, x: disaster.x, y: disaster.y, near: near.id });
}

function nearestMountain(s: GameState, x: number, y: number, reach: number): number {
  let best = -1;
  let bestD = reach;
  const r = Math.ceil(reach);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const c = cellAt(s, Math.floor(x) + dx, Math.floor(y) + dy);
      if (c < 0 || s.terrain[c] !== Terrain.Mountain) continue;
      const d = Math.hypot(dx, dy);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
  }
  return best;
}

/** A volcano lobs a burning rock every few seconds onto a random square within its reach. */
function stepVolcano(s: GameState, t: Tuning, d: Disaster): void {
  if (s.tick < (d.next ?? 0)) return;
  const v = t.disasters.volcano;
  d.next = s.tick + Math.round(v.eruptEvery * t.tickRate * (0.6 + nextFloat(s) * 0.8));
  // Two or three rocks at a time.
  const rocks = 2 + nextInt(s, 2);
  for (let i = 0; i < rocks; i++) {
    const angle = nextFloat(s) * Math.PI * 2;
    const far = 2 + nextFloat(s) * (v.reach - 2);
    const p = { x: d.x + Math.cos(angle) * far, y: d.y + Math.sin(angle) * far };
    wrapPoint(s, p);
    s.strikes.push({
      owner: 0,
      victim: 0,
      x0: d.x,
      y0: d.y,
      x: p.x,
      y: p.y,
      launch: s.tick,
      land: s.tick + Math.round(v.flightSeconds * t.tickRate * (0.8 + nextFloat(s) * 0.4)),
      radius: v.radius,
      damage: v.damage,
      nuke: false,
      meteor: true,
    });
  }
}

/** A tornado wanders, tearing at every square it passes over and battering everyone it catches. */
function stepTornado(s: GameState, t: Tuning, d: Disaster, events: SimEvent[]): void {
  const tw = t.disasters.tornado;
  const dt = 1 / t.tickRate;
  // It meanders: the heading drifts a little every tick.
  const turn = (nextFloat(s) - 0.5) * 0.25;
  const vx = d.vx ?? 1;
  const vy = d.vy ?? 0;
  d.vx = vx * Math.cos(turn) - vy * Math.sin(turn);
  d.vy = vx * Math.sin(turn) + vy * Math.cos(turn);
  const p = { x: d.x + d.vx * tw.speed * dt, y: d.y + d.vy * tw.speed * dt };
  // On a map with edges it turns back from them.
  if (!s.wrap && (p.x < 1 || p.y < 1 || p.x > s.width - 1 || p.y > s.height - 1)) {
    d.vx = -d.vx;
    d.vy = -d.vy;
  }
  wrapPoint(s, p);
  d.x = p.x;
  d.y = p.y;
  const r = Math.ceil(d.radius);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const c = cellAt(s, Math.floor(d.x) + dx, Math.floor(d.y) + dy);
      if (c < 0 || s.owner[c] === 0 || s.kind[c] === Kind.Tower) continue;
      if (Math.hypot(Math.floor(d.x) + dx + 0.5 - d.x, Math.floor(d.y) + dy + 0.5 - d.y) > d.radius) continue;
      damageCell(s, t, c, tw.damage * dt, events);
    }
  }
  for (const u of s.units) {
    if (u.hp <= 0 || dist(s, u.x, u.y, d.x, d.y) > d.radius) continue;
    u.hp -= tw.unitDamage * dt;
  }
}

/** Hail: every second it pounds a handful of squares under the cloud, and everyone beneath it. */
function stepHail(s: GameState, t: Tuning, d: Disaster, events: SimEvent[]): void {
  const h = t.disasters.hail;
  for (const u of s.units) {
    if (u.hp <= 0 || dist(s, u.x, u.y, d.x, d.y) > d.radius) continue;
    u.slowFactor = Math.min(u.slowFactor ?? 1, h.slow);
    u.slowUntil = s.tick + 5;
    if (s.tick % t.tickRate === 0) u.hp -= h.unitDamage;
  }
  if (s.tick % t.tickRate !== 0) return;
  for (let i = 0; i < 6; i++) {
    const angle = nextFloat(s) * Math.PI * 2;
    const far = Math.sqrt(nextFloat(s)) * d.radius;
    const c = cellAt(s, Math.floor(d.x + Math.cos(angle) * far), Math.floor(d.y + Math.sin(angle) * far));
    if (c >= 0 && s.owner[c] !== 0 && s.kind[c] !== Kind.Tower) damageCell(s, t, c, h.damage, events);
  }
}

// Coalitions: the push and pull of a long game.
//
// Whoever gets clearly ahead (by default the player) is never safe for long. Every few minutes
// the rivals band together against the leader: they hold their troops back for half a minute
// to mass them, then every member marches on the leader at once and keeps pressing for over a
// minute before any of them gives up. They get nothing the player could not have: the same
// armies they built, just aimed together. So towers and walls matter all game long, not just
// at the start: a lead has to be defended.

import { nextFloat } from './rng';
import { colonySize } from './state';
import { dist } from './topo';
import { TOWER_SIZE, type Colony, type GameState, type SimEvent, type Tuning } from './types';

function centre(s: GameState, c: Colony): [number, number] {
  return [(c.tower % s.width) + TOWER_SIZE / 2, ((c.tower / s.width) | 0) + TOWER_SIZE / 2];
}

/** The colony furthest ahead, and how far ahead of the average of the rest (1 = level). */
export function leaderOf(s: GameState): { leader: Colony | null; lead: number } {
  const alive = s.colonies.filter((c) => c.alive);
  if (alive.length < 2) return { leader: null, lead: 0 };
  let leader = alive[0];
  for (const c of alive) if (colonySize(c) > colonySize(leader)) leader = c;
  let rest = 0;
  for (const c of alive) if (c !== leader) rest += colonySize(c);
  const average = rest / (alive.length - 1);
  return { leader, lead: colonySize(leader) / Math.max(1, average) };
}

/** Is this colony marching in a coalition right now? */
export function inCoalition(s: GameState, colony: Colony): boolean {
  const k = s.coalition;
  return !!k && s.tick >= k.launch && s.tick < k.until && k.members.includes(colony.id);
}

/** Is this colony holding its troops back to mass them for a coalition's march? */
export function massing(s: GameState, colony: Colony): boolean {
  const k = s.coalition;
  return !!k && s.tick < k.launch && k.members.includes(colony.id);
}

export function stepCoalition(s: GameState, t: Tuning, events: SimEvent[]): void {
  const k = t.ai.coalition;
  if (!k || !s.aiAttacks || s.bots.length === 0 || s.mode === 'laststand' || s.mode === 'apocalypse' || s.mode === 'sandbox') return;
  const level = s.aiLevel;
  const rate = t.tickRate;
  if (s.nextCoalition === 0) s.nextCoalition = Math.round((k.firstSeconds[level] ?? 600) * rate);

  const c = s.coalition;
  if (c) {
    const target = s.colonies[c.target - 1];
    // March: every member turns on the leader at once.
    if (s.tick === c.launch && target.alive) {
      const members = c.members.filter((id) => s.colonies[id - 1].alive);
      for (const id of members) {
        const m = s.colonies[id - 1];
        m.order = target.id;
        m.launchStrength = Number.MAX_SAFE_INTEGER;
      }
      s.navDirty = true;
      s.navTick = -1000000;
      events.push({ type: 'coalition', phase: 'march', target: target.id, members, launch: c.launch });
    }
    if (s.tick >= c.until || !target.alive) s.coalition = null;
    return;
  }
  if (s.tick < s.nextCoalition) return;

  const { leader, lead } = leaderOf(s);
  if (!leader || lead < (k.leadRatio[level] ?? 1.3)) {
    // Nobody is far enough ahead: look again in a little while.
    s.nextCoalition = s.tick + 20 * rate;
    return;
  }
  // The rivals of the leader, nearest first, up to the difficulty's limit.
  const [lx, ly] = centre(s, leader);
  const members = s.colonies
    .filter((m) => m.alive && m.id !== leader.id && s.bots.includes(m.id))
    .sort((a, b) => dist(s, lx, ly, ...centre(s, a)) - dist(s, lx, ly, ...centre(s, b)))
    .slice(0, k.maxMembers[level] ?? 2)
    .map((m) => m.id);
  if (members.length === 0) {
    s.nextCoalition = s.tick + 20 * rate;
    return;
  }
  const launch = s.tick + Math.round(k.warnSeconds * rate);
  s.coalition = { target: leader.id, members, launch, until: launch + Math.round(k.holdSeconds * rate), band: 0 };
  const every = k.everySeconds[level] ?? 300;
  s.nextCoalition = launch + Math.round(every * (0.85 + 0.3 * nextFloat(s)) * rate);
  events.push({ type: 'coalition', phase: 'gather', target: leader.id, members, launch });
}

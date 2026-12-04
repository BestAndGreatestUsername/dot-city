// Coalitions: the push and pull of a long game.
//
// Whoever gets clearly ahead (by default the player) is never safe for long. Every few minutes
// the rivals band together against the leader: a warning goes out, they mass for half a minute,
// then every member marches on the leader at once, each with a free war band of furious troops
// raised for the occasion (tougher and harder-hitting on higher difficulties, and bigger the
// further ahead the leader is). They keep pressing for over a minute before any of them gives up.
// So towers and walls matter all game long, not just at the start: a lead has to be defended.

import { PRODUCES, unitMaxHp, unitTuning } from './catalog';
import { nextFloat } from './rng';
import { colonySize } from './state';
import { dist } from './topo';
import { TOWER_SIZE, UnitType, type Colony, type GameState, type SimEvent, type Tuning } from './types';

/** Support and one-of-a-kind units never join a war band. */
const NOT_IN_BANDS: number[] = [UnitType.Monk, UnitType.Bearer, UnitType.Engineer];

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

export function stepCoalition(s: GameState, t: Tuning, events: SimEvent[]): void {
  const k = t.ai.coalition;
  if (!k || !s.aiAttacks || s.bots.length === 0 || s.mode === 'laststand' || s.mode === 'apocalypse' || s.mode === 'sandbox') return;
  const level = s.aiLevel;
  const rate = t.tickRate;
  if (s.nextCoalition === 0) s.nextCoalition = Math.round((k.firstSeconds[level] ?? 600) * rate);

  const c = s.coalition;
  if (c) {
    const target = s.colonies[c.target - 1];
    // March: every member turns on the leader, each with a war band at its gates.
    if (s.tick === c.launch && target.alive) {
      const members = c.members.filter((id) => s.colonies[id - 1].alive);
      for (const id of members) {
        const m = s.colonies[id - 1];
        m.order = target.id;
        m.launchStrength = Number.MAX_SAFE_INTEGER;
        raiseBand(s, t, m, c.band);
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
  const band = Math.round((k.warband[level] ?? 3) + k.warbandPerLead * Math.max(0, lead - 1));
  const launch = s.tick + Math.round(k.warnSeconds * rate);
  s.coalition = { target: leader.id, members, launch, until: launch + Math.round(k.holdSeconds * rate), band };
  const every = k.everySeconds[level] ?? 300;
  s.nextCoalition = launch + Math.round(every * (0.85 + 0.3 * nextFloat(s)) * rate);
  events.push({ type: 'coalition', phase: 'gather', target: leader.id, members, launch });
}

/** A war band: free, furious troops of the kinds this colony raises, gathered at its tower. */
function raiseBand(s: GameState, t: Tuning, m: Colony, size: number): void {
  const fury = t.ai.coalition?.fury[s.aiLevel] ?? 1;
  const kinds: number[] = [];
  for (const key of Object.keys(PRODUCES)) {
    const kind = Number(key);
    const type = PRODUCES[kind];
    const def = unitTuning(t, type);
    if (m.counts[kind] > 0 && !NOT_IN_BANDS.includes(type) && !def.flies && !def.noFight && def.cap > 1) kinds.push(type);
  }
  if (kinds.length === 0) kinds.push(UnitType.Warrior);
  const [cx, cy] = centre(s, m);
  for (let i = 0; i < size; i++) {
    const type = kinds[i % kinds.length];
    const hp = unitMaxHp(t, m, type) * fury;
    const a = nextFloat(s) * Math.PI * 2;
    s.units.push({
      id: s.nextUnitId++,
      owner: m.id,
      type,
      x: cx + Math.cos(a) * 0.8,
      y: cy + Math.sin(a) * 0.8,
      hp,
      home: -1,
      cooldown: 0,
      facing: 1,
      noChaseUntil: 0,
      slowUntil: 0,
      slowFactor: 1,
      lastHp: hp,
      spearReady: 0,
      charge: 0,
      vx: 0,
      vy: 0,
      target: -1,
      warband: fury,
    });
  }
}

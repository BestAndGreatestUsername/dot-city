// War campaigns: rivals going to war of their own accord.
//
// Every few minutes each rival, however level the game is, picks a fight. For a minute it arms:
// it spends its gold on army buildings first and keeps its troops at home so they mass. Then
// the whole army marches on its target and keeps pressing until most of it is gone. Now and
// then a second rival joins in against the same target and the two march together.
//
// Nothing here is free: a campaign is only the rival choosing to spend its own gold on an army
// and use it all at once, which the player can do too. Targets are whoever has been left alone
// longest (nearer ones first), so every colony, the player included, has to hold its walls
// every few minutes, and so does every rival.

import { nextFloat } from './rng';
import { dist } from './topo';
import { TOWER_SIZE, type Colony, type GameState, type Tuning } from './types';

/** A campaign's stage: none, arming (building up and holding at home), marching. */
export const War = { None: 0, Arming: 1, Marching: 2 } as const;

function centre(s: GameState, c: Colony): [number, number] {
  return [(c.tower % s.width) + TOWER_SIZE / 2, ((c.tower / s.width) | 0) + TOWER_SIZE / 2];
}

/** Is this rival arming for a campaign (building army first and holding it at home)? */
export function arming(colony: Colony): boolean {
  return colony.campaign === War.Arming;
}

/** Whom a rival goes to war with: whoever has been left alone longest, nearer ones first. */
function pickTarget(s: GameState, t: Tuning, colony: Colony): number {
  if (s.mode === 'laststand') {
    const human = s.colonies.find((c) => c.alive && !s.bots.includes(c.id));
    if (human) return human.id;
  }
  const k = t.ai.campaign!;
  const every = (k.everySeconds[s.aiLevel] ?? 240) * t.tickRate;
  const [x, y] = centre(s, colony);
  let best = 0;
  let bestScore = -Infinity;
  for (const other of s.colonies) {
    if (!other.alive || other.id === colony.id) continue;
    const far = dist(s, x, y, ...centre(s, other));
    const neglect = Math.min(1, (s.tick - other.targetedAt) / every);
    const grudge = colony.grudge === other.id && colony.grudgeUntil > s.tick ? 1 : 0;
    const score = 40 / (10 + far) + 3 * neglect + grudge + 0.6 * nextFloat(s);
    if (score > bestScore) {
      bestScore = score;
      best = other.id;
    }
  }
  return best;
}

function begin(s: GameState, t: Tuning, colony: Colony, target: number, until: number): void {
  colony.campaign = War.Arming;
  colony.campaignTarget = target;
  colony.campaignUntil = until;
  s.colonies[target - 1].targetedAt = s.tick;
  void t;
}

export function endCampaign(s: GameState, t: Tuning, colony: Colony): void {
  const k = t.ai.campaign!;
  colony.campaign = War.None;
  colony.campaignTarget = 0;
  const every = k.everySeconds[s.aiLevel] ?? 240;
  colony.nextCampaign = s.tick + Math.round(every * (0.8 + 0.4 * nextFloat(s)) * t.tickRate);
}

/** Runs every tick for every rival. */
export function stepCampaign(s: GameState, t: Tuning, colony: Colony): void {
  const k = t.ai.campaign;
  if (!k || !s.aiAttacks || s.mode === 'sandbox') return;
  const rate = t.tickRate;
  if (colony.nextCampaign === 0) {
    // Each rival's first campaign comes at its own time, spread over a minute or so.
    const first = k.firstSeconds[s.aiLevel] ?? 420;
    colony.nextCampaign = Math.round((first + 70 * nextFloat(s)) * rate);
  }
  if (colony.campaign !== War.None) {
    const target = s.colonies[colony.campaignTarget - 1];
    if (!target?.alive) return endCampaign(s, t, colony);
    if (colony.campaign === War.Arming && s.tick >= colony.campaignUntil) {
      colony.campaign = War.Marching;
      colony.campaignUntil = s.tick + Math.round(k.marchSeconds * rate);
    } else if (colony.campaign === War.Marching && s.tick >= colony.campaignUntil) {
      endCampaign(s, t, colony);
    }
    return;
  }
  if (s.tick < colony.nextCampaign) return;
  // Already caught up in a coalition: this one waits.
  const c = s.coalition;
  if (c && c.members.includes(colony.id)) {
    colony.nextCampaign = s.tick + 30 * rate;
    return;
  }
  const target = pickTarget(s, t, colony);
  if (target === 0) {
    colony.nextCampaign = s.tick + 30 * rate;
    return;
  }
  const until = s.tick + Math.round(k.armSeconds * rate);
  begin(s, t, colony, target, until);
  // Sometimes a second rival, at peace and nearest the target, joins in.
  if (nextFloat(s) < (k.joinChance[s.aiLevel] ?? 0)) {
    const [x, y] = centre(s, s.colonies[target - 1]);
    const partner = s.colonies
      .filter((m) => m.alive && m.id !== colony.id && m.id !== target && s.bots.includes(m.id) && m.campaign === War.None && !(c && c.members.includes(m.id)))
      .sort((a, b) => dist(s, x, y, ...centre(s, a)) - dist(s, x, y, ...centre(s, b)))[0];
    if (partner) {
      begin(s, t, partner, target, until);
      // It counts as the partner's campaign too.
      partner.nextCampaign = Math.max(partner.nextCampaign, s.tick);
    }
  }
}

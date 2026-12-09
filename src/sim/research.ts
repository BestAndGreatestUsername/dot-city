// The research draft (D17, D18, D19).
//
// Science accumulates. Each time it passes a threshold the colony banks one draw; thresholds
// rise with every draw. A draw offers two options and the colony takes one. Almost always they
// are new buildings; rarely one is a modifier that touches a whole category (all units, all
// towers, all gold...). For the player the game pauses until the choice is made (see main.ts).
// An offer can be re-rolled for gold (D18). The pool is data: src/data/research.json.

import researchJson from '../data/research.json';
import { ECONOMY, GROWTH, isWall, kindOfKey, SCIENCE } from './catalog';
import { nextFloat } from './rng';
import { cellAt, step } from './topo';
import { Kind, Terrain, type Colony, type GameState, type Mods, type SimEvent, type Tuning } from './types';

/** A new building, or (rarely) a modifier that touches a whole category. */
export type ResearchKind = 'building' | 'modifier';

export interface ResearchOption {
  id: string;
  tier: number;
  kind: ResearchKind;
  name: string;
  text: string;
  effects: Array<{ mod: string; mul?: number; add?: number }>;
  /** Catalog key of the building this unlocks. */
  unlock?: string;
  /** The age (1 Medieval, 2 Gunpowder, 3 Industrial, 4 Modern) from which it can be discovered. */
  age?: number;
  /** Never offered: granted by the game itself (Anti-Air, once anyone flies). */
  auto?: boolean;
  /** How often it turns up against an ordinary option (default 1): the Nuke is rare, Anti-Air common. */
  weight?: number;
  /** Only offered once someone, anywhere, has aircraft. */
  needsAir?: boolean;
  /** Only offered to a colony with water near its tower. */
  needsWater?: boolean;
}

export const RESEARCH: ResearchOption[] = researchJson as ResearchOption[];
const BY_ID = new Map(RESEARCH.map((o) => [o.id, o]));

export function researchOption(id: string): ResearchOption {
  return BY_ID.get(id) as ResearchOption;
}

/** Science needed for the next draw. */
export function nextThreshold(t: Tuning, colony: Colony): number {
  // Printing Presses make every discovery cheaper, up to a cap.
  const press = t.unlockables.press;
  const discount = press ? Math.min(press.cap ?? 0, (press.discount ?? 0) * colony.counts[Kind.PrintingPress]) : 0;
  let cost = t.research.baseCost * Math.pow(t.research.costGrowth, colony.drawsEarned);
  // Near the soft cap the price stops climbing so fast: each discovery past it costs only a little more.
  const cap = t.research.softCap;
  if (cap && cost > cap) cost = cap * Math.pow(cost / cap, t.research.softCapPower ?? 0.25);
  return Math.round(cost * (1 - discount));
}

export function openTier(t: Tuning, colony: Colony): number {
  if (colony.picks.length >= t.research.tier3Picks) return 3;
  if (colony.picks.length >= t.research.tier2Picks) return 2;
  return 1;
}

/**
 * The age a colony has reached with this many discoveries: 1 Medieval, 2 Gunpowder,
 * 3 Industrial, 4 Modern. Each colony moves through the ages at its own pace.
 */
export function ageFor(t: Tuning, discoveries: number): number {
  let age = 1;
  t.ages.forEach((a, i) => {
    if (discoveries >= a.discoveries) age = i + 1;
  });
  return age;
}

/**
 * Options not yet taken, from the open tiers and the ages reached so far. (Without a state, as
 * in some tests, every age counts as open.)
 */
export function offerPool(t: Tuning, colony: Colony, s?: GameState): ResearchOption[] {
  const tier = openTier(t, colony);
  const age = s ? colony.age : 99;
  const wet = s ? coastal(s, colony) : true;
  // Deep into a long game, rivals can turn up game enders whatever age they have reached.
  const late = s && s.bots.includes(colony.id) && endgame(s, t) > 0;
  return RESEARCH.filter(
    (o) =>
      !o.auto &&
      (!o.needsAir || (s?.airborne ?? false) || (late && GAME_ENDERS.includes(o.id))) &&
      (!o.needsWater || wet) &&
      o.tier <= tier &&
      ((o.age ?? 1) <= age || (late && GAME_ENDERS.includes(o.id))) &&
      !colony.picks.includes(o.id),
  );
}

/** Discoveries that end games: silos, nukes, the premium monsters, aircraft and the like. */
export const GAME_ENDERS = ['silo', 'nuke', 'ion', 'stormspire', 'earthshaker', 'titans', 'dragons', 'skydock', 'dreadnoughts', 'airfield', 'helipad', 'dronebay', 'mechs', 'tankworks'];

/**
 * How far into the endgame a long game is: 0 until endgameSeconds (an hour), then climbing by
 * one every endgameRampSeconds up to endgameMax. Rivals reach for game enders more and more.
 */
export function endgame(s: GameState, t: Tuning): number {
  const late = s.tick / t.tickRate - (t.ai.endgameSeconds ?? 3600);
  return late <= 0 ? 0 : Math.min(t.ai.endgameMax ?? 3, late / (t.ai.endgameRampSeconds ?? 1200));
}

/** Is there a fair amount of water (12 squares or more) within 10 squares of this colony's tower? */
export function coastal(s: GameState, colony: Colony): boolean {
  const w = s.width;
  const tx = colony.tower % w;
  const ty = (colony.tower / w) | 0;
  let water = 0;
  for (let dy = -10; dy <= 11; dy++) {
    for (let dx = -10; dx <= 11; dx++) {
      const c = cellAt(s, tx + dx, ty + dy);
      if (c >= 0 && s.terrain[c] === Terrain.Water && ++water >= 12) return true;
    }
  }
  return false;
}

/** Options that add income: money and science buildings, and the modifiers that raise gold or science. */
export function isIncomeOption(option: ResearchOption): boolean {
  if (option.unlock) {
    const kind = kindOfKey(option.unlock);
    return kind !== undefined && (ECONOMY.includes(kind) || SCIENCE.includes(kind) || GROWTH.includes(kind));
  }
  return option.effects.some((e) => e.mod === 'gold' || e.mod === 'science');
}

/** How likely an option is to be drawn, against 1 for an ordinary one. Income is rarer. */
export function optionWeight(t: Tuning, option: ResearchOption): number {
  const rare = option.weight ?? 1;
  if (!isIncomeOption(option)) return rare;
  return rare * (option.kind === 'modifier' ? t.research.incomeModifierWeight : t.research.incomeWeight);
}

/** A rare card: weighted below an ordinary one (premium wonders and monsters, the nuke). */
export function isRare(option: ResearchOption): boolean {
  return (option.weight ?? 1) < 1;
}

/** Never two rare cards in one offer: once one is drawn, the other rare ones leave the pool. */
function oneRare(from: ResearchOption[], drawn: ResearchOption): ResearchOption {
  if (isRare(drawn)) for (let i = from.length - 1; i >= 0; i--) if (isRare(from[i])) from.splice(i, 1);
  return drawn;
}

/** Draw one option, by weight, and take it out of the list. Late on, a rival draws game enders far more often. */
function drawWeighted(s: GameState, t: Tuning, from: ResearchOption[], boost = 0): ResearchOption {
  const weight = (o: ResearchOption) => optionWeight(t, o) * (boost > 0 && GAME_ENDERS.includes(o.id) ? Math.max(1, 1 / (o.weight ?? 1)) * (1 + 4 * boost) : 1);
  let total = 0;
  for (const o of from) total += weight(o);
  let roll = nextFloat(s) * total;
  let i = 0;
  for (; i < from.length - 1; i++) {
    roll -= weight(from[i]);
    if (roll < 0) break;
  }
  return from.splice(i, 1)[0];
}

/**
 * `offerSize` different options. Each slot is a new building, except that with a small chance
 * (`modifierChance`) it is a general modifier instead. Buildings and modifiers that add gold or
 * science come up less often than the rest. Once every building is unlocked, only modifiers
 * are left.
 */
export function rollOffer(s: GameState, t: Tuning, colony: Colony, reroll = false): string[] {
  const offer = drawOffer(s, t, colony);
  // Boxed in: one of the options is always Restart Expansion (never on a re-roll).
  if (!reroll && !offer.includes(RESTART) && boxedIn(s, colony)) {
    if (offer.length > 0) offer[0] = RESTART;
    else offer.push(RESTART);
  }
  return offer;
}

/** Granted by the game, never drawn: offered whenever a colony cannot grow any more. */
export const RESTART = 'restart';

/**
 * A colony square that could grow if it were a house: joined to its tower, with grass or forest
 * straight beside it (up, down, left or right) that is open or rubble about to clear, and not by
 * a barbarian camp. The same rules as growth itself.
 */
function opensOut(s: GameState, c: number): boolean {
  if (s.cutOff[c]) return false;
  for (let d = 0; d < 4; d++) {
    const n = step(s, c, d);
    if (n < 0 || (s.kind[n] !== Kind.Empty && s.kind[n] !== Kind.Rubble) || s.campZone[n] !== 0) continue;
    if (s.terrain[n] === Terrain.Grass || s.terrain[n] === Terrain.Forest) return true;
  }
  return false;
}

/** The colony's buildings on its outer edge: the ones beside open land. */
export function outerBuildings(s: GameState, colony: Colony): number[] {
  const out: number[] = [];
  for (let c = 0; c < s.kind.length; c++) {
    if (s.owner[c] !== colony.id || s.kind[c] === Kind.House || s.kind[c] === Kind.Tower) continue;
    if (opensOut(s, c)) out.push(c);
  }
  return out;
}

/** No house can grow any more, but buildings on the edge stand beside open land. */
export function boxedIn(s: GameState, colony: Colony): boolean {
  if (colony.edge.some((c) => !s.cutOff[c])) return false;
  return outerBuildings(s, colony).length > 0;
}

function drawOffer(s: GameState, t: Tuning, colony: Colony): string[] {
  // An age breakthrough offers only the new age's buildings (while any are left to take).
  if (colony.ageOffer > 0) {
    // Rare cards (premium wonders, the nuke) stay out of it: a breakthrough draws from a small pool,
    // where their low weight would hardly count.
    const age = offerPool(t, colony, s).filter((o) => o.kind === 'building' && (o.age ?? 1) === colony.ageOffer);
    const plain = age.filter((o) => !isRare(o));
    const fresh = plain.length > 0 ? plain : age;
    colony.ageOffer = 0;
    const offer: string[] = [];
    while (offer.length < t.research.offerSize && fresh.length > 0) offer.push(oneRare(fresh, drawWeighted(s, t, fresh)).id);
    if (offer.length > 0) return offer;
  }
  const pool = offerPool(t, colony, s);
  const buildings = pool.filter((o) => o.kind === 'building');
  const modifiers = pool.filter((o) => o.kind === 'modifier');
  const boost = s.bots.includes(colony.id) ? endgame(s, t) : 0;
  const offer: string[] = [];
  while (offer.length < t.research.offerSize && buildings.length + modifiers.length > 0) {
    const rare = modifiers.length > 0 && (buildings.length === 0 || nextFloat(s) < t.research.modifierChance);
    const from = rare ? modifiers : buildings;
    offer.push(oneRare(from, drawWeighted(s, t, from, boost)).id);
  }
  return offer;
}

/** What the next re-roll costs: 10% more for each one since the last discovery taken. */
export function rerollCost(t: Tuning, colony: Colony): number {
  return Math.round(t.research.rerollCost * Math.pow(1.1, colony.rerolls ?? 0));
}

/** Take one option from the current offer. */
export function applyChoice(s: GameState, t: Tuning, colony: Colony, index: number, events: SimEvent[]): boolean {
  if (!colony.offer || index < 0 || index > colony.offer.length) return false;
  // A choice made: re-rolls are back to their usual price.
  colony.rerolls = 0;
  // The choice after the last option: no discovery, but a faster-growing city instead. It still
  // counts towards the next age, like a discovery.
  if (index === colony.offer.length) {
    colony.mods.growth += t.research.growthChoice;
    colony.boosts++;
    colony.pendingDraws--;
    colony.offer = null;
    advanceAge(t, colony, events);
    return true;
  }
  const option = researchOption(colony.offer[index]);
  const mods = colony.mods as unknown as Record<string, number>;
  for (const e of option.effects) {
    if (e.mul !== undefined) mods[e.mod] *= e.mul;
    if (e.add !== undefined) mods[e.mod] += e.add;
    // D3: upgrades apply in place. What already stands is strengthened with the rule.
    if (e.mul !== undefined && e.mod === 'towerHealth') colony.towerHp *= e.mul;
    if (e.mul !== undefined && e.mod === 'structureHealth') {
      for (let c = 0; c < s.kind.length; c++) {
        if (s.owner[c] === colony.id && s.kind[c] !== Kind.House && s.kind[c] !== Kind.Tower) s.hp[c] *= e.mul;
      }
    }
    if (e.mul !== undefined && e.mod === 'wallHealth') {
      for (let c = 0; c < s.kind.length; c++) {
        if (s.owner[c] === colony.id && isWall(s.kind[c])) s.hp[c] *= e.mul;
      }
    }
  }
  if (option.unlock) {
    const kind = kindOfKey(option.unlock);
    if (kind && !colony.unlocked.includes(kind)) colony.unlocked.push(kind);
  }
  colony.picks.push(option.id);
  colony.pendingDraws--;
  colony.offer = null;
  events.push({ type: 'research', owner: colony.id, id: option.id });
  advanceAge(t, colony, events);
  return true;
}

/**
 * Enough choices (discoveries, and growth taken instead of one) open the next age. Nothing comes
 * free with it: the next discovery you earn offers the new age's buildings.
 */
function advanceAge(t: Tuning, colony: Colony, events: SimEvent[]): void {
  const age = ageFor(t, colony.picks.length + colony.boosts);
  if (age > colony.age) {
    colony.age = age;
    colony.ageOffer = age;
    events.push({ type: 'age', owner: colony.id, age });
  }
}

/** Bank draws as science passes thresholds, and lay out an offer whenever one is owed. */
export function stepResearch(s: GameState, t: Tuning): void {
  for (const colony of s.colonies) {
    if (!colony.alive) continue;
    let need = nextThreshold(t, colony);
    while (colony.science >= need) {
      colony.science -= need;
      colony.drawsEarned++;
      colony.pendingDraws++;
      need = nextThreshold(t, colony);
    }
    if (colony.pendingDraws > 0 && !colony.offer) {
      const offer = rollOffer(s, t, colony);
      if (offer.length > 0) colony.offer = offer;
      else colony.pendingDraws = 0;
    }
  }
}

export function defaultMods(): Mods {
  return {
    unitSpeed: 1,
    unitDamage: 1,
    unitHealth: 1,
    spawnTime: 1,
    armySize: 0,
    siege: 1,
    roads: 0,
    towerRange: 0,
    towerDamage: 1,
    towerReload: 1,
    structureHealth: 1,
    towerHealth: 1,
    gold: 1,
    science: 1,
    buildTime: 1,
    growth: 1,
    cost: 1,
    houseGold: 1,
    regen: 1,
    unitRegen: 0,
    wallHealth: 1,
    stealth: 0,
  };
}

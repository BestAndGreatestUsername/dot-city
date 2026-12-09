// The simulation's two entry points: apply a command, advance one tick.
// The player and the AI both act only through commands, under the same rules and prices.

import { aiCommands } from './ai';
import { stepCamps, takeChampion } from './camps';
import { stepDisasters } from './disasters';
import { stepCoalition } from './coalition';
import { buildingTuning, costOf, stepEconomy } from './economy';
import { buildSecondsFor, isLocked, SHORE } from './catalog';
import { stepWharves, touchesWater } from './sea';
import { stepGrowth } from './growth';
import { startHaul, stepHauls } from './hauls';
import { isMilitary, maxHealthAt, revertToHouses, stepStructures } from './health';
import { refreshLinks } from './link';
import { stepRegen } from './health';
import { applyChoice, outerBuildings, RESTART, rerollCost, rollOffer, stepResearch } from './research';
import { refreshNav } from './nav';
import { addPending, ownFarmNeighbours, refreshAround } from './state';
import { Kind, type Command, type GameState, type SimEvent, type Tuning } from './types';
import { stepMode } from './modes';
import { stepDefences } from './towers';
import { removeDeadUnits, stepProduction, stepUnits } from './units';

/** Whether this colony may convert this cell at all (ignoring price): only its own houses. */
export function canConvert(s: GameState, owner: number, cell: number): boolean {
  return cell >= 0 && cell < s.kind.length && s.owner[cell] === owner && s.kind[cell] === Kind.House;
}

/** Whether this house may become this building: yards and Wharves must also touch water. */
export function canConvertTo(s: GameState, owner: number, cell: number, to: number): boolean {
  return canConvert(s, owner, cell) && (!SHORE.includes(to) || touchesWater(s, cell));
}

/** Returns true if the command was legal, affordable, and changed the state. */
export function applyCommand(s: GameState, t: Tuning, cmd: Command, events: SimEvent[]): boolean {
  const colony = s.colonies[cmd.owner - 1];
  if (!colony || !colony.alive) return false;

  if (cmd.type === 'convert') {
    if (!buildingTuning(t, cmd.to) || !canConvertTo(s, cmd.owner, cmd.cell, cmd.to)) return false;
    // Buildings that research unlocks cannot be built before they are unlocked.
    if (isLocked(colony, cmd.to)) return false;
    // A wonder is one of a kind: one per city.
    if (cmd.to === Kind.Colossus && colony.counts[cmd.to] > 0) return false;
    const cost = costOf(s, t, cmd.owner, cmd.to);
    if (colony.gold < cost) return false;
    colony.gold -= cost;

    // A new farm links up with every farm beside it: one link for itself, one for the neighbour.
    if (cmd.to === Kind.Farm) colony.farmLinks += 2 * ownFarmNeighbours(s, cmd.cell, cmd.owner);

    // Conversion is instant and permanent (D3): the square stops being a growth source.
    s.kind[cmd.cell] = cmd.to;
    colony.houses--;
    colony.buildings++;
    colony.counts[cmd.to]++;

    // D9: the building appears at once but starts weak and does nothing until it is finished.
    s.hp[cmd.cell] = maxHealthAt(s, t, cmd.cell) * t.combat.buildStartHealth;
    s.readyTick[cmd.cell] = s.tick + Math.round(buildSecondsFor(t, cmd.to) * t.tickRate * colony.mods.buildTime);
    // What a cut-off district contains has changed.
    if (colony.dormant.cells > 0) colony.linkDirty = true;
    s.timer[cmd.cell] = 0;
    s.lock[cmd.cell] = 0;
    s.heat[cmd.cell] = 0;
    addPending(s, cmd.cell);
    if (isMilitary(cmd.to)) s.military.push(cmd.cell);

    refreshAround(s, cmd.cell);
    s.navDirty = true;
    events.push({ type: 'convert', cell: cmd.cell, owner: cmd.owner, to: cmd.to });
    return true;
  }

  if (cmd.type === 'order') {
    // D12: one order for the whole colony. 0 = Hold, otherwise attack that colony.
    if (cmd.target !== 0) {
      const target = s.colonies[cmd.target - 1];
      if (!target || !target.alive || target.id === colony.id) return false;
    }
    // (Hold also calls off a raid on a barbarian camp.)
    if (colony.order === cmd.target && !(cmd.target === 0 && colony.campOrder > 0)) return false;
    colony.order = cmd.target;
    colony.campOrder = 0;
    colony.orderTick = s.tick;
    // A new order takes the place of a haul: no more hands go to the rope (crews on it carry on).
    if (!s.bots.includes(colony.id)) colony.haul = 0;
    if (cmd.target === 0) colony.launchStrength = 0;
    events.push({ type: 'order', owner: colony.id, target: cmd.target });
    // Units should react at once, not at the next scheduled path refresh.
    s.navDirty = true;
    s.navTick = -1000000;
    return true;
  }

  if (cmd.type === 'research') {
    const picked = colony.offer?.[cmd.choice];
    if (!applyChoice(s, t, colony, cmd.choice, events)) return false;
    // Restart Expansion: the buildings on the outer edge turn back into houses.
    if (picked === RESTART) revertToHouses(s, t, colony, outerBuildings(s, colony), events);
    // More draws banked: lay out the next offer at once, so choosing works while paused too.
    if (colony.pendingDraws > 0) {
      const offer = rollOffer(s, t, colony);
      if (offer.length > 0) colony.offer = offer;
      else colony.pendingDraws = 0;
    }
    return true;
  }

  if (cmd.type === 'raid') {
    // Send the whole army against a barbarian camp (the colony stops any attack on a rival).
    if (cmd.camp !== 0) {
      const camp = s.camps[cmd.camp - 1];
      if (!camp || !camp.alive) return false;
    }
    if (colony.campOrder === cmd.camp && colony.order === 0) return false;
    colony.campOrder = cmd.camp;
    colony.order = 0;
    colony.orderTick = s.tick;
    if (!s.bots.includes(colony.id)) colony.haul = 0;
    events.push({ type: 'order', owner: colony.id, target: 0 });
    s.navDirty = true;
    s.navTick = -1000000;
    return true;
  }

  if (cmd.type === 'champion') return takeChampion(s, t, colony, cmd.choice, events);
  // (The player's haul is an order of its own; a rival hauls with whatever its army is not using.)
  if (cmd.type === 'haul') return startHaul(s, colony.id, cmd.cell, events, !s.bots.includes(colony.id));

  if (cmd.type === 'reroll') {
    // D18: pay gold for a fresh set of options.
    const price = rerollCost(t, colony);
    if (!colony.offer || colony.gold < price) return false;
    colony.gold -= price;
    colony.rerolls = (colony.rerolls ?? 0) + 1;
    colony.offer = rollOffer(s, t, colony, true);
    return true;
  }
  return false;
}

/** Advance the world by exactly one fixed tick. */
export function step(s: GameState, t: Tuning, events: SimEvent[]): void {
  // The first Airfield or Helipad anywhere: from now on Anti-Air can turn up in research, and often.
  if (!s.airborne) {
    const flier = s.colonies.find((c) => c.alive && (c.counts[Kind.Airfield] > 0 || c.counts[Kind.Helipad] > 0 || c.counts[Kind.DroneBay] > 0 || c.counts[Kind.DragonRoost] > 0 || c.counts[Kind.SkyDock] > 0));
    if (flier) {
      s.airborne = true;
      events.push({ type: 'airborne', owner: flier.id });
    }
  }
  stepRegen(s, t);
  if (s.bots.length > 0) for (const cmd of aiCommands(s, t)) applyCommand(s, t, cmd, events);
  refreshLinks(s);
  stepGrowth(s, t, events);
  stepEconomy(s, t);
  stepResearch(s, t);
  stepStructures(s, t, events);
  stepProduction(s, t);
  stepWharves(s, t);
  stepCamps(s, t, events);
  refreshNav(s, t);
  stepUnits(s, t, events);
  stepHauls(s, t, events);
  stepDefences(s, t, events);
  stepDisasters(s, t, events);
  stepCoalition(s, t, events);
  removeDeadUnits(s, events, t);
  stepMode(s, t, events);
  s.tick++;
}

// The AI that runs rival colonies: what to build and research, and when and whom to attack.
//
// It plays by exactly the same rules and prices as the player and acts only through commands.
// Every few seconds it works out which part of its colony is furthest behind, picks the kind
// of building for it from what it has unlocked, and scores its own houses to find the best
// square:
//   - farms go in the interior and next to other farms, so they form blocks;
//   - mines and observatories go by mountains, fisheries by water, markets among houses;
//   - attacking towers go where they cover the most undefended squares, spaced apart,
//     in a mix of every kind it has unlocked;
//   - bell towers go among its towers, shrines among its buildings;
//   - army buildings go inside the defended area, on the side facing the nearest enemy,
//     in a mix of every kind it has unlocked;
//   - walls (bastions once it has them) close a ring around the Center Tower;
//   - science buildings go deep inside, near the tower; libraries cluster.
// It never converts so much that the colony stops earning: a set share stays houses.
//
// Each rival follows a playstyle (its doctrine): Fortress, Raiders, Siege, Horde or Merchant.
// The doctrine steers which research it goes for, which towers and army buildings it favours,
// how much it spends on each part of the colony, and when it attacks. Every style is a valid
// way to win; none is a step on a ladder.
//
// Its army gathers on Hold and attacks once it is ready, or sooner if it badly outnumbers the
// target. It prefers the leading colony, close and weakly defended colonies, colonies whose army
// is away, and whoever attacked it. It presses on against a tower that is about to fall, and
// falls back to regroup when beaten or when home is threatened. Under attack it builds its new
// towers on the side the enemy is coming from.

import { ATTACKING, ECONOMY, isAttacking, isLocked, isWall, PRODUCERS, PRODUCES, SCIENCE, SHORE, towerRange, unitTuning, unlockTuning } from './catalog';
import { buildingTuning, buildingYield, canAfford, costOf, terrainAround, terrainWithin } from './economy';
import { towerMaxHealth } from './health';
import { endgame, GAME_ENDERS, researchOption } from './research';
import { nextFloat, nextInt } from './rng';
import { colonySize, isGrowable, ownFarmNeighbours } from './state';
import { inCoalition, massing } from './coalition';
import { endCampaign, stepCampaign, War } from './campaign';
import { campCentre, campStrength } from './camps';
import { touchesWater } from './sea';
import { cellAt, deltaX, deltaY, dist, step } from './topo';
import { Kind, Terrain, TOWER_SIZE, UnitType, type Colony, type Command, type GameState, type Tuning } from './types';

/** Squares in the ring that walls in a 2x2 tower at distance 2. */
const KEEP_RING_CELLS = 20;

/** How the AI spreads its towers over the kinds it has unlocked. */
const DEFENCE_MIX: Record<number, number> = {
  [Kind.Crossbow]: 1,
  [Kind.Ballista]: 0.7,
  [Kind.Flame]: 0.6,
  [Kind.Frost]: 0.5,
  [Kind.Lightning]: 0.7,
  [Kind.Cannon]: 0.6,
  [Kind.Obelisk]: 0.5,
  [Kind.MachineGun]: 0.8,
  [Kind.Teleport]: 0.4,
  [Kind.Marksman]: 0.6,
  [Kind.Railgun]: 0.6,
  [Kind.IonCannon]: 0.2,
  [Kind.StormSpire]: 0.2,
  [Kind.Earthshaker]: 0.15,
  [Kind.Watchtower]: 0.7,
  [Kind.Mortar]: 0.6,
  [Kind.Tesla]: 0.6,
  [Kind.Napalm]: 0.5,
  [Kind.Bunker]: 0.7,
  [Kind.SAM]: 0.5,
  [Kind.EMP]: 0.3,
  [Kind.Laser]: 0.6,
  [Kind.Volley]: 0.7,
  [Kind.DreadTotem]: 0.3,
};

/** Buildings that end games: a rival past the hour mark keeps adding them. */
const ENDER_KINDS: number[] = [Kind.NukeSilo, Kind.MissileSilo, Kind.IonCannon, Kind.StormSpire, Kind.Earthshaker, Kind.TitanVault, Kind.DragonRoost, Kind.SkyDock, Kind.PhoenixNest, Kind.DreadnoughtWorks, Kind.Airfield, Kind.Helipad, Kind.MechBay];

/** How the AI spreads its army over the buildings it has unlocked. */
const ARMY_MIX: Record<number, number> = {
  [Kind.Camp]: 1,
  [Kind.Barracks]: 1,
  [Kind.Kennel]: 0.6,
  [Kind.Archery]: 0.8,
  [Kind.SpearHall]: 0.7,
  [Kind.Stable]: 0.7,
  [Kind.Workshop]: 0.5,
  [Kind.Monastery]: 0.35,
  [Kind.PowderHouse]: 0.4,
  [Kind.GiantLair]: 0.3,
  [Kind.BannerHall]: 0.3,
  [Kind.MusketRange]: 0.8,
  [Kind.ArtilleryWorks]: 0.5,
  [Kind.TankFactory]: 0.7,
  [Kind.Airfield]: 0.4,
  [Kind.RamWorks]: 0.5,
  [Kind.Arcanum]: 0.6,
  [Kind.Guild]: 0.5,
  [Kind.Helipad]: 0.4,
  [Kind.DroneBay]: 0.5,
  [Kind.RocketRange]: 0.7,
  [Kind.FlameCorps]: 0.5,
  [Kind.SniperSchool]: 0.5,
  [Kind.EngineerCorps]: 0.35,
  [Kind.GolemForge]: 0.4,
  [Kind.ElephantPen]: 0.5,
  [Kind.Armory]: 0.5,
  [Kind.MechBay]: 0.5,
  [Kind.TitanVault]: 0.25,
  [Kind.DragonRoost]: 0.25,
  [Kind.SkyDock]: 0.25,
  [Kind.PhoenixNest]: 0.25,
  [Kind.DreadnoughtWorks]: 0.25,
  [Kind.Dock]: 0.5,
  [Kind.Lodge]: 0.6,
  [Kind.Shipyard]: 0.5,
  [Kind.DryDock]: 0.25,
};

const ECONOMY_MIX: Record<number, number> = {
  [Kind.Wharf]: 0.7,
  [Kind.Mine]: 1,
  [Kind.Market]: 0.7,
  [Kind.Bank]: 0.3,
  [Kind.Granary]: 0.6,
  [Kind.Exchange]: 0.4,
  [Kind.TradingPost]: 0.7,
  [Kind.OilDerrick]: 0.6,
  [Kind.Mall]: 0.6,
  [Kind.Harbor]: 0.8,
  [Kind.Colossus]: 0.3,
};
const SCIENCE_MIX: Record<number, number> = {
  [Kind.Library]: 1,
  [Kind.Observatory]: 0.6,
  [Kind.Academy]: 0.3,
  [Kind.GreatLibrary]: 0.15,
  [Kind.PrintingPress]: 0.6,
  [Kind.Alchemist]: 0.4,
  [Kind.University]: 0.7,
  [Kind.SpyDen]: 0.5,
  [Kind.DataCenter]: 0.4,
  [Kind.Archive]: 0.5,
};

export type WallStyle = 'keep' | 'rings' | 'border' | 'maze' | 'nests' | 'none';

/** An AI playstyle. */
export interface Doctrine {
  name: string;
  /** Research ids it goes for, and how much it wants each (others count 1). */
  research: Record<string, number>;
  /** Multipliers on the army and tower mixes, by Kind. */
  army: Record<number, number>;
  defence: Record<number, number>;
  /** Multipliers on how many towers, army buildings and money buildings it wants. */
  defenceScale: number;
  armyScale: number;
  economyScale: number;
  /** Seconds before its first attack, and how full its army must be before it sets out. */
  attackAfter: number;
  readyShare: number;
  /** Multipliers on how many farms and how much science (research and science buildings) it wants. */
  farmScale?: number;
  scienceScale?: number;
  /** Multiplier on how keen it is to build walls (0: never builds walls). */
  wallScale?: number;
  /**
   * How it uses walls:
   *   keep    a ring hugging the Center Tower (the default)
   *   rings   that ring and a second, wider one: a citadel
   *   border  a palisade along the edge of the city facing its enemies
   *   maze    broken diagonal walls across the approaches, to funnel attackers past its towers
   *   nests   every tower wrapped in its own little wall
   *   none    no walls at all
   */
  walls?: WallStyle;
  /** Share of its squares it keeps as houses (default: the AI's usual minimum). */
  keepHouses?: number;
  /** Packs its towers together in one great battery facing the enemy, instead of spreading them. */
  cluster?: boolean;
}

export const DOCTRINES: Doctrine[] = [
  {
    // Turtles behind towers and bastions, then rolls forward with shields, archers and catapults.
    name: 'Fortress',
    research: { ballista: 3, frost: 3, cannon: 3, bell: 3, bastion: 3, lightning: 2, obelisk: 2, shrine: 2, barracks: 2, archery: 2, workshop: 2, masonry: 3, engineering: 3, clockwork: 3, artillery: 3, citadel: 3, thorns: 3, mgnest: 3, aa: 3, musket: 2, marksman: 3, railgun: 3, radar: 3, hex: 2, teleport: 3, concrete: 3, lodge: 3, ballistics: 3, satellites: 3, phalanx: 2 },
    army: { [Kind.Barracks]: 3, [Kind.Archery]: 3, [Kind.Workshop]: 2 },
    defence: { [Kind.Ballista]: 2, [Kind.Cannon]: 2, [Kind.Frost]: 1.5, [Kind.Flame]: 1.5, [Kind.Marksman]: 2, [Kind.Railgun]: 2 },
    defenceScale: 2.4,
    armyScale: 0.9,
    economyScale: 1,
    attackAfter: 360,
    readyShare: 0.85,
    walls: 'rings',
  },
  {
    // Fast and early: hounds loot the houses, knights ride down whoever defends them.
    name: 'Raiders',
    research: { kennel: 3, stable: 3, archery: 2, flame: 2, bannerhall: 2, airfield: 3, tankworks: 2, march: 3, whetstones: 3, drill: 3, roads: 3, guild: 3, helipad: 3, bloodoath: 3, medicine: 2, assembly: 2 },
    army: { [Kind.Kennel]: 3, [Kind.Stable]: 3, [Kind.Archery]: 1.5, [Kind.Airfield]: 2.5, [Kind.TankFactory]: 1.5, [Kind.Guild]: 3, [Kind.Helipad]: 2.5 },
    defence: { [Kind.Flame]: 2 },
    defenceScale: 0.8,
    armyScale: 1.3,
    economyScale: 1,
    attackAfter: 200,
    readyShare: 0.7,
  },
  {
    // Breaks cities apart: spears carve lines, catapults and sappers open walls, giants crush.
    name: 'Siege',
    research: { spearhall: 3, workshop: 3, powder: 3, lair: 3, barracks: 2, cannon: 2, rams: 3, conscription: 2, chainmail: 2, artworks: 3, tankworks: 3, silo: 3, ramworks: 3, nuke: 3, totalwar: 3, standing: 2 },
    army: { [Kind.SpearHall]: 3, [Kind.Workshop]: 2.5, [Kind.PowderHouse]: 2, [Kind.GiantLair]: 2, [Kind.Barracks]: 1.5, [Kind.ArtilleryWorks]: 2.5, [Kind.TankFactory]: 2, [Kind.RamWorks]: 3 },
    defence: { [Kind.Cannon]: 2 },
    defenceScale: 1,
    armyScale: 1.2,
    economyScale: 1,
    attackAfter: 300,
    readyShare: 0.8,
  },
  {
    // A sea of warriors with monks behind them, attacking again and again.
    name: 'Horde',
    research: { barracks: 2, spearhall: 2, monastery: 3, shrine: 2, bannerhall: 3, musket: 3, factory: 3, conscription: 3, drill: 3, chainmail: 3, whetstones: 3, arcanum: 3, hex: 2, standing: 3, medicine: 3, bloodoath: 2 },
    army: { [Kind.Camp]: 3, [Kind.Barracks]: 2, [Kind.Monastery]: 1.5, [Kind.BannerHall]: 2, [Kind.MusketRange]: 2, [Kind.Arcanum]: 2.5 },
    defence: { [Kind.Lightning]: 1.5 },
    defenceScale: 0.8,
    armyScale: 1.6,
    economyScale: 0.8,
    attackAfter: 240,
    readyShare: 0.65,
  },
  {
    // Gets rich first, then buys the expensive things: giants, knights, cannons.
    name: 'Merchant',
    research: { mine: 3, wharf: 3, market: 3, bank: 3, plaza: 3, power: 3, press: 3, silo: 2, library: 2, observatory: 2, academy: 2, lair: 2, cannon: 2, stable: 2, trade: 3, golden: 3, scribes: 2, granary: 3, exchange: 3, alchemist: 2, university: 3, spyden: 2, nuke: 2, charters: 3, soil: 3, mercantilism: 3, automation: 3 },
    army: { [Kind.GiantLair]: 3, [Kind.Stable]: 2, [Kind.Workshop]: 2 },
    defence: { [Kind.Cannon]: 2, [Kind.Lightning]: 2 },
    defenceScale: 1.1,
    armyScale: 1,
    economyScale: 2.2,
    attackAfter: 480,
    readyShare: 0.9,
  },
  {
    // Buries itself in books: research buildings everywhere, discoveries come fast, few soldiers.
    name: 'Scholars',
    research: { library: 3, observatory: 3, academy: 3, press: 3, university: 3, alchemist: 3, spyden: 3, datacenter: 3, scribes: 3, enlightenment: 3, golden: 2, tesla: 2, laser: 2, emp: 2, shieldgen: 2, hex: 2, teleport: 2 },
    army: { [Kind.Arcanum]: 3, [Kind.Monastery]: 2 },
    defence: { [Kind.Tesla]: 2, [Kind.Laser]: 2, [Kind.Lightning]: 2, [Kind.EMP]: 2 },
    defenceScale: 0.9,
    armyScale: 0.7,
    economyScale: 0.8,
    attackAfter: 520,
    readyShare: 0.9,
    scienceScale: 3,
    farmScale: 0.8,
  },
  {
    // Endless fields: vast blocks of farms and granaries feed a huge but slow city.
    name: 'Breadbasket',
    research: { granary: 4, soil: 3, plaza: 3, boomtown: 3, market: 2, mall: 3, trade: 2, phalanx: 2, barracks: 2, napalm: 2, mortar: 2 },
    army: { [Kind.Barracks]: 2, [Kind.SpearHall]: 2, [Kind.Kennel]: 1.5 },
    defence: { [Kind.Mortar]: 2, [Kind.Napalm]: 2, [Kind.Watchtower]: 1.5 },
    defenceScale: 0.9,
    armyScale: 1,
    economyScale: 1.2,
    attackAfter: 420,
    readyShare: 0.85,
    farmScale: 2.4,
  },
  {
    // All army, no walls, hardly a tower: it bets everything on hitting first and hardest.
    name: 'Warlord',
    research: { stable: 3, lair: 3, rockets: 3, dronebay: 3, tankworks: 3, kennel: 2, bannerhall: 3, bloodoath: 3, whetstones: 3, totalwar: 3, drill: 3, assembly: 3, conscription: 3, march: 2 },
    army: { [Kind.Stable]: 2, [Kind.GiantLair]: 2, [Kind.RocketRange]: 2.5, [Kind.DroneBay]: 2.5, [Kind.TankFactory]: 2, [Kind.BannerHall]: 1.5 },
    defence: {},
    defenceScale: 0.2,
    armyScale: 2,
    economyScale: 1,
    attackAfter: 170,
    readyShare: 0.6,
    wallScale: 0,
    walls: 'none',
  },
  {
    // One enormous battery of guns, packed shoulder to shoulder on the side facing its enemies.
    name: 'Gunline',
    research: { mgnest: 3, cannon: 3, mortar: 3, bunker: 3, sam: 3, railgun: 3, marksman: 2, ballista: 2, bell: 3, radar: 3, power: 3, rapidfire: 3, clockwork: 3, ballistics: 3, artillery: 3, satellites: 3 },
    army: { [Kind.MusketRange]: 2, [Kind.Archery]: 2 },
    defence: { [Kind.MachineGun]: 2.5, [Kind.Cannon]: 2, [Kind.Mortar]: 2, [Kind.Bunker]: 2, [Kind.Ballista]: 1.5, [Kind.SAM]: 1.5 },
    defenceScale: 2,
    armyScale: 0.8,
    economyScale: 1,
    attackAfter: 400,
    readyShare: 0.85,
    wallScale: 0.8,
    walls: 'nests',
    cluster: true,
  },
  {
    // Ring within ring: walls hugging the tower and a second ring further out, heavy guns at the heart.
    name: 'Citadel',
    research: { bastion: 4, thorns: 3, masonry: 3, concrete: 3, lodge: 3, citadel: 4, cannon: 3, obelisk: 3, mortar: 3, ballista: 2, shieldgen: 3, workshop: 2, barracks: 2, engineers: 3, keystone: 3 },
    army: { [Kind.Barracks]: 2.5, [Kind.Workshop]: 2, [Kind.EngineerCorps]: 2 },
    defence: { [Kind.Cannon]: 2, [Kind.Obelisk]: 2, [Kind.Mortar]: 2, [Kind.Ballista]: 1.5 },
    defenceScale: 1.8,
    armyScale: 0.9,
    economyScale: 1,
    attackAfter: 560,
    readyShare: 0.9,
    walls: 'rings',
    wallScale: 1.6,
  },
  {
    // A palisade along the whole front of the city, archers and riflemen behind it.
    name: 'Palisade',
    research: { thorns: 3, bastion: 2, archery: 3, musket: 3, rockets: 2, snipers: 3, volley: 3, napalm: 2, marksman: 2, engineering: 2, drill: 2, phalanx: 2 },
    army: { [Kind.Archery]: 3, [Kind.MusketRange]: 2.5, [Kind.SniperSchool]: 2.5, [Kind.RocketRange]: 1.5 },
    defence: { [Kind.Watchtower]: 2, [Kind.Volley]: 2, [Kind.Napalm]: 1.5, [Kind.Marksman]: 1.5 },
    defenceScale: 1.2,
    armyScale: 1.1,
    economyScale: 1,
    attackAfter: 380,
    readyShare: 0.8,
    walls: 'border',
    wallScale: 1.4,
  },
  {
    // Broken walls across every approach: attackers wind through a maze lined with fire and lightning.
    name: 'Labyrinth',
    research: { flame: 3, napalm: 3, tesla: 3, frost: 3, lightning: 3, thorns: 3, bell: 2, hex: 2, teleport: 2, flamecorps: 2, clockwork: 2, keystone: 2 },
    army: { [Kind.FlameCorps]: 2, [Kind.Archery]: 1.5, [Kind.Barracks]: 1.5 },
    defence: { [Kind.Flame]: 2.5, [Kind.Napalm]: 2, [Kind.Tesla]: 2, [Kind.Frost]: 2, [Kind.Lightning]: 2 },
    defenceScale: 1.5,
    armyScale: 0.9,
    economyScale: 1,
    attackAfter: 440,
    readyShare: 0.85,
    walls: 'maze',
    wallScale: 1.4,
  },
  {
    // Never a wall: assassins, hounds, sappers and drones strike at the heart while spies steal.
    name: 'Saboteurs',
    research: { guild: 4, kennel: 3, powder: 3, dronebay: 3, spyden: 3, snipers: 2, march: 3, bloodoath: 2, roads: 2, shadows: 3, teleport: 2 },
    army: { [Kind.Guild]: 3.5, [Kind.Kennel]: 2, [Kind.PowderHouse]: 2, [Kind.DroneBay]: 2.5, [Kind.SniperSchool]: 1.5 },
    defence: { [Kind.Teleport]: 2, [Kind.Watchtower]: 1.5 },
    defenceScale: 0.7,
    armyScale: 1.4,
    economyScale: 1,
    attackAfter: 230,
    readyShare: 0.65,
    walls: 'none',
    wallScale: 0,
  },
  {
    // Rushes to the modern age: power plants, lasers, coils, force fields and data centers.
    name: 'Technocrats',
    research: { power: 4, tesla: 3, laser: 4, shieldgen: 4, emp: 3, sam: 3, datacenter: 4, dronebay: 3, tankworks: 2, factory: 2, automation: 3, university: 2, academy: 2, overclock: 3 },
    army: { [Kind.DroneBay]: 2.5, [Kind.TankFactory]: 2, [Kind.RocketRange]: 1.5, [Kind.EngineerCorps]: 1.5 },
    defence: { [Kind.Tesla]: 2.5, [Kind.Laser]: 2.5, [Kind.SAM]: 2, [Kind.EMP]: 2 },
    defenceScale: 1.2,
    armyScale: 1,
    economyScale: 1.2,
    attackAfter: 480,
    readyShare: 0.85,
    scienceScale: 1.8,
    walls: 'keep',
  },
  {
    // Old magic: mages, monks, hexes, shrines and obelisks, behind thorny hedges round each tower.
    name: 'Arcanists',
    research: { arcanum: 4, monastery: 3, hex: 3, shrine: 3, obelisk: 3, frost: 3, lightning: 3, teleport: 3, thorns: 3, medicine: 3, alchemist: 2, ley: 3 },
    army: { [Kind.Arcanum]: 3, [Kind.Monastery]: 2.5, [Kind.BannerHall]: 1.5 },
    defence: { [Kind.Obelisk]: 2.5, [Kind.Lightning]: 2, [Kind.Frost]: 2, [Kind.Teleport]: 1.5 },
    defenceScale: 1.1,
    armyScale: 1.1,
    economyScale: 0.9,
    attackAfter: 400,
    readyShare: 0.8,
    scienceScale: 1.4,
    walls: 'nests',
  },
  {
    // An open, sprawling city that never stops growing: houses everywhere, plazas, and a late flood of troops.
    name: 'Sprawl',
    research: { plaza: 4, boomtown: 4, soil: 3, roads: 3, market: 3, mall: 3, tradingpost: 2, conscription: 3, standing: 3, barracks: 2, harbor: 2, frontier: 3 },
    army: { [Kind.Camp]: 2.5, [Kind.Barracks]: 2, [Kind.SpearHall]: 1.5 },
    defence: { [Kind.Watchtower]: 2, [Kind.Volley]: 1.5 },
    defenceScale: 0.8,
    armyScale: 1.1,
    economyScale: 0.8,
    attackAfter: 500,
    readyShare: 0.9,
    farmScale: 0.6,
    walls: 'none',
    wallScale: 0,
    keepHouses: 0.7,
  },
];

/**
 * A little of each colony's own character on top of its doctrine: how much more or less than
 * usual it spends on each part of its city (0.7 to 1.3), fixed for the game.
 */
function quirk(s: GameState, colony: Colony, salt: number): number {
  let h = (s.seed ^ (colony.id * 0x9e3779b1) ^ (salt * 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return 0.7 + 0.6 * (h / 4294967296);
}

/** A colony's doctrine; colonies without one (the player) get a balanced default. */
const BALANCED: Doctrine = { name: 'Balanced', research: {}, army: {}, defence: {}, defenceScale: 1, armyScale: 1, economyScale: 1, attackAfter: 300, readyShare: 0.8 };

export function doctrineOf(colony: Colony): Doctrine {
  return DOCTRINES[colony.doctrine] ?? BALANCED;
}

/** How much one unit counts when the AI weighs armies. */
const UNIT_WEIGHT: Record<number, number> = {
  [UnitType.Shield]: 3,
  [UnitType.Hound]: 1,
  [UnitType.Warrior]: 2,
  [UnitType.Archer]: 2,
  [UnitType.Spearman]: 3,
  [UnitType.Knight]: 4,
  [UnitType.Catapult]: 3,
  [UnitType.Monk]: 1,
  [UnitType.Sapper]: 2,
  [UnitType.Giant]: 10,
  [UnitType.Bearer]: 1,
  [UnitType.Musketeer]: 3,
  [UnitType.Artillery]: 4,
  [UnitType.Tank]: 8,
  [UnitType.Bomber]: 5,
  [UnitType.Ram]: 4,
  [UnitType.Mage]: 3,
  [UnitType.Assassin]: 3,
  [UnitType.Gunship]: 5,
  [UnitType.Zombie]: 1,
  [UnitType.Brute]: 6,
  [UnitType.Drone]: 2,
  [UnitType.Rocketeer]: 3,
  [UnitType.Flamer]: 3,
  [UnitType.Sniper]: 2,
  [UnitType.Engineer]: 1,
  [UnitType.Golem]: 10,
  [UnitType.Elephant]: 7,
  [UnitType.Juggernaut]: 6,
  [UnitType.Mech]: 9,
  [UnitType.Titan]: 20,
  [UnitType.Dragon]: 18,
  [UnitType.SkyFortress]: 20,
  [UnitType.Phoenix]: 16,
  [UnitType.Dreadnought]: 22,
  [UnitType.Longship]: 3,
  [UnitType.Frigate]: 6,
  [UnitType.Battleship]: 14,
  [UnitType.FishingBoat]: 0,
  [UnitType.Skeleton]: 0,
  [UnitType.BoarRider]: 3,
  [UnitType.Yeti]: 5,
  [UnitType.CamelArcher]: 2.5,
  [UnitType.BogLurker]: 4,
  [UnitType.Bear]: 6,
};

interface View {
  s: GameState;
  t: Tuning;
  colony: Colony;
  /** Tower centre. */
  tx: number;
  ty: number;
  /** Centre of the nearest living enemy tower. */
  ex: number;
  ey: number;
  houses: number[];
  /** For each square: how many of the colony's towers (finished or not, the Center Tower included) reach it. */
  covered: Uint8Array;
}

/** Distance in squares (counting diagonals as 1) from a cell to the colony's 2x2 tower. */
function ringDistance(v: View, c: number): number {
  const w = v.s.width;
  const x = c % w;
  const y = (c / w) | 0;
  const ax = v.colony.tower % w;
  const ay = (v.colony.tower / w) | 0;
  // Offsets from the tower's top-left cell, the short way round.
  const ox = deltaX(v.s, ax, x);
  const oy = deltaY(v.s, ay, y);
  const dx = ox < 0 ? -ox : ox > TOWER_SIZE - 1 ? ox - (TOWER_SIZE - 1) : 0;
  const dy = oy < 0 ? -oy : oy > TOWER_SIZE - 1 ? oy - (TOWER_SIZE - 1) : 0;
  return Math.max(dx, dy);
}

function buildView(s: GameState, t: Tuning, colony: Colony): View {
  const w = s.width;
  const tx = (colony.tower % w) + TOWER_SIZE / 2;
  const ty = ((colony.tower / w) | 0) + TOWER_SIZE / 2;

  let ex = tx;
  let ey = ty;
  let nearest = Infinity;
  for (const other of s.colonies) {
    if (other.id === colony.id || !other.alive) continue;
    const ox = (other.tower % w) + TOWER_SIZE / 2;
    const oy = ((other.tower / w) | 0) + TOWER_SIZE / 2;
    const d = dist(s, tx, ty, ox, oy);
    if (d < nearest) {
      nearest = d;
      ex = ox;
      ey = oy;
    }
  }

  const houses: number[] = [];
  const covered = new Uint8Array(s.kind.length);
  const mark = (cx: number, cy: number, range: number) => {
    const r = Math.ceil(range);
    for (let y = Math.floor(cy) - r; y <= Math.floor(cy) + r; y++) {
      for (let x = Math.floor(cx) - r; x <= Math.floor(cx) + r; x++) {
        const c = cellAt(s, x, y);
        if (c >= 0 && covered[c] < 255 && Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= range) covered[c]++;
      }
    }
  };
  mark(tx, ty, t.defence.tower.range);
  for (let c = 0; c < s.kind.length; c++) {
    if (s.owner[c] !== colony.id) continue;
    if (s.kind[c] === Kind.House) houses.push(c);
    else if (isAttacking(s.kind[c])) mark((c % w) + 0.5, ((c / w) | 0) + 0.5, towerRange(t, colony, s.kind[c]));
  }
  return { s, t, colony, tx, ty, ex, ey, houses, covered };
}

/** An interior house has no empty neighbour: converting it costs no growth. */
function isInterior(v: View, c: number): boolean {
  return v.s.edgePos[c] === -1;
}

function distance(s: GameState, c: number, x: number, y: number): number {
  const w = s.width;
  return dist(s, x, y, (c % w) + 0.5, ((c / w) | 0) + 0.5);
}

/** A deterministic sample of the colony's houses, so scoring stays cheap in a huge city. */
function sample(v: View, most: number): number[] {
  const stride = Math.max(1, Math.ceil(v.houses.length / most));
  const out: number[] = [];
  for (let i = nextInt(v.s, stride); i < v.houses.length; i += stride) out.push(v.houses[i]);
  return out;
}

function bestFarmCell(v: View): number {
  const { s, colony } = v;
  const w = s.width;
  const id = colony.id;
  let best = -1;
  let bestScore = -Infinity;
  for (const c of v.houses) {
    if (!isInterior(v, c) || ringDistance(v, c) < 3) continue;
    const x = c % w;
    const y = (c / w) | 0;
    // Farms within two squares: keeps new farms close to the block even when not touching yet.
    let near = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const n = cellAt(s, x + dx, y + dy);
        if (n < 0) continue;
        if (s.kind[n] === Kind.Farm && s.owner[n] === id) near++;
      }
    }
    // Room to keep growing the block: neighbours that are safe houses or farms already.
    let room = 0;
    for (const n of [0, 1, 2, 3].map((d) => step(s, c, d))) {
      if (n < 0 || n >= s.kind.length || s.owner[n] !== id) continue;
      if (s.kind[n] === Kind.Farm || (s.kind[n] === Kind.House && s.edgePos[n] === -1)) room++;
    }
    const score =
      10 * ownFarmNeighbours(s, c, id) + near + 0.5 * room - 0.15 * distance(s, c, v.tx, v.ty) + 0.05 * distance(s, c, v.ex, v.ey);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** An attacking tower: where it covers the most squares nothing covers yet, not crowding another tower. */
function bestDefenceCell(v: View, range: number, cluster = false): number {
  const { s, colony } = v;
  const w = s.width;
  const id = colony.id;
  const r = Math.ceil(range);
  let best = -1;
  let bestScore = -Infinity;
  // Towers spread out first: no two closer than this. Once the city is covered, they thicken
  // the defence in layers, nearest the enemy first, so a big colony keeps getting stronger.
  // A Gunline does the opposite: every gun goes into one battery, shoulder to shoulder.
  const spacing = cluster ? 0 : 1.5;
  for (const c of sample(v, 200)) {
    const x = c % w;
    const y = (c / w) | 0;
    let crowded = false;
    let cover = 0;
    let guns = 0;
    for (let dy = -r; dy <= r && !crowded; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const n = cellAt(s, x + dx, y + dy);
        if (n < 0) continue;
        if (s.owner[n] !== id) continue;
        const d = Math.hypot(dx, dy);
        if (isAttacking(s.kind[n]) && d <= spacing) {
          crowded = true;
          break;
        }
        if (isAttacking(s.kind[n]) && d <= 2.5) guns++;
        // Squares nobody covers yet count fully; each tower already covering one counts for less.
        if (d <= range) cover += 1 / (1 + 2 * v.covered[n]);
      }
    }
    if (crowded || (!cluster && cover < 1)) continue;
    const score = cluster
      ? 3 * guns - 0.6 * distance(s, c, v.ex, v.ey) - (isInterior(v, c) ? 0 : 3) - 4 * ownFarmNeighbours(s, c, id)
      : cover - 0.25 * distance(s, c, v.ex, v.ey) - (isInterior(v, c) ? 0 : 6) - 4 * ownFarmNeighbours(s, c, id);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** Bell Tower among the colony's towers; Shrine among its buildings. Never two of a kind side by side. */
function bestSupportCell(v: View, kind: number): number {
  const { s, t, colony } = v;
  const w = s.width;
  // Factories and Power Plants reach a square around them; towers by their range.
  const range = kind === Kind.Factory || kind === Kind.PowerPlant || kind === Kind.Radar || kind === Kind.ShieldGen ? (unlockTuning(t, kind)?.radius ?? 3) : towerRange(t, colony, kind);
  const r = Math.ceil(range);
  let best = -1;
  let bestScore = 1;
  for (const c of sample(v, 150)) {
    if (ringDistance(v, c) > 12) continue;
    const x = c % w;
    const y = (c / w) | 0;
    let score = 0;
    let crowded = false;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const n = cellAt(s, x + dx, y + dy);
        if (n < 0) continue;
        if (s.owner[n] !== colony.id || Math.hypot(dx, dy) > range) continue;
        const k = s.kind[n];
        if (k === kind) crowded = true;
        const serves =
          kind === Kind.Bell || kind === Kind.Radar || kind === Kind.Hex ? isAttacking(k) : kind === Kind.Factory ? PRODUCERS.includes(k) : kind === Kind.PowerPlant ? ECONOMY.includes(k) : k !== Kind.House;
        if (serves) score++;
      }
    }
    if (!crowded && score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** Army buildings: inside the defended area, as close to the enemy as that allows. */
function bestMilitaryCell(v: View): number {
  const { s, colony } = v;
  let best = -1;
  let bestScore = -Infinity;
  for (const c of v.houses) {
    if (!isInterior(v, c) || ringDistance(v, c) < 3) continue;
    const score = -0.5 * distance(s, c, v.ex, v.ey) + (v.covered[c] ? 3 : 0) - 4 * ownFarmNeighbours(s, c, colony.id);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** Yards and Wharves: a house on the shore with open water beyond it, near the tower. -1 if none. */
function bestShoreCell(v: View): number {
  const { s } = v;
  let best = -1;
  let bestScore = -Infinity;
  for (const c of sample(v, 250)) {
    if (!touchesWater(s, c)) continue;
    const water = terrainWithin(s, c, Terrain.Water, 3);
    if (water < 8) continue;
    const score = water - 0.15 * distance(s, c, v.tx, v.ty) + (v.covered[c] ? 3 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** Deep inside, near the tower: research buildings, banks and academies. */
function bestInnerCell(v: View): number {
  const { s, colony } = v;
  let best = -1;
  let bestScore = -Infinity;
  for (const c of v.houses) {
    if (!isInterior(v, c) || ringDistance(v, c) < 3) continue;
    const score = -distance(s, c, v.tx, v.ty) - 3 * ownFarmNeighbours(s, c, colony.id);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** Money and science buildings that depend on where they stand: the house where they would yield most. */
function bestYieldCell(v: View, kind: number): number {
  const { s, t, colony } = v;
  const spec = unlockTuning(t, kind);
  if (!spec) return -1;
  // Only worth it with enough of what the building feeds on around it.
  const terrain = kind === Kind.Fishery || kind === Kind.Harbor ? Terrain.Water : Terrain.Mountain;
  const needsTerrain = kind === Kind.Mine || kind === Kind.Fishery || kind === Kind.Observatory || kind === Kind.Harbor;
  const least = kind === Kind.Observatory ? 1 : 2;
  let best = -1;
  let bestScore = -Infinity;
  for (const c of sample(v, 250)) {
    if (needsTerrain) {
      if (kind === Kind.Harbor ? terrainWithin(s, c, terrain, unlockTuning(t, kind)?.radius ?? 3) < 8 : terrainAround(s, c, terrain) < least) continue;
    } else if (!isInterior(v, c) || ringDistance(v, c) < 3) {
      continue;
    }
    const y = buildingYield(s, t, c, colony.id, kind);
    const score = y.gold + 2 * y.science - 0.02 * ownFarmNeighbours(s, c, colony.id) - 0.0005 * distance(s, c, v.tx, v.ty);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  // A market among too few houses is not worth a square.
  if (kind === Kind.Market && best >= 0 && buildingYield(s, t, best, colony.id, kind).gold < (spec.per ?? 0) * 12) return -1;
  return best;
}

/** A money building only goes up if it pays for itself (house income lost included) within this many seconds. */
const PAYBACK_LIMIT = 1200;

/** What a house earns on this square, the gold a building there gives up. */
function houseIncome(v: View, c: number): number {
  const { s, t, colony } = v;
  let rich = false;
  for (let d = 0; d < 4 && !rich; d++) {
    const n = step(s, c, d);
    if (n >= 0 && (s.terrain[n] === Terrain.Mountain || s.terrain[n] === Terrain.Water)) rich = true;
  }
  return t.economy.houseGoldPerSecond * colony.mods.houseGold * colony.mods.gold * (1 + (rich ? t.economy.terrainHouseBonus : 0));
}

/**
 * Money buildings, each at the best square for it, ranked by how soon it pays back its price
 * (what it earns, less the house it replaces). Kinds that would not pay back soon enough, or at
 * all, are left out: a mine with no hills or an exchange with no trade about is a waste.
 */
function economyPicks(v: View, kinds: number[]): Array<{ kind: number; cell: number }> {
  const { s, t, colony } = v;
  const picks: Array<{ kind: number; cell: number; payback: number }> = [];
  for (const kind of kinds) {
    const cell = kind === Kind.Bank ? bestInnerCell(v) : bestYieldCell(v, kind);
    if (cell < 0) continue;
    const net = buildingYield(s, t, cell, colony.id, kind).gold - houseIncome(v, cell);
    if (net <= 0) continue;
    const payback = costOf(s, t, colony.id, kind) / net;
    if (payback <= PAYBACK_LIMIT) picks.push({ kind, cell, payback });
  }
  return picks.sort((p, q) => p.payback - q.payback);
}

/**
 * A land shaper: the house with the most of what it works on within reach (water for a
 * Causeway, mountains for a Terraformer). -1 if none has enough.
 */
function bestTerrainCell(v: View, kind: number): number {
  const { s } = v;
  const w = s.width;
  const target = kind === Kind.Causeway ? Terrain.Water : Terrain.Mountain;
  let best = -1;
  let bestScore = 5;
  for (const c of sample(v, 150)) {
    let n = 0;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const m = cellAt(s, (c % w) + dx, ((c / w) | 0) + dy);
        if (m < 0 || s.terrain[m] !== target) continue;
        if (s.kind[m] === kind) n -= 20;
        n++;
      }
    }
    if (n > bestScore) {
      bestScore = n;
      best = c;
    }
  }
  return best;
}

/** A Decoy: an edge house on the side facing the enemy, as far out as possible, not beside another decoy. */
function bestDecoyCell(v: View): number {
  const { s, colony } = v;
  let best = -1;
  let bestScore = -Infinity;
  for (const c of v.houses) {
    if (s.edgePos[c] < 0) continue;
    let crowded = false;
    for (let d = 0; d < 4; d++) {
      const n = step(s, c, d);
      if (n >= 0 && s.kind[n] === Kind.Decoy && s.owner[n] === colony.id) crowded = true;
    }
    if (crowded) continue;
    const score = -distance(s, c, v.ex, v.ey);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** Plaza: the house with the most open land within its reach, away from other plazas. */
function bestPlazaCell(v: View): number {
  const { s, t, colony } = v;
  const w = s.width;
  const r = unlockTuning(t, Kind.Plaza)?.radius ?? 3;
  let best = -1;
  let bestScore = 4; // not worth it with only a few open squares around
  for (const c of sample(v, 200)) {
    const x = c % w;
    const y = (c / w) | 0;
    let open = 0;
    let crowded = false;
    for (let dy = -r; dy <= r && !crowded; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const n = cellAt(s, x + dx, y + dy);
        if (n < 0) continue;
        if (s.kind[n] === Kind.Plaza && s.owner[n] === colony.id) {
          crowded = true;
          break;
        }
        if (isGrowable(s, n)) open++;
      }
    }
    if (crowded) continue;
    const score = open - 3 * ownFarmNeighbours(s, c, colony.id);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** The next square of the wall ring around the tower: preferably one that extends a wall already there. */
function bestWallCell(v: View, ring: number[]): number {
  const { s, colony } = v;
  let best = -1;
  let bestScore = -Infinity;
  for (const c of ring) {
    let joined = 0;
    for (const n of [0, 1, 2, 3].map((d) => step(s, c, d))) {
      if (n >= 0 && n < s.kind.length && isWall(s.kind[n]) && s.owner[n] === colony.id) joined++;
    }
    if (joined > bestScore) {
      bestScore = joined;
      best = c;
    }
  }
  return best;
}

/** How much of its city each wall style is willing to turn into wall, at most. */
const WALL_SHARE: Record<WallStyle, number> = { keep: 0.05, rings: 0.13, border: 0.12, maze: 0.1, nests: 0.1, none: 0 };

/**
 * The houses a wall style would turn into wall next:
 *   rings   the ring hugging the tower and a second ring 5 squares out
 *   border  houses on the city's edge, on the side facing the nearest enemy
 *   maze    broken diagonal lines 4 to 10 squares out, on the side facing the enemy
 *   nests   houses right beside the colony's towers
 */
function wallSpots(v: View, style: WallStyle): number[] {
  const { s, colony } = v;
  const w = s.width;
  // Which side the enemy is on: only that half of the city gets a palisade or a maze.
  const ex = deltaX(s, v.tx, v.ex);
  const ey = deltaY(s, v.ty, v.ey);
  const facing = (c: number) => deltaX(s, v.tx, (c % w) + 0.5) * ex + deltaY(s, v.ty, ((c / w) | 0) + 0.5) * ey > 0;
  switch (style) {
    case 'rings':
      return v.houses.filter((c) => {
        const d = ringDistance(v, c);
        return d === 2 || d === 5;
      });
    case 'border':
      return v.houses.filter((c) => s.edgePos[c] >= 0 && ringDistance(v, c) >= 4 && facing(c));
    case 'maze':
      return v.houses.filter((c) => {
        const d = ringDistance(v, c);
        if (d < 4 || d > 10 || !facing(c)) return false;
        const x = c % w;
        const y = (c / w) | 0;
        // Diagonal lines three squares long with gaps between: a maze, not a wall.
        return ((x - y) & 3) === 0 && ((x + y) % 8) < 6;
      });
    case 'nests': {
      const out = new Set<number>();
      for (const c of s.military) {
        if (s.owner[c] !== colony.id || !isAttacking(s.kind[c])) continue;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const n = cellAt(s, (c % w) + dx, ((c / w) | 0) + dy);
            if (n >= 0 && s.owner[n] === colony.id && s.kind[n] === Kind.House) out.add(n);
          }
        }
      }
      return [...out];
    }
    default:
      return [];
  }
}

function sumCounts(colony: Colony, kinds: number[]): number {
  let total = 0;
  for (const k of kinds) total += colony.counts[k];
  return total;
}

/** Unlocked kinds of a mix (weighted by the doctrine's taste), the one the colony is most short of first. */
function byShortage(t: Tuning, colony: Colony, mix: Record<number, number>, taste: Record<number, number> = {}, rich = 0): number[] {
  // A rich colony leans towards its most expensive (strongest) kinds: the late game is fought
  // with cannons and giants, not crossbows and warriors.
  const weight = (k: number) => mix[k] * (taste[k] ?? 1) * (1 + (rich * (buildingTuning(t, k)?.cost ?? 0)) / 40);
  return Object.keys(mix)
    .map(Number)
    .filter((k) => !isLocked(colony, k))
    .sort((a, b) => (colony.counts[a] + 1) / weight(a) - (colony.counts[b] + 1) / weight(b));
}

interface Slot {
  weight: number;
  want: number;
  have: number;
  /** Kinds to try, best first. */
  kinds: number[];
  place: (kind: number) => number;
}

/** Army buildings that crack fortified cities: catapults, sappers, giants, spearmen and shields. */
const SIEGE_KINDS = [Kind.Workshop, Kind.PowderHouse, Kind.GiantLair, Kind.SpearHall, Kind.Barracks, Kind.ArtilleryWorks, Kind.TankFactory, Kind.RamWorks];

/**
 * The doctrine's army taste, shifted towards siege when the colony it is likely to fight is
 * heavily fortified: there is no point sending warriors into fifty towers.
 */
function siegeTaste(s: GameState, t: Tuning, colony: Colony, taste: Record<number, number>): Record<number, number> {
  const target = colony.order > 0 ? s.colonies[colony.order - 1] : null;
  let towers = 0;
  if (target && target.alive) towers = sumCounts(target, ATTACKING);
  else for (const other of s.colonies) if (other.alive && other.id !== colony.id) towers = Math.max(towers, sumCounts(other, ATTACKING));
  const fortified = Math.min(3, towers / t.ai.fortifiedTowers);
  if (fortified < 1) return taste;
  const out: Record<number, number> = { ...taste };
  for (const k of SIEGE_KINDS) out[k] = (out[k] ?? 1) * (1 + fortified);
  return out;
}

function decide(s: GameState, t: Tuning, colony: Colony): Command | null {
  const a = t.ai;
  if (colony.houses < a.minHouses) return null;
  const v = buildView(s, t, colony);
  const size = colonySize(colony);
  const ring = v.houses.filter((c) => ringDistance(v, c) === 2);
  const base = doctrineOf(colony);
  // The doctrine, with this colony's own quirks on top: no two rivals build quite alike.
  const style: Doctrine = {
    ...base,
    defenceScale: base.defenceScale * quirk(s, colony, 2),
    armyScale: base.armyScale * quirk(s, colony, 3),
    economyScale: base.economyScale * quirk(s, colony, 4),
    farmScale: (base.farmScale ?? 1) * quirk(s, colony, 1),
    scienceScale: (base.scienceScale ?? 1) * quirk(s, colony, 5),
  };
  // Gold piling up is wasted: a rich colony raises its sights for towers and army buildings.
  const surplus = 1 + Math.min(2, Math.max(0, (colony.gold - 200) / 300));
  // Arming for a war campaign: army buildings come first, and more of them than usual.
  const war = colony.campaign !== War.None ? (a.campaign?.armyBoost[s.aiLevel] ?? 1.5) : 1;
  // Very late in the game every rival keeps adding army buildings, more and more of them as time
  // goes on, even once it is short of houses: the endgame is a flood of troops.
  const lateBy = s.tick / t.tickRate - (a.spamSeconds ?? 1800);
  const spam = lateBy > 0 ? Math.min(a.spamMax ?? 4, 1 + lateBy / (a.spamRampSeconds ?? 600)) : 1;

  // Enemy units near home. New towers go up on the side they are coming from.
  let threat = 0;
  let sx = 0;
  let sy = 0;
  for (const u of s.units) {
    if (u.owner !== colony.id && dist(s, v.tx, v.ty, u.x, u.y) < 14) {
      threat++;
      sx += deltaX(s, v.tx, u.x);
      sy += deltaY(s, v.ty, u.y);
    }
  }
  if (threat > 0) {
    v.ex = v.tx + sx / threat;
    v.ey = v.ty + sy / threat;
  }

  const defenceKinds = Object.keys(DEFENCE_MIX).map(Number);
  // Does any rival have aircraft (or the means to make them)?
  const enemyFlies = s.colonies.some((o) => o.alive && o.id !== colony.id && (o.counts[Kind.Airfield] > 0 || o.counts[Kind.Helipad] > 0 || o.counts[Kind.DroneBay] > 0 || o.counts[Kind.DragonRoost] > 0 || o.counts[Kind.SkyDock] > 0 || o.counts[Kind.PhoenixNest] > 0));
  const defences = sumCounts(colony, defenceKinds);
  const unlockedEconomy = ECONOMY.filter((k) => !isLocked(colony, k));
  const unlockedScience = SCIENCE.filter((k) => !isLocked(colony, k));

  // Money buildings: worked out only when the colony wants another one (it is the costly part).
  const economyWant = unlockedEconomy.length > 0 ? Math.min(14, Math.floor((size / 70) * style.economyScale)) : 0;
  const economyHave = sumCounts(colony, ECONOMY);
  const economy =
    economyWant > economyHave
      ? economyPicks(
          v,
          Object.keys(ECONOMY_MIX)
            .map(Number)
            .filter((k) => k !== Kind.Wharf && !isLocked(colony, k) && (k !== Kind.Bank || colony.counts[Kind.Bank] < 3)),
        )
      : [];
  // The Fishery (a Wharf inside) earns through its boats, not its square: it joins in when the colony has few.
  const wharf = !isLocked(colony, Kind.Wharf) && colony.counts[Kind.Wharf] < 2 ? [{ kind: Kind.Wharf, cell: -2 }] : [];
  const economyOrder = [...economy, ...wharf];

  // Deep into a long game: the game enders it has unlocked.
  const late = endgame(s, t);
  const enders = late > 0 ? ENDER_KINDS.filter((k) => !isLocked(colony, k)) : [];

  const slots: Slot[] = [
    { weight: 1, want: Math.floor(size * Math.min(0.42, a.farmShare * (style.farmScale ?? 1))), have: colony.counts[Kind.Farm], kinds: [Kind.Farm], place: () => bestFarmCell(v) },
    {
      weight: 0.9,
      // Never more than a set number of towers (a little more for a Fortress): past that, spare
      // gold goes into the army, so a rich colony attacks instead of only turtling.
      want:
        Math.min(
          Math.round(a.maxCrossbows * Math.min(1.5, style.defenceScale)),
          Math.round(Math.min(a.maxCrossbows, a.baseCrossbows + Math.floor(size / a.squaresPerCrossbow)) * style.defenceScale * surplus),
        ) + (threat > 0 ? 4 : 0),
      have: defences,
      kinds: byShortage(t, colony, DEFENCE_MIX, style.defence, surplus - 1),
      place: (k) => bestDefenceCell(v, towerRange(t, colony, k), style.cluster === true),
    },
    {
      weight: war > 1 ? 1.4 : spam > 1 ? 1.2 : 0.85,
      // Spare gold grows the army too (towers are capped above), but never past the cap, so no
      // rival drowns the map in units.
      want: Math.min(
        // A rich colony may keep more army buildings than usual.
        Math.round((a.maxBarracks + a.maxKennels) * (1 + 0.5 * (surplus - 1)) * war * spam),
        Math.round(
          Math.max(size >= 30 ? 1 : 0, Math.floor(size / a.squaresPerBarracks) + Math.floor(size / a.squaresPerKennel)) *
            style.armyScale *
            surplus *
            war *
            spam,
        ) + (war > 1 ? 2 : 0) + (spam > 1 ? 2 : 0),
      ),
      have: sumCounts(colony, PRODUCERS),
      kinds: byShortage(t, colony, ARMY_MIX, siegeTaste(s, t, colony, style.army), surplus - 1),
      place: (k) => (SHORE.includes(k) ? bestShoreCell(v) : bestMilitaryCell(v)),
    },
    {
      weight: 0.75,
      want: economyWant,
      have: economyHave,
      kinds: economyOrder.map((p) => p.kind),
      place: (k) => (k === Kind.Wharf ? bestShoreCell(v) : (economy.find((p) => p.kind === k)?.cell ?? -1)),
    },
    {
      weight: 0.55,
      want: unlockedScience.length > 0 ? Math.min(Math.round(8 * (style.scienceScale ?? 1)), Math.floor((size / 90) * (style.scienceScale ?? 1))) : 0,
      have: sumCounts(colony, SCIENCE),
      kinds: byShortage(t, colony, SCIENCE_MIX).filter((k) => k !== Kind.Academy || colony.counts[Kind.Academy] < 3),
      place: (k) => (k === Kind.Academy ? bestInnerCell(v) : bestYieldCell(v, k)),
    },
    {
      // Plazas where there is the most open land to grow into.
      weight: 0.5,
      want: isLocked(colony, Kind.Plaza) ? 0 : Math.min(4, 1 + Math.floor((size / 150) * style.economyScale)),
      have: colony.counts[Kind.Plaza],
      kinds: [Kind.Plaza],
      place: () => bestPlazaCell(v),
    },
    {
      // Anti-air only once some enemy has an airfield: then plenty of it.
      weight: 0.9,
      want: (isLocked(colony, Kind.AABattery) && isLocked(colony, Kind.SAM)) || !enemyFlies ? 0 : Math.min(8, 2 + Math.floor(size / 120)),
      have: colony.counts[Kind.AABattery] + colony.counts[Kind.SAM],
      kinds: [Kind.SAM, Kind.AABattery].filter((k) => !isLocked(colony, k)),
      place: (k) => bestDefenceCell(v, towerRange(t, colony, k)),
    },
    {
      // Land shapers: a Causeway by the water, a Terraformer
      // among the mountains. One or two of each, wherever there is work for them.
      weight: 0.45,
      want: [Kind.Causeway, Kind.Terraformer].filter((k) => !isLocked(colony, k)).length * Math.min(2, 1 + Math.floor(size / 250)),
      have: colony.counts[Kind.Causeway] + colony.counts[Kind.Terraformer],
      kinds: byShortage(t, colony, { [Kind.Causeway]: 1, [Kind.Terraformer]: 1 }),
      place: (k) => bestTerrainCell(v, k),
    },
    {
      // A Decoy or two out in front, once its enemies are coming.
      weight: 0.5,
      want: isLocked(colony, Kind.Decoy) ? 0 : Math.min(3, 1 + Math.floor(size / 200)),
      have: colony.counts[Kind.Decoy],
      kinds: [Kind.Decoy],
      place: () => bestDecoyCell(v),
    },
    {
      // A Shield Generator over the densest cluster of buildings, once there is something to guard.
      weight: 0.5,
      want: isLocked(colony, Kind.ShieldGen) ? 0 : Math.floor(colony.buildings / 25),
      have: colony.counts[Kind.ShieldGen],
      kinds: [Kind.ShieldGen],
      place: (k) => bestSupportCell(v, k),
    },
    {
      // Past the hour mark: the game enders it has, again and again, saving up for them.
      weight: late > 0 ? 0.7 + 0.25 * late : 0,
      want: late > 0 ? enders.length * (1 + Math.floor(late)) : 0,
      have: sumCounts(colony, enders),
      kinds: byShortage(t, colony, Object.fromEntries(enders.map((k) => [k, 1]))),
      place: (k) => (k === Kind.MissileSilo || k === Kind.NukeSilo ? bestInnerCell(v) : bestSupportCell(v, k)),
    },
    {
      weight: 0.6,
      want: isLocked(colony, Kind.MissileSilo) ? 0 : Math.min(3, 1 + Math.floor(size / 300)),
      have: colony.counts[Kind.MissileSilo],
      kinds: [Kind.MissileSilo],
      place: () => bestInnerCell(v),
    },
    {
      weight: 0.55,
      want: isLocked(colony, Kind.Factory) ? 0 : Math.floor(sumCounts(colony, PRODUCERS) / 6),
      have: colony.counts[Kind.Factory],
      kinds: [Kind.Factory],
      place: (k) => bestSupportCell(v, k),
    },
    {
      weight: 0.55,
      want: isLocked(colony, Kind.PowerPlant) ? 0 : Math.floor(sumCounts(colony, ECONOMY) / 4),
      have: colony.counts[Kind.PowerPlant],
      kinds: [Kind.PowerPlant],
      place: (k) => bestSupportCell(v, k),
    },
    {
      weight: 0.6,
      want: isLocked(colony, Kind.NukeSilo) ? 0 : 1 + Math.floor(size / 400),
      have: colony.counts[Kind.NukeSilo],
      kinds: [Kind.NukeSilo],
      place: () => bestInnerCell(v),
    },
    {
      // The Hex Tower is dear: one among a cluster of towers, once there are enough of them.
      weight: 0.4,
      want: isLocked(colony, Kind.Hex) ? 0 : Math.floor(defences / 8),
      have: colony.counts[Kind.Hex],
      kinds: [Kind.Hex],
      place: (k) => bestSupportCell(v, k),
    },
    {
      weight: 0.45,
      want: isLocked(colony, Kind.Radar) ? 0 : Math.floor(defences / 6),
      have: colony.counts[Kind.Radar],
      kinds: [Kind.Radar],
      place: (k) => bestSupportCell(v, k),
    },
    {
      weight: 0.45,
      want: isLocked(colony, Kind.Bell) ? 0 : Math.floor(defences / 5),
      have: colony.counts[Kind.Bell],
      kinds: [Kind.Bell],
      place: (k) => bestSupportCell(v, k),
    },
    {
      weight: 0.45,
      want: isLocked(colony, Kind.Shrine) ? 0 : Math.floor(defences / 7),
      have: colony.counts[Kind.Shrine],
      kinds: [Kind.Shrine],
      place: (k) => bestSupportCell(v, k),
    },
    {
      // One research building early, so discoveries start coming; more as the colony grows.
      weight: colony.counts[Kind.Research] === 0 ? 0.95 : 0.5,
      want: Math.min(Math.round(a.maxResearch * Math.max(1, style.scienceScale ?? 1)), Math.max(size >= 25 ? 1 : 0, Math.floor((size / a.squaresPerResearch) * (style.scienceScale ?? 1)))),
      have: colony.counts[Kind.Research],
      kinds: [Kind.Research],
      place: () => bestInnerCell(v),
    },
  ];

  // Too few houses left: stop spending squares on anything but urgent defence.
  // A rich colony gives up more of its houses: their gold matters less than what it can buy.
  const stretched = colony.houses / size < (style.keepHouses ?? a.minHouseShare) - 0.075 * (surplus - 1);
  // The strongest wall it has; thorn walls go in alongside bastions once it has both.
  let wallKind: number = isLocked(colony, Kind.Bastion) ? Kind.Wall : Kind.Bastion;
  if (!isLocked(colony, Kind.Thorns) && (wallKind === Kind.Wall || colony.counts[Kind.Thorns] < colony.counts[Kind.Bastion])) wallKind = Kind.Thorns;
  const ranked: Array<{ need: number; kinds: number[]; place: (k: number) => number }> = slots.map((slot, i) => ({
    need: stretched && !(i === 1 && threat > 0) && !(i === 2 && (war > 1 || spam > 1)) ? 0 : (slot.weight * (slot.want - slot.have)) / Math.max(1, slot.want),
    kinds: slot.kinds,
    place: slot.place,
  }));
  // Walls, the colony's own way.
  const wallStyle: WallStyle = (style.wallScale ?? 1) <= 0 ? 'none' : (style.walls ?? 'keep');
  if (wallStyle === 'keep') {
    ranked.push({
      need: !stretched && size >= a.keepAtSize && ring.length > 0 ? 0.5 * (style.wallScale ?? 1) * Math.min(1, ring.length / KEEP_RING_CELLS + 0.3) : 0,
      kinds: [wallKind],
      place: () => bestWallCell(v, ring),
    });
  } else if (wallStyle !== 'none') {
    const spots = wallSpots(v, wallStyle);
    const walls = colony.counts[Kind.Wall] + colony.counts[Kind.Bastion] + colony.counts[Kind.Thorns];
    const want = Math.min(walls + spots.length, Math.round(size * WALL_SHARE[wallStyle] * (style.wallScale ?? 1)));
    ranked.push({
      need: !stretched && size >= a.keepAtSize && spots.length > 0 && want > walls ? (0.55 * (want - walls)) / Math.max(1, want) : 0,
      // A maze and tower nests are thorny; a palisade and a citadel use their toughest wall.
      kinds: wallStyle === 'maze' || wallStyle === 'nests' ? [isLocked(colony, Kind.Thorns) ? wallKind : Kind.Thorns] : [wallKind],
      place: () => bestWallCell(v, spots),
    });
  }
  ranked.sort((p, q) => q.need - p.need);

  for (let i = 0; i < ranked.length; i++) {
    const { need, kinds, place } = ranked[i];
    if (need <= 0) break;
    for (let j = 0; j < kinds.length; j++) {
      const kind = kinds[j];
      if (!canAfford(s, t, colony.id, kind)) {
        // Save up for what matters most rather than spending on something minor.
        if (i === 0 && j === 0 && need >= 0.5) return null;
        continue;
      }
      const cell = place(kind);
      if (cell >= 0) return { type: 'convert', owner: colony.id, cell, to: kind };
    }
  }
  return null;
}

// ---------- research ----------

/**
 * The index of the option the AI takes: whatever its doctrine wants most; failing that, a new
 * building before a modifier.
 */
export function pickResearch(offer: string[], colony?: Colony, late = 0): number {
  const taste = colony ? doctrineOf(colony).research : {};
  let best = 0;
  let bestScore = -Infinity;
  offer.forEach((id, i) => {
    const option = researchOption(id);
    // A doctrine's taste counts fully for buildings and half for modifiers: rivals still
    // mostly grow their arsenal, and take a favourite modifier over an ordinary building.
    // Anti-Air only turns up once someone flies: then it is wanted badly.
    const bonus = id === 'aa' ? 4 : (taste[id] ?? 1);
    // Boxed in: growing again comes before anything else.
    // Deep into a long game, game enders win out more and more.
    const ender = late > 0 && GAME_ENDERS.includes(id) ? 1 + 1.5 * late : 1;
    const score = id === 'restart' ? 100 : option.kind === 'modifier' ? 2 * (1 + (bonus - 1) / 2) : 3 * bonus * ender;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

// ---------- the military order ----------

function armyStrength(s: GameState, owner: number): number {
  let total = 0;
  // (Champions never leave their tower: they are not part of the army that marches.)
  for (const u of s.units) if (u.owner === owner && u.home > -2) total += UNIT_WEIGHT[u.type] ?? 1;
  return total;
}

/** How strong an army the colony's buildings can keep alive. */
function armyCapacity(t: Tuning, colony: Colony): number {
  let total = 0;
  for (const kind of PRODUCERS) {
    if (colony.counts[kind] === 0) continue;
    const type = PRODUCES[kind];
    total += colony.counts[kind] * (unitTuning(t, type).cap + colony.mods.armySize) * (UNIT_WEIGHT[type] ?? 1);
  }
  return total;
}

/** A rough measure of how hard a colony is to attack: its towers, its army, its tower's health. */
function defenceOf(s: GameState, t: Tuning, other: Colony): number {
  return 2 * sumCounts(other, ATTACKING) + armyStrength(s, other.id) + other.towerHp / (t.health.tower / 4);
}

function towerCentre(s: GameState, colony: Colony): [number, number] {
  return [(colony.tower % s.width) + TOWER_SIZE / 2, ((colony.tower / s.width) | 0) + TOWER_SIZE / 2];
}

/**
 * Who to attack (D26: no diplomacy; "alliances of convenience" are just several colonies
 * reaching the same conclusion). Higher is more tempting:
 *   - close by;
 *   - weakly defended (few towers, small army, damaged tower);
 *   - currently attacking this colony;
 *   - the leader: a colony much bigger than everyone else draws the others onto it;
 *   - its army is away attacking someone else, so its home is open;
 *   - not already being attacked by too many others.
 */
export function chooseTarget(s: GameState, t: Tuning, colony: Colony, aggressor: number, grudge = 0): number {
  // Last Stand: every rival hunts the human player, and nobody else.
  if (s.mode === 'laststand') {
    const human = s.colonies.find((c) => c.alive && !s.bots.includes(c.id));
    if (human) return human.id;
  }
  const [tx, ty] = towerCentre(s, colony);
  let best = 0;
  let bestScore = -Infinity;
  let total = 0;
  let alive = 0;
  for (const other of s.colonies) {
    if (!other.alive) continue;
    total += colonySize(other);
    alive++;
  }
  const average = total / Math.max(1, alive);
  for (const other of s.colonies) {
    if (other.id === colony.id || !other.alive) continue;
    const [ox, oy] = towerCentre(s, other);
    const far = dist(s, tx, ty, ox, oy);
    const defence = defenceOf(s, t, other);
    let others = 0;
    for (const third of s.colonies) if (third.id !== colony.id && third.alive && third.order === other.id) others++;
    const lead = Math.max(0, Math.min(1.5, colonySize(other) / Math.max(1, average) - 1));
    const away = other.order > 0 && other.order !== colony.id ? 0.8 : 0;
    // Size is only one reason among many: nearness, weak defences, a grudge, a rich prize and plain
    // whim count as much, so the biggest city is not everyone's target every time.
    const rich = Math.min(1, other.gold / 400);
    const score =
      40 / (10 + far) + 10 / (4 + defence) + (other.id === aggressor ? 2 : 0) + (other.id === grudge ? 5 : 0) + 0.7 * lead + rich + away - 0.6 * Math.max(0, others - 1) + 0.9 * nextFloat(s);
    if (score > bestScore) {
      bestScore = score;
      best = other.id;
    }
  }
  return best;
}

/**
 * D12 for the AI: gather on Hold until the army is nearly as big as its buildings allow,
 * attack, and fall back to regroup if the attack is beaten or home is in danger.
 */
export function militaryOrder(s: GameState, t: Tuning, colony: Colony): Command | null {
  const a = t.ai;
  const strength = armyStrength(s, colony.id);
  const [tx, ty] = towerCentre(s, colony);

  // Enemy units near home, and whose they mostly are.
  const near = new Map<number, number>();
  let threat = 0;
  for (const u of s.units) {
    if (u.owner === colony.id || dist(s, tx, ty, u.x, u.y) > 12) continue;
    threat++;
    near.set(u.owner, (near.get(u.owner) ?? 0) + 1);
  }
  let aggressor = 0;
  let most = 0;
  for (const [owner, count] of near) {
    if (count > most) {
      most = count;
      aggressor = owner;
    }
  }

  // Anyone who sends their army at us earns a grudge: we will usually answer them first.
  for (const other of s.colonies) {
    if (other.alive && other.id !== colony.id && other.order === colony.id) {
      colony.grudge = other.id;
      colony.grudgeUntil = s.tick + Math.round(a.grudgeSeconds * t.tickRate);
      if (aggressor === 0) aggressor = other.id;
    }
  }
  const grudge = colony.grudgeUntil > s.tick && s.colonies[colony.grudge - 1]?.alive ? colony.grudge : 0;

  // In a coalition against the leader: keep pressing, whatever the losses, unless home is overrun.
  if (inCoalition(s, colony) && s.coalition) {
    const target = s.coalition.target;
    return colony.order === target ? null : { type: 'order', owner: colony.id, target };
  }
  const holdAll: Command | null = colony.order === 0 && colony.campOrder === 0 ? null : { type: 'order', owner: colony.id, target: 0 };
  // Massing for a coalition: hold everyone back so they all march at once.
  if (massing(s, colony)) return holdAll;

  // A war campaign: arm and hold everyone at home, then march with the lot and keep pressing.
  if (colony.campaign === War.Arming) return holdAll;
  if (colony.campaign === War.Marching) {
    const target = colony.campaignTarget;
    if (colony.order !== target) {
      if (colony.order !== 0 || strength < a.attackMinStrength / 2) {
        // Called home (or nothing to march with): the campaign is over.
        endCampaign(s, t, colony);
        return null;
      }
      colony.launchStrength = strength;
      return { type: 'order', owner: colony.id, target };
    }
    if (strength < colony.launchStrength * (a.campaign?.retreatShare ?? 0.2)) {
      endCampaign(s, t, colony);
      return { type: 'order', owner: colony.id, target: 0 };
    }
    return null;
  }

  if (colony.order > 0) {
    const victim = s.colonies[colony.order - 1];
    // A tower about to fall is worth finishing, even with a battered army.
    const finishing = victim.alive && victim.towerHp < towerMaxHealth(t, victim) * 0.35 && strength >= a.attackMinStrength / 2;
    // (Intruders at home are no reason to call the attack off: units still on home ground turn
    // on them by themselves. Calling the whole army back and forth only made it dither.)
    const beaten = strength < colony.launchStrength * a.retreatShare && !finishing;
    if (beaten || !s.aiAttacks) return { type: 'order', owner: colony.id, target: 0 };
    return null;
  }

  // Out against a barbarian camp: fall back if beaten there.
  if (colony.campOrder > 0) {
    const camp = s.camps[colony.campOrder - 1];
    if (!camp?.alive || strength < colony.launchStrength * a.retreatShare) return { type: 'order', owner: colony.id, target: 0 };
  }
  // Otherwise it sees the raid through: no turning off to a war with the stockade half down.
  if (colony.campOrder > 0) return null;
  // A rival with fewer than two champions goes for a camp it clearly outmatches before war.
  const raid = campRaid(s, t, colony, strength, threat);
  if (raid && colony.champions.length < 3) return raid;
  const war = warOrder(s, t, colony, strength, threat, aggressor, grudge);
  return war ?? raid;
}

/**
 * A rival with time on its hands and an army to spare clears a barbarian camp, for a champion:
 * the nearest one its army clearly outmatches, stronger camps first when it can.
 */
function campRaid(s: GameState, _t: Tuning, colony: Colony, strength: number, threat: number): Command | null {
  // Early: a small army that clearly outmatches a camp goes for it, long before any war.
  if (s.camps.length === 0 || !s.aiAttacks || threat > 0 || strength < 6) return null;
  const [tx, ty] = towerCentre(s, colony);
  let best = -1;
  let bestScore = -Infinity;
  s.camps.forEach((camp, i) => {
    if (!camp.alive) return;
    if (strength < campStrength(s, i, (type) => UNIT_WEIGHT[type] ?? 1) * 1.25) return;
    const [cx, cy] = campCentre(s, camp);
    const score = camp.tier * 8 - dist(s, tx, ty, cx, cy);
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  if (best < 0) return null;
  colony.launchStrength = strength;
  return { type: 'raid', owner: colony.id, camp: best + 1 };
}

/** Whether (and whom) to attack, for a rival at home with no campaign or coalition on. */
function warOrder(s: GameState, t: Tuning, colony: Colony, strength: number, threat: number, aggressor: number, grudge: number): Command | null {
  const a = t.ai;
  const style = doctrineOf(colony);
  // No fixed hour for war: after a short grace, a rival marches as soon as its army is ready.
  const grace = a.graceSeconds * (a.levelAttackDelay[s.aiLevel] ?? 1) * (s.mode === 'blitz' ? t.modes.blitzGrace : 1);
  if (!s.aiAttacks || s.tick < grace * t.tickRate) return null;
  // With intruders at the gates the army stays home.
  if (threat >= a.recallThreat) return null;
  if (strength < a.attackMinStrength) return null;
  const target = chooseTarget(s, t, colony, aggressor, grudge);
  if (target === 0) return null;
  // Set out once the army is ready, or at once if it badly outnumbers the target's defence.
  // Late in the game every playstyle stops waiting for a perfect army and keeps up the pressure.
  const lateGame = s.tick >= a.lateGameSeconds * t.tickRate;
  // Hitting back at an attacker needs less of a full army.
  const share = grudge === target ? Math.min(style.readyShare, 0.5) : lateGame ? Math.min(style.readyShare, 0.6) : style.readyShare;
  const ready = strength >= armyCapacity(t, colony) * share;
  const overwhelming = strength >= 2 * defenceOf(s, t, s.colonies[target - 1]);
  if (!ready && !overwhelming) return null;
  colony.launchStrength = strength;
  return { type: 'order', owner: colony.id, target };
}

/**
 * A rival with a few troops to spare sends three of them to drag the nearest landmark home, or to
 * pull against someone else's haul. It does this even while its army is away fighting.
 */
function haulOrder(s: GameState, colony: Colony): Command | null {
  if (colony.haul || armyStrength(s, colony.id) < 3) return null;
  const [tx, ty] = towerCentre(s, colony);
  const w = s.width;
  let best = -1;
  let bestD = 32;
  for (const l of s.loads) {
    const d = dist(s, tx, ty, l.x, l.y);
    if (d < bestD) {
      bestD = d;
      best = Math.floor(l.y) * w + Math.floor(l.x);
    }
  }
  for (let c = 0; c < s.feature.length; c++) {
    if (s.feature[c] === 0) continue;
    const d = dist(s, tx, ty, (c % w) + 0.5, ((c / w) | 0) + 0.5);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best >= 0 ? { type: 'haul', owner: colony.id, cell: best } : null;
}

export function aiCommands(s: GameState, t: Tuning): Command[] {
  const commands: Command[] = [];
  const interval = Math.max(1, Math.round(t.ai.intervalSeconds * t.tickRate));
  const orderInterval = Math.max(1, Math.round(t.ai.orderIntervalSeconds * t.tickRate));
  for (const id of s.bots) {
    const colony = s.colonies[id - 1];
    if (!colony.alive) continue;
    stepCampaign(s, t, colony);
    // D19: the AI drafts from the same pool by the same rules. It takes an offer as soon as it has one.
    if (colony.offer) commands.push({ type: 'research', owner: id, choice: pickResearch(colony.offer, colony, endgame(s, t)) });
    if ((s.tick + id * 7) % interval === 0) {
      const command = decide(s, t, colony);
      if (command) commands.push(command);
    }
    if ((s.tick + id * 11) % orderInterval === 0) {
      const command = militaryOrder(s, t, colony);
      if (command) commands.push(command);
    }
    if ((s.tick + id * 13) % (8 * t.tickRate) === 0) {
      const command = haulOrder(s, colony);
      if (command) commands.push(command);
    }
  }
  return commands;
}

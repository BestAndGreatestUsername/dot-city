// What each building is, which of them research unlocks, and which unit each army building raises.
//
// Available from the start: Wall, Farm, Research building, Crossbow Tower and Warrior Camp.
// Everything else is unlocked by research, including the Shield Barracks and Hound Yard
// (the user's change to D10). Numbers live in src/data/tuning.json: the original six under
// "buildings", the rest under "unlockables", keyed by the names below.

import { Kind, UnitType, type Colony, type GameState, type Tuning, type UnitTuning, type UnlockTuning } from './types';

export type Category = 'economy' | 'science' | 'defence' | 'army';

/** Tuning key of every building whose numbers live under "unlockables". */
export const CATALOG_KEY: Record<number, string> = {
  [Kind.Ballista]: 'ballista',
  [Kind.Flame]: 'flame',
  [Kind.Bell]: 'bell',
  [Kind.Frost]: 'frost',
  [Kind.Lightning]: 'lightning',
  [Kind.Shrine]: 'shrine',
  [Kind.Cannon]: 'cannon',
  [Kind.Obelisk]: 'obelisk',
  [Kind.Mine]: 'mine',
  [Kind.Market]: 'market',
  [Kind.Bank]: 'bank',
  [Kind.Library]: 'library',
  [Kind.Observatory]: 'observatory',
  [Kind.Academy]: 'academy',
  [Kind.Bastion]: 'bastion',
  [Kind.Camp]: 'camp',
  [Kind.Archery]: 'archery',
  [Kind.SpearHall]: 'spearhall',
  [Kind.Stable]: 'stable',
  [Kind.Workshop]: 'workshop',
  [Kind.Monastery]: 'monastery',
  [Kind.PowderHouse]: 'powder',
  [Kind.GiantLair]: 'lair',
  [Kind.Plaza]: 'plaza',
  [Kind.Thorns]: 'thorns',
  [Kind.BannerHall]: 'bannerhall',
  [Kind.MusketRange]: 'musket',
  [Kind.PrintingPress]: 'press',
  [Kind.Factory]: 'factory',
  [Kind.MachineGun]: 'mgnest',
  [Kind.ArtilleryWorks]: 'artworks',
  [Kind.TankFactory]: 'tankworks',
  [Kind.Airfield]: 'airfield',
  [Kind.AABattery]: 'aa',
  [Kind.PowerPlant]: 'power',
  [Kind.MissileSilo]: 'silo',
  [Kind.Hex]: 'hex',
  [Kind.Marksman]: 'marksman',
  [Kind.Railgun]: 'railgun',
  [Kind.Radar]: 'radar',
  [Kind.NukeSilo]: 'nuke',
  [Kind.RamWorks]: 'ramworks',
  [Kind.Arcanum]: 'arcanum',
  [Kind.Guild]: 'guild',
  [Kind.Helipad]: 'helipad',
  [Kind.Granary]: 'granary',
  [Kind.Exchange]: 'exchange',
  [Kind.Alchemist]: 'alchemist',
  [Kind.University]: 'university',
  [Kind.SpyDen]: 'spyden',
  [Kind.Teleport]: 'teleport',
  [Kind.Watchtower]: 'watchtower',
  [Kind.TradingPost]: 'tradingpost',
  [Kind.Mortar]: 'mortar',
  [Kind.Tesla]: 'tesla',
  [Kind.Napalm]: 'napalm',
  [Kind.Bunker]: 'bunker',
  [Kind.SAM]: 'sam',
  [Kind.EMP]: 'emp',
  [Kind.Laser]: 'laser',
  [Kind.ShieldGen]: 'shieldgen',
  [Kind.DroneBay]: 'dronebay',
  [Kind.RocketRange]: 'rockets',
  [Kind.OilDerrick]: 'oil',
  [Kind.Mall]: 'mall',
  [Kind.DataCenter]: 'datacenter',
  [Kind.Volley]: 'volley',
  [Kind.Harbor]: 'harbor',
  [Kind.Archive]: 'archive',
  [Kind.FlameCorps]: 'flamecorps',
  [Kind.SniperSchool]: 'snipers',
  [Kind.EngineerCorps]: 'engineers',
  [Kind.GolemForge]: 'golems',
  [Kind.ElephantPen]: 'elephants',
  [Kind.Armory]: 'armory',
  [Kind.MechBay]: 'mechs',
  [Kind.Decoy]: 'decoy',
  [Kind.DreadTotem]: 'totem',
  [Kind.Causeway]: 'causeway',
  [Kind.Terraformer]: 'terraformer',
  [Kind.TitanVault]: 'titans',
  [Kind.SkyDock]: 'skydock',
  [Kind.PhoenixNest]: 'phoenixnest',
  [Kind.DreadnoughtWorks]: 'dreadnoughts',
  [Kind.DragonRoost]: 'dragons',
  [Kind.IonCannon]: 'ion',
  [Kind.StormSpire]: 'stormspire',
  [Kind.Colossus]: 'colossus',
  [Kind.Earthshaker]: 'earthshaker',
  [Kind.GreatLibrary]: 'greatlibrary',
  [Kind.Dock]: 'dock',
  [Kind.Shipyard]: 'shipyard',
  [Kind.DryDock]: 'drydock',
  [Kind.Wharf]: 'wharf',
  [Kind.Lodge]: 'wildlodge',
};

/** Buildings that must touch water: the yards that launch warships, and the Wharf. */
export const SHORE: number[] = [Kind.Dock, Kind.Shipyard, Kind.DryDock, Kind.Wharf];

/** Buildings everyone has from the start, beside Wall, Farm, Research and Crossbow Tower. */
export const STARTERS: number[] = [Kind.Camp, Kind.TradingPost];

/** Research key of every building that has to be unlocked before it can be built. */
export const UNLOCK_KEY: Record<number, string> = {
  ...Object.fromEntries(Object.entries(CATALOG_KEY).filter(([kind]) => !STARTERS.includes(Number(kind)))),
  [Kind.Barracks]: 'barracks',
  [Kind.Kennel]: 'kennel',
};

const KIND_BY_KEY: Record<string, number> = Object.fromEntries(Object.entries(UNLOCK_KEY).map(([kind, key]) => [key, Number(kind)]));

export const UNLOCKABLE: number[] = Object.keys(UNLOCK_KEY).map(Number);

/** Which unit each army building raises. */
export const PRODUCES: Record<number, number> = {
  [Kind.Camp]: UnitType.Warrior,
  [Kind.Barracks]: UnitType.Shield,
  [Kind.Kennel]: UnitType.Hound,
  [Kind.Archery]: UnitType.Archer,
  [Kind.SpearHall]: UnitType.Spearman,
  [Kind.Stable]: UnitType.Knight,
  [Kind.Workshop]: UnitType.Catapult,
  [Kind.Monastery]: UnitType.Monk,
  [Kind.PowderHouse]: UnitType.Sapper,
  [Kind.GiantLair]: UnitType.Giant,
  [Kind.BannerHall]: UnitType.Bearer,
  [Kind.MusketRange]: UnitType.Musketeer,
  [Kind.ArtilleryWorks]: UnitType.Artillery,
  [Kind.TankFactory]: UnitType.Tank,
  [Kind.Airfield]: UnitType.Bomber,
  [Kind.RamWorks]: UnitType.Ram,
  [Kind.Arcanum]: UnitType.Mage,
  [Kind.Guild]: UnitType.Assassin,
  [Kind.Helipad]: UnitType.Gunship,
  [Kind.DroneBay]: UnitType.Drone,
  [Kind.RocketRange]: UnitType.Rocketeer,
  [Kind.FlameCorps]: UnitType.Flamer,
  [Kind.SniperSchool]: UnitType.Sniper,
  [Kind.EngineerCorps]: UnitType.Engineer,
  [Kind.GolemForge]: UnitType.Golem,
  [Kind.ElephantPen]: UnitType.Elephant,
  [Kind.Armory]: UnitType.Juggernaut,
  [Kind.MechBay]: UnitType.Mech,
  [Kind.TitanVault]: UnitType.Titan,
  [Kind.SkyDock]: UnitType.SkyFortress,
  [Kind.PhoenixNest]: UnitType.Phoenix,
  [Kind.DreadnoughtWorks]: UnitType.Dreadnought,
  [Kind.DragonRoost]: UnitType.Dragon,
  [Kind.Dock]: UnitType.Longship,
  [Kind.Shipyard]: UnitType.Frigate,
  [Kind.DryDock]: UnitType.Battleship,
  [Kind.Lodge]: UnitType.BoarRider,
};

/** The beast native to each biome (temperate, snow, desert, marsh, autumn): a Wild Lodge trains it. */
export const NATIVE: number[] = [UnitType.BoarRider, UnitType.Yeti, UnitType.CamelArcher, UnitType.BogLurker, UnitType.Bear];

/** The unit the army building on this cell raises (a Wild Lodge's depends on its ground). */
export function producedAt(s: GameState, c: number): number {
  const kind = s.kind[c];
  return kind === Kind.Lodge ? (NATIVE[s.biome[c]] ?? UnitType.BoarRider) : PRODUCES[kind];
}
export const PRODUCERS: number[] = Object.keys(PRODUCES).map(Number);

/** Seconds a new building takes to finish: army buildings take much longer than the rest. */
export function buildSecondsFor(t: Tuning, kind: number): number {
  return kind in PRODUCES ? (t.combat.armyBuildSeconds ?? t.combat.buildSeconds) : t.combat.buildSeconds;
}

/** Tuning key of every unit type. */
export const UNIT_KEY: Record<number, string> = {
  [UnitType.Shield]: 'shield',
  [UnitType.Hound]: 'hound',
  [UnitType.Warrior]: 'warrior',
  [UnitType.Archer]: 'archer',
  [UnitType.Spearman]: 'spearman',
  [UnitType.Knight]: 'knight',
  [UnitType.Catapult]: 'catapult',
  [UnitType.Monk]: 'monk',
  [UnitType.Sapper]: 'sapper',
  [UnitType.Giant]: 'giant',
  [UnitType.Bearer]: 'bearer',
  [UnitType.Musketeer]: 'musketeer',
  [UnitType.Artillery]: 'artillery',
  [UnitType.Tank]: 'tank',
  [UnitType.Bomber]: 'bomber',
  [UnitType.Ram]: 'ram',
  [UnitType.Mage]: 'mage',
  [UnitType.Assassin]: 'assassin',
  [UnitType.Gunship]: 'gunship',
  [UnitType.Zombie]: 'zombie',
  [UnitType.Brute]: 'brute',
  [UnitType.Drone]: 'drone',
  [UnitType.Rocketeer]: 'rocketeer',
  [UnitType.Flamer]: 'flamer',
  [UnitType.Sniper]: 'sniper',
  [UnitType.Engineer]: 'engineer',
  [UnitType.Golem]: 'golem',
  [UnitType.Elephant]: 'elephant',
  [UnitType.Juggernaut]: 'juggernaut',
  [UnitType.Mech]: 'mech',
  [UnitType.Titan]: 'titan',
  [UnitType.SkyFortress]: 'skyfortress',
  [UnitType.Phoenix]: 'phoenix',
  [UnitType.Dreadnought]: 'dreadnought',
  [UnitType.Dragon]: 'dragon',
  [UnitType.Warlord]: 'warlord',
  [UnitType.Stormcaller]: 'stormcaller',
  [UnitType.Ranger]: 'ranger',
  [UnitType.Behemoth]: 'behemoth',
  [UnitType.Necromancer]: 'necromancer',
  [UnitType.Wyrmknight]: 'wyrmknight',
  [UnitType.Longship]: 'longship',
  [UnitType.Frigate]: 'frigate',
  [UnitType.Battleship]: 'battleship',
  [UnitType.FishingBoat]: 'fishingboat',
  [UnitType.Skeleton]: 'skeleton',
  [UnitType.BoarRider]: 'boar',
  [UnitType.Yeti]: 'yeti',
  [UnitType.CamelArcher]: 'camel',
  [UnitType.BogLurker]: 'lurker',
  [UnitType.Bear]: 'bear',
};

export function unitTuning(t: Tuning, type: number): UnitTuning {
  return t.units[UNIT_KEY[type]] ?? t.units.shield;
}

/** Out of reach of the ground battle: aircraft, and boats out on the water. */
export function offGround(t: Tuning, type: number): boolean {
  const def = unitTuning(t, type);
  return def.flies === true || def.naval === true;
}

/** Full health of a unit, with its colony's research. */
/** (The dead belong to no colony: then there is no research to count.) */
export function unitMaxHp(t: Tuning, colony: Colony | undefined, type: number): number {
  return unitTuning(t, type).hp * (colony?.mods.unitHealth ?? 1);
}

/** Towers that hurt enemy units. */
export const ATTACKING: number[] = [
  Kind.Crossbow,
  Kind.Ballista,
  Kind.Flame,
  Kind.Frost,
  Kind.Lightning,
  Kind.Cannon,
  Kind.Obelisk,
  Kind.MachineGun,
  Kind.AABattery,
  Kind.MissileSilo,
  Kind.Marksman,
  Kind.Railgun,
  Kind.IonCannon,
  Kind.StormSpire,
  Kind.Earthshaker,
  Kind.NukeSilo,
  Kind.Teleport,
  Kind.Watchtower,
  Kind.Mortar,
  Kind.Tesla,
  Kind.Napalm,
  Kind.Bunker,
  Kind.SAM,
  Kind.EMP,
  Kind.Laser,
  Kind.Volley,
  Kind.DreadTotem,
];
/** Buildings that help their own side instead: towers that boost or heal, and the production and power boosters. */
export const SUPPORT: number[] = [Kind.Bell, Kind.Shrine, Kind.Factory, Kind.PowerPlant, Kind.Radar, Kind.Hex, Kind.ShieldGen, Kind.Decoy];
export const ECONOMY: number[] = [Kind.Mine, Kind.Market, Kind.Bank, Kind.Granary, Kind.Exchange, Kind.TradingPost, Kind.OilDerrick, Kind.Mall, Kind.Harbor, Kind.Causeway, Kind.Terraformer, Kind.Wharf, Kind.Colossus];
export const SCIENCE: number[] = [Kind.Library, Kind.Observatory, Kind.Academy, Kind.PrintingPress, Kind.Alchemist, Kind.University, Kind.SpyDen, Kind.DataCenter, Kind.Archive, Kind.GreatLibrary];
/** Modern towers that run faster on a Power Plant's grid (the Power Grid combo). */
export const GRID_TOWERS: number[] = [Kind.Tesla, Kind.Laser, Kind.SAM, Kind.EMP, Kind.ShieldGen];
/** Buildings that reshape the land around them: fill in water, level mountains. */
export const TERRAIN: number[] = [Kind.Causeway, Kind.Terraformer];
/** Buildings that speed up the growth of the city around them. */
export const GROWTH: number[] = [Kind.Plaza];

export function kindOfKey(key: string): number {
  return KIND_BY_KEY[key] ?? 0;
}

export function isUnlockable(kind: number): boolean {
  return kind in UNLOCK_KEY;
}

/** True while research has not yet unlocked this building for this colony. */
export function isLocked(colony: Colony, kind: number): boolean {
  return isUnlockable(kind) && !colony.unlocked.includes(kind);
}

export function unlockTuning(t: Tuning, kind: number): UnlockTuning | null {
  const key = CATALOG_KEY[kind];
  return key ? (t.unlockables[key] ?? null) : null;
}

export function categoryOf(kind: number): Category {
  if (kind === Kind.Farm || ECONOMY.includes(kind) || GROWTH.includes(kind) || TERRAIN.includes(kind) || kind === Kind.PowerPlant) return 'economy';
  if (kind === Kind.Factory) return 'army';
  if (kind === Kind.Research || SCIENCE.includes(kind)) return 'science';
  if (isProducer(kind)) return 'army';
  return 'defence';
}

export function isAttacking(kind: number): boolean {
  return ATTACKING.includes(kind);
}

export function isTower(kind: number): boolean {
  return ATTACKING.includes(kind) || SUPPORT.includes(kind);
}

export function isWall(kind: number): boolean {
  return kind === Kind.Wall || kind === Kind.Bastion || kind === Kind.Thorns;
}

export function isProducer(kind: number): boolean {
  return kind in PRODUCES;
}

/** Buildings kept in the per-tick list: everything that shoots, raises units, or yields. */
export function acts(kind: number): boolean {
  return isTower(kind) || isProducer(kind) || ECONOMY.includes(kind) || SCIENCE.includes(kind) || GROWTH.includes(kind) || TERRAIN.includes(kind);
}

/** Reach of a tower of this kind for this colony, research included. 0 for anything else. */
export function towerRange(t: Tuning, colony: Colony, kind: number): number {
  const extra = colony.mods.towerRange;
  if (kind === Kind.Crossbow) return t.defence.crossbow.range + extra;
  if (!isTower(kind)) return 0;
  return (unlockTuning(t, kind)?.range ?? 0) + extra;
}

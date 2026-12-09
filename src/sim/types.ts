// Shared simulation types. The simulation never touches rendering, input or the clock.

export const Terrain = { Grass: 0, Forest: 1, Mountain: 2, Water: 3 } as const;

/**
 * What stands on a cell. Wall..Kennel are converted buildings. Rubble is what a destroyed
 * square leaves behind for a while (D4): nobody owns it and nothing can grow on it.
 */
export const Kind = {
  Empty: 0,
  Tower: 1,
  House: 2,
  Wall: 3,
  Farm: 4,
  Research: 5,
  Crossbow: 6,
  Barracks: 7,
  Kennel: 8,
  Rubble: 9,
  // Unlocked by research. Defence towers:
  Ballista: 10,
  Flame: 11,
  Bell: 12,
  Frost: 13,
  Lightning: 14,
  Shrine: 15,
  Cannon: 16,
  Obelisk: 17,
  // Money:
  Mine: 18,
  /** Retired: the old shore Fishery (the Wharf, shown as "Fishery", replaced it). Never offered. */
  Fishery: 19,
  Market: 20,
  Bank: 21,
  // Science:
  Library: 22,
  Observatory: 23,
  Academy: 24,
  // Defence:
  Bastion: 25,
  // Army: the Warrior Camp is there from the start; research unlocks the rest.
  Camp: 26,
  Archery: 27,
  SpearHall: 28,
  Stable: 29,
  Workshop: 30,
  Monastery: 31,
  PowderHouse: 32,
  GiantLair: 33,
  Plaza: 34,
  Thorns: 35,
  BannerHall: 36,
  MusketRange: 37,
  PrintingPress: 38,
  Factory: 39,
  MachineGun: 40,
  ArtilleryWorks: 41,
  TankFactory: 42,
  Airfield: 43,
  AABattery: 44,
  PowerPlant: 45,
  MissileSilo: 46,
  // A second wave of discoveries: more towers, armies, money and science.
  Hex: 47,
  Marksman: 48,
  Railgun: 49,
  Radar: 50,
  NukeSilo: 51,
  RamWorks: 52,
  Arcanum: 53,
  Guild: 54,
  Helipad: 55,
  Granary: 57,
  Exchange: 58,
  Alchemist: 59,
  University: 60,
  SpyDen: 61,
  Teleport: 62,
  // Available from the start, beside the first five:
  Watchtower: 63,
  TradingPost: 64,
  // A third wave: modern weapons, counters and combos.
  Mortar: 65,
  Tesla: 66,
  Napalm: 67,
  Bunker: 68,
  SAM: 69,
  EMP: 70,
  Laser: 71,
  ShieldGen: 72,
  DroneBay: 73,
  RocketRange: 74,
  OilDerrick: 75,
  Mall: 76,
  DataCenter: 77,
  // A fourth wave: more ways to fight and earn.
  Volley: 78,
  Harbor: 79,
  Archive: 80,
  FlameCorps: 81,
  SniperSchool: 82,
  EngineerCorps: 83,
  // A fifth wave: heavy units, and buildings that change how enemies act and how the land lies.
  GolemForge: 84,
  ElephantPen: 85,
  Armory: 86,
  MechBay: 87,
  Decoy: 88,
  DreadTotem: 89,
  Causeway: 91,
  Terraformer: 92,
  TitanVault: 93,
  // Premium: hugely expensive, game-changing.
  DragonRoost: 94,
  IonCannon: 95,
  GreatLibrary: 96,
  // On the coast: they must touch water (sea.ts).
  Dock: 97,
  Shipyard: 98,
  DryDock: 99,
  Wharf: 100,
  /** Trains the beast native to the ground it stands on (see NATIVE in catalog.ts). */
  Lodge: 101,
  // More premium wonders for the late game.
  StormSpire: 102,
  Colossus: 103,
  Earthshaker: 104,
  SkyDock: 105,
  DreadnoughtWorks: 107,
} as const;
export const KIND_COUNT = 108;

/** The Center Tower is a 2x2 structure, so it is clearly the most important thing on the map. */
export const TOWER_SIZE = 2;

/** How many AI playstyles there are (see DOCTRINES in ai.ts). */
export const DOCTRINE_COUNT = 16;

export const UnitType = {
  Shield: 0,
  Hound: 1,
  Warrior: 2,
  Archer: 3,
  Spearman: 4,
  Knight: 5,
  Catapult: 6,
  Monk: 7,
  Sapper: 8,
  Giant: 9,
  Bearer: 10,
  Musketeer: 11,
  Artillery: 12,
  Tank: 13,
  Bomber: 14,
  Ram: 15,
  Mage: 16,
  Assassin: 17,
  Gunship: 18,
  /** Apocalypse: the dead. They belong to nobody (owner 0) and attack everyone. */
  Zombie: 19,
  Brute: 20,
  Drone: 21,
  Rocketeer: 22,
  Flamer: 23,
  Sniper: 24,
  Engineer: 25,
  Golem: 26,
  Elephant: 27,
  Juggernaut: 28,
  Mech: 29,
  Titan: 30,
  Dragon: 31,
  // Champions: won by destroying a barbarian camp; they guard their Center Tower.
  Warlord: 32,
  Stormcaller: 33,
  Ranger: 34,
  Behemoth: 35,
  Necromancer: 36,
  Wyrmknight: 37,
  // Boats: they sail only on water (sea.ts).
  Longship: 38,
  Frigate: 39,
  Battleship: 40,
  FishingBoat: 41,
  /** Raised by a Necromancer champion: a short-lived guard. */
  Skeleton: 42,
  // Beasts of the wild: a Wild Lodge trains the one native to the ground it stands on.
  BoarRider: 43,
  Yeti: 44,
  CamelArcher: 45,
  BogLurker: 46,
  Bear: 47,
  // Premium, one of a kind each.
  SkyFortress: 48,
  Dreadnought: 50,
} as const;

/** Every champion a camp can offer. */
export const CHAMPIONS: number[] = [32, 33, 34, 35, 36, 37];

/** A barbarian camp: a stockade in the wild, guarded, that any colony's army can destroy. */
export interface Camp {
  /** Top-left cell of its 2x2 stockade. */
  cell: number;
  /** 1 (a war band) to 3 (a warlord's hold): more guards, tougher ones, stouter walls. */
  tier: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  /** How many guards it keeps. */
  guards: number;
  /** The colony that last struck it: it wins the champion. */
  lastHitBy: number;
  /** Tick of the last hit on it or its guards. */
  lastHit: number;
  /** Tick the next missing guard comes out. */
  nextGuard: number;
  /** Tick it next sends a few guards raiding (0: not yet scheduled). */
  nextRaid?: number;
}

/** D1: "local" is the confirmed model; "pressure" exists only for comparison. */
export type GrowthModel = 'local' | 'pressure';

export interface BuildingTuning {
  /** Price of the first copy. */
  cost: number;
  /** Extra price per copy already owned. 0 = flat prices (D7, revised by the user). */
  costStep: number;
}

export interface DefenceTuning {
  range: number;
  damage: number;
  cooldownSeconds: number;
}

/**
 * Numbers for a building that research unlocks. Every building has a cost and health; the rest
 * depends on what it does (see src/sim/catalog.ts and src/data/tuning.json).
 */
export interface UnlockTuning {
  cost: number;
  health: number;
  range?: number;
  damage?: number;
  cooldownSeconds?: number;
  /** Frost: speed multiplier for slowed units, and how long it lasts. */
  slow?: number;
  slowSeconds?: number;
  /** Lightning: extra targets, how far it jumps, and the damage kept per jump. */
  jumps?: number;
  jumpRange?: number;
  falloff?: number;
  /** Shrine: health restored per pulse. */
  heal?: number;
  /** Cannon: blast radius. */
  splash?: number;
  /** Bell: reload multiplier for towers in range. */
  boost?: number;
  /** Obelisk: damage per second at full heat, and seconds to reach it. */
  maxDamage?: number;
  rampSeconds?: number;
  /** Money and science buildings: base yield per second... */
  gold?: number;
  science?: number;
  /** ...plus this much for each thing nearby that it feeds on. */
  per?: number;
  radius?: number;
  /** Bank: share of banked gold paid each second, up to a cap. */
  rate?: number;
  cap?: number;
  /** Thorn Wall: damage dealt back to every unit that strikes it. */
  thorns?: number;
  /** Printing Press: share knocked off the science each discovery needs, per press (up to `cap`). */
  discount?: number;
  /** Alchemist: gold it burns each second to make its science. */
  upkeep?: number;
  /** Hex Tower: the most health an enemy may have and still be bewitched. */
  charmHp?: number;
  /** Missile and nuke silos: seconds the warhead is in the air. */
  flightSeconds?: number;
  /** Hex Tower: the share of full health a bewitched unit rises with. */
  hypnoHealth?: number;
  /** Teleport Tower: how far it flings a group, at least and at most. */
  jumpMin?: number;
  jumpMax?: number;
  /** Mortar: it cannot fire at anything closer than this. */
  minRange?: number;
  /** Tesla Coil, EMP Tower: how long a hit unit is stunned (machines: `mechStunSeconds`). */
  stunSeconds?: number;
  mechStunSeconds?: number;
  /** Earthshaker: what its quake does to each enemy building in reach. */
  quake?: number;
  /** Tesla Coil: coils this close arc to each other, zapping everyone between. */
  arcRange?: number;
  /** Napalm: how long the burning ground lasts, and damage per second to anyone in it. */
  burnSeconds?: number;
  burnDps?: number;
  /** SAM Site: damage multiplier against aircraft. */
  vsAir?: number;
  /** Shield Generator: share of damage its covered squares still take. */
  shield?: number;
  /** Shield Generator: share of a missile, and of a nuke, that still gets through when it lands under the dome. */
  missileShield?: number;
  nukeShield?: number;
  /** Dread Totem: how long the enemies it frightens run away. */
  fearSeconds?: number;
  /** Beacon Tower: how long a flare keeps an enemy lit, and the extra damage your towers then deal. */
  markSeconds?: number;
  markBonus?: number;
  /** Decoy: enemy units on the attack this close go for it first. */
  lure?: number;
  /** Causeway, Terraformer: gold paid for every square of land reshaped. */
  yield?: number;
}

export interface UnitTuning {
  hp: number;
  /** Cells per second on open ground. */
  speed: number;
  damage: number;
  cooldownSeconds: number;
  /** D13: living units one building supports. */
  cap: number;
  spawnSeconds: number;
  /** Archer, catapult, monk: how far it shoots, lobs or heals. */
  range?: number;
  /** Multiplier on damage against squares (buildings and houses). */
  siege?: number;
  /** Catapult and sapper: blast radius; giant: stomp radius. */
  splash?: number;
  /** Monk: health restored per pulse. */
  heal?: number;
  /** Spearman: his one spear, thrown at the enemy's buildings or when he is first hit. */
  spearDamage?: number;
  spearRange?: number;
  /** Knight: a strike after this many seconds on the move hits this many times as hard. */
  chargeSeconds?: number;
  chargeMultiplier?: number;
  /** Multiplier on damage against enemy units (default 1). */
  vsUnits?: number;
  /** Warrior: extra damage for every other warrior close by, up to rallyCap. */
  rally?: number;
  rallyCap?: number;
  /** Shield: enemy towers shoot it first, and it takes only this share of tower damage. */
  towerArmor?: number;
  /** Hound: gold its colony loots for every house it destroys. */
  plunder?: number;
  /** Knight: how far it spots enemy units to ride down. */
  hunt?: number;
  /** Spearman: share of spear damage dealt to units (the spear is made for walls). */
  spearVsUnits?: number;
  /** Giant: the stomp also crushes enemy squares around it. */
  crush?: boolean;
  /** Shoots enemy units from `range` instead of fighting hand to hand (archers, musketeers, tanks). */
  shoots?: boolean;
  /** Musketeer: damage multiplier against heavy units (full health of 60 or more). */
  antiHeavy?: number;
  /** Tank, giant: share of damage taken from ordinary hits (small arms barely scratch them). */
  armor?: number;
  /** Bomber: flies straight over everything; only anti-air (towers, Archers, the Ranger) can hit it. */
  flies?: boolean;
  /** Artillery: only ever shells enemy towers. */
  towersOnly?: boolean;
  /** Standard Bearer: friends within this radius hit harder (auraDamage) and move faster (auraSpeed). */
  aura?: number;
  auraDamage?: number;
  auraSpeed?: number;
  /** Assassin: enemy towers only see it within this many squares. */
  stealth?: number;
  /** Ram: never fights units; it only batters squares. */
  noFight?: boolean;
  /** What it goes for when attacking, before the enemy's tower: walls, defences, economy or army buildings. */
  goal?: 'walls' | 'defences' | 'economy' | 'army';
  /** A machine (tanks, aircraft, drones, rams, artillery): EMP stuns it for longer. */
  mech?: boolean;
  /** Drone: flies into its target and blows up with it. */
  kamikaze?: boolean;
  /** Golem: health it regrows every second, even in battle. */
  regen?: number;
  /** War Elephant: damage per second to every enemy unit it tramples through. */
  trample?: number;
  /** Juggernaut: nothing slows, stuns, scares or dazes it. */
  unstoppable?: boolean;
  /** Mech: its weapon is a flamethrower, burning everyone round its target. */
  flamer?: boolean;
  /** Sky Fortress: drops bombs (shells that hit units and buildings) instead of firing guns. */
  bombs?: boolean;
  /** Dreadnought: how many targets its turrets shell at once. */
  turrets?: number;
  /** Titan: how many squares of mountain rise where it falls. */
  mountains?: number;
  /** Stormcaller: extra foes its lightning jumps to. */
  jumps?: number;
  /** Archer, Ranger: can hit aircraft (no other troops can). */
  antiAir?: boolean;
  /** Yeti: each blow chills its target to this share of its speed for two seconds. */
  chill?: number;
  /** Bear: hits this much harder once below half health. */
  rage?: number;
  /** Champions: a second, special attack, every `seconds`, at foes up to `range` from it. */
  special?: { seconds: number; range: number; damage: number; radius: number; bolts?: number };
  /** Warlord: every swing hits all foes this close. */
  cleave?: number;
  /** Boats: sail only on water. Only towers, other boats and aircraft can hit them. */
  naval?: boolean;
}

export interface Tuning {
  tickRate: number;
  /** Rare natural disasters (see disasters.ts). */
  disasters: {
    firstSeconds: number;
    everyMinSeconds: number;
    everyMaxSeconds: number;
    volcano: VolcanoTuning;
    /** The volcano a fallen Titan wakes: fiercer and shorter, and it spares the Titan's colony. */
    titanVolcano?: VolcanoTuning & { blast: number; blastUnits: number; blastRadius: number };
    tornado: { seconds: number; speed: number; radius: number; damage: number; unitDamage: number };
    hail: { seconds: number; radius: number; damage: number; unitDamage: number; slow: number };
    /** Biome storms: snow brings blizzards, desert sandstorms, marsh a poison miasma, autumn wildfires. */
    blizzard?: { seconds: number; radius: number; unitDamage: number; slow: number; rangeShare: number };
    sandstorm?: { seconds: number; radius: number; speed: number; unitDamage: number; rangeShare: number };
    miasma?: { seconds: number; radius: number; unitDamage: number };
    wildfire?: { seconds: number; spread: number; burnSeconds: number; damage: number; unitDamage: number; maxCells: number };
    fog: { seconds: number; radius: number; rangeShare: number };
  };
  /** Game modes (see modes.ts). */
  modes: {
    lastStandSeconds: number;
    goldRushTarget: number;
    apocalypseGraceSeconds: number;
    waveSeconds: number;
    /** Zombies per city in the first wave, and how many more each wave. */
    waveBase: number;
    waveGrowth: number;
    /** Extra health per wave (0.06 = +6%). */
    waveHpGrowth: number;
    bruteFromWave: number;
    /** At most this many of the dead walk at once. */
    maxDead: number;
    /** The dead rise this many steps (over reachable ground) outside a city. */
    riseMin: number;
    riseMax: number;
    /** Seconds between working out again how the dead reach each city. */
    fieldSeconds: number;
    blitzEconomy: number;
    blitzGrowth: number;
    blitzStartGold: number;
    /** Blitz: share of the usual grace before rivals may attack. */
    blitzGrace: number;
    sandboxStartGold: number;
  };
  map: {
    width: number;
    height: number;
    colonies: number;
    startJitter: number;
    waterShare: number;
    mountainShare: number;
    forestShare: number;
    rivers: number;
    riverMaxLength: number;
    /** Gold a colony finds when its city grows onto Treasure. */
    treasureGold: number;
  };
  growth: {
    localEdgeRatePerSecond: number;
    pressureRatePerSecond: number;
    /** How many houses the Center Tower counts as in the pressure model. */
    pressureTowerWeight: number;
    vigorMin: number;
    vigorMax: number;
    towerVigor: number;
    forestMultiplier: number;
    /** D25: colonies smaller than this grow faster... */
    comebackSize: number;
    /** ...by up to this share, fading out as they reach that size. */
    comebackBonus: number;
    /** Sprawl: a colony of this many squares grows at half speed... */
    sprawlSize: number;
    /** ...and this sets how sharply it slows beyond that. */
    sprawlPower: number;
  };
  /** The ages: each opens at a time in the game, and research offers only what its age (or an earlier one) knows. */
  ages: Array<{ name: string; discoveries: number }>;
  research: {
    /** Science for the first draw. */
    baseCost: number;
    /** Each later draw costs this many times the one before (D18). */
    costGrowth: number;
    rerollCost: number;
    /** Past this much science a discovery's price climbs far more slowly: the excess is raised to softCapPower. */
    softCap?: number;
    softCapPower?: number;
    /** How many options a discovery offers. */
    offerSize: number;
    /** Chance that an option is a rare general modifier instead of a new building. */
    modifierChance: number;
    /** Instead of a discovery, a colony may take this much more city growth (+0.08 = +8%). */
    growthChoice: number;
    /** Each growth choice also moves the size where growth halves this much further out (0.12 = +12%). */
    growthSprawl?: number;
    /** How likely a money or science building is to come up, against 1 for any other building. */
    incomeWeight: number;
    /** The same for the modifiers that raise gold or science, against 1 for other modifiers. */
    incomeModifierWeight: number;
    /** Picks needed to open tiers 2 and 3 (0 = everything is open from the start). */
    tier2Picks: number;
    tier3Picks: number;
  };
  economy: {
    startGold: number;
    /** D7: every house yields a flat amount of gold. */
    houseGoldPerSecond: number;
    /** D7: the tower's base income, so no colony sits at zero. */
    towerGoldPerSecond: number;
    /** D8 (revised): a farm earns gold itself... */
    farmGoldPerSecond: number;
    /** ...plus this much for every farm of the same colony touching it, so farms belong in groups. */
    farmNeighbourBonus: number;
    researchSciencePerSecond: number;
    /** Gold a colony gets for every forest square its city grows onto (the lumber). */
    lumberGold: number;
    /** Extra share of a house's gold when it touches a mountain (a quarry) or water (a fishing village). */
    terrainHouseBonus: number;
    /** Each copy of a money or science building costs this share more than the last (farms and markets excepted). */
    copyPriceRise?: number;
  };
  buildings: {
    wall: BuildingTuning;
    farm: BuildingTuning;
    research: BuildingTuning;
    crossbow: BuildingTuning;
    barracks: BuildingTuning;
    kennel: BuildingTuning;
  };
  health: {
    tower: number;
    house: number;
    wall: number;
    farm: number;
    research: number;
    crossbow: number;
    barracks: number;
    kennel: number;
  };
  combat: {
    /** D9: a new building starts at this share of its health... */
    buildStartHealth: number;
    /** ...and takes this long to finish. It does nothing until then. */
    buildSeconds: number;
    /** Army buildings take much longer to finish. */
    armyBuildSeconds?: number;
    /** D4: how long a destroyed square stays rubble. */
    rubbleSeconds: number;
    /** D16: how long a fallen colony's squares stay rubble. */
    defeatRubbleSeconds: number;
    /** Paths are recomputed at most this often. */
    navIntervalTicks: number;
    /** Pathfinding assumes this many units share the work of breaking a square. */
    breachGroup: number;
    /** Squares of a colony that is not the target cost this many times more to break through. */
    thirdPartyPenalty: number;
    aggroRange: number;
    /** Units on Hold defend a wider area around themselves. */
    holdAggroRange: number;
    meleeRange: number;
    forestSpeed: number;
    mountainSpeed: number;
    /** How far (in squares) attacking units go out of their way to trample an enemy farm. */
    farmDetour: number;
    /** On Hold, how far a unit goes to hunt down an intruder on its colony's land. */
    defendRange: number;
    /** Whatever the order, a unit on home ground turns on intruders this close. */
    guardRange: number;
    /** On Hold, enemies this many squares from the colony's land already count as intruders. */
    defendMargin: number;
    /** Share of an ordinary soldier's damage that reaches a tower (siege does full damage). */
    towerHardness: number;
    /** Share of damage from afar (shots, shells, missiles, spells, disasters) the Center Tower takes. */
    towerRangedShare?: number;
    /** Seconds a square must go untouched before it starts to mend. */
    regenDelaySeconds: number;
    /** Share of full health a building or house mends per second; and the Center Tower. */
    regenPerSecond: number;
    towerRegenPerSecond: number;
    /** Share of full health every unit mends per second, always. */
    unitRegenPerSecond?: number;
    /** Share of a fallen colony's gold its attackers plunder. */
    plunderShare: number;
  };
  defence: {
    crossbow: DefenceTuning;
    tower: DefenceTuning;
  };
  /** Every unit type, keyed by catalog name (see UNIT_KEY in catalog.ts). */
  units: Record<string, UnitTuning> & { shield: UnitTuning; hound: UnitTuning };
  /** Barbarian camps (camps.ts). Arrays are by tier (1 to 3). */
  camps: {
    hp: number[];
    guards: number[];
    /** Guards' health and damage, against the same unit in a colony's army. */
    guardHealth: number[];
    guardDamage: number[];
    /** Guards never go further than this from their camp... */
    leash: number;
    /** ...and go for colony units this close to it. */
    sight: number;
    /** Seconds between new guards while the camp is left alone, and how long "alone" means. */
    respawnSeconds: number;
    quietSeconds: number;
    /** Share of its health a camp left alone mends per second. */
    regenPerSecond: number;
    /** Raids: none before this many seconds; then one every so often (min, max), against a city this near. */
    raidGraceSeconds?: number;
    raidEverySeconds?: number[];
    raidReach?: number;
    /** How long a raid lasts before the band heads home. */
    raidSeconds?: number;
    /** Champions: how far from the Center Tower they fight, and seconds before a fallen one returns. */
    championReach: number;
    championBackSeconds: number;
  };
  /** Wharves and their fishing boats (sea.ts). */
  sea: {
    /** Fishing boats each Wharf keeps afloat, and seconds to build a new one. */
    fishBoats: number;
    boatSeconds: number;
    /** Seconds spent fishing at the spot, and how far out (in squares) it may be. */
    fishSeconds: number;
    fishReach: number;
    /** Gold a catch brings home: a base, plus this much for every square out from the Wharf. */
    fishGold: number;
    fishPerSquare: number;
  };
  /** Buildings that research unlocks, by catalog key. */
  unlockables: Record<string, UnlockTuning>;
  /** The builder AI that runs rival colonies. It plays by the same rules and prices as the player. */
  ai: {
    intervalSeconds: number;
    minHouses: number;
    /** It keeps at least this share of its squares as houses. */
    minHouseShare: number;
    farmShare: number;
    squaresPerResearch: number;
    maxResearch: number;
    baseCrossbows: number;
    squaresPerCrossbow: number;
    maxCrossbows: number;
    squaresPerBarracks: number;
    maxBarracks: number;
    squaresPerKennel: number;
    maxKennels: number;
    /** Colony size at which it starts walling in its tower. */
    keepAtSize: number;
    /** How often it reconsiders its military order. */
    orderIntervalSeconds: number;
    /** It never attacks before this much game time has passed. */
    attackAfterSeconds: number;
    /** Smallest army it will attack with (a shield unit counts 3, a hound 1). */
    attackMinStrength: number;
    /** It attacks once its army has reached this share of what its buildings can support. */
    attackReadyShare: number;
    /** It retreats to regroup when its army falls below this share of what it set out with. */
    retreatShare: number;
    /** It calls its army home when this many enemy units are near its tower. */
    recallThreat: number;
    /** By difficulty (normal, hard, brutal): multiplier on rivals' gold and science. */
    levelIncome: number[];
    /** By difficulty: multiplier on how long rivals wait before their first attack. */
    levelAttackDelay: number[];
    /** Extra gold each rival starts with, by difficulty. */
    levelStartGold: number[];
    /** No rival attacks before this many seconds (times the difficulty's delay); after that, whenever its army is ready. */
    graceSeconds: number;
    /** How long (seconds) a rival remembers who attacked it. */
    grudgeSeconds: number;
    /** After this many seconds every rival attacks with a smaller share of its full army. */
    lateGameSeconds: number;
    /** From this many seconds rivals keep adding army buildings, ramping up by one more lot every spamRampSeconds, up to spamMax times the usual. */
    spamSeconds?: number;
    spamRampSeconds?: number;
    spamMax?: number;
    /** From this many seconds rivals reach for game enders (silos, nukes, titans, dragons, aircraft...), more each endgameRampSeconds, up to endgameMax. */
    endgameSeconds?: number;
    endgameRampSeconds?: number;
    endgameMax?: number;
    /** A colony with this many attacking towers counts as fortified: rivals answer with siege. */
    fortifiedTowers: number;
    /** By difficulty: rivals' units' health and damage. */
    levelArmy?: number[];
    /** Coalitions against the leader (coalition.ts). Arrays are by difficulty. */
    coalition?: {
      /** The leader's size against the average of the rest before the others band together. */
      leadRatio: number[];
      /** Seconds the members hold their troops back to mass them before marching together. */
      warnSeconds: number;
      /** Seconds the members keep pressing the attack, whatever their losses. */
      holdSeconds: number;
      firstSeconds: number[];
      everySeconds: number[];
      maxMembers: number[];
    };
    /** War campaigns (campaign.ts). Arrays are by difficulty. */
    campaign?: {
      /** Seconds before a rival's first campaign. */
      firstSeconds: number[];
      /** Seconds between one campaign's end and the next. */
      everySeconds: number[];
      /** Seconds spent arming (army buildings first, troops held at home). */
      armSeconds: number;
      /** Seconds the march lasts at most. */
      marchSeconds: number;
      /** While arming, it wants this many times its usual army buildings. */
      armyBoost: number[];
      /** On the march it only falls back once below this share of the army it set out with. */
      retreatShare: number;
      /** Chance that a second rival joins the campaign. */
      joinChance: number[];
    };
  };
}

/**
 * What research modifiers can change about a colony. They are deliberately general: they touch
 * every unit, every tower, every building, all gold or all science — never one unit type.
 * Multipliers start at 1, additions at 0.
 */
export interface Mods {
  /** All units. */
  unitSpeed: number;
  unitDamage: number;
  unitHealth: number;
  /** All army buildings: time to raise a unit, and units each one supports (added). */
  spawnTime: number;
  armySize: number;
  /** All units' damage against squares. */
  siege: number;
  /** Above 0: units cross forest and mountains at full speed. */
  roads: number;
  /** All towers, the Center Tower included. Range is added. */
  towerRange: number;
  towerDamage: number;
  towerReload: number;
  /** All buildings and walls (not houses, not the Center Tower). */
  structureHealth: number;
  /** The Center Tower's health. */
  towerHealth: number;
  /** All gold and all science income. */
  gold: number;
  science: number;
  /** Time for new buildings to finish. */
  buildTime: number;
  /** Multiplier on the city's growth (the growth choice on a discovery card adds to it). */
  growth: number;
  /** Multiplier on every building's price. */
  cost: number;
  /** Multiplier on what houses earn. */
  houseGold: number;
  /** Multiplier on how fast untouched squares repair themselves. */
  regen: number;
  /** Health every unit heals each second. */
  unitRegen: number;
  /** Multiplier on the health of walls (on top of structureHealth). */
  wallHealth: number;
  /** Squares closer enemy towers must be before they can see this colony's units. */
  stealth: number;
}

/** What a colony is not getting because some of its squares are cut off from the tower (D5). */
export interface Dormant {
  cells: number;
  houses: number;
  farms: number;
  farmLinks: number;
  research: number;
}

export interface Unit {
  id: number;
  owner: number;
  type: number;
  /** Position in cell units; (3.5, 2.5) is the centre of cell (3, 2). */
  x: number;
  y: number;
  hp: number;
  /** The barracks or yard that supports this unit, or -1 once it is destroyed. */
  home: number;
  /** Ticks until this unit may strike again. */
  cooldown: number;
  /** 1 when last moving right, -1 when moving left. Cosmetic only. */
  facing: number;
  /** After a chase was blocked by water or buildings: no chasing again before this tick. */
  noChaseUntil?: number;
  /** Frost: slowed until this tick, to this share of its speed. */
  slowUntil?: number;
  slowFactor?: number;
  /** Tesla Coil, EMP Tower: stunned (does nothing at all) until this tick. */
  stunUntil?: number;
  /** Beacon Tower: lit up by a flare until this tick; every tower of the marker's colony hits it harder. */
  markedUntil?: number;
  /** The colony whose Beacon marked it. */
  markedBy?: number;
  /** Dread Totem: running away from (fleeX, fleeY) until this tick. */
  fleeUntil?: number;
  fleeX?: number;
  fleeY?: number;
  /** Health at the start of the last tick: a spearman throws when it drops. */
  lastHp?: number;
  /** Champions: no new special before this tick. */
  spearReady?: number;
  /** Spearman: has thrown his only spear, and fights on bare-handed. */
  spent?: boolean;
  /** Under one of its colony's banners this tick (hits harder and moves faster). */
  inspired?: boolean;
  /** Knight: ticks spent moving since the last strike. */
  charge?: number;
  /** Bomber: the square it is flying to bomb (-1 = none chosen yet). */
  target?: number;
  /** Zombies: blocked, so shambling sideways until this tick. */
  wanderUntil?: number;
  /** Lanes: the turning point this unit marches to before joining the common path (laneX < 0: none). */
  laneX?: number;
  laneY?: number;
  /** The colony the lane was chosen against (0 while holding), and ticks the unit has been blocked on it. */
  laneFor?: number;
  laneStuck?: number;
  /** A detour round water: the cell it leads to, the next cell to step to (-1: no way round), and when it was worked out. */
  pathGoal?: number;
  pathStep?: number;
  pathTick?: number;
  /** Healers and bearers on the attack: the id of the front-line fighter they keep with. */
  buddy?: number;
  /** A dragon on the attack: the order it is flying for, and since when (it strays more as time goes on). */
  flightFor?: number;
  flightSince?: number;
  /** Current heading, so units turn smoothly instead of snapping between grid directions. */
  vx?: number;
  vy?: number;
  /** Barbarians: the camp (index into s.camps) this unit guards. Champions have home -2 - slot. */
  camp?: number;
  /** Barbarians out on a raid: the colony they are raiding (0 / undefined: at their post). */
  raid?: number;
  raidUntil?: number;
  /** Dragging a landmark home: the cell it was found on (-1 / undefined: not dragging). */
  drag?: number;
  /** Champions: where they are on their patrol loop round the city (an angle). */
  patrol?: number;
  /** Bombers and drones: the colony they were last sent at, which they keep striking on Hold. */
  strikeAt?: number;
  /**
   * Where this unit was sent, kept until that target falls: a colony id, or minus a camp's
   * order number (-1 for the first camp). 0 or unset: on Hold, free to take the next order.
   */
  assign?: number;
  /** Warships roaming the coasts: the water they are making for (-1 none), and when to pick anew. */
  roam?: number;
  roamUntil?: number;
  /** Warships: the enemy square they are shelling, kept until it falls or is out of reach. */
  shellAt?: number;
  /** Cosmetic: the tick this unit last fired (for recoil). */
  firedAt?: number;
  /** Warlord's leap: where it lands, and the tick it lands. */
  leapX?: number;
  leapY?: number;
  leapUntil?: number;
  /** Skeletons: the tick they crumble. */
  expires?: number;
}

/** Shortest-time fields for one colony's units. Derived data: rebuilt whenever the map changes. */
export interface ColonyNav {
  /** To the target colony's Center Tower (shield units). */
  tower: Float32Array | null;
  /** To the nearest poorly defended enemy house (hounds). */
  raid: Float32Array | null;
  /** To the target's tower for sappers, who can blast through mountains on the way. */
  rock?: Float32Array | null;
  /** Back to this colony's own barracks and yards (Hold order). */
  home: Float32Array | null;
  /** To the ground around the barbarian camp it was sent against. */
  camp?: Float32Array | null;
  /** Warships, over water only: to the target's coast, and back to the water by their own yards. */
  sea?: Float32Array | null;
  seaHome?: Float32Array | null;
  /** Tick at which `home` was last rebuilt. */
  homeTick?: number;
  /** Fields for targets some units are still committed to after the order changed (by assignment). */
  held?: Map<number, ColonyNav>;
}

export interface Colony {
  /** 1-based; 0 in the owner grid means "nobody". */
  id: number;
  alive: boolean;
  /** Top-left cell of the 2x2 Center Tower. */
  tower: number;
  /** All four cells of the Center Tower. Each one is a growth source. */
  towerCells: number[];
  /** The tower is one structure with one pool of health. */
  towerHp: number;
  /** Seconds until the tower may shoot again. */
  towerReload: number;
  houses: number;
  /** Total converted buildings. */
  buildings: number;
  /** Converted buildings per Kind. */
  counts: number[];
  gold: number;
  science: number;
  /** Farm adjacencies, counted once per farm: two farms side by side make 2. */
  farmLinks: number;
  /** D12: 0 = Hold, otherwise the id of the colony under attack. */
  order: number;
  /** While holding: the barbarian camp the army is sent against (index + 1), or 0. */
  campOrder: number;
  /** The landmark load (its id) this colony's haulers are dragging home, or 0. */
  haul?: number;
  /** The tick the last order was given: units pick it up one by one over the next second. */
  orderTick?: number;
  /** Champions won from camps: each one's type, and the tick a fallen one returns (0 = standing). */
  champions: Array<{ type: number; back: number }>;
  /** Two champions to choose from, after destroying a camp (null: none on offer). */
  championOffer: number[] | null;
  /** AI bookkeeping: army strength when the current attack set out (0 while holding). */
  launchStrength: number;
  /** What this colony found beside its start: mountains, lake, forest or plains (empty on test boards). */
  flavour: string;
  /** AI: the colony that last attacked this one, and the tick until which it holds the grudge. */
  grudge: number;
  grudgeUntil: number;
  /** AI: its war campaign (campaign.ts): 0 none, 1 arming (building army, holding it at home), 2 marching. */
  campaign: number;
  /** AI: the colony the campaign is against. */
  campaignTarget: number;
  /** AI: the tick the campaign's current stage ends. */
  campaignUntil: number;
  /** AI: the tick its next campaign begins (0 = not yet scheduled). */
  nextCampaign: number;
  /** The last tick some rival began a campaign against this colony. */
  targetedAt: number;
  /** AI only: the playstyle this rival follows (an index into DOCTRINES in ai.ts), or -1. */
  doctrine: number;
  mods: Mods;
  /** Ids of the research options taken (gold rewards are not recorded). */
  picks: string[];
  /** Draws earned so far; sets the next threshold. */
  drawsEarned: number;
  /** Draws earned but not yet chosen (D17: a choice is banked, never forced). */
  pendingDraws: number;
  /** This colony's age, 1 (Medieval) to 4 (Modern): reached by the number of its discoveries. */
  age: number;
  /** A breakthrough is owed: the next offer comes only from the buildings of this age (0 = none). */
  ageOffer: number;
  /** Times this colony took faster growth instead of a discovery (they count towards the next age too). */
  boosts: number;
  /** Re-rolls since this colony last took a discovery: each one costs 10% more. */
  rerolls?: number;
  /** The options currently on offer, or null. */
  offer: string[] | null;
  /** Buildings research has unlocked, by Kind. */
  unlocked: number[];
  /** Houses touching a mountain or water (they earn a bonus), counted once a second. */
  terrainHouses: number;
  /** Gold and science per second from money and science buildings, worked out each tick. */
  bonusGold: number;
  bonusScience: number;
  /** Territory changed: cut-off squares must be worked out again. */
  linkDirty: boolean;
  dormant: Dormant;
  /** Banked growth for the pressure model. */
  pool: number;
  /** Cells of this colony that can still grow (dense list, order is deterministic). */
  edge: number[];
  nav: ColonyNav;
}

export interface GameState {
  width: number;
  height: number;
  /** The map loops at its edges (a torus): only on the Endless World map. */
  wrap: boolean;
  /** Which kind of map this is (wilds, seas, highlands, endless; or custom for test boards). */
  mapType: string;
  /** This map's own name, from the shape and climate it rolled ("Frozen Archipelago"). */
  mapTitle: string;
  /** Barbarian camps, and which camp's stockade stands on each cell (index + 1; 0 none). */
  camps: Camp[];
  campAt: Uint8Array;
  /** The ground around each standing camp (index + 1): no city grows there. */
  campZone: Uint8Array;
  /** Landmark on each cell, until a city grows onto it: 0 none, 1 Ancient Ruins, 2 Treasure. */
  feature: Uint8Array;
  /** How each square looks (0 temperate, 1 snow, 2 desert, 3 marsh, 4 autumn). Looks only. */
  biome: Uint8Array;
  seed: number;
  tick: number;
  /** State of the single seeded random generator. */
  rng: number;
  model: GrowthModel;
  terrain: Uint8Array;
  owner: Uint8Array;
  kind: Uint8Array;
  /** Health of houses and buildings. Tower cells use their colony's towerHp instead. */
  hp: Float32Array;
  /** For a building: the tick it is finished (D9). For rubble: the tick it clears (D4). */
  readyTick: Int32Array;
  /** Per-building clock in seconds: spawn progress for barracks, reload for crossbow towers. */
  timer: Float32Array;
  /** Per-square growth rate multiplier: "each square grows at a somewhat randomised rate". */
  vigor: Float32Array;
  /** Index of each cell in its colony's edge list, or -1. */
  edgePos: Int32Array;
  /** Cells that change with time: buildings under construction and rubble. */
  pending: number[];
  inPending: Uint8Array;
  /** 1 for squares cut off from their Center Tower (D5). */
  cutOff: Uint8Array;
  /** Cells holding a building that acts every tick: towers, barracks, yards, money and science buildings. */
  military: number[];
  /** Obelisk: id of the unit its beam is locked on (0 = none), and how long it has held it. */
  lock: Int32Array;
  heat: Float32Array;
  units: Unit[];
  nextUnitId: number;
  navDirty: boolean;
  navTick: number;
  /** Colonies run by the AI. */
  bots: number[];
  /** Whether AI colonies may give attack orders. Off = they only build and defend. */
  aiAttacks: boolean;
  /** Rival difficulty: 0 normal, 1 hard, 2 brutal. Harder rivals earn more and attack sooner. */
  aiLevel: number;
  /** Whether anyone has built an Airfield yet (then every colony learns Anti-Air). */
  airborne: boolean;
  /** The tick each square was last hit, for regeneration. */
  lastHit: Int32Array;
  /** Missiles and nukes in the air: they land (and do their damage) on tick `land`. */
  strikes: Strike[];
  /** Shells, boulders and fireballs in flight. */
  shells: Shell[];
  /** Fisheries: gold their boats have landed, and the tick the Fishery was finished, by cell. */
  catches?: Record<number, [number, number]>;
  /** Landmarks being dragged home (see hauls.ts), and the next load's id. */
  loads: Load[];
  nextLoadId: number;
  /** Napalm: patches of burning ground. */
  fires: Fire[];
  /** Natural disasters under way, whether they happen at all, and when the next one comes. */
  disasters: Disaster[];
  disastersOn: boolean;
  nextDisaster: number;
  /** Rivals banding together against the leader (see coalition.ts), and when the next one may form. */
  coalition: { target: number; members: number[]; launch: number; until: number; band: number } | null;
  nextCoalition: number;
  /** The game mode (see modes.ts). */
  mode: 'conquest' | 'laststand' | 'goldrush' | 'apocalypse' | 'blitz' | 'sandbox';
  /** Apocalypse: waves of the dead so far, and the tick the next one rises. */
  wave: number;
  nextWave: number;
  /**
   * Apocalypse: for each colony (by id - 1), how many steps over open, unowned ground each
   * square is from that colony's land (0 on it, -1 where the dead cannot reach it). The dead
   * rise only where they can reach a city, and follow this in.
   */
  deadFields: Array<Int16Array | null>;
  /** The colony that met the mode's goal (0 while nobody has). */
  winner: number;
  colonies: Colony[];
}

export type Command =
  | { type: 'convert'; owner: number; cell: number; to: number }
  /** D12: target 0 means Hold; otherwise attack that colony. */
  | { type: 'order'; owner: number; target: number }
  /** Take option `choice` (0 or 1) of the current research offer. */
  | { type: 'research'; owner: number; choice: number }
  /** Pay gold for a fresh research offer. */
  | { type: 'reroll'; owner: number }
  /** Send the army against a barbarian camp (index + 1; 0 calls it off). */
  | { type: 'raid'; owner: number; camp: number }
  /** Send a few troops to drag the landmark on this cell home (again: call them back). */
  | { type: 'haul'; owner: number; cell: number }
  /** Take champion `choice` (0 or 1) of the current offer. */
  | { type: 'champion'; owner: number; choice: number };

/** A warhead in flight, from a Missile Silo or a Nuke Silo. */
export interface VolcanoTuning {
  seconds: number;
  eruptEvery: number;
  reach: number;
  damage: number;
  radius: number;
  unitDamage: number;
  flightSeconds: number;
}

export interface Strike {
  owner: number;
  /** The colony it was fired at. */
  victim: number;
  x0: number;
  y0: number;
  x: number;
  y: number;
  launch: number;
  land: number;
  radius: number;
  damage: number;
  nuke: boolean;
  /** A volcano's burning rock (owned by nobody: it hits everyone, units included; a Titan's volcano spares its own colony). */
  meteor?: boolean;
  /** A burning rock: what it does to each unit it lands on. */
  unitDamage?: number;
}

/**
 * A shell, boulder or fireball in the air. It does its damage when it lands, a few ticks after
 * it was fired, so the hit and the explosion you see happen together.
 */
export interface Shell {
  owner: number;
  x: number;
  y: number;
  land: number;
  radius: number;
  /** Damage to enemy ground units within the radius (armour applies unless it pierces). */
  units: number;
  /** Damage to enemy squares within the radius (half at the rim). */
  squares: number;
  pierce: boolean;
  /** The unit aimed at (takes full damage; the rest take `falloff` of it). 0 = none. */
  target: number;
  falloff: number;
  /** Fired by a tower: tower rules apply (shields, Hex auras). */
  tower: boolean;
  /** A tower inside a Hex aura fired it: its kills rise for this colony. */
  hex: number;
  style: BlastStyle;
  /** Also hits aircraft (SAM missiles). */
  air?: boolean;
  /** Mortar and cannon shells: chilled (frozen) enemies take extra damage — the Shatter combo. */
  shatter?: boolean;
  /** Napalm: leaves burning ground where it lands. */
  fire?: { seconds: number; dps: number };
  /** Aimed at a barbarian camp's stockade (camp index + 1): it takes `campDamage` on landing. */
  camp?: number;
  campDamage?: number;
  /** Follows its target unit, so it lands on it wherever it has got to. */
  homing?: boolean;
}

export type DisasterKind = 'volcano' | 'tornado' | 'hail' | 'fog' | 'blizzard' | 'sandstorm' | 'miasma' | 'wildfire';

/**
 * A rare natural disaster, owned by nobody, hurting everybody:
 *   volcano  a mountain that erupts, lobbing burning rocks onto the land around it
 *   tornado  a twister that wanders across the land, tearing up squares and flinging units
 *   hail     a storm cloud that pounds the squares under it and slows everyone beneath
 *   fog      a thick fog: towers inside it see only part of their usual distance
 */
export interface Disaster {
  kind: DisasterKind;
  x: number;
  y: number;
  start: number;
  until: number;
  /** Volcano: its mountain square, and the tick of its next eruption. */
  cell?: number;
  /** A fallen Titan's volcano: the colony whose Titan woke it. Its rocks spare that colony. */
  owner?: number;
  next?: number;
  /** Wildfire: the squares burning now, and the tick each caught fire; and how many have burnt. */
  cells?: number[];
  lit?: number[];
  burnt?: number;
  /** Tornado: which way it is heading. */
  vx?: number;
  vy?: number;
  radius: number;
}

/** A landmark (1 Ancient Ruins, 2 Treasure) being dragged across the land by some colony's troops. */
export interface Load {
  id: number;
  feature: number;
  x: number;
  y: number;
  /** The colony pulling it now (0: nobody). */
  owner: number;
  /** Walks the way a unit would, so the load goes round water and rock. */
  body: Unit;
  /** Which way it is being dragged (smoothed), so its crew walks out ahead of it. */
  hx?: number;
  hy?: number;
  /** A rival's square in its way home, which its crew must break before it can go on. */
  blocked?: number;
  /** Ticks in a row it has sat still with a crew on it (stuck for good, they let it go). */
  still?: number;
  /** Given up as stuck: rivals leave it alone until this tick. */
  restUntil?: number;
}

/** Napalm: a patch of burning ground that hurts every enemy ground unit standing in it. */
export interface Fire {
  owner: number;
  x: number;
  y: number;
  radius: number;
  until: number;
  dps: number;
}

export type ShotStyle =
  | 'bolt'
  | 'ballista'
  | 'lightning'
  | 'cannon'
  | 'arrow'
  | 'spear'
  | 'rock'
  | 'missile'
  | 'magic'
  | 'rail'
  | 'hex'
  | 'sniper'
  | 'gun'
  | 'mortar'
  | 'napalm'
  | 'rocket'
  | 'sam'
  | 'tesla'
  | 'laser'
  | 'flame'
  | 'flare'
  | 'ion'
  | 'meteor'
  | 'flak';
export type BlastStyle = 'flak' | 'quake' | 'fire' | 'frost' | 'heal' | 'cannon' | 'magic' | 'hex' | 'nuke' | 'emp' | 'tesla' | 'napalm' | 'fear' | 'terrain' | 'meteor';

export type SimEvent =
  | { type: 'eruption'; owner: number; x: number; y: number; radius: number }
  | { type: 'grow'; cell: number; owner: number; clearedForest: boolean; timber?: number }
  | { type: 'convert'; cell: number; owner: number; to: number }
  | { type: 'hit'; cell: number }
  | { type: 'destroy'; cell: number; owner: number; kind: number }
  | { type: 'clear'; cell: number }
  /** `ticks`: how long it is in the air, for shots whose damage waits for the landing. */
  | { type: 'shot'; x0: number; y0: number; x1: number; y1: number; owner: number; style?: ShotStyle; ticks?: number }
  /** An area effect: a flame burst, a frost pulse, a healing pulse or a cannon blast. */
  | { type: 'blast'; x: number; y: number; radius: number; style: BlastStyle }
  | { type: 'unitDied'; x: number; y: number; owner: number; unitType: number }
  /** A city grew onto a landmark: Ancient Ruins (a free discovery) or Treasure (gold). */
  | { type: 'landmark'; cell: number; owner: number; feature: number; gold: number }
  /** A new age began for everyone. */
  | { type: 'age'; owner: number; age: number }
  /** A colony built the first Airfield: everyone learns Anti-Air. */
  | { type: 'airborne'; owner: number }
  /** Someone met the game mode's goal and won. */
  | { type: 'modeWin'; owner: number; reason: string }
  /** Apocalypse: a wave of the dead rose. */
  | { type: 'wave'; wave: number; count: number }
  /** A zombie clawed its way out of the ground here. */
  | { type: 'rise'; x: number; y: number }
  /** A warhead left its silo; it lands `ticks` later at (x, y). */
  | { type: 'launch'; owner: number; victim: number; x: number; y: number; nuke: boolean }
  /** A nuke went off. */
  | { type: 'nuke'; owner: number; victim: number; x: number; y: number }
  /** A missile or nuke that landed under a Shield Generator's dome and was (mostly) stopped. */
  | { type: 'intercept'; owner: number; victim: number; x: number; y: number; nuke: boolean }
  /** A Hex Tower bewitched an enemy unit: it now fights for `owner`. */
  | { type: 'charm'; owner: number; from: number; x: number; y: number }
  /** A Teleport Tower flung a unit from (x0, y0) to (x1, y1). */
  | { type: 'teleport'; x0: number; y0: number; x1: number; y1: number; owner: number }
  /** Rivals band together against `target`: they gather (marching at `launch`), then march. */
  | { type: 'coalition'; phase: 'gather' | 'march'; target: number; members: number[]; launch: number }
  /** A natural disaster begins, near colony `near` (0 if none). */
  | { type: 'disaster'; kind: DisasterKind; x: number; y: number; near: number }
  /** Napalm set the ground burning here (`wild`: twice as hot, next to a Flame Tower). */
  | { type: 'fire'; x: number; y: number; radius: number; seconds: number; owner: number; wild: boolean }
  /** A healer mended its friends: `amount` health in all, around (x, y). */
  | { type: 'mend'; x: number; y: number; amount: number; owner: number }
  /** The ground itself changed (a sapper blasted a mountain away). */
  | { type: 'terrain'; cell: number }
  /** A unit was cut by the Thorn Wall it struck. */
  | { type: 'thorns'; x: number; y: number; owner: number }
  /** A hound looted gold from a house it destroyed. */
  | { type: 'loot'; x: number; y: number; owner: number; gold: number }
  /** A unit swung at something: an enemy unit or square at (tx, ty). */
  | { type: 'strike'; id: number; x: number; y: number; tx: number; ty: number; owner: number; heavy: boolean }
  /** A colony fell. `by`: the colonies attacking it, who shared `plunder` gold from its treasury. */
  | { type: 'defeat'; owner: number; by: number[]; plunder: number }
  /** A colony changed its military order. target 0 = Hold. */
  | { type: 'order'; owner: number; target: number }
  | { type: 'research'; owner: number; id: string }
  /** A barbarian camp fell to `owner`. */
  | { type: 'campDestroyed'; camp: number; owner: number; x: number; y: number }
  /** A champion took its post (or came back) beside `owner`'s tower. */
  | { type: 'champion'; owner: number; unitType: number; x: number; y: number };

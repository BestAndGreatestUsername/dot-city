// Browser entry point: owns the clock, input and interface. All rules live in src/sim.

import { rate } from './render/format';
import '@fontsource/pixelify-sans/400.css';
import '@fontsource/pixelify-sans/600.css';
import '@fontsource/silkscreen/400.css';
import '@fontsource/silkscreen/700.css';
import './ui/style.css';

import tuningJson from './data/tuning.json';
import { terrainRGB } from './render/biomes';
import { COLONY } from './render/palette';
import { Renderer } from './render/renderer';
import { SoundSystem, type Listener } from './audio/audio';
import { doctrineOf } from './sim/ai';
import { MAP_NAMES, MAP_TYPES, mapTypeFor, type MapType } from './sim/mapgen';
import { MODES, modeInfo, modeLeader, type GameMode } from './sim/modes';
import { enableDisasters } from './sim/disasters';
import { drawMapPreview, iconOf, Logo } from './ui/title';
import {
  categoryOf,
  isLocked,
  isProducer,
  isTower,
  kindOfKey,
  PRODUCES,
  towerRange,
  UNIT_KEY,
  UNLOCK_KEY,
  unitTuning,
  unlockTuning,
  type Category,
  ECONOMY,
  SCIENCE,
} from './sim/catalog';
import { catchPerSecond } from './sim/sea';
import { buildingYield, canAfford, costOf, earningAt, rises, farmYieldAt, goldPerSecond, sciencePerSecond } from './sim/economy';
import { healthAt, isActive, maxHealth, maxHealthAt, towerMaxHealth } from './sim/health';
import { nextThreshold, rerollCost, RESEARCH, researchOption } from './sim/research';
import { hashString } from './sim/rng';
import { applyCommand, canConvertTo, step } from './sim/sim';
import { colonySize, createGame, isGrowable, isSource, ownFarmNeighbours } from './sim/state';
import { guardMaxHp } from './sim/camps';
import { Kind, Terrain, UnitType, type BlastStyle, type GameState, type GrowthModel, type ShotStyle, type SimEvent, type Tuning, type Unit } from './sim/types';

const tuning = tuningJson as Tuning;
const PLAYER = 1;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvas = $<HTMLCanvasElement>('view');
const renderer = new Renderer(canvas, tuning);
/** Day and night is a matter of taste, kept between games. */
const DAYNIGHT_KEY = 'dot-city-daynight';
renderer.dayNight = localStorage.getItem(DAYNIGHT_KEY) !== 'off';

interface Tool {
  kind: number;
  name: string;
  label: string;
}

/** The hotbar, one tab per category. Locked buildings show up too, so the tech tree is visible. */
const TABS: Array<{ id: Category; name: string; key: string; tools: Tool[] }> = [
  {
    id: 'economy',
    name: 'ECONOMY',
    key: 'z',
    tools: [
      { kind: Kind.Farm, name: 'FARM', label: 'Farm' },
      { kind: Kind.TradingPost, name: 'TRADE POST', label: 'Trading Post' },
      { kind: Kind.Mine, name: 'MINE', label: 'Mine' },
      { kind: Kind.Market, name: 'MARKET', label: 'Market' },
      { kind: Kind.Bank, name: 'BANK', label: 'Bank' },
      { kind: Kind.Plaza, name: 'PLAZA', label: 'Plaza' },
      { kind: Kind.PowerPlant, name: 'POWER', label: 'Power Plant' },
      { kind: Kind.Granary, name: 'GRANARY', label: 'Granary' },
      { kind: Kind.Exchange, name: 'EXCHANGE', label: 'Stock Exchange' },
      { kind: Kind.OilDerrick, name: 'OIL', label: 'Oil Derrick' },
      { kind: Kind.Mall, name: 'MALL', label: 'Shopping Mall' },
      { kind: Kind.Colossus, name: 'COLOSSUS', label: 'Colossus' },
      { kind: Kind.Harbor, name: 'HARBOR', label: 'Harbor' },
      { kind: Kind.Wharf, name: 'FISHERY', label: 'Fishery' },
      { kind: Kind.Causeway, name: 'CAUSEWAY', label: 'Causeway Works' },
      { kind: Kind.Terraformer, name: 'TERRAFORM', label: 'Terraformer' },
    ],
  },
  {
    id: 'science',
    name: 'SCIENCE',
    key: 'x',
    tools: [
      { kind: Kind.Research, name: 'RESEARCH', label: 'Research building' },
      { kind: Kind.Library, name: 'LIBRARY', label: 'Library' },
      { kind: Kind.Observatory, name: 'STARGAZE', label: 'Observatory' },
      { kind: Kind.Academy, name: 'ACADEMY', label: 'Academy' },
      { kind: Kind.PrintingPress, name: 'PRESS', label: 'Printing Press' },
      { kind: Kind.Alchemist, name: 'ALCHEMY', label: 'Alchemist' },
      { kind: Kind.University, name: 'UNIVERSITY', label: 'University' },
      { kind: Kind.SpyDen, name: 'SPIES', label: 'Spy Den' },
      { kind: Kind.DataCenter, name: 'DATA', label: 'Data Center' },
      { kind: Kind.Archive, name: 'ARCHIVE', label: 'Archive' },
      { kind: Kind.GreatLibrary, name: 'GREAT LIB', label: 'Great Library' },
    ],
  },
  {
    id: 'defence',
    name: 'DEFENCE',
    key: 'c',
    tools: [
      { kind: Kind.Wall, name: 'WALL', label: 'Wall' },
      { kind: Kind.Bastion, name: 'BASTION', label: 'Bastion' },
      { kind: Kind.Thorns, name: 'THORNS', label: 'Thorn Wall' },
      { kind: Kind.Crossbow, name: 'CROSSBOW', label: 'Crossbow Tower' },
      { kind: Kind.Watchtower, name: 'BEACON', label: 'Beacon Tower' },
      { kind: Kind.Volley, name: 'VOLLEY', label: 'Volley Tower' },
      { kind: Kind.Ballista, name: 'BALLISTA', label: 'Ballista' },
      { kind: Kind.Flame, name: 'FLAME', label: 'Flame Tower' },
      { kind: Kind.Frost, name: 'FROST', label: 'Frost Tower' },
      { kind: Kind.Lightning, name: 'LIGHTNING', label: 'Lightning Tower' },
      { kind: Kind.Cannon, name: 'CANNON', label: 'Cannon Tower' },
      { kind: Kind.Obelisk, name: 'OBELISK', label: 'Obelisk' },
      { kind: Kind.Bell, name: 'BELL', label: 'Bell Tower' },
      { kind: Kind.Shrine, name: 'SHRINE', label: 'Shrine' },
      { kind: Kind.MachineGun, name: 'MG NEST', label: 'Machine Gun Nest' },
      { kind: Kind.AABattery, name: 'ANTI-AIR', label: 'AA Battery' },
      { kind: Kind.MissileSilo, name: 'MISSILES', label: 'Missile Silo' },
      { kind: Kind.Hex, name: 'HEX', label: 'Hex Tower' },
      { kind: Kind.Marksman, name: 'MARKSMAN', label: 'Marksman Tower' },
      { kind: Kind.Railgun, name: 'RAILGUN', label: 'Railgun' },
      { kind: Kind.Radar, name: 'RADAR', label: 'Radar' },
      { kind: Kind.Teleport, name: 'TELEPORT', label: 'Teleport Tower' },
      { kind: Kind.Mortar, name: 'MORTAR', label: 'Mortar Pit' },
      { kind: Kind.Tesla, name: 'TESLA', label: 'Tesla Coil' },
      { kind: Kind.Napalm, name: 'NAPALM', label: 'Napalm Launcher' },
      { kind: Kind.Bunker, name: 'BUNKER', label: 'Bunker' },
      { kind: Kind.SAM, name: 'SAM', label: 'SAM Site' },
      { kind: Kind.EMP, name: 'EMP', label: 'EMP Tower' },
      { kind: Kind.Laser, name: 'LASER', label: 'Laser Turret' },
      { kind: Kind.ShieldGen, name: 'SHIELD', label: 'Shield Generator' },
      { kind: Kind.Decoy, name: 'DECOY', label: 'Decoy' },
      { kind: Kind.DreadTotem, name: 'TOTEM', label: 'Dread Totem' },
      { kind: Kind.NukeSilo, name: 'NUKE', label: 'Nuke Silo' },
      { kind: Kind.IonCannon, name: 'ION', label: 'Ion Cannon' },
      { kind: Kind.StormSpire, name: 'STORM', label: 'Storm Spire' },
      { kind: Kind.Earthshaker, name: 'QUAKE', label: 'Earthshaker' },
    ],
  },
  {
    id: 'army',
    name: 'ARMY',
    key: 'v',
    tools: [
      { kind: Kind.Camp, name: 'WARRIORS', label: 'Warrior Camp' },
      { kind: Kind.Barracks, name: 'SHIELDS', label: 'Shield Barracks' },
      { kind: Kind.Kennel, name: 'HOUNDS', label: 'Hound Yard' },
      { kind: Kind.Archery, name: 'ARCHERS', label: 'Archery Range' },
      { kind: Kind.SpearHall, name: 'SPEARMEN', label: 'Spear Hall' },
      { kind: Kind.Stable, name: 'KNIGHTS', label: 'Stable' },
      { kind: Kind.Workshop, name: 'CATAPULTS', label: 'Siege Workshop' },
      { kind: Kind.Monastery, name: 'MONKS', label: 'Monastery' },
      { kind: Kind.PowderHouse, name: 'SAPPERS', label: 'Powder House' },
      { kind: Kind.GiantLair, name: 'GIANTS', label: "Giant's Lair" },
      { kind: Kind.BannerHall, name: 'BANNERS', label: 'Banner Hall' },
      { kind: Kind.MusketRange, name: 'MUSKETS', label: 'Musket Range' },
      { kind: Kind.ArtilleryWorks, name: 'ARTILLERY', label: 'Artillery Works' },
      { kind: Kind.TankFactory, name: 'TANKS', label: 'Tank Factory' },
      { kind: Kind.Airfield, name: 'BOMBERS', label: 'Airfield' },
      { kind: Kind.Factory, name: 'FACTORY', label: 'Factory' },
      { kind: Kind.RamWorks, name: 'RAMS', label: 'Ram Works' },
      { kind: Kind.Arcanum, name: 'MAGES', label: 'Arcane Hall' },
      { kind: Kind.Guild, name: 'ASSASSINS', label: "Thieves' Guild" },
      { kind: Kind.Helipad, name: 'GUNSHIPS', label: 'Helipad' },
      { kind: Kind.RocketRange, name: 'ROCKETS', label: 'Rocket Range' },
      { kind: Kind.DroneBay, name: 'DRONES', label: 'Drone Bay' },
      { kind: Kind.FlameCorps, name: 'FLAMERS', label: 'Flame Corps' },
      { kind: Kind.SniperSchool, name: 'SNIPERS', label: 'Sniper School' },
      { kind: Kind.EngineerCorps, name: 'ENGINEERS', label: 'Engineer Corps' },
      { kind: Kind.GolemForge, name: 'GOLEMS', label: 'Golem Forge' },
      { kind: Kind.ElephantPen, name: 'ELEPHANTS', label: 'Elephant Pen' },
      { kind: Kind.Armory, name: 'JUGGERNAUT', label: 'Armory' },
      { kind: Kind.MechBay, name: 'MECHS', label: 'Mech Bay' },
      { kind: Kind.TitanVault, name: 'TITAN', label: 'Titan Vault' },
      { kind: Kind.DragonRoost, name: 'DRAGON', label: 'Dragon Roost' },
      { kind: Kind.SkyDock, name: 'SKY FORT', label: 'Sky Dock' },
      { kind: Kind.DreadnoughtWorks, name: 'DREADNOUGHT', label: 'Dreadnought Works' },
      { kind: Kind.Dock, name: 'LONGSHIPS', label: 'Dock' },
      { kind: Kind.Shipyard, name: 'FRIGATES', label: 'Shipyard' },
      { kind: Kind.DryDock, name: 'BATTLESHIP', label: 'Dry Dock' },
      { kind: Kind.Lodge, name: 'WILD LODGE', label: 'Wild Lodge' },
    ],
  },
];
const TOOLS: Tool[] = TABS.flatMap((tab) => tab.tools);

const KIND_NAMES: Record<number, string> = { [Kind.House]: 'house' };
for (const tool of TOOLS) KIND_NAMES[tool.kind] = tool.label;

const U = tuning.unlockables;
const cap = (kind: number) => unitTuning(tuning, PRODUCES[kind]).cap;
const KIND_NOTES: Record<number, string> = {
  // Walls
  [Kind.Wall]: 'Blocks enemies until they break it. Your own troops walk over it.',
  [Kind.Bastion]: 'A wall about twice as tough.',
  [Kind.Thorns]: `A tough wall that cuts anyone who hits it for ${U.thorns.thorns} damage.`,
  [Kind.Bunker]: 'A tough wall with a machine gun on top.',
  [Kind.Decoy]: 'A fake fort. Nearby attackers hit it first instead of your real buildings.',
  // Money
  [Kind.Farm]: 'Free. Earns more for every farm touching it: plant them in big blocks.',
  [Kind.Mine]: 'Earns gold for each mountain around it. Build it in the hills.',
  [Kind.Market]: 'Earns gold for each of your houses nearby.',
  [Kind.Bank]: 'Earns interest on the gold you have saved.',
  [Kind.Granary]: 'Earns gold for each of your farms nearby.',
  [Kind.Exchange]: 'Earns gold for each money building nearby. Put it in the middle of them.',
  [Kind.TradingPost]: 'A little gold, anywhere.',
  [Kind.OilDerrick]: 'Lots of gold anywhere, but very fragile. Guard it.',
  [Kind.Mall]: 'Earns gold for each of your houses nearby. Put it in the heart of the city.',
  [Kind.Harbor]: 'Earns gold, plus more for each water square nearby.',
  [Kind.Lodge]: 'Trains the beast of the ground it stands on: boars, yetis (snow), camels (desert), lurkers (marsh) or bears (autumn).',
  [Kind.Wharf]: `Must touch water. ${tuning.sea.fishBoats} fishing boats sail out and bring back gold. More open water, bigger catches.`,
  [Kind.Causeway]: 'Earns tolls, and slowly fills in nearby water to make new land.',
  [Kind.Terraformer]: 'Earns gold, and slowly flattens nearby mountains into open land.',
  [Kind.PowerPlant]: 'Money buildings nearby earn more. Also speeds up nearby high-tech towers and Data Centers.',
  // Science
  [Kind.Research]: 'Makes science, which pays for discoveries.',
  [Kind.Library]: 'Makes science, more for each science building touching it.',
  [Kind.Observatory]: 'Makes science, more for each mountain around it.',
  [Kind.Academy]: 'Makes a steady stream of science, anywhere.',
  [Kind.Alchemist]: 'Turns gold into science every second. Stops when you run out of gold.',
  [Kind.University]: 'Makes science for each of your houses nearby.',
  [Kind.SpyDen]: 'Steals science from every rival still alive. Best early.',
  [Kind.PrintingPress]: 'Makes every future discovery a bit cheaper.',
  [Kind.Archive]: 'Makes science, more for each discovery you have made.',
  [Kind.DataCenter]: 'Makes lots of science. Next to a Power Plant (a modern money building) it makes 50% more.',
  [Kind.GreatLibrary]: 'PREMIUM. A wonder: makes a flood of science.',
  [Kind.Colossus]: 'PREMIUM. A golden wonder: gold for every house you have. One per city.',
  // Towers
  [Kind.Crossbow]: 'Shoots the nearest enemy.',
  [Kind.Ballista]: 'Long range. Big bolts at the toughest enemy in reach.',
  [Kind.Volley]: 'Fires many arrows at once, each at a different enemy.',
  [Kind.Flame]: 'Burns every enemy close around it.',
  [Kind.Frost]: 'Slows every enemy close around it. Frozen enemies take extra damage from Cannons and Mortars.',
  [Kind.Lightning]: 'A bolt that jumps from enemy to enemy.',
  [Kind.Cannon]: 'Shells that blast a small area.',
  [Kind.Mortar]: 'Very long range, but cannot hit enemies right next to it. Shells the biggest crowd it sees.',
  [Kind.Obelisk]: 'A beam that gets hotter the longer it holds one target.',
  [Kind.Marksman]: 'Long range. Picks off healers, banners and siege crews first.',
  [Kind.Watchtower]: 'Marks enemies with a flare so your other towers hit them harder. Reveals hidden assassins.',
  [Kind.MachineGun]: 'Fast bullets that shred crowds. Weak against armour.',
  [Kind.Napalm]: 'Sets the ground on fire where attackers walk.',
  [Kind.Tesla]: 'Zaps and stuns every enemy close around it. Two coils near each other fry everything between them.',
  [Kind.Railgun]: 'A slug that pierces every enemy in a line.',
  [Kind.Laser]: 'A beam that never misses, even at aircraft.',
  [Kind.AABattery]: 'Shoots only aircraft, very far and very hard.',
  [Kind.SAM]: 'Homing missiles. Aircraft first, then ground troops.',
  [Kind.EMP]: 'Every so often, stuns every nearby attacker. Machines stay down longer.',
  [Kind.IonCannon]: 'PREMIUM. A beam from orbit hits the toughest enemy and everything near it.',
  [Kind.StormSpire]: 'PREMIUM. Calls lightning down on the thickest crowd of attackers, leaping through up to ten.',
  [Kind.Earthshaker]: 'PREMIUM. Every so often it shakes the ground: enemy buildings around it are battered, attackers knocked flat.',
  // Tower helpers
  [Kind.Bell]: 'Nearby towers reload 40% faster.',
  [Kind.Shrine]: 'Heals your buildings and troops nearby.',
  [Kind.Radar]: 'Nearby towers reach further and can see hidden assassins.',
  [Kind.ShieldGen]: 'Everything of yours nearby takes less damage. Stops missiles that land under it, and most of a nuke.',
  [Kind.Hex]: 'Enemies killed by nearby towers come back to life beside it and fight for you. Short reach.',
  [Kind.Teleport]: 'Every so often, grabs a group of attackers and flings them far from your city.',
  [Kind.DreadTotem]: 'Every so often, scares nearby attackers into running away for a while.',
  // Long-range strikes
  [Kind.MissileSilo]: 'Fires a missile at the rival you are attacking (or the nearest one). Any range.',
  [Kind.NukeSilo]: 'Now and then, a nuke on the rival you are attacking. Flattens a huge area.',
  // City
  [Kind.Plaza]: 'Your city grows much faster near it. Use it to steer where houses spread.',
  [Kind.Factory]: 'Army buildings nearby train their troops faster.',
  // Army
  [Kind.Camp]: `${cap(Kind.Camp)} warriors. Cheap, and stronger in a crowd.`,
  [Kind.Barracks]: `${cap(Kind.Barracks)} shields. Towers aim at them first and do half damage. They hit weakly.`,
  [Kind.Kennel]: `${cap(Kind.Kennel)} hounds. Fast raiders that avoid fights and loot houses.`,
  [Kind.Archery]: `${cap(Kind.Archery)} archers. Shoot troops and aircraft from range; weak against buildings.`,
  [Kind.SpearHall]: `${cap(Kind.SpearHall)} spearmen. Each throws one spear, through a whole row of buildings.`,
  [Kind.Stable]: `${cap(Kind.Stable)} knights. Hunt down enemy troops with a hard charge.`,
  [Kind.Workshop]: `${cap(Kind.Workshop)} catapults. Hit buildings from far away. Never fight troops.`,
  [Kind.Monastery]: `${cap(Kind.Monastery)} monks. Follow your army and heal it. Never fight.`,
  [Kind.PowderHouse]: `${cap(Kind.PowderHouse)} sappers. Blow up walls (and themselves). Can blast through mountains.`,
  [Kind.MusketRange]: `${cap(Kind.MusketRange)} musketeers. Slow, huge shots that wreck armoured troops.`,
  [Kind.ArtilleryWorks]: `${cap(Kind.ArtilleryWorks)} artillery guns. Outrange every tower, and shoot only towers.`,
  [Kind.TankFactory]: `${cap(Kind.TankFactory)} tanks. Armoured; their shells hit an area.`,
  [Kind.Airfield]: `${cap(Kind.Airfield)} bombers. Fly over everything and bomb the enemy's best buildings.`,
  [Kind.RamWorks]: `${cap(Kind.RamWorks)} rams. Armoured; smash buildings hard. Never fight troops.`,
  [Kind.Arcanum]: `${cap(Kind.Arcanum)} mages. Fireballs that hit whole groups. Fragile.`,
  [Kind.Guild]: `${cap(Kind.Guild)} assassins. Towers can't see them until they're close.`,
  [Kind.Helipad]: `${cap(Kind.Helipad)} gunships. Fly, and gun down enemy troops.`,
  [Kind.BannerHall]: `${cap(Kind.BannerHall)} standard bearers. Troops near a banner hit harder and move faster.`,
  [Kind.GiantLair]: 'One giant. Its stomp hits everything around it.',
  [Kind.DroneBay]: `${cap(Kind.DroneBay)} drones. Each flies into an enemy tower and explodes.`,
  [Kind.RocketRange]: `${cap(Kind.RocketRange)} rocket troopers. Wreck tanks, giants and buildings. Weak against crowds.`,
  [Kind.FlameCorps]: `${cap(Kind.FlameCorps)} flamethrowers. Burn whole crowds up close.`,
  [Kind.SniperSchool]: `${cap(Kind.SniperSchool)} snipers. Pick off healers and siege crews from far away.`,
  [Kind.EngineerCorps]: `${cap(Kind.EngineerCorps)} engineers. Repair your buildings and machines. Never fight.`,
  [Kind.GolemForge]: `${cap(Kind.GolemForge)} stone golem. Very slow, very tough, and heals as it fights.`,
  [Kind.ElephantPen]: `${cap(Kind.ElephantPen)} war elephants. Trample every enemy they walk through.`,
  [Kind.Armory]: `${cap(Kind.Armory)} juggernauts. Heavy armour; nothing slows or stuns them.`,
  [Kind.MechBay]: `${cap(Kind.MechBay)} mechs. Armoured war machines that burn everything around their target.`,
  [Kind.DragonRoost]: 'PREMIUM. One dragon. Flies anywhere and sets crowds and buildings on fire.',
  [Kind.SkyDock]: 'PREMIUM. One Sky Fortress. A flying fortress that heads straight for the enemy city and carpet-bombs its buildings, one after another.',
  [Kind.DreadnoughtWorks]: 'PREMIUM. One Dreadnought. A land battleship: three turrets, three targets at once, at long range.',
  [Kind.TitanVault]: 'PREMIUM. One titan. Its stomp crushes everything; mountains rise where it falls.',
  [Kind.Dock]: `Must touch water. ${cap(Kind.Dock)} longships. Fast; fire arrows at the enemy's coast.`,
  [Kind.Shipyard]: `Must touch water. ${cap(Kind.Shipyard)} frigates. Cannons that pound buildings near the shore.`,
  [Kind.DryDock]: 'Must touch water. One battleship. Shells buildings 8 squares inland.',
};

/** The research option that unlocks a building, for the hotbar's locked buttons. */
function unlockedBy(kind: number): string {
  const key = UNLOCK_KEY[kind];
  const option = RESEARCH.find((o) => o.unlock === key);
  return option ? option.name : 'research';
}

/** What each unit does, in a sentence, for the hover line. */
const UNIT_ROLES: Record<number, string> = {
  [UnitType.Warrior]: 'The mob: hits harder beside other warriors.',
  [UnitType.Shield]: 'The escort: towers shoot it first, and it takes half their damage.',
  [UnitType.Hound]: 'The raider: dodges fights and loots houses around the city.',
  [UnitType.Archer]: 'The defender: shoots units and aircraft from range; barely scratches buildings.',
  [UnitType.Spearman]: 'The line-breaker: throws his one spear through a row of buildings.',
  [UnitType.Knight]: 'The hunter: rides down units, and goes for army buildings.',
  [UnitType.Catapult]: 'Lobs boulders at towers from beyond their reach.',
  [UnitType.Monk]: 'Heals the army around it. Never fights.',
  [UnitType.Sapper]: 'Runs for the walls and blows them apart (and blasts through mountains).',
  [UnitType.Giant]: 'Its stomp hits everyone around it and crushes buildings.',
  [UnitType.Bearer]: 'Everyone near its banner hits harder and moves faster.',
  [UnitType.Musketeer]: 'Huge armour-piercing shots: deadly to heavy units.',
  [UnitType.Artillery]: 'Outranges every tower, and shells only towers.',
  [UnitType.Tank]: 'Armoured; its shells hit everything in an area.',
  [UnitType.Bomber]: 'Flies over everything to bomb the dearest buildings, each bomber its own.',
  [UnitType.Ram]: 'Armoured; goes for the towers and smashes them. Never fights units.',
  [UnitType.Mage]: 'Fireballs that burst over whole groups.',
  [UnitType.Assassin]: 'Towers cannot see it till it is close; it goes for money and science buildings.',
  [UnitType.Gunship]: 'Flies, and hunts units from the air.',
  [UnitType.Zombie]: 'Bites the living and chews through anything.',
  [UnitType.Brute]: 'A hulking zombie: slow, tough, and smashes buildings.',
  [UnitType.Drone]: 'Dives into one enemy tower and damages just that building.',
  [UnitType.Rocketeer]: 'Rockets that wreck tanks, giants and buildings; weak against swarms.',
  [UnitType.Flamer]: 'Burns whole crowds at close range.',
  [UnitType.Sniper]: 'Picks off healers, banners and siege crews from far away.',
  [UnitType.Engineer]: 'Mends buildings at home and machines in the field. Never fights.',
  [UnitType.Golem]: 'Stone: takes half of every blow and mends itself as it fights.',
  [UnitType.Elephant]: 'Tramples every enemy it walks through.',
  [UnitType.Juggernaut]: 'Plate armour; draws tower fire; nothing slows or stuns it.',
  [UnitType.Mech]: 'A walking war machine that burns everything round its target.',
  [UnitType.Titan]: 'A colossus whose stomp crushes everything; mountains rise where it falls.',
  [UnitType.Dragon]: 'Flies over everything and breathes fire on crowds and buildings.',
  [UnitType.SkyFortress]: 'A flying fortress: makes straight for the enemy city and carpet-bombs its buildings and troops.',
  [UnitType.Dreadnought]: 'A land battleship: three turrets shell three targets at once, at long range.',
  [UnitType.Warlord]: 'Cleaves all foes around him. Leaps onto far crowds.',
  [UnitType.Stormcaller]: 'Chain lightning. Calls a thunderstorm down on many foes at once.',
  [UnitType.Ranger]: 'Long-range arrows, aircraft too. Rains arrows on crowds.',
  [UnitType.Behemoth]: 'Stomps everyone around it. Hurls boulders.',
  [UnitType.Necromancer]: 'Soul bolts that heal him. Raises skeletons.',
  [UnitType.Wyrmknight]: 'Breathes fire. Sets the ground ablaze.',
  [UnitType.Skeleton]: 'Raised by a Necromancer. Crumbles after a while.',
  [UnitType.BoarRider]: 'Fast; its charge hits hard.',
  [UnitType.Yeti]: 'Tough; every blow chills and slows.',
  [UnitType.CamelArcher]: 'A fast archer.',
  [UnitType.BogLurker]: 'Spits slime that splashes a group.',
  [UnitType.Bear]: 'Tough; fights harder when hurt.',
  [UnitType.Longship]: 'Sails fast and shoots fire arrows at the coast. Only towers, ships and aircraft can hit it.',
  [UnitType.Frigate]: 'Cannon broadsides at buildings near the shore. Only towers, ships and aircraft can hit it.',
  [UnitType.Battleship]: 'Huge guns that reach 8 squares inland. Only towers, ships and aircraft can hit it.',
  [UnitType.FishingBoat]: 'Fishes out on the water and brings the catch home as gold. Never fights.',
};

/** A champion's two attacks, for the pick: its blow, and its special every few seconds. */
const CHAMPION_MOVES: Record<number, [string, string]> = {
  [UnitType.Warlord]: ['Cleaves every foe around him.', 'Leaps onto a far crowd and stuns it.'],
  [UnitType.Stormcaller]: ['Lightning that jumps between foes.', 'A thunderstorm: bolts strike many foes, spread out.'],
  [UnitType.Ranger]: ['Long-range arrows. Hits aircraft.', 'Rains arrows on a crowd.'],
  [UnitType.Behemoth]: ['Stomps everyone around it.', 'Hurls a boulder at a far crowd.'],
  [UnitType.Necromancer]: ['Soul bolts that heal him.', 'Raises skeletons to fight for him.'],
  [UnitType.Wyrmknight]: ['Breathes fire.', 'Napalm that sets the ground ablaze.'],
};

/** The unit standing on (or nearest the middle of) this square, if any. */
function unitAt(cell: number): Unit | null {
  const x = (cell % state.width) + 0.5;
  const y = ((cell / state.width) | 0) + 0.5;
  let best: Unit | null = null;
  let bestD = 0.75;
  for (const u of state.units) {
    const d = Math.hypot(u.x - x, u.y - y);
    if (d < bestD) {
      bestD = d;
      best = u;
    }
  }
  return best;
}

const UNIT_NAMES: Record<number, [string, string]> = {
  [UnitType.Warrior]: ['warrior', 'warriors'],
  [UnitType.Shield]: ['shield', 'shields'],
  [UnitType.Hound]: ['hound', 'hounds'],
  [UnitType.Archer]: ['archer', 'archers'],
  [UnitType.Spearman]: ['spearman', 'spearmen'],
  [UnitType.Knight]: ['knight', 'knights'],
  [UnitType.Catapult]: ['catapult', 'catapults'],
  [UnitType.Monk]: ['monk', 'monks'],
  [UnitType.Sapper]: ['sapper', 'sappers'],
  [UnitType.Giant]: ['giant', 'giants'],
  [UnitType.Bearer]: ['bearer', 'bearers'],
  [UnitType.Musketeer]: ['musketeer', 'musketeers'],
  [UnitType.Artillery]: ['gun', 'guns'],
  [UnitType.Tank]: ['tank', 'tanks'],
  [UnitType.Bomber]: ['bomber', 'bombers'],
  [UnitType.Ram]: ['ram', 'rams'],
  [UnitType.Mage]: ['mage', 'mages'],
  [UnitType.Assassin]: ['assassin', 'assassins'],
  [UnitType.Gunship]: ['gunship', 'gunships'],
  // The dead join an army only when a Hex Tower bewitches them.
  [UnitType.Zombie]: ['tame zombie', 'tame zombies'],
  [UnitType.Brute]: ['tame brute', 'tame brutes'],
  [UnitType.Drone]: ['drone', 'drones'],
  [UnitType.Rocketeer]: ['rocket trooper', 'rocket troopers'],
  [UnitType.Flamer]: ['flamethrower', 'flamethrowers'],
  [UnitType.Sniper]: ['sniper', 'snipers'],
  [UnitType.Engineer]: ['engineer', 'engineers'],
  [UnitType.Golem]: ['golem', 'golems'],
  [UnitType.Elephant]: ['elephant', 'elephants'],
  [UnitType.Juggernaut]: ['juggernaut', 'juggernauts'],
  [UnitType.Mech]: ['mech', 'mechs'],
  [UnitType.Titan]: ['titan', 'titans'],
  [UnitType.Dragon]: ['dragon', 'dragons'],
  [UnitType.SkyFortress]: ['sky fortress', 'sky fortresses'],
  [UnitType.Dreadnought]: ['dreadnought', 'dreadnoughts'],
  [UnitType.Warlord]: ['Warlord', 'Warlords'],
  [UnitType.Stormcaller]: ['Stormcaller', 'Stormcallers'],
  [UnitType.Ranger]: ['Ranger', 'Rangers'],
  [UnitType.Behemoth]: ['Behemoth', 'Behemoths'],
  [UnitType.Necromancer]: ['Necromancer', 'Necromancers'],
  [UnitType.Wyrmknight]: ['Wyrm Knight', 'Wyrm Knights'],
  [UnitType.Longship]: ['longship', 'longships'],
  [UnitType.Frigate]: ['frigate', 'frigates'],
  [UnitType.Battleship]: ['battleship', 'battleships'],
  [UnitType.FishingBoat]: ['fishing boat', 'fishing boats'],
  [UnitType.Skeleton]: ['skeleton', 'skeletons'],
  [UnitType.BoarRider]: ['boar rider', 'boar riders'],
  [UnitType.Yeti]: ['yeti', 'yetis'],
  [UnitType.CamelArcher]: ['camel archer', 'camel archers'],
  [UnitType.BogLurker]: ['bog lurker', 'bog lurkers'],
  [UnitType.Bear]: ['bear', 'bears'],
};
void UNIT_KEY;

// ---------- session ----------

const ADJECTIVES = ['MOSSY', 'GOLDEN', 'QUIET', 'WINDY', 'EMBER', 'FROSTY', 'HOLLOW', 'SUNNY', 'MISTY', 'RUSTY', 'LUCKY', 'STONY'];
const NOUNS = ['RIDGE', 'HARBOR', 'MEADOW', 'CROSSING', 'HOLLOW', 'ORCHARD', 'BASIN', 'SUMMIT', 'MARSH', 'GROVE', 'FORD', 'VALE'];

function randomSeedName(): string {
  const pick = (list: string[]) => list[Math.floor(Math.random() * list.length)];
  return `${pick(ADJECTIVES)}-${pick(NOUNS)}-${Math.floor(Math.random() * 90 + 10)}`;
}

// ---------- sound ----------

const sound = new SoundSystem();
// Browsers allow sound only after the player clicks or presses a key.
const unlockSound = () => sound.unlock();
window.addEventListener('pointerdown', unlockSound);
window.addEventListener('keydown', unlockSound);

/** Where the player is listening from: the middle of the view. */
function listener(): Listener {
  const [x0, y0, x1, y1] = renderer.viewRect();
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, reach: (x1 - x0) / 2, wrapW: state.wrap ? state.width : 0, wrapH: state.wrap ? state.height : 0 };
}

/** The noises of the world: each event at its own place, quieter the further it is from the view. */
function playEvents(): void {
  if (onTitle) return;
  const ear = listener();
  const w = state.width;
  const cellSpot = (c: number) => ({ x: (c % w) + 0.5, y: ((c / w) | 0) + 0.5 });
  for (const e of events) {
    switch (e.type) {
      case 'grow':
        if (e.owner === PLAYER) sound.play(e.clearedForest ? 'timber' : 'grow', 1, cellSpot(e.cell), ear);
        break;
      case 'convert':
        if (e.owner === PLAYER) sound.play('build', 1, cellSpot(e.cell), ear);
        break;
      case 'destroy':
        sound.play('collapse', 1, cellSpot(e.cell), ear);
        break;
      case 'hit':
        sound.play('hit', 1, cellSpot(e.cell), ear);
        break;
      case 'shot': {
        const names: Record<ShotStyle, string> = {
          bolt: 'bolt',
          arrow: 'arrow',
          ballista: 'ballista',
          spear: 'spear',
          lightning: 'zap',
          cannon: 'thud',
          rock: 'whoosh',
          missile: 'missile',
          magic: 'magic',
          rail: 'rail',
          hex: 'hex',
          sniper: 'sniper',
          gun: 'gun',
          mortar: 'thud',
          napalm: 'whoosh',
          rocket: 'missile',
          sam: 'missile',
          tesla: 'zap',
          laser: 'rail',
          flame: 'fire',
          flare: 'whoosh',
          ion: 'rail',
          meteor: 'whoosh',
          flak: 'gun',
        };
        // (A coil zaps many at once: one sound is enough.)
        if (e.style === 'tesla' && events.indexOf(e) !== events.findIndex((o) => o.type === 'shot' && o.style === 'tesla' && o.x0 === e.x0 && o.y0 === e.y0)) break;
        sound.play(names[e.style ?? 'bolt'], e.style === 'rocket' || e.style === 'sam' ? 0.5 : 1, { x: e.x0, y: e.y0 }, ear);
        break;
      }
      case 'blast': {
        const names: Record<BlastStyle, string> = { flak: 'thud', fire: 'fire', frost: 'frost', heal: 'heal', cannon: 'boom', magic: 'fire', hex: 'heal', nuke: 'nuke', emp: 'warp', tesla: 'zap', napalm: 'fire', fear: 'groan', terrain: 'build', meteor: 'boom', quake: 'collapse' };
        sound.play(names[e.style], 1, { x: e.x, y: e.y }, ear);
        break;
      }
      case 'unitDied':
        sound.play('death', 1, { x: e.x, y: e.y }, ear);
        break;
      case 'strike':
        sound.play(e.heavy ? 'thud' : 'clang', 1, { x: e.x, y: e.y }, ear);
        break;
      case 'thorns':
        sound.play('thorns', 1, { x: e.x, y: e.y }, ear);
        break;
      case 'loot':
        sound.play('coin', e.owner === PLAYER ? 1 : 0.5, { x: e.x, y: e.y }, ear);
        break;
      case 'age':
        if (e.owner === PLAYER) sound.play('age');
        break;
      case 'airborne':
        sound.play('warn');
        break;
      case 'teleport':
        sound.play('warp', 1, { x: e.x0, y: e.y0 }, ear);
        break;
      case 'rise':
        sound.play('groan', 0.8, { x: e.x, y: e.y }, ear);
        break;
      case 'launch':
        // Loud when it concerns you; a distant roar otherwise.
        sound.play('missile', e.owner === PLAYER || e.victim === PLAYER ? 1 : 0.35);
        if (e.nuke && e.victim === PLAYER) sound.play('warn');
        break;
      case 'landmark':
        if (e.owner === PLAYER) sound.play(e.feature === 1 ? 'ruins' : 'treasure');
        break;
      case 'order':
        // Your own war horn when you send the army out; an alarm when someone comes for you.
        if (e.owner === PLAYER && e.target > 0) sound.play('horn');
        else if (e.target === PLAYER) sound.play('warn');
        break;
      case 'defeat':
        sound.play('fallen', e.owner === PLAYER ? 1 : 0.7);
        break;
      case 'campDestroyed':
        sound.play('collapse', 1, { x: e.x, y: e.y }, ear);
        sound.play('boom', 1, { x: e.x, y: e.y }, ear);
        if (e.owner === PLAYER) sound.play('age');
        break;
      case 'champion':
        sound.play('heal', 1, { x: e.x, y: e.y }, ear);
        break;
    }
  }
}

/** The soundtrack follows the age, turns tense while anyone is attacking the player, and quietens when paused. */
function updateMusic(): void {
  sound.music.setAge(me().age);
  const threatened = state.colonies.some((c) => c.alive && c.order === PLAYER);
  sound.music.setTension(threatened ? 1 : 0);
  sound.music.setPaused(settings.paused);
}

const VOLUME_STEPS = [0, 0.25, 0.5, 0.75, 1];
function syncSoundButtons(): void {
  $('btn-music').textContent = `MUSIC: ${Math.round(sound.settings.music * 100)}%`;
  $('btn-sfx').textContent = `SOUND: ${Math.round(sound.settings.sfx * 100)}%`;
}

const settings = {
  seedName: randomSeedName(),
  model: 'local' as GrowthModel,
  /** How many rival colonies share the map (0 = play alone). */
  rivals: 6,
  /** Whether rival colonies may attack. Off = they only build and defend. */
  aiAttacks: true,
  disasters: true,
  /** Rival difficulty: 0 normal, 1 hard, 2 brutal. */
  level: 2,
  /** The game mode. */
  mode: 'conquest' as GameMode,
  /** Which kind of map; 'any' picks one from the seed. */
  mapType: 'any' as 'any' | MapType,
  speed: 1,
  paused: true,
  showEdge: false,
  /** The income view: each money and science building shows what it earns. */
  showIncome: false,
  /** The defence view: every tower's reach at once. */
  showRanges: false,
  /** Kind of the selected building tool, or 0 for none. */
  tool: 0 as number,
  /** The hotbar tab on show. */
  tab: 'defence' as Category,
};

/** Buildings the player has seen unlocked, so a new one can be announced and highlighted. */
let knownUnlocked = new Set<number>();
const freshUntil = new Map<number, number>();

let state: GameState;
/** Colony sizes, one sample per game second. */
let samples: number[][] = [];
const events: SimEvent[] = [];
let hover = -1;

function me() {
  return state.colonies[PLAYER - 1];
}

function newGame(): void {
  state = createGame({
    seed: hashString(settings.seedName),
    model: settings.model,
    colonies: 1 + settings.rivals,
    tuning,
    // Every rival is run by the AI: it develops, defends, and attacks whoever looks weakest.
    bots: Array.from({ length: settings.rivals }, (_, i) => i + 2),
    aiAttacks: settings.aiAttacks,
    disasters: settings.disasters,
    aiLevel: settings.level,
    mapType: settings.mapType === 'any' ? undefined : settings.mapType,
    mode: settings.mode,
    camps: true,
  });
  samples = state.colonies.map((colony) => [colonySize(colony)]);
  events.length = 0;
  hover = -1;
  renderer.reset(state, PLAYER);
  banner.classList.add('hidden');
  announcedDraws = 0;
  researchPause = false;
  shownOffer = '';
  knownUnlocked = new Set();
  freshUntil.clear();
  shownArmy = '';
  conquered = 0;
  record = freshRecord();
  lastTowerAlarm = -Infinity;
  attackers.clear();
  buildOrders();
  syncControls();
  refreshHud();
}

// ---------- interface ----------

const seedInput = $<HTMLInputElement>('seed');
const pauseButton = $<HTMLButtonElement>('btn-pause');
const edgeButton = $<HTMLButtonElement>('btn-edge');
const rivalsButton = $<HTMLButtonElement>('btn-rivals');
const attacksButton = $<HTMLButtonElement>('btn-attacks');
const disastersButton = $<HTMLButtonElement>('btn-disasters');
const dayNightButton = $<HTMLButtonElement>('btn-daynight');
const levelButton = $<HTMLButtonElement>('btn-level');
const LEVELS = ['EASY', 'NORMAL', 'HARD', 'BRUTAL', 'NIGHTMARE'];
/** What each start flavour means for the player. */
const FLAVOUR_TEXT: Record<string, string> = {
  mountains: 'a mountain range (Mines and Observatories, and richer houses on its slopes)',
  lake: 'a lake (Fisheries, and richer houses on its shore)',
  forest: 'a deep forest (slow to grow into, but it pays timber)',
  plains: 'open plains (room to grow, and treasure close by)',
};
const tip = $<HTMLDivElement>('tip');
const intro = $<HTMLDivElement>('intro');
const toolBar = $<HTMLDivElement>('tools');
const goldRow = $<HTMLDivElement>('row-gold');
const orders = $<HTMLDivElement>('orders');
const banner = $<HTMLDivElement>('banner');
const toast = $<HTMLDivElement>('toast');

function colonyName(id: number): string {
  return COLONY[(id - 1) % COLONY.length].name;
}

/** D12: one order for the whole colony: Hold, or Attack one rival. */
function buildOrders(): void {
  orders.innerHTML = '';
  const make = (target: number, label: string, color: string | null, wide: boolean) => {
    const button = document.createElement('button');
    button.className = wide ? 'btn wide order' : 'btn order';
    button.dataset.target = String(target);
    if (color) {
      const swatch = document.createElement('i');
      swatch.style.background = color;
      button.append(swatch);
    }
    button.append(label);
    button.addEventListener('click', () => {
      applyCommand(state, tuning, { type: 'order', owner: PLAYER, target }, events);
      if (target === 0) applyCommand(state, tuning, { type: 'haul', owner: PLAYER, cell: -1 }, events);
      syncControls();
      button.blur();
    });
    return button;
  };
  const hold = make(0, 'HOLD', null, true);
  hold.title = "Keep your army home (or click your own tower). Click a rival's tower or a barbarian camp on the map to send it there. Troops already sent see their target through.";
  orders.append(hold);
  const rivals = state.colonies.filter((c) => c.id !== PLAYER && c.alive);
  if (rivals.length === 0) {
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = state.colonies.length === 1 ? 'Add rivals in the menu (M) to have someone to attack.' : 'No rivals left.';
    orders.append(note);
    return;
  }
  const label = document.createElement('p');
  label.className = 'note order-label';
  label.textContent = 'Attack:';
  const grid = document.createElement('div');
  grid.className = 'order-grid';
  for (const colony of rivals) {
    const button = make(colony.id, colonyName(colony.id).toUpperCase(), COLONY[(colony.id - 1) % COLONY.length].main, false);
    button.title = `Send your army against ${colonyName(colony.id)} (troops already sent keep their target)`;
    grid.append(button);
  }
  orders.append(label, grid);
}

let toastTimer = 0;
/** Where clicking the current message takes the camera, if anywhere (in cells). */
let toastLook: [number, number] | null = null;

function showToast(text: string, alarm = false, look: [number, number] | null = null): void {
  toast.textContent = look ? `${text}  »` : text;
  toast.classList.toggle('alarm', alarm);
  toast.classList.toggle('clickable', look !== null);
  toast.title = look ? 'Click to look' : '';
  toastLook = look;
  toast.classList.remove('hidden');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.add('hidden'), alarm ? 6000 : 4000);
}

toast.addEventListener('click', () => {
  if (!toastLook) return;
  renderer.lookAt(toastLook[0], toastLook[1]);
  toast.classList.add('hidden');
});

/** The middle of a colony's tower, in cells. */
function towerSpot(id: number): [number, number] {
  const c = state.colonies[id - 1];
  return [(c.tower % state.width) + 1, ((c.tower / state.width) | 0) + 1];
}

/** Towers the player has taken, for the end screen. */
let conquered = 0;
/** The rest of the game's record, for the end screen. */
const freshRecord = () => ({ built: 0, lost: 0, razed: 0, peakArmy: 0, gold: 0, held: 0, falls: [] as Array<{ id: number; tick: number; by: number[] }> });
let record = freshRecord();
/** When the player was last warned that their tower is being hit. */
let lastTowerAlarm = -Infinity;
let lastMissileWarning = 0;
/** Rivals attacking the player right now. */
const attackers = new Set<number>();

function clock(ticks: number): string {
  const seconds = Math.floor(ticks / tuning.tickRate);
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

/** The end of a game: the verdict, how it went, and what to do next. */
function showEnd(won: boolean, headline?: string, line?: string): void {
  const colony = me();
  sound.play(won ? 'victory' : 'defeat');
  const peak = Math.max(...samples[PLAYER - 1]);
  const stat = (value: string | number, label: string) => `<div><b>${value}</b><span>${label}</span></div>`;
  const title = headline ?? (won ? 'VICTORY' : 'YOUR TOWER HAS FALLEN');
  const text = line ?? (won ? 'Every rival tower has fallen. The map is yours.' : 'Your colony is gone. The rivals fight on without you.');
  const k = (v: number) => (v >= 10000 ? `${Math.round(v / 1000)}K` : `${Math.round(v)}`);

  // The standings: colonies still standing, biggest first, then the fallen, the last to fall first.
  const fellAt = new Map(record.falls.map((f) => [f.id, f]));
  const order = [...state.colonies].sort((a, b) => {
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    if (a.alive) return colonySize(b) - colonySize(a);
    return (fellAt.get(b.id)?.tick ?? 0) - (fellAt.get(a.id)?.tick ?? 0);
  });
  const rows = order
    .map((c, i) => {
      const color = COLONY[(c.id - 1) % COLONY.length].main;
      const name = c.id === PLAYER ? `${colonyName(c.id).toUpperCase()} (YOU)` : colonyName(c.id).toUpperCase();
      const style = c.id === PLAYER ? 'YOUR CITY' : c.doctrine >= 0 ? doctrineOf(c).name.toUpperCase() : 'RIVAL';
      const fall = fellAt.get(c.id);
      const by = fall && fall.by.length > 0 ? ` TO ${fall.by.map((id) => (id === PLAYER ? 'YOU' : colonyName(id).toUpperCase())).join(' & ')}` : '';
      const status = c.alive ? `<em class="up">STANDING · ${colonySize(c)}</em>` : `<em>FELL ${fall ? clock(fall.tick) : ''}${by}</em>`;
      return `<li class="${c.id === PLAYER ? 'me' : ''}"><i>${i + 1}</i><s style="background:${color}"></s><span><b>${name}</b><small>${style} · PEAK ${Math.max(...samples[c.id - 1])} · ${c.picks.length} DISCOVERIES</small></span>${status}</li>`;
    })
    .join('');
  const picks = colony.picks.length > 0 ? colony.picks.map((id) => `<span class="chip">${researchOption(id).name}</span>`).join('') : '<span class="dim">No discoveries this game.</span>';

  banner.innerHTML =
    `<div class="end-head ${won ? 'won' : 'lost'}"><h1>${title}</h1><p>${text}</p><p class="note">${modeInfo(tuning, state.mode).name} &middot; ${LEVELS[settings.level]} &middot; ${state.mapTitle || (MAP_NAMES[state.mapType as MapType] ?? '')} &middot; ${settings.seedName}</p></div>` +
    `<div class="end-stats">${stat(clock(state.tick), 'TIME')}${stat(peak, 'PEAK SIZE')}${stat(conquered, 'TOWERS TAKEN')}${stat(colony.picks.length, 'DISCOVERIES')}` +
    `${stat(k(record.gold), 'GOLD EARNED')}${stat(record.built, 'BUILDINGS BUILT')}${stat(record.peakArmy, 'BIGGEST ARMY')}${stat(record.razed, 'ENEMY BUILDINGS DOWN')}${stat(record.held, 'ATTACKS HELD')}${stat(record.lost, 'TROOPS LOST')}</div>` +
    `<div class="end-body"><div class="end-graph"><h2>CITY SIZE OVER TIME</h2><canvas id="end-graph" width="360" height="190"></canvas></div>` +
    `<div class="end-standings"><h2>STANDINGS</h2><ol>${rows}</ol></div></div>` +
    `<div class="end-picks"><h2>YOUR DISCOVERIES</h2><div>${picks}</div></div>` +
    `<div class="row"><button class="btn on" data-act="again">PLAY THIS MAP AGAIN</button><button class="btn" data-act="new">NEW MAP</button><button class="btn" data-act="watch">${won ? 'KEEP PLAYING' : 'WATCH'}</button><button class="btn" data-act="title">MAIN MENU</button></div>`;
  banner.classList.remove('hidden');
  const graph = banner.querySelector<HTMLCanvasElement>('#end-graph');
  if (graph) drawEndGraph(graph);
}

/**
 * The end screen's chart: every colony's size, second by second, in its own colour; yours
 * drawn thickest and last. A cross marks where each fallen colony went down.
 */
function drawEndGraph(canvas: HTMLCanvasElement): void {
  const g = canvas.getContext('2d');
  if (!g) return;
  const w = canvas.width;
  const h = canvas.height;
  const pad = { l: 34, r: 8, t: 8, b: 18 };
  g.imageSmoothingEnabled = false;
  g.fillStyle = '#1b1c2e';
  g.fillRect(0, 0, w, h);
  const length = Math.max(2, ...samples.map((s) => s.length));
  const top = Math.max(10, ...samples.map((s) => Math.max(...s)));
  const x = (i: number) => pad.l + (i / (length - 1)) * (w - pad.l - pad.r);
  const y = (v: number) => h - pad.b - (v / top) * (h - pad.t - pad.b);
  // Grid lines and labels.
  g.font = '8px Silkscreen, monospace';
  g.fillStyle = '#5b5d80';
  g.textBaseline = 'middle';
  for (let q = 0; q <= 4; q++) {
    const v = (top * q) / 4;
    g.fillRect(pad.l, Math.round(y(v)), w - pad.l - pad.r, 1);
    g.textAlign = 'right';
    g.fillText(String(Math.round(v)), pad.l - 4, y(v));
  }
  g.textAlign = 'left';
  g.fillText('0:00', pad.l, h - 7);
  g.textAlign = 'right';
  g.fillText(clock(state.tick), w - pad.r, h - 7);
  const ids = state.colonies.map((c) => c.id).filter((id) => id !== PLAYER);
  ids.push(PLAYER);
  for (const id of ids) {
    const series = samples[id - 1];
    if (!series || series.length === 0) continue;
    const color = COLONY[(id - 1) % COLONY.length].main;
    const thick = id === PLAYER ? 3 : 2;
    if (id === PLAYER) {
      // An ink outline, so your line stands out over the others.
      g.strokeStyle = '#12131f';
      g.lineWidth = thick + 2;
      g.beginPath();
      series.forEach((v, i) => (i === 0 ? g.moveTo(x(i), y(v)) : g.lineTo(x(i), y(v))));
      g.stroke();
    }
    g.strokeStyle = color;
    g.lineWidth = thick;
    g.beginPath();
    series.forEach((v, i) => (i === 0 ? g.moveTo(x(i), y(v)) : g.lineTo(x(i), y(v))));
    g.stroke();
    const fall = record.falls.find((f) => f.id === id);
    if (fall) {
      // Where it went down: a little cross at the end of its line.
      const i = Math.min(series.length - 1, Math.floor(fall.tick / tuning.tickRate));
      const fx = Math.round(x(i));
      const fy = Math.round(y(0));
      g.fillStyle = '#12131f';
      g.fillRect(fx - 4, fy - 5, 9, 9);
      g.fillStyle = color;
      for (let d = -3; d <= 3; d++) {
        g.fillRect(fx + d, fy + d - 1, 1, 1);
        g.fillRect(fx + d, fy - d - 1, 1, 1);
      }
    }
  }
}

banner.addEventListener('click', (e) => {
  const act = (e.target as HTMLElement).closest('button')?.dataset.act;
  if (act === 'again') restart(false);
  else if (act === 'new') restart(true);
  else if (act === 'watch') banner.classList.add('hidden');
  else if (act === 'title') goToTitle();
});

/** React to the few simulation events the interface cares about. */
function noteEvents(): void {
  if (onTitle) return;
  for (const e of events) {
    // The player's tower is being hit: flash the screen, and say so (not every hit).
    if (e.type === 'age') {
      const ageName = tuning.ages[e.age - 1].name.toUpperCase();
      if (e.owner === PLAYER) {
        // Nothing comes free with a new age: the next discovery offers its buildings.
        showToast(`YOU ENTER THE ${ageName} AGE! YOUR NEXT DISCOVERY OFFERS ITS NEW BUILDINGS`);
      } else {
        showToast(`${colonyName(e.owner).toUpperCase()} ENTERS THE ${ageName} AGE`);
      }
      continue;
    }
    if (e.type === 'modeWin') {
      const info = modeInfo(tuning, state.mode);
      if (e.owner === PLAYER) showEnd(true, 'VICTORY', `${info.name}: you ${e.reason}.`);
      else showEnd(false, 'DEFEAT', `${info.name}: ${colonyName(e.owner)} ${e.reason}.`);
      continue;
    }
    if (e.type === 'eruption') {
      const whose = e.owner === PLAYER ? 'YOUR' : `${colonyName(e.owner).toUpperCase()}'S`;
      showToast(`${whose} TITAN FELL: A VOLCANO ERUPTS!`, e.owner !== PLAYER, [e.x, e.y]);
      sound.play('boom');
      continue;
    }
    if (e.type === 'disaster') {
      // No message: the storm itself, and a warning sound, say it all.
      sound.play('warn', e.near === PLAYER ? 1 : 0.5);
      continue;
    }
    // Coalitions come without warning: the rivals simply mass and strike together.
    if (e.type === 'coalition') continue;
    if (e.type === 'wave') {
      showToast(e.wave === 1 ? 'THE DEAD RISE! DEFEND YOUR CITY' : `WAVE ${e.wave}: THE DEAD RISE AGAIN (${e.count})`, true);
      sound.play('warn');
      continue;
    }
    if (e.type === 'launch' && e.nuke) {
      const from = e.owner === PLAYER ? 'YOU' : colonyName(e.owner).toUpperCase();
      const at = e.victim === PLAYER ? 'YOU' : colonyName(e.victim).toUpperCase();
      showToast(`NUKE LAUNCHED! ${from} → ${at}`, e.victim === PLAYER, [e.x, e.y]);
      continue;
    }
    if (e.type === 'intercept' && (e.victim === PLAYER || (e.owner === PLAYER && e.nuke))) {
      const what = e.nuke ? 'NUKE' : 'MISSILE';
      showToast(e.victim === PLAYER ? `YOUR SHIELD CAUGHT A ${what}!` : `${colonyName(e.victim).toUpperCase()}'S SHIELD CAUGHT YOUR ${what}`, false, [e.x, e.y]);
      continue;
    }
    if (e.type === 'launch' && e.victim === PLAYER) {
      const now = performance.now();
      if (now - lastMissileWarning > 15000) {
        lastMissileWarning = now;
        showToast(`INCOMING MISSILE FROM ${colonyName(e.owner).toUpperCase()}!`, true, [e.x, e.y]);
      }
      continue;
    }
    if (e.type === 'airborne') {
      const who = e.owner === PLAYER ? 'YOU HAVE' : `${colonyName(e.owner).toUpperCase()} HAS`;
      showToast(`${who} AIRCRAFT! ANTI-AIR CAN NOW TURN UP IN RESEARCH`, e.owner !== PLAYER);
      continue;
    }
    if (e.type === 'landmark') {
      if (e.owner !== PLAYER) continue;
      const spot: [number, number] = [(e.cell % state.width) + 0.5, ((e.cell / state.width) | 0) + 0.5];
      if (e.feature === 1) {
        showToast('ANCIENT RUINS! A FREE DISCOVERY', false, spot);
        // Open the discovery at once, like any other.
        announcedDraws = Math.min(announcedDraws, me().drawsEarned - 1);
      } else {
        showToast(`TREASURE! +${e.gold} GOLD`, false, spot);
      }
      continue;
    }
    if (e.type === 'hit') {
      if (state.owner[e.cell] === PLAYER && state.kind[e.cell] === Kind.Tower) {
        renderer.flashAlarm();
        const now = performance.now();
        if (now - lastTowerAlarm > 12000) {
          lastTowerAlarm = now;
          showToast('YOUR TOWER IS UNDER ATTACK!', true, towerSpot(PLAYER));
          sound.play('warn');
        }
      }
      continue;
    }
    // A rival discovering one of the stronger buildings is worth knowing about.
    if (e.type === 'research' && e.owner !== PLAYER) {
      const option = researchOption(e.id);
      const kind = option.unlock ? kindOfKey(option.unlock) : 0;
      if (kind && costOf(state, tuning, e.owner, kind) >= 90) showToast(`${colonyName(e.owner).toUpperCase()} DISCOVERED ${option.name.toUpperCase()}`);
      continue;
    }
    if (e.type === 'order' && e.owner !== PLAYER && me().alive) {
      // Only wars that involve the player are announced; the legend shows the rest.
      const rival = state.colonies[e.owner - 1];
      const style = doctrineOf(rival).name.toUpperCase();
      const name = colonyName(e.owner).toUpperCase();
      if (e.target === PLAYER) {
        // A war campaign (the whole army at once) only sounds different: a war horn.
        const allIn = rival.campaign === 2 && rival.campaignTarget === PLAYER;
        attackers.add(e.owner);
        showToast(`${name} (${style}) IS ATTACKING YOU!`, true, towerSpot(PLAYER));
        sound.play(allIn ? 'horn' : 'warn');
      } else if (attackers.delete(e.owner) && rival.alive) {
        // The attack on you is over and you are still standing: counted quietly for the end screen.
        record.held++;
      }
      continue;
    }
    if (e.type !== 'defeat') continue;
    buildOrders();
    syncControls();
    const tookIt = e.by.includes(PLAYER);
    if (tookIt) conquered++;
    if (e.owner === PLAYER) {
      showEnd(false);
    } else if (state.colonies.every((c) => c.id === PLAYER || !c.alive)) {
      showEnd(true);
    } else if (tookIt) {
      const share = Math.floor(e.plunder / e.by.length);
      showToast(`YOU DESTROYED ${colonyName(e.owner).toUpperCase()}! +${share} GOLD PLUNDERED`);
    } else {
      const who = e.by.length > 0 ? ` TO ${e.by.map((id) => colonyName(id).toUpperCase()).join(' AND ')}` : '';
      showToast(`${colonyName(e.owner).toUpperCase()} HAS FALLEN${who}`, false, towerSpot(e.owner));
    }
  }
}

function drawIcon(target: HTMLCanvasElement, sprite: HTMLCanvasElement): void {
  const g = target.getContext('2d') as CanvasRenderingContext2D;
  g.clearRect(0, 0, target.width, target.height);
  g.drawImage(sprite, 0, 0);
}

const tabBar = $<HTMLDivElement>('tool-tabs');

function buildToolBar(): void {
  const art = renderer.sprites.colonies[PLAYER - 1];
  for (const tab of TABS) {
    const tabButton = document.createElement('button');
    tabButton.className = 'btn tab';
    tabButton.dataset.tab = tab.id;
    tabButton.title = `${tab.name} (${tab.key.toUpperCase()})`;
    const label = document.createElement('span');
    label.textContent = tab.name;
    const count = document.createElement('span');
    count.className = 'tab-count';
    count.id = `tab-count-${tab.id}`;
    const key = document.createElement('kbd');
    key.textContent = tab.key.toUpperCase();
    tabButton.append(key, label, count);
    tabButton.addEventListener('click', () => {
      setTab(tab.id);
      tabButton.blur();
    });
    tabBar.append(tabButton);

    for (const tool of tab.tools) {
      const button = document.createElement('button');
      button.className = 'btn tool';
      button.dataset.kind = String(tool.kind);
      button.dataset.tab = tab.id;

      const icon = document.createElement('canvas');
      icon.width = 8;
      icon.height = 8;
      icon.className = 'tool-icon';
      drawIcon(icon, art.buildings[tool.kind]);

      const name = document.createElement('span');
      name.className = 'tool-name';
      name.textContent = tool.name;
      const cost = document.createElement('span');
      cost.className = 'tool-cost';
      cost.id = `cost-${tool.kind}`;

      button.append(icon, name, cost);
      button.addEventListener('click', () => {
        if (isLocked(me(), tool.kind)) {
          showToast(`RESEARCH ${unlockedBy(tool.kind).toUpperCase()} TO UNLOCK`);
        } else {
          setTool(settings.tool === tool.kind ? 0 : tool.kind);
        }
        button.blur();
      });
      // Hovering a button explains it in the tip bar.
      button.addEventListener('mouseenter', () => (toolHover = tool.kind));
      button.addEventListener('mouseleave', () => (toolHover = 0));
      toolBar.append(button);
    }
  }
  drawIcon($<HTMLCanvasElement>('icon-gold'), renderer.sprites.icons.gold);
  drawIcon($<HTMLCanvasElement>('icon-science'), renderer.sprites.icons.science);
}



/** The army as a row of unit icons with counts. Rebuilt only when the numbers change. */
let shownArmy = '';
const unitIcons = new Map<number, string>();
function refreshArmyList(alive: Map<number, number>): void {
  const entries = [...alive.entries()].sort((p, q) => q[1] - p[1]);
  const key = entries.map(([type, n]) => `${type}:${n}`).join(',');
  if (key === shownArmy) return;
  shownArmy = key;
  const list = $('army-list');
  list.innerHTML = '';
  if (entries.length === 0) {
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = 'No units yet. Build a Warrior Camp (V).';
    list.append(note);
    return;
  }
  for (const [type, n] of entries) {
    let src = unitIcons.get(type);
    if (!src) {
      src = renderer.sprites.colonies[PLAYER - 1].units[type][0].toDataURL();
      unitIcons.set(type, src);
    }
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.title = `${n} ${UNIT_NAMES[type]?.[n === 1 ? 0 : 1] ?? 'units'}`;
    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    chip.append(img, String(n));
    list.append(chip);
  }
}

// ---------- minimap ----------

const minimap = $<HTMLCanvasElement>('minimap');
const miniCtx = minimap.getContext('2d') as CanvasRenderingContext2D;

function rgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

const TEAM_RGB = COLONY.map((c) => ({ main: rgb(c.main), dark: rgb(c.dark), light: rgb(c.light) }));

/** The whole map at one pixel per square: land, colonies, armies, and the part on screen. */
function drawMinimap(): void {
  const w = state.width;
  const h = state.height;
  if (minimap.width !== w || minimap.height !== h) {
    minimap.width = w;
    minimap.height = h;
  }
  const img = miniCtx.createImageData(w, h);
  const d = img.data;
  for (let c = 0; c < w * h; c++) {
    const owner = state.owner[c];
    let col: [number, number, number];
    if (owner > 0) {
      const team = TEAM_RGB[(owner - 1) % TEAM_RGB.length];
      const kind = state.kind[c];
      col = kind === Kind.Tower ? [255, 255, 255] : kind === Kind.House ? team.main : team.dark;
    } else if (state.feature[c] !== 0) {
      // Landmarks stand out on the minimap: violet ruins, gold treasure.
      col = state.feature[c] === 1 ? [208, 130, 255] : [255, 215, 80];
    } else if (state.kind[c] === Kind.Rubble) {
      col = [70, 66, 62];
    } else if (state.campAt[c] !== 0) {
      // A barbarian camp: rust red.
      col = [200, 90, 40];
    } else {
      // The land, a little dimmed so colonies and landmarks stand out on it.
      col = terrainRGB(state.terrain[c], state.biome[c], 0.66);
    }
    d[c * 4] = col[0];
    d[c * 4 + 1] = col[1];
    d[c * 4 + 2] = col[2];
    d[c * 4 + 3] = 255;
  }
  // Armies: a bright dot per unit, in its colony's light colour.
  for (const u of state.units) {
    const c = Math.floor(u.y) * w + Math.floor(u.x);
    // The dead show as sickly green; barbarians as orange.
    const team = u.owner > 0 ? TEAM_RGB[(u.owner - 1) % TEAM_RGB.length].light : (u.camp ?? -1) >= 0 ? [240, 150, 90] : [150, 200, 90];
    d[c * 4] = team[0];
    d[c * 4 + 1] = team[1];
    d[c * 4 + 2] = team[2];
  }
  miniCtx.putImageData(img, 0, 0);
  // The part of the map on screen.
  const [x0, y0, x1, y1] = renderer.viewRect();
  miniCtx.strokeStyle = '#f4ecd8';
  miniCtx.lineWidth = 1;
  const rw = Math.max(2, Math.round(x1 - x0) - 1);
  const rh = Math.max(2, Math.round(y1 - y0) - 1);
  // On a looping map the box can run off one side and come back in at the other.
  const shifts = state.wrap ? [-1, 0, 1] : [0];
  for (const ky of shifts) {
    for (const kx of shifts) miniCtx.strokeRect(Math.round(x0) + kx * w + 0.5, Math.round(y0) + ky * h + 0.5, rw, rh);
  }
}

let miniDrag = false;
function minimapLook(e: MouseEvent): void {
  const rect = minimap.getBoundingClientRect();
  renderer.lookAt(((e.clientX - rect.left) / rect.width) * state.width, ((e.clientY - rect.top) / rect.height) * state.height);
}
minimap.addEventListener('mousedown', (e) => {
  miniDrag = true;
  minimapLook(e);
});
window.addEventListener('mousemove', (e) => {
  if (miniDrag) minimapLook(e);
});
window.addEventListener('mouseup', () => (miniDrag = false));

// ---------- menu ----------

const menu = $<HTMLDivElement>('menu');
/** True while the game is paused because the menu is open: closing it resumes. */
let menuPause = false;
const LEVEL_NOTES = [
  'Easy: rivals earn less, attack late, and rarely gang up on you. Learn the ropes.',
  'Normal: rivals play fair, but each goes to war every few minutes. Pull far ahead and they band together.',
  'Hard: rivals earn 30% more and team up against the leader every few minutes.',
  'Brutal: rivals earn 70% more, start richer, attack sooner and gang up often.',
  'Nightmare: rivals earn 2.6x, start rich, and up to four of them hit you at once every few minutes.',
];

function setMenuOpen(open: boolean): void {
  menu.classList.toggle('hidden', !open);
  setText('level-note', LEVEL_NOTES[settings.level]);
  if (open && !settings.paused) {
    menuPause = true;
    settings.paused = true;
    syncControls();
  } else if (!open && menuPause) {
    menuPause = false;
    setPaused(false);
  }
}

/** Facts about a building for the hotbar's info card: what it costs, how tough it is, what it does. */
/**
 * What a money or science building earns, in plain numbers a minute: its base, and what each
 * neighbour adds. Empty for anything that earns nothing.
 */
function yieldsOf(kind: number): string[] {
  const e = tuning.economy;
  const spec = unlockTuning(tuning, kind);
  const m = me().mods;
  const g = (v: number) => rate(v * 60 * m.gold);
  const sc = (v: number) => rate(v * 60 * m.science);
  switch (kind) {
    case Kind.Farm:
      return [`+${g(e.farmGoldPerSecond)} GOLD/MIN`, `+${g(e.farmNeighbourBonus)}/MIN PER TOUCHING FARM`];
    case Kind.Research:
      return [`+${sc(e.researchSciencePerSecond)} SCIENCE/MIN`];
    case Kind.Mine:
      return [`+${g(spec?.gold ?? 0)} GOLD/MIN`, `+${g(spec?.per ?? 0)}/MIN PER MOUNTAIN AROUND`];
    case Kind.Market:
      return [`+${g(spec?.per ?? 0)} GOLD/MIN PER HOUSE WITHIN ${spec?.radius}`];
    case Kind.Bank:
      return [`${rate((spec?.rate ?? 0) * 6000)}% OF SAVED GOLD EACH MINUTE`, `UP TO ${g(spec?.cap ?? 0)} GOLD/MIN`];
    case Kind.Library:
      return [`+${sc(spec?.science ?? 0)} SCIENCE/MIN`, `+${sc(spec?.per ?? 0)}/MIN PER SCIENCE BUILDING TOUCHING`];
    case Kind.Observatory:
      return [`+${sc(spec?.science ?? 0)} SCIENCE/MIN`, `+${sc(spec?.per ?? 0)}/MIN PER MOUNTAIN AROUND`];
    case Kind.Academy:
    case Kind.GreatLibrary:
      return [`+${sc(spec?.science ?? 0)} SCIENCE/MIN`];
    case Kind.PrintingPress:
      return [`DISCOVERIES ${Math.round((spec?.discount ?? 0) * 100)}% CHEAPER EACH`];
    case Kind.PowerPlant:
      return [`MONEY BUILDINGS +${Math.round((spec?.boost ?? 0) * 100)}% WITHIN ${spec?.radius}`];
    case Kind.Plaza:
      return [`CITY GROWS x${spec?.boost} WITHIN ${spec?.radius}`];
    case Kind.Granary:
      return [`+${g(spec?.per ?? 0)} GOLD/MIN PER FARM WITHIN ${spec?.radius}`];
    case Kind.Exchange:
      return [`+${g(spec?.per ?? 0)} GOLD/MIN PER MONEY BUILDING WITHIN ${spec?.radius}`];
    case Kind.Alchemist:
      return [`+${sc(spec?.science ?? 0)} SCIENCE/MIN`, `COSTS ${g(spec?.upkeep ?? 0)} GOLD/MIN`];
    case Kind.University:
      return [`+${sc(spec?.per ?? 0)} SCIENCE/MIN PER HOUSE WITHIN ${spec?.radius}`];
    case Kind.SpyDen:
      return [`+${sc(spec?.per ?? 0)} SCIENCE/MIN PER RIVAL ALIVE`];
    case Kind.Radar:
      return [`TOWERS +${spec?.boost} RANGE WITHIN ${spec?.radius}`];
    case Kind.TradingPost:
      return [`+${g(spec?.gold ?? 0)} GOLD/MIN`];
    case Kind.OilDerrick:
      return [`+${g(spec?.gold ?? 0)} GOLD/MIN`];
    case Kind.Mall:
      return [`+${g(spec?.gold ?? 0)} GOLD/MIN`, `+${g(spec?.per ?? 0)}/MIN PER HOUSE WITHIN ${spec?.radius}`];
    case Kind.Causeway:
    case Kind.Terraformer:
      return [`+${g(spec?.gold ?? 0)} GOLD/MIN`, `+${spec?.yield} GOLD PER SQUARE RESHAPED`];
    case Kind.Harbor:
      return [`+${g(spec?.gold ?? 0)} GOLD/MIN`, `+${g(spec?.per ?? 0)}/MIN PER WATER WITHIN ${spec?.radius}`];
    case Kind.Archive:
      return [`+${sc(spec?.science ?? 0)} SCIENCE/MIN`, `+${sc(spec?.per ?? 0)}/MIN PER DISCOVERY MADE`];
    case Kind.DataCenter:
      return [`+${sc(spec?.science ?? 0)} SCIENCE/MIN`, `+${Math.round((spec?.boost ?? 0) * 100)}% ON A POWER GRID`];
    default: {
      // Army buildings: how many units, and what each costs to keep.
      if (!isProducer(kind)) return [];
      const def = unitTuning(tuning, PRODUCES[kind]);
      return [`KEEPS ${def.cap + me().mods.armySize} ${UNIT_NAMES[PRODUCES[kind]]?.[1]?.toUpperCase() ?? 'UNITS'}`];
    }
  }
}

function statsFor(kind: number): string[] {
  const colony = me();
  const out: string[] = [];
  // Army buildings describe the unit they raise; their own health is noise on that card.
  const health = Math.round(maxHealth(tuning, kind) * colony.mods.structureHealth);
  if (health > 0 && !isProducer(kind)) out.push(`HEALTH ${health}`);
  const spec = unlockTuning(tuning, kind);
  if (kind === Kind.Crossbow || isTower(kind)) {
    const range = towerRange(tuning, colony, kind);
    if (range > 0) out.push(`RANGE ${range}`);
    const damage = kind === Kind.Crossbow ? tuning.defence.crossbow.damage : spec?.damage;
    if (damage) out.push(`DAMAGE ${Math.round(damage * colony.mods.towerDamage)}`);
    const reload = kind === Kind.Crossbow ? tuning.defence.crossbow.cooldownSeconds : spec?.cooldownSeconds;
    if (reload) out.push(`RELOAD ${+(reload * colony.mods.towerReload).toFixed(1)}S`);
  }
  if (isProducer(kind)) {
    const def = unitTuning(tuning, PRODUCES[kind]);
    out.push(`HEALTH ${Math.round(def.hp * colony.mods.unitHealth)}`);
    if (def.damage > 0) {
      out.push(`DAMAGE ${Math.round(def.damage * colony.mods.unitDamage)}`);
      out.push(def.range ? `RANGE ${def.range}` : 'MELEE');
    }
    out.push(`SPEED ${def.speed}`);
    out.push(`NEW UNIT EVERY ${Math.round(def.spawnSeconds * colony.mods.spawnTime)}S`);
  }
  out.push(...yieldsOf(kind).filter((line) => (kind !== Kind.Plaza && kind !== Kind.PowerPlant && kind !== Kind.Radar) || !line.includes('WITHIN')));
  if (kind === Kind.Plaza && spec) out.push(`GROWTH x${spec.boost}`, `REACH ${spec.radius}`);
  if ((kind === Kind.Factory || kind === Kind.PowerPlant) && spec) out.push(`+${Math.round((spec.boost ?? 0) * 100)}%`, `REACH ${spec.radius}`);
  if ((kind === Kind.MissileSilo || kind === Kind.NukeSilo) && spec) out.push('ANY RANGE', `BLAST ${spec.splash}`);
  if (kind === Kind.Radar && spec) out.push(`+${spec.boost} RANGE`, `REACH ${spec.radius}`);
  if (kind === Kind.Hex && spec) out.push('KILLS RISE FOR YOU');
  if (kind === Kind.Teleport && spec) out.push(`FLINGS ${spec.jumpMin}-${spec.jumpMax} SQUARES`);
  if (kind === Kind.Thorns && spec) out.push(`CUTS ${spec.thorns} PER STRIKE`);
  if (kind === Kind.Laser && spec) out.push('DAMAGE PER SECOND', 'HITS AIRCRAFT');
  if (kind === Kind.Mortar && spec) out.push(`MIN RANGE ${spec.minRange}`, `BLAST ${spec.splash}`);
  if (kind === Kind.Tesla && spec) out.push('PIERCES ARMOUR', `ARCS ${spec.arcRange} TO OTHER COILS`);
  if (kind === Kind.Napalm && spec) out.push(`BURNS ${spec.burnDps}/S FOR ${spec.burnSeconds}S`);
  if (kind === Kind.SAM && spec) out.push(`x${spec.vsAir} VS AIRCRAFT`);
  if (kind === Kind.StormSpire && spec) out.push(`LEAPS THROUGH ${(spec.jumps ?? 0) + 1}`, 'HITS AIRCRAFT');
  if (kind === Kind.Earthshaker && spec) out.push(`${spec.quake} TO EVERY BUILDING`, `STUN ${spec.stunSeconds}S`);
  if (kind === Kind.EMP && spec) out.push(`STUN ${spec.stunSeconds}S (MACHINES ${spec.mechStunSeconds}S)`);
  if (kind === Kind.ShieldGen && spec) out.push(`-${Math.round((1 - (spec.shield ?? 1)) * 100)}% DAMAGE`, 'STOPS MISSILES', `NUKES -${Math.round((1 - (spec.nukeShield ?? 1)) * 100)}%`, `REACH ${spec.radius}`);
  if (kind === Kind.Watchtower && spec) out.push(`LIT FOES TAKE +${Math.round((spec.markBonus ?? 0) * 100)}%`);
  if (kind === Kind.Volley && spec) out.push(`${spec.jumps} TARGETS AT ONCE`);
  return out;
}

function syncControls(): void {
  seedInput.value = settings.seedName;
  pauseButton.textContent = settings.paused ? 'PLAY' : 'PAUSE';
  pauseButton.classList.toggle('on', settings.paused);
  document.querySelectorAll<HTMLButtonElement>('.btn.speed').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.speed) === settings.speed);
  });
  document.querySelectorAll<HTMLButtonElement>('.btn.tool').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.kind) === settings.tool);
    // Only what this colony has discovered is shown.
    b.classList.toggle('hidden', b.dataset.tab !== settings.tab || isLocked(me(), Number(b.dataset.kind)));
  });
  document.querySelectorAll<HTMLButtonElement>('.btn.tab').forEach((b) => {
    b.classList.toggle('on', b.dataset.tab === settings.tab);
  });
  document.querySelectorAll<HTMLButtonElement>('.btn.order').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.target) === me().order && !(me().campOrder > 0 && b.dataset.target === '0'));
  });
  edgeButton.textContent = `EDGE VIEW: ${settings.showEdge ? 'ON' : 'OFF'}`;
  edgeButton.classList.toggle('on', settings.showEdge);
  rivalsButton.textContent = settings.rivals > 0 ? `RIVALS: ${settings.rivals}` : 'RIVALS: NONE';
  rivalsButton.classList.toggle('on', settings.rivals > 0);
  attacksButton.textContent = `AI ATTACKS: ${settings.aiAttacks ? 'ON' : 'OFF'}`;
  attacksButton.classList.toggle('on', settings.aiAttacks);
  disastersButton.textContent = `DISASTERS: ${settings.disasters ? 'ON' : 'OFF'}`;
  disastersButton.classList.toggle('on', settings.disasters);
  dayNightButton.textContent = `DAY & NIGHT: ${renderer.dayNight ? 'ON' : 'OFF'}`;
  dayNightButton.classList.toggle('on', renderer.dayNight);
  levelButton.textContent = `LEVEL: ${LEVELS[settings.level]}`;
  // The map: which kind is chosen, and what this game's map and start are like.
  $('btn-maptype').textContent = `MAP: ${settings.mapType === 'any' ? 'ANY' : MAP_NAMES[settings.mapType].toUpperCase()}`;
  const mapName = state.mapTitle || (MAP_NAMES[state.mapType as MapType] ?? 'A custom map');
  setText('map-note', `This game: ${mapName}. You start beside ${FLAVOUR_TEXT[me().flavour] ?? 'open ground'}.`);
  levelButton.classList.toggle('on', settings.level >= 2);
}

/** The income view and breakdown: on with I, the INCOME button, or a click on the gold split. */
function toggleIncome(): void {
  settings.showIncome = !settings.showIncome;
  $('income').classList.toggle('hidden', !settings.showIncome);
  $('btn-income').classList.toggle('on', settings.showIncome);
  refreshIncome();
}

/** Every source of gold and science, what it brings in a minute, and each kind's best building. */
function refreshIncome(): void {
  if (!settings.showIncome) return;
  const colony = me();
  const e = tuning.economy;
  const m = colony.mods;
  const rows: Array<[string, number, string, string]> = [];
  const d = colony.dormant;
  rows.push(['HOUSES', (e.houseGoldPerSecond * m.houseGold * (colony.houses - d.houses + e.terrainHouseBonus * colony.terrainHouses) + e.towerGoldPerSecond) * m.gold, `${colony.houses} houses + tower`, 'gold']);
  rows.push(['FARMS', (e.farmGoldPerSecond * (colony.counts[Kind.Farm] - d.farms) + e.farmNeighbourBonus * (colony.farmLinks - d.farmLinks)) * m.gold, `${colony.counts[Kind.Farm]} farms`, 'gold']);
  const byKind = new Map<number, { total: number; best: number; count: number }>();
  for (const c of state.military) {
    if (state.owner[c] !== PLAYER) continue;
    const kind = state.kind[c];
    if (!ECONOMY.includes(kind) && !SCIENCE.includes(kind)) continue;
    const y = earningAt(state, tuning, c);
    // A Fishery earns through its boats: what they have landed, on average.
    const v = SCIENCE.includes(kind) ? y.science : kind === Kind.Wharf ? catchPerSecond(state, tuning, c) : y.gold;
    const row = byKind.get(kind) ?? { total: 0, best: -Infinity, count: 0 };
    row.total += v;
    row.best = Math.max(row.best, v);
    row.count++;
    byKind.set(kind, row);
  }
  for (const [kind, r] of byKind) rows.push([KIND_NAMES[kind].toUpperCase(), r.total, `${r.count} · best ${rate(r.best * 60)}`, SCIENCE.includes(kind) ? 'science' : 'gold']);
  if (colony.counts[Kind.Research] > 0) rows.push(['RESEARCH', (colony.counts[Kind.Research] - d.research) * e.researchSciencePerSecond * m.science, `${colony.counts[Kind.Research]} buildings`, 'science']);
  const html =
    '<h2>INCOME PER MINUTE <span class="h2-note">I</span></h2>' +
    rows
      .map(([name, v, note, kind]) => `<div class="income-row ${kind}${v < 0 ? ' neg' : ''}"><span>${name}</span><b>${v >= 0 ? '+' : ''}${rate(v * 60)}</b><i>${note}</i></div>`)
      .join('') +
    `<p class="note">Numbers over your buildings show what each earns a minute (* = boosted by a Power Plant; red = earning nothing).</p>`;
  const el = $('income');
  if (el.innerHTML !== html) el.innerHTML = html;
}

/** The mode's goal and the race for it, in the top bar. */
function refreshObjective(): void {
  const el = $('objective');
  const m = tuning.modes;
  let text = '';
  const name = (id: number) => (id === PLAYER ? 'YOU' : colonyName(id).toUpperCase());
  const mmss = (ticks: number) => clock(Math.max(0, ticks));
  if (state.mode === 'laststand') text = `SURVIVE ${mmss(m.lastStandSeconds * tuning.tickRate - state.tick)}`;
  else if (state.mode === 'goldrush') {
    const lead = modeLeader(state);
    text = `GOLD RUSH ${Math.floor(me().gold)}/${m.goldRushTarget}` + (lead && lead !== PLAYER ? ` · ${name(lead)} ${Math.floor(state.colonies[lead - 1].gold)}` : '');
  } else if (state.mode === 'apocalypse') {
    let dead = 0;
    for (const u of state.units) if (u.owner === 0) dead++;
    const alive = state.colonies.filter((c) => c.alive).length;
    text = `WAVE ${state.wave} · NEXT ${mmss(state.nextWave - state.tick)} · ${dead} DEAD WALK · ${alive} CITIES LEFT`;
  } else if (state.mode === 'blitz') text = 'BLITZ';
  else if (state.mode === 'sandbox') text = 'SANDBOX';
  el.classList.toggle('hidden', text === '');
  el.classList.toggle('alarm', state.mode === 'apocalypse' && state.nextWave - state.tick < 5 * tuning.tickRate);
  if (el.textContent !== text) el.textContent = text;
}

function setText(id: string, value: string | number): void {
  const el = $(id);
  const text = String(value);
  if (el.textContent !== text) el.textContent = text;
}

function perSecond(value: number): string {
  return `+${value.toFixed(value < 10 ? 1 : 0)}/s`;
}

function refreshHud(): void {
  const colony = me();
  refreshObjective();
  refreshIncome();

  setText('res-gold', Math.floor(colony.gold));
  setText('res-gold-rate', perSecond(goldPerSecond(colony, tuning)));
  setText('res-science', `${Math.floor(colony.science)}/${nextThreshold(tuning, colony)}`);
  refreshResearch();
  checkDiscovery();
  checkChampion();
  setText('res-science-rate', perSecond(sciencePerSecond(colony, tuning)));

  // The Center Tower's health: green, then gold, then red as it falls.
  const towerFull = towerMaxHealth(tuning, colony);
  const towerShare = Math.max(0, colony.towerHp) / towerFull;
  const towerBar = $('tower-bar');
  const towerWidth = `${Math.round(towerShare * 100)}%`;
  if (towerBar.style.width !== towerWidth) towerBar.style.width = towerWidth;
  towerBar.className = towerShare > 0.6 ? '' : towerShare > 0.3 ? 'warn' : 'danger';
  towerBar.parentElement!.title = `${Math.max(0, Math.ceil(colony.towerHp))} / ${Math.round(towerFull)} health`;

  // The army: how many of each unit type are alive, out of what the buildings support.
  const alive = new Map<number, number>();
  let total = 0;
  for (const u of state.units) {
    // (Fishing boats are not soldiers.)
    if (u.owner !== PLAYER || u.type === UnitType.FishingBoat) continue;
    alive.set(u.type, (alive.get(u.type) ?? 0) + 1);
    total++;
  }
  setText('st-army', String(total));
  refreshArmyList(alive);

  // Progress to the next discovery.
  const bar = $('sci-bar');
  const share = `${Math.min(100, Math.round((colony.science / nextThreshold(tuning, colony)) * 100))}%`;
  if (bar.style.width !== share) bar.style.width = share;
  // The order can change without a click (a target falls), so keep its buttons in step.
  document.querySelectorAll<HTMLButtonElement>('.btn.order').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.target) === colony.order && !(colony.campOrder > 0 && b.dataset.target === '0'));
  });

  setText('clock', clock(state.tick));
  updateMusic();
  setText('age-name', tuning.ages[me().age - 1].name.toUpperCase());
  // A clear PAUSED badge, unless a card on screen already explains the pause.
  const card = ['intro', 'research', 'menu', 'banner'].some((id) => !$(id).classList.contains('hidden'));
  $('paused-badge').classList.toggle('hidden', !settings.paused || card);
  const now = performance.now();
  for (const tool of TOOLS) {
    const button = toolBar.querySelector<HTMLButtonElement>(`[data-kind="${tool.kind}"]`);
    if (!button) continue;
    const locked = isLocked(colony, tool.kind);
    // A building just unlocked by research: announce it and make its button glow for a while.
    if (!locked && !knownUnlocked.has(tool.kind)) {
      knownUnlocked.add(tool.kind);
      // (At tick 0 these are just the starting buildings: nothing to announce.)
      if (state.tick > 0) {
        freshUntil.set(tool.kind, now + 12000);
        showToast(`NEW ${categoryOf(tool.kind).toUpperCase()}: ${tool.label.toUpperCase()}`);
      }
    }
    // Undiscovered buildings stay off the bar altogether.
    button.classList.toggle('hidden', locked || button.dataset.tab !== settings.tab);
    button.classList.toggle('fresh', (freshUntil.get(tool.kind) ?? 0) > now);
    if (locked) continue;
    const cost = costOf(state, tuning, PLAYER, tool.kind);
    const owned = colony.counts[tool.kind];
    const price = cost === 0 ? 'FREE' : `${cost}G`;
    setText(`cost-${tool.kind}`, owned > 0 ? `${price} · x${owned}` : price);
    button.title = tool.label;
    button.classList.toggle('poor', colony.gold < cost);
  }
  for (const tab of TABS) {
    const open = tab.tools.filter((tool) => !isLocked(colony, tool.kind)).length;
    setText(`tab-count-${tab.id}`, String(open));
    const fresh = tab.tools.some((tool) => (freshUntil.get(tool.kind) ?? 0) > now);
    tabBar.querySelector(`[data-tab="${tab.id}"]`)?.classList.toggle('fresh', fresh && tab.id !== settings.tab);
  }

  drawMinimap();
  // The hint bar only shows up when it has something to say.
  const html = describe(hover);
  if (tip.innerHTML !== html) tip.innerHTML = html;
  tip.classList.toggle('card', html.startsWith('<div class="info"'));
  tip.classList.toggle('hidden', html === '');
}

function touchesPlayer(cell: number): boolean {
  const w = state.width;
  const x = cell % w;
  const y = (cell / w) | 0;
  const mine = (c: number) => state.owner[c] === PLAYER && isSource(state, c);
  return (y > 0 && mine(cell - w)) || (x < w - 1 && mine(cell + 1)) || (y < state.height - 1 && mine(cell + w)) || (x > 0 && mine(cell - 1));
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** What converting the hovered house with the selected tool would cost and do. */
function describeBuild(cell: number): string {
  const tool = TOOLS.find((t) => t.kind === settings.tool);
  if (!tool) return '';
  const colony = me();
  const cost = costOf(state, tuning, PLAYER, tool.kind);
  let text = `<b>${tool.label} here</b> — ${cost === 0 ? 'free' : `${cost} gold`}`;
  if (colony.gold < cost) text += ` (you have ${Math.floor(colony.gold)})`;
  text += '. ';
  const preview = buildingYield(state, tuning, cell, PLAYER, tool.kind);
  if (preview.gold > 0 || preview.science > 0) {
    const what = preview.gold > 0 ? `${rate(preview.gold * 60)} gold` : `${rate(preview.science * 60)} science`;
    text += `Here it would make ${what} a minute. `;
  } else if (tool.kind === Kind.Farm) {
    const beside = ownFarmNeighbours(state, cell, PLAYER);
    const perMinute = rate(farmYieldAt(state, tuning, cell, PLAYER) * 60);
    text +=
      beside > 0
        ? `Touches ${plural(beside, 'farm')}: adds ${perMinute} gold a minute. `
        : `No farm beside it: adds only ${perMinute} gold a minute. Farms earn more in groups. `;
  } else {
    text += `${KIND_NOTES[tool.kind]} `;
  }
  text +=
    state.edgePos[cell] !== -1
      ? 'This is an edge house: you also give up growth here.'
      : 'Interior house: you give up only its gold income.';
  return `<span>${text}</span>`;
}

/** One line of plain language about the hovered cell. */
function describe(cell: number): string {
  if (toolHover) {
    // An info card: name, kind, price, what it does, and its numbers.
    const cost = costOf(state, tuning, PLAYER, toolHover);
    const poor = me().gold < cost ? ' poor' : '';
    const chips = statsFor(toolHover)
      .map((s) => `<span>${s}</span>`)
      .join('');
    return (
      `<div class="info"><div class="info-head"><b>${KIND_NAMES[toolHover].toUpperCase()}</b>` +
      `<span class="tag ${categoryOf(toolHover)}">${categoryOf(toolHover).toUpperCase()}</span>` +
      `<span class="info-cost${poor}">${cost === 0 ? 'FREE' : `${cost} GOLD`}</span></div>` +
      `<div class="info-text">${KIND_NOTES[toolHover]}${
        rises(toolHover) ? ' <i>Each one costs 10% more than the last.</i>' : ''
      }</div>` +
      (chips ? `<div class="chips">${chips}</div>` : '') +
      `</div>`
    );
  }
  if (cell >= 0 && !settings.tool) {
    const u = unitAt(cell);
    if (u) {
      const barbarian = u.owner === 0 && (u.camp ?? -1) >= 0;
      const owner = barbarian ? 'Barbarian' : u.owner === 0 ? 'The dead' : u.owner === PLAYER ? 'Your' : `${colonyName(u.owner)}'s`;
      const name = UNIT_NAMES[u.type]?.[0] ?? 'unit';
      const full = Math.round(barbarian ? guardMaxHp(tuning, state, u) : unitTuning(tuning, u.type).hp * (u.owner > 0 ? state.colonies[u.owner - 1].mods.unitHealth : 1));
      const role = barbarian ? 'Guards its camp and never leaves it.' : u.home <= -2 ? `Champion. ${UNIT_ROLES[u.type] ?? ''} Guards the Center Tower; back a minute after it falls.` : (UNIT_ROLES[u.type] ?? '');
      return `<span><b>${owner} ${name}</b> — ${Math.max(0, Math.ceil(u.hp))}/${full} health. ${role}</span>`;
    }
  }
  const campHere = campNear(cell);
  if (campHere >= 0) {
    const camp = state.camps[campHere];
    const guards = state.units.filter((u) => u.owner === 0 && u.camp === campHere).length;
    const sent = me().campOrder === campHere + 1;
    return `<span><b>Barbarian camp</b> — ${'★'.repeat(camp.tier)} ${guards} guards, ${Math.ceil(camp.hp)}/${camp.maxHp} health. Destroy it to win a <b>champion</b>. ${sent ? 'Your army is on its way: click again to call it off.' : 'Click to send your army.'}</span>`;
  }
  if (cell < 0) {
    return settings.tool
      ? '<span><b>BUILD MODE</b> — click or drag across your houses. <kbd>ESC</kbd> puts the tool away.</span>'
      : '';
  }
  const owner = state.owner[cell];
  const kind = state.kind[cell];
  if (owner !== 0) {
    const mine = owner === PLAYER;
    const who = mine ? 'Your' : `${COLONY[(owner - 1) % COLONY.length].name}'s`;
    const dormant = state.cutOff[cell] ? ' Cut off from its tower: dormant until reconnected.' : '';
    const health = `${Math.max(0, Math.ceil(healthAt(state, cell)))}/${Math.round(maxHealthAt(state, tuning, cell))} health.${dormant}`;
    if (kind === Kind.Tower) {
      const sent = me().order === owner && me().campOrder === 0;
      const click = mine ? ' Click to call your army home (Hold).' : !state.colonies[owner - 1]?.alive ? '' : sent ? ' Your army is on its way: click again to call it off.' : ' Click to send your army.';
      return `<span><b>${who} Center Tower</b> — ${health} It shoots enemy units that come close. If it falls, the colony falls.${click}</span>`;
    }
    if (kind === Kind.Farm) {
      // A farm says plainly what it earns, and how much of that its neighbours add.
      const m = state.colonies[owner - 1].mods.gold;
      const touching = ownFarmNeighbours(state, cell, owner);
      const own = tuning.economy.farmGoldPerSecond * m;
      const bonus = tuning.economy.farmNeighbourBonus * touching * m;
      const earns = state.cutOff[cell] ? 'Cut off from its tower: earns nothing until reconnected.' : `Earns <b>${rate((own + bonus) * 60)} gold a minute</b>: ${rate(own * 60)} of its own, +${rate(bonus * 60)} from ${plural(touching, 'touching farm')}.`;
      return `<span><b>${who} Farm</b> — ${earns}${touching < 4 ? ' More farms beside it earn more.' : ''}</span>`;
    }
    if (kind !== Kind.House) {
      const state_ = isActive(state, cell) ? '' : ' Still under construction: weak, and not working yet.';
      const earn = earningAt(state, tuning, cell);
      if (kind === Kind.Wharf) earn.gold = catchPerSecond(state, tuning, cell);
      const earning = ECONOMY.includes(kind) || SCIENCE.includes(kind)
        ? ` <b class="earning">${SCIENCE.includes(kind) ? `+${rate(earn.science * 60)} science` : `${earn.gold >= 0 ? '+' : ''}${rate(earn.gold * 60)} gold`} a minute ${kind === Kind.Wharf ? 'from its boats, on average' : 'right now'}${earn.powered ? ' (boosted by a Power Plant)' : ''}.</b>`
        : '';
      return `<span><b>${who} ${KIND_NAMES[kind]}</b> — ${health}${earning} ${KIND_NOTES[kind]}${state_}</span>`;
    }
    if (mine && settings.tool) return describeBuild(cell);
    if (state.edgePos[cell] !== -1) {
      return mine
        ? `<span><b>Edge house</b> — still growing. Converting it gives up growth here.</span>`
        : `<span><b>${who} edge house</b> — still growing.</span>`;
    }
    return mine
      ? `<span><b>Interior house</b> — no empty neighbour, so it has no growth left to lose.</span>`
      : `<span><b>${who} interior house</b> — it cannot grow any more.</span>`;
  }
  if (state.feature[cell] === 1) return '<span><b>Ancient Ruins</b>: a <b>free discovery</b>. Click to send three troops to drag it home (Hold calls them back), or grow onto it.</span>';
  if (state.feature[cell] === 2) return `<span><b>Treasure</b>: <b>+${tuning.map.treasureGold} gold</b>. Click to send three troops to drag it home (Hold calls them back), or grow onto it.</span>`;
  if (kind === Kind.Rubble) return '<span><b>Rubble</b> — nothing can grow here until it clears. Units can cross it.</span>';
  const terrain = state.terrain[cell];
  if (terrain === Terrain.Water) return '<span><b>Water</b> — closed to growth; armies on foot cannot cross it (aircraft fly over). Houses beside it earn 50% more.</span>';
  if (terrain === Terrain.Mountain) return '<span><b>Mountain</b> — closed to growth, and armies on foot cannot cross it: <b>Sappers</b> blast a way through, aircraft fly over, and the <b>Roads</b> breakthrough cuts passes for every unit. Houses beside it earn 50% more.</span>';
  const reach = isGrowable(state, cell) && touchesPlayer(cell) ? ' Your city can grow here next.' : '';
  if (terrain === Terrain.Forest) return `<span><b>Forest</b> — slow to grow into, but every square cleared pays +${tuning.economy.lumberGold} gold of timber.${reach}</span>`;
  return `<span><b>Open grass</b> — free land.${reach}</span>`;
}

// ---------- research ----------

const researchButton = $<HTMLButtonElement>('btn-research');
const researchPanel = $<HTMLDivElement>('research');
const researchCards = $<HTMLDivElement>('research-cards');
const rerollButton = $<HTMLButtonElement>('btn-reroll');
/** The offer the cards currently show, so they are rebuilt only when it changes. */
let shownOffer = '';
let announcedDraws = 0;
/** True while the game is paused because a discovery is waiting: it resumes once the choice is made. */
let researchPause = false;

function setResearchOpen(open: boolean): void {
  researchPanel.classList.toggle('hidden', !open || !me().offer);
}

/**
 * A new discovery for the player stops everything (the user's change to D17): the game pauses
 * and the choice opens at once. Returns true if that just happened.
 */
function checkDiscovery(): boolean {
  if (onTitle) return false;
  const colony = me();
  if (!colony.alive || !colony.offer || colony.drawsEarned <= announcedDraws) return false;
  announcedDraws = colony.drawsEarned;
  sound.play('discovery');
  if (!settings.paused) {
    researchPause = true;
    settings.paused = true;
    syncControls();
  }
  refreshResearch();
  setResearchOpen(true);
  return true;
}

function refreshResearch(): void {
  const colony = me();
  const ready = colony.alive && colony.offer !== null;
  researchButton.classList.toggle('hidden', !ready);
  researchButton.textContent = colony.pendingDraws > 1 ? `DISCOVERY READY x${colony.pendingDraws}` : 'DISCOVERY READY';
  if (!ready) {
    researchPanel.classList.add('hidden');
    shownOffer = '';
    return;
  }
  const key = (colony.offer as string[]).join(',');
  if (key !== shownOffer) {
    shownOffer = key;
    researchCards.innerHTML = '';
    (colony.offer as string[]).forEach((id, index) => {
      const option = researchOption(id);
      const card = document.createElement('button');
      card.className = `btn card ${option.kind}`;
      const tag = document.createElement('span');
      tag.className = 'card-tag';
      const unlocks = option.unlock ? Number(Object.keys(UNLOCK_KEY).find((k) => UNLOCK_KEY[Number(k)] === option.unlock)) : 0;
      const kindTag = unlocks ? `NEW ${categoryOf(unlocks).toUpperCase()}` : 'RARE MODIFIER';
      tag.textContent = `${kindTag} · ${tuning.ages[(option.age ?? 1) - 1].name.toUpperCase()}`;
      if (option.kind === 'modifier') card.classList.add('rare');
      if (unlocks) {
        card.classList.add('unlock');
        const icon = document.createElement('canvas');
        icon.width = 8;
        icon.height = 8;
        icon.className = 'card-icon';
        drawIcon(icon, renderer.sprites.colonies[PLAYER - 1].buildings[unlocks]);
        card.append(icon);
      }
      const name = document.createElement('span');
      name.className = 'card-name';
      name.textContent = option.name.toUpperCase();
      const text = document.createElement('span');
      text.className = 'card-text';
      text.textContent = option.text;
      card.append(tag, name, text);
      if (unlocks) {
        const price = costOf(state, tuning, PLAYER, unlocks);
        const cost = document.createElement('span');
        cost.className = 'card-cost';
        cost.textContent = price === 0 ? 'FREE TO BUILD' : `COSTS ${price} GOLD EACH`;
        const earns = yieldsOf(unlocks);
        if (earns.length > 0) {
          const yields = document.createElement('span');
          yields.className = 'card-yield';
          yields.textContent = earns.join(' · ');
          card.append(yields);
        }
        card.append(cost);
      }
      card.addEventListener('click', () => {
        applyCommand(state, tuning, { type: 'research', owner: PLAYER, choice: index }, events);
        showToast(`DISCOVERED: ${option.name.toUpperCase()}`);
        // More draws banked: the next choice is already laid out, so keep the card open.
        // Otherwise close it, and carry on if the game was running when the discovery came.
        if (colony.pendingDraws === 0) {
          setResearchOpen(false);
          if (researchPause) {
            researchPause = false;
            setPaused(false);
          }
        }
      });
      researchCards.append(card);
    });
    // Or no discovery at all: a faster-growing city. It does not bring the next age closer.
    const offerCount = (colony.offer as string[]).length;
    const grow = document.createElement('button');
    grow.className = 'btn card grow';
    const growName = document.createElement('span');
    growName.className = 'card-name';
    growName.textContent = `OR: +${Math.round(tuning.research.growthChoice * 100)}% CITY GROWTH`;
    const growText = document.createElement('span');
    growText.className = 'card-text';
    growText.textContent = `+${Math.round(tuning.research.growthChoice * 100)}% city growth.`;
    grow.append(growName, growText);
    grow.addEventListener('click', () => {
      applyCommand(state, tuning, { type: 'research', owner: PLAYER, choice: offerCount }, events);
      showToast(`YOUR CITY NOW GROWS ${Math.round((me().mods.growth - 1) * 100)}% FASTER`);
      refreshResearch();
      if (!me().offer) {
        setResearchOpen(false);
        if (researchPause) {
          researchPause = false;
          setPaused(false);
        }
      }
    });
    researchCards.append(grow);
    const taken = colony.picks.map((id) => researchOption(id).name).join(', ');
    $('research-taken').textContent = taken ? `Your discoveries: ${taken}.` : 'No discoveries yet.';
  }
  const rerollPrice = rerollCost(tuning, colony);
  rerollButton.textContent = `RE-ROLL (${rerollPrice} GOLD)`;
  rerollButton.classList.toggle('poor', colony.gold < rerollPrice);
}

researchButton.addEventListener('click', () => setResearchOpen(true));
rerollButton.addEventListener('click', () => {
  if (!applyCommand(state, tuning, { type: 'reroll', owner: PLAYER }, events)) flashGold();
});

// ---------- commands ----------

let denyTimer = 0;

/** Flash the gold counter when a conversion is refused for lack of gold. */
function flashGold(): void {
  goldRow.classList.add('deny');
  window.clearTimeout(denyTimer);
  denyTimer = window.setTimeout(() => goldRow.classList.remove('deny'), 350);
}

function convert(cell: number): void {
  if (!settings.tool || !canConvertTo(state, PLAYER, cell, settings.tool)) return;
  if (!canAfford(state, tuning, PLAYER, settings.tool)) {
    flashGold();
    return;
  }
  // Orders are allowed while paused (D27), so commands apply immediately rather than on a tick.
  applyCommand(state, tuning, { type: 'convert', owner: PLAYER, cell, to: settings.tool }, events);
}

/** Convert every cell on the straight line between two cells, so a fast drag never skips one. */
function convertLine(from: number, to: number): void {
  if (to < 0) return;
  if (from < 0) {
    convert(to);
    return;
  }
  const w = state.width;
  let x = from % w;
  let y = (from / w) | 0;
  const x1 = to % w;
  const y1 = (to / w) | 0;
  const dx = Math.abs(x1 - x);
  const dy = Math.abs(y1 - y);
  const sx = x < x1 ? 1 : -1;
  const sy = y < y1 ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    convert(y * w + x);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
  }
}

let toolHover = 0;

function setTab(tab: Category): void {
  settings.tab = tab;
  // Keep the tool only if it belongs to the tab on show.
  if (settings.tool && categoryOf(settings.tool) !== tab) settings.tool = 0;
  syncControls();
}

function setTool(kind: number): void {
  if (kind !== 0 && kind !== settings.tool) sound.play('pick');
  settings.tool = kind;
  syncControls();
}

function setPaused(paused: boolean): void {
  // A discovery is waiting: the game stays paused until it is chosen.
  if (!paused && me().alive && me().offer) {
    setResearchOpen(true);
    return;
  }
  // So is a champion.
  if (!paused && me().alive && me().championOffer) {
    championPanel.classList.remove('hidden');
    return;
  }
  settings.paused = paused;
  syncControls();
}

// ---------- champions ----------

const championPanel = $<HTMLDivElement>('champions');
const championCards = $<HTMLDivElement>('champion-cards');
let shownChampions = '';
let championPause = false;

/**
 * A camp fell to the player: the game pauses and two champions are on offer. Returns true if
 * that just happened.
 */
function checkChampion(): boolean {
  if (onTitle) return false;
  const colony = me();
  const offer = colony.alive ? colony.championOffer : null;
  if (!offer) {
    if (shownChampions) {
      championPanel.classList.add('hidden');
      shownChampions = '';
    }
    return false;
  }
  const key = `${offer.join(',')}:${colony.champions.length}`;
  if (key === shownChampions) return false;
  shownChampions = key;
  championCards.innerHTML = '';
  offer.forEach((type, index) => {
    const card = document.createElement('button');
    card.className = 'btn card champion';
    // In your colour, the champion itself big, in its outline.
    card.style.borderColor = COLONY[(PLAYER - 1) % COLONY.length].main;
    const team = renderer.sprites.colonies[PLAYER - 1];
    const body = team.units[type][0];
    const icon = document.createElement('canvas');
    icon.width = body.width + 2;
    icon.height = body.height + 2;
    icon.className = 'champ-icon';
    const g = icon.getContext('2d') as CanvasRenderingContext2D;
    const ring = team.unitsOutline[type]?.[0];
    if (ring) g.drawImage(ring.plain[0], 0, 0);
    g.drawImage(body, 1, 1);
    const name = document.createElement('span');
    name.className = 'card-name';
    name.textContent = (UNIT_NAMES[type]?.[0] ?? 'Champion').toUpperCase();
    // Its two attacks, one to a line.
    const text = document.createElement('span');
    text.className = 'champ-moves';
    const [hit, special] = CHAMPION_MOVES[type] ?? [UNIT_ROLES[type] ?? '', ''];
    text.innerHTML = `<span><b>ATTACK</b> ${hit}</span>` + (special ? `<span><b>SPECIAL</b> ${special}</span>` : '');
    const stats = document.createElement('span');
    stats.className = 'card-yield';
    const spec = unitTuning(tuning, type);
    stats.textContent = `HEALTH ${Math.round(spec.hp * colony.mods.unitHealth)} · DAMAGE ${Math.round(spec.damage * colony.mods.unitDamage)}${spec.range ? ` · RANGE ${spec.range}` : ''}`;
    card.append(icon, name, text, stats);
    card.addEventListener('click', () => {
      applyCommand(state, tuning, { type: 'champion', owner: PLAYER, choice: index }, events);
      championPanel.classList.add('hidden');
      shownChampions = '';
      if (championPause) {
        championPause = false;
        setPaused(false);
      }
    });
    championCards.append(card);
  });
  championPanel.classList.remove('hidden');
  sound.play('discovery');
  if (!settings.paused) {
    championPause = true;
    settings.paused = true;
    syncControls();
  }
  return true;
}

function restart(randomize: boolean): void {
  settings.seedName = randomize ? randomSeedName() : seedInput.value.trim().toUpperCase() || randomSeedName();
  newGame();
}

// ---------- input ----------

const pointer = { down: false, painting: false, panning: false, x: 0, y: 0, lastPaint: -1 };

function toDevice(e: MouseEvent): [number, number] {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  return [(e.clientX - rect.left) * dpr, (e.clientY - rect.top) * dpr];
}

/** The barbarian camp at (or right beside) this square, as an index, or -1. */
function campNear(cell: number): number {
  if (cell < 0) return -1;
  const x = cell % state.width;
  const y = (cell / state.width) | 0;
  for (let i = 0; i < state.camps.length; i++) {
    const camp = state.camps[i];
    if (!camp.alive) continue;
    const cx = camp.cell % state.width;
    const cy = (camp.cell / state.width) | 0;
    if (x >= cx - 1 && x <= cx + 2 && y >= cy - 1 && y <= cy + 2) return i;
  }
  return -1;
}

/** The rival colony whose standing Center Tower covers this square (its id), or 0. */
function rivalTowerAt(cell: number): number {
  if (cell < 0 || state.kind[cell] !== Kind.Tower) return 0;
  const owner = state.owner[cell];
  if (owner === 0 || owner === PLAYER || !state.colonies[owner - 1]?.alive) return 0;
  return owner;
}

/** Is this square part of the player's own Center Tower? */
function ownTowerAt(cell: number): boolean {
  return cell >= 0 && state.kind[cell] === Kind.Tower && state.owner[cell] === PLAYER;
}

/** A landmark (on the ground, or being dragged) at or right beside this square: the cell to haul from, or -1. */
function landmarkAt(cell: number): number {
  if (cell < 0) return -1;
  if (state.feature[cell] !== 0) return cell;
  const w = state.width;
  const x = (cell % w) + 0.5;
  const y = ((cell / w) | 0) + 0.5;
  // A load on the move (anyone's): a click on it, near it, or on its crew (who walk out ahead
  // of it and hide it) picks it, as its own square.
  let best: (typeof state.loads)[number] | undefined;
  let bestD = 2.2;
  for (const l of state.loads) {
    const d = Math.hypot(l.x - x, l.y - y);
    if (d < bestD) {
      bestD = d;
      best = l;
    }
  }
  if (!best) {
    for (const u of state.units) {
      if (!u.drag || u.hp <= 0 || Math.hypot(u.x - x, u.y - y) > 0.9) continue;
      best = state.loads.find((l) => l.id === u.drag);
      if (best) break;
    }
  }
  if (best) return Math.floor(best.y) * w + Math.floor(best.x);
  // A square off still counts: the chest's sprite spills over its square.
  for (const d of [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1]) {
    const n = cell + d;
    if (n >= 0 && n < state.feature.length && state.feature[n] !== 0 && Math.abs((n % w) - (cell % w)) <= 1) return n;
  }
  return -1;
}

/** A plain click on a camp or a rival's tower sends the army against it (or calls it off). */
let clickStart: [number, number] | null = null;

canvas.addEventListener('mousedown', (e) => {
  const [mx, my] = toDevice(e);
  pointer.down = true;
  pointer.x = mx;
  pointer.y = my;
  clickStart = e.button === 0 && !settings.tool ? [mx, my] : null;
  if (e.button === 0 && settings.tool) {
    pointer.painting = true;
    pointer.lastPaint = renderer.cellAt(mx, my);
    convert(pointer.lastPaint);
  } else {
    pointer.panning = true;
    canvas.classList.add('panning');
  }
  e.preventDefault();
});

window.addEventListener('mousemove', (e) => {
  const [mx, my] = toDevice(e);
  if (pointer.panning) renderer.pan(mx - pointer.x, my - pointer.y);
  pointer.x = mx;
  pointer.y = my;
  hover = e.target === canvas || pointer.down ? renderer.cellAt(mx, my) : -1;
  if (pointer.painting && hover >= 0) {
    convertLine(pointer.lastPaint, hover);
    pointer.lastPaint = hover;
  }
});

window.addEventListener('mouseup', (e) => {
  if (clickStart && e.target === canvas && Math.hypot(pointer.x - clickStart[0], pointer.y - clickStart[1]) < 6 && me().alive) {
    const cell = renderer.cellAt(pointer.x, pointer.y);
    const camp = campNear(cell);
    const rival = rivalTowerAt(cell);
    const landmark = landmarkAt(cell);
    if (landmark >= 0) {
      // An order like an attack: the army goes to drag it home, then holds. Clicking the one
      // already being hauled (or Hold) sends no more hands; the crew on the rope brings it in.
      const w = state.width;
      const held = me().haul ? state.loads.find((l) => l.id === me().haul) : undefined;
      if (held && Math.hypot(held.x - ((landmark % w) + 0.5), held.y - (((landmark / w) | 0) + 0.5)) < 1.6) {
        applyCommand(state, tuning, { type: 'haul', owner: PLAYER, cell: -1 }, events);
      } else if (applyCommand(state, tuning, { type: 'haul', owner: PLAYER, cell: landmark }, events)) sound.play('horn');
      // (The attack, if any, gives way: HOLD lights up at once.)
      syncControls();
    } else if (camp >= 0) {
      const off = me().campOrder === camp + 1;
      applyCommand(state, tuning, off ? { type: 'order', owner: PLAYER, target: 0 } : { type: 'raid', owner: PLAYER, camp: camp + 1 }, events);
      if (!off) sound.play('horn');
      syncControls();
    } else if (rival > 0) {
      // Same as the ATTACK button for that colony; a second click calls the army home.
      const off = me().order === rival && me().campOrder === 0;
      applyCommand(state, tuning, { type: 'order', owner: PLAYER, target: off ? 0 : rival }, events);
      syncControls();
    } else if (ownTowerAt(cell)) {
      // Your own tower: everyone home, on Hold, haulers too.
      applyCommand(state, tuning, { type: 'order', owner: PLAYER, target: 0 }, events);
      applyCommand(state, tuning, { type: 'haul', owner: PLAYER, cell: -1 }, events);
      syncControls();
    }
  }
  clickStart = null;
  pointer.down = false;
  pointer.painting = false;
  pointer.panning = false;
  canvas.classList.remove('panning');
});

canvas.addEventListener('mouseleave', () => {
  if (!pointer.down) hover = -1;
});

// No browser menu on a right-click anywhere in the game (panels, minimap, buttons, title
// screen), except in the one text box, where copy and paste are useful.
document.addEventListener('contextmenu', (e) => {
  if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
});

canvas.addEventListener(
  'wheel',
  (e) => {
    const [mx, my] = toDevice(e);
    renderer.zoomAt(mx, my, e.deltaY < 0 ? 1 : -1);
    e.preventDefault();
  },
  { passive: false },
);

const held = new Set<string>();

window.addEventListener('keydown', (e) => {
  if (e.target === seedInput) {
    if (e.key === 'Enter') {
      seedInput.blur();
      restart(false);
    }
    return;
  }
  const key = e.key.toLowerCase();
  held.add(key);
  const tab = TABS.find((t) => t.key === key);
  if (tab) setTab(tab.id);
  else if (key === ' ') {
    setPaused(!settings.paused);
    e.preventDefault();
  } else if (key === '1' || key === '2' || key === '3') {
    settings.speed = Number(key);
    syncControls();
  } else if (key === 'escape') {
    if (!menu.classList.contains('hidden')) setMenuOpen(false);
    else setTool(0);
  } else if (key === 'm') setMenuOpen(menu.classList.contains('hidden'));
  else if (key === 'e') {
    settings.showEdge = !settings.showEdge;
    syncControls();
  } else if (key === 'h') renderer.centerOnTower(me());
  else if (key === 't') setResearchOpen(true);
  else if (key === 'i') toggleIncome();
  else if (key === 'g') {
    settings.showRanges = !settings.showRanges;
    showToast(settings.showRanges ? 'DEFENCE VIEW: EVERY TOWER\'S REACH (G)' : 'DEFENCE VIEW OFF');
  }
  else if (key === 'r') restart(false);
  else if (key === '+' || key === '=') renderer.zoomAt(canvas.width / 2, canvas.height / 2, 1);
  else if (key === '-') renderer.zoomAt(canvas.width / 2, canvas.height / 2, -1);
});

window.addEventListener('keyup', (e) => held.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => held.clear());
window.addEventListener('resize', () => renderer.resize());

pauseButton.addEventListener('click', () => setPaused(!settings.paused));
edgeButton.addEventListener('click', () => {
  settings.showEdge = !settings.showEdge;
  syncControls();
});
rivalsButton.addEventListener('click', () => {
  // 3, 6, 8 rivals, or none; a new game starts on a map sized for them.
  const counts = [3, 6, 8, 0];
  settings.rivals = counts[(counts.indexOf(settings.rivals) + 1) % counts.length];
  restart(false);
});
attacksButton.addEventListener('click', () => {
  // Takes effect at once: armies already on the march are called home.
  settings.aiAttacks = !settings.aiAttacks;
  state.aiAttacks = settings.aiAttacks;
  syncControls();
});
disastersButton.addEventListener('click', () => {
  // Takes effect at once: switched off, nothing new strikes (what is already raging dies down).
  settings.disasters = !settings.disasters;
  if (settings.disasters && !state.disastersOn) enableDisasters(state, tuning);
  if (!settings.disasters) state.disastersOn = false;
  syncControls();
});
dayNightButton.addEventListener('click', () => {
  renderer.dayNight = !renderer.dayNight;
  try {
    localStorage.setItem(DAYNIGHT_KEY, renderer.dayNight ? 'on' : 'off');
  } catch {
    // Private mode: it just will not be remembered.
  }
  syncControls();
});
$('btn-maptype').addEventListener('click', () => {
  // Any, then each kind of map in turn. A different map means a new game.
  const order: Array<'any' | MapType> = ['any', ...MAP_TYPES];
  settings.mapType = order[(order.indexOf(settings.mapType) + 1) % order.length];
  menuPause = false;
  menu.classList.add('hidden');
  restart(false);
});
levelButton.addEventListener('click', () => {
  // Easy to nightmare, round again. Rivals' income is set when a game starts, so this restarts.
  settings.level = (settings.level + 1) % LEVELS.length;
  restart(false);
});
$('btn-music').addEventListener('click', () => {
  const next = VOLUME_STEPS[(VOLUME_STEPS.indexOf(sound.settings.music) + 1) % VOLUME_STEPS.length];
  sound.setVolumes(next, sound.settings.sfx);
  syncSoundButtons();
});
$('btn-sfx').addEventListener('click', () => {
  const next = VOLUME_STEPS[(VOLUME_STEPS.indexOf(sound.settings.sfx) + 1) % VOLUME_STEPS.length];
  sound.setVolumes(sound.settings.music, next);
  syncSoundButtons();
  sound.play('coin');
});
syncSoundButtons();
$('btn-menu').addEventListener('click', () => setMenuOpen(menu.classList.contains('hidden')));
$('btn-close-menu').addEventListener('click', () => setMenuOpen(false));
$('btn-help').addEventListener('click', () => {
  // The intro's START button resumes the game.
  menuPause = false;
  menu.classList.add('hidden');
  intro.classList.remove('hidden');
});
$('btn-income').addEventListener('click', toggleIncome);
$('btn-title').addEventListener('click', () => {
  menuPause = false;
  menu.classList.add('hidden');
  goToTitle();
});
$('btn-restart').addEventListener('click', () => {
  menuPause = false;
  menu.classList.add('hidden');
  restart(false);
});
$('btn-random').addEventListener('click', () => {
  menuPause = false;
  menu.classList.add('hidden');
  restart(true);
});
$('btn-intro').addEventListener('click', () => {
  intro.classList.add('hidden');
  setPaused(false);
});
document.querySelectorAll<HTMLButtonElement>('.btn.speed').forEach((b) =>
  b.addEventListener('click', () => {
    settings.speed = Number(b.dataset.speed);
    syncControls();
  }),
);
// Buttons should not keep keyboard focus, or Space would press them again.
document.querySelectorAll<HTMLButtonElement>('.btn').forEach((b) => b.addEventListener('click', () => b.blur()));
// Every button clicks.
document.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('.btn')) sound.play('click');
});

// ---------- title screen ----------

/** True while the title screen is up: a game of rivals plays itself behind it. */
let onTitle = false;
const titleEl = $<HTMLDivElement>('title');
const logo = new Logo($<HTMLCanvasElement>('logo'), renderer.sprites);
const titleSeed = $<HTMLInputElement>('t-seed');
const RIVAL_CHOICES = [1, 2, 3, 4, 5, 6, 7, 8];
/** The attract mode's camera: where it is drifting to, and when it picks somewhere new. */
const titleCam = { x: 0, y: 0, next: 0 };

const MODE_ICONS: Record<GameMode, () => HTMLCanvasElement> = {
  conquest: () => iconOf(renderer.sprites.colonies[0].tower, 2),
  laststand: () => iconOf(renderer.sprites.colonies[1].buildings[Kind.Bastion]),
  goldrush: () => iconOf(renderer.sprites.icons.gold),
  apocalypse: () => iconOf(renderer.sprites.horde.units[UnitType.Brute][0]),
  blitz: () => iconOf(renderer.sprites.colonies[2].buildings[Kind.Lightning]),
  sandbox: () => iconOf(renderer.sprites.colonies[4].buildings[Kind.Plaza]),
};

function setupTitle(): void {
  const cards = $('title-modes');
  for (const mode of MODES) {
    const info = modeInfo(tuning, mode);
    const card = document.createElement('button');
    card.className = 'btn mode-card';
    card.dataset.mode = mode;
    const name = document.createElement('b');
    name.textContent = info.name.toUpperCase();
    const tag = document.createElement('span');
    tag.textContent = info.tagline;
    card.append(MODE_ICONS[mode](), name, tag);
    card.addEventListener('click', () => {
      settings.mode = mode;
      syncTitle(false);
    });
    cards.append(card);
  }
  titleEl.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((b) =>
    b.addEventListener('click', () => {
      const dir = Number(b.dataset.dir);
      if (b.dataset.step === 'map') {
        const order: Array<'any' | MapType> = ['any', ...MAP_TYPES];
        settings.mapType = order[(order.indexOf(settings.mapType) + dir + order.length) % order.length];
      } else if (b.dataset.step === 'rivals') {
        const i = RIVAL_CHOICES.indexOf(settings.rivals);
        settings.rivals = RIVAL_CHOICES[Math.max(0, Math.min(RIVAL_CHOICES.length - 1, (i < 0 ? 5 : i) + dir))];
      } else if (b.dataset.step === 'level') {
        settings.level = Math.max(0, Math.min(LEVELS.length - 1, settings.level + dir));
      }
      syncTitle(b.dataset.step !== 'level');
    }),
  );
  titleSeed.addEventListener('change', () => {
    settings.seedName = titleSeed.value.trim().toUpperCase() || randomSeedName();
    syncTitle(true);
  });
  titleSeed.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') titleSeed.blur();
    e.stopPropagation();
  });
  $('t-reroll').addEventListener('click', () => {
    settings.seedName = randomSeedName();
    syncTitle(true);
  });
  $('btn-play').addEventListener('click', play);
  $('btn-title-help').addEventListener('click', () => {
    const help = $('title-help');
    if (help.innerHTML === '') help.innerHTML = intro.querySelector('ol')?.outerHTML + (intro.querySelector('.note')?.outerHTML ?? '');
    help.classList.toggle('hidden');
  });
  $('btn-title-sound').addEventListener('click', () => {
    const on = sound.settings.music > 0 || sound.settings.sfx > 0;
    sound.setVolumes(on ? 0 : 0.5, on ? 0 : 0.7);
    syncSoundButtons();
    syncTitle(false);
  });
  const tips = [
    'Tip: every discovery card can be traded for faster growth instead.',
    'Tip: mountains stop armies on foot. Sappers blast through; aircraft fly over.',
    'Tip: rivals remember who attacked them, and hit back.',
    "Tip: a rival whose army count suddenly jumps is arming for war. Get your towers up.",
    'Tip: walls repair themselves when left alone. Build them thick.',
    'Tip: you only get a handful of discoveries a game. Specialise.',
    'Tip: a Hex Tower turns light enemies to your side.',
    'Tip: farms are free but fragile. Grow them in big blocks.',
    'Tip: click a barbarian camp to send your army at it. Each one you destroy wins you a champion.',
    'Tip: in an Apocalypse, the dead rise just outside every city. Wall your edges.',
  ];
  $('title-foot').textContent = tips[Math.floor(Math.random() * tips.length)];
}

/** Show the title's current choices; redraw the map preview when the map would change. */
function syncTitle(redrawMap: boolean): void {
  titleEl.querySelectorAll<HTMLButtonElement>('.mode-card').forEach((c) => c.classList.toggle('on', c.dataset.mode === settings.mode));
  setText('title-goal', modeInfo(tuning, settings.mode).goal);
  const seed = hashString(settings.seedName);
  const type: MapType = settings.mapType === 'any' ? mapTypeFor(seed) : settings.mapType;
  setText('t-map', settings.mapType === 'any' ? `ANY (${MAP_NAMES[type].toUpperCase()})` : MAP_NAMES[type].toUpperCase());
  setText('t-rivals', String(settings.rivals));
  setText('t-level', LEVELS[settings.level]);
  setText('t-level-note', LEVEL_NOTES[settings.level]);
  $('t-level').dataset.level = String(settings.level);
  if (document.activeElement !== titleSeed) titleSeed.value = settings.seedName;
  const on = sound.settings.music > 0 || sound.settings.sfx > 0;
  setText('btn-title-sound', on ? 'SOUND: ON' : 'SOUND: OFF');
  if (redrawMap) {
    const preview = drawMapPreview($<HTMLCanvasElement>('map-preview'), tuning, seed, type, 1 + settings.rivals);
    setText('t-map-note', `${preview.title}. You start beside ${FLAVOUR_TEXT[preview.flavour] ?? 'open ground'}.`);
  }
}

/** Back to the title: a fresh game of rivals plays itself behind it. */
function goToTitle(): void {
  onTitle = true;
  document.body.classList.add('on-title');
  titleEl.classList.remove('hidden');
  banner.classList.add('hidden');
  intro.classList.add('hidden');
  setResearchOpen(false);
  // The attract mode: six AI colonies on a random map, at double speed.
  state = createGame({
    seed: (Math.random() * 1e9) | 0,
    model: settings.model,
    colonies: 6,
    tuning,
    bots: [1, 2, 3, 4, 5, 6],
    aiLevel: 2,
    mapType: MAP_TYPES[Math.floor(Math.random() * (MAP_TYPES.length - 1))],
    disasters: true,
    camps: true,
  });
  samples = state.colonies.map((colony) => [colonySize(colony)]);
  events.length = 0;
  renderer.reset(state, 1);
  renderer.zoom = Math.max(3, renderer.zoom);
  // Skip the quiet start: jump in a few minutes, when cities are up and armies about.
  for (let i = 0; i < 2400; i++) step(state, tuning, events);
  events.length = 0;
  renderer.reset(state, 1);
  titleCam.next = 0;
  settings.paused = false;
  settings.speed = 2;
  logo.restart(performance.now());
  syncTitle(true);
}

/** Each frame on the title: build the logo, and drift the camera over the action. */
function titleFrame(now: number, dt: number): void {
  logo.draw(now);
  if (now > titleCam.next) {
    titleCam.next = now + 9000;
    // Somewhere worth watching: the middle of a marching army, or else a random city.
    const marching = state.units.filter((u) => u.owner === 0 || state.colonies[u.owner - 1].order > 0);
    if (marching.length > 0) {
      const u = marching[Math.floor(Math.random() * marching.length)];
      titleCam.x = u.x;
      titleCam.y = u.y;
    } else {
      const alive = state.colonies.filter((c) => c.alive);
      const c = alive[Math.floor(Math.random() * alive.length)];
      if (c) [titleCam.x, titleCam.y] = [(c.tower % state.width) + 1, ((c.tower / state.width) | 0) + 1];
    }
  }
  const k = Math.min(1, dt * 0.6);
  renderer.cx += (titleCam.x * 8 - renderer.cx) * k;
  renderer.cy += (titleCam.y * 8 - renderer.cy) * k;
  // A game that ends behind the title simply starts again.
  if (state.colonies.filter((c) => c.alive).length <= 1) goToTitle();
}

/** Leave the title and start the chosen game. */
function play(): void {
  onTitle = false;
  document.body.classList.remove('on-title');
  titleEl.classList.add('hidden');
  $('title-help').classList.add('hidden');
  settings.speed = 1;
  settings.paused = true;
  newGame();
  renderer.centerOnTower(me());
  renderer.zoom = 4;
  let seen = false;
  try {
    seen = localStorage.getItem('dot-city-intro') === '1';
    localStorage.setItem('dot-city-intro', '1');
  } catch {
    // Storage blocked: show the intro every time.
  }
  if (seen) setPaused(false);
  else intro.classList.remove('hidden');
}

// ---------- main loop ----------

let last = performance.now();
let acc = 0;
let lastHud = 0;

function sample(): void {
  if (state.tick % tuning.tickRate !== 0) return;
  samples.forEach((series, i) => series.push(colonySize(state.colonies[i])));
  // The game record, for the end screen.
  const colony = me();
  if (colony.alive) {
    record.gold += Math.max(0, goldPerSecond(colony, tuning));
    let army = 0;
    for (const u of state.units) if (u.owner === PLAYER) army++;
    record.peakArmy = Math.max(record.peakArmy, army);
  }
}

/** What happened this game, for the end screen: built, lost, fallen. */
function recordEvents(): void {
  if (onTitle) return;
  for (const e of events) {
    if (e.type === 'convert' && e.owner === PLAYER) record.built++;
    else if (e.type === 'unitDied' && e.owner === PLAYER) record.lost++;
    else if (e.type === 'destroy' && e.owner !== PLAYER && e.kind !== Kind.House) record.razed++;
    else if (e.type === 'defeat') record.falls.push({ id: e.owner, tick: state.tick, by: e.by });
  }
}

function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  const panSpeed = 900 * dt * (window.devicePixelRatio || 1);
  if (held.has('a') || held.has('arrowleft')) renderer.pan(panSpeed, 0);
  if (held.has('d') || held.has('arrowright')) renderer.pan(-panSpeed, 0);
  if (held.has('w') || held.has('arrowup')) renderer.pan(0, panSpeed);
  if (held.has('s') || held.has('arrowdown')) renderer.pan(0, -panSpeed);

  if (!settings.paused) {
    // Fixed ticks: game speed only changes how many run per frame.
    acc += dt * settings.speed * tuning.tickRate;
    let ran = 0;
    while (acc >= 1 && ran < 10) {
      step(state, tuning, events);
      acc -= 1;
      ran++;
      // A discovery (or a champion) stops the clock on the very tick it arrives.
      if (checkDiscovery() || checkChampion()) {
        acc = 0;
        sample();
        break;
      }
      sample();
    }
    if (acc > 5) acc = 0;
  }

  if (onTitle) titleFrame(now, dt);

  if (events.length > 0) {
    playEvents();
    recordEvents();
    noteEvents();
    renderer.apply(events, now);
    events.length = 0;
  }

  // A live camp under the mouse (with no building tool out) lights up, and the cursor says "click".
  // So does a rival's Center Tower.
  const aiming = settings.tool === 0 && !pointer.panning && me().alive;
  const hoverCamp = aiming ? campNear(hover) : -1;
  const hoverTower = aiming && hoverCamp < 0 ? rivalTowerAt(hover) : 0;
  const calling = aiming && (me().order > 0 || me().campOrder > 0) && ownTowerAt(hover);
  canvas.classList.toggle('target', hoverCamp >= 0 || hoverTower > 0 || calling || (aiming && landmarkAt(hover) >= 0));
  renderer.draw(now, {
    hover,
    hoverCamp,
    hoverTower,
    hoverLandmark: aiming && hoverCamp < 0 ? landmarkAt(hover) : -1,
    showEdge: settings.showEdge,
    toolKind: settings.tool,
    showRanges: settings.showRanges,
    showIncome: settings.showIncome || (settings.tool !== 0 && (ECONOMY.includes(settings.tool) || SCIENCE.includes(settings.tool))),
    canConvertHover: hover >= 0 && settings.tool !== 0 && canConvertTo(state, PLAYER, hover, settings.tool) && canAfford(state, tuning, PLAYER, settings.tool),
  });

  if (now - lastHud > 150) {
    lastHud = now;
    refreshHud();
  }
  requestAnimationFrame(frame);
}

buildToolBar();
newGame();
setupTitle();
goToTitle();

// Debug handle for automated checks.
(window as unknown as Record<string, unknown>).dotCity = {
  getState: () => state,
  /** Open the end screen as it stands, for checks. */
  showEnd: (won: boolean) => showEnd(won),
  /** The sound system, for checks. */
  sound,
  settings,
  renderer,
  advance: (ticks: number) => {
    for (let i = 0; i < ticks; i++) {
      step(state, tuning, events);
      sample();
    }
  },
  /** Issue a command exactly as the interface would. */
  command: (cmd: Parameters<typeof applyCommand>[2]) => applyCommand(state, tuning, cmd, events),
  /** Step the game and draw a frame by hand, for checks while the page is throttled. */
  play: (ticks: number, msPerTick = 100) => {
    const start = performance.now();
    for (let i = 0; i < ticks; i++) {
      step(state, tuning, events);
      sample();
      renderer.apply(events, start + i * msPerTick);
      events.length = 0;
    }
    const now = start + ticks * msPerTick - 60;
    renderer.draw(now, { hover, showEdge: settings.showEdge, toolKind: settings.tool, canConvertHover: false });
  },
};

requestAnimationFrame(frame);

// Lift the loading screen once the fonts are in and the first frame is drawn, so the page
// never shows half-built (unstyled text, empty menus) while it loads.
{
  const reveal = () => {
    document.body.classList.add('ready');
    const boot = document.getElementById('boot');
    if (!boot) return;
    boot.classList.add('gone');
    setTimeout(() => boot.remove(), 450);
  };
  const fonts = document.fonts
    ? Promise.all(['16px "Pixelify Sans"', '600 16px "Pixelify Sans"', '12px Silkscreen', '700 12px Silkscreen'].map((f) => document.fonts.load(f))).catch(() => undefined)
    : Promise.resolve();
  // Never wait on a slow font for more than a couple of seconds.
  Promise.race([fonts, new Promise((r) => setTimeout(r, 2500))]).then(() => requestAnimationFrame(() => requestAnimationFrame(reveal)));
}

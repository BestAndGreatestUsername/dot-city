# Dot City

A real-time strategy game where the city builds itself and you decide what each square becomes.
This build covers milestones M0 to M6 of the implementation plan (simulation core, natural growth, terrain, economy, combat, many colonies, research), plus an AI that builds, researches, defends and attacks for the rival colonies.

## Play it

In your browser, nothing to install: **https://bestandgreatestusername.github.io/dot-city/**

The game is rebuilt and redeployed automatically on every push to `main`.

## Run it

```bash
npm install
npm run dev
```

Then open http://localhost:5173.

Other commands: `npm test` (simulation tests), `npm run typecheck`, `npm run build`.

## The title screen

The game opens on a title screen with a live game of six AI rivals fighting it out behind it, the camera drifting from battle to battle. The **DOT CITY** logo builds itself house by house, from the middle outwards, each letter in a different colony's colours, with a Center Tower rising in the O. From there you pick:

- **Game mode** (six cards, below).
- **Map:** any of twelve kinds, or let the seed choose. A live preview shows the map you will play, every colony's start, and yours ringed in white.
- **Rivals:** 1 to 8 (6 by default).
- **Level:** Easy, Normal, Hard, Brutal or Nightmare.
- **Seed:** type one to replay a map, or roll a new one.

**MAIN MENU** in the in-game menu (`M`) and on the end screen takes you back.

## Game modes

| Mode | How to win |
| --- | --- |
| **Conquest** | The classic: destroy every rival tower. |
| **Last Stand** | Every rival hunts you, and only you. Survive 15 minutes. |
| **Gold Rush** | Be the first to bank 2,500 gold. Rivals race you for it. |
| **Apocalypse** | The dead rise. From 3 minutes in, every 45 seconds a wave of zombies claws out of the ground just outside every city, from two or three sides, and shambles in to bite soldiers and chew through buildings. They only rise on ground that connects to the city on foot (never across water or behind rock), and they find their way round lakes and ridges to get in. Each wave is bigger and tougher (+8% health a wave); from wave 4, hulking **brutes** come with them. Zombies belong to nobody and attack everyone; towers and armies fight them like any enemy (and a Hex Tower can turn one into a tame zombie that fights for you). Rivals still fight each other too. Last colony standing wins. |
| **Blitz** | Everything faster: double income and science, 50% faster growth, quicker armies and building, 150 extra gold, and rivals attack much sooner. Last tower standing wins. |
| **Sandbox** | Rivals never attack (unless you turn it on in the menu); you start with 2,000 extra gold and research three times as fast. |

In every mode, taking every rival tower still wins, and losing your own still loses. The top bar shows the mode's goal and the race for it (time left, gold banked and the leader, the wave, the countdown to the next one, how many dead walk and how many cities are left).

## Difficulty

| Level | Rivals |
| --- | --- |
| Easy | earn 25% less and take their time; a coalition only if you get far ahead, one rival at a time |
| Normal | play fair; coalitions of two now and then |
| Hard (default) | earn 30% more; a coalition every 4 to 5 minutes once you lead |
| Brutal | earn 70% more, start with 80 extra gold, attack sooner; coalitions of three |
| Nightmare | earn 2.6 times as much, start with 300 extra gold, strike almost at once; four rivals gang up every 2 to 3 minutes |

### Coalitions

Getting ahead is never safe for long. Whoever leads the map (usually you) draws a coalition: the nearest rivals quietly hold their armies back for half a minute to mass them, then all march on the leader at once, with no warning, and keep pressing for over a minute before they give up. They get no free troops: only the armies they built, aimed together. This is when towers, walls and Shield Generators earn their keep. Coalitions never happen in Last Stand, Apocalypse or Sandbox.

### War campaigns

Even when nobody is ahead, rivals go to war of their own accord. Every few minutes (sooner on harder levels) each rival picks a fight with whoever has been left alone longest, nearer cities first, so sooner or later that is you. For a minute it **arms**: it spends its own gold on army buildings first (well past its usual number) and keeps its troops at home so they mass. Then it **marches with the whole army** and keeps pressing until most of it is gone. Sometimes a second rival joins in and the two march together. Nothing is free: it is just a rival spending its gold on an army and using all of it at once, which you can do too.

There is no special message. The rivals list shows every colony's army size, so a rival suddenly fielding twice its usual army is worth watching. When it marches, war banners go up over its tower and a war horn sounds instead of the usual alarm. The end screen counts the attacks you held.

## How it plays

- **Four kinds of map** (pick one on the title screen, or let the seed choose among all but the Endless World). Each one rolls its own shape from the seed, so the same kind plays very differently from map to map. Every flat map is ringed by ocean, with a ragged coast, and the sea runs on past the edge.
  - **Wilds:** **Lakelands** (a land of many lakes), **River Lands** (wide rivers crossed only at fords) or **Wildwood** (deep forest everywhere: slow to grow, but every square cleared pays timber).
  - **Seas:** a **Continent** (one great landmass with mountain spines) or an **Archipelago** (islands in a wide sea, joined by causeways).
  - **Mountains:** **Highlands** (ridges with passes between them), **The Crater** (a ring of mountains around a lake basin, crossed at four passes), **Badlands** (a maze of rocky ridges where Sappers earn their keep) or **Hidden Valleys** (every colony starts walled in by mountains, open at the same one or two passes).
  - **Endless World:** the map loops at its edges, with no corner to hide in.
  - On top of the shape, the seed rolls a **climate** (now and then **Frozen**, with snow, pines and icy lakes, or **Sunbaked**, with sand, palms and mesas), sometimes an **extra river**, and thicker or thinner woods. The map's full name (say, "Frozen Highlands & River") shows on the title screen and in the menu.
- **Set pieces in the wild:** out in the open ground there may be a **hidden valley** (a ring of mountains with one way in) or an **island in a lake** (reached by a causeway), each with Treasure and Ancient Ruins at its heart.
- **Biomes:** each map leans warm one way and cold the other. Expect snow and snowy pines, deserts with palms, cacti and mesas, marshes with reeds and lily pads, and autumn woods. High ranges get snow-capped peaks, and land meets water at a beach. Biomes change only the look, never the rules.
- **Every start is different but fair.** Each colony gets the same open ground around its tower, plus one flavour beside it:
  - a mountain range (Mines, Observatories and richer houses);
  - a lake (Fisheries and richer houses);
  - a deep forest (slow to grow into, but it pays timber);
  - open plains (room to grow, and treasure close by).

  Every map but Endless is an island with a natural, noise-grown coast: bays, headlands and islets offshore. Its build varies too: one broad island, a long one, one curled round a great bay, or two big lobes joined by a neck. The menu tells you which you got. Every map is checked so all colonies can reach each other on foot.
- **Landmarks worth expanding towards:** **Ancient Ruins** give a free discovery, and **Treasure** gives 150 gold, to whichever city grows onto them first. They only ever lie where troops can walk to them, with at least two clear squares between any two. Each colony has ruins at the same distance from its tower, and the richest finds lie in the contested ground between colonies.
- **Barbarian camps:** two or three wooden stockades stand in the wild, each guarded by a band of barbarians (one to three banners: more banners, more guards, and tougher ones; the biggest bring giants and mages). Barbarians never leave their camp: they chase anyone who comes close, then walk back. Nothing grows within a few squares of a camp. **Click a camp** to send your army against it (under the mouse it lights up with target brackets and crossed swords; a rival's Center Tower works the same way, as a shortcut for its ATTACK button, and clicking your own tower calls everyone home on Hold): your troops cut through the guards and hack at the stockade. Leave a camp alone for a while and it mends its walls and raises new guards. Rivals clear camps too, early: as soon as their army clearly outmatches one.
- **Champions:** whoever destroys a camp picks one of two **champions**, a single powerful unit that patrols a loop round their city (wider as the city grows) and fights anything that comes near. It comes back a minute after it falls. Champions wear a clean one-pixel outline round their outside edge, their team's colour on the top half and red on the bottom, with a brief glint now and then (the pick cards are bordered in your colour), and have two attacks, a blow and a special every few seconds aimed at the thickest crowd: the **Warlord** (cleaves all around him; leaps onto a far crowd and stuns it), the **Stormcaller** (chain lightning that leaps through six foes; calls a thunderstorm: bolts out of the sky on up to eight foes spread out over its reach, each a light blow, so it thins a whole army rather than wiping one crowd), the **Ranger** (long-range arrows that hit aircraft; rains arrows), the **Behemoth** (stomps; hurls boulders), the **Necromancer** (soul bolts that heal him; raises up to six skeletons for 20 seconds) and the **Wyrm Knight** (breathes fire; napalm that sets the ground ablaze).
- **Barbarian raids:** after the first four minutes a quiet camp now and then sends a small band to raid the nearest city within reach; raiders hack at its edge and go home when hurt or after a while.
- **Hauling landmarks:** click **Ancient Ruins** or a **Treasure** chest (a square off is fine; under the mouse it lights up with white brackets, and the one you are hauling carries your flag) and your army goes for it the way it goes on an attack: it is an order of its own, so your colony goes on Hold (the HOLD button lights up), and every unit on Hold, and every new one, walks out and ropes up (troops already out on an attack see that through). Once it is home, they are on Hold. Click another landmark while one is on the way and only the free hands go for the new one: the crew on the first rope never switches mid-route. An attack order works the same way: no more hands go to the rope, but the crew on it brings its load home. They line up ahead of it in rows of four and drag it, very slowly, back to your land, where it pays out. Only troops close to it, on the side it is being pulled towards, pull (three hands for full speed, then each extra hand adds 10%, up to nearly twice as fast with a dozen); the rest march ahead of it. Haulers and load both find their way round lakes, rock, camps and cities; when a rival's city is the only way, they break through its houses rather than walking over them. Haulers keep their hands on the rope and don't stop to fight anyone else, but rival crews on the same load fight each other for it. Rivals haul too, even mid-war; when two sides pull on one load, the side with more hands on it wins. Hold (the button, or clicking your own tower), or clicking the load you are hauling again, sends no more hands; the crew already on the rope brings it in.
- **Terrain:** forest is slow to grow into (×0.6), but every forest square cleared pays 3 gold of timber. Houses touching a mountain (a quarry) or water (a fishing village) earn 50% more. Water and mountains stop armies on foot: **Sappers** blast a way through rock, the **Roads** breakthrough cuts passes so all your units can march over mountains (you see them bound from crag to crag), and **Bombers** fly over both. Every map is checked so each colony can walk to every other over open land; where it could not, a pass is carved through the hills or a causeway across the water.
- You share the map with **6 rivals** by default (1 to 8 on the title screen). The map grows with the number of colonies, from 96x96 squares for four colonies to 112x112 for six, 128x128 for eight and 144x144 for nine, and colonies start spread as far apart as the map allows.
- Houses spread outward from your 2x2 Center Tower on their own. Each house earns gold; the tower adds a small base income.
- The Center Tower is built to outlast its city: fire from afar (arrows, spears, shells, missiles, spells, disasters) does only a quarter of its damage to it. Blows struck up close (soldiers, giants, sapper charges) do full damage, so a city falls from the outside in.
- Growth is deliberately slow, so every house counts. The bigger a city gets, the slower it grows: at 230 squares it grows at half speed, and it crawls past about 400. Cities settle at around 400 to 600 squares, so every square you convert matters.
- You never place a building. You convert an existing house, permanently, and pay gold for it (farms are free). Every copy of a building costs the same.
- A new building appears at once but starts at 30% health and does nothing for 5 seconds; an army building takes 30 seconds to finish.
- You start with six buildings: **Wall**, **Farm**, **Research building**, **Crossbow Tower**, **Warrior Camp** and **Trading Post**. Research unlocks the rest (85 to discover, only a handful per game).

### The hotbar

Buildings sit in four tabs: **Economy** (`Z`), **Science** (`X`), **Defence** (`C`) and **Army** (`V`). The bar shows only what you have discovered, so it grows with your playstyle. A building you have just unlocked pulses, and so does its tab. Hover a building for its info card: what it does, its price, and its numbers (health, range, damage, reload, or the units it raises).

### The screen

- **Top left:** gold, science with a bar filling towards your next discovery, and your tower's health bar (it turns gold, then flashing red, as the tower falls).
- **Alerts:** when your tower is hit the screen edges flash red, and a message says so. Messages with a » can be clicked to jump to the place they talk about.
- **Hint bar:** only appears when there is something to say (hovering the map or a building, or holding a tool).
- **PAUSED** badge whenever the game is paused with nothing else on screen.
- **End screen:** victory or defeat, and how the game went: eight stats (time, peak size, towers taken, discoveries, gold earned, buildings built, biggest army, enemy buildings brought down), a **chart of every colony's size over time** in its own colour (yours thickest, a cross where each fallen colony went down), the **standings** (who is still standing and how big, who fell when and to whom, each rival's playstyle, peak and discoveries), your discoveries, and buttons to replay the map, roll a new one, watch on, or go back to the main menu.
- **Right-click** never opens the browser's menu anywhere in the game.
- **Right:** the **minimap** (click or drag it to move the view), your **army** as unit icons with counts, and the **order** buttons (Hold, or attack a rival). An order only moves troops on Hold: troops already sent somewhere see that target through until it falls, then take the current order.
- **Incoming attacks:** when an army is marching on you off screen, an arrow at the edge of the view points at it, in the attacker's colour, with its size.
- **MENU** (`M`): seed, restart, new map, how many rivals (3, 6, 8 or none), difficulty, edge view, controls, the how-to-play card and **MAIN MENU** (back to the title screen). The game pauses while it is open.
- **Order buttons:** HOLD, then one button per living rival, two to a row.

### Defence

| Building | Unlocked by | What it does |
| --- | --- | --- |
| Wall | start | Cheap and very tough (750 health): it holds an army up for a long time. Your own units walk over it. |
| Crossbow Tower | start | Shoots the nearest enemy in range. |
| Beacon Tower | research (Medieval) | 45 gold. Range 7. Fires a burning flare at the nearest enemy not yet lit: for 5 seconds every tower of yours hits it 35% harder (only yours), and a lit assassin can be seen. Weak alone; makes the towers around it deadly. A small pixel flame marks a lit enemy. |
| Volley Tower | research (Medieval) | Range 5.5. Looses three arrows at once, each at a different enemy: thins out a charging crowd. |
| Ballista | research | Longest range; a huge bolt at the toughest enemy in sight. |
| Flame Tower | research | Short range; scorches every enemy near it at once. |
| Bell Tower | research | Towers near it reload 40% faster. |
| Frost Tower | research | Chills every enemy in range: half speed, half the strikes. Barely hurts: the chill is its job. |
| Lightning Tower | research | A bolt that leaps between up to five enemies. |
| Shrine | research | Heals your squares, tower and units nearby. |
| Bastion | research | A wall twice as tough again (1600 health). |
| Thorn Wall | research | A tough wall (550 health) that cuts every enemy who strikes it for 6 damage. |
| Cannon Tower | research | Long-range shells that blast whole groups. |
| Obelisk | research | A beam that locks on and burns hotter the longer it holds. |
| Hex Tower | research (Medieval) | 320 gold. Shoots nothing: every enemy killed by a tower within 2.5 squares of it rises again, bewitched, is pulled across in a streak of violet to stand beside the Hex Tower, and fights for you (aircraft excepted). It forgets whatever orders its old side gave it and starts on Hold. |
| Teleport Tower | research (Modern) | Every 9 seconds it grabs the nearest group of attackers and flings them 14 to 22 squares away from your city, dazed for 3 seconds, always onto ground they can walk back from (never an island or behind rock). |
| Marksman Tower | research (Gunpowder) | Range 8, armour-piercing; picks off the back line first (monks, bearers, sappers, mages, catapults, artillery). |
| Radar | research (Industrial) | Every tower within 3 squares reaches 2 squares further. |
| Storm Spire | **premium** research (Industrial) | 1300 gold. Range 13. Every 4 seconds lightning comes down out of the sky on the thickest crowd of attackers (aircraft included), 110 damage, and leaps on through up to nine more of them. |
| Earthshaker | **premium** research (Modern) | 1600 gold. Every 14 seconds the ground heaves for 11 squares around it: every enemy building in reach takes up to 150 damage (Center Towers excepted), every attacker on the ground takes 90 and is knocked flat for 2.5 seconds. |
| Ion Cannon | **premium** research (Modern) | 1500 gold, 420 health. Range 16. Every 9 seconds it locks on to the toughest enemy in reach (four brackets spin in round it while a sighting laser flickers down), then a crackling beam from orbit slams down: 900 damage through any armour, and most of that to everything within 2.8 squares. The ground shakes and is left scorched. |
| Railgun | research (Modern) | A slug through every enemy unit in a straight line, 10 squares long, armour and all. |
| Nuke Silo | **rare** research (Modern) | Every 150 seconds a nuclear warhead flattens everything within 4 squares of a random building of the colony you attack, armies included (the Center Tower only takes a share). 900 gold. |
| Mortar Pit | research (Gunpowder) | Range 10 but nothing closer than 3: every 5.5 seconds lobs a shell (26 damage, splash 1.8) onto the thickest crowd it can see. Weak against anything that gets close. |
| Tesla Coil | research (Industrial) | Zaps every enemy within 4 squares through any armour and stuns them for a moment. |
| Napalm Launcher | research (Industrial) | Sets the ground ablaze for 6 seconds where attackers walk (7 damage a second to anyone in it). |
| Bunker | research (Industrial) | A wall that shoots back: 900 health and a machine gun reaching 4 squares. |
| SAM Site | research (Modern) | Range 9, homing missiles: aircraft first (1.6× damage), then anything on the ground. |
| EMP Tower | research (Modern) | Every 10 seconds a pulse stuns every attacker within 5.5 squares for 2.5 seconds, aircraft too; machines (tanks, aircraft, drones, rams, artillery) stay down 5. |
| Laser Turret | research (Modern) | A beam that never misses: 30 damage a second through any armour, at aircraft too. |
| Decoy | research (Gunpowder) | 45 gold, 700 health: a dummy fort. Enemy troops attacking you go for any decoy within 6 squares of them first. |
| Dread Totem | research (Medieval) | Every 8 seconds every attacker within 3.5 squares turns and runs for 2.5 seconds. |
| Shield Generator | research (Modern) | Shoots nothing: everything of yours within 3 squares (the Center Tower too) takes half damage. A missile that comes down under its dome is stopped outright, and a nuke only gets a fifth of its force through. |

**Combos.** Towers work together:

- **Shatter:** an enemy chilled by a Frost Tower takes +50% from Cannon and Mortar shells.
- **Wildfire:** napalm burns twice as hot within reach of a Flame Tower.
- **Tesla Arc:** two Tesla Coils within 7 squares arc together, frying and stunning everyone on the line between them.
- **Power Grid:** Tesla Coils, Laser Turrets, SAM Sites, EMP Towers and Shield Generators within 3 squares of a Power Plant work 30% faster (lasers burn hotter), and Data Centers compute 50% more.
- **Spotters:** a Beacon Tower or Radar lets every tower see assassins near it.
- **Beacon:** enemies lit by a Beacon's flare take 35% more from every tower of yours: pair it with heavy hitters.

**Counters.** Swarms → Flame, Tesla, Mortar, Machine Gun. Armour (tanks, giants) → Tesla, Laser, Railgun, Marksman, Ballista, rocket troopers. Aircraft and drones → AA, SAM, Laser, Archers. Machines → EMP. Assassins → Beacon Tower, Radar. Bombs, missiles, nukes and artillery → Shield Generator.

### Economy and science

**Rising prices:** each money or science building costs 10% more than the last one of its kind you own (the 2nd costs 110%, the 5th 146%, the 10th 236%), so spamming one kind gets dear fast. Farms and Markets stay flat. Towers, walls and army buildings stay flat too. Hovering a building on the hotbar shows its current price and says so.

| Building | Unlocked by | What it does |
| --- | --- | --- |
| Farm | start | **Free**, but very fragile (2 health), and enemy units go out of their way to trample farms near their path. 0.014 gold/s, +0.01 for every farm touching it: alone it earns two thirds of a house, in a full block nearly three houses. |
| Research building | start | 0.2 science/s. |
| Trading Post | start | 55 gold. A flat 0.08 gold/s wherever it stands, no bonus from neighbours (each one costs 10% more than the last). Easy to place, so it earns little. |
| Mine | research | Almost nothing on open ground (0.04 gold/s), +0.2 for every mountain around it: build it in the hills. |
| Fishery | research (needs water near your tower) | Must touch water. Two fishing boats sail out, fish for a while and bring the catch home as gold: the farther out they fish, the bigger the catch. Sinks its boats if it is lost. |
| Library | research | 0.3 science/s, +0.15 for every science building touching it. |
| Market | research | 0.1 gold/s, plus 0.06 for every house of yours within 2 squares. |
| Observatory | research | 0.45 science/s, +0.2 for every mountain around it. |
| Bank | research | 0.25% of your saved gold every second, up to 1.2 gold/s: worth it only if you keep a treasury. |
| Academy | research | 0.9 science/s anywhere. |
| Colossus | **premium** research (Gunpowder) | 1100 gold, one per city. A golden wonder: 2 gold/s, plus 0.012 gold/s for every house you have. |
| Great Library | **premium** research (Gunpowder) | 900 gold. A wonder of learning: 4.5 science/s anywhere (more than four Academies for the same gold, on one square). |
| Plaza | research | Your city grows 2.5 times as fast within 3 squares of it: steer where it spreads. |
| Granary | research (Medieval) | +0.06 gold/s for every farm of yours within 2 squares. |
| Alchemist | research (Medieval) | Burns 0.4 gold/s into 0.6 science/s (stops when your treasury is empty). |
| Spy Den | research (Gunpowder) | +0.1 science/s for every rival still standing. |
| University | research (Industrial) | +0.016 science/s for every house of yours within 3 squares. |
| Oil Derrick | research (Industrial) | 210 gold. 0.6 gold/s anywhere, but only 45 health: every raider wants it. |
| Stock Exchange | research (Industrial) | +0.3 gold/s for every money building of yours within 3 squares: the heart of a trading quarter. |
| Shopping Mall | research (Modern) | +0.03 gold/s for every house of yours within 4 squares: put it in the heart of the city. |
| Causeway Works | research (Gunpowder) | 0.12 gold/s in tolls, and every 10 seconds fills in a square of water within 3 (from the shore out) and sells the new land for 20 gold: new ground to grow on and new ways across rivers. |
| Terraformer | research (Industrial) | 0.15 gold/s, and every 10 seconds levels a mountain square within 3 into open land and sells the stone for 25 gold. |
| Data Center | research (Modern) | 1.3 science/s, half as much again on a Power Plant's grid. |
| Harbor | research (Gunpowder) | 0.05 gold/s, +0.06 for every square of water within 3: a coastal city's fortune. |
| Archive | research (Gunpowder) | 0.3 science/s, +0.08 for every discovery you have already made. |

A house earns 0.02 gold/s, so one good Mine is worth a whole district. By 20 minutes a typical colony earns about 40% of its gold from houses, 25% from farms and a third from money buildings. Under your gold, the status panel splits your income into **HOUSES** and **ECONOMY** (farms plus every money building). Every 8 seconds each block of farms shows the gold it harvested over its middle, and hovering a farm says exactly what it earns and how much its neighbours add. When you are placing a money or science building, the tip bar shows what it would earn on the square under the cursor, and every money and science building pops its earnings over its roof every few seconds.

### Army

Every army building keeps a fixed number of its units alive, for free, with no limit on how big an army grows. Every unit slowly mends, 0.5% of its full health a second, even in battle (Field Medicine and Golems mend more on top). Towers are tougher and hit harder than they used to, and for the first 15 minutes ordinary soldiers only do 85% of their damage to them (siege units such as rams always do full damage); after that, armies are veterans and do full damage, so long wars can end. Rivals build as many towers and armies as their gold allows.

Units do not all march at the Center Tower. Some go for their own targets first:

- **Hounds** raid houses all around the city.
- **Sappers** run for the walls and blow them apart.
- **Rams** go for the towers.
- **Assassins** slip past the towers for money and science buildings, and steer round enemy troops on the way: they only fight what catches up with them.
- **Knights** ride down units and go for the army buildings that raise defenders.
- **Bombers** each pick a different one of the dearest buildings, so a squadron spreads its bombs.
- **Monks, bearers and engineers** follow the most advanced fighter of their army, and hurry to catch up when they fall behind.

Every unit changes a battle in its own way, with a clear strength and a clear weakness:

| Building | Unit | Role | Strength | Weakness |
| --- | --- | --- | --- | --- |
| Warrior Camp | Warrior | The mob | +10% damage for every warrior fighting beside it, up to +30%. | Nothing special alone. |
| Shield Barracks | Shield | The escort | Enemy towers shoot shields first, and do only half damage to them. | Slow; hits weakly. |
| Hound Yard | Hound | The raider | Fast; dodges fights on a raid, bites only houses, and loots 3 gold from every house it destroys. | Half damage to units; fragile. |
| Archery Range | Archer | The defender | Shoots units from 4 squares, 30% harder than melee. | Barely scratches buildings. |
| Spear Hall | Spearman | The line-breaker | Carries one spear: hurls it at the first enemy building in reach (or when first struck), piercing every building in a straight line, then fights on bare-handed. | Poor against units: weak melee, and the spear only grazes them. One throw each. |
| Stable | Knight | The hunter | Spots enemy units from 6 squares and rides them down; a charge hits three times as hard. | Poor against buildings. |
| Siege Workshop | Catapult | The artillery | Boulders at buildings from 6 squares, beyond crossbow range. | Never fights units. |
| Monastery | Monk | The healer | On the attack each monk shadows a fighter of its own near the front, spread out from the other monks, and breaks off for anyone badly hurt close by; heals 6 health a second to everyone around it (a green +N shows how much). | Never fights. |
| Powder House | Sapper | The demolisher | The only unit that can blast a way through mountains, and it blasts any ridge in its path rather than walking round; blows apart the squares it reaches. | Dies doing it. |
| Giant's Lair | Giant | The juggernaut | Its stomp hits every enemy around it and crushes the buildings too. | One at a time; slow. |
| Banner Hall | Standard Bearer | The inspiration | On the attack each bearer shadows a fighter of its own near the front, spread out from the other bearers, so the banners cover the whole front line; every unit within 3 squares of a banner hits 25% harder and moves 15% faster, and wears a small gold chevron over its head. On Hold it rests at home until intruders come. | Never fights. |
| Ram Works | Battering Ram | The wall-breaker | Armoured (takes half damage); smashes buildings three times as hard. | Never fights units; slow. |
| Arcane Hall | Mage | The artillery mage | Fireballs from 3.5 squares that burst over a whole group of enemy units. | Fragile; barely scratches buildings. |
| Thieves' Guild | Assassin | The infiltrator | Enemy towers cannot see it until it is 1.5 squares away: it slips past defences. Fast, deadly up close. | Fragile once spotted. |
| Helipad | Gunship | The hunter from the sky | Flies over everything and rakes enemy units with fire. On the attack it flies escort: it keeps with a fighter near the front of your army, circling round it, and only goes for enemies close to the army (it attacks on its own only when no ground army is out). | Never touches buildings; only anti-air (towers, Archers, the Ranger) can hit it. |
| Rocket Range | Rocket Trooper | The tank-killer | Rockets from 5.5 squares: 2.5× against heavy units, and hard on buildings. | Slow to reload; swarms overrun it. |
| Flame Corps | Flamethrower | The crowd-burner | Burns its target and everyone huddled round it from 2.2 squares; armoured (takes 85%). | Little use against walls. |
| Sniper School | Sniper | The marksman | From 7 squares picks off healers, banners, siege crews, mages and engineers first. | Fragile; slow to reload. |
| Engineer Corps | Engineer | The mechanic | At home walks to whatever of yours is most damaged and mends it (and everything within 2.5 squares); in the field repairs tanks, rams, guns and drones. | Never fights. |
| Golem Forge | Golem | The rock | 580 health, takes half of every blow, and mends 6 health a second even in battle. | One at a time; very slow. |
| Elephant Pen | War Elephant | The trampler | Armoured, and tramples every enemy it walks through. | Big and slowish; pricey. |
| Armory | Juggernaut | The unstoppable | Plate armour (takes 40%), draws tower fire like a shield, and nothing slows, stuns, frightens or dazes it. | Slow; hits modestly. |
| Dragon Roost | Dragon | The scourge (premium) | Medieval, 1000 gold: 900 health, takes 75% of every blow; flies over walls, water and mountains and breathes fire (95 damage, 2.2 squares wide, every 1.8 s) that scorches every enemy unit and building where it lands, leaving the ground burning. On the attack it keeps close to your army at first, then over about 40 seconds strays further and further out ahead of it towards the enemy city, burning whatever it flies over. Over an enemy city it sets the Center Tower ablaze. | One at a time; very dear; AA, SAM and Center Towers can shoot it down. |
| Titan Vault | Titan | The colossus (premium) | Modern, 1200 gold: 4000 health, takes only 35% of every blow, and its stomp (130 damage, 2.4 squares wide, every 2 s) crushes every enemy and building around it. Where it falls a volcano wakes: up to 10 squares of mountain rise (never cutting anybody off), a blast hits every enemy within 3 squares, and for 30 seconds the crater hurls burning rocks onto its enemies around it (never onto its own side). | One at a time; very slow; very dear. |
| Sky Dock | Sky Fortress | The flying fortress (premium) | Industrial, 1400 gold: 1300 health, takes 70%; on the attack it makes straight for the enemy city and carpet-bombs (40 damage, 1.5 squares wide, every 2.2 s) its nearest buildings one after another, defence towers first when they are about as near, and any of its troops below (on its own it takes over a minute to bring down a Center Tower). | One at a time; slow; anti-air can bring it down. |
| Dreadnought Works | Dreadnought | The land battleship (premium) | Modern, 1500 gold: 5000 health, takes 40%; its three turrets shell three different targets at once, 7 squares out. | One at a time; very slow; very dear. |
| Mech Bay | Mech | The war machine | Heavily armoured walker that burns everything round its target. | Very dear; EMP stuns it for long. |
| Drone Bay | Drone | The tower-hunter | Cheap, fast, flying: dives into the nearest enemy tower (two to a tower) and blows itself up on it, 30 damage to that one building and nothing around it. | Dies doing it; AA, SAM and lasers shoot it down. |

- You give one order to the whole colony: **Hold** or **Attack** one rival. Troops already sent keep their target until it falls (a new order, Hold too, only moves troops that were on Hold). Warships sent at a rival they can't reach by sea roam the coasts instead, and shell any rival city they come across. A fleet spreads its fire: each ship keeps shelling its own building until it falls, and avoids ones other ships are already on. On **Hold** your units defend: they gather at their buildings, spot enemies from 8 squares, and go out after any enemy on your land or within 4 squares of it, up to 32 squares from where they stand.
- Anything left alone for 15 seconds repairs itself: walls, towers and buildings 2% of their health a second, the Center Tower 1%. A siege that pulls back loses ground slowly, not all at once.
- Enemy squares are solid. Units go around or break through, whichever is quicker.
- Units steer: they cut corners and move diagonally, turn smoothly, and keep a little room from each other, so a squad moves as a crowd, not a single file.
- **Armies fan out.** When an army sets out, each unit takes one of five lanes: straight at the target, or out to the left or right of the straight line, further out on a long march, rejoining the common path halfway there. A lane is only taken if its turning point lies on the way and can be walked to in a straight line over land, so nobody heads off across a river; a unit pushed off its lane by the crowd drops it for the common path.
- **Water is respected.** Whenever a unit goes after something directly (an enemy, an intruder, a farm, its favourite target, a hurt friend), it walks straight there only if no water or rock is in the way; otherwise it takes the shortest way round, and if that is long it carries on with its order instead of pacing the bank. At the enemy's edge each unit goes for the nearest square that still needs hands, so an attack lands as a broad front, not a queue at one breach.
- A group never piles onto one square: each square takes only as many attackers as it needs, and spare hounds go looking for another house.
- A destroyed square leaves rubble for 20 seconds; nothing can grow there until it clears.
- Squares cut off from your tower go dormant: no growth, income or units until they are joined up again.
- A colony under 40 squares grows up to 25% faster, to help it recover.
- Destroy a rival's Center Tower and the whole colony falls. Whoever was attacking it **plunders half its gold**, shared between them.

### Premium

A few things are **premium**: hugely expensive, one-of-a-kind game changers you have to save up for: the **Dragon Roost** (1000 gold), the **Great Library** (900), the **Colossus** (1100, one per city), the **Titan Vault** (1200), the **Sky Dock** (1400), the **Dreadnought Works** (1500), the **Storm Spire** (1300), the **Ion Cannon** (1500), the **Earthshaker** (1600) and the **Nuke Silo**. They are rare in research (about a quarter as often as an ordinary building, the Nuke rarer still; never two in one offer, and never in the offer for reaching a new age), and rivals rarely afford them until the game runs long (see the AI's endgame below).

The Titan is drawn twice the size of a soldier, black rock with horns, burning eyes and a molten core; the Dragon is a winged beast in its colony's colour, breathing fire.

### Disasters

Rare natural disasters strike near a city still standing: the first after about 6 minutes, then one every 4 to 7 minutes. They belong to nobody and hurt every colony alike, but never touch a Center Tower. A rumble tells you one is coming, and DISASTERS in the menu turns them off. Most often a city gets its own ground's disaster (below); otherwise one of the four that can strike anywhere.

- **Volcano:** a mountain near a city wakes for a minute: a crater of lava, a plume of ash, and every few seconds two or three burning rocks lobbed onto the land around it (a dithered shadow marks where each will land). Each smashes the squares and units where it falls.
- **Tornado:** first a dark wall cloud churns overhead for 4 seconds while the funnel reaches down; it touches down in a ring of dust, then wanders across the land for about 25 seconds, tearing up every square it passes over and battering every unit it catches, before it thins and lifts away.
- **Hailstorm:** clouds gather and darken over a district for 4 seconds; a lightning bolt breaks the storm, then it pounds the squares under it for 20 seconds and slows everyone beneath, with more lightning now and then.
- **Fog:** a thick fog rolls in from the edges over a few seconds and stays for 50: every tower inside it sees only about half as far.
- **Blizzard** (snow): a white-out over a district that slows everyone and chills buildings, and towers inside see half as far.
- **Sandstorm** (desert): a drifting wall of sand that scours squares and units and blinds towers.
- **Miasma** (marsh): a sickly green cloud that poisons every unit inside it.
- **Wildfire** (autumn woods): flames that spread from tree to tree and through buildings; burnt forest turns to grass.

Disasters do no harm while they are still forming, so you have a moment to see them coming.

They are drawn in the game's own pixel art, on the map's pixel grid: the tornado is a banded, ink-outlined funnel, the clouds and rocks are pixel sprites, and fog and storm shadows are dithered.

### Sound and music

Everything you hear is synthesised in the browser (no audio files):

- **Effects** for growth and building, every kind of shot (crossbow bolts, arrows, ballistas, spears, lightning, cannon booms, boulders, fireballs, railguns, rifles, hexes, gunfire, missiles and nukes), fire, frost and healing magic, melee clangs and heavy blows, deaths and collapsing buildings, loot, landmarks, discoveries, the start of each age, war horns, the tower alarm, victory and defeat. Effects come from where they happen: the further from your view, the quieter. Repeats are throttled so a big battle stays listenable.
- **Music:** a 16-bar chiptune song for each age (your colony's age), with a verse, a big chorus with a harmony line, drum fills into each section, and a tense battle layer while anyone is attacking you. It plays quieter while the game is paused.
  - Medieval (116 bpm): a galloping folk tune with a frame drum.
  - Gunpowder (124 bpm): a fife march over snare rolls.
  - Industrial (130 bpm): a driving rock riff over pumping bass.
  - Modern (138 bpm): a synth anthem with fast arpeggios and a four-on-the-floor beat.
- **Screen shake** is gentle: everyday jolts (shells landing, buildings falling) are rationed to one small bump a second, so a battery of cannons never becomes an earthquake. Only a nuke shakes hard.

### What you see in a fight

- **Projectiles** each have their own look: crossbow bolts streak, arrows arc with a wooden shaft and white fletching, ballista bolts leave a wake, cannonballs and boulders tumble on an arc with a smoke trail, mortar shells climb high, napalm canisters trail fire, rockets and SAM missiles streak flat with a flame, mage fireballs glow violet, hexes spiral green, a marksman's shot is a hair-thin tracer, a railgun slug is a blinding cyan beam with rings rippling along it, Tesla arcs crackle blue, lasers are a steady red line, gunships spit yellow tracers.
- **Shells hit when they land.** Cannon and mortar shells, boulders, artillery, tank shells, rockets, SAM missiles, napalm and fireballs do their damage at the moment the explosion shows, at any game speed.
- **Muzzle flashes:** every tower and gun flashes a pixel star as it fires; cannons, mortars, ballistas, railguns and the Ion Cannon throw a shock ring, heavy guns belch smoke, launchers puff exhaust and energy towers crackle cyan.
- **Units have character:** monks wear a halo and send up green crosses, mages have sparks orbiting them, assassins trail shadow, hounds weave as they run and kick up dust, knights gallop, giants, titans and juggernauts raise dust with every heavy step, tanks, mechs and guns puff exhaust, golems' runes glow, dragons drip embers, bombers and gunships leave contrails, drones blink, sappers' fuses fizz, snipers' scopes glint, flamethrowers' pilot lights flicker, engineers tinker, the dead shamble and drip, idle warriors hop, and foot soldiers look about while they wait.
- **Marching kicks up the ground:** sand in the desert, powder in the snow, mud in the marsh, dust elsewhere.
- **The land is alive:** snow falls on cold ground, sand blows over the desert, fireflies blink over the marsh, leaves drift down from autumn woods, butterflies flit about the meadows, the water glints and the odd fish leaps, and smoke curls from chimneys.
- **Badly hurt units** limp along trailing blood; badly hurt machines burn and pour black smoke.
- **Deaths:** a fallen soldier's little ghost drifts up and away; machines go up in a fireball and smoke; giants, titans and other heavies fall with a thud and a ring of dust.
- **Buildings** come down in a rolling cloud of dust, and finish building with a ring of gold light and twinkling sparkles.
- **A new age** sets off fireworks over your Center Tower.
- **The world is alive:** cloud shadows drift slowly over the land, sunlight glints on lakes and rivers, and now and then a flock of birds crosses high overhead.
- **Day and night:** a day lasts eight game minutes. Late in the afternoon the light turns gold, then night falls blue and dark, and the cities light up: windows glow (some go dark late at night), towers burn torches, Center Towers shine, campfires flicker. Lava, burning ground, magic, explosions and shots in flight glow at every hour, and blaze at night. Dawn comes up pink. It is only for looks; the menu's **DAY & NIGHT** switch keeps it midday, and is remembered.
- **Soft ground:** coasts, lake shores, forest edges, the feet of ranges and the borders between biomes curve round their corners instead of stepping along the grid, with the beach and a line of foam following the curve. Meadows of lighter grass lie in soft, rounded patches. Mountain ranges stand on bare stony ground, so a range reads as one massif. Open water is one smooth sheet, darker out deep. Close in, foam laps in and out along every warm shore, slow swells of light roll across the water, and buildings cast a soft shadow onto open ground beside them.
- **Loading:** while the game loads, a little city fills in around its tower, so the page never shows half-built.
- **Support units keep up:** monks, bearers and engineers follow the front of the army rather than waiting at home.
- **Burning ground** flickers where napalm landed; **stunned** units have stars circling over their heads.
- **Range outlines:** placing or hovering any building that reaches an area (Market, Granary, Harbor, Causeway Works, Terraformer, Power Plant and more) outlines exactly the squares it reaches.
- **Scorch marks:** explosions, napalm, nukes and volcanic rocks leave soot on the ground, with embers glowing at first, fading over ten seconds.
- **Pop-ups** (the menu, discoveries, the end screen) dim everything behind them and drop in with a little bounce; their headings carry a small gold marker.
- **Damage numbers** are centred on whoever was hit and stack upwards in a big fight instead of piling on top of each other.
- **Missiles and nukes** are in the air for a few seconds: a target marker (red for a missile, gold for a nuke) appears where they will land, and the warhead climbs, arcs and plunges with a flame and a smoke trail. The damage happens when it lands. A nuke flashes the screen white, sends a shockwave out and raises a mushroom cloud. Everyone is warned when a nuke is launched; you are warned when a missile is coming for you.
- **Income view** (`I`, the INCOME VIEW button, or a click on the gold split): every money and science building shows over its roof what it earns **a minute** right now, as a clean number that fits inside its own square (* when a Power Plant boosts it, red when it earns nothing; a Fishery shows what its boats have landed, on average since it was built), and a panel breaks your whole income (per minute) down: houses, farms, each kind of building (with its best one), and research. Hovering a placed money building also says what it is earning.
- **Defence view** (`G`): the reach of every one of your towers at once, so the gaps in your cover stand out. Rings show how far each tower really reaches right now: further beside a Radar, shorter in fog or a storm. Hovering a tower (or placing one) shows the same; when a Radar boosts it, its usual reach shows faintly inside the boosted ring.
- **Hover a unit** to see whose it is, its health, and what it does.
- **Health bars** have a dark frame, notches every quarter, green, then gold, then red as health falls, a pale chunk that shows what was just lost and drains away, and a blink below a quarter. Center Towers get a bigger bar framed in their colony's colour.
- **Volume:** MUSIC and SOUND in the menu (`M`), in steps of 25%, remembered between visits. Sound starts on your first click, as browsers require.

### The ages

Each colony moves through the ages on its own, by how many discoveries it has made: **Medieval** (the start, with its magic: Frost and Lightning Towers, the Obelisk, the Shrine, monks and giants), **Gunpowder** at 3 discoveries, **Industrial** at 6 and **Modern** at 9. Entering an age gives nothing for free: the next discovery you earn offers that age's buildings. Medieval usually lasts about 10 minutes. Research offers only what your age (or an earlier one) knows. The colony list shows each colony's age.

Anti-air only matters once there is something in the sky. Nobody gets it for free: the moment anyone builds an **Airfield** or a **Helipad**, the **AA Battery** starts turning up in research for everyone from the Gunpowder age on, and often (eight times as likely as an ordinary option). A message says so.

| Age | Building | Its one job |
| --- | --- | --- |
| Gunpowder | Musket Range → Musketeers | Slow, huge shots that pierce armour: 2.5× damage to heavy units (knights, shields, giants, tanks). |
| Gunpowder | Printing Press | Every press makes each future discovery 8% cheaper (up to 40%). |
| Gunpowder | Cannon Tower, Powder House, Bank, Academy | (moved here from the medieval pool) |
| Industrial | Machine Gun Nest | A hail of light bullets at range 6: shreds unarmoured swarms; armour shrugs it off. |
| Industrial | Factory | Army buildings within 3 squares raise units 50% faster. |
| Industrial | Artillery Works → Artillery | Range 9, beyond every tower; shells only towers. |
| Modern | Tank Factory → Tanks | Armoured (take 35% damage); their shells hit units and buildings in an area. |
| Modern | Airfield → Bombers | Fly over walls and water to bomb the most valuable building of the colony you attack. Only AA Batteries and Center Towers can hit them. |
| Gunpowder+ (once someone flies) | AA Battery | Range 12, heavy flak that also bursts on nearby aircraft; it shoots nothing else. (Ranged towers, Archers and the Ranger can hit aircraft too; other troops can't.) |
| Modern | Power Plant | Money buildings within 3 squares earn 50% more. |
| Modern | Missile Silo | 450 gold. Every 45 seconds it fires a missile at a random building (never a house or the Center Tower) of the colony your army is attacking, anywhere on the map; on Hold, at the nearest rival. It lands 2.2 seconds later. |

Giants now have a thick hide (they take 60% of ordinary damage); ballista bolts and musket balls pierce armour.

### Research

- Science fills a bar. The first discovery costs 40 science and each one after costs 50% more, until the price nears 1,000 science; past that each costs only about 10% more than the last, so in a game you get a handful of discoveries, not all of them: **every colony specialises** in a few towers and units. (Watching six AI rivals: the first discovery comes around 5 minutes with one research building, and by 15 minutes each has 5 to 8, with an army of two to four unit types.)
- A discovery pauses the game and offers **two choices**, each showing its price and what it earns (gold or science a minute). Or take neither: **+8% city growth**, for good, and the size at which your city starts to slow down moves 15% further out each time, so it keeps growing well for longer (it still counts towards the next age, like a discovery). The game resumes once you choose.
- Almost every choice is a **new building** (85 of them to discover, and only a handful per game, so no two games are alike). About one choice in seven is a **rare modifier**, which always affects everything of a kind: "all units move 10% faster", "all towers reload 15% faster", "all gold income +10%". No modifier ever applies to just one unit or tower type.
- There are 44 modifiers. New: **Keystones** (all walls twice as tough), **Shadow Drills** (enemy towers see your units only from 1.5 squares closer in), **Ley Lines** (units heal 2 a second, 5% slower), **Frontier Spirit** (+25% growth, buildings 10% dearer), **Taxation** (houses +40% gold, growth −10%), **Veterans** (+15% health, +5% damage), **Long Barrels** (towers +1.5 range, reload 10% slower), **Demolition** (+40% against buildings, −10% damage), **Iron Rations** (+1 unit per army building, 5% slower), **Warehouses** (buildings 10% cheaper, growth −10%) and **Overclocking** (towers reload 30% faster, buildings 10% weaker). The rest, the classics: Forced March, Whetstones, Masonry, Trade Routes, Scribes, Architects, Chainmail, Drill Sergeants, Engineering, Clockwork, Roads, Battering Rams, Conscription, Artillery, Citadel and Golden Age. Plus: **Guild Charters** (buildings 15% cheaper), **Rich Soil** (houses earn 25% more), **Masons' Lodge** (repairs twice as fast), **Field Medicine** (units heal 1 health a second), **Boom Town** (city grows 15% faster), **Ballistics**, **Reinforced Concrete**, **Assembly Lines**, **Satellites** (towers +2 range), **Automation** (buildings 25% cheaper and built in half the time), and trade-offs that cut both ways: **Blood Oath** (+25% damage, −10% health), **Phalanx** (+30% health, −10% speed), **Rapid Fire** (reload 25% faster, −10% damage), **Standing Army** (+1 unit per building, raised 10% slower), **Enlightenment** (+30% science, −10% gold), **Mercantilism** (+25% gold, −10% science) and **Total War** (+20% damage, and +20% more to buildings).
- **It is not a tree.** Any building of your age can turn up; what you take shapes your playstyle. (Tiers still exist in the tuning, `tier2Picks`/`tier3Picks`, but are switched off.)
- Money and science buildings, and the gold and science modifiers, are rarer than the rest: about a third as likely as any other option.
- A re-roll costs 50 gold, and 10% more for each re-roll after that, until you take a discovery (or the growth choice), when it is back to 50.
- **Restart Expansion:** if your city is boxed in by its own buildings, so no house can grow anywhere, one of the two choices is always Restart Expansion (but not after a re-roll): every building on your outer edge that could grow as a house (joined to your tower, with open grass or forest, or rubble about to clear, straight beside it) turns back into a house at once, and the city grows again. Rivals take it too.
- The colony list shows how many technologies each colony has (`3T`). Hover it to see a rival's playstyle and what it discovered. A toast tells you when a rival unlocks one of the big buildings.
- Every option is data: `src/data/research.json`.

### Rivals

Every rival is run by an AI under the same rules and prices as you. Each follows its own **playstyle** (sixteen of them; every rival in a game gets a different one), and on top of that each rival has quirks of its own: it spends 30% more or less than usual on towers, army, money, farms or science, fixed for the game. No two cities look alike.

**The endgame is a flood.** After 30 minutes every rival keeps adding army buildings, even when it is short of houses, and more as time goes on: up to four times its usual number by the hour mark.

| Playstyle | How it plays | First attack |
| --- | --- | --- |
| Fortress | Rings of towers and bastions; rolls forward with shields, archers and catapults. | ~6 min |
| Raiders | Hounds loot your houses, knights ride down your defenders. | ~3.5 min |
| Siege | Spearmen carve lines through your city; catapults, sappers and giants follow. | ~5 min |
| Horde | Camps everywhere, banners and monks behind them; attacks again and again. | ~4 min |
| Merchant | Gets rich first, then buys giants, knights and cannons. | ~8 min |
| Scholars | Research buildings everywhere (three times the science): discoveries come fast, soldiers late. | ~9 min |
| Breadbasket | Vast blocks of farms and granaries feed a huge, slow city. | ~7 min |
| Warlord | No walls and hardly a tower: everything goes into an army that strikes early. | ~3 min |
| Gunline | One enormous battery of guns packed shoulder to shoulder on the side facing its enemies, each gun wrapped in walls. | ~7 min |
| Citadel | A ring of walls round its tower and a second ring further out, heavy guns at the heart. | ~9 min |
| Palisade | A palisade along the whole front of its city, archers and snipers behind it. | ~6 min |
| Labyrinth | Broken walls across every approach, so attackers wind past flame, frost and lightning. | ~7 min |
| Saboteurs | Never a wall: assassins, hounds, sappers and drones strike at the heart. | ~4 min |
| Technocrats | Races to the modern age: lasers, coils, force fields and drones. | ~8 min |
| Arcanists | Mages, monks and hexes, with thorny hedges round every tower. | ~7 min |
| Sprawl | An open city that never stops growing (70% houses), then a flood of troops. | ~8 min |

Walls are part of each style: a ring hugging the tower (most styles), two rings (Fortress, Citadel), a palisade along the edge facing the enemy (Palisade), a maze of broken diagonal walls (Labyrinth), little walls round every tower (Gunline, Arcanists), or none at all (Warlord, Saboteurs, Sprawl).

- It goes for the research its playstyle wants, builds what it unlocks, and spends spare gold on more towers and army.
- Nobody attacks in the first 100 seconds. After that a rival sets out as soon as its army is ready, or earlier if it badly outnumbers the target, so an early army gets used early.
- **It hits back.** A rival remembers who attacked it for 3 minutes and usually goes after them, setting out with only half an army if it must. Otherwise it favours the leading colony, close and weakly defended colonies, and colonies whose army is away.
- It finishes off a tower that is about to fall, falls back when beaten or when home is in danger, and builds new towers on the side the enemy comes from.
- **Late game:** once its city is fully covered it keeps adding towers in layers (up to a cap), a rich rival buys its strongest unlocked towers and units and keeps more army buildings, it answers a heavily fortified enemy with siege units (catapults, sappers, giants, spearmen, shields), and after 15 minutes it attacks with a smaller share of its full army, so the pressure keeps coming.
- **Endgame:** past the hour mark rivals reach for game enders (Missile and Nuke Silos, the Ion Cannon, Storm Spire and Earthshaker, Titans, Dragons, Sky Fortress and Dreadnought, aircraft, mechs and tanks): they can discover them whatever age they are in, they draw and pick them more and more often as the game goes on (the odds keep climbing for another hour), and they save up to build them again and again.
- `LEVEL` sets the difficulty, from **Easy** to **Nightmare** (see Difficulty above). Changing it in the menu restarts the game.
- The `AI ATTACKS` button turns the attacks off.

## Controls

| Input | Action |
| --- | --- |
| Drag | Move the map |
| Mouse wheel, `+`, `-` | Zoom |
| `Z` `X` `C` `V` | Economy, Science, Defence and Army tabs; then click a building and click or drag across your houses |
| `Esc` | Put the tool away, or close the menu |
| `M` | Open or close the menu |
| `Space` | Pause or resume (building and orders still work while paused) |
| `1` `2` `3` | Game speed |
| `E` | Edge view: highlights the squares that can still grow |
| `I` | Income view: what every money and science building earns, and the full breakdown |
| `G` | Defence view: the reach of all your towers |
| `H` | Jump back to your tower |
| `T` | Reopen the research card |
| `R` | Restart this map |

## Layout

- `src/sim` — the rules. No rendering, no input, no clock; one seeded random generator, so the same seed and commands replay the same match.
  - `growth.ts`, `economy.ts` — expansion, gold, science, prices.
  - `health.ts` — health, build-up time, rubble, defeat.
  - `nav.ts` — pathfinding fields, including breaking through enemy squares.
  - `topo.ts` — the shape of the map: neighbours, offsets and distances that wrap round the edges of a looping map (and stop at the edges of a flat test board).
  - `catalog.ts` — what every building is, what research unlocks, which unit each army building raises.
  - `units.ts` — unit production, movement, and every unit's fighting style.
  - `towers.ts` — every tower and how it fights.
  - `research.ts` — the research draft and what each option changes.
  - `link.ts` — which squares are cut off from their tower.
  - `ai.ts` — the AI for rival colonies: what to build and research, and when and whom to attack.
- `src/data/tuning.json` — every tunable number. `src/data/research.json` — every research option.
- `src/render` — pixel-art sprites (authored as text in `sprites.ts`), the shared palette and the canvas renderer.
- `src/ui` — interface styles and the size chart.
- `src/main.ts` — the browser loop, input and interface wiring.
- `tests` — simulation tests, run without graphics.

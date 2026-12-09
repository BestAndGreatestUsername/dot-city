// Draws the world. Terrain and town are cached in off-screen layers at 1 pixel per sprite
// pixel and only changed cells are repainted; the screen is an integer-scaled copy.
// Units, shots, health bars and other moving things are drawn on top every frame.

import { isTower, isWall, towerRange } from '../sim/catalog';
import { maxHealthAt, towerMaxHealth } from '../sim/health';
import { hash2 } from '../sim/rng';
import { formed } from '../sim/disasters';
import { ownFarmNeighbours } from '../sim/state';
import { Kind, Terrain, TOWER_SIZE, UnitType, type BlastStyle, type Colony, type GameState, type ShotStyle, type SimEvent, type Strike, type Tuning, type Unit } from '../sim/types';
import { GROUND } from './biomes';
import { COLONY, PAL } from './palette';
import { rate } from './format';
import { daylight } from './daylight';
import { BARBARIAN, buildSprites, silhouette, SPEARLESS, TILE, type Sprite, type SpriteSet } from './sprites';
import { campCentre, guardMaxHp } from '../sim/camps';
import { buildingYield, earningAt } from '../sim/economy';
import { catchPerSecond } from '../sim/sea';
import { reachAt } from '../sim/towers';
import { buildSecondsFor, ECONOMY, SCIENCE, unitMaxHp, unitTuning, unlockTuning } from '../sim/catalog';
import { cellAt, deltaX, deltaY, step as neighbour } from '../sim/topo';

export interface ViewOptions {
  hover: number;
  showEdge: boolean;
  /** Kind of the selected building tool, or 0 for none. */
  toolKind: number;
  canConvertHover: boolean;
  /** The barbarian camp under the mouse (index), or -1: it lights up to show it can be clicked. */
  hoverCamp?: number;
  /** The rival colony whose Center Tower is under the mouse (its id), or 0. */
  hoverTower?: number;
  /** A ruin or chest under the mouse (its cell), lit up as something to click. */
  hoverLandmark?: number;
  /** Show what each of the player's money and science buildings earns, over its roof. */
  showIncome?: boolean;
  /** Show the reach of every one of the player's towers at once. */
  showRanges?: boolean;
}

interface Effect {
  kind: 'grow' | 'convert' | 'hit' | 'puff' | 'blast' | 'slash';
  heavy?: boolean;
  style?: BlastStyle;
  /** Blasts: radius in cells. */
  radius?: number;
  start: number;
  cell: number;
  /** Position in cell units, for effects that are not tied to one cell. */
  x: number;
  y: number;
}

interface Shot {
  start: number;
  style: ShotStyle;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Flight time when the simulation set it (shells); otherwise SHOT_MS for its style. */
  ms?: number;
}

const MAX_ZOOM = 10;

/** A pixel flying off something: sparks, debris, dust. Positions in cells, speeds in cells/second. */
interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Downward pull in cells/second². */
  fall: number;
  start: number;
  life: number;
  color: string;
  size: number;
}

/** Floating text: damage numbers and income pops. */
interface Floater {
  x: number;
  y: number;
  text: string;
  color: string;
  start: number;
  life: number;
}

/** What the renderer remembers about each unit between frames, for animation. */
interface Seen {
  x: number;
  y: number;
  hp: number;
  flashUntil: number;
  movedAt: number;
  lungeStart: number;
  lungeX: number;
  lungeY: number;
  /** How far a lunge reaches, in squares: negative for a gun's recoil, which kicks backwards. */
  lungeK?: number;
  /** Which way it is heading (smoothed), for a boat's wake. */
  hx?: number;
  hy?: number;
  /** The health bar's fading "just lost" chunk, as a share of full health. */
  trail: number;
}
/** How hard each shooter kicks back when it fires, in squares (anyone else: a nudge). */
const KICK: Partial<Record<number, number>> = {
  [UnitType.Rocketeer]: 0.32,
  [UnitType.Artillery]: 0.28,
  [UnitType.Tank]: 0.2,
  [UnitType.Catapult]: 0.18,
  [UnitType.Battleship]: 0.14,
  [UnitType.Frigate]: 0.12,
  [UnitType.Sniper]: 0.16,
  [UnitType.Musketeer]: 0.12,
  [UnitType.Mech]: 0.12,
  [UnitType.Gunship]: 0.06,
  [UnitType.Archer]: 0.05,
  [UnitType.CamelArcher]: 0.05,
};
/** How long each kind of shot takes to fly, in milliseconds. */
// Bolts, arrows, spears and bullets hurt on the tick they are loosed, so they fly within
// about one tick: the hit never shows before the shot arrives.
const SHOT_MS: Record<ShotStyle, number> = {
  bolt: 90,
  arrow: 110,
  ballista: 90,
  spear: 110,
  lightning: 170,
  cannon: 380,
  rock: 440,
  missile: 1300,
  magic: 320,
  rail: 300,
  hex: 420,
  sniper: 80,
  gun: 80,
  mortar: 900,
  napalm: 700,
  rocket: 500,
  sam: 400,
  tesla: 160,
  laser: 120,
  flame: 240,
  flare: 320,
  ion: 600,
  meteor: 1100,
  flak: 240,
};

/** The glow a shot gives off in flight, if any. */
const SHOT_GLOW: Partial<Record<ShotStyle, string>> = {
  flak: '#ffd070',
  magic: '#c06cff',
  lightning: '#fff36a',
  tesla: '#7ff0ff',
  laser: '#ff6b6b',
  rail: '#7ff0ff',
  ion: '#c8fff4',
  missile: '#ffb050',
  rocket: '#ffb050',
  sam: '#ffb050',
  hex: '#9659cc',
  flame: '#ff8a30',
  flare: '#ffe08a',
  napalm: '#ff8a30',
  meteor: '#ff7a2a',
};
/** How long each kind of blast lasts. */
const BLAST_MS: Record<BlastStyle, number> = { flak: 760, fire: 320, frost: 420, heal: 560, cannon: 460, magic: 380, hex: 620, nuke: 2800, emp: 700, tesla: 260, napalm: 420, fear: 650, terrain: 500, meteor: 760, quake: 1100 };

/** How often a block of farms shows what it earned. */
const HARVEST_MS = 8000;
/** Big units that plod with a slow, heavy step. */
const HEAVY_GAIT: number[] = [UnitType.Dreadnought, UnitType.Giant, UnitType.Brute, UnitType.Titan, UnitType.Golem, UnitType.Elephant, UnitType.Juggernaut, UnitType.Mech];
/** Machines: they smoke and burn when badly hurt, instead of bleeding. */
const MACHINES: number[] = [UnitType.SkyFortress, UnitType.Dreadnought, UnitType.Tank, UnitType.Mech, UnitType.Artillery, UnitType.Bomber, UnitType.Gunship, UnitType.Drone, UnitType.Ram, UnitType.Catapult];
/** Foot soldiers that glance about while they wait. */
const LOOKERS: number[] = [UnitType.Warrior, UnitType.Archer, UnitType.Spearman, UnitType.Musketeer, UnitType.Sniper, UnitType.Rocketeer, UnitType.Flamer, UnitType.Monk, UnitType.Engineer, UnitType.Mage, UnitType.Shield];

/** The colours of the dead. */
const HORDE = { name: 'Horde', main: '#5e4b70', dark: '#3a2f48', light: '#a597b8' };

/** Buildings that reach a square area around them: their area is outlined when placed or hovered. */
const AREA_KINDS: number[] = [
  Kind.Factory,
  Kind.PowerPlant,
  Kind.Plaza,
  Kind.Radar,
  Kind.Granary,
  Kind.University,
  Kind.Market,
  Kind.Exchange,
  Kind.ShieldGen,
  Kind.Mall,
  Kind.Harbor,
  Kind.Causeway,
  Kind.Terraformer,
];

export class Renderer {
  readonly sprites: SpriteSet = buildSprites();
  zoom = 4;
  /** Camera centre in world pixels. */
  cx = 0;
  cy = 0;

  private readonly ctx: CanvasRenderingContext2D;
  private terrain: HTMLCanvasElement[] = [];
  private terrainCtx: CanvasRenderingContext2D[] = [];
  private town!: HTMLCanvasElement;
  private townCtx!: CanvasRenderingContext2D;
  private state!: GameState;
  private player = 1;
  private effects: Effect[] = [];
  private shots: Shot[] = [];
  /** Little scenes of their own: souls rising, buildings collapsing in dust, fireworks... */
  private fx: { kind: 'soul' | 'dust' | 'pop' | 'firework' | 'banner'; x: number; y: number; start: number; life: number; color: string; color2: string; seed: number }[] = [];
  /** A flock crossing high over the map, in map squares (so it stays put when the view moves). */
  private flock: { x: number; y: number; vx: number; vy: number; start: number; n: number } | null = null;
  /** Where each water glint is on the map, fixed for the length of its sparkle. */
  private glintAt: Array<{ k: number; x: number; y: number }> = [];
  private nextFlock = 0;
  /** Muzzle flashes where a tower or a unit just fired. */
  private muzzles: { x: number; y: number; start: number; style: string; dx: number; dy: number }[] = [];
  /** Cells that have taken damage and should show a health bar. */
  private damaged = new Set<number>();
  /** Buildings still inside their build-up time. */
  private building = new Set<number>();
  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  /** Dither tiles for fog and storm shadows, by colour, density and zoom. */
  private dithers = new Map<string, HTMLCanvasElement>();
  /** Scorch marks left on the ground by explosions, fading over a few seconds. */
  private scorches: Array<{ x: number; y: number; r: number; start: number; seed: number }> = [];
  private seen = new Map<number, Seen>();
  /** When each unit was first drawn: the dead take a moment to climb out of the ground. */
  private bornAt = new Map<number, number>();
  /** Each camp's health when last drawn, to see it being struck. */
  private campHp: number[] = [];
  private shakeUntil = 0;
  private shakeSize = 0;
  private shakeStart = 0;
  private lastBump = -Infinity;
  private shadows = new WeakMap<Sprite, Sprite>();
  private vignette: HTMLCanvasElement | null = null;
  /** Day and night pass over the map (off: always midday). */
  dayNight = true;
  /** The light falling on the map this frame, drawn small and stretched (soft for free). */
  private lightMap: HTMLCanvasElement | null = null;
  private lightCtx: CanvasRenderingContext2D | null = null;
  /** The city's lights at night, a pixel a square (sharp), and the same at half size (wide). */
  private lightCells: { sharp: HTMLCanvasElement; wide: HTMLCanvasElement; data: ImageData; at: number; tick: number } | null = null;
  /** Soft round glows, by colour, for lights and for the bloom on fire and magic. */
  private glows = new Map<string, HTMLCanvasElement>();
  /** The camera centre in cells, for this frame: things are drawn at their copy nearest to it. */
  private camX = 0;
  private camY = 0;
  /** Until when the screen edges flash red (the player's tower was hit). */
  private alarmUntil = 0;
  /** A nuke's white flash over the whole screen. */
  private whiteStart = 0;
  private whiteUntil = 0;
  /** Health bars' "just lost" chunks for squares, as a share of full health. */
  private cellTrail = new Map<number, number>();
  /** When the simulation last ticked, and how long a tick takes: warheads glide between ticks. */
  private tickSeen = -1;
  private tickAt = 0;
  private tickMs = 100;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly tuning: Tuning,
  ) {
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    this.resize();
  }

  // ---------- set-up ----------

  resize(): void {
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    this.canvas.height = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    this.vignette = null;
    if (this.state) this.zoom = Math.max(this.zoom, this.minZoom());
  }

  reset(state: GameState, player: number): void {
    this.state = state;
    this.player = player;
    this.effects = [];
    this.shots = [];
    this.damaged.clear();
    this.building.clear();
    this.particles = [];
    this.floaters = [];
    this.scorches = [];
    this.seen.clear();
    this.cellTrail.clear();
    const w = state.width * TILE;
    const h = state.height * TILE;
    const layer = () => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      return c;
    };
    this.terrain = [layer(), layer()];
    this.terrainCtx = this.terrain.map((c) => c.getContext('2d') as CanvasRenderingContext2D);
    this.town = layer();
    this.townCtx = this.town.getContext('2d') as CanvasRenderingContext2D;
    for (let c = 0; c < state.kind.length; c++) {
      this.paintTerrain(c);
      this.paintTown(c);
    }
    this.zoom = Math.max(this.minZoom(), Math.max(2, Math.min(6, Math.round(this.canvas.width / (TILE * 34)))));
    this.centerOnTower(state.colonies[player - 1]);
  }

  /** Centre the camera on the middle of a colony's 2x2 tower. */
  centerOnTower(colony: Colony): void {
    this.cx = ((colony.tower % this.state.width) + TOWER_SIZE / 2) * TILE;
    this.cy = (((colony.tower / this.state.width) | 0) + TOWER_SIZE / 2) * TILE;
  }

  // ---------- cached layers ----------

  /** Open sea beyond a flat map's edge: deep water in two frames, as a repeating pattern. */
  private seaPatterns: CanvasPattern[] = [];
  private seaPattern(frame: number): CanvasPattern | string {
    if (this.seaPatterns.length === 0) {
      const cells = 8;
      for (let f = 0; f < 2; f++) {
        const canvas = document.createElement('canvas');
        canvas.width = cells * TILE;
        canvas.height = cells * TILE;
        const g = canvas.getContext('2d') as CanvasRenderingContext2D;
        for (let ty = 0; ty < cells; ty++) {
          for (let tx = 0; tx < cells; tx++) {
            const px = tx * TILE;
            const py = ty * TILE;
            g.fillStyle = PAL.waterDark;
            g.fillRect(px, py, TILE, TILE);
            g.fillStyle = PAL.waterLight;
            for (let i = 0; i < 2; i++) {
              if (hash2(71 + i, tx, ty) < 0.35) continue;
              g.fillRect(px + ((Math.floor(hash2(97 + i, tx, ty) * 6) + f) % 6), py + 2 + i * 3, 2, 1);
            }
          }
        }
        const pattern = this.ctx.createPattern(canvas, 'repeat');
        if (pattern) this.seaPatterns.push(pattern);
      }
    }
    return this.seaPatterns[frame] ?? PAL.waterDark;
  }

  private paintTerrain(c: number): void {
    const s = this.state;
    const w = s.width;
    const x = c % w;
    const y = (c / w) | 0;
    const px = x * TILE;
    const py = y * TILE;
    const kind = s.terrain[c];
    const biome = s.biome[c] ?? 0;
    const ground = GROUND[biome] ?? GROUND[0];
    /** The cell at (nx, ny), or -1 off the edge of a flat map. */
    const cellOf = (nx: number, ny: number) => {
      if (s.wrap) return (((ny % s.height) + s.height) % s.height) * w + (((nx % w) + w) % w);
      return nx < 0 || ny < 0 || nx >= w || ny >= s.height ? -1 : ny * w + nx;
    };
    // Off the edge of a flat map is open sea.
    const isWater = (nx: number, ny: number) => {
      const n = cellOf(nx, ny);
      return n < 0 || s.terrain[n] === Terrain.Water;
    };
    const isRock = (nx: number, ny: number) => {
      const n = cellOf(nx, ny);
      return n < 0 || s.terrain[n] === Terrain.Mountain;
    };
    const hash = (salt: number) => hash2(s.seed + salt, x, y);
    for (let frame = 0; frame < 2; frame++) {
      const g = this.terrainCtx[frame];
      if (kind === Terrain.Water) {
        // Deeper water away from the shore.
        const deep = isWater(x, y - 1) && isWater(x, y + 1) && isWater(x - 1, y) && isWater(x + 1, y);
        // Open water is one smooth sheet (no grid): darker out deep. Where deep meets the
        // shallows the corners are rounded too (see roundCorners).
        g.fillStyle = deep ? PAL.waterDark : PAL.water;
        g.fillRect(px, py, TILE, TILE);
        // A cold coast: the water's own biome is snow, or it lies against a snowy bank.
        const snowy = (nx: number, ny: number) => {
          const n = cellOf(nx, ny);
          return n >= 0 && s.terrain[n] !== Terrain.Water && s.biome[n] === 1;
        };
        const cold = biome === 1 || snowy(x, y - 1) || snowy(x, y + 1) || snowy(x - 1, y) || snowy(x + 1, y);
        // A darker lip where a bank casts its shadow from the north (a cold coast has ice there instead).
        if (!isWater(x, y - 1) && !cold) {
          g.fillStyle = PAL.waterDark;
          g.fillRect(px, py, TILE, 1);
        }
        if (cold) {
          // Cold water: ice shelves along the shore and floes drifting out on the open water.
          g.fillStyle = '#e2f1fb';
          if (!isWater(x, y + 1)) g.fillRect(px, py + TILE - 2, TILE, 2);
          if (!isWater(x - 1, y)) g.fillRect(px, py, 2, TILE);
          if (!isWater(x + 1, y)) g.fillRect(px + TILE - 2, py, 2, TILE);
          if (!isWater(x, y - 1)) g.fillRect(px, py, TILE, 2);
          if (hash(23) < 0.16) {
            const fx = 1 + Math.floor(hash(29) * 4) + (frame === 1 && hash(37) < 0.5 ? 1 : 0);
            const fy = 2 + Math.floor(hash(31) * 3);
            g.fillStyle = '#f4faff';
            g.fillRect(px + fx, py + fy, 3, 2);
            g.fillStyle = '#a9cde8';
            g.fillRect(px + fx, py + fy + 2, 3, 1);
          }
        } else {
          // Foam lapping at the shore, moving between the two frames.
          g.fillStyle = PAL.waterLight;
          for (let i = frame; i < TILE; i += 2) {
            if (!isWater(x, y + 1)) g.fillRect(px + i, py + TILE - 1, 1, 1);
            if (!isWater(x - 1, y)) g.fillRect(px, py + i, 1, 1);
            if (!isWater(x + 1, y)) g.fillRect(px + TILE - 1, py + i, 1, 1);
          }
        }
        if (biome === 3) {
          // Marsh water: murky green, with lily pads.
          g.fillStyle = 'rgba(70, 112, 58, 0.3)';
          g.fillRect(px, py, TILE, TILE);
          if (hash(41) < 0.3) {
            const lx = 1 + Math.floor(hash(43) * 5);
            const ly = 1 + Math.floor(hash(47) * 5);
            g.fillStyle = '#5f9a4a';
            g.fillRect(px + lx, py + ly, 2, 1);
            g.fillRect(px + lx, py + ly + 1, 1, 1);
            if (hash(53) < 0.4) {
              g.fillStyle = '#f2a6c6';
              g.fillRect(px + lx + 1, py + ly + 1, 1, 1);
            }
          }
        }
        g.fillStyle = biome === 1 ? '#bfe0f6' : PAL.waterLight;
        for (let i = 0; i < 2; i++) {
          if (hash(31 + i) < 0.35) continue;
          const row = 2 + i * 3;
          const col = (Math.floor(hash(57 + i) * 6) + frame) % 6;
          g.fillRect(px + col, py + row, 2, 1);
        }
        // Where land wraps round a corner of the water, the shore curves instead of meeting
        // in a square notch, with a line of foam (or ice) along the curve.
        this.roundCorners(g, x, y, frame);
        continue;
      }
      // Ground in broad patches of two shades, with tufts and the odd speck (flowers, pebbles,
      // fallen leaves), in the colours of its biome.
      // A range stands on bare stony ground, so its peaks read as one massif, not loose rocks.
      g.fillStyle = this.groundColour(x, y);
      g.fillRect(px, py, TILE, TILE);
      for (let i = 0; i < 5; i++) {
        const r = hash(101 + i);
        const sx = Math.floor(hash(211 + i) * TILE);
        const sy = Math.floor(hash(307 + i) * (TILE - 1));
        if (kind === Terrain.Mountain) g.fillStyle = r < 0.6 ? ground.rockDark : PAL.rockLight;
        else g.fillStyle = r < 0.5 ? ground.dark : r < 0.93 ? ground.light : ground.speck;
        g.fillRect(px + sx, py + sy, 1, r < 0.5 ? 2 : 1);
      }
      if (kind === Terrain.Grass) {
        if (biome === 2 && hash(601) < 0.45) {
          // Ripples in the sand.
          const ry = 1 + Math.floor(hash(603) * 6);
          const rx = Math.floor(hash(605) * 4);
          g.fillStyle = ground.dark;
          g.fillRect(px + rx, py + ry, 3, 1);
          g.fillRect(px + rx + 3, py + ry - 1, 2, 1);
        } else if (biome === 3) {
          // Puddles and reeds.
          if (hash(611) < 0.14) {
            const mx = 1 + Math.floor(hash(613) * 4);
            const my = 2 + Math.floor(hash(617) * 4);
            g.fillStyle = '#3f6f80';
            g.fillRect(px + mx, py + my, 3, 2);
            g.fillStyle = '#86baee';
            g.fillRect(px + mx, py + my, 1, 1);
          }
          if (hash(619) < 0.3) {
            const rx = 1 + Math.floor(hash(623) * 6);
            g.fillStyle = '#8f8c42';
            g.fillRect(px + rx, py + 3, 1, 4);
            g.fillStyle = '#5a4630';
            g.fillRect(px + rx, py + 2, 1, 2);
          }
        } else if (biome === 1 && hash(631) < 0.12) {
          // A stone poking through the snow.
          const sx = 1 + Math.floor(hash(633) * 5);
          const sy = 2 + Math.floor(hash(637) * 4);
          g.fillStyle = PAL.rockMid;
          g.fillRect(px + sx, py + sy, 2, 1);
          g.fillStyle = PAL.rockDark;
          g.fillRect(px + sx, py + sy + 1, 2, 1);
        }
        // A strip of beach (or mud) where the land meets the water.
        if (ground.beach) {
          g.fillStyle = ground.beach;
          if (isWater(x, y - 1)) g.fillRect(px, py, TILE, 2);
          if (isWater(x, y + 1)) g.fillRect(px, py + TILE - 2, TILE, 2);
          if (isWater(x - 1, y)) g.fillRect(px, py, 2, TILE);
          if (isWater(x + 1, y)) g.fillRect(px + TILE - 2, py, 2, TILE);
        }
      }
      this.roundCorners(g, x, y, frame);
      // Landmarks sit on open ground until a city grows over them.
      if (s.feature[c] !== 0 && kind !== Terrain.Forest) {
        g.drawImage(s.feature[c] === 1 ? this.sprites.ruins : this.sprites.treasure, px, py);
        continue;
      }
      if (kind === Terrain.Forest) {
        const trees = this.sprites.biomeTrees[biome] ?? this.sprites.trees;
        const tree = trees[Math.floor(hash(401) * trees.length)];
        g.fillStyle = biome === 1 ? 'rgba(70, 90, 130, 0.3)' : 'rgba(18, 40, 26, 0.45)';
        g.fillRect(px + 1, py + 6, 6, 2);
        // Leaves stir between frames.
        g.drawImage(tree, px + (frame === 1 && hash(409) < 0.3 ? 1 : 0), py);
        if (s.feature[c] !== 0) g.drawImage(s.feature[c] === 1 ? this.sprites.ruins : this.sprites.treasure, px, py);
      } else if (kind === Terrain.Mountain) {
        const rocks = this.sprites.biomeMountains[biome] ?? this.sprites.mountains;
        g.fillStyle = 'rgba(18, 19, 31, 0.3)';
        g.fillRect(px + 1, py + 7, 7, 1);
        // Deep inside a range the rock rises to snow-capped peaks (except in the desert).
        const heart = biome !== 2 && isRock(x, y - 1) && isRock(x, y + 1) && isRock(x - 1, y) && isRock(x + 1, y);
        g.drawImage(heart ? this.sprites.peak : rocks[Math.floor(hash(503) * rocks.length)], px, py);
      }
    }
  }

  /** Smooth value noise over the map, 0 to 1, in blobs about `scale` squares across. */
  private noise(x: number, y: number, scale: number, salt: number): number {
    const s = this.state;
    const fx = (x + 0.5) / scale;
    const fy = (y + 0.5) / scale;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = fx - ix;
    const ty = fy - iy;
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    // On a looping map the lattice wraps too, so the blobs meet across the seam.
    const cols = Math.max(1, Math.round(s.width / scale));
    const rows = Math.max(1, Math.round(s.height / scale));
    const h = (i: number, j: number) => hash2(s.seed + salt, s.wrap ? ((i % cols) + cols) % cols : i, s.wrap ? ((j % rows) + rows) % rows : j);
    const top = h(ix, iy) + (h(ix + 1, iy) - h(ix, iy)) * sx;
    const bottom = h(ix, iy + 1) + (h(ix + 1, iy + 1) - h(ix, iy + 1)) * sx;
    return top + (bottom - top) * sy;
  }

  /** Whether a square of open ground lies in one of the lighter meadows: soft, rounded blobs. */
  private meadow(x: number, y: number): boolean {
    return this.noise(x, y, 5, 11) * 0.7 + this.noise(x, y, 2.5, 12) * 0.3 > 0.6;
  }

  /** Water with water on all four sides (off the edge of a flat map counts as sea): drawn darker. */
  private deepWater(x: number, y: number): boolean {
    const s = this.state;
    const wet = (nx: number, ny: number) => {
      const n = cellAt(s, nx, ny);
      return n < 0 || s.terrain[n] === Terrain.Water;
    };
    return wet(x, y) && wet(x, y - 1) && wet(x, y + 1) && wet(x - 1, y) && wet(x + 1, y);
  }

  /** The plain colour of a square's ground (before tufts and specks), as it lies on the map. */
  private groundColour(x: number, y: number): string {
    const s = this.state;
    const c = cellAt(s, x, y);
    if (c < 0) return PAL.water;
    const ground = GROUND[s.biome[c] ?? 0] ?? GROUND[0];
    const kind = s.terrain[c];
    if (kind === Terrain.Water) {
      const deep = this.deepWater(x, y);
      if (s.biome[c] === 3) return deep ? '#396487' : '#41739c';
      return deep ? PAL.waterDark : PAL.water;
    }
    if (kind === Terrain.Forest) return ground.dark;
    if (kind === Terrain.Mountain) return ground.rock;
    return this.meadow(c % s.width, (c / s.width) | 0) ? ground.light : ground.base;
  }

  /**
   * Round off a square's corners wherever both squares beside that corner are of another
   * kind of ground: coasts, forest edges and the feet of ranges curve instead of stepping
   * along the grid. The corner is filled with the neighbours' ground; a beach or a line of
   * foam follows the curve.
   */
  private roundCorners(g: CanvasRenderingContext2D, x: number, y: number, frame: number): void {
    const s = this.state;
    const c = cellAt(s, x, y);
    if (c < 0) return;
    const kindAt = (nx: number, ny: number) => {
      const n = cellAt(s, nx, ny);
      return n < 0 ? Terrain.Water : s.terrain[n];
    };
    // Ground differs by its kind and, on land, by its biome: borders between biomes curve too.
    const lookAt = (nx: number, ny: number) => {
      const n = cellAt(s, nx, ny);
      // Deep and shallow water are told apart, so the shallows curve too.
      if (n < 0 || s.terrain[n] === Terrain.Water) return this.deepWater(nx, ny) ? -1 : Terrain.Water;
      const meadow = s.terrain[n] === Terrain.Grass && this.meadow(((n % s.width) + s.width) % s.width, (n / s.width) | 0) ? 100 : 0;
      return s.terrain[n] + 16 * (s.biome[n] ?? 0) + meadow;
    };
    const mine = s.terrain[c];
    const myLook = lookAt(x, y);
    const ground = GROUND[s.biome[c] ?? 0] ?? GROUND[0];
    const px = x * TILE;
    const py = y * TILE;
    // The corner, as a little curve: three pixels along each edge, and one in from the tip.
    const CURVE: Array<[number, number]> = [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [0, 2]];
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const look = lookAt(x + sx, y);
      if (look === myLook || lookAt(x, y + sy) !== look) continue;
      const side = kindAt(x + sx, y);
      // Corner pixel (i, j) counted from the tip, mapped into the square.
      const put = (i: number, j: number) => g.fillRect(px + (sx < 0 ? i : TILE - 1 - i), py + (sy < 0 ? j : TILE - 1 - j), 1, 1);
      const nx = x + sx;
      const near = cellAt(s, nx, y);
      const theirs = GROUND[near >= 0 ? (s.biome[near] ?? 0) : 0] ?? GROUND[0];
      const cold = s.biome[c] === 1 || (near >= 0 && s.biome[near] === 1);
      if (mine === Terrain.Water && side === Terrain.Water) {
        // Deep water meeting the shallows: a plain curve.
        g.fillStyle = this.groundColour(nx, y);
        for (const [i, j] of CURVE) put(i, j);
        continue;
      }
      if (cold && (mine === Terrain.Water || side === Terrain.Water)) {
        // A cold coast is lined with shore ice: the ice follows the curve.
        g.fillStyle = '#e2f1fb';
        for (const [i, j] of CURVE) put(i, j);
        continue;
      }
      if (mine === Terrain.Water) {
        // Land wraps the corner: fill it with the shore's own ground, and foam along the curve.
        g.fillStyle = side === Terrain.Grass ? (theirs.beach ?? theirs.base) : this.groundColour(nx, y);
        for (const [i, j] of CURVE) put(i, j);
        g.fillStyle = s.biome[c] === 1 ? '#e2f1fb' : PAL.waterLight;
        if (frame === 0 || s.biome[c] === 1) {
          put(3, 0);
          put(0, 3);
        }
        put(2, 1);
        put(1, 2);
        continue;
      }
      g.fillStyle = this.groundColour(nx, y);
      for (const [i, j] of CURVE) put(i, j);
      if (side === Terrain.Water && mine === Terrain.Grass && ground.beach) {
        // The beach follows the coast round.
        g.fillStyle = ground.beach;
        put(2, 2);
        put(3, 1);
        put(1, 3);
      }
    }
  }

  /** A square and its four neighbours: shores, rounded corners and peaks depend on the squares around. */
  private paintTerrainAround(c: number): void {
    const tx = c % this.state.width;
    const ty = (c / this.state.width) | 0;
    // Two squares out: a neighbour's depth of water depends on its own neighbours.
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 2) continue;
        const n = cellAt(this.state, tx + dx, ty + dy);
        if (n >= 0) this.paintTerrain(n);
      }
    }
  }

  private paintTown(c: number): void {
    const s = this.state;
    const g = this.townCtx;
    const x = c % s.width;
    const y = (c / s.width) | 0;
    const px = x * TILE;
    const py = y * TILE;
    g.clearRect(px, py, TILE, TILE);
    const k = s.kind[c];
    if (k === Kind.Rubble) {
      // Scorched ground with broken stone on it.
      g.fillStyle = 'rgba(38, 32, 28, 0.5)';
      g.fillRect(px, py, TILE, TILE);
      g.drawImage(this.sprites.rubble, px, py);
      return;
    }
    const owner = s.owner[c];
    if (owner === 0) return;
    const colors = COLONY[(owner - 1) % COLONY.length];
    const art = this.sprites.colonies[(owner - 1) % COLONY.length];

    if (k === Kind.Tower) {
      // The tower stands on a plaza in its colony's colour so it is easy to spot.
      g.fillStyle = colors.light;
      g.fillRect(px, py, TILE, TILE);
    } else {
      g.fillStyle = PAL.ground;
      g.fillRect(px, py, TILE, TILE);
      g.fillStyle = PAL.groundDark;
      for (let i = 0; i < 2; i++) {
        const sx = Math.floor(hash2(s.seed + 601 + i, x, y) * TILE);
        const sy = Math.floor(hash2(s.seed + 701 + i, x, y) * TILE);
        g.fillRect(px + sx, py + sy, 1, 1);
      }
    }

    // A one-pixel border in the colony colour wherever this cell meets the outside.
    g.fillStyle = colors.dark;
    const other = (dir: number) => {
      const n = neighbour(s, c, dir);
      return n < 0 || s.owner[n] !== owner;
    };
    if (other(0)) g.fillRect(px, py, TILE, 1);
    if (other(2)) g.fillRect(px, py + TILE - 1, TILE, 1);
    if (other(3)) g.fillRect(px, py, 1, TILE);
    if (other(1)) g.fillRect(px + TILE - 1, py, 1, TILE);

    if (k === Kind.House) {
      this.stamp(g, art.houses[Math.floor(hash2(s.seed + 809, x, y) * art.houses.length)], px, py, px, py, TILE);
    } else if (k === Kind.Tower) {
      // The tower is ONE 16x16 sprite. Whichever of its four cells is being repainted,
      // the whole sprite is drawn again in one piece from the tower's top-left corner.
      const anchor = s.colonies[owner - 1].tower;
      const ax = (anchor % s.width) * TILE;
      const ay = ((anchor / s.width) | 0) * TILE;
      this.stamp(g, art.tower, ax, ay, ax, ay, TILE * TOWER_SIZE);
    } else if (isWall(k)) {
      this.stamp(g, art.buildings[k], px, py, px, py, TILE);
      // Join up with walls above and below so a line of them reads as one wall.
      const wallAt = (n: number) => n >= 0 && isWall(s.kind[n]) && s.owner[n] === owner;
      if (wallAt(neighbour(s, c, 0))) {
        g.fillStyle = PAL.stoneLight;
        g.fillRect(px + 2, py, 4, 2);
      }
      if (wallAt(neighbour(s, c, 2))) {
        g.fillStyle = PAL.stoneDark;
        g.fillRect(px + 2, py + TILE - 1, 4, 1);
      }
    } else if (k === Kind.Farm) {
      // A farm inside a block is drawn as open field, so a group of farms reads as one big field.
      g.drawImage(ownFarmNeighbours(s, c, owner) >= 2 ? art.field : art.buildings[k], px, py);
    } else if (art.buildings[k]) {
      this.stamp(g, art.buildings[k], px, py, px, py, TILE);
    }
  }

  private paintTownAround(c: number): void {
    const s = this.state;
    this.paintTown(c);
    for (let d = 0; d < 4; d++) {
      const n = neighbour(s, c, d);
      if (n >= 0) this.paintTown(n);
    }
  }

  /** Repaint whatever the simulation just changed and queue a little animation for it. */
  apply(events: SimEvent[], now: number): void {
    const effect = (kind: Effect['kind'], cell: number, x = 0, y = 0) => this.effects.push({ kind, start: now, cell, x, y });
    // Blasts from shells and boulders go off when the shot lands, not when it is fired.
    const landing = new Map<string, number>();
    for (const e of events) {
      switch (e.type) {
        case 'grow':
          if (e.clearedForest) {
            this.paintTerrainAround(e.cell);
            if (e.owner === this.player) {
              const lx = (e.cell % this.state.width) + 0.5;
              const ly = ((e.cell / this.state.width) | 0) + 0.3;
              this.float({ x: lx, y: ly, text: `+${e.timber ?? this.tuning.economy.lumberGold}`, color: PAL.wheatDark, start: now, life: 900 });
            }
          }
          this.paintTownAround(e.cell);
          effect('grow', e.cell);
          break;
        case 'convert':
          this.paintTownAround(e.cell);
          this.building.add(e.cell);
          effect('convert', e.cell);
          break;
        case 'hit':
          this.damaged.add(e.cell);
          effect('hit', e.cell);
          break;
        case 'destroy':
          this.paintTownAround(e.cell);
          this.damaged.delete(e.cell);
          this.building.delete(e.cell);
          effect('puff', -1, (e.cell % this.state.width) + 0.5, ((e.cell / this.state.width) | 0) + 0.5);
          this.burst((e.cell % this.state.width) + 0.5, ((e.cell / this.state.width) | 0) + 0.5, 12, [PAL.stoneLight, PAL.stoneDark, PAL.trunk, PAL.ground], now, 2.6, 1);
          // It comes down in a rolling cloud of dust.
          this.fx.push({ kind: 'dust', x: (e.cell % this.state.width) + 0.5, y: ((e.cell / this.state.width) | 0) + 0.6, start: now, life: e.kind === Kind.House ? 700 : 1000, color: PAL.stoneLight, color2: PAL.ground, seed: e.cell });
          if (e.kind !== Kind.House) this.shake(now, 1, 120, (e.cell % this.state.width) + 0.5, ((e.cell / this.state.width) | 0) + 0.5);
          break;
        case 'clear':
          this.paintTownAround(e.cell);
          break;
        case 'shot': {
          const style = e.style ?? 'bolt';
          // A shell whose damage waits for its landing flies exactly that many ticks, at the
          // current game speed, so the explosion (sent when it lands) meets it on arrival.
          this.shots.push({ start: now, style, x0: e.x0, y0: e.y0, x1: e.x1, y1: e.y1, ms: e.ticks ? e.ticks * this.tickMs : undefined });
          this.recoil(e.x0, e.y0, e.x1, e.y1, e.owner, now);
          if (!e.ticks && (style === 'cannon' || style === 'rock' || style === 'magic' || style === 'flak')) landing.set(`${e.x1.toFixed(2)},${e.y1.toFixed(2)}`, SHOT_MS[style]);
          if (style === 'meteor') {
            const delay = e.ticks ? e.ticks * this.tickMs : SHOT_MS.meteor;
            this.burst(e.x1, e.y1, 26, [PAL.fire, PAL.fireLight, '#ffffff', PAL.rockMid], now + delay, 3.6, -0.4);
            this.shake(now + delay, 2, 380, e.x1, e.y1);
            this.scorches.push({ x: e.x1, y: e.y1, r: 2, start: now + delay, seed: Math.floor(now) % 997 });
          }
          if (style !== 'ion' && style !== 'meteor') this.muzzles.push({ x: e.x0, y: e.y0, start: now, style, dx: e.x1 - e.x0, dy: e.y1 - e.y0 });
          if (style === 'cannon' || style === 'mortar' || style === 'rock') {
            // A heavy gun: a gout of smoke rolls off the muzzle, and the ground thumps.
            this.burst(e.x0, e.y0 - 0.4, style === 'rock' ? 3 : 7, [PAL.stoneLight, PAL.paper, PAL.stoneDark], now, 0.9, -0.5);
            if (style === 'mortar') this.shake(now, 1, 90, e.x0, e.y0);
          } else if (style === 'missile' || style === 'rocket' || style === 'sam') {
            this.burst(e.x0, e.y0 - 0.2, 6, [PAL.stoneLight, PAL.paper, PAL.fireLight], now, 1.1, -0.2);
          } else if (style === 'ion') {
            // The orbital strike lands: a spray of light, a scorched crater, and the ground shakes.
            const delay = e.ticks ? e.ticks * this.tickMs : SHOT_MS.ion;
            this.burst(e.x1, e.y1, 36, [PAL.science, PAL.scienceLight, '#ffffff', PAL.ice], now + delay * 0.6, 4.2, -0.3);
            this.burst(e.x1, e.y1, 14, [PAL.rockMid, PAL.rockDark, PAL.stoneLight], now + delay * 0.6, 3, 1.4);
            this.shake(now + delay * 0.6, 2, 420, e.x1, e.y1);
            this.scorches.push({ x: e.x1, y: e.y1, r: 2.4, start: now + delay * 0.6, seed: Math.floor(now) % 997 });
          } else if (style === 'laser' || style === 'tesla') {
            this.burst(e.x0, e.y0 - 0.5, 5, [PAL.science, PAL.scienceLight, '#ffffff'], now, 1.2, -0.6);
          }
          if (style === 'rail') this.burst(e.x0, e.y0 - 0.3, 6, [PAL.science, PAL.scienceLight, '#ffffff'], now, 1.6, 0);
          if (style === 'sniper') this.burst(e.x1, e.y1, 3, [PAL.paper, PAL.bad], now, 1.4, 1);
          if (style === 'lightning') this.burst(e.x1, e.y1, 4, [PAL.spark, '#ffffff'], now, 2, 0);
          break;
        }
        case 'blast': {
          const delay = landing.get(`${e.x.toFixed(2)},${e.y.toFixed(2)}`) ?? 0;
          this.effects.push({ kind: 'blast', style: e.style, radius: e.radius, start: now + delay, cell: -1, x: e.x, y: e.y });
          // Explosions leave a scorch mark on the ground that fades slowly.
          if (e.style === 'cannon' || e.style === 'meteor' || e.style === 'nuke' || e.style === 'napalm') {
            this.scorches.push({ x: e.x, y: e.y, r: Math.min(4, e.radius * (e.style === 'nuke' ? 1 : 0.75)), start: now + delay, seed: Math.floor(now) % 997 });
            if (this.scorches.length > 80) this.scorches.splice(0, this.scorches.length - 80);
          }
          if (e.style === 'quake') this.shake(now, 2, 600, e.x, e.y);
          if (e.style === 'meteor') {
            this.burst(e.x, e.y, 18, [PAL.fire, PAL.fireLight, PAL.rockMid, PAL.rockDark, '#ffffff'], now, 4, 1.6);
            this.shake(now, 2, 220, e.x, e.y);
          }
          if (e.style === 'cannon') {
            this.burst(e.x, e.y, 14, [PAL.fire, PAL.fireLight, PAL.rockMid, PAL.rockDark], now + delay, 3.2, 1.4);
            this.shake(now + delay, e.radius >= 1.5 ? 2 : 1, 180, e.x, e.y);
          } else if (e.style === 'heal') {
            this.burst(e.x, e.y, 4, [PAL.holy, PAL.holyLight], now, 0.8, -0.6);
          } else if (e.style === 'magic') {
            this.burst(e.x, e.y, 10, [PAL.void, '#ffd6ff', PAL.voidDark], now + delay, 2, -0.3);
          } else if (e.style === 'hex') {
            this.burst(e.x, e.y, 10, [PAL.holy, PAL.holyLight, PAL.void], now, 1.4, -0.8);
          } else if (e.style === 'nuke') {
            this.burst(e.x, e.y, 60, [PAL.fireLight, PAL.fire, '#ffffff', PAL.rockMid, PAL.rockDark], now, 7, 0.6);
            this.shake(now, 3, 1100, e.x, e.y, true);
            const sx = this.wx(e.x) * TILE * this.zoom - this.originX();
            const sy = this.wy(e.y) * TILE * this.zoom - this.originY();
            const margin = this.canvas.width * 0.5;
            if (sx > -margin && sy > -margin && sx < this.canvas.width + margin && sy < this.canvas.height + margin) {
              this.whiteStart = now;
              this.whiteUntil = now + 650;
            }
          }
          break;
        }
        case 'eruption': {
          // A fallen Titan's volcano blows: a fountain of lava and rock, a ring of fire racing
          // out across the ground, and a column of ash.
          this.burst(e.x, e.y - 0.4, 50, [PAL.fire, PAL.fireLight, '#ffffff', PAL.bad, PAL.rockDark], now, 6, 1.4);
          this.burst(e.x, e.y - 0.8, 30, [PAL.rockMid, PAL.rockDark, PAL.ink, PAL.stoneLight], now + 120, 2.2, -1.2);
          this.effects.push({ kind: 'blast', style: 'napalm', radius: e.radius, start: now, cell: -1, x: e.x, y: e.y });
          this.effects.push({ kind: 'blast', style: 'meteor', radius: e.radius * 0.8, start: now + 80, cell: -1, x: e.x, y: e.y });
          this.effects.push({ kind: 'blast', style: 'terrain', radius: e.radius * 1.2, start: now + 160, cell: -1, x: e.x, y: e.y });
          this.scorches.push({ x: e.x, y: e.y, r: Math.min(4, e.radius), start: now, seed: Math.floor(now) % 997 });
          this.shake(now, 3, 900, e.x, e.y, true);
          break;
        }
        case 'landmark': {
          // Found: the landmark is gone from the ground, with a burst of light (or of gold).
          this.paintTerrain(e.cell);
          const lx = (e.cell % this.state.width) + 0.5;
          const ly = ((e.cell / this.state.width) | 0) + 0.5;
          const ruins = e.feature === 1;
          this.burst(lx, ly, 18, ruins ? [PAL.void, PAL.holyLight, PAL.paper] : [PAL.gold, PAL.goldDark, PAL.paper], now, 2.6, -0.6);
          this.float({ x: lx, y: ly - 0.6, text: ruins ? 'DISCOVERY!' : `+${e.gold}`, color: ruins ? PAL.holyLight : PAL.gold, start: now, life: 1600 });
          break;
        }
        case 'campDestroyed': {
          // The stockade comes down: logs and embers fly, smoke rolls up, the ground shakes.
          this.burst(e.x, e.y, 26, ['#c08a50', '#8a5a2c', '#5a3818', PAL.paper], now, 3.2, 0.8);
          this.burst(e.x, e.y - 0.3, 18, [PAL.fire, PAL.fireLight, '#ffffff'], now + 60, 2.6, -0.5);
          this.burst(e.x, e.y - 0.5, 12, [PAL.ink, PAL.rockDark, PAL.stoneLight], now + 200, 1, -0.9);
          this.fx.push({ kind: 'dust', x: e.x, y: e.y + 0.5, start: now, life: 1100, color: PAL.stoneLight, color2: PAL.ground, seed: e.camp * 7 + 3 });
          this.effects.push({ kind: 'blast', style: 'fire', radius: 1.6, start: now, cell: -1, x: e.x, y: e.y });
          this.shake(now, 2, 320, e.x, e.y);
          if (e.owner === this.player) {
            const colours = [PAL.gold, PAL.fireLight, PAL.holy, '#ffffff'];
            for (let i = 0; i < 4; i++) {
              this.fx.push({ kind: 'firework', x: e.x + (i - 1.5) * 0.9, y: e.y, start: now + 250 + i * 260, life: 1600, color: colours[i], color2: '#ffffff', seed: i * 29 + e.camp });
            }
          }
          break;
        }
        case 'champion': {
          // A champion takes its post: a column of gold light where it stands.
          this.burst(e.x, e.y, 20, [PAL.gold, PAL.goldDark, '#ffffff', PAL.holyLight], now, 2.4, -1);
          this.fx.push({ kind: 'pop', x: e.x, y: e.y, start: now, life: 700, color: PAL.gold, color2: '#ffffff', seed: e.unitType });
          this.effects.push({ kind: 'blast', style: 'heal', radius: 1.4, start: now, cell: -1, x: e.x, y: e.y });
          break;
        }
        case 'terrain':
          this.paintTerrainAround(e.cell);
          break;
        case 'launch': {
          // Smoke billows from the silo as the warhead leaves.
          const strike = this.state.strikes[this.state.strikes.length - 1];
          if (strike) this.burst(strike.x0, strike.y0, e.nuke ? 24 : 12, [PAL.stoneLight, PAL.paper, PAL.fireLight], now, e.nuke ? 2.4 : 1.6, -0.4);
          break;
        }
        case 'rise':
          // The ground splits and the dead claw out: clods of earth and a puff of grave dust.
          this.burst(e.x, e.y + 0.3, 10, [PAL.groundDark, PAL.trunk, PAL.ground, '#5d6b4a'], now, 2, 1.2);
          effect('puff', -1, e.x, e.y + 0.2);
          break;
        case 'teleport':
          // Gone in a flash of violet light, and back in another far away.
          this.burst(e.x0, e.y0, 8, [PAL.void, PAL.science, '#ffffff'], now, 1.8, -0.4);
          this.burst(e.x1, e.y1, 8, [PAL.void, PAL.science, '#ffffff'], now + 80, 1.8, -0.4);
          this.effects.push({ kind: 'blast', style: 'magic', radius: 0.8, start: now, cell: -1, x: e.x0, y: e.y0 });
          this.effects.push({ kind: 'blast', style: 'magic', radius: 0.8, start: now + 80, cell: -1, x: e.x1, y: e.y1 });
          break;
        case 'mend':
          this.float({ x: e.x, y: e.y - 0.7, text: `+${Math.round(e.amount)}`, color: PAL.holy, start: now, life: 800 });
          this.burst(e.x, e.y, 6, [PAL.holy, PAL.holyLight], now, 1, -0.8);
          break;
        case 'charm':
          this.float({ x: e.x, y: e.y - 0.7, text: 'BEWITCHED!', color: PAL.holy, start: now, life: 1100 });
          break;
        case 'thorns': {
          // Cut on a Thorn Wall: a spray of red.
          this.burst(e.x, e.y, 4, [PAL.fire, PAL.fireLight, '#b03030'], now, 1.2, 0.5);
          break;
        }
        case 'loot': {
          // A hound sacked a house: a shower of coins and the gold it took.
          this.burst(e.x, e.y, 8, [PAL.gold, PAL.goldDark, PAL.gold], now, 1.6, 0.8);
          this.float({ x: e.x, y: e.y - 0.6, text: `+${e.gold}`, color: PAL.gold, start: now, life: 900 });
          break;
        }
        case 'unitDied': {
          effect('puff', -1, e.x, e.y);
          const team = e.owner > 0 ? COLONY[(e.owner - 1) % COLONY.length] : HORDE;
          this.burst(e.x, e.y, 10, [team.main, team.dark, team.light, PAL.paper], now, 2.2, 1);
          if (MACHINES.includes(e.unitType)) {
            // A machine goes up in a fireball and a pall of smoke.
            this.burst(e.x, e.y - 0.2, 14, [PAL.fire, PAL.fireLight, '#ffffff'], now, 2.8, 0.4);
            this.burst(e.x, e.y - 0.3, 8, [PAL.ink, PAL.rockDark, PAL.stoneLight], now + 120, 0.8, -0.8);
            effect('puff', -1, e.x, e.y - 0.2);
          } else if (HEAVY_GAIT.includes(e.unitType) || e.unitType === UnitType.Titan) {
            // A giant falls with a thud and a ring of dust.
            this.fx.push({ kind: 'dust', x: e.x, y: e.y, start: now, life: 900, color: PAL.stoneLight, color2: PAL.ground, seed: e.x * 7 + e.y });
            this.shake(now, 1, 160, e.x, e.y);
          } else {
            // Its spirit drifts up and away.
            this.fx.push({ kind: 'soul', x: e.x, y: e.y, start: now + 120, life: 1100, color: team.light, color2: PAL.paper, seed: Math.floor(e.x * 13 + e.y * 7) });
          }
          break;
        }
        case 'order': {
          // A rival marching to war with its whole army raises war banners over its tower.
          const c = this.state.colonies[e.owner - 1];
          if (e.target > 0 && c && c.campaign === 2 && c.campaignTarget === e.target) {
            const tx = (c.tower % this.state.width) + 1;
            const ty = ((c.tower / this.state.width) | 0) + 1;
            const team = COLONY[(e.owner - 1) % COLONY.length];
            for (let i = 0; i < 3; i++) {
              this.fx.push({ kind: 'banner', x: tx + (i - 1) * 1.3, y: ty + (i === 1 ? -0.4 : 0.2), start: now + i * 150, life: 6000, color: team.main, color2: team.light, seed: i * 17 + e.owner });
            }
          }
          break;
        }
        case 'age':
          if (e.owner === this.player) {
            // A new age: fireworks over the Center Tower.
            const tower = this.state.colonies[e.owner - 1].tower;
            const tx = (tower % this.state.width) + 1;
            const ty = ((tower / this.state.width) | 0) + 1;
            const colours = [PAL.gold, PAL.science, PAL.bad, PAL.holy, PAL.void, PAL.fireLight];
            for (let i = 0; i < 7; i++) {
              this.fx.push({ kind: 'firework', x: tx + (Math.random() - 0.5) * 3, y: ty, start: now + i * 320, life: 1700, color: colours[i % colours.length], color2: '#ffffff', seed: i * 31 + Math.floor(now) });
            }
          }
          break;
        case 'strike': {
          const seen = this.seen.get(e.id);
          if (seen) {
            seen.lungeStart = now;
            seen.lungeX = e.tx - e.x;
            seen.lungeY = e.ty - e.y;
            seen.lungeK = 0.3;
          }
          this.effects.push({ kind: 'slash', heavy: e.heavy, start: now, cell: -1, x: e.tx, y: e.ty });
          this.burst(e.tx, e.ty, e.heavy ? 8 : 3, [PAL.paper, PAL.spark], now, e.heavy ? 2.5 : 1.6, 1);

          break;
        }
        case 'defeat':
          // A whole colony just turned to rubble: repaint the town layer.
          this.damaged.clear();
          this.building.clear();
          for (let c = 0; c < this.state.kind.length; c++) this.paintTown(c);
          break;
      }
    }
    if (this.effects.length > 800) this.effects.splice(0, this.effects.length - 800);
    if (this.shots.length > 200) this.shots.splice(0, this.shots.length - 200);
    if (this.muzzles.length > 200) this.muzzles.splice(0, this.muzzles.length - 200);
    if (this.particles.length > 1500) this.particles.splice(0, this.particles.length - 1500);
  }

  // ---------- camera ----------

  private originX(): number {
    return Math.round(this.cx * this.zoom - this.canvas.width / 2);
  }

  private originY(): number {
    return Math.round(this.cy * this.zoom - this.canvas.height / 2);
  }

  private clampCamera(): void {
    const w = this.state.width * TILE;
    const h = this.state.height * TILE;
    if (this.state.wrap) {
      this.cx = ((this.cx % w) + w) % w;
      this.cy = ((this.cy % h) + h) % h;
    } else {
      this.cx = Math.max(0, Math.min(w, this.cx));
      this.cy = Math.max(0, Math.min(h, this.cy));
    }
  }

  /**
   * The furthest out the camera may zoom. On a looping map the view never shows more than one
   * whole map, so nothing would need drawing twice.
   */
  private minZoom(): number {
    if (!this.state?.wrap) return 1;
    return Math.max(1, Math.ceil(Math.max(this.canvas.width / (this.state.width * TILE), this.canvas.height / (this.state.height * TILE))));
  }

  /** The copy of a world x (in cells) nearest the camera. */
  private wx(x: number): number {
    return this.state.wrap ? this.camX + deltaX(this.state, this.camX, x) : x;
  }

  private wy(y: number): number {
    return this.state.wrap ? this.camY + deltaY(this.state, this.camY, y) : y;
  }

  /** Pan by a number of device pixels. */
  pan(dx: number, dy: number): void {
    this.cx -= dx / this.zoom;
    this.cy -= dy / this.zoom;
    this.clampCamera();
  }

  /** Zoom one step in or out, keeping the world point under (mx, my) in place. */
  zoomAt(mx: number, my: number, direction: number): void {
    const next = Math.max(this.minZoom(), Math.min(MAX_ZOOM, this.zoom + direction));
    if (next === this.zoom) return;
    const wx = (mx + this.originX()) / this.zoom;
    const wy = (my + this.originY()) / this.zoom;
    this.zoom = next;
    this.cx = wx - (mx - this.canvas.width / 2) / next;
    this.cy = wy - (my - this.canvas.height / 2) / next;
    this.clampCamera();
  }

  /** Cell under a point given in device pixels, or -1. */
  cellAt(mx: number, my: number): number {
    let x = Math.floor((mx + this.originX()) / this.zoom / TILE);
    let y = Math.floor((my + this.originY()) / this.zoom / TILE);
    const w = this.state.width;
    const h = this.state.height;
    if (this.state.wrap) {
      x = ((x % w) + w) % w;
      y = ((y % h) + h) % h;
    } else if (x < 0 || y < 0 || x >= w || y >= h) return -1;
    return y * w + x;
  }

  // ---------- frame ----------

  private blit(layer: HTMLCanvasElement, ox: number, oy: number): void {
    const z = this.zoom;
    const sx0 = Math.max(0, Math.floor(ox / z));
    const sy0 = Math.max(0, Math.floor(oy / z));
    const sx1 = Math.min(layer.width, Math.ceil((ox + this.canvas.width) / z));
    const sy1 = Math.min(layer.height, Math.ceil((oy + this.canvas.height) / z));
    if (sx1 <= sx0 || sy1 <= sy0) return;
    this.ctx.drawImage(layer, sx0, sy0, sx1 - sx0, sy1 - sy0, sx0 * z - ox, sy0 * z - oy, (sx1 - sx0) * z, (sy1 - sy0) * z);
  }

  /** Barbarian camps: stockade, campfire and smoke, a banner for each tier, and the health left. */
  private drawCamps(now: number, size: number, ox: number, oy: number, onScreen: (x: number, y: number) => boolean, hoverCamp = -1): void {
    const s = this.state;
    if (s.camps.length === 0) return;
    const g = this.ctx;
    const z = this.zoom;
    const w = s.width;
    const ap = size / TILE;
    const me = s.colonies[this.player - 1];
    s.camps.forEach((camp, i) => {
      const x = Math.round((this.wx((camp.cell % w) + 0.5) - 0.5) * size - ox);
      const y = Math.round((this.wy(((camp.cell / w) | 0) + 0.5) - 0.5) * size - oy);
      if (!onScreen(x, y) && !onScreen(x + size, y + size)) return;
      if (!camp.alive) {
        // Charred stakes and ash, until a city grows over the spot.
        if (s.owner[camp.cell] === 0) g.drawImage(this.sprites.campRuin, x, y, 2 * size, 2 * size);
        return;
      }
      // The camp the player's army is sent against: a ring of gold round it.
      if (me && me.campOrder === i + 1) this.ring(x + size, y + size, size * (1.9 + 0.12 * Math.sin(now / 200)), z, PAL.gold, 0.7);
      g.fillStyle = 'rgba(18, 19, 31, 0.3)';
      g.fillRect(x + ap, y + 2 * size - ap, 2 * size - ap, ap);
      g.drawImage(this.sprites.camp, x, y, 2 * size, 2 * size);
      // The campfire flickers and smokes.
      const flick = Math.floor(now / 110 + i * 3) % 3;
      g.fillStyle = flick === 0 ? PAL.fireLight : flick === 1 ? '#ffffff' : PAL.fire;
      g.fillRect(Math.round(x + (11 + (flick % 2)) * ap), Math.round(y + (7 + (flick === 2 ? 1 : 0)) * ap), Math.ceil(ap), Math.ceil(ap));
      for (let k = 0; k < 3; k++) {
        const p = (now / 2200 + k / 3 + i * 0.37) % 1;
        g.globalAlpha = 0.45 * (1 - p);
        g.fillStyle = '#d8d4cc';
        const puff = Math.ceil(ap * (1 + p));
        g.fillRect(Math.round(x + 12 * ap + Math.sin(now / 500 + k * 2) * ap * 1.5), Math.round(y + 7 * ap - p * size * 1.6), puff, puff);
      }
      g.globalAlpha = 1;
      // One war banner for each tier, flapping on poles above the stakes.
      const poles = [7, 1, 13];
      for (let b = 0; b < camp.tier; b++) {
        const px = Math.round(x + poles[b] * ap);
        g.fillStyle = PAL.ink;
        g.fillRect(px, y - ap, Math.ceil(ap), 5 * ap);
        const flap = Math.floor(now / 180 + b * 2 + i) % 2;
        g.fillStyle = BARBARIAN.main;
        g.fillRect(px + Math.ceil(ap), y - ap, 3 * ap, 2 * ap);
        g.fillStyle = BARBARIAN.dark;
        g.fillRect(px + Math.ceil(ap) + 2 * ap, y - ap + (flap ? ap : 0), ap, ap);
        g.fillStyle = '#ece4cc';
        g.fillRect(px + Math.ceil(ap) + ap, y, ap, ap);
      }
      // Struck: splinters fly.
      const last = this.campHp[i] ?? camp.hp;
      if (camp.hp < last - 0.5) {
        const [cx, cy] = campCentre(s, camp);
        if ((now | 0) % 3 === 0 || last - camp.hp > 20) this.burst(cx + (Math.random() - 0.5) * 1.6, cy + 0.6, 3, ['#c08a50', '#8a5a2c', PAL.paper], now, 1.4, 0.8);
      }
      this.campHp[i] = camp.hp;
      if (camp.hp < camp.maxHp - 0.5) this.bar(x + 2 * ap, y - 3 * ap, 2 * size - 4 * ap, camp.hp / camp.maxHp, PAL.bad);
      if (hoverCamp === i) this.attackMark(now, x, y, size);
    });
  }

  /**
   * Over something a click attacks (a camp, a rival's tower), 2x2 squares from (x, y): blocky
   * target brackets at its corners, pulsing in and out, and crossed swords bobbing above it.
   */
  private attackMark(now: number, x: number, y: number, size: number): void {
    const g = this.ctx;
    const ap = size / TILE;
    const pad = Math.round((2 + Math.floor(now / 160) % 2) * ap);
    const left = x - pad;
    const top = y - pad;
    const right = x + 2 * size + pad;
    const bottom = y + 2 * size + pad;
    const arm = Math.round(4 * ap);
    const thick = Math.max(1, Math.round(ap));
    const corner = (cx: number, cy: number, dx: number, dy: number, colour: string, grow: number): void => {
      g.fillStyle = colour;
      const hx = dx > 0 ? cx - grow : cx - arm + 1 - grow;
      const vy = dy > 0 ? cy - grow : cy - arm + 1 - grow;
      g.fillRect(hx, cy - grow, arm + 2 * grow, thick + 2 * grow);
      g.fillRect(cx - grow, vy, thick + 2 * grow, arm + 2 * grow);
    };
    for (const [colour, grow] of [[PAL.ink, thick], ['#ffffff', 0]] as Array<[string, number]>) {
      corner(left, top, 1, 1, colour, grow);
      corner(right - thick, top, -1, 1, colour, grow);
      corner(left, bottom - thick, 1, -1, colour, grow);
      corner(right - thick, bottom - thick, -1, -1, colour, grow);
    }
    // Crossed swords, 7x7 art pixels.
    const swords = ['1000001', '0100010', '0010100', '0001000', '0010100', '1100011', '1100011'];
    const sx = Math.round(x + size - 3.5 * ap);
    const sy = Math.round(y - 11 * ap + (Math.floor(now / 300) % 2) * ap);
    for (const [colour, grow] of [[PAL.ink, 1], ['#ffffff', 0]] as Array<[string, number]>) {
      g.fillStyle = colour;
      swords.forEach((row, ry) => {
        for (let rx = 0; rx < 7; rx++) if (row[rx] === '1') g.fillRect(Math.round(sx + rx * ap) - grow * thick, Math.round(sy + ry * ap) - grow * thick, Math.ceil(ap) + 2 * grow * thick, Math.ceil(ap) + 2 * grow * thick);
      });
    }
  }

  /**
   * Corner brackets round one square, pulsing in and out: what a click on a landmark picks.
   * With a flag, a pennant in that colour flies over it too (the one your troops are hauling).
   */
  private pickMark(now: number, x: number, y: number, size: number, colour: string, flag: boolean): void {
    const g = this.ctx;
    const ap = size / TILE;
    const pad = Math.round((1 + (Math.floor(now / 200) % 2)) * ap);
    const left = Math.round(x - pad);
    const top = Math.round(y - pad);
    const right = Math.round(x + size + pad);
    const bottom = Math.round(y + size + pad);
    const arm = Math.max(2, Math.round(3 * ap));
    const thick = Math.max(1, Math.round(ap));
    for (const [c, grow] of [[PAL.ink, thick], [colour, 0]] as Array<[string, number]>) {
      g.fillStyle = c;
      for (const [cx, cy, dx, dy] of [[left, top, 1, 1], [right - thick, top, -1, 1], [left, bottom - thick, 1, -1], [right - thick, bottom - thick, -1, -1]]) {
        g.fillRect((dx > 0 ? cx : cx - arm + thick) - grow, cy - grow, arm + 2 * grow, thick + 2 * grow);
        g.fillRect(cx - grow, (dy > 0 ? cy : cy - arm + thick) - grow, thick + 2 * grow, arm + 2 * grow);
      }
    }
    if (!flag) return;
    // A pole and a waving pennant above the load.
    const px = Math.round(x + size * 0.5);
    const py = Math.round(y - size * 0.55);
    g.fillStyle = PAL.ink;
    g.fillRect(px - thick, py - thick, thick * 3, Math.round(size * 0.6) + thick);
    g.fillStyle = '#e8dcc0';
    g.fillRect(px, py, thick, Math.round(size * 0.6));
    const wave = Math.floor(now / 250) % 2;
    g.fillStyle = PAL.ink;
    g.fillRect(px + thick - thick, py - thick, Math.round(4 * ap) + 2 * thick, Math.round(3 * ap) + 2 * thick);
    g.fillStyle = colour;
    g.fillRect(px + thick, py, Math.round(4 * ap), Math.round(2 * ap));
    g.fillRect(px + thick, py + Math.round(2 * ap), Math.round((3 - wave) * ap), Math.round(ap));
  }

  /** A small two-colour bar: `share` of it filled. */
  private bar(x: number, y: number, width: number, share: number, color: string): void {
    const g = this.ctx;
    const z = this.zoom;
    const t = Math.max(2, z);
    g.fillStyle = PAL.ink;
    g.fillRect(x - 1, y - 1, width + 2, t + 2);
    g.fillStyle = '#4a1f28';
    g.fillRect(x, y, width, t);
    g.fillStyle = color;
    g.fillRect(x, y, Math.max(0, Math.round(width * Math.min(1, share))), t);
  }

  /**
   * A health bar: a dark frame, the health left in green, gold or red (with a light top edge and
   * a darker bottom), a pale chunk showing what was just lost, and notches every quarter. Below a
   * quarter it blinks. Big bars (Center Towers) get a frame in the colony's colour.
   */
  private healthBar(now: number, x: number, y: number, width: number, share: number, trail: number, big: boolean, frame?: string): void {
    const g = this.ctx;
    const z = this.zoom;
    const h = Math.max(3, Math.round(z * (big ? 1.5 : 1)));
    x = Math.round(x);
    y = Math.round(y);
    width = Math.max(4, Math.round(width));
    const fill = Math.round(width * Math.min(1, Math.max(0, share)));
    const lost = Math.round(width * Math.min(1, Math.max(share, trail)));
    g.fillStyle = PAL.ink;
    g.fillRect(x - 1, y - 1, width + 2, h + 2);
    if (frame) {
      g.fillStyle = frame;
      g.fillRect(x - 1, y - 2, width + 2, 1);
    }
    g.fillStyle = '#2b1a26';
    g.fillRect(x, y, width, h);
    if (lost > fill) {
      g.fillStyle = '#fff0c8';
      g.fillRect(x + fill, y, lost - fill, h);
    }
    const blink = share < 0.25 && Math.floor(now / 220) % 2 === 0;
    const main = blink ? '#ffb4a8' : share > 0.6 ? PAL.good : share > 0.3 ? PAL.gold : PAL.bad;
    const dark = share > 0.6 ? '#3c9440' : share > 0.3 ? PAL.goldDark : '#a63434';
    g.fillStyle = dark;
    g.fillRect(x, y, fill, h);
    g.fillStyle = main;
    g.fillRect(x, y, fill, h - Math.max(1, Math.round(h / 3)));
    g.fillStyle = 'rgba(255, 255, 255, 0.5)';
    g.fillRect(x, y, Math.max(0, fill - 1), 1);
    g.fillStyle = 'rgba(18, 19, 31, 0.6)';
    for (let q = 1; q < 4; q++) g.fillRect(x + Math.round((width * q) / 4), y, 1, h);
  }

  /** A bouncing downward chevron: "this one". */
  private marker(now: number, x: number, y: number, color: string): void {
    const g = this.ctx;
    const z = this.zoom;
    const bob = Math.floor(now / 300) % 2 === 0 ? 0 : z;
    const u = Math.max(1, Math.round(z * 0.75));
    const my = y - 3 * z - bob;
    g.fillStyle = PAL.ink;
    g.fillRect(x - 4 * u, my - 4 * u, 8 * u, 3 * u);
    g.fillStyle = color;
    g.fillRect(x - 3 * u, my - 3 * u, 6 * u, u);
    g.fillRect(x - 2 * u, my - 2 * u, 4 * u, u);
    g.fillRect(x - u, my - u, 2 * u, u);
  }

  draw(now: number, view: ViewOptions): void {
    const g = this.ctx;
    const s = this.state;
    const t = this.tuning;
    const z = this.zoom;
    const size = TILE * z;
    const [shakeX, shakeY] = this.shakeOffset(now);
    // The tick clock: how far between two simulation ticks this frame is.
    if (s.tick !== this.tickSeen) {
      if (this.tickSeen >= 0 && s.tick === this.tickSeen + 1) this.tickMs = Math.min(400, Math.max(16, this.tickMs * 0.8 + (now - this.tickAt) * 0.2));
      this.tickSeen = s.tick;
      this.tickAt = now;
    }
    this.clampCamera();
    this.camX = this.cx / TILE;
    this.camY = this.cy / TILE;
    const ox = this.originX() + shakeX;
    const oy = this.originY() + shakeY;
    // On a looping map every cell is drawn at its copy nearest the camera.
    const cellX = (c: number) => (this.wx((c % s.width) + 0.5) - 0.5) * size - ox;
    const cellY = (c: number) => (this.wy(((c / s.width) | 0) + 0.5) - 0.5) * size - oy;
    const onScreen = (x: number, y: number) => x > -size * 2 && y > -size * 2 && x < this.canvas.width + size && y < this.canvas.height + size;

    g.imageSmoothingEnabled = false;
    g.fillStyle = PAL.night;
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (s.wrap) {
      // The map has no edge: lay it down again beside itself wherever the view needs it.
      const mw = s.width * size;
      const mh = s.height * size;
      for (let ky = -1; ky <= 1; ky++) {
        for (let kx = -1; kx <= 1; kx++) {
          this.blit(this.terrain[Math.floor(now / 700) % 2], ox + kx * mw, oy + ky * mh);
          this.blit(this.town, ox + kx * mw, oy + ky * mh);
        }
      }
    } else {
      // Beyond the coast the open sea goes on, darkening into the distance.
      const frame = Math.floor(now / 700) % 2;
      g.save();
      g.setTransform(z, 0, 0, z, -ox, -oy);
      g.fillStyle = this.seaPattern(frame);
      g.fillRect(ox / z, oy / z, this.canvas.width / z, this.canvas.height / z);
      g.restore();
      // Darker in blocky bands, every three squares further out.
      g.fillStyle = 'rgba(11, 12, 22, 0.11)';
      for (let band = 1; band <= 6; band++) {
        const grow = band * 3 * size;
        g.beginPath();
        g.rect(0, 0, this.canvas.width, this.canvas.height);
        g.rect(-ox - grow, -oy - grow, s.width * size + 2 * grow, s.height * size + 2 * grow);
        g.fill('evenodd');
      }
      this.blit(this.terrain[frame], ox, oy);
      this.blit(this.town, ox, oy);
    }

    // Waving flags on every standing tower.
    const wave = Math.floor(now / 350) % 2;
    for (const colony of s.colonies) {
      if (!colony.alive) continue;
      const colors = COLONY[(colony.id - 1) % COLONY.length];
      const tx = cellX(colony.tower);
      const ty = cellY(colony.tower);
      // The pole stands at sprite column 7; the flag flies to its right.
      g.fillStyle = colors.main;
      if (wave === 0) {
        g.fillRect(tx + 8 * z, ty, 4 * z, z);
        g.fillRect(tx + 8 * z, ty + z, 3 * z, z);
        g.fillRect(tx + 8 * z, ty + 2 * z, 2 * z, z);
      } else {
        g.fillRect(tx + 8 * z, ty, 3 * z, z);
        g.fillRect(tx + 8 * z, ty + z, 4 * z, z);
        g.fillRect(tx + 8 * z, ty + 2 * z, 3 * z, z);
      }
    }

    // Buildings still under construction: dimmed, with a progress bar (D9).
    for (const c of this.building) {
      if (s.owner[c] === 0 || s.tick >= s.readyTick[c]) {
        this.building.delete(c);
        // Finished: a ring of light and a few sparkles.
        if (s.owner[c] !== 0) this.fx.push({ kind: 'pop', x: (c % s.width) + 0.5, y: ((c / s.width) | 0) + 0.5, start: now, life: 520, color: PAL.gold, color2: '#ffffff', seed: c });
        continue;
      }
      const x = cellX(c);
      const y = cellY(c);
      if (!onScreen(x, y)) continue;
      g.fillStyle = 'rgba(18, 19, 31, 0.45)';
      g.fillRect(x, y, size, size);
      const buildTicks = Math.max(1, Math.round(buildSecondsFor(t, s.kind[c]) * t.tickRate * (s.colonies[s.owner[c] - 1]?.mods.buildTime ?? 1)));
      this.bar(x + z, y + size - 2 * z, size - 2 * z, 1 - (s.readyTick[c] - s.tick) / buildTicks, PAL.gold);
    }

    // D5: squares cut off from their tower are dormant, and drawn dimmed.
    if (s.colonies.some((c) => c.dormant.cells > 0)) {
      g.fillStyle = 'rgba(18, 19, 31, 0.55)';
      for (let c = 0; c < s.cutOff.length; c++) {
        if (!s.cutOff[c]) continue;
        const x = cellX(c);
        const y = cellY(c);
        if (onScreen(x, y)) g.fillRect(x, y, size, size);
      }
    }

    // Edge view: the squares that still have growth to give up.
    if (view.showEdge) {
      const edge = s.colonies[this.player - 1].edge;
      const line = Math.max(1, Math.floor(z / 2));
      for (const c of edge) {
        const x = cellX(c);
        const y = cellY(c);
        g.fillStyle = 'rgba(255, 205, 74, 0.35)';
        g.fillRect(x, y, size, size);
        g.fillStyle = PAL.gold;
        g.fillRect(x, y, size, line);
        g.fillRect(x, y + size - line, size, line);
        g.fillRect(x, y, line, size);
        g.fillRect(x + size - line, y, line, size);
      }
    }

    this.drawCamps(now, size, ox, oy, onScreen, view.hoverCamp ?? -1);
    // A rival's tower under the mouse: a click sends the army at it.
    const aimed = view.hoverTower ? s.colonies[view.hoverTower - 1] : null;
    if (aimed && aimed.alive) this.attackMark(now, cellX(aimed.tower), cellY(aimed.tower), size);
    this.drawScorches(now, size, ox, oy);
    this.drawFires(now, size, ox, oy);
    this.drawWaterLife(now, size, ox, oy);
    this.drawGlints(now, size, ox, oy);
    this.drawEffects(now, cellX, cellY, size, ox, oy);

    // Units: one small sprite each, mirrored to face the way they walk.
    // Loads being dragged lie under the units, so a crew fighting over one stays in view.
    this.drawLoads(now, size, ox, oy);
    this.drawUnits(now, size, ox, oy, onScreen);
    this.drawStuns(now, size, ox, oy);

    this.drawDisasters(now, size, ox, oy);
    this.drawBeams(now, size, ox, oy);
    this.drawStrikes(now, size, ox, oy);

    // Everything in flight.
    let keptShots = 0;
    for (const shot of this.shots) {
      const p = (now - shot.start) / (shot.ms ?? SHOT_MS[shot.style]);
      if (p >= 1) continue;
      this.shots[keptShots++] = shot;
      this.drawShot(shot, p, now, size, ox, oy);
    }
    this.shots.length = keptShots;
    this.drawMuzzles(now, size, ox, oy);

    this.drawIncome(now, size, ox, oy, onScreen);
    if (view.showIncome) this.drawIncomeView(size, ox, oy, onScreen);
    if (view.showRanges) {
      // The defence view: every tower's reach, faintly, so gaps in the cover stand out.
      for (const c of s.military) {
        const k = s.kind[c];
        if (s.owner[c] !== this.player || !isTower(k)) continue;
        // (As far as it really reaches now: a Radar's boost counts, and so does fog.)
        const range = reachAt(s, t, this.player, k, (c % s.width) + 0.5, ((c / s.width) | 0) + 0.5);
        if (range <= 0) continue;
        const x = this.wx((c % s.width) + 0.5) * size - ox;
        const y = this.wy(((c / s.width) | 0) + 0.5) * size - oy;
        if (x < -range * size || y < -range * size || x > this.canvas.width + range * size || y > this.canvas.height + range * size) continue;
        const support = k === Kind.Bell || k === Kind.Shrine || k === Kind.Hex || k === Kind.Radar || k === Kind.Factory || k === Kind.PowerPlant;
        this.ring(x, y, range * size, z + 2, PAL.ink, 0.5);
        this.ring(x, y, range * size, z, support ? PAL.holy : PAL.gold, 0.85);
      }
    }
    this.drawHarvest(now, size, ox, oy);
    this.drawParticles(now, size, ox, oy);
    this.drawFx(now, size, ox, oy);
    this.drawAmbient(now, size, ox, oy);
    this.drawCloudShadows(now, size, ox, oy);
    this.drawFlock(now, size, ox, oy);
    this.drawFog(now, size, ox, oy);
    this.drawLighting(now, size, ox, oy);
    this.drawFloaters(now, size, ox, oy);

    // Health bars over damaged squares.
    for (const c of this.damaged) {
      const k = s.kind[c];
      if (s.owner[c] === 0 || k === Kind.Tower) {
        this.damaged.delete(c);
        continue;
      }
      const full = maxHealthAt(s, t, c);
      if (s.hp[c] >= full && s.tick >= s.readyTick[c]) {
        this.damaged.delete(c);
        continue;
      }
      const x = cellX(c);
      const y = cellY(c);
      const share = Math.max(0, s.hp[c] / full);
      const trail = Math.max(share, (this.cellTrail.get(c) ?? share) - 0.01);
      this.cellTrail.set(c, trail);
      if (onScreen(x, y)) this.healthBar(now, x + z, y - z, size - 2 * z, share, trail, false);
    }
    for (const c of this.cellTrail.keys()) if (!this.damaged.has(c)) this.cellTrail.delete(c);
    for (const colony of s.colonies) {
      const full = towerMaxHealth(t, colony);
      if (!colony.alive || colony.towerHp >= full) continue;
      const share = Math.max(0, colony.towerHp / full);
      const key = -colony.id;
      const trail = Math.max(share, (this.cellTrail.get(key) ?? share) - 0.004);
      this.cellTrail.set(key, trail);
      this.healthBar(now, cellX(colony.tower) - z, cellY(colony.tower) + 2 * size + z, 2 * size + 2 * z, share, trail, true, COLONY[(colony.id - 1) % COLONY.length].main);
    }

    // Markers: home is always easy to find, and so is whoever you are attacking.
    const home = s.colonies[this.player - 1];
    if (home.alive) this.marker(now, cellX(home.tower) + size, cellY(home.tower), PAL.paper);
    const target = home.order > 0 ? s.colonies[home.order - 1] : null;
    if (target && target.alive) this.marker(now, cellX(target.tower) + size, cellY(target.tower), PAL.bad);

    this.drawVignette();
    if (now < this.whiteUntil) {
      g.globalAlpha = 0.85 * ((this.whiteUntil - now) / Math.max(1, this.whiteUntil - this.whiteStart));
      g.fillStyle = '#fffbe8';
      g.fillRect(0, 0, this.canvas.width, this.canvas.height);
      g.globalAlpha = 1;
    }
    this.drawAlarm(performance.now());
    this.drawLandmarks(now, size, ox, oy, view.hoverLandmark ?? -1);
    this.drawThreats(now, size, ox, oy);
    if (view.hover >= 0) this.drawCursor(now, view, cellX(view.hover), cellY(view.hover), size);
  }

  /**
   * Incoming attacks the player cannot see: an arrow at the edge of the screen, in the
   * attacker's colour, pointing at the middle of each army marching on the player, with its size.
   */
  private drawThreats(now: number, size: number, ox: number, oy: number): void {
    const s = this.state;
    const g = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const z = this.zoom;
    const u = Math.max(2, Math.round(z * 0.9));
    for (const colony of s.colonies) {
      if (!colony.alive || colony.order !== this.player) continue;
      let sx = 0;
      let sy = 0;
      let n = 0;
      for (const unit of s.units) {
        if (unit.owner !== colony.id) continue;
        sx += deltaX(s, this.camX, unit.x);
        sy += deltaY(s, this.camY, unit.y);
        n++;
      }
      if (n === 0) continue;
      const px = (this.camX + sx / n) * size - ox;
      const py = (this.camY + sy / n) * size - oy;
      // The open part of the screen, between the side panels, the clock and the building bar.
      const dpr = window.devicePixelRatio || 1;
      const left = Math.min(w * 0.3, 270 * dpr);
      const right = w - Math.min(w * 0.3, 270 * dpr);
      const top = Math.min(h * 0.2, 90 * dpr);
      const bottom = h - Math.min(h * 0.3, 190 * dpr);
      if (px > left && py > top && px < right && py < bottom) continue;
      // Where the line from the middle of that area to the army leaves it.
      const mx = (left + right) / 2;
      const my = (top + bottom) / 2;
      const dx = px - mx;
      const dy = py - my;
      const kx = dx > 0 ? (right - mx) / dx : dx < 0 ? (left - mx) / dx : Infinity;
      const ky = dy > 0 ? (bottom - my) / dy : dy < 0 ? (top - my) / dy : Infinity;
      const k = Math.min(kx, ky, 1);
      const ax = mx + dx * k;
      const ay = my + dy * k;
      const angle = Math.atan2(dy, dx);
      const team = COLONY[(colony.id - 1) % COLONY.length];
      const pulse = Math.floor(now / 250) % 2 === 0;
      // A pixel arrow: a chunky triangle of blocks pointing outward.
      g.save();
      g.translate(Math.round(ax), Math.round(ay));
      g.rotate(angle);
      g.fillStyle = PAL.ink;
      g.fillRect(-7 * u, -4 * u, 12 * u, 8 * u);
      g.fillStyle = pulse ? PAL.bad : team.main;
      for (let i = 0; i < 4; i++) g.fillRect((-5 + i * 2) * u, (-3 + i) * u, 2 * u, (6 - 2 * i) * u);
      g.restore();
      // The army's size, just inside the arrow.
      const label = String(n);
      const font = Math.max(10, 4 * u);
      this.text(label, Math.round(ax - Math.cos(angle) * 12 * u - (label.length * font) / 3), Math.round(ay - Math.sin(angle) * 12 * u), PAL.paper, font);
    }
  }

  /** A sparkle and a bobbing marker over each landmark still waiting to be claimed. */
  private drawLandmarks(now: number, size: number, ox: number, oy: number, hover = -1): void {
    const s = this.state;
    const g = this.ctx;
    const z = this.zoom;
    const w = s.width;
    // The one under the mouse: white brackets, over everything. (The one your troops are hauling
    // has its own marker, under the units: see drawLoads.)
    const mine = s.colonies[this.player - 1]?.haul ?? 0;
    const hx = hover >= 0 ? (hover % w) + 0.5 : NaN;
    const hy = hover >= 0 ? ((hover / w) | 0) + 0.5 : NaN;
    for (const load of s.loads) {
      const lx = this.wx(load.x) * size - ox - size / 2;
      const ly = this.wy(load.y) * size - oy - size / 2;
      if (load.id !== mine && Math.hypot(load.x - hx, load.y - hy) < 1.6) this.pickMark(now, lx, ly, size, '#ffffff', false);
    }
    if (hover >= 0 && s.feature[hover] !== 0) this.pickMark(now, this.wx(hover % w) * size - ox, this.wy((hover / w) | 0) * size - oy, size, '#ffffff', false);
    for (let c = 0; c < s.feature.length; c++) {
      const f = s.feature[c];
      if (f === 0) continue;
      const x = (this.wx((c % w) + 0.5)) * size - ox;
      const y = (this.wy(((c / w) | 0) + 0.5)) * size - oy;
      if (x < -size || y < -size || x > this.canvas.width + size || y > this.canvas.height + size) continue;
      const color = f === 1 ? PAL.void : PAL.gold;
      const phase = (now / 600 + c * 0.37) % 1;
      // A four-pointed twinkle that grows and fades above the landmark.
      const k = Math.sin(phase * Math.PI);
      const r = Math.max(1, Math.round(z * (1 + 1.5 * k)));
      const px = Math.round(x + size * 0.3);
      const py = Math.round(y - size * 0.55 - k * z * 2);
      g.globalAlpha = 0.35 + 0.65 * k;
      g.fillStyle = color;
      g.fillRect(px - Math.floor(z / 2), py - r, Math.max(1, z), r * 2);
      g.fillRect(px - r, py - Math.floor(z / 2), r * 2, Math.max(1, z));
      g.fillStyle = PAL.paper;
      g.fillRect(px - Math.floor(z / 2), py - Math.floor(z / 2), Math.max(1, z), Math.max(1, z));
      g.globalAlpha = 1;
    }
  }

  /** Landmarks being dragged home: the ruin or chest itself, jolting along, and a rope to each hauler. */
  private drawLoads(now: number, size: number, ox: number, oy: number): void {
    const s = this.state;
    const g = this.ctx;
    const z = this.zoom;
    // The one your troops are hauling: brackets and a little flag in your colour, under the units
    // so a fight over it stays in view.
    // (Any load a crew of yours is still on counts too, not just the one fresh hands are going to.)
    const mine = new Set<number>([s.colonies[this.player - 1]?.haul ?? 0]);
    if (s.loads.length > 0) for (const u of s.units) if (u.owner === this.player && u.drag) mine.add(u.drag);
    const team = COLONY[(this.player - 1) % COLONY.length];
    for (const load of s.loads) {
      if (mine.has(load.id)) this.pickMark(now, this.wx(load.x) * size - ox - size / 2, this.wy(load.y) * size - oy - size / 2, size, team.light, true);
    }
    for (const load of s.loads) {
      const lx = this.wx(load.x) * size - ox;
      const ly = this.wy(load.y) * size - oy;
      if (lx < -size * 3 || ly < -size * 3 || lx > this.canvas.width + size * 3 || ly > this.canvas.height + size * 3) continue;
      const jolt = load.owner > 0 && Math.floor(now / 260) % 2 === 0 ? z : 0;
      g.fillStyle = 'rgba(18, 19, 31, 0.3)';
      g.fillRect(Math.round(lx - size * 0.45), Math.round(ly + size * 0.35), Math.round(size * 0.9), z);
      g.drawImage(load.feature === 1 ? this.sprites.ruins : this.sprites.treasure, Math.round(lx - size / 2), Math.round(ly - size / 2) - jolt, size, size);
      // A braided rope from the side of the load to each hauler's hands: pulled straight while
      // it is on the move (the braid creeping towards the haulers), sagging when it is slack.
      for (const u of s.units) {
        // Only once it has reached the load and taken hold of the rope.
        if (u.drag !== load.id || u.hp <= 0 || Math.hypot(u.x - load.x, u.y - load.y) > 2.2) continue;
        const ux = this.wx(u.x) * size - ox;
        const uy = this.wy(u.y) * size - oy - size * 0.1;
        const ddx = ux - lx;
        const ddy = uy - ly;
        const len = Math.hypot(ddx, ddy);
        if (len < size * 0.5) continue;
        const nx = ddx / len;
        const ny = ddy / len;
        const ax = lx + nx * size * 0.42;
        const ay = ly + ny * size * 0.3 + size * 0.1 - jolt;
        const bx = ux - nx * size * 0.12;
        // A cord, thinner than an art pixel, so it reads as rope rather than a plank.
        const cord = Math.max(1, Math.round(z * 0.5));
        const steps = Math.max(2, Math.round(Math.hypot(bx - ax, uy - ay) / cord));
        const taut = Math.hypot(u.x - load.x, u.y - load.y) < 2 && load.owner === u.owner;
        const sag = taut ? 0 : 2.5 * z;
        const creep = taut ? Math.floor(now / 140) : 0;
        for (const pass of [0, 1]) {
          for (let k = 0; k <= steps; k++) {
            const q = k / steps;
            const px = Math.round(ax + (bx - ax) * q);
            const py = Math.round(ay + (uy - ay) * q + Math.sin(q * Math.PI) * sag);
            if (pass === 0) {
              g.fillStyle = 'rgba(18, 19, 31, 0.3)';
              g.fillRect(px, py + cord, cord, cord);
            } else {
              g.fillStyle = Math.floor((k - creep) / 3) % 2 === 0 ? '#e0c084' : '#a87a40';
              g.fillRect(px, py, cord, cord);
            }
          }
        }
      }
    }
  }

  /** The player's tower was just hit: flash the edges of the screen red for a moment. */
  flashAlarm(): void {
    this.alarmUntil = performance.now() + 450;
  }

  private drawAlarm(now: number): void {
    if (now >= this.alarmUntil) return;
    const g = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const band = Math.max(6, Math.round(Math.min(w, h) * 0.02));
    g.globalAlpha = 0.45 * ((this.alarmUntil - now) / 450);
    g.fillStyle = PAL.bad;
    g.fillRect(0, 0, w, band);
    g.fillRect(0, h - band, w, band);
    g.fillRect(0, 0, band, h);
    g.fillRect(w - band, 0, band, h);
    g.globalAlpha = 1;
  }

  /** The part of the map on screen, in cells: [left, top, right, bottom]. */
  viewRect(): [number, number, number, number] {
    const across = this.canvas.width / (this.zoom * TILE);
    const down = this.canvas.height / (this.zoom * TILE);
    const x = this.cx / TILE;
    const y = this.cy / TILE;
    return [x - across / 2, y - down / 2, x + across / 2, y + down / 2];
  }

  /** Centre the camera on a point given in cells. */
  lookAt(x: number, y: number): void {
    this.cx = x * TILE;
    this.cy = y * TILE;
    this.clampCamera();
  }

  /** A sprite with a soft drop shadow, kept inside its own square of the cached layer. */
  private stamp(g: CanvasRenderingContext2D, sprite: Sprite, x: number, y: number, clipX: number, clipY: number, clipSize: number): void {
    let shadow = this.shadows.get(sprite);
    if (!shadow) {
      shadow = silhouette(sprite, 'rgba(18, 19, 31, 0.32)');
      this.shadows.set(sprite, shadow);
    }
    g.save();
    g.beginPath();
    g.rect(clipX, clipY, clipSize, clipSize);
    g.clip();
    g.drawImage(shadow, x + 1, y + 1);
    g.restore();
    g.drawImage(sprite, x, y);
  }

  /** Throw a handful of pixels out from a point. */
  private burst(x: number, y: number, count: number, colors: string[], start: number, speed: number, fall: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.4 + Math.random() * 0.8);
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - speed * 0.4,
        fall: fall * 6,
        start: start + Math.random() * 40,
        life: 260 + Math.random() * 320,
        color: colors[i % colors.length],
        size: Math.random() < 0.3 ? 2 : 1,
      });
    }
  }

  /** A jolt of the camera, only for things the player can see. */
  private shake(now: number, strength: number, ms: number, x: number, y: number, major = false): void {
    const z = this.zoom;
    const sx = x * TILE * z - this.originX();
    const sy = y * TILE * z - this.originY();
    if (sx < 0 || sy < 0 || sx > this.canvas.width || sy > this.canvas.height) return;
    // Everyday jolts (shells landing, buildings falling) are rationed: one small bump a second
    // at most, so a battery of cannons does not turn into a constant earthquake. Only a nuke
    // shakes hard.
    if (!major) {
      if (now - this.lastBump < 900) return;
      this.lastBump = now;
      strength = Math.min(strength, 1);
      ms = Math.min(ms, 120);
    }
    this.shakeStart = now;
    this.shakeUntil = Math.max(this.shakeUntil, now + ms);
    // Never more than a few pixels, however close the zoom.
    this.shakeSize = Math.max(now < this.shakeUntil - ms ? this.shakeSize : 0, Math.min(3, strength * Math.max(1, z * 0.3)));
  }

  private shakeOffset(now: number): [number, number] {
    if (now >= this.shakeUntil) return [0, 0];
    // Fades out as it ends.
    const left = (this.shakeUntil - now) / Math.max(1, this.shakeUntil - this.shakeStart);
    const s = Math.round(this.shakeSize * left);
    return [Math.round((Math.random() * 2 - 1) * s), Math.round((Math.random() * 2 - 1) * s)];
  }

  private drawUnits(now: number, size: number, ox: number, oy: number, onScreen: (x: number, y: number) => boolean): void {
    const g = this.ctx;
    const s = this.state;
    const z = this.zoom;
    const alive = new Set<number>();
    // Aircraft are drawn last, so they always fly over the troops on the ground.
    const ground: Unit[] = [];
    const air: Unit[] = [];
    for (const u of s.units) (unitTuning(this.tuning, u.type).flies === true ? air : ground).push(u);
    for (const u of air.length > 0 ? ground.concat(air) : ground) {
      alive.add(u.id);
      let seen = this.seen.get(u.id);
      if (!seen) {
        seen = { x: u.x, y: u.y, hp: u.hp, flashUntil: 0, movedAt: 0, lungeStart: 0, lungeX: 0, lungeY: 0, trail: 1 };
        this.bornAt.set(u.id, now);
        this.seen.set(u.id, seen);
        // A new recruit arrives in a puff of its colony's colour.
        const team = u.owner > 0 ? COLONY[(u.owner - 1) % COLONY.length] : (u.camp ?? -1) >= 0 ? BARBARIAN : HORDE;
        this.burst(u.x, u.y, 6, [team.light, PAL.paper], now, 1.2, -0.4);
      }
      if (Math.abs(u.x - seen.x) + Math.abs(u.y - seen.y) > 1e-3) seen.movedAt = now;
      if (u.hp < seen.hp - 0.01) {
        const lost = seen.hp - u.hp;
        seen.flashUntil = now + 110;
        this.burst(u.x, u.y - 0.2, lost >= 15 ? 6 : 3, [PAL.bad, PAL.paper], now, 1.6, 1);
        if (lost >= 12) this.float({ x: u.x, y: u.y - 0.5, text: `-${Math.round(lost)}`, color: lost >= 30 ? PAL.fireLight : PAL.paper, start: now, life: 650 });
      }
      // Its heading, smoothed: a boat's wake trails straight out behind it, whichever way it sails.
      const mdx = u.x - seen.x;
      const mdy = u.y - seen.y;
      const moved = Math.hypot(mdx, mdy);
      if (moved > 1e-3 && moved < 2) {
        seen.hx = (seen.hx ?? 0) * 0.8 + (mdx / moved) * 0.2;
        seen.hy = (seen.hy ?? 0) * 0.8 + (mdy / moved) * 0.2;
      }
      seen.x = u.x;
      seen.y = u.y;
      seen.hp = u.hp;

      const barbarian = u.owner === 0 && (u.camp ?? -1) >= 0;
      const champion = u.home <= -2;
      const team = u.owner > 0 ? this.sprites.colonies[(u.owner - 1) % COLONY.length] : barbarian ? this.sprites.barbarians : this.sprites.horde;
      let facing = u.facing >= 0 ? 0 : 1;
      const walking = now - seen.movedAt < 160;
      const flying = unitTuning(this.tuning, u.type).flies === true;
      const naval = unitTuning(this.tuning, u.type).naval === true;
      // Hounds and knights run at a quicker gait; the heavies plod.
      const gait = u.type === UnitType.Hound || u.type === UnitType.Knight ? 85 : HEAVY_GAIT.includes(u.type) ? 210 : 130;
      const step = walking && !naval && (Math.floor(now / gait) + u.id) % 2 === 1;
      // Standing about, foot soldiers glance over their shoulder now and then.
      const idle = now - seen.movedAt > 1400 && now - seen.lungeStart > 1400;
      if (idle && !flying && LOOKERS.includes(u.type) && Math.floor((now + u.id * 731) / 1900) % 3 === 2) facing = 1 - facing;
      // A spearman who has thrown his spear is drawn without it.
      const look = u.type === UnitType.Spearman && u.spent && team.units[SPEARLESS] ? SPEARLESS : u.type;
      const sprite = (step ? team.unitsWalk : team.units)[look][facing];
      const giant = u.type === UnitType.Giant || u.type === UnitType.Brute;
      // Assassins: barely visible, to their enemies most of all.
      const sneaky = u.type === UnitType.Assassin ? (u.owner === this.player ? 0.7 : 0.45) : 1;
      const unitSize =
        sprite.width *
        z *
        (u.type === UnitType.Titan || u.type === UnitType.SkyFortress
          ? 2
          : u.type === UnitType.Dreadnought
            ? 1.7
            : u.type === UnitType.Dragon
            ? 1.8
            : giant || u.type === UnitType.Battleship
              ? 1.5
              : u.type === UnitType.Behemoth
                ? 1.15
                : u.type === UnitType.Frigate
                  ? 1.25
                  : u.type === UnitType.Tank
                    ? 1.2
                    : 1);
      // Aircraft fly high above their shadow.
      let lift = flying ? Math.round(size * 0.9 + Math.sin(now / 240 + u.id) * z) : 0;
      // Crossing a mountain (with Roads, or a mountain-walker): it bounds from crag to crag,
      // in whole art pixels, its shadow left on the rock below.
      const under = flying ? -1 : cellAt(s, Math.floor(u.x), Math.floor(u.y));
      const climbing = under >= 0 && s.terrain[under] === Terrain.Mountain;
      // A Warlord's leap: a high arc through the air.
      const leaping = (u.leapUntil ?? 0) > s.tick;
      if (leaping) lift = Math.round(Math.sin(Math.min(1, ((u.leapUntil ?? 0) - s.tick) / 8) * Math.PI) * size * 1.6);
      else if (climbing) {
        const arc = Math.abs(Math.sin(now / 160 + u.id * 1.7));
        lift = (2 + Math.round((arc * size * 0.6) / z)) * z;
      }
      // Lunge: a quick lean toward whatever it just struck.
      let lx = 0;
      let ly = 0;
      const lungeAge = now - seen.lungeStart;
      if (lungeAge < 170) {
        const k = Math.sin((lungeAge / 170) * Math.PI) * (seen.lungeK ?? 0.3);
        const len = Math.hypot(seen.lungeX, seen.lungeY) || 1;
        lx = (seen.lungeX / len) * k * size;
        ly = (seen.lungeY / len) * k * size;
      }
      // Hounds weave as they run; the dead shamble from side to side.
      if (walking && u.type === UnitType.Hound) lx += Math.round(Math.sin(now / 70 + u.id) * 0.14 * size);
      if (u.type === UnitType.Zombie || u.type === UnitType.Brute) lx += Math.round(Math.sin(now / 260 + u.id) * 0.07 * size);
      const cx = this.wx(u.x) * size - ox + lx;
      const feet = this.wy(u.y) * size - oy + ly + unitSize / 2 - (giant ? 2 * z : 0);
      const x = Math.round(cx - unitSize / 2);
      const y = Math.round(feet - unitSize);
      if (!onScreen(x, y)) continue;
      if (naval) {
        // On the water: a white wake trailing behind while it sails, and ripples when it rests.
        const line = Math.round(feet - z);
        if (walking) {
          // Straight out behind it, spreading into a V as it falls away.
          let hx = seen.hx ?? (facing === 0 ? 1 : -1);
          let hy = seen.hy ?? 0;
          const hl = Math.hypot(hx, hy) || 1;
          hx /= hl;
          hy /= hl;
          const sternX = cx - hx * unitSize * 0.4;
          const sternY = line - z - hy * unitSize * 0.25;
          for (let k = 0; k < 4; k++) {
            const p = ((now / 600 + k / 4 + u.id * 0.13) % 1);
            g.globalAlpha = 0.75 * (1 - p);
            g.fillStyle = k % 2 ? PAL.waterLight : '#ffffff';
            const back = p * unitSize * 0.7;
            const wide = (0.5 + p * 1.5) * z;
            const bx = sternX - hx * back;
            const by = sternY - hy * back;
            // The two arms of the V, either side of the line it sailed.
            g.fillRect(Math.round(bx - hy * wide), Math.round(by + hx * wide), z, z);
            g.fillRect(Math.round(bx + hy * wide), Math.round(by - hx * wide), z, z);
          }
        } else if (Math.floor(now / 700 + u.id) % 3 === 0) {
          g.globalAlpha = 0.45;
          g.fillStyle = PAL.waterLight;
          g.fillRect(Math.round(cx - unitSize * 0.6), line, z, z);
          g.fillRect(Math.round(cx + unitSize * 0.6 - z), line, z, z);
        }
        g.globalAlpha = 1;
      } else if (walking && !flying && !climbing && under >= 0) {
        // Dust kicked up at the heels: sand in the desert, powder in the snow, mud in the marsh.
        const biome = s.biome[under];
        const p = (now % (gait * 2)) / (gait * 2);
        const behind = facing === 0 ? -1 : 1;
        g.globalAlpha = 0.6 * (1 - p);
        g.fillStyle = biome === 1 ? '#ffffff' : biome === 2 ? '#f0d9a0' : biome === 3 ? '#6e5c3c' : '#d8c8a0';
        const puff = Math.max(1, Math.round(z * (0.6 + p)));
        g.fillRect(Math.round(cx + behind * (unitSize * 0.25 + p * 2 * z)), Math.round(feet - z - p * 2 * z), puff, puff);
        g.globalAlpha = 1;
      }
      // A knight's horse bounds at the gallop; an idle warrior hops, itching for a fight.
      let bob = walking && step && !climbing ? (u.type === UnitType.Knight ? 2 * z : z) : 0;
      if (idle && u.type === UnitType.Warrior && (now + u.id * 977) % 2600 < 160) bob = 2 * z;
      // Shields keep step without bouncing; hounds pounce about; monks hover in prayer; big
      // beasts and machines plod, each footfall heavy.
      if (u.type === UnitType.Shield) bob = 0;
      else if (u.type === UnitType.Hound || u.type === UnitType.BoarRider) bob = walking && step ? 2 * z : idle && (now + u.id * 541) % 1700 < 220 ? z : bob;
      else if (idle && u.type === UnitType.Monk) bob = Math.round((1 + Math.sin(now / 520 + u.id)) * 0.5) * z;
      else if (giant || u.type === UnitType.Elephant || u.type === UnitType.Golem || u.type === UnitType.Titan || u.type === UnitType.Bear || u.type === UnitType.Yeti) bob = walking && step ? 0 : walking ? z : 0;
      // An idle sniper or musketeer shoulders the gun now and then: a one-pixel shuffle.
      if (idle && (u.type === UnitType.Sniper || u.type === UnitType.Musketeer) && (now + u.id * 389) % 3100 < 200) bob = z;
      // Boats rock on the swell, a pixel up and down.
      if (naval) bob = (Math.floor(now / 520 + u.id * 0.7) % 2) * z;

      // A standard bearer's banner reaches the friends around it: show how far.
      if (u.type === UnitType.Bearer) {
        const aura = unitTuning(this.tuning, UnitType.Bearer).aura ?? 0;
        const pulse = 0.26 + 0.1 * Math.sin(now / 300 + u.id);
        this.ring(cx, feet - z, aura * size, z, COLONY[(u.owner - 1) % COLONY.length].light, pulse);
      }

      // Shadow on the ground (a boat's is its dark reflection in the water).
      g.fillStyle = naval ? 'rgba(18, 19, 31, 0.22)' : 'rgba(18, 19, 31, 0.32)';
      g.fillRect(Math.round(cx - unitSize * 0.35), Math.round(feet - z), Math.round(unitSize * 0.7), z * (giant || naval ? 2 : 1));
      // A champion stands in a slow-breathing ring of gold.
      if (champion) {
        const pulse = 0.25 + 0.15 * Math.sin(now / 420 + u.id);
        this.ring(cx, feet - z, unitSize * 0.55, z, PAL.gold, pulse);
      }

      g.globalAlpha = sneaky;
      const risen = u.owner === 0 && !barbarian ? Math.min(1, (now - (this.bornAt.get(u.id) ?? 0)) / 900) : 1;
      if (risen < 1) {
        // Only the part above the ground shows, climbing out.
        const show = Math.max(1, Math.round(sprite.height * risen));
        g.drawImage(sprite, 0, 0, sprite.width, show, x, y - bob + unitSize - (unitSize * show) / sprite.height, unitSize, (unitSize * show) / sprite.height);
      } else {
        // Champions wear an outline so they stand out from any crowd: their team's colour on
        // top, red below, with a brief glint now and then.
        const ring = champion ? team.unitsOutline[u.type]?.[step ? 1 : 0] : undefined;
        if (ring) {
          const px = unitSize / sprite.width;
          const glint = (now + u.id * 397) % 2600 < 140;
          g.drawImage((glint ? ring.shine : ring.plain)[facing], x - px, y - bob - lift - px, unitSize + 2 * px, unitSize + 2 * px);
        }
        g.drawImage(sprite, x, y - bob - lift, unitSize, unitSize);
      }
      g.globalAlpha = 1;
      if (u.type === UnitType.Gunship) {
        // Rotor: a blur that flickers between two lengths.
        const spin = Math.floor(now / 50) % 2;
        g.fillStyle = 'rgba(244, 236, 216, 0.75)';
        g.fillRect(Math.round(cx - unitSize * (spin ? 0.55 : 0.4)), Math.round(y - bob - lift - z), Math.round(unitSize * (spin ? 1.1 : 0.8)), z);
      }
      if (risen >= 1) this.unitFlair(u, now, cx, y - bob - lift, feet - lift, unitSize / sprite.width, sprite.height, facing === 0 ? 1 : -1, walking, step, idle);
      if (now < seen.flashUntil) {
        g.globalAlpha = 0.85;
        g.drawImage(team.unitsFlash[look][facing], x, y - bob - lift, unitSize, unitSize);
        g.globalAlpha = 1;
      }
      if (u.inspired) {
        // Under a banner: a small gold chevron floats over the head, glinting now and then.
        const p = Math.max(1, Math.round(unitSize / 12));
        const top = Math.round(y - bob - lift - 3 * p - (Math.floor(now / 400 + u.id) % 2) * p);
        const mid = Math.round(cx - p / 2);
        g.fillStyle = (now + u.id * 211) % 1800 < 120 ? '#ffffff' : PAL.gold;
        g.fillRect(mid - p, top + p, p, p);
        g.fillRect(mid, top, p, p);
        g.fillRect(mid + p, top + p, p, p);
      }
      if ((u.slowUntil ?? 0) > s.tick) {
        // Frost: an icy tint and a glint of ice.
        g.fillStyle = 'rgba(191, 233, 255, 0.45)';
        g.fillRect(x, y - bob, unitSize, unitSize);
        g.fillStyle = PAL.ice;
        g.fillRect(x + ((u.id * 3) % 4) * z, y - bob, z, z);
      }
      // A champion's crown glints now and then.
      if (champion && (now + u.id * 613) % 2400 < 140) {
        g.fillStyle = '#ffffff';
        g.fillRect(Math.round(cx - z), Math.round(y - bob - lift - z), z, z);
      }
      // Health, once it has been hurt.
      const full = barbarian ? guardMaxHp(this.tuning, s, u) : unitMaxHp(this.tuning, s.colonies[u.owner - 1], u.type);
      const share = Math.max(0, u.hp / full);
      seen.trail = Math.max(share, seen.trail - 0.012);
      if (u.hp < full - 0.01) {
        const w = Math.max(6, Math.round(unitSize * 0.9));
        this.healthBar(now, cx - w / 2, y - bob - lift - 3 * z, w, share, seen.trail, false);
      }
    }
    for (const id of this.seen.keys()) if (!alive.has(id)) {
      this.seen.delete(id);
      this.bornAt.delete(id);
    }
  }

  /**
   * A shooter kicks back as it fires: rockets, cannons and tanks hard, guns and bows a little.
   * A rocket trooper's back-blast puffs out behind it.
   */
  private recoil(x0: number, y0: number, x1: number, y1: number, owner: number, now: number): void {
    let shooter: Unit | null = null;
    for (const u of this.state.units) {
      if (u.owner === owner && Math.abs(u.x - x0) < 0.35 && Math.abs(u.y - y0) < 0.6) {
        shooter = u;
        break;
      }
    }
    if (!shooter) return;
    const seen = this.seen.get(shooter.id);
    if (!seen || now - seen.lungeStart < 120) return;
    const kick = KICK[shooter.type] ?? 0.05;
    seen.lungeStart = now;
    seen.lungeX = x1 - x0;
    seen.lungeY = y1 - y0;
    seen.lungeK = -kick;
    if (shooter.type === UnitType.Rocketeer || shooter.type === UnitType.Tank || shooter.type === UnitType.Artillery) {
      const len = Math.hypot(x1 - x0, y1 - y0) || 1;
      this.burst(x0 - ((x1 - x0) / len) * 0.4, y0 - ((y1 - y0) / len) * 0.4 - 0.2, 5, ['#d8d0c0', '#8a8478'], now, 1.1, -0.3);
    }
  }

  /**
   * Little touches of life on top of a unit's sprite, in whole art pixels: a halo over a monk,
   * sparks round a mage, exhaust from a tank, a lit fuse on a sapper, war paint on a war band...
   * `top` is the sprite's top edge on screen, `ap` one art pixel, `h` the sprite's height in art
   * pixels and `dir` +1 facing right, -1 facing left.
   */
  private unitFlair(u: Unit, now: number, cx: number, top: number, feet: number, ap: number, h: number, dir: number, walking: boolean, step: boolean, idle: boolean): void {
    const g = this.ctx;
    const px = Math.max(1, Math.round(ap));
    const dot = (dx: number, dy: number, color: string, alpha = 1) => {
      g.globalAlpha = alpha;
      g.fillStyle = color;
      g.fillRect(Math.round(cx + dx * ap), Math.round(top + dy * ap), px, px);
    };
    const id = u.id;
    const cyc = (ms: number, offset = 0) => ((now + id * 397 + offset) % ms) / ms;
    const back = -dir;
    switch (u.type) {
      case UnitType.Monk: {
        // A halo, and now and then a green cross rising.
        const hy = -2 + (Math.sin(now / 300 + id) > 0 ? 0 : 1);
        for (let i = -1; i <= 1; i++) dot(i - 0.5, hy, PAL.fireLight, 0.9);
        const p = cyc(1400);
        if (p < 0.6) {
          const ry = -2 - p * 8;
          const a = 1 - p / 0.6;
          dot(2, ry, PAL.holy, a);
          dot(1, ry, PAL.holy, a);
          dot(3, ry, PAL.holy, a);
          dot(2, ry - 1, PAL.holy, a);
          dot(2, ry + 1, PAL.holy, a);
        }
        break;
      }
      case UnitType.Mage: {
        // Two sparks orbiting the staff.
        for (let i = 0; i < 2; i++) {
          const a = now / 220 + id + i * Math.PI;
          dot(Math.cos(a) * 4 - 0.5, h * 0.45 + Math.sin(a) * 2, i ? PAL.void : '#ffd6ff');
        }
        break;
      }
      case UnitType.Assassin:
        // Wisps of shadow trail at its heels.
        if (walking) for (let i = 0; i < 3; i++) {
          const p = cyc(500, i * 170);
          dot(back * (2 + p * 4), h - 1 - p * 2, PAL.ink, 0.5 * (1 - p));
        }
        break;
      case UnitType.Hound:
      case UnitType.Knight:
      case UnitType.Elephant:
      case UnitType.Ram:
        // Dust kicked up behind.
        if (walking) for (let i = 0; i < 2; i++) {
          const p = cyc(360, i * 180);
          dot(back * (3 + p * 4), h - 1 - p * 2, PAL.stoneLight, 0.6 * (1 - p));
        }
        break;
      case UnitType.Tank:
      case UnitType.Mech:
      case UnitType.Artillery: {
        // Exhaust: grey puffs from the back, thicker on the move.
        const n = walking ? 3 : 1;
        for (let i = 0; i < n; i++) {
          const p = cyc(walking ? 700 : 1600, i * 233);
          const c = p < 0.2 ? PAL.ink : PAL.stoneLight;
          dot(back * (h * 0.45 + p * 2), h * 0.35 - p * 6, c, 0.7 * (1 - p));
          if (p > 0.3) dot(back * (h * 0.45 + p * 2) + 1, h * 0.35 - p * 6, PAL.stoneLight, 0.5 * (1 - p));
        }
        break;
      }
      case UnitType.Golem: {
        // Runes glowing in the stone.
        const a = 0.45 + 0.45 * Math.sin(now / 350 + id);
        dot(-0.5, h * 0.45, PAL.science, a);
        dot(-1.5, h * 0.55, PAL.science, a * 0.7);
        dot(0.5, h * 0.6, PAL.science, a * 0.7);
        break;
      }
      case UnitType.Giant:
      case UnitType.Titan:
      case UnitType.Juggernaut:
      case UnitType.Brute:
        // Every heavy footfall throws up a ring of dust.
        if (walking && step) for (let i = -1; i <= 1; i += 2) for (let k = 0; k < 2; k++) dot(i * (h * 0.4 + k * 1.5), h - 0.5 - k * 0.5, PAL.stoneLight, 0.55);
        break;
      case UnitType.SkyFortress: {
        // Propellers whirring at its sides, and a lazy plume of engine smoke.
        const spin = Math.floor(now / 60) % 2;
        dot(back * (h * 0.5), h * 0.6 + (spin ? -0.5 : 0.5), PAL.paper, 0.8);
        dot(-back * (h * 0.5), h * 0.6 + (spin ? 0.5 : -0.5), PAL.paper, 0.8);
        for (let i = 0; i < 3; i++) {
          const p = cyc(1400, i * 460);
          dot(back * (h * 0.45 + p * 3), -p * 4, PAL.stoneLight, 0.5 * (1 - p));
        }
        break;
      }
      case UnitType.Dragon: {
        // Embers drip from its jaws.
        for (let i = 0; i < 3; i++) {
          const p = cyc(600, i * 200);
          dot(dir * (h * 0.4) + (i - 1) * 0.6, h * 0.45 + p * 6, p < 0.4 ? PAL.fireLight : PAL.fire, 1 - p);
        }
        break;
      }
      case UnitType.Bomber:
      case UnitType.Gunship: {
        // Twin contrails streaming behind.
        for (let i = 1; i <= 6; i++) {
          const a = 0.5 * (1 - i / 7);
          dot(back * (h * 0.45 + i), h * 0.45, PAL.paper, a);
          if (u.type === UnitType.Bomber) dot(back * (h * 0.45 + i), h * 0.65, PAL.paper, a);
        }
        break;
      }
      case UnitType.Drone:
        // A blinking beacon.
        if (Math.floor((now + id * 211) / 250) % 2 === 0) dot(-0.5, -1, PAL.bad);
        break;
      case UnitType.Sniper:
        // The glint of a scope.
        if (cyc(2200) < 0.08) {
          dot(dir * 3, h * 0.3, '#ffffff');
          dot(dir * 3 + 1, h * 0.3, PAL.bad, 0.7);
        }
        break;
      case UnitType.Flamer: {
        // The pilot light flickers.
        const f = Math.floor(now / 70 + id) % 3;
        dot(dir * (h * 0.5), h * 0.55, f === 0 ? PAL.fireLight : PAL.fire);
        if (f === 1) dot(dir * (h * 0.5 + 1), h * 0.5, PAL.fireLight, 0.7);
        break;
      }
      case UnitType.Sapper: {
        // A lit fuse spitting sparks.
        const p = cyc(300);
        dot(0, -1 - p * 2, p < 0.5 ? '#ffffff' : PAL.spark, 1 - p * 0.6);
        dot(((id + Math.floor(now / 90)) % 3) - 1, -2 - p * 2, PAL.fire, 0.8 * (1 - p));
        break;
      }
      case UnitType.Engineer:
        // Tinkering: a pop of sparks off the wrench while it waits.
        if (idle && cyc(900) < 0.25) {
          dot(dir * 3, h * 0.6, PAL.spark);
          dot(dir * 4, h * 0.5, '#ffffff', 0.7);
        }
        break;
      case UnitType.Shield: {
        // Light running down the face of the shield.
        const p = cyc(2600);
        if (p < 0.25) dot(dir * 2, h * 0.25 + p * 4 * (h * 0.5), '#ffffff', 0.85);
        break;
      }
      case UnitType.Zombie: {
        // A green drip.
        const p = cyc(1100);
        dot(dir * 1, h * 0.55 + p * 4, PAL.holy, 0.7 * (1 - p));
        break;
      }
    }
    if (u.hp < unitMaxHp(this.tuning, this.state.colonies[u.owner - 1], u.type) * 0.3 && u.owner > 0) {
      const p = cyc(700);
      if (MACHINES.includes(u.type)) {
        // A wrecked machine: it burns and pours black smoke.
        dot(0, h * 0.4, Math.floor(now / 80 + id) % 2 ? PAL.fire : PAL.fireLight);
        for (let i = 0; i < 3; i++) {
          const q = cyc(900, i * 300);
          dot(Math.sin(q * 4 + i) * 1.2, h * 0.3 - q * 8, q < 0.3 ? PAL.ink : PAL.rockDark, 0.75 * (1 - q));
        }
      } else {
        // Badly hurt: it limps along trailing drops of blood.
        dot(back * 1, h - 1 + p * 1.5, '#b03030', 0.8 * (1 - p));
        g.globalAlpha = 0.5 * (1 - p);
        g.fillStyle = '#b03030';
        g.fillRect(Math.round(cx + back * 2 * ap), Math.round(feet - ap), px, px);
      }
    }
    g.globalAlpha = 1;
  }

  /** Souls, collapse dust, build pops and fireworks: drawn in whole art pixels. */
  private drawFx(now: number, size: number, ox: number, oy: number): void {
    if (this.fx.length === 0) return;
    const g = this.ctx;
    const z = this.zoom;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const block = (x: number, y: number, w: number, color: string, alpha: number) => {
      g.globalAlpha = Math.max(0, Math.min(1, alpha));
      g.fillStyle = color;
      g.fillRect(Math.round(x - w / 2), Math.round(y - w / 2), w, w);
    };
    let kept = 0;
    for (const f of this.fx) {
      const age = now - f.start;
      if (age > f.life) continue;
      this.fx[kept++] = f;
      if (age < 0) continue;
      const p = age / f.life;
      const cx = this.wx(f.x) * size - ox;
      const cy = this.wy(f.y) * size - oy;
      if (cx < -size * 4 || cy < -size * 6 || cx > W + size * 4 || cy > H + size * 4) continue;
      if (f.kind === 'soul') {
        // A little ghost: rises, sways and fades, its tail flickering.
        const a = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85;
        const x = cx + Math.sin(p * 7 + f.seed) * size * 0.18;
        const y = cy - p * size * 1.4 - size * 0.3;
        const rows = ['.##.', '#o#o', '####', Math.floor(now / 120) % 2 ? '#.#.' : '.#.#'];
        for (let r = 0; r < rows.length; r++) {
          for (let c = 0; c < 4; c++) {
            const ch = rows[r][c];
            if (ch === '.') continue;
            g.globalAlpha = 0.85 * a;
            g.fillStyle = ch === 'o' ? PAL.ink : r === 0 ? f.color : f.color2;
            g.fillRect(Math.round(x + (c - 2) * z), Math.round(y + (r - 2) * z), z, z);
          }
        }
      } else if (f.kind === 'dust') {
        // A ring of dust clouds rolling outward and up.
        const ease = 1 - (1 - p) * (1 - p);
        for (let i = 0; i < 9; i++) {
          const ang = (i / 9) * Math.PI * 2 + f.seed;
          const d = (0.2 + 0.95 * ease) * size;
          const x = cx + Math.cos(ang) * d;
          const y = cy + Math.sin(ang) * d * 0.5 - p * size * 0.35;
          const w = Math.max(z, Math.round((3.2 - 2 * p) * z));
          block(x, y, w, i % 2 ? f.color : f.color2, 0.8 * (1 - p));
          block(x, y + w / 2, Math.max(1, Math.round(w / 2)), PAL.stoneDark, 0.5 * (1 - p));
        }
      } else if (f.kind === 'banner') {
        // A war banner: a pole that springs up, a flag that waves, then it sinks away.
        const rise = Math.min(1, p / 0.08);
        const fade = p > 0.85 ? 1 - (p - 0.85) / 0.15 : 1;
        // Blocks a little bigger than a pixel, so the banner reads at any zoom.
        const u = Math.max(z, Math.round(size / 7));
        const pole = Math.round(size * 2.2 * rise);
        const bx = Math.round(cx);
        const by = Math.round(cy);
        g.globalAlpha = fade;
        g.fillStyle = PAL.ink;
        g.fillRect(bx, by - pole, u, pole);
        g.fillStyle = PAL.gold;
        g.fillRect(bx - u, by - pole - u, u * 3, u);
        if (rise >= 1) {
          // The flag: columns of blocks, each lifted by a travelling wave, with a stripe across.
          const cols = 6;
          for (let i = 0; i < cols; i++) {
            const lift = Math.round(Math.sin(now / 140 - i * 0.9 + f.seed) * u * (i / cols) * 1.5);
            const top = by - pole + u + lift;
            g.fillStyle = PAL.ink;
            g.fillRect(bx + u + i * u, top - Math.max(1, z), u, u * 4 + 2 * Math.max(1, z));
            g.fillStyle = f.color;
            g.fillRect(bx + u + i * u, top, u, u * 4);
            g.fillStyle = f.color2;
            g.fillRect(bx + u + i * u, top + u + Math.floor(u / 2), u, u);
          }
        }
        g.globalAlpha = 1;
      } else if (f.kind === 'pop') {
        // Finished building: a ring of light and twinkling corners.
        this.ring(cx, cy, (0.2 + 0.55 * p) * size, z, f.color, 1 - p);
        const twinkle = Math.floor(now / 70 + f.seed) % 2 === 0;
        for (let i = 0; i < 4; i++) {
          const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
          const x = cx + Math.cos(ang) * size * (0.35 + 0.25 * p);
          const y = cy + Math.sin(ang) * size * (0.35 + 0.25 * p) - p * size * 0.3;
          block(x, y, z, twinkle ? f.color2 : f.color, 1 - p);
          if (twinkle) {
            block(x - z, y, z, f.color, 0.7 * (1 - p));
            block(x + z, y, z, f.color, 0.7 * (1 - p));
            block(x, y - z, z, f.color, 0.7 * (1 - p));
            block(x, y + z, z, f.color, 0.7 * (1 - p));
          }
        }
      } else {
        // A firework: a rocket climbs with a spark trail, then bursts into a drooping pixel star.
        const peak = size * (3.2 + (f.seed % 3) * 0.4);
        if (p < 0.3) {
          const q = p / 0.3;
          const y = cy - q * peak;
          for (let i = 0; i < 4; i++) block(cx + Math.sin(i + q * 9) * z * 0.5, y + i * z * 1.5, z, i === 0 ? f.color2 : PAL.fireLight, 1 - i * 0.25);
        } else {
          const q = (p - 0.3) / 0.7;
          const ease = 1 - (1 - q) * (1 - q);
          const by = cy - peak;
          if (q < 0.12) block(cx, by, 4 * z, '#ffffff', 1 - q / 0.12);
          for (let i = 0; i < 16; i++) {
            const ang = (i / 16) * Math.PI * 2 + f.seed;
            const r = size * 1.7 * ease * (i % 2 ? 1 : 0.75);
            const x = cx + Math.cos(ang) * r;
            const y = by + Math.sin(ang) * r + q * q * size * 0.9;
            const twinkle = q > 0.6 && Math.floor(now / 60 + i) % 2 === 0;
            if (twinkle) continue;
            block(x, y, z, i % 3 === 0 ? f.color2 : f.color, 1 - q * 0.9);
            block(cx + Math.cos(ang) * r * 0.82, by + Math.sin(ang) * r * 0.82 + q * q * size * 0.8, z, f.color, 0.45 * (1 - q));
          }
        }
      }
    }
    this.fx.length = kept;
    if (this.fx.length > 300) this.fx.splice(0, this.fx.length - 300);
    g.globalAlpha = 1;
  }

  /**
   * Water and land meeting, alive: foam lapping in and out along every shore, slow swells of
   * light rolling across open water, and a soft shadow where buildings stand on open ground.
   * (Close enough in only: zoomed far out it would be lost, and cost too much.)
   */
  private drawWaterLife(now: number, size: number, ox: number, oy: number): void {
    const z = this.zoom;
    if (z < 2) return;
    const g = this.ctx;
    const s = this.state;
    const x0 = Math.floor(ox / size) - 1;
    const y0 = Math.floor(oy / size) - 1;
    const x1 = Math.ceil((ox + this.canvas.width) / size);
    const y1 = Math.ceil((oy + this.canvas.height) / size);
    const water = (c: number) => c >= 0 && s.terrain[c] === Terrain.Water;
    const built = (c: number) => c >= 0 && s.owner[c] !== 0 && s.kind[c] !== Kind.Farm;
    const foam: number[] = [];
    const swell: number[] = [];
    const shade: number[] = [];
    const t = now / 1000;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const c = cellAt(s, x, y);
        if (c < 0) continue;
        const px = x * size - ox;
        const py = y * size - oy;
        if (!water(c)) {
          // Under the eaves: open ground just south or east of a building lies in its shadow.
          if (!built(c) && s.terrain[c] !== Terrain.Water) {
            if (built(cellAt(s, x, y - 1))) shade.push(px, py, size, z);
            if (built(cellAt(s, x - 1, y))) shade.push(px, py, z, size);
          }
          continue;
        }
        if (s.biome[c] === 1) continue; // (frozen coasts keep still)
        // Foam on each side that meets land, washing up and drawing back.
        for (let dir = 0; dir < 4; dir++) {
          const n = neighbour(s, c, dir);
          if (n < 0 || water(n) || s.biome[n] === 1) continue;
          const wash = 0.5 + 0.5 * Math.sin(t * 1.6 + hash2(c, dir, 41) * 6.28);
          const off = Math.round(wash * 2.2) * z;
          const dx = neighbourDX(s, c, n);
          const dy = neighbourDY(s, c, n);
          // (Kept off the ends, where the shore curves round a corner.)
          const end = 2 * z;
          if (dy < 0) foam.push(px + end, py + off, size - 2 * end, z, wash);
          else if (dy > 0) foam.push(px + end, py + size - z - off, size - 2 * end, z, wash);
          else if (dx > 0) foam.push(px + size - z - off, py + end, z, size - 2 * end, wash);
          else foam.push(px + off, py + end, z, size - 2 * end, wash);
        }
        // A swell of light rolling slowly over the water, diagonally.
        const band = Math.sin(x * 0.7 + y * 0.35 - t * 0.9);
        if (band > 0.86) {
          const len = 2 + Math.floor(hash2(c, 5, 43) * 3);
          const sx = Math.floor(hash2(c, 7, 47) * (8 - len));
          const sy = 1 + Math.floor(hash2(c, 9, 53) * 6);
          swell.push(px + sx * z, py + sy * z, len * z, z, (band - 0.86) / 0.14);
        }
      }
    }
    g.fillStyle = PAL.ink;
    g.globalAlpha = 0.16;
    for (let i = 0; i < shade.length; i += 4) g.fillRect(shade[i], shade[i + 1], shade[i + 2], shade[i + 3]);
    g.fillStyle = '#d4f0ff';
    for (let i = 0; i < swell.length; i += 5) {
      g.globalAlpha = 0.22 * swell[i + 4];
      g.fillRect(swell[i], swell[i + 1], swell[i + 2], swell[i + 3]);
    }
    g.fillStyle = '#ffffff';
    for (let i = 0; i < foam.length; i += 5) {
      g.globalAlpha = 0.18 + 0.3 * (1 - foam[i + 4]);
      g.fillRect(foam[i], foam[i + 1], foam[i + 2], foam[i + 3]);
    }
    g.globalAlpha = 1;
  }

  /** Sunlight glinting on water: a few sparkles come and go on the lakes and rivers in view. */
  private drawGlints(now: number, size: number, ox: number, oy: number): void {
    const s = this.state;
    const g = this.ctx;
    const z = this.zoom;
    const viewW = this.canvas.width / size;
    const viewH = this.canvas.height / size;
    for (let i = 0; i < 36; i++) {
      const period = 900 + (i % 5) * 140;
      const phase = (now + i * 977) / period;
      const k = Math.floor(phase);
      const t = phase - k;
      // Each sparkle picks a spot in view when it starts, then stays on that spot of the map.
      let spot = this.glintAt[i];
      if (!spot || spot.k !== k) {
        spot = { k, x: this.camX + (hash2(i, k, 11) - 0.5) * viewW, y: this.camY + (hash2(i, k, 23) - 0.5) * viewH };
        this.glintAt[i] = spot;
      }
      const rx = spot.x;
      const ry = spot.y;
      const cell = cellAt(s, Math.floor(rx), Math.floor(ry));
      if (cell < 0 || s.terrain[cell] !== Terrain.Water) continue;
      const x = Math.round(this.wx(rx) * size - ox);
      const y = Math.round(this.wy(ry) * size - oy);
      const a = Math.sin(t * Math.PI);
      g.globalAlpha = 0.9 * a;
      g.fillStyle = '#ffffff';
      g.fillRect(x, y, z, z);
      if (t > 0.3 && t < 0.7) {
        g.globalAlpha = 0.5 * a;
        g.fillStyle = PAL.ice;
        g.fillRect(x - z, y, z, z);
        g.fillRect(x + z, y, z, z);
        g.fillRect(x, y - z, z, z);
        g.fillRect(x, y + z, z, z);
      }
    }
    g.globalAlpha = 1;
  }

  /** The shadows of a few fair-weather clouds drifting slowly over the land, dithered. */
  private drawCloudShadows(now: number, size: number, ox: number, oy: number): void {
    const s = this.state;
    const shade = this.dither(PAL.ink, false);
    const g = this.ctx;
    g.globalAlpha = 0.22;
    for (let i = 0; i < 4; i++) {
      // Each cloud drifts east across the whole map, at its own pace and height.
      const speed = 0.12 + i * 0.03;
      const span = s.width + 16;
      const x0 = ((hash2(s.seed, i, 3) * span + (now / 1000) * speed) % span) - 8;
      const y0 = hash2(s.seed, i, 5) * s.height;
      const rx = 3 + hash2(s.seed, i, 7) * 3;
      const ry = rx * 0.6;
      // Only bother with clouds near the view.
      if (Math.abs(deltaX(s, this.camX, x0)) > this.canvas.width / size / 2 + rx + 2) continue;
      if (Math.abs(deltaY(s, this.camY, y0)) > this.canvas.height / size / 2 + ry + 2) continue;
      for (let dy = -Math.ceil(ry); dy <= Math.ceil(ry); dy++) {
        for (let dx = -Math.ceil(rx); dx <= Math.ceil(rx); dx++) {
          const cx = Math.floor(x0) + dx;
          const cy = Math.floor(y0) + dy;
          const far = Math.hypot(dx / rx, dy / ry);
          const lump = hash2(s.seed + i, Math.floor(cx / 2), Math.floor(cy / 2)) * 0.45;
          if (far > 0.75 + lump) continue;
          g.drawImage(shade, this.wx(cx) * size - ox, this.wy(cy) * size - oy);
        }
      }
    }
    g.globalAlpha = 1;
  }

  /**
   * The land alive, worked out from the clock alone (nothing to store): snow falling on cold
   * ground, sand blowing over the desert, fireflies over the marsh, leaves drifting down from
   * autumn woods, butterflies in the meadows, glints and leaping fish on the water, and smoke
   * curling from chimneys.
   */
  private drawAmbient(now: number, size: number, ox: number, oy: number): void {
    const g = this.ctx;
    const s = this.state;
    const z = this.zoom;
    const x0 = Math.floor(ox / size) - 1;
    const y0 = Math.floor(oy / size) - 1;
    const x1 = Math.ceil((ox + this.canvas.width) / size) + 1;
    const y1 = Math.ceil((oy + this.canvas.height) / size) + 1;
    const seed = s.seed;
    const block = Math.max(1, Math.round(z * 0.75));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const c = cellAt(s, x, y);
        if (c < 0) continue;
        // Most squares have nothing going on: one hash rules them out quickly.
        const pick = hash2(seed + 7001, c, 3);
        if (pick > 0.12) continue;
        const px = x * size - ox;
        const py = y * size - oy;
        const terrain = s.terrain[c];
        const biome = s.biome[c];
        const kind = s.kind[c];
        const r = hash2(seed + 7013, c, 5);
        if (kind === Kind.House && s.owner[c] !== 0) {
          // Chimney smoke: grey puffs rising and swelling as they fade.
          if (pick > 0.06) continue;
          for (let k = 0; k < 3; k++) {
            const p = (now / 2600 + r + k / 3) % 1;
            const puff = Math.max(block, Math.round(z * (0.8 + p * 1.4)));
            g.globalAlpha = 0.55 * (1 - p);
            g.fillStyle = p < 0.3 ? '#e8e6ee' : '#b9bac8';
            g.fillRect(Math.round(px + 5 * z + Math.sin(p * 5 + r * 6) * z * 1.5), Math.round(py - p * size * 1.6), puff, puff);
          }
          g.globalAlpha = 1;
          continue;
        }
        if (kind !== Kind.Empty && terrain !== Terrain.Water) continue;
        if (terrain === Terrain.Water) {
          if (pick < 0.03) {
            // A glint of sun on the water, now and then.
            const tw = Math.sin(now / 260 + r * 40);
            if (tw > 0.85) {
              g.fillStyle = '#ffffff';
              const gx = Math.round(px + (1 + r * 5) * z);
              const gy = Math.round(py + (2 + hash2(seed + 7019, c, 7) * 4) * z);
              g.fillRect(gx, gy, block, block);
              if (tw > 0.95) {
                g.fillRect(gx - block, gy, block, block);
                g.fillRect(gx + block, gy, block, block);
              }
            }
          } else if (pick < 0.034 && biome !== 1) {
            // A fish leaps in a little arc, and splashes back in.
            const cycle = 9000 + r * 7000;
            const p = ((now + r * cycle) % cycle) / 900;
            if (p < 1) {
              const fx = px + (1 + p * 5) * z;
              const fy = py + (5 - Math.sin(p * Math.PI) * 5) * z;
              g.fillStyle = '#c9d7e6';
              g.fillRect(Math.round(fx), Math.round(fy), 2 * block, block);
              g.fillStyle = '#7a8ca6';
              g.fillRect(Math.round(fx - block), Math.round(fy), block, block);
            } else if (p < 1.5) {
              const q = (p - 1) / 0.5;
              g.globalAlpha = 1 - q;
              this.ring(px + 6 * z, py + 5 * z, (1 + q * 3) * z, block, PAL.waterLight, 1);
              g.globalAlpha = 1;
            }
          }
          continue;
        }
        if (biome === 1) {
          // Snow falling, drifting from side to side.
          for (let k = 0; k < 2; k++) {
            const p = (now / (4200 + r * 1800) + r + k * 0.5) % 1;
            const sx = px + (r * 8 + k * 3 + Math.sin(now / 700 + r * 9 + k) * 1.5) * z;
            const sy = py + (p * 3 - 1.5) * size;
            g.globalAlpha = Math.min(1, (1 - p) * 3, p * 4);
            g.fillStyle = '#ffffff';
            g.fillRect(Math.round(sx), Math.round(sy), block, block);
          }
          g.globalAlpha = 1;
        } else if (biome === 2) {
          // A wisp of sand skimming along the ground.
          if (pick > 0.05) continue;
          const p = (now / (2600 + r * 1500) + r) % 1;
          g.globalAlpha = Math.sin(p * Math.PI) * 0.7;
          g.fillStyle = '#f6e3b0';
          const sx = Math.round(px + (p * 3 - 1) * size);
          const sy = Math.round(py + (3 + r * 4) * z + Math.sin(p * 9) * z);
          g.fillRect(sx, sy, 3 * block, block);
          g.fillRect(sx + 4 * block, sy - block, 2 * block, block);
          g.globalAlpha = 1;
        } else if (biome === 3) {
          // Fireflies, blinking as they wander.
          if (pick > 0.06) continue;
          const on = Math.sin(now / 330 + r * 50);
          if (on < 0.3) continue;
          const fx = Math.round(px + (4 + Math.sin(now / 900 + r * 11) * 4) * z);
          const fy = Math.round(py + (3 + Math.cos(now / 1100 + r * 7) * 3) * z);
          g.globalAlpha = 0.35 * on;
          g.fillStyle = '#e8ff7a';
          g.fillRect(fx - block, fy - block, 3 * block, 3 * block);
          g.globalAlpha = 1;
          g.fillRect(fx, fy, block, block);
        } else if (biome === 4 && terrain === Terrain.Forest) {
          // A leaf drifting down out of the autumn trees.
          const p = (now / (3600 + r * 2000) + r) % 1;
          const lx = px + (2 + r * 4 + Math.sin(p * 12) * 2) * z;
          const ly = py + (p * 1.4 - 0.2) * size;
          g.globalAlpha = Math.min(1, (1 - p) * 4);
          g.fillStyle = r < 0.5 ? '#e0782c' : '#f0c040';
          g.fillRect(Math.round(lx), Math.round(ly), block * (Math.sin(p * 12) > 0 ? 2 : 1), block);
          g.globalAlpha = 1;
        } else if (biome === 0 && terrain === Terrain.Grass && pick < 0.012) {
          // A butterfly flitting about the meadow.
          const bx = Math.round(px + (4 + Math.sin(now / 1300 + r * 13) * 6) * z);
          const by = Math.round(py + (2 + Math.sin(now / 900 + r * 5) * 3) * z);
          const flap = Math.floor(now / 160 + r * 10) % 2 === 0;
          g.fillStyle = r < 0.5 ? '#fff6d2' : '#ffb7d8';
          g.fillRect(bx - block, by - (flap ? block : 0), block, block);
          g.fillRect(bx + block, by - (flap ? block : 0), block, block);
          g.fillStyle = PAL.ink;
          g.fillRect(bx, by, block, block);
        }
      }
    }
  }

  /** Now and then a flock of birds crosses high over the map, wings beating. */
  private drawFlock(now: number, size: number, ox: number, oy: number): void {
    const g = this.ctx;
    const s = this.state;
    // How much of the map is in view, in squares.
    const viewW = this.canvas.width / size;
    const viewH = this.canvas.height / size;
    if (!this.flock && now > this.nextFlock) {
      if (this.nextFlock > 0) {
        // It sets off just past one side of the view and flies across the map, in map squares.
        const fromLeft = Math.random() < 0.5;
        const speed = 1.6 + Math.random();
        this.flock = {
          x: this.camX + (fromLeft ? -1 : 1) * (viewW / 2 + 3),
          y: this.camY + (Math.random() - 0.6) * viewH * 0.6,
          vx: fromLeft ? speed : -speed,
          vy: (Math.random() - 0.5) * 0.3,
          start: now,
          n: 4 + Math.floor(Math.random() * 4),
        };
      }
      this.nextFlock = now + 20000 + Math.random() * 25000;
    }
    const f = this.flock;
    if (!f) return;
    const t = (now - f.start) / 1000;
    const fx = f.x + f.vx * t;
    const fy = f.y + f.vy * t;
    // Gone once it has flown well out of view (or after a minute, if the view follows it).
    if (Math.abs(deltaX(s, this.camX, fx)) > viewW / 2 + 12 || Math.abs(deltaY(s, this.camY, fy)) > viewH / 2 + 12 || t > 60) {
      this.flock = null;
      return;
    }
    const lx = this.wx(fx) * size - ox;
    const ly = this.wy(fy) * size - oy;
    const b = Math.max(2, Math.round(this.zoom * 0.75));
    const dir = f.vx > 0 ? -1 : 1;
    for (let i = 0; i < f.n; i++) {
      // A loose V behind the leader.
      const row = Math.ceil(i / 2);
      const side = i % 2 ? 1 : -1;
      const x = Math.round(lx + dir * row * 7 * b + Math.sin(now / 400 + i) * b);
      const y = Math.round(ly + (i === 0 ? 0 : side * row * 4 * b) + Math.cos(now / 500 + i * 2) * b);
      const up = Math.floor(now / 140 + i) % 2 === 0;
      g.fillStyle = PAL.ink;
      g.fillRect(x, y, b, b);
      g.fillRect(x - b, y + (up ? -b : b), b, b);
      g.fillRect(x + b, y + (up ? -b : b), b, b);
      if (up) {
        g.fillRect(x - 2 * b, y - 2 * b, b, b);
        g.fillRect(x + 2 * b, y - 2 * b, b, b);
      }
    }
  }

  /** The flash at a gun's mouth (or a bowstring's twang) the moment it fires. */
  private drawMuzzles(now: number, size: number, ox: number, oy: number): void {
    const g = this.ctx;
    const z = this.zoom;
    let kept = 0;
    for (const m of this.muzzles) {
      const heavy = m.style === 'cannon' || m.style === 'mortar' || m.style === 'ion' || m.style === 'rail' || m.style === 'ballista';
      const life = heavy ? 260 : 120;
      const age = now - m.start;
      if (age > life) continue;
      this.muzzles[kept++] = m;
      if (age < 0) continue;
      const p = age / life;
      const len = Math.hypot(m.dx, m.dy) || 1;
      const nx = m.dx / len;
      const ny = m.dy / len;
      // The flash sits a little way out from the barrel, toward the target.
      const cx = this.wx(m.x + nx * 0.35) * size - ox;
      const cy = this.wy(m.y + ny * 0.35 - 0.35) * size - oy;
      const b = Math.max(1, Math.round(z * (heavy ? 1.5 : 1)));
      const snap = (v: number) => Math.round(v / b) * b;
      const core = '#ffffff';
      let rim: string = PAL.fireLight;
      if (m.style === 'tesla' || m.style === 'laser' || m.style === 'rail' || m.style === 'ion' || m.style === 'lightning') rim = PAL.science;
      else if (m.style === 'magic' || m.style === 'hex') rim = PAL.void;
      else if (m.style === 'arrow' || m.style === 'bolt' || m.style === 'spear') rim = PAL.paper;
      else if (m.style === 'flare') rim = PAL.bad;
      g.globalAlpha = 1 - p;
      // A pixel star: a bright core with four rays that shrink as it fades.
      const r = Math.max(1, Math.round((heavy ? 3 : 2) * (1 - p)));
      g.fillStyle = rim;
      g.fillRect(snap(cx - r * b), snap(cy), (2 * r + 1) * b, b);
      g.fillRect(snap(cx), snap(cy - r * b), b, (2 * r + 1) * b);
      g.fillStyle = core;
      g.fillRect(snap(cx), snap(cy), b, b);
      if (heavy) {
        // A shock ring rolls out from the big guns.
        g.globalAlpha = 0.6 * (1 - p);
        this.ring(cx, cy, (0.25 + p * 0.6) * size, b, rim, 0.6 * (1 - p));
      }
    }
    this.muzzles.length = kept;
    g.globalAlpha = 1;
  }

  /**
   * The income view: over every money and science building of the player, what it earns a
   * second right now (gold in gold, science in teal; a spark when a Power Plant boosts it, and a
   * zero in red when it earns nothing).
   */
  private drawIncomeView(size: number, ox: number, oy: number, onScreen: (x: number, y: number) => boolean): void {
    const s = this.state;
    const w = s.width;
    const z = this.zoom;
    for (const c of s.military) {
      if (s.owner[c] !== this.player) continue;
      const kind = s.kind[c];
      if (!ECONOMY.includes(kind) && !SCIENCE.includes(kind)) continue;
      const x = this.wx((c % w) + 0.5) * size - ox;
      const y = this.wy(((c / w) | 0) + 0.5) * size - oy;
      if (!onScreen(x, y)) continue;
      const e = earningAt(s, this.tuning, c);
      const science = SCIENCE.includes(kind);
      // A Fishery earns through its boats: what they have landed, on average.
      const perSecond = science ? e.science : kind === Kind.Wharf ? catchPerSecond(s, this.tuning, c) : e.gold;
      // Per minute: whole, readable numbers.
      const label = rate(perSecond * 60) + (e.powered ? '*' : '');
      const color = Math.abs(perSecond) < 0.005 || perSecond < 0 ? PAL.bad : science ? PAL.science : PAL.gold;
      // Each label fits inside its own square, so a row of buildings never runs together.
      this.ctx.font = `10px Silkscreen, monospace`;
      const fit = ((size - 4) / Math.max(1, this.ctx.measureText(label).width)) * 10;
      const px = Math.max(6, Math.min(z * 2.6, fit));
      this.ctx.font = `${Math.round(px)}px Silkscreen, monospace`;
      const width = this.ctx.measureText(label).width;
      const ly = y - size * 0.5 + px / 2 + 1;
      this.ctx.fillStyle = 'rgba(18, 19, 31, 0.8)';
      this.ctx.fillRect(Math.round(x - width / 2 - 2), Math.round(ly - px / 2 - 1), Math.round(width + 4), Math.round(px + 2));
      this.text(label, x - width / 2, ly, color, px);
    }
  }

  /** Money and science buildings pop their earnings every few seconds, so you can see them work. */
  private drawIncome(now: number, size: number, ox: number, oy: number, onScreen: (x: number, y: number) => boolean): void {
    const s = this.state;
    const g = this.ctx;
    const z = this.zoom;
    const period = 4000;
    for (const c of s.military) {
      const kind = s.kind[c];
      if (s.owner[c] !== this.player || (!ECONOMY.includes(kind) && !SCIENCE.includes(kind))) continue;
      if (s.tick < s.readyTick[c] || s.cutOff[c]) continue;
      const x = (this.wx((c % s.width) + 0.5) - 0.5) * size - ox;
      const y = (this.wy(((c / s.width) | 0) + 0.5) - 0.5) * size - oy;
      if (!onScreen(x, y)) continue;
      const age = (now + hash2(s.seed + 9, c, 3) * period) % period;
      if (age > 1100) continue;
      const yieldNow = buildingYield(s, this.tuning, c, this.player, kind);
      const science = yieldNow.science > 0;
      const amount = (science ? yieldNow.science : yieldNow.gold) * (period / 1000);
      if (amount < 0.5) continue;
      const p = age / 1100;
      const rise = p * size * 1.2;
      g.globalAlpha = p < 0.7 ? 1 : 1 - (p - 0.7) / 0.3;
      const icon = science ? this.sprites.icons.science : this.sprites.icons.gold;
      const iconSize = Math.max(8, Math.round(z * 4));
      g.drawImage(icon, Math.round(x + size / 2 - iconSize), Math.round(y - rise), iconSize, iconSize);
      this.text(`+${Math.round(amount)}`, x + size / 2 + z, y - rise + iconSize / 2, science ? PAL.science : PAL.gold, Math.max(8, z * 4));
      g.globalAlpha = 1;
    }
  }

  /** The player's farm blocks and what each earns, worked out once per harvest. */
  private harvest: { round: number; blocks: Array<{ x: number; y: number; gold: number; farms: number }> } = { round: -1, blocks: [] };

  /**
   * Farms are the backbone of a colony's gold, but each earns a trickle. So every few seconds
   * each block of touching farms shows what the whole block earned since the last harvest, in
   * one number over its middle: bigger blocks, bigger numbers.
   */
  private drawHarvest(now: number, size: number, ox: number, oy: number): void {
    const s = this.state;
    const t = this.tuning;
    const z = this.zoom;
    const g = this.ctx;
    const period = HARVEST_MS;
    const round = Math.floor(now / period);
    const age = now % period;
    if (age > 1400) return;
    if (this.harvest.round !== round) {
      // Flood-fill the player's farms into blocks of touching farms.
      const colony = s.colonies[this.player - 1];
      const seen = new Uint8Array(s.kind.length);
      const blocks: Array<{ x: number; y: number; gold: number; farms: number }> = [];
      for (let c = 0; c < s.kind.length; c++) {
        if (seen[c] || s.kind[c] !== Kind.Farm || s.owner[c] !== this.player) continue;
        const stack = [c];
        seen[c] = 1;
        let gold = 0;
        let farms = 0;
        let sx = 0;
        let sy = 0;
        const fx = c % s.width;
        const fy = (c / s.width) | 0;
        while (stack.length > 0) {
          const f = stack.pop() as number;
          farms++;
          // Positions are averaged as offsets from the first farm, so a block across the seam stays whole.
          sx += deltaX(s, fx, f % s.width);
          sy += deltaY(s, fy, (f / s.width) | 0);
          if (!s.cutOff[f] && s.tick >= s.readyTick[f]) gold += t.economy.farmGoldPerSecond + t.economy.farmNeighbourBonus * ownFarmNeighbours(s, f, this.player);
          for (let d = 0; d < 4; d++) {
            const n = neighbour(s, f, d);
            if (n >= 0 && !seen[n] && s.kind[n] === Kind.Farm && s.owner[n] === this.player) {
              seen[n] = 1;
              stack.push(n);
            }
          }
        }
        blocks.push({ x: fx + 0.5 + sx / farms, y: fy + 0.5 + sy / farms, gold: gold * colony.mods.gold * (period / 1000), farms });
      }
      this.harvest = { round, blocks };
    }
    const p = age / 1400;
    const rise = p * size * 1.4;
    const iconSize = Math.max(8, Math.round(z * 4));
    g.globalAlpha = p < 0.7 ? 1 : 1 - (p - 0.7) / 0.3;
    for (const b of this.harvest.blocks) {
      if (b.gold < 1) continue;
      const x = this.wx(b.x) * size - ox;
      const y = this.wy(b.y) * size - oy - rise;
      if (x < -size * 4 || y < -size * 4 || x > this.canvas.width + size * 4 || y > this.canvas.height + size * 4) continue;
      // Wheat-gold for a block of farms, bigger for a bigger harvest.
      const font = Math.max(9, Math.round(z * (4 + Math.min(3, b.gold / 6))));
      g.drawImage(this.sprites.icons.gold, Math.round(x - iconSize - z), Math.round(y - iconSize / 2), iconSize, iconSize);
      this.text(`+${b.gold >= 10 ? Math.round(b.gold) : b.gold.toFixed(1)}`, x, y, PAL.wheat, font);
    }
    g.globalAlpha = 1;
  }

  private drawParticles(now: number, size: number, ox: number, oy: number): void {
    const g = this.ctx;
    const z = this.zoom;
    let keep = 0;
    for (const p of this.particles) {
      const age = now - p.start;
      if (age > p.life) continue;
      this.particles[keep++] = p;
      if (age < 0) continue;
      const t = age / 1000;
      const x = (this.wx(p.x) + p.vx * t) * size - ox;
      const y = (this.wy(p.y) + p.vy * t + 0.5 * p.fall * t * t) * size - oy;
      const fade = 1 - age / p.life;
      const d = Math.max(1, Math.round(p.size * z * (0.5 + fade * 0.5)));
      g.globalAlpha = Math.min(1, fade * 1.4);
      g.fillStyle = p.color;
      g.fillRect(Math.round(x - d / 2), Math.round(y - d / 2), d, d);
    }
    g.globalAlpha = 1;
    this.particles.length = keep;
  }

  private drawFloaters(now: number, size: number, ox: number, oy: number): void {
    let keep = 0;
    for (const f of this.floaters) {
      const age = now - f.start;
      if (age > f.life) continue;
      this.floaters[keep++] = f;
      const p = age / f.life;
      this.ctx.globalAlpha = p < 0.6 ? 1 : 1 - (p - 0.6) / 0.4;
      this.text(f.text, this.wx(f.x) * size - ox, (this.wy(f.y) - p * 0.8) * size - oy, f.color, Math.max(8, this.zoom * 4), 'center');
    }
    this.ctx.globalAlpha = 1;
    this.floaters.length = keep;
    if (this.floaters.length > 120) this.floaters.splice(0, this.floaters.length - 120);
  }

  /**
   * Add a floating number or word. In a crowded fight several land on the same spot at once:
   * a new one that would cover a fresh one is lifted above it, so every number stays readable.
   */
  private float(f: Floater): void {
    for (let tries = 0; tries < 5; tries++) {
      const clash = this.floaters.some((o) => f.start - o.start < 350 && Math.abs(o.x - f.x) < 0.9 && Math.abs(o.y - f.y) < 0.4);
      if (!clash) break;
      f.y -= 0.4;
    }
    this.floaters.push(f);
  }

  /** Pixel-font text with a dark outline, readable over anything. */
  private text(text: string, x: number, y: number, color: string, px: number, align: CanvasTextAlign = 'left'): void {
    const g = this.ctx;
    g.font = `${Math.round(px)}px Silkscreen, monospace`;
    g.textAlign = align;
    g.textBaseline = 'middle';
    const ix = Math.round(x);
    const iy = Math.round(y);
    g.fillStyle = PAL.ink;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [1, 1]]) g.fillText(text, ix + dx, iy + dy);
    g.fillStyle = color;
    g.fillText(text, ix, iy);
  }

  /** A soft darkening at the edges of the screen. */
  /**
   * The city's lights as two tiny canvases: lit windows, towers and soldiers' lights, one pixel
   * a square, and a half-size copy that spreads them into a wide soft glow when stretched.
   * Rebuilt a few times a second, not every frame.
   */
  private cityLights(now: number, dark: number): [HTMLCanvasElement, HTMLCanvasElement] {
    const s = this.state;
    const w = s.width;
    const h = s.height;
    let lc = this.lightCells;
    if (!lc || lc.sharp.width !== w || lc.sharp.height !== h) {
      const sharp = document.createElement('canvas');
      sharp.width = w;
      sharp.height = h;
      const wide = document.createElement('canvas');
      wide.width = Math.max(1, Math.ceil(w / 2));
      wide.height = Math.max(1, Math.ceil(h / 2));
      const data = (sharp.getContext('2d') as CanvasRenderingContext2D).createImageData(w, h);
      lc = this.lightCells = { sharp, wide, data, at: -Infinity, tick: -1 };
    }
    if (now - lc.at < 150 && lc.tick === s.tick) return [lc.sharp, lc.wide];
    if (now - lc.at < 150 && s.tick - lc.tick < 2) return [lc.sharp, lc.wide];
    lc.at = now;
    lc.tick = s.tick;
    const d = lc.data.data;
    d.fill(0);
    const lit = 0.55 + 0.25 * (1 - dark);
    const put = (c: number, r: number, g: number, b: number, a: number) => {
      const i = c * 4;
      d[i] = Math.min(255, d[i] + r * a);
      d[i + 1] = Math.min(255, d[i + 1] + g * a);
      d[i + 2] = Math.min(255, d[i + 2] + b * a);
      d[i + 3] = 255;
    };
    for (let c = 0; c < s.owner.length; c++) {
      if (s.owner[c] === 0 || s.cutOff[c]) continue;
      const k = s.kind[c];
      if (k === Kind.Tower || k === Kind.Farm || k === Kind.Rubble || isWall(k)) continue;
      if (k === Kind.House) {
        // Not every window is lit; more go dark as the night deepens.
        if (hash2(s.seed + 9001, c, 1) > lit) continue;
        put(c, 255, 185, 80, 0.75);
      } else if (isTower(k)) put(c, 255, 176, 84, 1);
      else put(c, 255, 208, 138, 0.8);
    }
    // Every soldier carries a little light, so armies stay easy to see in the dark.
    for (const u of s.units) {
      if (u.hp <= 0) continue;
      const c = cellAt(s, Math.floor(u.x), Math.floor(u.y));
      if (c >= 0) put(c, 255, 217, 160, 0.6);
    }
    for (let i = 3; i < d.length; i += 4) if (d[i - 1] === 0 && d[i - 2] === 0 && d[i - 3] === 0) d[i] = 0;
    (lc.sharp.getContext('2d') as CanvasRenderingContext2D).putImageData(lc.data, 0, 0);
    const wg = lc.wide.getContext('2d') as CanvasRenderingContext2D;
    wg.clearRect(0, 0, lc.wide.width, lc.wide.height);
    wg.imageSmoothingEnabled = true;
    wg.drawImage(lc.sharp, 0, 0, lc.wide.width, lc.wide.height);
    return [lc.sharp, lc.wide];
  }

  /** A soft round glow of one colour, 64 pixels across, fading to nothing at its rim. */
  private glow(color: string): HTMLCanvasElement {
    let c = this.glows.get(color);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, color);
    grad.addColorStop(0.35, color + 'aa');
    grad.addColorStop(0.7, color + '33');
    grad.addColorStop(1, color + '00');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    this.glows.set(color, c);
    return c;
  }

  /**
   * The time of day. By day the map is as painted; at dusk it turns gold, then blue, and the
   * cities light up: windows, towers, campfires, burning ground, lava. Fire, magic and
   * explosions glow at every hour, more so in the dark.
   */
  private drawLighting(now: number, size: number, ox: number, oy: number): void {
    const s = this.state;
    const t = this.tuning;
    const g = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const day = this.dayNight ? daylight(s.tick / t.tickRate) : { r: 255, g: 255, b: 255, dark: 0, phase: 0 };
    const dark = day.dark;
    // Lights (x, y, radius in screen pixels), then those that also bloom.
    const lights: Array<[number, number, number, string, number]> = [];
    const blooms: Array<[number, number, number, string, number]> = [];
    const at = (x: number, y: number): [number, number] => [this.wx(x) * size - ox, this.wy(y) * size - oy];
    const seen = (x: number, y: number, r: number) => x > -r && y > -r && x < W + r && y < H + r;
    const add = (list: typeof lights, x: number, y: number, r: number, color: string, a: number) => {
      if (a > 0.01 && seen(x, y, r)) list.push([x, y, r, color, a]);
    };
    const flick = (seed: number, speed = 90) => 0.82 + 0.18 * Math.sin(now / speed + seed * 12.9898);

    // Things that glow at every hour: fire, lava, magic, explosions, shots in flight.
    for (const f of s.fires) {
      const [x, y] = at(f.x, f.y);
      add(blooms, x, y, (f.radius + 1.2) * size, '#ff8a30', 0.8 * flick(f.x + f.y));
    }
    for (const d of s.disasters) {
      if (d.kind === 'volcano') {
        const [x, y] = at(d.x + 0.5, d.y + 0.5);
        add(blooms, x, y, 4 * size, '#ff5a1e', 0.9 * flick(d.x, 140));
      } else if (d.kind === 'wildfire' && d.cells) {
        for (const c of d.cells) {
          const [x, y] = at((c % s.width) + 0.5, ((c / s.width) | 0) + 0.5);
          add(blooms, x, y, 1.6 * size, '#ff8a30', 0.7 * flick(c));
        }
      }
    }
    for (const e of this.effects) {
      if (e.kind !== 'blast') continue;
      const age = now - e.start;
      const life = BLAST_MS[e.style ?? 'cannon'];
      if (age < 0 || age >= life) continue;
      const p = age / life;
      const style = e.style ?? 'cannon';
      if (style === 'terrain' || style === 'quake' || style === 'fear') continue;
      const color = style === 'magic' || style === 'hex' ? '#c06cff' : style === 'frost' ? '#9fe6ff' : style === 'heal' ? '#9cff8a' : style === 'emp' || style === 'tesla' ? '#7ff0ff' : style === 'nuke' ? '#fff1b0' : '#ffaa48';
      const [x, y] = at(e.x, e.y);
      add(blooms, x, y, ((e.radius ?? 1) + 1.2) * size * (0.7 + 0.5 * p), color, 1.1 * (1 - p) * (1 - p));
    }
    for (const shot of this.shots) {
      const color = SHOT_GLOW[shot.style];
      if (!color) continue;
      const p = (now - shot.start) / (shot.ms ?? SHOT_MS[shot.style]);
      if (p < 0 || p >= 1) continue;
      const [x, y] = at(shot.x0 + (shot.x1 - shot.x0) * p, shot.y0 + (shot.y1 - shot.y0) * p);
      add(blooms, x, y, 1.1 * size, color, 0.8);
    }
    for (const m of this.muzzles) {
      const age = now - m.start;
      if (age < 0 || age > 140) continue;
      const [x, y] = at(m.x, m.y);
      add(blooms, x, y, 1.4 * size, SHOT_GLOW[m.style as ShotStyle] ?? '#ffd070', 0.7 * (1 - age / 140));
    }
    for (const u of s.units) {
      if (u.hp <= 0 || u.type !== UnitType.Mage) continue;
      const [x, y] = at(u.x, u.y);
      add(blooms, x, y, 0.9 * size, '#c06cff', 0.6 * flick(u.id, 160));
    }

    if (dark > 0.01) {
      // Lit windows, towers and soldiers' lights go into one small map of the city (a pixel a
      // square), stretched softly over the view: cheap however far out the view is zoomed.
      for (const colony of s.colonies) {
        if (!colony.alive) continue;
        const tx = (colony.tower % s.width) + TOWER_SIZE / 2;
        const ty = ((colony.tower / s.width) | 0) + TOWER_SIZE / 2;
        const [x, y] = at(tx, ty);
        add(lights, x, y, 4.5 * size, '#ffc870', 0.9);
        add(lights, x, y, 2.4 * size, COLONY[(colony.id - 1) % COLONY.length].light, 0.45);
      }
      s.camps.forEach((camp) => {
        if (!camp.alive) return;
        const [x, y] = at((camp.cell % s.width) + 1, ((camp.cell / s.width) | 0) + 1);
        add(lights, x, y, 3.2 * size, '#ff9a40', 0.9 * flick(camp.cell));
      });

      // The night itself: a dim colour over everything, with the lights added back in, laid
      // over the scene by multiplying (so the lights reveal the colours underneath).
      const scale = 4;
      const lw = Math.ceil(W / scale);
      const lh = Math.ceil(H / scale);
      if (!this.lightMap || this.lightMap.width !== lw || this.lightMap.height !== lh) {
        this.lightMap = document.createElement('canvas');
        this.lightMap.width = lw;
        this.lightMap.height = lh;
        this.lightCtx = this.lightMap.getContext('2d') as CanvasRenderingContext2D;
      }
      const lg = this.lightCtx as CanvasRenderingContext2D;
      lg.globalCompositeOperation = 'source-over';
      lg.globalAlpha = 1;
      lg.fillStyle = `rgb(${Math.round(day.r)}, ${Math.round(day.g)}, ${Math.round(day.b)})`;
      lg.fillRect(0, 0, lw, lh);
      lg.globalCompositeOperation = 'lighter';
      for (const list of [lights, blooms]) {
        for (const [x, y, r, color, a] of list) {
          lg.globalAlpha = Math.min(1, a * dark * (list === blooms ? 1.3 : 1));
          lg.drawImage(this.glow(color), (x - r) / scale, (y - r) / scale, (2 * r) / scale, (2 * r) / scale);
        }
      }
      // The city's own lights: a sharp layer for each window, and a wide soft one for the glow
      // over the rooftops.
      const [sharp, wide] = this.cityLights(now, dark);
      lg.imageSmoothingEnabled = true;
      const mw = s.width * size;
      const mh = s.height * size;
      const copies = s.wrap ? [-1, 0, 1] : [0];
      for (const [layer, alpha] of [[sharp, 1], [wide, 0.8]] as const) {
        lg.globalAlpha = alpha * dark;
        for (const ky of copies) {
          for (const kx of copies) {
            const dx = (-ox + kx * mw) / scale;
            const dy = (-oy + ky * mh) / scale;
            if (dx > lw || dy > lh || dx + mw / scale < 0 || dy + mh / scale < 0) continue;
            lg.drawImage(layer, dx, dy, mw / scale, mh / scale);
          }
        }
      }
      lg.globalAlpha = 1;
      lg.globalCompositeOperation = 'source-over';
      g.save();
      g.imageSmoothingEnabled = true;
      g.globalCompositeOperation = 'multiply';
      g.drawImage(this.lightMap, 0, 0, lw, lh, 0, 0, lw * scale, lh * scale);
      g.restore();
    }

    // Bloom: fire and magic shine a little by day, and blaze at night.
    if (blooms.length > 0) {
      g.save();
      g.imageSmoothingEnabled = true;
      g.globalCompositeOperation = 'lighter';
      const strength = 0.22 + 0.3 * dark;
      for (const [x, y, r, color, a] of blooms) {
        g.globalAlpha = Math.min(1, a * strength);
        const rr = r * 0.8;
        g.drawImage(this.glow(color), x - rr, y - rr, 2 * rr, 2 * rr);
      }
      g.restore();
    }
  }

  private drawVignette(): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (!this.vignette || this.vignette.width !== w || this.vignette.height !== h) {
      const v = document.createElement('canvas');
      v.width = w;
      v.height = h;
      const g = v.getContext('2d') as CanvasRenderingContext2D;
      const grad = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.6);
      grad.addColorStop(0, 'rgba(11, 12, 22, 0)');
      grad.addColorStop(1, 'rgba(11, 12, 22, 0.42)');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.vignette = v;
    }
    this.ctx.drawImage(this.vignette, 0, 0);
  }

  /** A melee swing: a bright arc at the point of impact. */
  private drawSlash(e: Effect, p: number, size: number, ox: number, oy: number): void {
    const g = this.ctx;
    const z = this.zoom;
    const cx = this.wx(e.x) * size - ox;
    const cy = this.wy(e.y) * size - oy;
    const r = size * (e.heavy ? 0.75 : 0.45) * (0.6 + p * 0.4);
    const start = -Math.PI * 0.9 + (e.start % 1000) / 300;
    g.globalAlpha = 1 - p;
    g.fillStyle = e.heavy ? PAL.fireLight : PAL.paper;
    const steps = e.heavy ? 9 : 6;
    for (let i = 0; i < steps; i++) {
      const a = start + (i / steps) * Math.PI * 0.9 * Math.min(1, p * 2.5);
      const d = Math.max(1, Math.round(z * (i === steps - 1 ? 1.5 : 1)));
      g.fillRect(Math.round(cx + Math.cos(a) * r - d / 2), Math.round(cy + Math.sin(a) * r - d / 2), d, d);
    }
    g.globalAlpha = 1;
  }

  /** A ring of pixel blocks: range circles and blast fronts. */
  private ring(cx: number, cy: number, radius: number, block: number, color: string, alpha: number): void {
    const g = this.ctx;
    const steps = Math.max(12, Math.floor((2 * Math.PI * radius) / (block * 2.2)));
    g.globalAlpha = alpha;
    g.fillStyle = color;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      g.fillRect(Math.round(cx + Math.cos(a) * radius - block / 2), Math.round(cy + Math.sin(a) * radius - block / 2), block, block);
    }
    g.globalAlpha = 1;
  }

  /** A filled pixel ellipse, built from rows of blocks: round fireballs and puffs of smoke. */
  private disk(cx: number, cy: number, rx: number, ry: number, block: number, color: string): void {
    const g = this.ctx;
    g.fillStyle = color;
    if (rx < block || ry < block) {
      g.fillRect(Math.round(cx - block / 2), Math.round(cy - block / 2), block, block);
      return;
    }
    for (let y = -ry; y <= ry; y += block) {
      const k = 1 - (y * y) / (ry * ry);
      if (k <= 0) continue;
      const half = Math.round((rx * Math.sqrt(k)) / block) * block;
      g.fillRect(Math.round(cx - half), Math.round(cy + y), 2 * half, block);
    }
  }

  /** A line of pixel blocks between two screen points. */
  private pixelLine(x0: number, y0: number, x1: number, y1: number, block: number, color: string): void {
    const g = this.ctx;
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / Math.max(1, block * 0.8)));
    g.fillStyle = color;
    for (let i = 0; i <= steps; i++) {
      const k = i / steps;
      g.fillRect(Math.round(x0 + (x1 - x0) * k - block / 2), Math.round(y0 + (y1 - y0) * k - block / 2), block, block);
    }
  }

  private drawShot(shot: Shot, p: number, now: number, size: number, ox: number, oy: number): void {
    const g = this.ctx;
    const z = this.zoom;
    const x0 = this.wx(shot.x0);
    const y0 = this.wy(shot.y0);
    const sx = x0 * size - ox;
    const sy = y0 * size - oy;
    const ex = (x0 + deltaX(this.state, shot.x0, shot.x1)) * size - ox;
    const ey = (y0 + deltaY(this.state, shot.y0, shot.y1)) * size - oy;
    const along = (q: number): [number, number] => [sx + (ex - sx) * q, sy + (ey - sy) * q];
    const half = Math.max(1, Math.floor(z / 2));
    switch (shot.style) {
      case 'meteor': {
        // A meteor called down from the sky: a burning rock plunging at a slant, a fiery trail
        // behind it, and a red ring on the ground where it will land.
        const fx = ex + 5 * size * (1 - p);
        const fy = ey - 13 * size * (1 - p);
        const ring = size * (1.6 - 0.8 * p);
        g.globalAlpha = 0.35 + 0.35 * p;
        this.ring(ex, ey, ring, z, PAL.bad, 0.9);
        g.globalAlpha = 1;
        for (let i = 1; i <= 6; i++) {
          const q = Math.max(0, p - i * 0.045);
          const tx = ex + 5 * size * (1 - q);
          const ty = ey - 13 * size * (1 - q);
          const b = Math.max(z, Math.round(z * (3.4 - i * 0.4)));
          g.globalAlpha = 0.75 * (1 - i / 7);
          g.fillStyle = i <= 2 ? PAL.fireLight : i <= 4 ? PAL.fire : PAL.stoneLight;
          g.fillRect(Math.round(tx - b / 2), Math.round(ty - b / 2), b, b);
        }
        g.globalAlpha = 1;
        const r = 5 * z;
        g.fillStyle = PAL.ink;
        g.fillRect(Math.round(fx - r / 2) - z, Math.round(fy - r / 2) - z, r + 2 * z, r + 2 * z);
        g.fillStyle = PAL.rockMid;
        g.fillRect(Math.round(fx - r / 2), Math.round(fy - r / 2), r, r);
        g.fillStyle = PAL.fireLight;
        g.fillRect(Math.round(fx - r / 2), Math.round(fy - r / 2), r, z * 2);
        g.fillStyle = '#ffffff';
        g.fillRect(Math.round(fx - r / 2) + z, Math.round(fy - r / 2), z, z);
        break;
      }
      case 'bolt': {
        // A crossbow bolt: a pale streak with a bright point.
        const [hx, hy] = along(p);
        const [tx, ty] = along(Math.max(0, p - 0.28));
        g.globalAlpha = 0.55;
        this.pixelLine(tx, ty, hx, hy, half, PAL.paper);
        g.globalAlpha = 1;
        g.fillStyle = '#ffffff';
        g.fillRect(Math.round(hx - z / 2), Math.round(hy - z / 2), z, z);
        break;
      }
      case 'ion': {
        // The orbital strike. First the lock-on: four brackets spin in and tighten round the
        // target while a thin sighting laser flickers down from orbit. Then the beam slams down:
        // a jagged, ink-edged column of cyan light with a white-hot core and a pale glow round it,
        // and a white splash where it meets the ground.
        const charge = Math.min(1, p / 0.55);
        const blink = Math.floor(now / 60) % 2 === 0;
        const r = size * (1.8 - 1.1 * charge);
        const spin = charge * Math.PI;
        for (let i = 0; i < 4; i++) {
          const ang = spin + (i * Math.PI) / 2 + Math.PI / 4;
          const bx = Math.round(ex + Math.cos(ang) * r);
          const by = Math.round(ey + Math.sin(ang) * r * 0.6);
          g.fillStyle = PAL.ink;
          g.fillRect(bx - 2 * z, by - 2 * z, 4 * z, 4 * z);
          g.fillStyle = blink ? PAL.science : '#ffffff';
          g.fillRect(bx - z, by - z, 2 * z, 2 * z);
        }
        // The crosshair at the centre.
        g.fillStyle = charge >= 1 || blink ? PAL.bad : PAL.fireLight;
        g.fillRect(Math.round(ex - 3 * z), Math.round(ey), 2 * z, z);
        g.fillRect(Math.round(ex + 2 * z), Math.round(ey), 2 * z, z);
        g.fillRect(Math.round(ex), Math.round(ey - 3 * z), z, 2 * z);
        g.fillRect(Math.round(ex), Math.round(ey + 2 * z), z, 2 * z);
        if (p < 0.55) {
          if (blink) {
            g.globalAlpha = 0.7;
            g.fillStyle = PAL.science;
            g.fillRect(Math.round(ex), Math.round(sy), Math.max(1, Math.round(half / 2)), Math.round(ey - sy));
            g.globalAlpha = 1;
          }
          break;
        }
        const q = (p - 0.55) / 0.45;
        const grow = Math.min(1, q * 5);
        const wide = Math.max(3, Math.round(size * 0.8 * grow * (1 - q * 0.35)));
        const top = Math.round(sy);
        const height = Math.round(ey - sy);
        g.globalAlpha = 0.3;
        g.fillStyle = PAL.scienceLight;
        g.fillRect(Math.round(ex - wide * 1.4), top, Math.round(wide * 2.8), height);
        g.globalAlpha = 1;
        // The column in stacked slabs, each nudged a pixel or so: it crackles instead of standing still.
        const slab = 4 * z;
        for (let yy = 0; yy < height; yy += slab) {
          const jit = Math.floor(hash2(Math.floor(now / 50), yy, 7) * 3) - 1;
          const left = Math.round(ex - wide / 2 + jit * z);
          const h = Math.min(slab, height - yy);
          g.fillStyle = PAL.ink;
          g.fillRect(left - z, top + yy, wide + 2 * z, h);
          g.fillStyle = PAL.science;
          g.fillRect(left, top + yy, wide, h);
          g.fillStyle = '#ffffff';
          g.fillRect(Math.round(left + wide / 3), top + yy, Math.max(z, Math.round(wide / 3)), h);
        }
        this.disk(ex, ey, wide * 1.3, wide * 0.55, z, '#ffffff');
        this.disk(ex, ey, wide * 0.8, wide * 0.35, z, PAL.scienceLight);
        break;
      }
      case 'flare': {
        // A Beacon's flare: a burning ball on a high arc, dropping a trail of pixel sparks.
        const lift = (q: number) => Math.sin(q * Math.PI) * size * 0.9;
        for (let i = 3; i >= 1; i--) {
          const q = Math.max(0, p - i * 0.08);
          const [tx, ty] = along(q);
          g.fillStyle = i === 1 ? PAL.fire : i === 2 ? PAL.bad : PAL.fireLight;
          g.fillRect(Math.round(tx - half / 2), Math.round(ty - lift(q) - half / 2), half, half);
        }
        const [hx, hy0] = along(p);
        const hy = hy0 - lift(p);
        g.fillStyle = PAL.ink;
        g.fillRect(Math.round(hx - z - half), Math.round(hy - z - half), 2 * (z + half), 2 * (z + half));
        g.fillStyle = PAL.fire;
        g.fillRect(Math.round(hx - z), Math.round(hy - z), 2 * z, 2 * z);
        g.fillStyle = PAL.fireLight;
        g.fillRect(Math.round(hx - half), Math.round(hy - half), half, half);
        break;
      }
      case 'arrow': {
        // An arrow on a shallow arc: wooden shaft, stone tip, white fletching.
        const lift = (q: number) => Math.sin(q * Math.PI) * size * 0.45;
        const [hx, hy0] = along(p);
        const [tx, ty0] = along(Math.max(0, p - 0.14));
        const hy = hy0 - lift(p);
        const ty = ty0 - lift(Math.max(0, p - 0.14));
        this.pixelLine(tx, ty, hx, hy, half, PAL.trunk);
        g.fillStyle = PAL.stoneLight;
        g.fillRect(Math.round(hx - half), Math.round(hy - half), 2 * half, 2 * half);
        g.fillStyle = PAL.paper;
        g.fillRect(Math.round(tx - half), Math.round(ty - half), half, half);
        break;
      }
      case 'flak': {
        // A burst of tracer rounds climbing to the aircraft: three bright dashes, one after another.
        for (let k = 0; k < 3; k++) {
          const q = p * 1.35 - k * 0.17;
          if (q <= 0 || q > 1) continue;
          const [hx, hy] = along(q);
          const [tx, ty] = along(Math.max(0, q - 0.1));
          this.pixelLine(tx, ty, hx, hy, z, PAL.fire);
          g.fillStyle = '#fff6c8';
          g.fillRect(Math.round(hx - z), Math.round(hy - z), 2 * z, 2 * z);
        }
        break;
      }
      case 'ballista': {
        // A heavy bolt: a long dark shaft with a bright head and a white wake.
        const [hx, hy] = along(p);
        const [tx, ty] = along(Math.max(0, p - 0.2));
        const [wx, wy] = along(Math.max(0, p - 0.45));
        g.globalAlpha = 0.35;
        this.pixelLine(wx, wy, tx, ty, half, PAL.paper);
        g.globalAlpha = 1;
        this.pixelLine(tx, ty, hx, hy, z, PAL.trunk);
        g.fillStyle = PAL.paper;
        g.fillRect(Math.round(hx - z), Math.round(hy - z), 2 * z, 2 * z);
        break;
      }
      case 'spear': {
        // A slim spear flying fast along the whole line, piercing everything on it: a short
        // faint wake, a one-pixel wooden shaft about half a square long, and a small iron head.
        const [hx, hy] = along(p);
        const len = Math.hypot(ex - sx, ey - sy) || 1;
        const ux = (ex - sx) / len;
        const uy = (ey - sy) / len;
        const shaft = Math.min(size * 0.6, p * len);
        const tx = hx - ux * shaft;
        const ty = hy - uy * shaft;
        const [wx, wy] = along(Math.max(0, p - 0.18));
        g.globalAlpha = 0.25;
        this.pixelLine(wx, wy, tx, ty, half, PAL.paper);
        g.globalAlpha = 1;
        this.pixelLine(tx, ty, hx, hy, z, PAL.trunk);
        // The head: two pixels of iron with a bright tip.
        for (let k = 0; k <= 2; k++) {
          g.fillStyle = k === 2 ? '#ffffff' : PAL.stoneLight;
          g.fillRect(Math.round(hx + ux * k * z - half), Math.round(hy + uy * k * z - half), z, z);
        }
        break;
      }
      case 'tesla':
      case 'lightning': {
        // A jagged bolt that flickers between two shapes, with a glow round it. Tesla arcs are
        // electric blue.
        const flicker = Math.floor(now / 50) % 2;
        const tesla = shot.style === 'tesla';
        let px = sx;
        let py = sy;
        const segments = 6;
        g.globalAlpha = 1 - p * 0.6;
        for (let i = 1; i <= segments; i++) {
          const k = i / segments;
          const jitter = i === segments ? 0 : (hash2(shot.start + flicker, i, 7) - 0.5) * size * 0.9;
          const nx = sx + (ex - sx) * k + jitter * ((ey - sy) / (Math.hypot(ex - sx, ey - sy) || 1));
          const ny = sy + (ey - sy) * k - jitter * ((ex - sx) / (Math.hypot(ex - sx, ey - sy) || 1));
          this.pixelLine(px, py, nx, ny, Math.max(3, 2 * z), tesla ? 'rgba(122, 215, 255, 0.3)' : 'rgba(255, 243, 106, 0.25)');
          this.pixelLine(px, py, nx, ny, Math.max(2, z), tesla ? PAL.scienceLight : PAL.spark);
          this.pixelLine(px, py, nx, ny, half, '#ffffff');
          px = nx;
          py = ny;
        }
        g.globalAlpha = 1;
        break;
      }
      case 'magic': {
        // A fireball of violet light on a gentle arc, trailing sparks.
        const lift = (q: number) => Math.sin(q * Math.PI) * size * 0.6;
        for (let i = 4; i >= 1; i--) {
          const q = Math.max(0, p - i * 0.06);
          const [qx, qy] = along(q);
          g.globalAlpha = 0.6 * (1 - i / 5);
          g.fillStyle = i % 2 ? PAL.void : '#ffd6ff';
          g.fillRect(Math.round(qx - half), Math.round(qy - lift(q) - half), 2 * half, 2 * half);
        }
        g.globalAlpha = 1;
        const [hx, hy0] = along(p);
        const hy = hy0 - lift(p);
        const pulse = Math.floor(now / 70) % 2;
        g.fillStyle = 'rgba(192, 108, 255, 0.35)';
        g.fillRect(Math.round(hx - 2.5 * z), Math.round(hy - 2.5 * z), 5 * z, 5 * z);
        g.fillStyle = PAL.void;
        g.fillRect(Math.round(hx - 1.5 * z), Math.round(hy - 1.5 * z), 3 * z, 3 * z);
        g.fillStyle = pulse ? '#ffffff' : '#ffd6ff';
        g.fillRect(Math.round(hx - z / 2), Math.round(hy - z / 2), z, z);
        break;
      }
      case 'hex': {
        // A spiral of green motes winding towards its victim.
        const len = Math.hypot(ex - sx, ey - sy) || 1;
        const nx = -(ey - sy) / len;
        const ny = (ex - sx) / len;
        for (let i = 0; i < 7; i++) {
          const q = Math.max(0, p - i * 0.05);
          const [qx, qy] = along(q);
          const swirl = Math.sin(q * 14 + i) * size * 0.35 * (1 - q * 0.5);
          g.globalAlpha = 1 - i / 8;
          g.fillStyle = i % 2 ? PAL.holy : PAL.holyLight;
          g.fillRect(Math.round(qx + nx * swirl - half), Math.round(qy + ny * swirl - half), 2 * half, 2 * half);
        }
        g.globalAlpha = 1;
        break;
      }
      case 'sniper': {
        // A crack and a hair-thin tracer straight to the target, fading fast.
        const reach = Math.min(1, p * 4);
        const [hx, hy] = along(reach);
        g.globalAlpha = 1 - p;
        this.pixelLine(sx, sy, hx, hy, half, PAL.paper);
        g.fillStyle = '#ffffff';
        g.fillRect(Math.round(hx - z / 2), Math.round(hy - z / 2), z, z);
        if (p < 0.25) {
          g.fillStyle = PAL.fireLight;
          g.fillRect(Math.round(sx - z), Math.round(sy - z), 2 * z, 2 * z);
        }
        g.globalAlpha = 1;
        break;
      }
      case 'rail': {
        // An instant beam down the whole line: wide and blinding, then thinning out.
        const fade = 1 - p;
        const wide = Math.max(1, Math.round(z * 3 * fade));
        g.globalAlpha = 0.35 * fade;
        this.pixelLine(sx, sy, ex, ey, wide + 2 * z, PAL.science);
        g.globalAlpha = fade;
        this.pixelLine(sx, sy, ex, ey, Math.max(1, wide), PAL.scienceLight);
        this.pixelLine(sx, sy, ex, ey, Math.max(1, Math.round(wide / 2)), '#ffffff');
        g.globalAlpha = 1;
        // Rings ripple along it.
        for (let i = 1; i < 6; i++) {
          const [rx, ry] = along(i / 6);
          this.ring(rx, ry, size * (0.2 + p * 0.5), z, PAL.science, 0.5 * fade);
        }
        break;
      }
      case 'gun': {
        // A short yellow tracer.
        const [hx, hy] = along(p);
        const [tx, ty] = along(Math.max(0, p - 0.35));
        this.pixelLine(tx, ty, hx, hy, half, PAL.spark);
        break;
      }
      case 'flame': {
        // A roaring stream of fire: blobs pouring from the nozzle, growing and reddening as they go.
        for (let i = 0; i < 7; i++) {
          const q = Math.min(1, p * 1.6 - i * 0.09);
          if (q <= 0) continue;
          const [qx, qy] = along(q);
          const b = Math.max(z, Math.round(z * (1 + q * 2.2)));
          const wobble = (hash2(shot.start, i, 3) - 0.5) * size * 0.3 * q;
          g.globalAlpha = 0.9 - p * 0.6;
          g.fillStyle = q < 0.35 ? '#ffffff' : q < 0.7 ? PAL.fireLight : PAL.fire;
          g.fillRect(Math.round(qx - b / 2 + wobble), Math.round(qy - b / 2 - wobble), b, b);
        }
        g.globalAlpha = 1;
        break;
      }
      case 'rocket':
      case 'sam': {
        // A rocket on a flat, fast path: a pale body, a flickering flame and a smoke trail.
        const [hx, hy] = along(p);
        for (let i = 1; i <= 6; i++) {
          const [qx, qy] = along(Math.max(0, p - i * 0.06));
          const b = Math.max(z, Math.round(z * (0.6 + i * 0.35)));
          g.globalAlpha = 0.5 * (1 - i / 7);
          g.fillStyle = i <= 1 ? PAL.fireLight : PAL.stoneLight;
          g.fillRect(Math.round(qx - b / 2), Math.round(qy - b / 2), b, b);
        }
        g.globalAlpha = 1;
        const [bx, by] = along(Math.max(0, p - 0.08));
        this.pixelLine(bx, by, hx, hy, Math.max(2, z) + 2, PAL.ink);
        this.pixelLine(bx, by, hx, hy, Math.max(2, z), shot.style === 'sam' ? PAL.paper : PAL.metal);
        g.fillStyle = Math.floor(now / 50) % 2 ? PAL.fire : PAL.fireLight;
        g.fillRect(Math.round(bx - z), Math.round(by - z), 2 * z, 2 * z);
        g.fillStyle = shot.style === 'sam' ? PAL.bad : PAL.fire;
        g.fillRect(Math.round(hx - z / 2), Math.round(hy - z / 2), z, z);
        break;
      }
      case 'cannon':
      case 'missile':
      case 'mortar':
      case 'napalm':
      case 'rock': {
        // A shell or boulder on an arc, with its shadow on the ground and a puff of smoke behind.
        // Mortar shells climb high; napalm canisters trail fire.
        const height = shot.style === 'rock' ? 2.2 : shot.style === 'missile' ? 6 : shot.style === 'mortar' ? 5 : shot.style === 'napalm' ? 3 : 1.4;
        const lift = (q: number) => Math.sin(q * Math.PI) * size * height;
        const r = shot.style === 'rock' || shot.style === 'mortar' ? 3 * z : 2 * z;
        const [x, y] = along(p);
        g.fillStyle = 'rgba(18, 19, 31, 0.35)';
        g.fillRect(Math.round(x - r / 2), Math.round(y - z / 2), r, z);
        if (shot.style !== 'rock') {
          for (let i = 1; i <= 4; i++) {
            const q = Math.max(0, p - i * 0.07);
            const [qx, qy] = along(q);
            const b = Math.max(z, Math.round(z * (0.8 + i * 0.4)));
            g.globalAlpha = 0.45 * (1 - i / 5);
            g.fillStyle = shot.style === 'napalm' ? (i <= 2 ? PAL.fireLight : PAL.fire) : PAL.stoneLight;
            g.fillRect(Math.round(qx - b / 2), Math.round(qy - lift(q) - b / 2), b, b);
          }
          g.globalAlpha = 1;
        }
        const top = Math.round(y - lift(p) - r / 2);
        const left = Math.round(x - r / 2);
        g.fillStyle = PAL.ink;
        g.fillRect(left - 1, top - 1, r + 2, r + 2);
        g.fillStyle = shot.style === 'rock' ? PAL.rockMid : shot.style === 'napalm' ? PAL.fire : PAL.metal;
        g.fillRect(left, top, r, r);
        // A highlight that tumbles round as it flies.
        const spin = Math.floor(p * 8) % 4;
        g.fillStyle = shot.style === 'rock' ? PAL.rockLight : PAL.stoneLight;
        g.fillRect(left + (spin === 1 || spin === 2 ? r - z : 0), top + (spin >= 2 ? r - z : 0), z, z);
        break;
      }
    }
  }

  /**
   * Missiles and nukes in the air, drawn from the simulation so they land exactly when they hit:
   * a target marker on the ground (growing more solid as the warhead nears), and the warhead
   * itself climbing, arcing and plunging, with a flame and a trail of smoke.
   */
  private drawStrikes(now: number, size: number, ox: number, oy: number): void {
    const s = this.state;
    if (s.strikes.length === 0) return;
    const g = this.ctx;
    const z = this.zoom;
    const frac = Math.min(1, Math.max(0, (now - this.tickAt) / this.tickMs));
    for (const st of s.strikes) {
      const p = Math.max(0, Math.min(1, (s.tick + frac - st.launch) / Math.max(1, st.land - st.launch)));
      if (st.meteor) {
        this.drawMeteor(st, p, now, size, ox, oy);
        continue;
      }
      const tx = this.wx(st.x) * size - ox;
      const ty = this.wy(st.y) * size - oy;
      const color = st.nuke ? PAL.gold : PAL.bad;
      // The target marker: a shrinking ring and a blinking crosshair.
      const blink = Math.floor(now / (st.nuke ? 140 : 200)) % 2 === 0;
      this.ring(tx, ty, st.radius * size * (1.15 - 0.3 * p), z, color, 0.3 + 0.5 * p);
      if (st.nuke) this.ring(tx, ty, st.radius * size * 0.55, z, PAL.ink, 0.4 + 0.4 * p);
      const arm = Math.round(size * 0.7);
      const gap = Math.round(size * 0.25);
      g.globalAlpha = blink ? 1 : 0.55;
      g.fillStyle = PAL.ink;
      g.fillRect(Math.round(tx - arm) - 1, Math.round(ty - z / 2) - 1, arm - gap + 2, z + 2);
      g.fillRect(Math.round(tx + gap) - 1, Math.round(ty - z / 2) - 1, arm - gap + 2, z + 2);
      g.fillRect(Math.round(tx - z / 2) - 1, Math.round(ty - arm) - 1, z + 2, arm - gap + 2);
      g.fillRect(Math.round(tx - z / 2) - 1, Math.round(ty + gap) - 1, z + 2, arm - gap + 2);
      g.fillStyle = color;
      g.fillRect(Math.round(tx - arm), Math.round(ty - z / 2), arm - gap, z);
      g.fillRect(Math.round(tx + gap), Math.round(ty - z / 2), arm - gap, z);
      g.fillRect(Math.round(tx - z / 2), Math.round(ty - arm), z, arm - gap);
      g.fillRect(Math.round(tx - z / 2), Math.round(ty + gap), z, arm - gap);
      g.globalAlpha = 1;

      // The warhead.
      const x0 = this.wx(st.x0);
      const y0 = this.wy(st.y0);
      const sx = x0 * size - ox;
      const sy = y0 * size - oy;
      const ex = (x0 + deltaX(s, st.x0, st.x)) * size - ox;
      const ey = (y0 + deltaY(s, st.y0, st.y)) * size - oy;
      const height = size * (st.nuke ? 10 : 7);
      const at = (q: number): [number, number] => [sx + (ex - sx) * q, sy + (ey - sy) * q - Math.sin(q * Math.PI) * height];
      // Smoke behind it, oldest and widest last.
      for (let i = 12; i >= 1; i--) {
        const q = p - i * 0.022;
        if (q < 0) continue;
        const [qx, qy] = at(q);
        const b = Math.max(z, Math.round(z * (1 + i * 0.35)));
        g.globalAlpha = 0.55 * (1 - i / 13);
        g.fillStyle = i <= 2 ? PAL.fireLight : i <= 4 ? PAL.paper : PAL.stoneLight;
        g.fillRect(Math.round(qx - b / 2), Math.round(qy - b / 2), b, b);
      }
      g.globalAlpha = 1;
      const [hx, hy] = at(p);
      const [bx0, by0] = at(Math.max(0, p - 0.02));
      const dx = hx - bx0;
      const dy = hy - by0;
      const len = Math.hypot(dx, dy) || 1;
      const body = (st.nuke ? 7 : 5) * z;
      const bx = hx - (dx / len) * body;
      const by = hy - (dy / len) * body;
      const thick = Math.max(3, Math.round(z * (st.nuke ? 2.6 : 1.8)));
      // A soft halo, so it stands out against forest and city alike.
      g.fillStyle = Math.floor(now / 120) % 2 === 0 ? 'rgba(255, 255, 255, 0.35)' : 'rgba(255, 107, 107, 0.3)';
      g.fillRect(Math.round((bx + hx) / 2 - body * 0.7), Math.round((by + hy) / 2 - body * 0.7), Math.round(body * 1.4), Math.round(body * 1.4));
      const flame = Math.floor(now / 50) % 2 === 0;
      const fl = (flame ? 3 : 2.2) * z * (st.nuke ? 1.3 : 1);
      g.fillStyle = PAL.fire;
      g.fillRect(Math.round(bx - fl / 2), Math.round(by - fl / 2), Math.round(fl), Math.round(fl));
      g.fillStyle = flame ? '#ffffff' : PAL.fireLight;
      g.fillRect(Math.round(bx - fl / 4), Math.round(by - fl / 4), Math.round(fl / 2), Math.round(fl / 2));
      this.pixelLine(bx, by, hx, hy, thick + 2, PAL.ink);
      this.pixelLine(bx, by, hx, hy, thick, st.nuke ? PAL.gold : PAL.paper);
      if (st.nuke) {
        // Black bands on the yellow body.
        for (const k of [0.35, 0.65]) {
          g.fillStyle = PAL.ink;
          g.fillRect(Math.round(bx + (hx - bx) * k - z / 2), Math.round(by + (hy - by) * k - z / 2), z, z);
        }
      }
      const nose = Math.round(z * (st.nuke ? 2.6 : 2));
      g.fillStyle = st.nuke ? PAL.ink : PAL.bad;
      g.fillRect(Math.round(hx - nose / 2), Math.round(hy - nose / 2), nose, nose);
      // Its shadow, sliding over the ground.
      const gx = sx + (ex - sx) * p;
      const gy = sy + (ey - sy) * p;
      g.fillStyle = 'rgba(18, 19, 31, 0.3)';
      g.fillRect(Math.round(gx - z), Math.round(gy - z / 2), 2 * z, z);
    }
  }

  private drawBlast(e: Effect, p: number, size: number, ox: number, oy: number): void {
    const g = this.ctx;
    const z = this.zoom;
    const cx = this.wx(e.x) * size - ox;
    const cy = this.wy(e.y) * size - oy;
    const radius = (e.radius ?? 1) * size;
    switch (e.style) {
      case 'fire': {
        // Flames licking out across the whole reach.
        const n = 18;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + e.start * 0.001;
          const d = radius * (0.35 + 0.65 * hash2(Math.floor(e.start), i, 3)) * (0.6 + 0.4 * p);
          const b = Math.max(z, Math.round((1 - p) * 3) * z);
          g.fillStyle = p < 0.3 ? PAL.fireLight : p < 0.7 ? PAL.fire : PAL.bad;
          g.fillRect(Math.round(cx + Math.cos(a) * d - b / 2), Math.round(cy + Math.sin(a) * d - b / 2 - p * size * 0.5), b, b);
        }
        break;
      }
      case 'frost':
        this.ring(cx, cy, radius * (0.3 + 0.7 * p), z, PAL.ice, 1 - p);
        this.ring(cx, cy, radius * (0.15 + 0.55 * p), z, PAL.iceDark, (1 - p) * 0.6);
        break;
      case 'emp': {
        // A shockwave of blue light racing out, with a second ring close behind.
        if (p < 0.12) {
          g.globalAlpha = 0.5 * (1 - p / 0.12);
          this.disk(cx, cy, radius * 0.5, radius * 0.4, Math.max(2, 2 * z), '#ffffff');
          g.globalAlpha = 1;
        }
        this.ring(cx, cy, radius * (0.2 + 0.9 * p), Math.max(z, Math.round((1 - p) * 3) * z), PAL.scienceLight, 1 - p);
        this.ring(cx, cy, radius * Math.max(0, 0.9 * p - 0.1), z, PAL.science, (1 - p) * 0.7);
        break;
      }
      case 'meteor': {
        // A burning rock lands: a white-hot burst, a ring of fire, and molten clods flying out,
        // all in solid art pixels on the map's grid.
        if (p < 0.15) this.disk(this.snap(cx, ox), this.snap(cy, oy), radius * (0.5 + p * 3), radius * (0.4 + p * 2.4), z, '#ffffff');
        else if (p < 0.35) this.disk(this.snap(cx, ox), this.snap(cy, oy), radius * 0.8, radius * 0.6, z, PAL.fireLight);
        const ringR = radius * (0.4 + 0.9 * p);
        const steps = 16;
        for (let i = 0; i < steps; i++) {
          if (p > 0.6 && i % 2 === 1) continue;
          const a = (i / steps) * Math.PI * 2;
          this.artPixel(cx + Math.cos(a) * ringR, cy + Math.sin(a) * ringR * 0.75, 1, 1, p < 0.4 ? PAL.fireLight : PAL.fire, ox, oy);
        }
        for (let i = 0; i < 12; i++) {
          if (p > 0.7 && i % 2 === 1) continue;
          const a = (i / 12) * Math.PI * 2 + hash2(Math.floor(e.start), i, 1);
          const d = radius * (0.3 + 1.1 * p) * (0.7 + 0.5 * hash2(Math.floor(e.start), i, 2));
          const lift = Math.sin(p * Math.PI) * size * 0.8;
          const b = p < 0.5 ? 2 : 1;
          this.artPixel(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.7 - lift, b, b, i % 3 === 0 ? PAL.fireLight : i % 3 === 1 ? PAL.fire : PAL.rockDark, ox, oy);
        }
        break;
      }
      case 'fear': {
        // A dark ripple of dread rolling outwards, with ghostly wisps rising.
        this.ring(cx, cy, radius * (0.2 + 0.85 * p), Math.max(z, Math.round((1 - p) * 3) * z), PAL.voidDark, 1 - p);
        this.ring(cx, cy, radius * (0.1 + 0.6 * p), z, PAL.void, (1 - p) * 0.7);
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          g.globalAlpha = 1 - p;
          g.fillStyle = i % 2 ? PAL.void : PAL.paper;
          g.fillRect(Math.round(cx + Math.cos(a) * radius * 0.6 - z / 2), Math.round(cy + Math.sin(a) * radius * 0.6 - p * size - z / 2), z, 2 * z);
        }
        g.globalAlpha = 1;
        break;
      }
      case 'quake': {
        // The ground heaves: a ring of cracked earth and dust racing out, and rocks jolted up.
        const front = radius * Math.min(1, p * 1.4);
        const n = Math.max(24, Math.round(radius / size) * 6);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + hash2(Math.floor(e.start), i, 2) * 0.2;
          const jolt = Math.sin(Math.min(1, p * 3) * Math.PI) * z * 2 * hash2(Math.floor(e.start), i, 6);
          g.globalAlpha = Math.max(0, 1 - p);
          g.fillStyle = i % 3 === 0 ? PAL.rockLight : i % 3 === 1 ? PAL.trunk : PAL.rockDark;
          const px = Math.round(cx + Math.cos(a) * front - z);
          const py = Math.round(cy + Math.sin(a) * front * 0.7 - jolt - z);
          g.fillRect(px, py, 2 * z, 2 * z);
          g.globalAlpha = Math.max(0, 0.5 * (1 - p));
          g.fillStyle = PAL.stoneLight;
          g.fillRect(Math.round(px - Math.cos(a) * 3 * z), Math.round(py - Math.sin(a) * 2 * z - 2 * z), 3 * z, 2 * z);
        }
        g.globalAlpha = 1;
        break;
      }
      case 'terrain': {
        // Dust and clods as the land is reshaped.
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          const d = radius * (0.3 + 0.7 * p);
          g.globalAlpha = 1 - p;
          g.fillStyle = i % 2 ? PAL.rockLight : PAL.trunk;
          g.fillRect(Math.round(cx + Math.cos(a) * d - z / 2), Math.round(cy + Math.sin(a) * d - p * size * 0.5 - z / 2), z, z);
        }
        g.globalAlpha = 1;
        break;
      }
      case 'flak': {
        // A flak burst in the sky: a hot flash, shrapnel flying out, and black smoke that hangs,
        // swells and drifts up as it thins.
        const seed = Math.floor(e.start);
        if (p < 0.18) {
          const f = Math.round((1 + 2 * (1 - p / 0.18)) * z);
          g.fillStyle = '#fff6c8';
          g.fillRect(Math.round(cx - f), Math.round(cy - f), 2 * f, 2 * f);
          g.fillStyle = PAL.fireLight;
          g.fillRect(Math.round(cx - f - z), Math.round(cy - z), 2 * f + 2 * z, 2 * z);
          g.fillRect(Math.round(cx - z), Math.round(cy - f - z), 2 * z, 2 * f + 2 * z);
        }
        for (let i = 0; i < 5; i++) {
          const a = hash2(seed, i, 7) * Math.PI * 2;
          const d = radius * 0.45 * hash2(seed, i, 8) * (0.4 + 0.6 * Math.min(1, p * 4));
          const b = Math.round((1.5 + 1.5 * Math.min(1, p * 3) + hash2(seed, i, 9)) * z);
          const px = Math.round(cx + Math.cos(a) * d - b / 2);
          const py = Math.round(cy + Math.sin(a) * d * 0.7 - p * size * 0.5 - b / 2);
          g.globalAlpha = 0.85 * (1 - p) * Math.min(1, p * 8);
          g.fillStyle = i % 2 ? '#3a3a42' : '#55555e';
          g.fillRect(px, py, b, b);
          g.fillStyle = '#74747e';
          g.fillRect(px, py, b, z);
        }
        if (p < 0.55) {
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2 + hash2(seed, i, 3);
            const d = radius * (0.3 + 1.1 * (p / 0.55));
            g.globalAlpha = 1 - p / 0.55;
            g.fillStyle = i % 2 ? PAL.fire : PAL.fireLight;
            g.fillRect(Math.round(cx + Math.cos(a) * d - z / 2), Math.round(cy + Math.sin(a) * d * 0.8 + p * size * 0.4 - z / 2), z, z);
          }
        }
        g.globalAlpha = 1;
        break;
      }
      case 'tesla':
        // A crackle of sparks around the coil.
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2 + e.start * 0.01;
          const d = radius * (0.3 + 0.5 * hash2(Math.floor(e.start), i, 5));
          g.globalAlpha = 1 - p;
          g.fillStyle = i % 2 ? PAL.scienceLight : '#ffffff';
          g.fillRect(Math.round(cx + Math.cos(a) * d - z / 2), Math.round(cy + Math.sin(a) * d - z / 2), z, z);
        }
        g.globalAlpha = 1;
        break;
      case 'napalm': {
        // A splash of burning jelly.
        const n = 14;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          const d = radius * (0.3 + 0.7 * hash2(Math.floor(e.start), i, 4)) * Math.min(1, p * 3);
          const b = Math.max(z, Math.round((1 - p) * 3) * z);
          g.fillStyle = i % 3 === 0 ? PAL.fireLight : i % 3 === 1 ? PAL.fire : PAL.bad;
          g.fillRect(Math.round(cx + Math.cos(a) * d - b / 2), Math.round(cy + Math.sin(a) * d * 0.7 - b / 2), b, b);
        }
        break;
      }
      case 'heal': {
        // Green crosses rising.
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          const d = radius * 0.6 * hash2(Math.floor(e.start), i, 9);
          const x = Math.round(cx + Math.cos(a) * d);
          const y = Math.round(cy + Math.sin(a) * d - p * size);
          g.globalAlpha = 1 - p;
          g.fillStyle = PAL.holy;
          g.fillRect(x - z, y - 3 * z, 2 * z, 6 * z);
          g.fillRect(x - 3 * z, y - z, 6 * z, 2 * z);
          g.globalAlpha = 1;
        }
        break;
      }
      case 'magic': {
        // A violet burst: a flash, then a ring of sparks flying out.
        if (p < 0.2) {
          const r = radius * (0.5 + p * 2.5);
          g.fillStyle = '#ffd6ff';
          g.fillRect(Math.round(cx - r / 2), Math.round(cy - r / 2), Math.round(r), Math.round(r));
        }
        this.ring(cx, cy, radius * (0.3 + 0.7 * p), Math.max(z, Math.round((1 - p) * 2) * z), PAL.void, 1 - p);
        this.ring(cx, cy, radius * (0.15 + 0.5 * p), z, '#ffd6ff', (1 - p) * 0.7);
        break;
      }
      case 'hex': {
        // Green runes circling the bewitched unit, rising.
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2 + p * 5;
          const d = radius * size * 0 + radius * (0.4 + 0.6 * (1 - p));
          const x = Math.round(cx + Math.cos(a) * d);
          const y = Math.round(cy + Math.sin(a) * d * 0.6 - p * size * 0.8);
          g.globalAlpha = 1 - p;
          g.fillStyle = i % 2 ? PAL.holy : PAL.void;
          g.fillRect(x - z, y - z, 2 * z, 2 * z);
        }
        g.globalAlpha = 1;
        break;
      }
      case 'nuke': {
        // A blinding round fireball, a shockwave racing out, and a mushroom cloud that climbs,
        // darkens from fire to smoke, and drifts away.
        const b = Math.max(2, 2 * z);
        const seed = Math.floor(e.start);
        if (p < 0.55) {
          const r1 = radius * (0.35 + Math.min(1, p * 5) * 0.65);
          g.globalAlpha = Math.min(1, 1.5 - p * 2.6);
          this.disk(cx, cy, r1, r1 * 0.8, b, p < 0.1 ? '#ffffff' : PAL.fire);
          this.disk(cx, cy, r1 * 0.72, r1 * 0.58, b, p < 0.2 ? '#ffffff' : PAL.fireLight);
          this.disk(cx, cy, r1 * 0.38, r1 * 0.3, b, '#ffffff');
          g.globalAlpha = 1;
        }
        this.ring(cx, cy, radius * (0.4 + p * 2.2), Math.max(z, Math.round((1 - p) * 4) * z), PAL.paper, Math.max(0, 0.9 - p));
        this.ring(cx, cy, radius * (0.3 + p * 1.6), Math.max(z, Math.round((1 - p) * 3) * z), PAL.fire, Math.max(0, 0.7 - p));
        const rise = Math.min(1, p * 1.5);
        const capY = cy - rise * size * 7;
        const capR = size * (1.4 + rise * 2.8);
        const fade = p > 0.7 ? 1 - (p - 0.7) / 0.3 : 1;
        const hot = p < 0.3;
        const warm = p < 0.55;
        g.globalAlpha = 0.9 * fade;
        // The stem: a column of puffs, narrowing as it climbs.
        for (let k = 0; k <= 6; k++) {
          const q = k / 6;
          const py = cy + (capY - cy) * q;
          const pr = size * (1.1 - 0.45 * q);
          this.disk(cx + (hash2(seed, k, 5) - 0.5) * size * 0.3, py, pr, pr * 0.8, b, hot ? PAL.fire : warm ? PAL.rockLight : PAL.rockMid);
        }
        // The cap: a ring of overlapping puffs around a bright (then sooty) heart.
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * Math.PI * 2;
          const pr = capR * (0.4 + 0.2 * hash2(seed, i, 13));
          const px = cx + Math.cos(a) * capR * 0.6;
          const py = capY + Math.sin(a) * capR * 0.28;
          this.disk(px, py, pr, pr * 0.75, b, hot ? (i % 2 ? PAL.fire : PAL.fireLight) : warm ? (i % 2 ? PAL.fire : PAL.rockLight) : i % 2 ? PAL.rockLight : PAL.rockMid);
        }
        this.disk(cx, capY - capR * 0.1, capR * 0.6, capR * 0.4, b, hot ? '#ffffff' : warm ? PAL.fireLight : PAL.stoneLight);
        g.globalAlpha = 1;
        break;
      }
      case 'cannon':
      default: {
        // A flash, a fireball, then a ring of smoke.
        if (p < 0.25) {
          const r = radius * (0.4 + p * 2);
          g.fillStyle = PAL.fireLight;
          g.fillRect(Math.round(cx - r / 2), Math.round(cy - r / 2), Math.round(r), Math.round(r));
          g.fillStyle = PAL.fire;
          g.fillRect(Math.round(cx - r / 4), Math.round(cy - r / 4), Math.round(r / 2), Math.round(r / 2));
        }
        this.ring(cx, cy, radius * (0.4 + 0.6 * p), Math.max(z, Math.round((1 - p) * 3) * z), p < 0.4 ? PAL.fire : PAL.rockLight, 1 - p);
        break;
      }
    }
  }

  /** Snap a screen position onto the map's art-pixel grid, so effects line up with the sprites. */
  private snap(v: number, origin: number): number {
    const z = this.zoom;
    return Math.round((v + origin) / z) * z - origin;
  }

  /** One art pixel (or a block of them) on the map's pixel grid. */
  private artPixel(x: number, y: number, w: number, h: number, color: string, ox: number, oy: number): void {
    const z = this.zoom;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(this.snap(x, ox), this.snap(y, oy), w * z, h * z);
  }

  /** A tiny pixel-art pattern (rows of letters, '.' clear), its top-left at a screen point, on the map's grid. */
  private pattern(rows: string[], colors: Record<string, string>, x: number, y: number, ox: number, oy: number): void {
    const g = this.ctx;
    const z = this.zoom;
    const left = this.snap(x, ox);
    const top = this.snap(y, oy);
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      for (let c = 0; c < row.length; c++) {
        const color = colors[row[c]];
        if (!color) continue;
        g.fillStyle = color;
        g.fillRect(left + c * z, top + r * z, z, z);
      }
    }
  }

  /**
   * An 8x8 dither tile (one art pixel in two or four set), in one colour, cached and scaled to the
   * zoom: how fog and storm shadows are drawn, the way old games shaded things.
   */
  private dither(color: string, dense: boolean): HTMLCanvasElement {
    const key = `${color}|${dense ? 1 : 0}|${this.zoom}`;
    const cached = this.dithers.get(key);
    if (cached) return cached;
    const z = this.zoom;
    const tile = document.createElement('canvas');
    tile.width = TILE * z;
    tile.height = TILE * z;
    const g = tile.getContext('2d') as CanvasRenderingContext2D;
    g.fillStyle = color;
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const on = dense ? (x + y) % 2 === 0 : x % 2 === 0 && (y + (x % 4 === 0 ? 0 : 2)) % 4 === 0;
        if (on) g.fillRect(x * z, y * z, z, z);
      }
    }
    this.dithers.set(key, tile);
    return tile;
  }

  /**
   * A volcano's burning rock: a dithered shadow on the ground where it will land, and the rock
   * itself thrown high from the crater, tumbling, trailing fire and smoke, all in chunky pixels.
   */
  private drawMeteor(st: Strike, p: number, now: number, size: number, ox: number, oy: number): void {
    const s = this.state;
    const z = this.zoom;
    const x0 = this.wx(st.x0);
    const y0 = this.wy(st.y0);
    const sx = x0 * size - ox;
    const sy = y0 * size - oy - size * 0.4;
    const ex = (x0 + deltaX(s, st.x0, st.x)) * size - ox;
    const ey = (y0 + deltaY(s, st.y0, st.y)) * size - oy;
    const height = size * 6;
    const at = (q: number): [number, number] => [sx + (ex - sx) * q, sy + (ey - sy) * q - Math.sin(q * Math.PI) * height];
    // Where it will land: the squares under it shaded, redder as it nears.
    const shade = this.dither(p > 0.7 ? PAL.bad : PAL.ink, p > 0.45);
    const r = Math.ceil(st.radius);
    const cxCell = Math.floor(st.x);
    const cyCell = Math.floor(st.y);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.hypot(dx, dy) > st.radius * (0.5 + 0.5 * p)) continue;
        this.ctx.drawImage(shade, this.wx(cxCell + dx) * size - ox, this.wy(cyCell + dy) * size - oy);
      }
    }
    // The trail: fire close behind, then smoke, thinning out (fewer pixels, not fainter ones).
    for (let i = 1; i <= 9; i++) {
      const q = p - i * 0.035;
      if (q < 0) continue;
      const [qx, qy] = at(q);
      const color = i <= 2 ? PAL.fireLight : i <= 4 ? PAL.fire : i % 2 ? PAL.rockMid : PAL.rockDark;
      const b = i <= 4 ? 2 : i <= 7 ? 2 : 1;
      if (i > 6 && (i + Math.floor(now / 90)) % 2 === 0) continue;
      this.artPixel(qx - (b * z) / 2, qy - (b * z) / 2, b, b, color, ox, oy);
    }
    const [hx, hy] = at(p);
    const flick = Math.floor(now / 80) % 2;
    this.pattern(
      flick ? ['.ppp.', 'pKoKp', 'pOKKp', 'pKKOp', '.ppp.'] : ['.ppp.', 'pKKOp', 'pKoKp', 'pOKKp', '.ppp.'],
      { p: PAL.ink, K: PAL.rockDark, O: PAL.fire, o: PAL.fireLight },
      hx - 2.5 * z,
      hy - 2.5 * z,
      ox,
      oy,
    );
  }

  /**
   * Disasters under way, drawn from the simulation in the game's own pixel art: a crater of lava
   * on its mountain with a plume of ash, a tornado's banded funnel, a hail cloud raining ice onto
   * a dithered shadow. (Fog is drawn on top of everything.)
   */
  private drawDisasters(now: number, size: number, ox: number, oy: number): void {
    const s = this.state;
    if (s.disasters.length === 0) return;
    const z = this.zoom;
    for (const d of s.disasters) {
      if (d.kind === 'fog') continue;
      const cx = this.wx(d.x) * size - ox;
      const cy = this.wy(d.y) * size - oy;
      const left = d.until - s.tick;
      const ending = left < 2 * this.tuning.tickRate;
      if (d.kind === 'blizzard' || d.kind === 'sandstorm' || d.kind === 'miasma') {
        // A climate's own storm: its squares veiled in a dither of snow, sand or poison, and
        // flakes, grit or bubbles driven through it.
        const f = formed(s, this.tuning, d);
        const fade = ending ? Math.max(0, left / (2 * this.tuning.tickRate)) : 1;
        const amount = Math.min(f, fade);
        const tint = d.kind === 'blizzard' ? '#f4f8ff' : d.kind === 'sandstorm' ? '#e2c58a' : '#7fae4a';
        const veil = this.dither(tint, false);
        const thick = this.dither(tint, true);
        const r = Math.ceil(d.radius);
        const fx = Math.floor(d.x);
        const fy = Math.floor(d.y);
        const roll = now / (d.kind === 'miasma' ? 2600 : 900);
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const far = Math.hypot(dx, dy) / d.radius;
            if (far > amount) continue;
            const bank = hash2(d.start, Math.floor((fx + dx + roll) / 2), Math.floor((fy + dy) / 2));
            if ((1 - far) * 1.2 + bank * 0.6 < 0.45) continue;
            this.ctx.drawImage((1 - far) + bank * 0.5 > 1.1 ? thick : veil, this.wx(fx + dx) * size - ox, this.wy(fy + dy) * size - oy);
          }
        }
        const n = Math.round(46 * amount);
        for (let i = 0; i < n; i++) {
          const a = hash2(d.start, i, 3) * Math.PI * 2;
          const far = Math.sqrt(hash2(d.start, i, 5)) * d.radius * size;
          if (d.kind === 'miasma') {
            // Bubbles rising off the bog and popping.
            const q = ((now / 1800 + hash2(d.start, i, 7)) % 1 + 1) % 1;
            this.artPixel(cx + Math.cos(a) * far, cy + Math.sin(a) * far * 0.8 - q * size * 1.2, q > 0.85 ? 2 : 1, 1, q > 0.85 ? '#c6e57a' : '#5f8f2e', ox, oy);
          } else {
            // Flakes or grit, driven sideways by the wind.
            const q = ((now / (d.kind === 'blizzard' ? 1400 : 700) + hash2(d.start, i, 7)) % 1 + 1) % 1;
            const gx = cx + Math.cos(a) * far + (q - 0.5) * size * 3;
            const gy = cy + Math.sin(a) * far * 0.8 + (q - 0.5) * size * (d.kind === 'blizzard' ? 1.5 : 0.3);
            const color = d.kind === 'blizzard' ? (i % 3 ? '#ffffff' : PAL.ice) : i % 2 ? '#c9a462' : '#f0dca8';
            this.artPixel(gx, gy, d.kind === 'blizzard' ? 1 : 2, 1, color, ox, oy);
          }
        }
        continue;
      }
      if (d.kind === 'wildfire') {
        // Every burning square: tongues of flame flickering between two frames, and smoke above.
        const frame = Math.floor(now / 160);
        const w = s.width;
        for (const c of d.cells ?? []) {
          const bx = this.wx((c % w) + 0.5) * size - ox;
          const by = this.wy(((c / w) | 0) + 0.5) * size - oy;
          const k = (frame + c) % 2;
          this.pattern(
            k ? ['..o..O..', '.oO..Oo.', '.OoO.oO.', 'OooOOooO', 'OOOOOOOO'] : ['.O...o..', '.Oo.oO..', 'oOO.OoO.', 'OooOOOoO', 'OOOOOOOO'],
            { O: PAL.fire, o: PAL.fireLight },
            bx - size / 2,
            by - size * 0.2,
            ox,
            oy,
          );
          const q = ((now / 1500 + hash2(c, 1, 3)) % 1 + 1) % 1;
          this.pattern(['.ss.', 'ssss', '.ss.'], { s: q < 0.5 ? PAL.rockMid : PAL.rockDark }, bx - 2 * z + Math.sin(q * 5 + c) * z * 2, by - size * 0.4 - q * size * 2, ox, oy);
        }
        continue;
      }
      if (d.kind === 'volcano') {
        // The crater, sitting on its mountain square: lava bubbling between two frames.
        const frame = Math.floor(now / 220) % 2;
        this.pattern(
          frame
            ? ['..pppp..', '.pOooOp.', '.poOOop.', '..pOOp..', '...oO...', '..O..o..', '.o....O.', '.O......']
            : ['..pppp..', '.poOOop.', '.pOooOp.', '..pOOp..', '...Oo...', '..o..O..', '.O....o.', '......O.'],
          { p: PAL.ink, O: PAL.fire, o: PAL.fireLight },
          cx - size / 2,
          cy - size / 2,
          ox,
          oy,
        );
        // A plume of ash: chunky puffs rising, growing, and breaking up as they go.
        const puffs = ending ? 5 : 10;
        for (let i = 0; i < puffs; i++) {
          const q = ((now / 3200 + i / puffs) % 1 + 1) % 1;
          const px = cx + Math.sin(i * 2.1 + q * 3) * size * (0.1 + q * 0.9);
          const py = cy - size * 0.6 - q * size * 5;
          const color = q < 0.1 ? PAL.fire : i % 2 ? PAL.rockMid : PAL.rockDark;
          const rows = q < 0.3 ? ['.ss.', 'ssss', '.ss.'] : q < 0.7 ? ['..ss..', '.ssss.', 'ssssss', '.ssss.'] : ['.s..s.', 's.ss.s', '.s..s.'];
          this.pattern(rows, { s: color }, px - (rows[0].length * z) / 2, py, ox, oy);
        }
        // Sparks spat up out of the crater.
        for (let i = 0; i < 5; i++) {
          const q = ((now / 900 + i / 5) % 1 + 1) % 1;
          this.artPixel(cx + Math.sin(i * 1.7) * q * size * 1.1, cy - size * 0.5 - Math.sin(q * Math.PI) * size * 1.5, 1, 1, i % 2 ? PAL.fireLight : PAL.fire, ox, oy);
        }
      } else if (d.kind === 'tornado') {
        // It forms: a dark wall cloud gathers and turns, then the funnel reaches down out of it
        // and touches the ground in a burst of dust. At the end it ropes out, thins and lifts away.
        const rows = 34;
        const f = formed(s, this.tuning, d);
        const reach = Math.max(0, Math.min(1, (f - 0.35) / 0.65));
        const fade = ending ? Math.max(0, left / (2 * this.tuning.tickRate)) : 1;
        const lowest = Math.round((rows - 1) * (1 - reach)) + (ending ? Math.round((1 - fade) * rows * 0.6) : 0);
        const shift = Math.floor(now / 70);
        // The wall cloud, turning above the funnel.
        const cap = ['...pppppp...', '.ppmmmmmmpp.', 'pmmrrmmrrmmp', 'pmrrrrrrrrmp', '.ppmmmmmmpp.', '...pppppp...'];
        const capColors = { p: PAL.ink, m: PAL.rockDark, r: PAL.rockMid };
        const billows = 5;
        for (let i = 0; i < billows; i++) {
          const a = now / 600 + (i / billows) * Math.PI * 2;
          const spread = (6 + 6 * (1 - Math.min(1, f * 2))) * z;
          this.pattern(cap, capColors, cx + Math.cos(a) * spread - 6 * z, cy - rows * z - 4 * z + Math.sin(a) * spread * 0.3, ox, oy);
        }
        // A banded funnel, one art pixel per row, widening upwards, outlined in ink, swaying.
        for (let k = rows - 1; k >= lowest; k--) {
          const q = k / (rows - 1);
          const half = Math.max(1, Math.round((1 + q * q * 9) * (ending ? 0.4 + 0.6 * fade : 1)));
          const sway = Math.round(Math.sin(now / 170 + q * 4) * (ending ? 5 : 2) * q);
          const y = cy - k * z;
          const x = cx + sway * z - half * z;
          this.artPixel(x - z, y, half * 2 + 2, 1, PAL.ink, ox, oy);
          const band = (k + shift) % 4;
          this.artPixel(x, y, half * 2, 1, q < 0.25 ? PAL.rockDark : band === 0 ? PAL.stoneLight : band === 2 ? PAL.rockLight : PAL.rockMid, ox, oy);
        }
        if (reach < 1 || lowest > 0) continue;
        // Touchdown: a ring of dust bursting out along the ground.
        const touch = (s.tick - d.start) / this.tuning.tickRate - 4;
        if (touch < 1) {
          for (let i = 0; i < 16; i++) {
            const a = (i / 16) * Math.PI * 2;
            const rr = (2 + touch * 14) * z;
            this.artPixel(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.4, 2, 1, i % 2 ? PAL.rockLight : PAL.trunk, ox, oy);
          }
        }
        // Dust kicked up at its foot, and debris whirling round it.
        for (let i = 0; i < 10; i++) {
          const a = now / 150 + i * 0.63;
          const q = (i % 5) / 5;
          const rr = (2 + q * 9) * z;
          this.artPixel(cx + Math.cos(a) * rr, cy - q * rows * z + Math.sin(a) * rr * 0.3, 1, 1, i % 3 === 0 ? PAL.trunk : i % 3 === 1 ? PAL.leafMid : PAL.rockDark, ox, oy);
        }
      } else if (d.kind === 'hail') {
        // It forms: the clouds drift in from all round and pile up, the shadow spreading under
        // them, and a first crack of lightning lets the ice go. At the end they break up again.
        const f = formed(s, this.tuning, d);
        const fade = ending ? Math.max(0, left / (2 * this.tuning.tickRate)) : 1;
        const gather = Math.min(f, fade);
        // The storm's shadow: the squares under it shaded in a light dither.
        const shade = this.dither(PAL.ink, false);
        const r = Math.ceil(d.radius);
        const fx = Math.floor(d.x);
        const fy = Math.floor(d.y);
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.hypot(dx, dy) > d.radius * gather) continue;
            this.ctx.drawImage(shade, this.wx(fx + dx) * size - ox, this.wy(fy + dy) * size - oy);
          }
        }
        const lift = size * 5;
        // Lightning: a jagged bolt from the cloud to the ground, as the storm breaks and now and then after.
        const secs = (s.tick - d.start) / this.tuning.tickRate;
        const breaking = secs > 3.6 && secs < 4.1;
        const slot = Math.floor(now / 1300);
        if (breaking || (f >= 1 && !ending && hash2(d.start, slot, 13) < 0.3 && now % 1300 < 110)) {
          const a = hash2(d.start, slot, 17) * Math.PI * 2;
          const far = hash2(d.start, slot, 19) * d.radius * size * 0.6;
          let bx = cx + Math.cos(a) * far;
          const by = cy + Math.sin(a) * far * 0.75;
          const steps = 10;
          for (let k = 0; k < steps; k++) {
            const y = by - lift + (lift * k) / steps;
            const jog = Math.round((hash2(slot, k, 23) - 0.5) * 4) * z;
            this.artPixel(bx - z, y, 3, Math.ceil(lift / steps / z), PAL.ink, ox, oy);
            this.artPixel(bx, y, 1, Math.ceil(lift / steps / z), k % 3 ? '#fff4a8' : '#ffffff', ox, oy);
            bx += jog;
          }
          // The flash where it strikes.
          this.pattern(['.y.y.', 'yywyy', '.wWw.', 'yywyy', '.y.y.'], { y: '#fff4a8', w: '#ffffff', W: '#ffffff' }, bx - 2.5 * z, by - 2.5 * z, ox, oy);
        }
        // Ice falling from the cloud and bouncing off the ground (once the storm has broken).
        for (let i = 0; f >= 1 && i < 40 * fade; i++) {
          const q = ((now / 450 + hash2(d.start, i, 7)) % 1 + 1) % 1;
          const a = hash2(d.start, i, 3) * Math.PI * 2;
          const far = Math.sqrt(hash2(d.start, i, 5)) * d.radius * size * 0.85;
          const gx = cx + Math.cos(a) * far;
          const gy = cy + Math.sin(a) * far * 0.75;
          if (q > 0.9) this.artPixel(gx - z, gy, 2, 1, PAL.ice, ox, oy);
          else this.artPixel(gx, gy - (1 - q) * lift, 1, 2, '#ffffff', ox, oy);
        }
        // The cloud: a heap of pixel billows, ink-outlined, dark below and lit on top.
        const cloud = ['....pppp......', '..ppSSSSpppp..', '.pSSSSSSSSSSp.', 'pSSsSSSSsSSSSp', 'psssssssssssssp'.slice(0, 14), '.pmmmmmmmmmmp.', '..pppppppppp..'];
        const colors = { p: PAL.ink, S: PAL.stoneLight, s: PAL.rockLight, m: PAL.rockMid };
        const n = Math.max(3, Math.round(d.radius * 1.3));
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + hash2(d.start, i, 9);
          const far = (0.2 + 0.5 * hash2(d.start, i, 11)) * d.radius * size * (1 + 2.2 * (1 - gather));
          const drift = Math.round(Math.sin(now / 2400 + i) * 2) * z;
          this.pattern(cloud, colors, cx + Math.cos(a) * far - 7 * z + drift, cy - lift + Math.sin(a) * far * 0.25 - 3 * z, ox, oy);
        }
      }
    }
  }

  /**
   * Fog: drifting banks drawn as a pale dither over the squares inside it, thick in the middle
   * and patchy at the edges, rolling slowly across the land.
   */
  private drawFog(now: number, size: number, ox: number, oy: number): void {
    const s = this.state;
    const dense = this.dither('#e8ecf2', true);
    const light = this.dither('#e8ecf2', false);
    for (const d of s.disasters) {
      if (d.kind !== 'fog') continue;
      const roll = now / 1800;
      // It rolls in from its edge to its heart, and thins away at the end.
      const rollIn = formed(s, this.tuning, d);
      const fadeOut = Math.min(1, (d.until - s.tick) / (3 * this.tuning.tickRate));
      const amount = Math.min(0.4 + 0.6 * rollIn, fadeOut);
      const r = Math.ceil(d.radius);
      const fx = Math.floor(d.x);
      const fy = Math.floor(d.y);
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const far = Math.hypot(dx, dy) / d.radius;
          if (far > 1 || far < 1 - rollIn * 1.05) continue;
          // Banks of fog: noise over a coarse grid that slides along with time.
          const bank = hash2(d.start, Math.floor((fx + dx + roll) / 2), Math.floor((fy + dy) / 2));
          const thick = (1 - far) * 1.4 + bank * 0.6 - (1 - amount);
          if (thick < 0.35) continue;
          this.ctx.drawImage(thick > 0.9 ? dense : light, this.wx(fx + dx) * size - ox, this.wy(fy + dy) * size - oy);
        }
      }
    }
  }

  /** Scorch marks: ragged dark blotches with a few embers, fading out over ten seconds. */
  private drawScorches(now: number, size: number, ox: number, oy: number): void {
    if (this.scorches.length === 0) return;
    const g = this.ctx;
    const z = this.zoom;
    const life = 10000;
    let keep = 0;
    for (const m of this.scorches) {
      const age = now - m.start;
      if (age > life) continue;
      this.scorches[keep++] = m;
      if (age < 0) continue;
      const fade = 1 - age / life;
      const cx = this.wx(m.x) * size - ox;
      const cy = this.wy(m.y) * size - oy;
      // A blotch of soot pixels on the map's grid, densest in the middle; it fades by losing
      // pixels, never by going see-through.
      const pixels = Math.round(18 * fade);
      for (let i = 0; i < pixels; i++) {
        const a = hash2(m.seed, i, 1) * Math.PI * 2;
        const d = Math.sqrt(hash2(m.seed, i, 2)) * m.r * size * 0.7;
        this.artPixel(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.75, 1, 1, i % 3 === 0 ? PAL.rockDark : PAL.ink, ox, oy);
      }
      // Embers glowing for the first moments.
      if (age < 2500) {
        for (let i = 0; i < 4; i++) {
          if ((Math.floor(now / 120) + i) % 3 === 0) continue;
          const a = hash2(m.seed, i, 3) * Math.PI * 2;
          const d = hash2(m.seed, i, 4) * m.r * size * 0.5;
          this.artPixel(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.75, 1, 1, i % 2 ? PAL.fire : PAL.fireLight, ox, oy);
        }
      }
      void z;
    }
    g.globalAlpha = 1;
    this.scorches.length = keep;
  }

  /** Napalm: patches of burning ground, flickering, dying down as they run out. */
  private drawFires(now: number, size: number, ox: number, oy: number): void {
    const s = this.state;
    if (s.fires.length === 0) return;
    const g = this.ctx;
    const z = this.zoom;
    const b = Math.max(1, z);
    for (const f of s.fires) {
      const left = Math.max(0, (f.until - s.tick) / (this.tuning.tickRate * 6));
      const cx = this.wx(f.x) * size - ox;
      const cy = this.wy(f.y) * size - oy;
      const r = f.radius * size;
      g.globalAlpha = 0.18 * Math.min(1, left * 2);
      this.disk(cx, cy, r, r * 0.75, Math.max(2, 2 * z), PAL.fire);
      g.globalAlpha = 1;
      const flames = Math.round(10 * f.radius);
      for (let i = 0; i < flames; i++) {
        const a = hash2(Math.floor(f.x * 7), i, 1) * Math.PI * 2;
        const d = Math.sqrt(hash2(Math.floor(f.y * 7), i, 2)) * r * 0.9;
        const flick = (Math.floor(now / 90) + i) % 3;
        const fx = Math.round(cx + Math.cos(a) * d);
        const fy = Math.round(cy + Math.sin(a) * d * 0.75);
        if (left < 0.3 && i % 2 === 0) continue;
        g.fillStyle = flick === 0 ? PAL.fireLight : flick === 1 ? PAL.fire : PAL.bad;
        g.fillRect(fx - b, fy - 2 * b - flick * b, 2 * b, 2 * b + flick * b);
      }
    }
  }

  /** Stunned units: little stars circling over their heads. */
  private drawStuns(now: number, size: number, ox: number, oy: number): void {
    const s = this.state;
    const g = this.ctx;
    const z = this.zoom;
    for (const u of s.units) {
      if ((u.markedUntil ?? 0) > s.tick && u.hp > 0) {
        // Lit by a Beacon: a small pixel flame over its head, flickering.
        const mx = Math.round(this.wx(u.x) * size - ox);
        const my = Math.round(this.wy(u.y) * size - oy - size * 0.95);
        const tall = Math.floor(now / 120) % 2;
        g.fillStyle = PAL.ink;
        g.fillRect(mx - 2 * z, my - (3 + tall) * z, 4 * z, (5 + tall) * z);
        g.fillStyle = PAL.fire;
        g.fillRect(mx - z, my - (2 + tall) * z, 2 * z, (3 + tall) * z);
        g.fillStyle = PAL.fireLight;
        g.fillRect(mx - z, my, z, z);
        g.fillRect(mx, my - z, z, z);
      }
      if ((u.stunUntil ?? 0) <= s.tick || u.hp <= 0) continue;
      const cx = this.wx(u.x) * size - ox;
      const cy = this.wy(u.y) * size - oy - size * 0.7;
      for (let i = 0; i < 3; i++) {
        const a = now / 180 + (i * Math.PI * 2) / 3;
        g.fillStyle = i === 0 ? '#ffffff' : PAL.scienceLight;
        g.fillRect(Math.round(cx + Math.cos(a) * size * 0.35 - z / 2), Math.round(cy + Math.sin(a) * size * 0.12 - z / 2), z, z);
      }
    }
  }

  /** Obelisk beams: drawn straight from the simulation, since a beam is held, not fired. */
  private drawBeams(now: number, size: number, ox: number, oy: number): void {
    const s = this.state;
    if (!s.colonies.some((c) => c.counts[Kind.Obelisk] > 0 || c.counts[Kind.Laser] > 0)) return;
    const z = this.zoom;
    const byId = new Map<number, Unit>();
    for (const u of s.units) byId.set(u.id, u);
    const ramp = this.tuning.unlockables.obelisk?.rampSeconds ?? 1;
    for (const c of s.military) {
      if (s.kind[c] === Kind.Laser) {
        // A laser turret: its barrel turns to its target, and the beam (a thin, steady red line
        // with a white core) comes out of the barrel's tip.
        const w = s.width;
        const left = (this.wx((c % w) + 0.5) - 0.5) * size - ox;
        const top = (this.wy(((c / w) | 0) + 0.5) - 0.5) * size - oy;
        if (left < -size * 8 || top < -size * 8 || left > this.canvas.width + size * 8 || top > this.canvas.height + size * 8) continue;
        // The turret's pivot, in the sprite's pixels.
        const px = (c % w) + 3.5 / TILE;
        const py = ((c / w) | 0) + 2.5 / TILE;
        const target = s.lock[c] !== 0 ? byId.get(s.lock[c]) : undefined;
        let ux = 1;
        let uy = 0;
        if (target) {
          const dx = deltaX(s, px, target.x);
          const dy = deltaY(s, py, target.y);
          const d = Math.hypot(dx, dy) || 1;
          ux = dx / d;
          uy = dy / d;
        }
        const cx = left + 3.5 * z;
        const cy = top + 2.5 * z;
        const g = this.ctx;
        g.fillStyle = PAL.metal;
        for (let k = 1.5; k <= 3.5; k += 0.5) g.fillRect(Math.round(cx + ux * k * z - z / 2), Math.round(cy + uy * k * z - z / 2), z, z);
        const flicker = Math.floor(now / 40) % 2 === 0;
        const tx = cx + ux * 4 * z;
        const ty = cy + uy * 4 * z;
        g.fillStyle = target ? (flicker ? '#ffffff' : PAL.bad) : PAL.fireLight;
        g.fillRect(Math.round(tx - z / 2), Math.round(ty - z / 2), z, z);
        if (!target) continue;
        const x1 = tx + (deltaX(s, px, target.x) - ux * (4 / TILE)) * size;
        const y1 = ty + (deltaY(s, py, target.y) - uy * (4 / TILE)) * size;
        this.pixelLine(tx, ty, x1, y1, Math.max(2, z) + (flicker ? 1 : 0), 'rgba(255, 80, 80, 0.45)');
        this.pixelLine(tx, ty, x1, y1, Math.max(1, Math.floor(z / 2)), '#ffffff');
        g.fillStyle = flicker ? '#ffffff' : PAL.bad;
        g.fillRect(Math.round(x1 - z), Math.round(y1 - z), 2 * z, 2 * z);
        continue;
      }
      if (s.kind[c] !== Kind.Obelisk || s.lock[c] === 0) continue;
      const target = byId.get(s.lock[c]);
      if (!target) continue;
      const heat = Math.min(1, s.heat[c] / ramp);
      const bx = this.wx((c % s.width) + 0.5);
      const by = this.wy(((c / s.width) | 0) + 0.5) - 0.35;
      const x0 = bx * size - ox;
      const y0 = by * size - oy;
      const x1 = (bx + deltaX(s, (c % s.width) + 0.5, target.x)) * size - ox;
      const y1 = (by + 0.35 + deltaY(s, ((c / s.width) | 0) + 0.5, target.y)) * size - oy;
      const width = Math.max(1, Math.round(z * (1 + heat * 2)));
      const flicker = Math.floor(now / 60) % 2 === 0;
      this.pixelLine(x0, y0, x1, y1, width + (flicker ? z : 0), PAL.voidDark);
      this.pixelLine(x0, y0, x1, y1, width, PAL.void);
      if (heat > 0.5) this.pixelLine(x0, y0, x1, y1, Math.max(1, Math.floor(width / 2)), '#ffffff');
      // A glowing tip on the obelisk and a burn on the target.
      this.ctx.fillStyle = flicker ? '#ffffff' : PAL.void;
      this.ctx.fillRect(Math.round(x0 - z), Math.round(y0 - z), 2 * z, 2 * z);
      this.ctx.fillRect(Math.round(x1 - z * (1 + heat)), Math.round(y1 - z * (1 + heat)), Math.round(2 * z * (1 + heat)), Math.round(2 * z * (1 + heat)));
    }
  }

  private drawEffects(
    now: number,
    cellX: (c: number) => number,
    cellY: (c: number) => number,
    size: number,
    ox: number,
    oy: number,
  ): void {
    const g = this.ctx;
    const z = this.zoom;
    let keep = 0;
    for (const e of this.effects) {
      const age = now - e.start;
      const life = e.kind === 'slash' ? 170 : e.kind === 'blast' ? BLAST_MS[e.style ?? 'cannon'] : e.kind === 'grow' ? 380 : e.kind === 'convert' ? 520 : e.kind === 'hit' ? 90 : 420;
      if (age >= life) continue;
      this.effects[keep++] = e;
      if (age < 0) continue; // a blast waiting for its shell to land
      if (e.kind === 'blast') {
        this.drawBlast(e, age / life, size, ox, oy);
        continue;
      }
      if (e.kind === 'slash') {
        this.drawSlash(e, age / life, size, ox, oy);
        continue;
      }
      const x = e.cell >= 0 ? cellX(e.cell) : Math.round(this.wx(e.x) * size - ox - size / 2);
      const y = e.cell >= 0 ? cellY(e.cell) : Math.round(this.wy(e.y) * size - oy - size / 2);
      if (x < -size * 2 || y < -size * 2 || x > this.canvas.width + size || y > this.canvas.height + size) continue;

      if (e.kind === 'hit') {
        g.fillStyle = 'rgba(244, 236, 216, 0.6)';
        g.fillRect(x, y, size, size);
        continue;
      }
      if (e.kind === 'puff') {
        // Dust: four squares flying outward and shrinking.
        const p = age / life;
        const d = Math.max(z, Math.round((1 - p) * 3) * z);
        const out = Math.round(p * 5) * z;
        const mx = x + size / 2;
        const my = y + size / 2;
        g.fillStyle = p < 0.4 ? PAL.paper : PAL.rockLight;
        g.fillRect(mx - out - d, my - out - d, d, d);
        g.fillRect(mx + out, my - out - d, d, d);
        g.fillRect(mx - out - d, my + out, d, d);
        g.fillRect(mx + out, my + out, d, d);
        continue;
      }
      g.fillStyle = e.kind === 'grow' ? PAL.paper : PAL.gold;
      if (age < 90) {
        g.fillRect(x, y, size, size);
      } else if (age < 230) {
        g.fillRect(x, y, size, z);
        g.fillRect(x, y + size - z, size, z);
        g.fillRect(x, y, z, size);
        g.fillRect(x + size - z, y, z, size);
      } else {
        const d = 2 * z;
        const out = e.kind === 'convert' ? Math.round(((age - 230) / 290) * 3) * z : 0;
        g.fillRect(x - out, y - out, d, d);
        g.fillRect(x + size - d + out, y - out, d, d);
        g.fillRect(x - out, y + size - d + out, d, d);
        g.fillRect(x + size - d + out, y + size - d + out, d, d);
      }
    }
    this.effects.length = keep;
  }

  private drawCursor(now: number, view: ViewOptions, x: number, y: number, size: number): void {
    const g = this.ctx;
    const z = this.zoom;
    const toolActive = view.toolKind !== 0;
    // How far this tower reaches: the one under the cursor, or the one about to be built.
    const s = this.state;
    const hoverKind = s.kind[view.hover];
    const ringKind = toolActive ? view.toolKind : isTower(hoverKind) ? hoverKind : 0;
    const ringOwner = toolActive ? this.player : s.owner[view.hover];
    // Buildings that reach a square area around them (Factory, Power Plant, Plaza): outline it.
    const areaKind = toolActive ? view.toolKind : hoverKind;
    const area = AREA_KINDS.includes(areaKind) ? unlockTuning(this.tuning, areaKind)?.radius ?? 0 : 0;
    if (area > 0 && (toolActive || s.owner[view.hover] > 0)) {
      const left = x - area * size;
      const top = y - area * size;
      const span = (area * 2 + 1) * size;
      const line = Math.max(1, Math.floor(z / 2));
      g.globalAlpha = 0.8;
      g.fillStyle = areaKind === Kind.Plaza ? PAL.good : areaKind === Kind.Radar ? PAL.science : areaKind === Kind.University ? PAL.scienceLight : PAL.gold;
      for (let i = 0; i < span; i += 3 * line) {
        g.fillRect(left + i, top, line * 2, line);
        g.fillRect(left + i, top + span - line, line * 2, line);
        g.fillRect(left, top + i, line, line * 2);
        g.fillRect(left + span - line, top + i, line, line * 2);
      }
      g.globalAlpha = 0.12;
      g.fillRect(left, top, span, span);
      g.globalAlpha = 1;
    } else if (ringKind && isTower(ringKind) && ringOwner > 0) {
      // Its real reach from this square: a Radar's boost and the weather count.
      const range = reachAt(s, this.tuning, ringOwner, ringKind, (view.hover % s.width) + 0.5, ((view.hover / s.width) | 0) + 0.5);
      const base = towerRange(this.tuning, s.colonies[ringOwner - 1], ringKind);
      // Boosted: the usual reach faintly, the real one bright.
      if (range > base + 0.01) this.ring(x + size / 2, y + size / 2, base * size, z, PAL.paper, 0.3);
      this.ring(x + size / 2, y + size / 2, range * size, z, ringKind === Kind.Bell || ringKind === Kind.Shrine ? PAL.holyLight : range > base + 0.01 ? PAL.science : PAL.paper, 0.75);
    }
    if (toolActive && view.canConvertHover) {
      const preview = this.sprites.colonies[(this.player - 1) % COLONY.length].buildings[view.toolKind];
      if (preview) {
        g.globalAlpha = 0.8;
        g.drawImage(preview, x, y, size, size);
        g.globalAlpha = 1;
      }
    }
    const t = Math.max(1, Math.floor(z / 2));
    const pulse = Math.floor(now / 450) % 2 === 0 ? 0 : t;
    const len = Math.max(2, 2 * z);
    const x0 = x - t - pulse;
    const y0 = y - t - pulse;
    const x1 = x + size + pulse;
    const y1 = y + size + pulse;
    g.fillStyle = !toolActive ? PAL.paper : view.canConvertHover ? PAL.good : PAL.bad;
    // Four corner brackets.
    g.fillRect(x0, y0, len, t);
    g.fillRect(x0, y0, t, len);
    g.fillRect(x1 + t - len, y0, len, t);
    g.fillRect(x1, y0, t, len);
    g.fillRect(x0, y1, len, t);
    g.fillRect(x0, y1 + t - len, t, len);
    g.fillRect(x1 + t - len, y1, len, t);
    g.fillRect(x1, y1 + t - len, t, len);
  }
}

/** Which way (-1, 0, 1) a neighbouring square lies across, allowing for the map wrapping round. */
function neighbourDX(s: GameState, c: number, n: number): number {
  const d = (n % s.width) - (c % s.width);
  return d === 0 ? 0 : Math.abs(d) > 1 ? -Math.sign(d) : d;
}

function neighbourDY(s: GameState, c: number, n: number): number {
  const d = ((n / s.width) | 0) - ((c / s.width) | 0);
  return d === 0 ? 0 : Math.abs(d) > 1 ? -Math.sign(d) : d;
}

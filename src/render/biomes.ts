// The colours of each biome's ground, shared by the map, the minimap and the title preview.
// Biomes only change how a square looks (see Biome in sim/mapgen).

import { Terrain } from '../sim/types';
import { PAL } from './palette';

export interface Ground {
  base: string;
  dark: string;
  light: string;
  /** The odd speck: flowers, pebbles, fallen leaves, puddles. */
  speck: string;
  /** Sand (or mud) along the shore, if this ground has a beach. */
  beach: string | null;
  /** Bare stony ground under and between the peaks of a range, and its shade. */
  rock: string;
  rockDark: string;
}

/** By biome: temperate, snow, desert, marsh, autumn. */
export const GROUND: Ground[] = [
  { base: PAL.grass, dark: PAL.grassDark, light: PAL.grassLight, speck: PAL.flower, beach: '#e6d39a', rock: '#7d806e', rockDark: '#686b5c' },
  { base: '#e4ebf3', dark: '#c9d5e4', light: '#f6f9fc', speck: '#8b9c8a', beach: null, rock: '#b4c0d2', rockDark: '#9aa7bb' },
  { base: '#ddbd76', dark: '#c6a35e', light: '#ecd193', speck: '#a97f4c', beach: '#f0dea8', rock: '#b47048', rockDark: '#98583a' },
  { base: '#557c47', dark: '#45683c', light: '#678f52', speck: '#4f8292', beach: '#7a6a44', rock: '#646957', rockDark: '#52574a' },
  { base: '#8e9a48', dark: '#7b863e', light: '#a6ad56', speck: '#e0863a', beach: '#e6d39a', rock: '#857c5e', rockDark: '#6f674c' },
];

/** Minimap colours [grass, forest, mountain, water] by biome, at full brightness. */
const RGB: Array<Record<number, [number, number, number]>> = [
  { [Terrain.Grass]: [95, 155, 74], [Terrain.Forest]: [56, 120, 74], [Terrain.Mountain]: [127, 134, 154], [Terrain.Water]: [63, 116, 198] },
  { [Terrain.Grass]: [220, 229, 240], [Terrain.Forest]: [58, 112, 92], [Terrain.Mountain]: [172, 182, 204], [Terrain.Water]: [120, 170, 220] },
  { [Terrain.Grass]: [221, 189, 118], [Terrain.Forest]: [96, 160, 76], [Terrain.Mountain]: [196, 112, 62], [Terrain.Water]: [63, 130, 198] },
  { [Terrain.Grass]: [85, 124, 71], [Terrain.Forest]: [62, 96, 60], [Terrain.Mountain]: [127, 134, 154], [Terrain.Water]: [66, 112, 150] },
  { [Terrain.Grass]: [142, 154, 72], [Terrain.Forest]: [208, 112, 44], [Terrain.Mountain]: [127, 134, 154], [Terrain.Water]: [63, 116, 198] },
];

/** Colour of a square on a small map, scaled by `bright`. */
export function terrainRGB(terrain: number, biome: number, bright = 1): [number, number, number] {
  const c = (RGB[biome] ?? RGB[0])[terrain] ?? RGB[0][Terrain.Grass];
  return [Math.min(255, c[0] * bright), Math.min(255, c[1] * bright), Math.min(255, c[2] * bright)];
}

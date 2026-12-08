// Shells, boulders and fireballs: fired now, they land (and do their damage) a few ticks later,
// when the explosion is drawn. Landing is handled with the towers (stepShells in towers.ts).

import type { BlastStyle, GameState, Shell, ShotStyle, SimEvent } from './types';

/** How many ticks each kind of shot is in the air. */
export const FLIGHT_TICKS: Partial<Record<ShotStyle, number>> = { cannon: 4, rock: 5, magic: 3, mortar: 9, napalm: 7, rocket: 5, sam: 4, ion: 10, meteor: 11 };

export interface ShellSpec {
  owner: number;
  x0: number;
  y0: number;
  x: number;
  y: number;
  radius: number;
  units?: number;
  squares?: number;
  pierce?: boolean;
  target?: number;
  falloff?: number;
  tower?: boolean;
  hex?: number;
  shot: ShotStyle;
  blast: BlastStyle;
  air?: boolean;
  shatter?: boolean;
  fire?: { seconds: number; dps: number };
  camp?: number;
  campDamage?: number;
  homing?: boolean;
}

/** Fire a shell: the shot is drawn now, the damage and the explosion come when it lands. */
export function fireShell(s: GameState, o: ShellSpec, events: SimEvent[]): void {
  const ticks = FLIGHT_TICKS[o.shot] ?? 3;
  const shell: Shell = {
    owner: o.owner,
    x: o.x,
    y: o.y,
    land: s.tick + ticks,
    radius: o.radius,
    units: o.units ?? 0,
    squares: o.squares ?? 0,
    pierce: o.pierce ?? false,
    target: o.target ?? 0,
    falloff: o.falloff ?? 1,
    tower: o.tower ?? false,
    hex: o.hex ?? 0,
    style: o.blast,
    air: o.air,
    shatter: o.shatter,
    fire: o.fire,
    camp: o.camp,
    campDamage: o.campDamage,
    homing: o.homing,
  };
  s.shells.push(shell);
  events.push({ type: 'shot', x0: o.x0, y0: o.y0, x1: o.x, y1: o.y, owner: o.owner, style: o.shot, ticks });
}

import { it } from 'vitest';
import tuningJson from '../src/data/tuning.json';
import { ATTACKING, PRODUCERS } from '../src/sim/catalog';
import { step } from '../src/sim/sim';
import { createGame } from '../src/sim/state';
import type { SimEvent, Tuning } from '../src/sim/types';

const tuning = tuningJson as Tuning;
const sum = (counts: number[], kinds: number[]) => kinds.reduce((a, k) => a + counts[k], 0);

it('balance probe', { timeout: 1200000 }, () => {
  for (const seed of [5, 12]) {
    const s = createGame({ seed, model: 'local', colonies: 6, tuning, bots: [1, 2, 3, 4, 5, 6] });
    const falls: string[] = [];
    for (let i = 0; i < 30 * 60 * tuning.tickRate; i++) {
      const events: SimEvent[] = [];
      step(s, tuning, events);
      for (const e of events) if (e.type === 'defeat') falls.push(`${(s.tick / 600).toFixed(1)}m`);
      if (s.colonies.filter((c) => c.alive).length <= 1) break;
    }
    const left = s.colonies.filter((c) => c.alive).map((c) => `${sum(c.counts, ATTACKING)}t/${sum(c.counts, PRODUCERS)}a/${s.units.filter((u) => u.owner === c.id).length}u`);
    console.log(`seed ${seed} end ${(s.tick / 600).toFixed(1)}m falls ${falls.join(' ')} survivors ${left.join(' ')}`);
  }
});

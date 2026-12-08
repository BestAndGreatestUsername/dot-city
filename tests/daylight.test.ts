import { describe, expect, it } from 'vitest';
import { DAY_SECONDS, daylight } from '../src/render/daylight';

describe('day and night', () => {
  it('starts in full day, darkens through dusk to night, and comes round again', () => {
    expect(daylight(0).dark).toBe(0);
    expect(daylight(0).r).toBe(255);
    const dusk = daylight(DAY_SECONDS * 0.61);
    expect(dusk.r).toBeGreaterThan(dusk.b);
    expect(daylight(DAY_SECONDS * 0.75).dark).toBeCloseTo(1);
    expect(daylight(DAY_SECONDS * 1.2).dark).toBeCloseTo(daylight(DAY_SECONDS * 0.2).dark);
    // Never a jump from one moment to the next.
    for (let sec = 0; sec < DAY_SECONDS; sec += 1) expect(Math.abs(daylight(sec + 1).dark - daylight(sec).dark)).toBeLessThan(0.05);
  });
});

// Clean numbers for rates shown to the player (gold or science a second).

/**
 * A rate as a clean number: whole numbers from 10 up, one decimal below that (without a
 * trailing ".0"), and two only for the smallest trickles.
 */
export function rate(v: number): string {
  const a = Math.abs(v);
  if (a < 0.005) return '0';
  if (a >= 10) return String(Math.round(v));
  if (a >= 0.1) return String(Math.round(v * 10) / 10);
  return String(Math.round(v * 100) / 100);
}

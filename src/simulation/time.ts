export const END_OF_DAY_SEC = 86399;

/** Avance l'horloge du récit sans jamais franchir 23:59. */
export function advanceWorldTime(currentSec: number, seconds: number): number {
  return Math.min(END_OF_DAY_SEC, currentSec + seconds);
}

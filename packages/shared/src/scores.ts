/* Apart from the schemas, so the web can use it without downloading Zod. */

export const SCORE_MIN = 1;
export const SCORE_MAX = 10;

/** With two decimals, as the database stores it. Null without scores. */
export function average(scores: readonly number[]): number | null {
  if (scores.length === 0) return null;
  // In tenths, which are whole numbers: 0.1 + 0.2 is not 0.3.
  const tenths = scores.reduce((total, score) => total + Math.round(score * 10), 0);
  return Math.round((tenths * 10) / scores.length) / 100;
}

/** Always with one decimal: 8.0, not 8. A half goes up, also where `toFixed` would not. */
export function formatScore(score: number): string {
  return (Math.round(Math.round(score * 100) / 10) / 10).toFixed(1);
}

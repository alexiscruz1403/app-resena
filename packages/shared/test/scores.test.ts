import { describe, expect, it } from 'vitest';
import { average, formatScore } from '../src/scores.js';

describe('scores', () => {
  it('averages the songs of a record', () => {
    expect(average([3.7, 9.8, 8])).toBe(7.17);
    expect(formatScore(7.17)).toBe('7.2');
    expect(average([])).toBeNull();
  });

  it('always shows one decimal, and a half goes up', () => {
    expect([8, 10, 8.35, 7.25, 1.04].map(formatScore)).toEqual([
      '8.0',
      '10.0',
      '8.4',
      '7.3',
      '1.0',
    ]);
  });
});

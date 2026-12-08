/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { describe, expect, it } from 'vitest';
import { invertPoints, mapPosition, unchangedRowPairs } from './alignedScroll.ts';

describe('aligned comparison scrolling', () => {
  // Before: 100px of shared rows, a 50px removal, then shared rows. After: the same with a 200px addition.
  const points = [{ from: 0, to: 0 }, { from: 100, to: 100 }, { from: 150, to: 300 }, { from: 500, to: 650 }];

  it('keeps unchanged rows level and spreads a change across the other side', () => {
    expect(mapPosition(points, 40)).toBe(40);
    expect(mapPosition(points, 125)).toBe(200);
    expect(mapPosition(points, 400)).toBe(550);
    expect(mapPosition(points, 600)).toBe(750);
    expect(mapPosition(invertPoints(points), 200)).toBe(125);
  });

  it('pairs the nth unchanged row in each group and drops pairs that would run backwards', () => {
    const row = (anchor: string, group: string, state = 'same') => ({ anchor, group, state });
    expect(unchangedRowPairs(
      [row('t', 'title'), row('a1', 'a'), row('a2', 'a', 'removed'), row('a3', 'a'), row('b1', 'b')],
      [row('t', 'title'), row('a1', 'a'), row('new', 'a', 'added'), row('a3', 'a'), row('b1', 'b')],
    )).toEqual([['t', 't'], ['a1', 'a1'], ['a3', 'a3'], ['b1', 'b1']]);
    // Group b moved ahead of group a on the After side: only the in-order pairs survive.
    expect(unchangedRowPairs([row('a1', 'a'), row('b1', 'b')], [row('b1', 'b'), row('a1', 'a')])).toEqual([['a1', 'a1']]);
  });
});

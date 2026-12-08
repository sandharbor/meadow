/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

/** One position in the source pane's content and the matching position in the other pane's. */
export interface AnchorPoint { from: number; to: number }

/**
 * Piecewise-linear map through anchor points sorted on both sides. Between two
 * anchors, the longer side's content spreads across the shorter side's.
 */
export function mapPosition(points: readonly AnchorPoint[], y: number): number {
  if (!points.length) return y;
  if (y <= points[0].from) return points[0].to + (y - points[0].from);
  for (let index = 1; index < points.length; index++) {
    const start = points[index - 1], end = points[index];
    if (y >= end.from) continue;
    const span = end.from - start.from;
    return span > 0 ? start.to + ((y - start.from) / span) * (end.to - start.to) : end.to;
  }
  const last = points[points.length - 1];
  return last.to + (y - last.from);
}

export const invertPoints = (points: readonly AnchorPoint[]): AnchorPoint[] => points.map(point => ({ from: point.to, to: point.from }));

interface AlignableRow { anchor: string; group: string; state: string }

/**
 * Pair unchanged rows the way the comparison aligned them: within a group, the
 * nth unchanged row on each side. Pairs that would run backwards on either side
 * (a reordered group) are dropped so the map stays monotonic.
 */
export function unchangedRowPairs(before: readonly AlignableRow[], after: readonly AlignableRow[]): [string, string][] {
  const ordinals = (rows: readonly AlignableRow[]) => {
    const seen = new Map<string, number>();
    return rows.flatMap((row, index) => {
      if (row.state !== 'same') return [];
      const ordinal = (seen.get(row.group) ?? 0) + 1; seen.set(row.group, ordinal);
      return [{ key: `${row.group}\u0000${ordinal}`, anchor: row.anchor, index }];
    });
  };
  const afterByKey = new Map(ordinals(after).map(entry => [entry.key, entry]));
  const pairs: [string, string][] = [];
  let lastAfter = -1;
  for (const entry of ordinals(before)) {
    const partner = afterByKey.get(entry.key);
    if (!partner || partner.index <= lastAfter) continue;
    pairs.push([entry.anchor, partner.anchor]); lastAfter = partner.index;
  }
  return pairs;
}

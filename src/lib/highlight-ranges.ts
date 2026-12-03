export interface HighlightRange {
  start: number;
  end: number;
  className: string;
  /**
   * Ranges on different layers combine (e.g. a match background with a group
   * underline); on the same layer the later range in the list wins where they overlap.
   */
  layer?: number;
}

export interface HighlightSegment {
  start: number;
  text: string;
  /** Classes of the ranges covering this piece, one per layer, lowest layer first. */
  className: string;
}

/** Splits `text` at every range boundary; each piece gets the classes of the ranges covering it. */
export function segmentRanges(text: string, ranges: HighlightRange[]): HighlightSegment[] {
  const len = text.length;
  const valid = ranges.filter((r) => r.end > r.start && r.start < len);
  if (valid.length === 0) return [{ start: 0, text, className: '' }];
  const cuts = new Set<number>([0, len]);
  for (const r of valid) {
    cuts.add(Math.max(0, r.start));
    cuts.add(Math.min(len, r.end));
  }
  const points = [...cuts].sort((a, b) => a - b);
  // Sweep from left to right, keeping the ranges that cover the current piece.
  const order = valid.map((r, i) => ({ r, i })).sort((a, b) => a.r.start - b.r.start);
  const active: { r: HighlightRange; i: number }[] = [];
  let next = 0;
  const segments: HighlightSegment[] = [];
  for (let p = 0; p < points.length - 1; p++) {
    const start = points[p];
    const end = points[p + 1];
    while (next < order.length && order[next].r.start <= start) active.push(order[next++]);
    for (let a = active.length - 1; a >= 0; a--) if (active[a].r.end <= start) active.splice(a, 1);
    const byLayer = new Map<number, { cls: string; i: number }>();
    for (const { r, i } of active) {
      const layer = r.layer ?? 0;
      const cur = byLayer.get(layer);
      if (!cur || i > cur.i) byLayer.set(layer, { cls: r.className, i });
    }
    const className = [...byLayer.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v.cls).join(' ');
    const last = segments[segments.length - 1];
    if (last && !className && !last.className) last.text += text.slice(start, end);
    else segments.push({ start, text: text.slice(start, end), className });
  }
  return segments;
}

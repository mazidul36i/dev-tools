import { describe, expect, it } from 'vitest';
import { segmentRanges } from './highlight-ranges';

const view = (text: string, ranges: Parameters<typeof segmentRanges>[1]) =>
  segmentRanges(text, ranges).map((s) => `${s.text}:${s.className}`);

describe('segmentRanges', () => {
  it('returns the whole text when there is nothing to highlight', () => {
    expect(segmentRanges('abc', [])).toEqual([{ start: 0, text: 'abc', className: '' }]);
  });

  it('splits at range boundaries and keeps offsets', () => {
    expect(segmentRanges('a1b22c', [{ start: 1, end: 2, className: 'm' }, { start: 3, end: 5, className: 'm' }])).toEqual([
      { start: 0, text: 'a', className: '' }, { start: 1, text: '1', className: 'm' }, { start: 2, text: 'b', className: '' },
      { start: 3, text: '22', className: 'm' }, { start: 5, text: 'c', className: '' },
    ]);
  });

  it('combines layers and lets later ranges win on the same layer', () => {
    expect(view('abcdef', [
      { start: 0, end: 6, className: 'match' },
      { start: 1, end: 5, className: 'g1', layer: 1 },
      { start: 2, end: 3, className: 'g2', layer: 1 },
    ])).toEqual(['a:match', 'b:match g1', 'c:match g2', 'de:match g1', 'f:match']);
  });

  it('ignores empty and out-of-range ranges', () => {
    expect(view('ab', [{ start: 1, end: 1, className: 'x' }, { start: 5, end: 9, className: 'y' }, { start: 1, end: 9, className: 'z' }]))
      .toEqual(['a:', 'b:z']);
  });
});

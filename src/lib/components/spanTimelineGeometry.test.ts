import { describe, expect, it } from 'vitest';
import { clusterMarks, visibleSegment } from './spanTimelineGeometry';

describe('Look back rail geometry', () => {
  it('draws equal-day history at rail edge with visible width', () => {
    expect(visibleSegment(100, 100, 100)).toEqual({ left: 97, width: 3, leftPx: 97, widthPx: 3 });
  });

  it('keeps existing band width when dates already have room', () => {
    expect(visibleSegment(20, 28, 100)).toEqual({ left: 20, width: 8, leftPx: 20, widthPx: 8 });
  });

});

describe('clusterMarks: marks that would overlap are drawn and labelled as one', () => {
  const at = (x: number) => ({ x });
  const xOf = (mark: { x: number }) => mark.x;

  it('keeps marks apart when each has room', () => {
    expect(clusterMarks([at(10), at(40)], xOf, 14)).toEqual([
      { items: [at(10)], from: 10, to: 10 },
      { items: [at(40)], from: 40, to: 40 }
    ]);
  });

  it('joins marks closer than the gap, in order along the rail, and chains a run of them', () => {
    expect(clusterMarks([at(30), at(10), at(20), at(60)], xOf, 14)).toEqual([
      { items: [at(10), at(20), at(30)], from: 10, to: 30 },
      { items: [at(60)], from: 60, to: 60 }
    ]);
  });

  it('draws nothing for no marks', () => {
    expect(clusterMarks([], xOf, 14)).toEqual([]);
  });
});

import { describe, it, expect } from 'vitest';
import { serializeResults, serializeDisplay, displaySignature, backendRankOf } from './resultSerializer.js';

const V3C = { hasVideos: true, timeFields: { item_time: 'middle_time_seconds' } };
const row = (id, score, t) => ({ id, score, metadata: { video_id: id.split('_')[0], middle_time_seconds: t } });

describe('serializeResults', () => {
  it('keeps the backend order with 1-based ranks, scores and keyframe identifiers', () => {
    const out = serializeResults({ results: [row('10_3', 0.9, 12), row('2_7', 0.5, 40.25)] }, 10000, V3C);
    expect(out).toEqual([
      { rank: 1, score: 0.9, item: '10', frame_id: '10_3', frame_t: 12 },
      { rank: 2, score: 0.5, item: '2', frame_id: '2_7', frame_t: 40.25 }
    ]);
  });

  it('applies the limit', () => {
    expect(serializeResults({ results: [{ id: 'a_1' }, { id: 'b_1' }, { id: 'c_1' }] }, 2)).toHaveLength(2);
  });

  it('describes every member of a temporal tuple, including unmatched steps', () => {
    const out = serializeResults({ results: [[null, row('1_2', 0.4, 5)], ['3_1', '3_9']] }, 10000, V3C);
    expect(out[0]).toMatchObject({ rank: 1, item: '1', frame_id: '1_2', frame_t: 5 });
    expect(out[0].tuple).toEqual([null, { item: '1', frame_id: '1_2', frame_t: 5 }]);
    expect(out[1].tuple).toEqual([{ item: '3', frame_id: '3_1' }, { item: '3', frame_id: '3_9' }]);
    expect(out[1].rank).toBe(2);
  });

  it('uses the image as item for image collections', () => {
    const out = serializeResults({ results: [{ id: '20190101_121948_000' }] }, 10000, { hasVideos: false });
    expect(out[0]).toEqual({ rank: 1, score: null, item: '20190101_121948_000', frame_id: '20190101_121948_000' });
  });
});

describe('backendRankOf', () => {
  it('is 1-based', () => {
    expect(backendRankOf({ tupleRank: 0 })).toBe(1);
    expect(backendRankOf({})).toBeNull();
  });
});

describe('serializeDisplay', () => {
  const rows = [
    [{ imgId: '5_1', videoId: '5', tupleRank: 4, raw: { metadata: { middle_time_seconds: 1 } } }, { imgId: '5_9', videoId: '5', tupleRank: 0 }],
    [{ imgId: '6_2', videoId: '6', tupleRank: 2 }]
  ];

  it('lists position, rank and the keyframe identifiers in the shown order, without row/col', () => {
    expect(serializeDisplay(rows, { context: V3C })).toEqual([
      { position: 1, rank: 5, item: '5', frame_id: '5_1', frame_t: 1 },
      { position: 2, rank: 1, item: '5', frame_id: '5_9' },
      { position: 3, rank: 3, item: '6', frame_id: '6_2' }
    ]);
  });

  it('leaves out the rank for grids that are not a result set', () => {
    expect(serializeDisplay(rows, { withRank: false, context: V3C })[0].rank).toBeUndefined();
  });

  it('changes signature only when the order changes', () => {
    const a = serializeDisplay(rows, { context: V3C });
    const b = serializeDisplay([rows[1], rows[0]], { context: V3C });
    expect(displaySignature(a)).not.toBe(displaySignature(b));
    expect(displaySignature(a)).toBe(displaySignature(serializeDisplay(rows, { context: V3C })));
  });
});

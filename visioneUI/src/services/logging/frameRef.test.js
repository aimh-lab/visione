import { describe, it, expect } from 'vitest';
import { frameRef, sequenceRef } from './frameRef.js';

const V3C = { hasVideos: true, timeFields: { item_time: 'middle_time_seconds' } };
const LSC = { hasVideos: false, timeFields: {} };

describe('frameRef', () => {
  it('describes a video keyframe by item, frame_id and frame_t', () => {
    const item = { imgId: '14062_78', videoId: '14062', raw: { metadata: { middle_time_seconds: 78.4049 } } };
    expect(frameRef(item, V3C)).toEqual({ item: '14062', frame_id: '14062_78', frame_t: 78.405 });
  });

  it('reads the time of a raw backend row and of a bare id through the lookup', () => {
    expect(frameRef({ imgId: '7_2', raw: { metadata: { middle_time_seconds: 0 } } }, V3C)).toEqual({ item: '7', frame_id: '7_2', frame_t: 0 });
    expect(frameRef({ imgId: '7_2', metadata: { middle_time_seconds: 4 } }, V3C).frame_t).toBe(4);
    expect(frameRef('7_2', { ...V3C, lookupTime: () => 12.5 })).toEqual({ item: '7', frame_id: '7_2', frame_t: 12.5 });
  });

  it('omits frame_t when the time is unknown', () => {
    expect(frameRef('14062_78', V3C)).toEqual({ item: '14062', frame_id: '14062_78' });
  });

  it('uses the image itself as item for image collections, without time', () => {
    const photo = { imgId: '20190101_121948_000', videoId: '20190101_12', raw: { metadata: { hour_msb_middletime: 3 } } };
    expect(frameRef(photo, LSC)).toEqual({ item: '20190101_121948_000', frame_id: '20190101_121948_000' });
  });

  it('returns null without a keyframe id', () => {
    expect(frameRef(null, V3C)).toBeNull();
    expect(frameRef({ imgId: '' }, V3C)).toBeNull();
  });
});

describe('sequenceRef', () => {
  it('names a video as item and an image group as group', () => {
    expect(sequenceRef('14062', V3C)).toEqual({ item: '14062' });
    expect(sequenceRef('20190101_12', LSC)).toEqual({ group: '20190101_12' });
    expect(sequenceRef('', V3C)).toEqual({});
  });
});

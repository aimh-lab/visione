import { describe, it, expect } from 'vitest';
import { buildRows } from './buildRows.js';

const profileWith = (modes, extra = {}) => ({ groupBy: { modes }, ...extra });
const RANK_DATE_VIDEO_MODES = [{ value: 'byrank' }, { value: 'bydate' }, { value: 'byvideo' }];

const item = (imgId, extra = {}) => ({ imgId, ...extra });
const withEpochSeconds = (imgId, epochSeconds, extra = {}) => item(imgId, { epoch: epochSeconds, ...extra });
const withYmd = (imgId, year, month, day, extra = {}) =>
  item(imgId, { raw: { metadata: { year, month, day, ...(extra.metadata || {}) } }, ...extra });

describe('buildRows: input guards', () => {
  it('returns [] for an empty array, without needing a valid runtimeProfile', () => {
    expect(buildRows([], { viewMode: 'byrank' })).toEqual([]);
  });

  it('returns [] for non-array items', () => {
    expect(buildRows(null, { viewMode: 'byrank' })).toEqual([]);
    expect(buildRows(undefined, { viewMode: 'byrank' })).toEqual([]);
  });
});

describe('buildRows: byrank / kind "rank" (no grouping)', () => {
  const profile = profileWith(RANK_DATE_VIDEO_MODES);

  it('chunks items into rows of 48 (the fixed virtual-row size), flagging __visioneNoGroupChunk', () => {
    const items = Array.from({ length: 50 }, (_, i) => item(`img-${i}`));
    const rows = buildRows(items, { viewMode: 'byrank', runtimeProfile: profile, resultsPerGroup: 5 });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveLength(48);
    expect(rows[1]).toHaveLength(2);
    expect(rows[0].__visioneNoGroupChunk).toBe(true);
    expect(rows[1].__visioneNoGroupChunk).toBe(true);
  });

  it('preserves relevance (input) order when sortMode is not time-based', () => {
    const items = [item('a'), item('b'), item('c')];
    const rows = buildRows(items, { viewMode: 'byrank', runtimeProfile: profile, sortMode: 'relevance' });
    expect(rows[0].map((i) => i.imgId)).toEqual(['a', 'b', 'c']);
  });

  it('sorts by ascending/descending epoch when sortMode is time_asc/time_desc, even ungrouped', () => {
    const items = [
      withEpochSeconds('newest', 3000),
      withEpochSeconds('oldest', 1000),
      withEpochSeconds('middle', 2000)
    ];
    const asc = buildRows(items, { viewMode: 'byrank', runtimeProfile: profile, sortMode: 'time_asc' });
    expect(asc[0].map((i) => i.imgId)).toEqual(['oldest', 'middle', 'newest']);

    const desc = buildRows(items, { viewMode: 'byrank', runtimeProfile: profile, sortMode: 'time_desc' });
    expect(desc[0].map((i) => i.imgId)).toEqual(['newest', 'middle', 'oldest']);
  });

  it('treats the legacy sortMode "time" the same as "time_asc"', () => {
    const items = [withEpochSeconds('b', 2000), withEpochSeconds('a', 1000)];
    const rows = buildRows(items, { viewMode: 'byrank', runtimeProfile: profile, sortMode: 'time' });
    expect(rows[0].map((i) => i.imgId)).toEqual(['a', 'b']);
  });
});

describe('buildRows: byvideo (kind "video")', () => {
  const profile = profileWith(RANK_DATE_VIDEO_MODES);

  it('groups items by their videoId field, capping (not splitting) oversized groups at resultsPerGroup', () => {
    const items = [
      item('v1-1', { videoId: 'v1' }),
      item('v1-2', { videoId: 'v1' }),
      item('v1-3', { videoId: 'v1' }),
      item('v2-1', { videoId: 'v2' })
    ];
    const rows = buildRows(items, { viewMode: 'byvideo', runtimeProfile: profile, resultsPerGroup: 2 });

    // v1's 3 items are capped to its first 2 (the 3rd is dropped, not moved to
    // a continuation row); v2 gets its own row, same as byhour's hour_id grouping.
    const v1Rows = rows.filter((r) => r.__visioneGroupKey === 'v1');
    expect(v1Rows).toHaveLength(1);
    expect(v1Rows[0].map((i) => i.imgId)).toEqual(['v1-1', 'v1-2']);

    const v2Rows = rows.filter((r) => r.__visioneGroupKey === 'v2');
    expect(v2Rows).toHaveLength(1);
    expect(v2Rows[0]).toHaveLength(1);
  });

  it('gives the same capped result regardless of resultsAutoFit (both branches converge)', () => {
    const items = [item('a', { videoId: 'v1' }), item('b', { videoId: 'v1' }), item('c', { videoId: 'v1' })];
    const withAuto = buildRows(items, { viewMode: 'byvideo', runtimeProfile: profile, resultsPerGroup: 2, resultsAutoFit: true });
    const withoutAuto = buildRows(items, { viewMode: 'byvideo', runtimeProfile: profile, resultsPerGroup: 2, resultsAutoFit: false });
    expect(withoutAuto).toEqual(withAuto);
    expect(withAuto[0].map((i) => i.imgId)).toEqual(['a', 'b']);
  });
});

describe('buildRows: bydate (kind "date")', () => {
  const profile = profileWith(RANK_DATE_VIDEO_MODES);

  it('groups items by day (from explicit year/month/day metadata) into one row per day', () => {
    const items = [
      withYmd('a', 2024, 1, 15),
      withYmd('b', 2024, 1, 15),
      withYmd('c', 2024, 1, 16)
    ];
    const rows = buildRows(items, { viewMode: 'bydate', runtimeProfile: profile, resultsPerGroup: 10 });
    expect(rows).toHaveLength(2);
    const byKey = Object.fromEntries(rows.map((r) => [r.__visioneGroupKey, r.map((i) => i.imgId)]));
    expect(byKey['2024-01-15']).toEqual(['a', 'b']);
    expect(byKey['2024-01-16']).toEqual(['c']);
  });

  it('orders day-groups by date when sortMode is time_desc/time_asc', () => {
    const items = [withYmd('early', 2024, 1, 1), withYmd('late', 2024, 6, 1)];
    const desc = buildRows(items, { viewMode: 'bydate', runtimeProfile: profile, sortMode: 'time_desc' });
    expect(desc.map((r) => r.__visioneGroupKey)).toEqual(['2024-06-01', '2024-01-01']);

    const asc = buildRows(items, { viewMode: 'bydate', runtimeProfile: profile, sortMode: 'time_asc' });
    expect(asc.map((r) => r.__visioneGroupKey)).toEqual(['2024-01-01', '2024-06-01']);
  });

  it('falls back to a per-item "unknown-date-<id>" bucket when no date/epoch is resolvable', () => {
    const items = [item('mystery')];
    const rows = buildRows(items, { viewMode: 'bydate', runtimeProfile: profile });
    expect(rows).toHaveLength(1);
    expect(rows[0].__visioneGroupKey).toBe('unknown-date-mystery');
  });
});

describe('buildRows: metadata grouping (kind "metadata")', () => {
  const metadataProfile = profileWith([{ value: 'bycountry', metadata: 'country' }]);
  const hourIdProfile = profileWith([{ value: 'byhour', metadata: 'hour_id' }]);

  it('groups by an arbitrary (non-video-like) metadata field, bucketing missing values as "N/A"', () => {
    const items = [
      item('a', { raw: { metadata: { country: 'Ireland' } } }),
      item('b', { raw: { metadata: { country: 'Ireland' } } }),
      item('c', { raw: { metadata: {} } })
    ];
    const rows = buildRows(items, { viewMode: 'bycountry', runtimeProfile: metadataProfile, resultsPerGroup: 10 });
    const byKey = Object.fromEntries(rows.map((r) => [r.__visioneGroupKey, r.map((i) => i.imgId)]));
    expect(byKey.Ireland).toEqual(['a', 'b']);
    expect(byKey['N/A']).toEqual(['c']);
  });

  it('treats a video-like metadata field (e.g. "hour_id") as an hour bucket, capping (not splitting) oversized groups', () => {
    const items = [
      item('a', { raw: { metadata: { hour_id: '20240101_08' } } }),
      item('b', { raw: { metadata: { hour_id: '20240101_08' } } }),
      item('c', { raw: { metadata: { hour_id: '20240101_08' } } })
    ];
    const rows = buildRows(items, { viewMode: 'byhour', runtimeProfile: hourIdProfile, resultsPerGroup: 2 });
    // Capped at 2, NOT split into a second continuation row (unlike byvideo above).
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveLength(2);
    expect(rows[0].__visioneGroupKey).toBe('20240101_08');
  });
});

describe('buildRows: groupOrder "alphanumeric" and sortMode "id"', () => {
  const siteProfile = profileWith(
    [{ value: 'byrank' }, { value: 'bysite', metadata: 'dive_site', groupOrder: 'alphanumeric' }, { value: 'byvideo' }],
    { sortModes: ['relevance', 'id'], timeBadge: { source: 'item_time' } }
  );
  const site = (id, diveSite, videoId = id.split('_')[0]) =>
    item(id, { videoId, raw: { metadata: diveSite ? { dive_site: diveSite } : {} } });

  const mixed = () => [site('z_1', 'Site10'), site('y_1'), site('x_1', 'Site2'), site('w_1', 'Site10'), site('v_1', 'alpha')];

  it('sortMode "relevance": metadata groups follow their best-ranked item, items keep rank order (like byvideo)', () => {
    const rows = buildRows(mixed(), { viewMode: 'bysite', sortMode: 'relevance', runtimeProfile: siteProfile, resultsPerGroup: 10 });
    expect(rows.map((r) => r.__visioneGroupKey)).toEqual(['Site10', 'N/A', 'Site2', 'alpha']);
    expect(rows[0].map((i) => i.imgId)).toEqual(['z_1', 'w_1']);
  });

  it('sortMode "id": groups alphanumerically (numbers by value), "N/A" last, items by ID', () => {
    const rows = buildRows(mixed(), { viewMode: 'bysite', sortMode: 'id', runtimeProfile: siteProfile, resultsPerGroup: 10 });
    expect(rows.map((r) => r.__visioneGroupKey)).toEqual(['alpha', 'Site2', 'Site10', 'N/A']);
    expect(rows[2].map((i) => i.imgId)).toEqual(['w_1', 'z_1']);
  });

  it('sortMode "id" orders the whole list by rank layout, and videos by ID in byvideo', () => {
    const items = [site('b_10'), site('a_3'), site('b_2'), site('a_1')];
    const rank = buildRows(items, { viewMode: 'byrank', sortMode: 'id', runtimeProfile: siteProfile });
    expect(rank.flat().map((i) => i.imgId)).toEqual(['a_1', 'a_3', 'b_2', 'b_10']);
    const byVideo = buildRows(items, { viewMode: 'byvideo', sortMode: 'id', runtimeProfile: siteProfile, resultsPerGroup: 10 });
    expect(byVideo.map((r) => r.map((i) => i.imgId))).toEqual([['a_1', 'a_3'], ['b_2', 'b_10']]);
  });

  it('ignores sortMode "id" when the profile does not offer it', () => {
    const items = [site('b_1'), site('a_1')];
    const rows = buildRows(items, { viewMode: 'byrank', sortMode: 'id', runtimeProfile: profileWith([{ value: 'byrank' }]) });
    expect(rows.flat().map((i) => i.imgId)).toEqual(['b_1', 'a_1']);
  });

  it('limitPerGroup caps a metadata group at resultsPerGroup (like byvideo) instead of splitting it', () => {
    const capped = profileWith([{ value: 'bysite', metadata: 'dive_site', limitPerGroup: true }]);
    const items = [site('a_1', 'S'), site('a_2', 'S'), site('a_3', 'S'), site('b_1', 'T')];
    const rows = buildRows(items, { viewMode: 'bysite', runtimeProfile: capped, resultsPerGroup: 2 });
    expect(rows.map((r) => r.map((i) => i.imgId))).toEqual([['a_1', 'a_2'], ['b_1']]);
    const uncapped = buildRows(items, { viewMode: 'bysite', runtimeProfile: siteProfile, resultsPerGroup: 2 });
    expect(uncapped).toHaveLength(3);
  });
});

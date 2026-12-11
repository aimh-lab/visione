import { describe, it, expect } from 'vitest';
import { collectSegments, saveToDirectory, buildBundle, eventLogFileOf } from './diskWriter.js';

function fakeStore(segments, files = []) {
  const state = { segments: structuredClone(segments), files: structuredClone(files), deleted: [] };
  return {
    state,
    listSegmentIds: async () => Object.keys(state.segments).sort(),
    readEvents: async (id) => state.segments[id].map((event, i) => ({ id: i, user: 'ann', segmentId: id, event })),
    readFiles: async (id) => state.files.filter((f) => f.segmentId === id),
    deleteSegment: async (id) => { delete state.segments[id]; state.files = state.files.filter((f) => f.segmentId !== id); state.deleted.push(id); },
    readLegacy: async () => [],
    clearLegacy: async () => {}
  };
}

function fakeDirectory({ failOn = null } = {}) {
  const written = {};
  const dir = (prefix) => ({
    name: 'logs',
    getDirectoryHandle: async (name) => dir(`${prefix}${name}/`),
    getFileHandle: async (name) => ({
      createWritable: async () => ({
        write: async (content) => {
          if (failOn && `${prefix}${name}`.includes(failOn)) throw new Error('disk full');
          written[`${prefix}${name}`] = content;
        },
        close: async () => {}
      })
    })
  });
  return { root: dir(''), written };
}

const header = (ts) => ({ timestamp: ts, action: 'system.segment_start', value: 'ann' });
const scroll = (ts) => ({ timestamp: ts, action: 'browsing.inter_video.inspection.scroll', value: '0-9' });

describe('eventLogFileOf', () => {
  it('names the file with the first and last event timestamps', () => {
    expect(eventLogFileOf('ann', [header(100), scroll(250), scroll(180)]).path).toBe('ann/eventlog/100_250_ann.json');
  });
});

describe('saveToDirectory', () => {
  it('writes each waiting segment separately and removes it from the store', async () => {
    const store = fakeStore(
      { '100': [header(100), scroll(150)], '500': [header(500), scroll(900)], '950': [header(950)] },
      [{ path: 'ann/results/120_ann.json', segmentId: '100', content: '[]' }]
    );
    const { root, written } = fakeDirectory();
    const summary = await saveToDirectory(store, root, { excludeSegmentId: '950' });

    expect(Object.keys(written).sort()).toEqual([
      'ann/eventlog/100_150_ann.json', 'ann/eventlog/500_900_ann.json', 'ann/results/120_ann.json'
    ]);
    expect(summary).toEqual({ segments: 2, files: 3, events: 4 });
    expect(Object.keys(store.state.segments)).toEqual(['950']);
  });

  it('keeps a segment in the store when writing it fails', async () => {
    const store = fakeStore({ '100': [header(100), scroll(150)], '500': [header(500), scroll(900)] });
    const { root } = fakeDirectory({ failOn: '500_900' });
    await expect(saveToDirectory(store, root)).rejects.toThrow('disk full');
    expect(Object.keys(store.state.segments)).toEqual(['500']);
  });

  it('drops header-only segments without writing a file', async () => {
    const store = fakeStore({ '100': [header(100)] });
    const { root, written } = fakeDirectory();
    const summary = await saveToDirectory(store, root);
    expect(written).toEqual({});
    expect(summary.files).toBe(0);
    expect(store.state.deleted).toEqual(['100']);
  });
});

describe('collectSegments / buildBundle', () => {
  it('skips the open segment', async () => {
    const store = fakeStore({ '100': [header(100), scroll(150)], '500': [header(500), scroll(600)] });
    const segments = await collectSegments(store, { excludeSegmentId: '500' });
    expect(segments.map((s) => s.segmentId)).toEqual(['100']);
  });

  it('bundles the same paths without deleting anything', async () => {
    const store = fakeStore({ '100': [header(100), scroll(150)] }, [{ path: 'ann/display/130_ann.json', segmentId: '100', content: '{"items":[]}' }]);
    const bundle = await buildBundle(store);
    expect(Object.keys(bundle.files).sort()).toEqual(['ann/display/130_ann.json', 'ann/eventlog/100_150_ann.json']);
    expect(bundle.files['ann/display/130_ann.json']).toEqual({ items: [] });
    expect(store.state.deleted).toEqual([]);
  });
});

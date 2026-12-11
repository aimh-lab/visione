import { describe, it, expect, vi, beforeEach } from 'vitest';

const written = [];
vi.mock('./eventLogger.js', () => {
  let seq = 0;
  const current = new Map();
  return {
    eventLogger: {
      getMediaContext: () => ({ hasVideos: true }),
      nextDisplayId: () => `d-${++seq}`,
      logFile: (kind, content, timestamp) => { written.push({ kind, content, timestamp }); return `${kind}/${timestamp}.json`; },
      logSystem: (action, value, fields, timestamp) => { written.push({ action, value, fields, timestamp }); },
      setCurrentDisplay: (view, d) => (d ? current.set(view, d) : current.delete(view)),
      getCurrentDisplay: (view) => current.get(view) || null
    }
  };
});

const { recordDisplay, clearDisplay } = await import('./displayLog.js');
const { eventLogger } = await import('./eventLogger.js');

const rows = [[{ imgId: '1_1', tupleRank: 0 }, { imgId: '2_1', tupleRank: 1 }]];
const header = { queryId: 'q1', data_file: 'results/1.json' };

describe('recordDisplay', () => {
  beforeEach(() => { written.length = 0; vi.useFakeTimers(); vi.setSystemTime(10_000); });

  it('writes the display file and system.display at once, without row/col', () => {
    const id = recordDisplay({ view: 'results', rows, contextKey: 'q1', header, causeOf: () => 'query' });
    const file = written.find((w) => w.kind === 'display');
    const record = written.find((w) => w.action === 'system.display');
    expect(file.content.items).toEqual([
      { position: 1, rank: 1, item: '1', frame_id: '1_1' },
      { position: 2, rank: 2, item: '2', frame_id: '2_1' }
    ]);
    expect(file.content.columns).toBeUndefined();
    expect(record).toMatchObject({ value: 'query', timestamp: 10_000, fields: { displayId: id, count: 2, queryId: 'q1' } });
    expect(record.fields.data_file).toBeUndefined();
    expect(eventLogger.getCurrentDisplay('results')).toMatchObject({ displayId: id, count: 2, timestamp: 10_000 });
  });

  it('keeps the same display while the order does not change', () => {
    const a = recordDisplay({ view: 'results', rows, contextKey: 'q2', header });
    written.length = 0;
    expect(recordDisplay({ view: 'results', rows, contextKey: 'q2', header })).toBe(a);
    expect(written).toHaveLength(0);
  });

  it('writes a new display when a closed grid is shown again', () => {
    const a = recordDisplay({ view: 'summary', rows, contextKey: 'v1', header: {} });
    clearDisplay('summary');
    expect(eventLogger.getCurrentDisplay('summary')).toBeNull();
    expect(recordDisplay({ view: 'summary', rows, contextKey: 'v1', header: {} })).not.toBe(a);
  });
});

import { describe, it, expect } from 'vitest';
import { createViewportTracker, USER_SETTLE_MS, SYSTEM_SETTLE_MS, RETRY_MS, MAX_WAIT_MS } from './viewportTracker.js';

function setup({ displayId = 'd-1', displayTimestamp = 0 } = {}) {
  const records = [];
  let time = 1000;
  const timers = new Map();
  let nextId = 1;
  let screen = { displayId, displayTimestamp, positions: [] };
  const tracker = createViewportTracker({
    measure: () => screen,
    emit: (r) => records.push(r),
    now: () => time,
    setTimer: (fn, ms) => { timers.set(nextId, { fn, at: time + ms }); return nextId++; },
    clearTimer: (id) => timers.delete(id)
  });
  const advance = (ms) => {
    const end = time + ms;
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      time = Math.max(time, due[1].at);
      due[1].fn();
    }
    time = end;
  };
  const range = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => first + i);
  return {
    records, tracker, advance,
    now: () => time,
    show: (first, last, extra = {}) => { screen = { ...screen, positions: range(first, last), ...extra }; },
    touch: (opts) => tracker.touch(opts)
  };
}

describe('viewportTracker', () => {
  it('records the first view of a display as system.viewport, cause display', () => {
    const t = setup();
    t.show(1, 24); t.touch();
    t.advance(SYSTEM_SETTLE_MS);
    expect(t.records).toEqual([{ kind: 'viewport', cause: 'display', displayId: 'd-1', first: 1, last: 24, value: '1-24', timestamp: 1000 }]);
  });

  it('records a user scroll with its new range', () => {
    const t = setup();
    t.show(1, 24); t.touch(); t.advance(SYSTEM_SETTLE_MS);
    t.show(13, 36); t.touch({ scrolled: true, byUser: true });
    t.advance(USER_SETTLE_MS);
    expect(t.records[1]).toMatchObject({ kind: 'scroll', first: 13, last: 36, value: '13-36' });
    expect(t.records[1].cause).toBeUndefined();
  });

  it('merges an automatic jump and its smooth follow-up into the first view of the display', () => {
    const t = setup();
    t.show(1, 45); t.touch();                         // the summary is rendered
    t.advance(50);
    t.show(10, 54); t.touch({ scrolled: true });      // instant scroll to the keyframe
    t.advance(400);
    t.show(28, 72); t.touch({ scrolled: true });      // smooth refinement
    t.advance(SYSTEM_SETTLE_MS);
    expect(t.records).toHaveLength(1);
    expect(t.records[0]).toMatchObject({ kind: 'viewport', cause: 'display', value: '28-72' });
  });

  it('records a scroll VISIONE makes by itself as auto_scroll, and a resize as layout', () => {
    const t = setup();
    t.show(1, 24); t.touch(); t.advance(SYSTEM_SETTLE_MS);
    t.show(40, 63); t.touch({ scrolled: true }); t.advance(SYSTEM_SETTLE_MS);
    t.show(40, 70); t.touch(); t.advance(SYSTEM_SETTLE_MS);
    expect(t.records.map((r) => [r.kind, r.cause, r.value])).toEqual([
      ['viewport', 'display', '1-24'], ['viewport', 'auto_scroll', '40-63'], ['viewport', 'layout', '40-70']
    ]);
  });

  it('a gesture records a pending automatic change before the user moves the view', () => {
    const t = setup();
    t.show(1, 24); t.touch(); t.advance(SYSTEM_SETTLE_MS);
    t.show(40, 63); t.touch({ scrolled: true });
    t.advance(100);
    t.tracker.gesture();
    expect(t.records[1]).toMatchObject({ kind: 'viewport', cause: 'auto_scroll', value: '40-63' });
    t.show(50, 73); t.touch({ scrolled: true, byUser: true }); t.advance(USER_SETTLE_MS);
    expect(t.records[2]).toMatchObject({ kind: 'scroll', value: '50-73' });
  });

  it('the first view of a new display is never a scroll', () => {
    const t = setup();
    t.show(1, 24); t.touch(); t.advance(SYSTEM_SETTLE_MS);
    t.show(1, 24, { displayId: 'd-2' }); t.touch({ scrolled: true, byUser: true }); t.advance(USER_SETTLE_MS);
    expect(t.records[1]).toMatchObject({ kind: 'viewport', cause: 'display', displayId: 'd-2' });
  });

  it('waits for the display file and is not stamped before it', () => {
    const t = setup({ displayId: '' });
    t.show(1, 24); t.touch();
    t.advance(SYSTEM_SETTLE_MS + RETRY_MS);
    expect(t.records).toHaveLength(0);
    t.show(1, 24, { displayId: 'd-1', displayTimestamp: 1500 });
    t.advance(RETRY_MS);
    expect(t.records).toEqual([expect.objectContaining({ cause: 'display', timestamp: 1500 })]);
  });

  it('gives up on a grid that never shows anything (hidden)', () => {
    const t = setup();
    t.touch();
    t.advance(MAX_WAIT_MS + SYSTEM_SETTLE_MS + RETRY_MS);
    t.show(1, 24);
    t.advance(MAX_WAIT_MS);
    expect(t.records).toHaveLength(0);
  });

  it('does not repeat an unchanged range, and starts over after reset', () => {
    const t = setup();
    t.show(1, 24); t.touch(); t.advance(SYSTEM_SETTLE_MS);
    t.touch({ scrolled: true, byUser: true }); t.advance(USER_SETTLE_MS);
    expect(t.records).toHaveLength(1);
    t.tracker.reset();
    t.touch(); t.advance(SYSTEM_SETTLE_MS);
    expect(t.records.map((r) => r.cause)).toEqual(['display', 'display']);
  });
});

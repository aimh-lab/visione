import { describe, it, expect } from 'vitest';
import { createHoverTracker, HOVER_MIN_MS, HOVER_MERGE_MS } from './hoverTracker.js';

function setup() {
  const hovers = [];
  let time = 1000;
  const timers = new Map();
  let nextId = 1;
  const runDue = () => {
    for (const [id, timer] of [...timers]) if (timer.at <= time) { timers.delete(id); timer.fn(); }
  };
  const tracker = createHoverTracker({
    emit: (h) => hovers.push(h),
    now: () => time,
    setTimer: (fn, ms) => { timers.set(nextId, { fn, at: time + ms }); return nextId++; },
    clearTimer: (id) => timers.delete(id)
  });
  return { hovers, tracker, advance: (ms) => { time += ms; runDue(); } };
}

describe('hoverTracker', () => {
  it('emits one event with start time and duration, once the pointer is gone', () => {
    const t = setup();
    t.tracker.enter('a', { rank: 3 });
    t.advance(800);
    t.tracker.leave('a');
    expect(t.hovers).toHaveLength(0); // it may still come back
    t.advance(HOVER_MERGE_MS);
    expect(t.hovers).toEqual([{ key: 'a', data: { rank: 3 }, timestamp: 1000, durationMs: 800 }]);
  });

  it('ignores the pointer passing over a keyframe', () => {
    const t = setup();
    t.tracker.enter('a');
    t.advance(HOVER_MIN_MS - 1);
    t.tracker.leave('a');
    t.advance(HOVER_MERGE_MS);
    expect(t.hovers).toHaveLength(0);
  });

  it('merges leaving and coming back to the same keyframe, without counting the gap', () => {
    const t = setup();
    t.tracker.enter('a');
    t.advance(200); t.tracker.leave('a');
    t.advance(170); t.tracker.enter('a');
    t.advance(1700); t.tracker.end(); // scroll
    t.advance(100); t.tracker.enter('a');
    t.advance(100); t.tracker.leave('a');
    t.advance(HOVER_MERGE_MS);
    expect(t.hovers).toEqual([{ key: 'a', data: undefined, timestamp: 1000, durationMs: 2000 }]);
  });

  it('two short passes over the same keyframe do not add up to a hover unless the pointer rests', () => {
    const t = setup();
    t.tracker.enter('a'); t.advance(100); t.tracker.leave('a');
    t.advance(HOVER_MERGE_MS + 1);
    t.tracker.enter('a'); t.advance(100); t.tracker.leave('a');
    t.advance(HOVER_MERGE_MS);
    expect(t.hovers).toHaveLength(0);
  });

  it('a hover on another keyframe closes the previous one at once', () => {
    const t = setup();
    t.tracker.enter('a');
    t.advance(400); t.tracker.leave('a');
    t.advance(50); t.tracker.enter('b');
    t.advance(100);
    t.tracker.leave('a'); // late leave of the old keyframe: ignored
    t.advance(300);
    t.tracker.flush();
    expect(t.hovers.map((h) => [h.key, h.timestamp, h.durationMs])).toEqual([['a', 1000, 400], ['b', 1450, 400]]);
  });

  it('flush emits the current hover immediately', () => {
    const t = setup();
    t.tracker.enter('a');
    t.advance(500);
    t.tracker.flush();
    t.advance(HOVER_MERGE_MS);
    expect(t.hovers.map((h) => h.durationMs)).toEqual([500]);
  });
});

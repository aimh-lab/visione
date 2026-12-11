// Turns pointer enter/leave on keyframes into one hover event per keyframe,
// with the time the pointer spent on it. Pure module: timers are injected.

/**
 * Hovers shorter than this are the pointer travelling across a keyframe, not
 * an inspection: crossing a card takes about 100-200 ms, and a single visual
 * fixation lasts about 200-300 ms. Stricter thresholds can be applied in the
 * analysis on `durationMs`; shorter hovers are not recoverable.
 */
export const HOVER_MIN_MS = 300;

/**
 * Leaving a keyframe and coming back to it within this time, without resting
 * on another one, continues the same hover (pointer jitter on the card edge,
 * a scroll that leaves the keyframe under the pointer).
 */
export const HOVER_MERGE_MS = 1000;

/**
 * @param {object} options
 * @param {(hover: {key: string, data: any, timestamp: number, durationMs: number}) => void} options.emit
 *   called when a hover of at least `minMs` ends; `timestamp` is when it started,
 *   `durationMs` the time the pointer was on the keyframe (gaps excluded)
 */
export function createHoverTracker({
  emit,
  minMs = HOVER_MIN_MS,
  mergeMs = HOVER_MERGE_MS,
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout
}) {
  /** @type {{key: string, data: any, startedAt: number, enteredAt: number, onMs: number, away: boolean, timer: any} | null} */
  let current = null;

  // The pointer is no longer on the current keyframe: wait `mergeMs` for it to come back.
  function pause() {
    if (!current || current.away) return;
    current.onMs += now() - current.enteredAt;
    current.away = true;
    current.timer = setTimer(close, mergeMs);
  }

  // The hover is over: emit it if it was long enough.
  function close() {
    if (!current) return;
    if (!current.away) current.onMs += now() - current.enteredAt;
    clearTimer(current.timer);
    const finished = current;
    current = null;
    if (finished.onMs >= minMs) {
      emit({ key: finished.key, data: finished.data, timestamp: finished.startedAt, durationMs: finished.onMs });
    }
  }

  return {
    /** The pointer entered a keyframe. `data` is passed back to emit. */
    enter(key, data) {
      if (current?.key === key) {
        if (current.away) {
          clearTimer(current.timer);
          current.timer = null;
          current.away = false;
          current.enteredAt = now();
        }
        return;
      }
      close();
      const at = now();
      current = { key, data, startedAt: at, enteredAt: at, onMs: 0, away: false, timer: null };
    },
    /** The pointer left the keyframe `key` (ignored if another one is already hovered). */
    leave(key) {
      if (current && current.key === key) pause();
    },
    /** The keyframe under the pointer may change (scroll): like a leave. */
    end: pause,
    /** Emit the current hover now (grid removed). */
    flush: close
  };
}

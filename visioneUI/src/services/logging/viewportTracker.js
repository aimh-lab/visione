// Turns "the grid moved" into viewport records: which display positions are
// on screen. A change caused by the user (wheel, touch, scrollbar, keys) is a
// scroll event; any other change (the first view of a display, VISIONE
// scrolling the grid by itself, a resize) is a system.viewport record.
// Pure module: the measurement and the timers are injected.

/** A user scroll is recorded once the grid has not moved for this long. */
export const USER_SETTLE_MS = 200;
/**
 * A change not made by the user is recorded once the grid has not moved for
 * this long: long enough for a programmatic scroll and its follow-up (the
 * summary jumps to a keyframe, then refines with a smooth scroll 400 ms later).
 */
export const SYSTEM_SETTLE_MS = 600;
/** While the grid has no display file yet, measuring is retried every RETRY_MS for at most MAX_WAIT_MS. */
export const RETRY_MS = 300;
export const MAX_WAIT_MS = 3000;
/** A keyframe counts as visible when at least this fraction of its height is inside the viewport. */
export const VISIBLE_FRACTION = 0.5;

/**
 * @typedef {{kind: 'scroll'|'viewport', cause?: 'display'|'auto_scroll'|'layout', displayId: string,
 *   first: number, last: number, value: string, timestamp: number}} ViewportRecord
 * @param {object} options
 * @param {() => {displayId: string, displayTimestamp?: number, positions: number[]} | null} options.measure
 *   the current display of the grid and the display positions on screen
 * @param {(record: ViewportRecord) => void} options.emit
 */
export function createViewportTracker({
  measure,
  emit,
  userSettleMs = USER_SETTLE_MS,
  systemSettleMs = SYSTEM_SETTLE_MS,
  retryMs = RETRY_MS,
  maxWaitMs = MAX_WAIT_MS,
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout
}) {
  let timer = null;
  let touchedAt = 0;
  /** @type {{byUser: boolean, scrolled: boolean, since: number} | null} */
  let pending = null;
  let lastKey = '';
  let lastDisplayId = '';

  function arm(ms) {
    if (timer) clearTimer(timer);
    timer = setTimer(fire, ms);
  }

  function fire() {
    if (timer) clearTimer(timer);
    timer = null;
    if (!pending) return;
    const measured = measure();
    const positions = (measured?.positions || []).filter((p) => Number.isFinite(p));
    if (!measured?.displayId || positions.length === 0) {
      // No display file yet, or nothing on screen (hidden grid): wait a little.
      if (now() - pending.since < maxWaitMs) arm(retryMs);
      else pending = null;
      return;
    }
    const change = pending;
    pending = null;
    const first = Math.min(...positions);
    const last = Math.max(...positions);
    const value = `${first}-${last}`;
    const key = `${measured.displayId}#${value}`;
    if (key === lastKey) return;
    const newDisplay = measured.displayId !== lastDisplayId;
    lastKey = key;
    lastDisplayId = measured.displayId;
    const timestamp = Math.max(touchedAt, Number(measured.displayTimestamp) || 0);
    const record = { displayId: measured.displayId, first, last, value, timestamp };
    if (newDisplay) emit({ kind: 'viewport', cause: 'display', ...record });
    else if (change.byUser) emit({ kind: 'scroll', ...record });
    else emit({ kind: 'viewport', cause: change.scrolled ? 'auto_scroll' : 'layout', ...record });
  }

  return {
    /**
     * What is on screen may have changed. `scrolled`: the grid scrolled;
     * `byUser`: because of a user gesture (see gesture()).
     */
    touch({ byUser = false, scrolled = false } = {}) {
      touchedAt = now();
      pending = pending || { byUser: false, scrolled: false, since: touchedAt };
      pending.byUser = pending.byUser || byUser;
      pending.scrolled = pending.scrolled || scrolled;
      arm(pending.byUser ? userSettleMs : systemSettleMs);
    },
    /**
     * The user starts a gesture that may scroll the grid: a change not made by
     * the user that is still settling is recorded now, before the view moves.
     */
    gesture() {
      if (pending && !pending.byUser) fire();
    },
    /** Forget the current viewport (grid closed). */
    reset() {
      if (timer) clearTimer(timer);
      timer = null;
      pending = null;
      lastKey = '';
      lastDisplayId = '';
    }
  };
}

/**
 * Keyframes of a scroll container that are on screen, in DOM (display) order.
 * Cards are the elements carrying `data-img-id`.
 * @returns {string[]} imgIds
 */
export function visibleImgIds(containerEl, fraction = VISIBLE_FRACTION) {
  if (!containerEl) return [];
  const view = containerEl.getBoundingClientRect();
  if (view.height <= 0) return [];
  const out = [];
  for (const card of containerEl.querySelectorAll('[data-img-id]')) {
    const rect = card.getBoundingClientRect();
    if (rect.height <= 0) continue;
    const overlap = Math.min(rect.bottom, view.bottom) - Math.max(rect.top, view.top);
    if (overlap >= rect.height * fraction) out.push(String(card.dataset.imgId || ''));
  }
  return out.filter(Boolean);
}

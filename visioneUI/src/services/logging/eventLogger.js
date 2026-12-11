// The application's interaction logger (singleton `eventLogger`).
//
//   logEvent(action, value, fields)   a user interaction (a leaf of the hierarchy)
//   logSystem(action, value, fields)  a system record (system.*)
//   logFile(kind, content)            a result or display file; returns its path
//
// Events are queued in memory, flushed to IndexedDB (logStore) every few
// seconds, and moved to disk by saveToDisk() (diskWriter). Format and
// semantics: docs/logging/LOGGING.md.
import { LOG_VERSION, HIERARCHY_VERSION, isKnownAction, validateEvent } from './catalog.js';
import { createLogStore, isLogStoreAvailable } from './logStore.js';
import { saveToDirectory, buildBundle, getSaveDirectory, getSavedDirectoryName, supportsDirectoryAccess } from './diskWriter.js';
import { frameRef, sequenceRef } from './frameRef.js';

const FLUSH_INTERVAL_MS = 2000;
const FLUSH_MAX_EVENTS = 200;
const DEV = typeof import.meta !== 'undefined' && !!import.meta.env?.DEV;

export function sanitizeUser(value) {
  const cleaned = String(value || '').trim().replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return cleaned || 'unknown-user';
}

export function createEventLogger({ store = null, now = () => Date.now() } = {}) {
  const pageLoadId = `p-${now()}`;
  let logStore = store;
  let queue = [];
  let flushTimer = null;
  let flushing = Promise.resolve();
  let paused = false;
  let started = false;
  let segmentId = '';
  let lastFileStamp = { results: 0, display: 0 };
  let querySeq = 0;
  let nextCause = null;
  let currentQueryId = '';
  let displaySeq = 0;
  /** view ('results' | 'summary') -> {displayId, positions: Map<frame_id, position>} */
  const currentDisplays = new Map();
  /** @type {() => import('./frameRef.js').MediaContext} */
  let mediaContext = () => ({});
  let describer = null;
  let context = { user: 'unknown-user', memberId: '', challengeType: '', evaluationId: '', settings: {} };

  function getStore() {
    if (!logStore && isLogStoreAvailable()) logStore = createLogStore();
    return logStore;
  }

  function scheduleFlush() {
    if (queue.length >= FLUSH_MAX_EVENTS) { flush(); return; }
    if (flushTimer) return;
    flushTimer = setTimeout(() => { flushTimer = null; flush(); }, FLUSH_INTERVAL_MS);
  }

  /** Write queued events to IndexedDB. Resolves when they are stored. */
  function flush() {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    const target = getStore();
    if (!target || queue.length === 0) return flushing;
    const batch = queue;
    queue = [];
    flushing = flushing
      .then(() => target.addEvents(batch))
      .catch((error) => {
        // Keep the events for the next attempt rather than losing them.
        queue = batch.concat(queue);
        console.warn('[eventLogger] could not store events', error);
      });
    return flushing;
  }

  function push(event) {
    if (DEV) {
      const problems = validateEvent(event);
      if (problems.length) console.warn('[eventLogger]', problems.join('; '), event);
    }
    queue.push({ user: context.user, segmentId, event });
    scheduleFlush();
  }

  function clean(fields) {
    const out = {};
    for (const [key, value] of Object.entries(fields || {})) {
      if (value !== undefined && value !== null && value !== '') out[key] = value;
    }
    return out;
  }

  function openSegment() {
    segmentId = String(now());
    push({
      timestamp: Number(segmentId),
      action: 'system.segment_start',
      value: context.user,
      logVersion: LOG_VERSION,
      hierarchyVersion: HIERARCHY_VERSION,
      user: context.user,
      segmentId,
      pageLoadId,
      // Absent when unknown (no DRES member, DRES disabled).
      ...clean({ memberId: context.memberId, challengeType: context.challengeType, evaluationId: context.evaluationId }),
      settings: context.settings,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      url: typeof window !== 'undefined' ? window.location.search : ''
    });
  }

  function record(action, value, fields, timestamp) {
    if (paused || !started) return null;
    if (!isKnownAction(action)) {
      console.warn(`[eventLogger] unknown action "${action}" was not logged`);
      return null;
    }
    const event = { timestamp: Number.isFinite(timestamp) ? timestamp : now(), action, value: value ?? '', ...clean(fields) };
    push(event);
    return event;
  }

  return {
    /** Begin logging. Call once the user context is known. */
    start(nextContext = {}) {
      this.setContext(nextContext);
      if (started) return;
      started = true;
      openSegment();
      if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', () => { flush(); });
        document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
        // Ask the browser not to evict the buffered logs under storage pressure.
        navigator.storage?.persist?.().catch(() => {});
      }
    },

    /** Update the context written in the next segment header and used for file names. */
    setContext(next = {}) {
      const previousUser = context.user;
      context = {
        ...context,
        ...next,
        user: next.user !== undefined ? sanitizeUser(next.user) : context.user
      };
      // A segment belongs to one user: a different user starts a new one.
      if (started && context.user !== previousUser) openSegment();
    },

    /** While paused (guided tour) nothing is logged. */
    setPaused(value) { paused = !!value; },
    isPaused: () => paused,

    logEvent: (action, value = '', fields = {}, timestamp = undefined) => record(action, value, fields, timestamp),
    logSystem: (action, value = '', fields = {}, timestamp = undefined) => record(action, value, fields, timestamp),

    /**
     * Describe why the next search is executed, when it is not an explicit
     * Search/Enter: `trigger` is the leaf id of the gesture that causes it;
     * `origin` is the UI element of a one-gesture similarity search (whose
     * trigger stays 'explicit'). Consumed by takeQueryCause() within 2 seconds.
     */
    setNextQueryCause({ trigger = 'explicit', origin = undefined } = {}) {
      nextCause = { trigger: String(trigger || 'explicit'), origin, at: now() };
    },
    takeQueryCause() {
      const cause = nextCause;
      nextCause = null;
      return cause && now() - cause.at < 2000
        ? { trigger: cause.trigger, origin: cause.origin }
        : { trigger: 'explicit', origin: undefined };
    },

    /** Query whose results are shown in the result grid; browsing events refer to it. */
    setCurrentQueryId(id) { currentQueryId = String(id || ''); },
    getCurrentQueryId: () => currentQueryId,

    /**
     * Where the identifiers of a keyframe come from (see frameRef.js): a
     * function returning {hasVideos, timeFields, lookupTime}, read at each call
     * so it follows the active collection.
     */
    setMediaContext(getter) { mediaContext = typeof getter === 'function' ? getter : () => (getter || {}); },
    /** {item, frame_id, frame_t?} of a keyframe (item object or bare id), or null. */
    ref: (entry) => frameRef(entry, mediaContext() || {}),
    /** {item} of a video, or {group} of an image group (LSC hour/day) for image collections. */
    sequenceRef: (id) => sequenceRef(id, mediaContext() || {}),
    getMediaContext: () => mediaContext() || {},
    /**
     * The page registers how to describe a keyframe of the result set on screen
     * (queryId, displayId, item, frame_id, frame_t, rank, position), so that
     * every component logs a result keyframe with the same fields.
     */
    setDescriber(fn) { describer = typeof fn === 'function' ? fn : null; },
    describe(entry) { return (describer ? describer(entry) : frameRef(entry, mediaContext() || {})) || {}; },

    /** New identifier for a display file. */
    nextDisplayId() {
      displaySeq += 1;
      return `d-${now()}-${displaySeq}`;
    },
    /** The display file that describes what a grid ('results' | 'summary') currently shows. */
    setCurrentDisplay(view, display) {
      if (display) currentDisplays.set(String(view), display);
      else currentDisplays.delete(String(view));
    },
    getCurrentDisplay: (view = 'results') => currentDisplays.get(String(view)) || null,

    /** New identifier for an executed search. */
    nextQueryId() {
      querySeq += 1;
      return `q-${now()}-${querySeq}`;
    },

    /**
     * Store a result or display file. Returns its path relative to the user
     * folder (the value to put in data_file / display_file), or '' if not stored.
     * @param {'results'|'display'} kind
     * @param {number} [timestamp] the `timestamp` written inside the content
     */
    logFile(kind, content, timestamp = undefined) {
      if (paused || !started) return '';
      const target = getStore();
      if (!target) return '';
      // Named after the content's timestamp; one file per millisecond at most,
      // so the stamp is bumped on a collision.
      const stamp = Math.max(Number.isFinite(timestamp) ? timestamp : now(), lastFileStamp[kind] + 1);
      lastFileStamp[kind] = stamp;
      const relative = `${kind}/${stamp}_${context.user}.json`;
      target.putFile({
        path: `${context.user}/${relative}`,
        user: context.user,
        segmentId,
        content: JSON.stringify(content)
      }).catch((error) => console.warn('[eventLogger] could not store file', relative, error));
      return relative;
    },

    flush,

    /**
     * Close the current segment and move every waiting segment to disk.
     * @param {{interactive?: boolean, forcePick?: boolean}} options see getSaveDirectory
     * @returns {Promise<{status: 'saved'|'no-folder'|'unsupported'|'empty'|'error', segments?: number, files?: number, events?: number, folder?: string, error?: string}>}
     */
    async saveToDisk({ interactive = false, forcePick = false } = {}) {
      const target = getStore();
      if (!target) return { status: 'unsupported' };
      if (!supportsDirectoryAccess()) return { status: 'unsupported' };
      try {
        const dir = await getSaveDirectory(target, { interactive, forcePick });
        if (!dir) return { status: 'no-folder' };
        if (started) {
          await flush();
          openSegment(); // everything before this point is now a closed segment
          await flush();
        }
        const summary = await saveToDirectory(target, dir, { excludeSegmentId: segmentId });
        return { status: summary.files ? 'saved' : 'empty', folder: dir.name, ...summary };
      } catch (error) {
        if (error?.name === 'AbortError') return { status: 'no-folder' };
        console.warn('[eventLogger] save to disk failed', error);
        return { status: 'error', error: error?.message || String(error) };
      }
    },

    /**
     * Make sure a folder is selected and writable, asking the user if needed.
     * Must be called from a user gesture. Nothing is written.
     */
    async prepareSaveDirectory() {
      const target = getStore();
      if (!target || !supportsDirectoryAccess()) return false;
      try {
        return !!(await getSaveDirectory(target, { interactive: true }));
      } catch (error) {
        if (error?.name !== 'AbortError') console.warn('[eventLogger] could not get the log folder', error);
        return false;
      }
    },

    /** Whether the folder is already usable without asking the user. */
    async hasSaveDirectory() {
      const target = getStore();
      if (!target || !supportsDirectoryAccess()) return false;
      return !!(await getSaveDirectory(target, { interactive: false }).catch(() => null));
    },

    async getSaveDirectoryName() {
      const target = getStore();
      return target ? getSavedDirectoryName(target) : '';
    },

    /** Everything buffered, as one object (browsers without folder access). */
    async exportBundle() {
      const target = getStore();
      if (!target) return null;
      await flush();
      return buildBundle(target);
    },

    /** Delete everything buffered in the browser (not the files already on disk). */
    async deleteBuffered() {
      const target = getStore();
      if (!target) return 0;
      queue = [];
      await flushing;
      const ids = await target.listSegmentIds();
      for (const id of ids) await target.deleteSegment(id);
      await target.clearLegacy();
      if (started) { openSegment(); await flush(); }
      return ids.length;
    },

    /** Buffered amounts and browser storage usage, for the log panel. */
    async getStatus() {
      const target = getStore();
      if (!target) return { events: 0, files: 0, usage: 0, quota: 0 };
      await flush();
      const [events, files, estimate] = await Promise.all([
        target.countEvents().catch(() => 0),
        target.countFiles().catch(() => 0),
        navigator.storage?.estimate?.().catch(() => null) ?? null
      ]);
      return { events, files, usage: Number(estimate?.usage) || 0, quota: Number(estimate?.quota) || 0 };
    },

    getUser: () => context.user,
    getSegmentId: () => segmentId,
    supportsDirectoryAccess
  };
}

export const eventLogger = createEventLogger();
export const logEvent = (action, value, fields, timestamp) => eventLogger.logEvent(action, value, fields, timestamp);

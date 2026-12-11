// Moves the logs from the browser buffer (logStore) to files.
//
// Layout written under the chosen folder (see docs/logging/LOGGING.md):
//   <user>/eventlog/<startTs>_<endTs>_<user>.json
//   <user>/results/<ts>_<user>.json
//   <user>/display/<ts>_<user>.json
//
// A segment is removed from the buffer only after all of its files have been
// written successfully.

export const BUNDLE_FORMAT = 'visione-log-bundle';

/** Event-log file of one segment: path and JSON content. */
export function eventLogFileOf(user, unordered) {
  // Chronological order. Events are buffered in the order they were logged,
  // which can differ slightly: a scroll or hover is logged when it ends but
  // carries the time it started. The sort is stable.
  const events = unordered
    .map((event, index) => ({ event, index }))
    .sort((a, b) => (Number(a.event?.timestamp) - Number(b.event?.timestamp)) || (a.index - b.index))
    .map((entry) => entry.event);
  const stamps = events.map((e) => Number(e?.timestamp)).filter(Number.isFinite);
  const start = stamps.length ? Math.min(...stamps) : 0;
  const end = stamps.length ? Math.max(...stamps) : 0;
  return {
    path: `${user}/eventlog/${start}_${end}_${user}.json`,
    content: JSON.stringify(events, null, 1)
  };
}

/** A segment with nothing but its header carries no information. */
function isEmptySegment(events) {
  return events.every((e) => e?.action === 'system.segment_start');
}

/**
 * Files of every segment waiting in the store.
 * @returns {Promise<Array<{segmentId: string, files: Array<{path: string, content: string}>, events: number}>>}
 */
export async function collectSegments(store, { excludeSegmentId = null } = {}) {
  const out = [];
  for (const segmentId of await store.listSegmentIds()) {
    if (segmentId === excludeSegmentId) continue;
    const rows = await store.readEvents(segmentId);
    const events = rows.map((row) => row.event);
    if (isEmptySegment(events)) {
      out.push({ segmentId, files: [], events: 0 });
      continue;
    }
    const user = String(rows[0]?.user || 'unknown-user');
    const files = (await store.readFiles(segmentId)).map((f) => ({ path: f.path, content: f.content }));
    files.push(eventLogFileOf(user, events));
    out.push({ segmentId, files, events: events.length });
  }
  return out;
}

/** Legacy (version 1) records as files under <user>/legacy/. */
export async function collectLegacy(store) {
  const rows = await store.readLegacy();
  return rows.map((row, i) => ({
    path: `${String(row?.userFolder || 'unknown-user')}/legacy/${Number(row?.filenameTimestamp) || 0}_${i}.json`,
    content: JSON.stringify(row?.payload ?? null, null, 1)
  }));
}

async function writeFile(rootHandle, path, content) {
  const parts = path.split('/').filter(Boolean);
  const name = parts.pop();
  let dir = rootHandle;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(content);
  await writable.close();
}

/**
 * Write every waiting segment into the folder, deleting each one from the
 * store once written.
 */
export async function saveToDirectory(store, rootHandle, { excludeSegmentId = null } = {}) {
  const summary = { segments: 0, files: 0, events: 0 };

  for (const segment of await collectSegments(store, { excludeSegmentId })) {
    for (const file of segment.files) await writeFile(rootHandle, file.path, file.content);
    await store.deleteSegment(segment.segmentId);
    if (segment.files.length) summary.segments += 1;
    summary.files += segment.files.length;
    summary.events += segment.events;
  }

  const legacy = await collectLegacy(store);
  if (legacy.length) {
    for (const file of legacy) await writeFile(rootHandle, file.path, file.content);
    await store.clearLegacy();
    summary.files += legacy.length;
  }

  return summary;
}

/**
 * Single-file export for browsers without the File System Access API.
 * Expand it with docs/logging/tools/unpack-bundle.mjs. Nothing is deleted.
 */
export async function buildBundle(store, { excludeSegmentId = null } = {}) {
  const files = {};
  let events = 0;
  for (const segment of await collectSegments(store, { excludeSegmentId })) {
    segment.files.forEach((file) => { files[file.path] = JSON.parse(file.content); });
    events += segment.events;
  }
  (await collectLegacy(store)).forEach((file) => { files[file.path] = JSON.parse(file.content); });
  return { format: BUNDLE_FORMAT, version: 1, createdAt: Date.now(), events, files };
}

export function supportsDirectoryAccess() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

const DIR_HANDLE_KEY = 'directoryHandle';

/**
 * Folder to save into. Reuses the remembered folder when the browser still
 * grants access; otherwise asks (which needs a user gesture).
 * @param {{interactive?: boolean, forcePick?: boolean}} options
 *   interactive: may show a permission prompt or the folder picker
 *   forcePick:   always show the picker (change folder)
 * @returns {Promise<FileSystemDirectoryHandle|null>}
 */
export async function getSaveDirectory(store, { interactive = false, forcePick = false } = {}) {
  if (!supportsDirectoryAccess()) return null;

  if (!forcePick) {
    const saved = await store.getMeta(DIR_HANDLE_KEY).catch(() => undefined);
    if (saved) {
      const options = { mode: 'readwrite' };
      let state = await saved.queryPermission(options);
      if (state !== 'granted' && interactive) state = await saved.requestPermission(options);
      if (state === 'granted') return saved;
      if (state === 'prompt') return null;
    }
  }

  if (!interactive) return null;
  const picked = await window.showDirectoryPicker({ mode: 'readwrite', id: 'visione-logs', startIn: 'documents' });
  await store.setMeta(DIR_HANDLE_KEY, picked);
  return picked;
}

export async function getSavedDirectoryName(store) {
  const saved = await store.getMeta(DIR_HANDLE_KEY).catch(() => undefined);
  return saved?.name || '';
}

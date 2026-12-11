// Display files: what a logged grid shows, in the shown order, with each
// keyframe's display position. One file per arrangement; the events about a
// grid carry the displayId of the file that describes it, and the viewport
// events (system.viewport, *.scroll) the range of positions on screen.
import { eventLogger } from './eventLogger.js';
import { serializeDisplay, displaySignature } from './resultSerializer.js';

/** view -> last written display: {contextKey, signature, header, displayId, positions, timestamp} */
const lastByView = new Map();

/**
 * Write a display file and its system.display record, unless the grid shows
 * exactly what the current display file of the same view already describes.
 *
 * @param {object} options
 * @param {'results'|'summary'} options.view
 * @param {any[][]} options.rows rows of the grid, as rendered
 * @param {string} [options.contextKey] what the grid is about (queryId, summary id); a new key always writes
 * @param {object} [options.header] fields written in the file and in system.display (data_file only in the file)
 * @param {(previousHeader: object|null) => string} [options.causeOf] system.display value; previousHeader is
 *   null for a new contextKey
 * @returns {string} displayId of the display file describing the grid ('' when there is nothing to show)
 */
export function recordDisplay({ view, rows, contextKey = '', header = {}, causeOf = () => 'layout' }) {
  const items = serializeDisplay(rows, {
    withRank: view === 'results',
    context: eventLogger.getMediaContext()
  });
  if (items.length === 0) return '';

  const signature = displaySignature(items);
  const previous = lastByView.get(view);
  const sameContext = !!previous && previous.contextKey === contextKey;
  if (sameContext && previous.signature === signature) {
    eventLogger.setCurrentDisplay(view, currentOf(previous));
    return previous.displayId;
  }

  const timestamp = Date.now();
  const displayId = eventLogger.nextDisplayId();
  const cause = causeOf(sameContext ? previous.header : null);
  const displayFile = eventLogger.logFile('display', { timestamp, displayId, view, ...header, items }, timestamp);
  const { data_file: _dataFile, ...recordFields } = header;
  eventLogger.logSystem('system.display', cause, {
    displayId,
    view,
    ...recordFields,
    display_file: displayFile,
    count: items.length
  }, timestamp);

  const positions = new Map();
  for (const it of items) if (!positions.has(it.frame_id)) positions.set(it.frame_id, it.position);
  const record = { contextKey, signature, header, displayId, positions, count: items.length, timestamp };
  lastByView.set(view, record);
  eventLogger.setCurrentDisplay(view, currentOf(record));
  return displayId;
}

function currentOf(record) {
  return { displayId: record.displayId, positions: record.positions, count: record.count, timestamp: record.timestamp };
}

/** The grid of `view` is gone: events no longer refer to its display, and showing it again is a new display. */
export function clearDisplay(view) {
  lastByView.delete(view);
  eventLogger.setCurrentDisplay(view, null);
}

/** {displayId, position} of a keyframe shown in the current display of `view`, as event fields ({} when not shown). */
export function displayFieldsOf(frameId, view = 'results') {
  const display = eventLogger.getCurrentDisplay(view);
  const position = display?.positions.get(String(frameId || ''));
  return position ? { displayId: display.displayId, position } : {};
}

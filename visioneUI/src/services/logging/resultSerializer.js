// Serialises result sets and displayed arrangements for the log files. Pure module.
//
// Every keyframe is described by the same fields in every file (frameRef.js):
// item, frame_id, frame_t. `rank` (backend order) and `position` (shown
// order) are 1-based.
import { findResultsArray, extractImageInfo } from '../../utils/results';
import { frameRef } from './frameRef.js';

function memberRef(member, context) {
  if (member == null || member === '') return null;
  if (typeof member !== 'object') return frameRef(String(member), context);
  const id = String(member.id || member.imgId || member.imageId || '').trim();
  return id ? frameRef({ imgId: id, raw: member }, context) : null;
}

/**
 * Backend result set -> rows of the result log, in the exact backend order.
 * `rank` is the 1-based row number of the backend response. For temporal
 * queries a row is a tuple: `tuple` describes each member (null for an
 * unmatched step) and the row's own item/frame_id/frame_t are those of the
 * first matched member.
 * @param {import('./frameRef.js').MediaContext} [context]
 */
export function serializeResults(resultSet, limit = 10000, context = {}) {
  const rows = findResultsArray(resultSet) || [];
  const max = Math.max(0, Math.floor(Number(limit) || 0)) || rows.length;
  return rows.slice(0, max).map((row, index) => {
    const info = extractImageInfo(row, index);
    const raw = info?.raw && typeof info.raw === 'object' ? info.raw : {};
    const score = Number(raw.score ?? raw.similarity ?? raw.distance ?? raw.confidence);
    const out = {
      rank: index + 1,
      score: Number.isFinite(score) ? score : null,
      ...(frameRef(info, context) || { item: '', frame_id: '' })
    };
    if (Array.isArray(row)) out.tuple = row.map((member) => memberRef(member, context));
    return out;
  });
}

/** 1-based backend rank of a displayed item (the rank of its tuple for temporal queries). */
export function backendRankOf(item) {
  const rank = Number(item?.rank ?? item?.tupleRank);
  return Number.isFinite(rank) ? rank + 1 : null;
}

/**
 * Display rows -> the items of a display file, in the shown order:
 * {position, rank, item, frame_id, frame_t}. `rows` are the rows of the grid
 * (lib/ui/buildRows.js); `position` is 1-based, counted in the shown order
 * (left to right, top to bottom). `rank` is omitted when the grid does not
 * show a result set (video summary). Rows and columns on screen are not
 * logged: they depend on the card and window sizes and are not known for the
 * cards a virtualized grid does not render.
 * @param {{withRank?: boolean, context?: import('./frameRef.js').MediaContext}} [options]
 */
export function serializeDisplay(rows, { withRank = true, context = {} } = {}) {
  const items = [];
  let position = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    for (const entry of Array.isArray(row) ? row : [row]) {
      if (entry == null) continue;
      position += 1;
      const ref = frameRef(entry, context);
      if (!ref) continue;
      const out = { position };
      if (withRank) {
        const rank = backendRankOf(entry);
        if (rank != null) out.rank = rank;
      }
      items.push({ ...out, ...ref });
    }
  }
  return items;
}

/** Cheap fingerprint of a displayed arrangement, to skip rewriting an unchanged display. */
export function displaySignature(items) {
  let hash = 0;
  for (const it of items) {
    const s = `${it.position}:${it.frame_id}:${it.rank ?? ''};`;
    for (let i = 0; i < s.length; i += 1) hash = (hash * 31 + s.charCodeAt(i)) | 0;
  }
  return `${items.length}:${hash}`;
}

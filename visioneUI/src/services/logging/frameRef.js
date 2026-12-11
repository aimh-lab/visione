// The identifiers of a shown keyframe in every log file: which media item it
// belongs to and when it appears in it. Pure module.
//
//   item      DRES media item: the video id for video collections, the image
//             id itself for image collections (LSC), where item === frame_id.
//   frame_id  VISIONE id of the keyframe/image (e.g. "14062_78").
//   frame_t   seconds from the start of `item` at which `frame_id` appears: the
//             dataset's declared item_time (e.g. middle_time_seconds). Omitted
//             for image collections and when unknown.
//
// (item, frame_t) is what makes a logged keyframe comparable with the
// keyframes of other systems, whose ids differ. See docs/logging/LOGGING.md.
import { resolveVideoId } from '../../lib/videoIdentity.js';
import { resolveVideoTimeReferenceSeconds } from '../../lib/videoTimeReference.js';

/**
 * @typedef {object} MediaContext
 * @property {boolean} [hasVideos] the collection is made of videos (default true)
 * @property {Record<string, string>} [timeFields] /discovery video_time_reference_attributes
 * @property {(frameId: string) => (number|null|undefined)} [lookupTime] frame_t of a keyframe
 *   whose own metadata does not carry it (e.g. a cached middle timestamp)
 */

/** Seconds rounded to the millisecond, or undefined when not a time. */
export function toSeconds(value) {
  if (value === null || value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : undefined;
}

function frameIdOf(entry) {
  if (entry == null || entry === '') return '';
  if (typeof entry === 'object') return String(entry.imgId ?? entry.frame_id ?? entry.id ?? entry.imageId ?? '').trim();
  return String(entry).trim();
}

/**
 * @param {object|string|null} entry a result/display item ({imgId, videoId, raw: {metadata}})
 *   or a bare keyframe id
 * @param {MediaContext} [context]
 * @returns {{item: string, frame_id: string, frame_t?: number} | null} null when there is no keyframe id
 */
export function frameRef(entry, context = {}) {
  const frameId = frameIdOf(entry);
  if (!frameId) return null;
  const hasVideos = context.hasVideos !== false;
  if (!hasVideos) return { item: frameId, frame_id: frameId };

  const object = entry && typeof entry === 'object' ? entry : null;
  const explicitVideo = object ? (object.videoId ?? object.item ?? object.video_id ?? object.metadata?.video_id ?? object.raw?.metadata?.video_id) : null;
  const out = { item: resolveVideoId(frameId, explicitVideo).videoId || '', frame_id: frameId };

  let seconds = object ? toSeconds(resolveVideoTimeReferenceSeconds(normalizeForTime(object), context.timeFields || {}, 'item_time')) : undefined;
  if (seconds === undefined && object) seconds = toSeconds(object.frame_t);
  if (seconds === undefined && typeof context.lookupTime === 'function') seconds = toSeconds(context.lookupTime(frameId));
  if (seconds !== undefined) out.frame_t = seconds;
  return out;
}

// resolveVideoTimeReferenceSeconds reads item.raw.metadata, item.raw and item;
// a raw backend row keeps its fields under `metadata`.
function normalizeForTime(object) {
  if (object.raw || !object.metadata || typeof object.metadata !== 'object') return object;
  return { ...object, raw: { metadata: object.metadata } };
}

/**
 * Fields naming a video (or, for image collections, a group of images such
 * as an LSC hour bucket) in summary, slideshow and player events.
 * @returns {{item?: string, group?: string}}
 */
export function sequenceRef(id, context = {}) {
  const value = String(id ?? '').trim();
  if (!value) return {};
  return context.hasVideos === false ? { group: value } : { item: value };
}

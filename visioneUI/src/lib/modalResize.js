// Resize a modal by dragging one of its edges or corners, and remember the
// size chosen for each modal (image, video player, slideshow, context view)
// in localStorage, separately.
//
// Usage in a modal:
//   <div use:resizableModal={{ anchorY: 'top', minWidth, minHeight, onStart, onResize, onEnd, onReset }}>
// The action adds eight invisible handles (4 edges + 4 corners) to the node.
// While dragging, onResize receives the new size and how much the modal must
// move (dx/dy, relative to where the drag started) so that the dragged edge
// follows the pointer and the opposite edge stays put, whatever the modal's
// anchoring in its overlay:
//   - horizontally the modals are centred: growing to the right by d widens
//     them by d and moves them right by d/2;
//   - vertically, anchorY 'center' works the same way, 'top' (top-anchored
//     overlay, e.g. the image modal) only moves for the top edge.
// A modal positioned with absolute coordinates (the context view) can use `dir`
// (n, s, e, w, ne, ...) to move its own left/top edge instead.
// Double-click on a handle calls onReset (back to the default size).
import { safeLoadJSON, safeSaveJSON } from '../stores/persistentState.js';

const STORAGE_PREFIX = 'visione-modal-size:';
const EDGE = 6; // px, thickness of the grab area
const CORNER = 14; // px

const HANDLES = [
  { dir: 'n', style: `top:-${EDGE / 2}px;left:${CORNER}px;right:${CORNER}px;height:${EDGE}px;cursor:ns-resize;` },
  { dir: 's', style: `bottom:-${EDGE / 2}px;left:${CORNER}px;right:${CORNER}px;height:${EDGE}px;cursor:ns-resize;` },
  { dir: 'e', style: `right:-${EDGE / 2}px;top:${CORNER}px;bottom:${CORNER}px;width:${EDGE}px;cursor:ew-resize;` },
  { dir: 'w', style: `left:-${EDGE / 2}px;top:${CORNER}px;bottom:${CORNER}px;width:${EDGE}px;cursor:ew-resize;` },
  { dir: 'ne', style: `top:-${EDGE / 2}px;right:-${EDGE / 2}px;width:${CORNER}px;height:${CORNER}px;cursor:nesw-resize;` },
  { dir: 'nw', style: `top:-${EDGE / 2}px;left:-${EDGE / 2}px;width:${CORNER}px;height:${CORNER}px;cursor:nwse-resize;` },
  { dir: 'se', style: `bottom:-${EDGE / 2}px;right:-${EDGE / 2}px;width:${CORNER}px;height:${CORNER}px;cursor:nwse-resize;` },
  { dir: 'sw', style: `bottom:-${EDGE / 2}px;left:-${EDGE / 2}px;width:${CORNER}px;height:${CORNER}px;cursor:nesw-resize;` }
];

/**
 * Size of a modal remembered from a previous resize, or null.
 * @param {string} name image | video | slideshow | context
 * @returns {{width: number, height: number} | null}
 */
export function loadModalSize(name) {
  const value = safeLoadJSON(STORAGE_PREFIX + name, null);
  const width = Number(value?.width);
  const height = Number(value?.height);
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
    ? { width: Math.round(width), height: Math.round(height) }
    : null;
}

/** @param {string} name @param {{width: number, height: number} | null} size */
export function saveModalSize(name, size) {
  if (!size) {
    try { globalThis.localStorage?.removeItem(STORAGE_PREFIX + name); } catch { /* ignore */ }
    return;
  }
  safeSaveJSON(STORAGE_PREFIX + name, { width: Math.round(size.width), height: Math.round(size.height) });
}

/** Keeps a size within the window (and above the modal's minimum). */
export function clampModalSize(size, { minWidth = 320, minHeight = 240, margin = 16 } = {}) {
  if (!size) return null;
  const maxWidth = typeof window === 'undefined' ? Infinity : Math.max(minWidth, window.innerWidth - margin);
  const maxHeight = typeof window === 'undefined' ? Infinity : Math.max(minHeight, window.innerHeight - margin);
  return {
    width: Math.round(Math.max(minWidth, Math.min(maxWidth, size.width))),
    height: Math.round(Math.max(minHeight, Math.min(maxHeight, size.height)))
  };
}

/**
 * Svelte action.
 * @param {HTMLElement} node
 * @param {{
 *   disabled?: boolean,
 *   anchorY?: 'top' | 'center',
 *   minWidth?: number,
 *   minHeight?: number,
 *   onStart?: () => void,
 *   onResize?: (r: {width: number, height: number, dx: number, dy: number, dir: string}) => void,
 *   onEnd?: (r: {width: number, height: number}) => void,
 *   onReset?: () => void
 * }} options
 */
export function resizableModal(node, options = {}) {
  let opts = options;
  const handles = [];
  let active = null;

  function onPointerDown(event, dir) {
    if (opts.disabled || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = node.getBoundingClientRect();
    active = { dir, x: event.clientX, y: event.clientY, width: rect.width, height: rect.height, last: null };
    opts.onStart?.();
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    document.body.style.userSelect = 'none';
  }

  function onPointerMove(event) {
    if (!active) return;
    const { dir } = active;
    const ddx = event.clientX - active.x;
    const ddy = event.clientY - active.y;
    const minWidth = opts.minWidth ?? 320;
    const minHeight = opts.minHeight ?? 240;
    const maxWidth = window.innerWidth - 16;
    const maxHeight = window.innerHeight - 16;

    let width = active.width;
    let height = active.height;
    if (dir.includes('e')) width = active.width + ddx;
    if (dir.includes('w')) width = active.width - ddx;
    if (dir.includes('s')) height = active.height + ddy;
    if (dir.includes('n')) height = active.height - ddy;
    width = Math.max(minWidth, Math.min(maxWidth, width));
    height = Math.max(minHeight, Math.min(maxHeight, height));

    // Move the modal so that the opposite edge stays where it was.
    const grownX = width - active.width;
    const grownY = height - active.height;
    const dx = dir.includes('e') ? grownX / 2 : (dir.includes('w') ? -grownX / 2 : 0);
    let dy = 0;
    if ((opts.anchorY ?? 'center') === 'top') {
      dy = dir.includes('n') ? -grownY : 0;
    } else {
      dy = dir.includes('s') ? grownY / 2 : (dir.includes('n') ? -grownY / 2 : 0);
    }

    active.last = { width: Math.round(width), height: Math.round(height) };
    opts.onResize?.({ ...active.last, dx, dy, dir });
  }

  function onPointerUp() {
    if (!active) return;
    const last = active.last;
    active = null;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    document.body.style.userSelect = '';
    if (last) opts.onEnd?.(last);
  }

  function render() {
    for (const h of handles) h.style.display = opts.disabled ? 'none' : '';
  }

  for (const { dir, style } of HANDLES) {
    const handle = document.createElement('div');
    handle.className = 'ui-modal-resize-handle';
    handle.dataset.resize = dir;
    handle.setAttribute('aria-hidden', 'true');
    handle.title = 'Drag to resize · double-click to restore the default size';
    handle.style.cssText = `position:absolute;z-index:60;touch-action:none;${style}`;
    handle.addEventListener('pointerdown', (event) => onPointerDown(event, dir));
    handle.addEventListener('dblclick', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!opts.disabled) opts.onReset?.();
    });
    node.appendChild(handle);
    handles.push(handle);
  }
  render();

  return {
    update(next) {
      opts = next || {};
      render();
    },
    destroy() {
      onPointerUp();
      for (const h of handles) h.remove();
    }
  };
}

// Step (px of height) of the −/+ size buttons and shortcuts of the modals.
export const MODAL_SIZE_STEP = 50;

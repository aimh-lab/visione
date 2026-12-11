// Temporary "full screen" for modals (image and video player).
//
// The modal fills the viewport while the whole page goes into browser full
// screen. The page, not the modal element, enters full screen so that toasts,
// confirmations and other dialogs still show above it. Nothing is written to
// settings: closing the modal or leaving full screen restores the size the
// user chose with −/+.

/**
 * Asks the browser to put the page in full screen.
 * @returns {Promise<boolean>} true only if this call entered full screen,
 *   so the caller knows it must leave it later.
 */
export async function enterPageFullscreen() {
  if (typeof document === "undefined") return false;
  if (document.fullscreenElement) return false;
  const root = document.documentElement;
  if (typeof root?.requestFullscreen !== "function") return false;
  try {
    await root.requestFullscreen();
    return true;
  } catch {
    // Not allowed here (e.g. embedded without permission): the modal still
    // fills the browser window.
    return false;
  }
}

export function exitPageFullscreen() {
  if (typeof document === "undefined" || !document.fullscreenElement) return;
  document.exitFullscreen?.().catch?.(() => {});
}

/**
 * Small state machine shared by the modals.
 * @param {(maximized: boolean) => void} onChange called whenever the state changes
 */
export function createModalFullscreen(onChange) {
  let maximized = false;
  let ownsFullscreen = false;

  const set = (value) => {
    if (maximized === value) return;
    maximized = value;
    onChange(value);
  };

  async function enter() {
    if (maximized) return;
    set(true);
    ownsFullscreen = await enterPageFullscreen();
    // Closed or restored while the browser was still switching.
    if (!maximized && ownsFullscreen) {
      ownsFullscreen = false;
      exitPageFullscreen();
    }
  }

  function exit() {
    if (!maximized) return;
    set(false);
    if (ownsFullscreen) {
      ownsFullscreen = false;
      exitPageFullscreen();
    }
  }

  return {
    toggle: () => (maximized ? exit() : enter()),
    enter,
    exit,
    // Listen to document "fullscreenchange": Esc (handled by the browser)
    // leaves full screen, and the modal goes back to its normal size.
    handleFullscreenChange() {
      if (typeof document === "undefined") return;
      if (!document.fullscreenElement && ownsFullscreen) {
        ownsFullscreen = false;
        set(false);
      }
    },
  };
}

<script lang="ts">
  import { createEventDispatcher, onMount, onDestroy } from "svelte";
  import { focusTrap, tooltip } from "../utils/ui";
  import { visioneAPI } from "../services/api.js";
  import { toasts } from "../stores/toastStore.js";
  import { submittedVideoIds } from "../stores/sessionStore.js";
  import { DEFAULT_DRES_CHALLENGE_TYPE } from "../config/dresConfig.js";
  import { safeLoadJSON, safeSaveJSON } from "../stores/persistentState.js";
  import { createModalFullscreen } from "$lib/modalFullscreen.js";
  import { resizableModal, loadModalSize, saveModalSize, clampModalSize, MODAL_SIZE_STEP } from "$lib/modalResize.js";

  const VOLUME_STORAGE_KEY = "visione-video-volume";

  type HighlightedInput = string | { imgId: string; rank?: number };
  type Keyframe = {
    imgId: string;
    timestamp: number;
    thumbnailUrl: string;
  };
  
  export let isOpen = false;
  export let layer = "modal";
  // Video height in px, shared with the slideshow ("Slideshow / video size" in Settings).
  export let modalScale = 500;
  export let videoUrl = "";
  export let startTime = 0;
  export let title = "";
  export let videoId = "";
  export let highlightedKeyframes: HighlightedInput[] = [];
  export let showSubmitUI = false;
  export let challengeType = DEFAULT_DRES_CHALLENGE_TYPE;
  // Hidden while the context view opened from this player is on screen: the player
  // stays mounted, so the <video> keeps its position, and reappears when it closes.
  export let parked = false;

  const dispatch = createEventDispatcher();
  let videoEl: HTMLVideoElement | null = null;
  let timelineContainer: HTMLDivElement | null = null;
  
  let keyframes: Keyframe[] = [];
  let loadingKeyframes = false;
  let hoveredTime: number | null = null;
  let hoveredKeyframe: Keyframe | null = null;
  let videoDuration = 0;
  let currentTime = 0;
  let isScrolling = false;
  let scrollPreviewTimeout: ReturnType<typeof setTimeout> | undefined;
  let keyframesLoadToken = 0;
  let pendingSeekSeconds: number | null = null;
  let pendingTimelineSeekPercent: number | null = null;
  let seekVerifyTimer: ReturnType<typeof setTimeout> | undefined;
  let loadedVideoUrl: string | null = null;

  // Opening a *different* video while this modal is already open (isOpen stays
  // true, e.g. clicking another frame's play button without closing first)
  // reuses the same <video> element and only updates its `src` attribute
  // reactively — per the HTML spec, changing a media element's src attribute
  // does NOT itself trigger loading the new resource, only <video>.load() does.
  // Without this, the element stays stuck on whatever it loaded first, and no
  // later video ever plays until the page is reloaded (destroying and
  // recreating the element from scratch resets this by accident).
  $: if (videoEl && isOpen && videoUrl && videoUrl !== loadedVideoUrl) {
    loadedVideoUrl = videoUrl;
    videoEl.load();
    startLoadTimeoutTimer(videoUrl);
  }

  // A request that never resolves at all (e.g. queued behind other stuck
  // connections to an overloaded server) fires neither "loadedmetadata" nor
  // "error" — the video just silently never appears, with nothing to react
  // to. This surfaces that case explicitly instead of leaving it silent.
  const VIDEO_LOAD_TIMEOUT_MS = 30000;
  let loadTimeoutTimer: ReturnType<typeof setTimeout> | undefined;

  function clearLoadTimeoutTimer() {
    if (loadTimeoutTimer) {
      clearTimeout(loadTimeoutTimer);
      loadTimeoutTimer = undefined;
    }
  }

  function startLoadTimeoutTimer(url: string) {
    clearLoadTimeoutTimer();
    loadTimeoutTimer = setTimeout(() => {
      // Still waiting on this same video, and it never even got metadata (readyState
      // 0 = HAVE_NOTHING): neither "loadedmetadata" nor "error" ever fired for it.
      if (videoUrl === url && videoEl && videoEl.readyState === 0) {
        console.error(`Video did not start loading within ${VIDEO_LOAD_TIMEOUT_MS / 1000}s (no error, no metadata)`, { url });
        toasts.error("Video is taking too long to load — the server may be overloaded. Try again in a moment.");
      }
    }, VIDEO_LOAD_TIMEOUT_MS);
  }
  const KEYFRAME_ELEMENT_URL_CONCURRENCY = 6;

  // Advanced controls state
  const PLAYBACK_SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4, 8, 16];
  const RANK_COLORS = [
    { r: 233, g: 62, b: 58 },
    { r: 237, g: 104, b: 60 },
    { r: 243, g: 144, b: 63 },
    { r: 253, g: 199, b: 12 },
    { r: 255, g: 243, b: 59 }
  ];
  let playbackSpeed = 1;
  let showSpeedMenu = false;
  let isVideoPaused = true;
  const savedVolumePrefs = safeLoadJSON(VOLUME_STORAGE_KEY, null);
  let volume = Number.isFinite(savedVolumePrefs?.volume) ? Math.min(1, Math.max(0, savedVolumePrefs.volume)) : 1;
  let isMuted = savedVolumePrefs?.muted === true;
  let keyframeStripEl: HTMLDivElement | null = null;
  const FRAME_STEP_SECONDS = 1 / 30; // ~1 frame at 30fps
  let frameStepInterval: ReturnType<typeof setInterval> | undefined;
  const FRAME_STEP_INITIAL_DELAY = 400; // ms before auto-repeat starts
  const FRAME_STEP_REPEAT_RATE = 80;    // ms between repeats
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let dragPointerId: number | null = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragBaseX = 0;
  let dragBaseY = 0;

  // −/+ change the shared "Slideshow / video size" setting, like the slideshow;
  // once the window was resized by its edges, they resize that size instead.
  function zoomIn(event?: Event) {
    event?.stopPropagation();
    if (customSize) return resizeCustomBy(MODAL_SIZE_STEP);
    dispatch("adjustScale", { delta: MODAL_SIZE_STEP });
  }

  function zoomOut(event?: Event) {
    event?.stopPropagation();
    if (customSize) return resizeCustomBy(-MODAL_SIZE_STEP);
    dispatch("adjustScale", { delta: -MODAL_SIZE_STEP });
  }

  // Dimensione scelta trascinando i bordi: ricordata solo per il video player (chiave "video").
  const SIZE_KEY = "video";
  const MIN_SIZE = { minWidth: 640, minHeight: 420 };
  let customSize: { width: number; height: number } | null = null;
  let sizeLoaded = false;
  let resizeBaseX = 0;
  let resizeBaseY = 0;
  $: if (isOpen && !sizeLoaded) {
    customSize = clampModalSize(loadModalSize(SIZE_KEY), MIN_SIZE);
    sizeLoaded = true;
  }
  $: if (!isOpen) sizeLoaded = false;
  function resizeCustomBy(step: number) {
    if (!customSize) return;
    customSize = clampModalSize({ width: customSize.width + step * 2, height: customSize.height + step }, MIN_SIZE);
    saveModalSize(SIZE_KEY, customSize);
  }
  const resizeOptions = () => ({
    disabled: isMaximized,
    anchorY: "center" as const,
    ...MIN_SIZE,
    onStart: () => { resizeBaseX = dragOffsetX; resizeBaseY = dragOffsetY; },
    onResize: ({ width, height, dx, dy }: { width: number; height: number; dx: number; dy: number }) => {
      customSize = { width, height };
      dragOffsetX = resizeBaseX + dx;
      dragOffsetY = resizeBaseY + dy;
    },
    onEnd: (size: { width: number; height: number }) => saveModalSize(SIZE_KEY, size),
    onReset: () => { customSize = null; saveModalSize(SIZE_KEY, null); }
  });
  // Con una dimensione personalizzata il layout è quello a colonna del full screen:
  // il video occupa lo spazio che resta tolti header, controlli e timeline.
  $: fillLayout = isMaximized || !!customSize;

  // Full screen is temporary: it is not saved to settings.
  let isMaximized = false;
  const fullscreen = createModalFullscreen((value: boolean) => { isMaximized = value; });
  function toggleFullscreen(event?: Event) {
    event?.stopPropagation();
    fullscreen.toggle();
  }
  $: if (!isOpen) fullscreen.exit();

  function isDragHandleTarget(target: EventTarget | null) {
    const el = target as HTMLElement | null;
    return !el?.closest?.("button, input, select, textarea, a, [role='button']");
  }

  function startDrag(event: PointerEvent) {
    if (isMaximized || !isDragHandleTarget(event.target)) return;
    dragPointerId = event.pointerId;
    dragStartX = event.clientX;
    dragStartY = event.clientY;
    dragBaseX = dragOffsetX;
    dragBaseY = dragOffsetY;
    (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
  }

  function moveDrag(event: PointerEvent) {
    if (dragPointerId !== event.pointerId) return;
    dragOffsetX = dragBaseX + (event.clientX - dragStartX);
    dragOffsetY = dragBaseY + (event.clientY - dragStartY);
  }

  function endDrag(event: PointerEvent) {
    if (dragPointerId !== event.pointerId) return;
    (event.currentTarget as HTMLElement | null)?.releasePointerCapture?.(event.pointerId);
    dragPointerId = null;
  }

  function onKeyDown(e: KeyboardEvent) {
    if (!isOpen || parked) return;

    if (e.key === "Escape") {
      dispatch("close");
      return;
    }

    const target = e.target as HTMLElement | null;
    const tagName = target?.tagName?.toLowerCase();
    const isTypingContext =
      tagName === "input" ||
      tagName === "textarea" ||
      target?.isContentEditable;

    if (isTypingContext) return;

    if (allowFrameSubmit && e.key?.toLowerCase() === "s") {
      e.preventDefault();
      submitCurrentFrame();
    }

    // Frame-by-frame stepping (comma/period, YouTube/VLC-style)
    if (e.key === "," || e.key === ".") {
      e.preventDefault();
      if (videoEl && videoEl.paused) {
        stepFrame(e.key === "," ? -1 : 1);
      }
    }

    // Playback speed (< / > i.e. Shift+comma / Shift+period)
    if (e.key === "<") {
      e.preventDefault();
      cyclePlaybackSpeed(-1);
    }
    if (e.key === ">") {
      e.preventDefault();
      cyclePlaybackSpeed(1);
    }

    // Space to toggle play/pause
    if (e.key === " " || e.key === "k") {
      e.preventDefault();
      togglePlayPause();
    }

    // Mute toggle
    if (e.key?.toLowerCase() === "m") {
      e.preventDefault();
      toggleMute();
    }

    // Back to the point the video started from
    if (e.key?.toLowerCase() === "r" && !e.ctrlKey && !e.metaKey && !e.altKey && startPoint != null) {
      e.preventDefault();
      returnToStart();
    }

    // Context view of this video (same key as on the results grid)
    if (e.key?.toLowerCase() === "v" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      openContextView();
    }

    // Full screen toggle (YouTube-style)
    if (e.key?.toLowerCase() === "f" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      toggleFullscreen();
    }
  }

  // Same proportions as SlideshowModal: the window is twice as wide as the video is tall.
  $: safeModalScale = Math.max(80, Math.round(Number(modalScale) || 500));
  $: modalWidth = `min(98vw, ${Math.max(760, safeModalScale * 2)}px)`;
  $: videoMaxHeight = `min(80vh, ${safeModalScale}px)`;
  $: overlayZClass = layer === "dialog" ? "z-[var(--z-dialog-overlay)]" : "z-[var(--z-modal-overlay)]";
  $: contentZClass = layer === "dialog" ? "z-[var(--z-dialog-content)]" : "z-[var(--z-modal-content)]";

  onMount(() => {
    if (typeof window !== "undefined")
      window.addEventListener("keydown", onKeyDown);
  });
  
  onDestroy(() => {
    if (typeof window !== "undefined") {
      window.removeEventListener("keydown", onKeyDown);
      if (scrollPreviewTimeout) clearTimeout(scrollPreviewTimeout);
      if (seekVerifyTimer) clearTimeout(seekVerifyTimer);
      clearLoadTimeoutTimer();
      stopFrameStep();
    }
  });

  $: if (!isOpen) {
    dragOffsetX = 0;
    dragOffsetY = 0;
    dragPointerId = null;
  }

  // Auto-focus the timeline scrubber when the modal opens, so ArrowLeft/
  // ArrowRight (handled by handleTimelineKeydown) work immediately without
  // requiring the user to click the timeline first. timelineContainer is
  // only bound once the {#if isOpen} block has mounted it, so this re-fires
  // (via bind:this triggering reactivity) right after that happens. Delayed
  // past focusTrap's own 50ms auto-focus (../utils/ui.ts) so this reliably
  // wins over whatever focusTrap would otherwise focus (its first focusable
  // descendant, e.g. a close button).
  $: if (isOpen && timelineContainer) {
    const container = timelineContainer;
    setTimeout(() => {
      if (isOpen) container.focus();
    }, 60);
  }

  function onLoaded() {
    if (!videoEl) return;
    clearLoadTimeoutTimer();
    try {
      videoDuration = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
      videoEl.playbackRate = playbackSpeed;
      videoEl.volume = volume;
      videoEl.muted = isMuted;
      // Do not override a user click made before metadata was ready.
      if (pendingSeekSeconds == null && pendingTimelineSeekPercent == null) {
        seekVideoTo(startTime ?? 0, true);
      }
      currentTime = videoEl.currentTime || 0;
    } catch {}
    videoEl.play().catch(() => {});
    loadKeyframes();
    applyPendingSeek();
  }

  // Media element load failures were previously silent: nothing listened to
  // the <video>'s own "error" event, so a failed load just left the player on
  // a black screen with no on-screen feedback (the only trace was whatever
  // the browser itself printed to the console — e.g. Firefox's "Cross-Origin
  // Request Blocked... CORS request did not succeed" is how it reports a
  // network-level failure — reset connection, timeout, aborted request —
  // that happened before any response/CORS headers came back; it does not by
  // itself mean the server's CORS configuration is wrong, especially when the
  // very same URL succeeds on a later attempt).
  const MEDIA_ERROR_MESSAGES: Record<number, string> = {
    1: "Loading was aborted",
    2: "Network error while loading the video",
    3: "The video could not be decoded",
    4: "This video format/source is not supported"
  };

  function onVideoError() {
    clearLoadTimeoutTimer();
    const code = videoEl?.error?.code;
    const reason = (code != null ? MEDIA_ERROR_MESSAGES[code] : undefined) || "Unknown error";
    console.error(`Video failed to load (${reason})`, { url: videoUrl, code, error: videoEl?.error });
    toasts.error(`Could not load video: ${reason}. The server may be overloaded — try again.`);
  }

  function onCanPlay() {
    if (!videoEl) return;
    if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
      videoDuration = videoEl.duration;
    }
    applyPendingSeek();
  }

  function onDurationChange() {
    if (!videoEl) return;
    if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
      videoDuration = videoEl.duration;
      applyPendingSeek();
    }
  }

  function getEffectiveDuration() {
    if (Number.isFinite(videoDuration) && videoDuration > 0) return videoDuration;
    if (Number.isFinite(videoEl?.duration) && (videoEl?.duration || 0) > 0) return Number(videoEl?.duration);
    return 0;
  }

  function seekVideoTo(seconds: number, allowDefer = true, verifyAttemptsLeft = 6) {
    if (!videoEl) return;
    const target = Number(seconds);
    if (!Number.isFinite(target) || target < 0) return;

    const duration = getEffectiveDuration();
    const clamped = duration > 0 ? Math.max(0, Math.min(target, duration)) : Math.max(0, target);

    try {
      videoEl.currentTime = clamped;
      currentTime = videoEl.currentTime || clamped || 0;
      pendingSeekSeconds = null;

      // Verify the seek actually stuck (some browsers/media states can ignore first seek).
      if (seekVerifyTimer) clearTimeout(seekVerifyTimer);
      if (verifyAttemptsLeft > 0) {
        seekVerifyTimer = setTimeout(() => {
          if (!videoEl) return;
          const actual = Number(videoEl.currentTime) || 0;
          if (Math.abs(actual - clamped) > 0.35) {
            seekVideoTo(clamped, true, verifyAttemptsLeft - 1);
          }
        }, 80);
      }
    } catch {
      if (allowDefer) {
        pendingSeekSeconds = clamped;
      }
    }
  }

  function applyPendingSeek() {
    if (pendingTimelineSeekPercent != null) {
      const duration = getEffectiveDuration();
      if (!duration) return;
      const percentage = Math.max(0, Math.min(1, pendingTimelineSeekPercent));
      pendingTimelineSeekPercent = null;
      seekVideoTo(percentage * duration, false);
      return;
    }

    if (pendingSeekSeconds != null) {
      const target = pendingSeekSeconds;
      pendingSeekSeconds = null;
      seekVideoTo(target, false);
    }
  }

  function onVideoTimeUpdate() {
    if (!videoEl) return;
    if (!videoDuration && Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
      videoDuration = videoEl.duration;
      applyPendingSeek();
    }
    if (!isScrubbing) currentTime = videoEl.currentTime || 0;
    isVideoPaused = videoEl.paused;
  }

  function togglePlayPause() {
    if (!videoEl) return;
    if (videoEl.paused) {
      videoEl.play().catch(() => {});
      dispatch('playerAction', { action: 'play', currentTime: videoEl.currentTime || 0 });
    } else {
      videoEl.pause();
      dispatch('playerAction', { action: 'pause', currentTime: videoEl.currentTime || 0 });
    }
  }

  function setPlaybackSpeed(speed: number) {
    playbackSpeed = speed;
    if (videoEl) videoEl.playbackRate = speed;
    dispatch('playerAction', { action: 'speedChange', playbackRate: speed, currentTime: videoEl?.currentTime || 0 });
    showSpeedMenu = false;
  }

  function cyclePlaybackSpeed(direction: 1 | -1) {
    const currentIdx = PLAYBACK_SPEEDS.indexOf(playbackSpeed);
    const nextIdx = Math.max(0, Math.min(PLAYBACK_SPEEDS.length - 1, currentIdx + direction));
    setPlaybackSpeed(PLAYBACK_SPEEDS[nextIdx]);
  }

  function persistVolumePrefs() {
    safeSaveJSON(VOLUME_STORAGE_KEY, { volume, muted: isMuted });
  }

  function setVolume(value: number) {
    const previousVolume = volume;
    volume = Math.min(1, Math.max(0, value));
    if (volume !== previousVolume) dispatch('playerAction', { action: 'volume', previousVolume, volume, currentTime: videoEl?.currentTime || 0 });
    isMuted = volume === 0;
    if (videoEl) {
      videoEl.volume = volume;
      videoEl.muted = isMuted;
    }
    persistVolumePrefs();
  }

  function toggleMute() {
    isMuted = !isMuted;
    if (isMuted && volume === 0) volume = 1;
    if (videoEl) {
      videoEl.muted = isMuted;
      videoEl.volume = volume;
    }
    dispatch('playerAction', { action: isMuted ? 'mute' : 'unmute', currentTime: videoEl?.currentTime || 0 });
    persistVolumePrefs();
  }

  // Keeps local state in sync when volume/mute changes from outside our own
  // handlers (e.g. OS media keys), not just to react to our own setVolume/
  // toggleMute calls (which already update these directly).
  function onVolumeChange() {
    if (!videoEl) return;
    volume = videoEl.volume;
    isMuted = videoEl.muted;
    persistVolumePrefs();
  }

  function stepFrame(direction: 1 | -1) {
    if (!videoEl) return;
    const previousTime = videoEl.currentTime || 0;
    videoEl.currentTime = Math.max(0, Math.min(
      videoDuration || videoEl.duration,
      videoEl.currentTime + direction * FRAME_STEP_SECONDS
    ));
    currentTime = videoEl.currentTime || 0;
    dispatch('playerAction', { action: 'frameStep', direction, currentTime: previousTime, targetTime: currentTime });
  }

  function startFrameStep(direction: 1 | -1) {
    if (!videoEl?.paused) return;
    stepFrame(direction);
    stopFrameStep();
    // Initial delay, then continuous repeat
    frameStepInterval = setTimeout(() => {
      frameStepInterval = setInterval(() => stepFrame(direction), FRAME_STEP_REPEAT_RATE);
    }, FRAME_STEP_INITIAL_DELAY) as unknown as ReturnType<typeof setInterval>;
  }

  function stopFrameStep() {
    if (frameStepInterval !== undefined) {
      clearTimeout(frameStepInterval);
      clearInterval(frameStepInterval);
      frameStepInterval = undefined;
    }
  }

  function captureFrameForSimilarity() {
    if (!videoEl) return;
    const w = videoEl.videoWidth || 0;
    const h = videoEl.videoHeight || 0;
    if (!w || !h) return;

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    try {
      ctx.drawImage(videoEl, 0, 0, w, h);
    } catch { return; }

    let dataUrl = "";
    try {
      dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    } catch { return; }

    const vid = deriveVideoId();
    const tsMs = Math.round((videoEl.currentTime || 0) * 1000);
    const imgId = `${vid}-T${tsMs}`;
    dispatch("captureForSimilarity", { imgId, videoId: vid, dataUrl, currentTime: videoEl.currentTime || 0 });
  }

  function scrollToActiveKeyframe() {
    if (!keyframeStripEl || !videoEl || keyframes.length === 0) return;
    const currentTime = videoEl.currentTime;
    const closest = keyframes.reduce((prev, curr) =>
      Math.abs(curr.timestamp - currentTime) < Math.abs(prev.timestamp - currentTime) ? curr : prev
    );
    const idx = keyframes.indexOf(closest);
    const thumbWidth = 72; // w-16 = 64px + 8px gap
    const scrollTarget = idx * thumbWidth - keyframeStripEl.clientWidth / 2 + thumbWidth / 2;
    keyframeStripEl.scrollTo({ left: scrollTarget, behavior: 'smooth' });
  }

  async function mapWithConcurrency<T, R>(
    list: T[],
    limit: number,
    worker: (item: T, index: number) => Promise<R>
  ): Promise<R[]> {
    if (!Array.isArray(list) || list.length === 0) return [];
    const safeLimit = Math.max(1, Math.min(limit, list.length));
    const results = new Array<R>(list.length);
    let cursor = 0;

    async function runWorker() {
      while (cursor < list.length) {
        const index = cursor;
        cursor += 1;
        results[index] = await worker(list[index], index);
      }
    }

    const workers = Array.from({ length: safeLimit }, () => runWorker());
    await Promise.all(workers);
    return results;
  }

  async function loadKeyframes() {
    const vid = deriveVideoId();
    if (!vid) return;

    const currentToken = ++keyframesLoadToken;
    
    loadingKeyframes = true;
    try {
      // getVideoKeyframes returns Array<{ imgId, timestamp }> where timestamp is video-relative seconds.
      const entries = await visioneAPI.getVideoKeyframes(vid);
      if (currentToken !== keyframesLoadToken) return;

      const fallbackDuration = Math.max(1, videoDuration || 100);

      const initial: Keyframe[] = entries.map((entry: { imgId: string; timestamp: number | null }, index: number) => ({
        imgId: entry.imgId,
        timestamp: entry.timestamp != null
          ? entry.timestamp
          : (index / Math.max(1, entries.length)) * fallbackDuration,
        thumbnailUrl: ''
      }));

      // Show timeline immediately with positions from epochs.
      keyframes = initial;
      loadingKeyframes = false;

      // Resolve thumbnail/image URLs from dataserver-aware URL builder.
      const imgIds = entries.map((e: { imgId: string }) => e.imgId);
      const urlRows = await visioneAPI.getElementUrlsBatch(imgIds, ['images', 'thumbnails']);

      if (currentToken !== keyframesLoadToken) return;

      const thumbnailMap = new Map(
        (Array.isArray(urlRows) ? urlRows : [])
          .map((row): [string, string | null] => [
            String(row?.id || ''),
            String(row?.thumbnails || row?.images || '').trim() || null
          ])
          .filter(([id, url]) => !!id && !!url) as Array<[string, string]>
      );

      keyframes = initial.map((frame) => ({
        ...frame,
        thumbnailUrl: thumbnailMap.get(frame.imgId) || frame.thumbnailUrl
      }));
    } catch (err) {
      console.error("Failed to load keyframes:", err);
    } finally {
      if (currentToken === keyframesLoadToken) loadingKeyframes = false;
    }
  }

  function deriveVideoId() {
    if (videoId) {
      return String(videoId);
    }
    try {
      const file = videoUrl.split("/").pop() || "";
      if (!file) return '';
      return String(file);
    } catch { return ""; }
  }

  // Pause and hand over to the context view; the player is only hidden (see `parked`).
  function openContextView(event?: Event) {
    event?.stopPropagation();
    const time = videoEl?.currentTime || 0;
    if (videoEl && !videoEl.paused) {
      videoEl.pause();
      dispatch('playerAction', { action: 'pause', currentTime: time });
    }
    dispatch("openVideoSummary", { videoId, imgId: nearestKeyframe(time)?.imgId || null, currentTime: time });
  }

  // Back from the context view: give the keyboard back to the timeline.
  let wasParked = false;
  $: {
    if (wasParked && !parked && isOpen && timelineContainer) {
      const container = timelineContainer;
      setTimeout(() => container.focus(), 60);
    }
    wasParked = parked;
  }

  function nearestKeyframe(time: number) {
    if (keyframes.length === 0) return null;
    return keyframes.reduce((prev, curr) =>
      Math.abs(curr.timestamp - time) < Math.abs(prev.timestamp - time) ? curr : prev
    );
  }

  // True when x (px from the timeline's left edge) is on the start point's flag:
  // hovering there previews the start point, clicking there goes back to it.
  function isOnStartPoint(x: number, width: number, duration: number) {
    return startPoint != null && duration > 0 && Math.abs(x - (startPoint / duration) * width) <= START_POINT_SNAP_PX;
  }

  function handleTimelineHover(e: MouseEvent | WheelEvent) {
    if (!timelineContainer || !videoDuration) return;
    if (isScrolling) return;
    
    const rect = timelineContainer.getBoundingClientRect();
    const x = e.clientX - rect.left;
    hoverOnStartPoint = isOnStartPoint(x, rect.width, videoDuration);
    if (hoverOnStartPoint) {
      hoveredTime = startPoint;
      hoveredKeyframe = nearestKeyframe(startPoint as number);
      return;
    }
    if (keyframes.length === 0) {
      hoveredTime = null;
      hoveredKeyframe = null;
      return;
    }
    const percentage = Math.max(0, Math.min(1, x / rect.width));
    hoveredTime = percentage * videoDuration;
    hoveredKeyframe = nearestKeyframe(hoveredTime);
  }

  // Dragging along the timeline (the knob or anywhere on the bar) scrubs the
  // video: it pauses while dragging, follows the pointer, snaps to the start
  // point, and resumes on release if it was playing. One seek is logged per drag.
  const SCRUB_THRESHOLD_PX = 3;
  let scrubPointerId: number | null = null;
  let scrubStartX = 0;
  let isScrubbing = false;
  let scrubFromTime = 0;
  let scrubTarget: number | null = null;
  let scrubWasPlaying = false;
  let scrubFrame = 0;
  // The click that ends a drag must not seek again (timeline, keyframe or flag).
  let suppressDragClick = false;

  function consumeDragClick() {
    if (!suppressDragClick) return false;
    suppressDragClick = false;
    return true;
  }

  function handleTimelinePointerDown(e: PointerEvent) {
    if (e.button !== 0 || !timelineContainer || !videoEl || !getEffectiveDuration()) return;
    scrubPointerId = e.pointerId;
    scrubStartX = e.clientX;
    isScrubbing = false;
  }

  function handleTimelinePointerMove(e: PointerEvent) {
    if (scrubPointerId !== e.pointerId || !timelineContainer || !videoEl) return;
    const duration = getEffectiveDuration();
    if (!duration) return;
    if (!isScrubbing) {
      if (Math.abs(e.clientX - scrubStartX) < SCRUB_THRESHOLD_PX) return;
      isScrubbing = true;
      scrubFromTime = videoEl.currentTime || 0;
      scrubWasPlaying = !videoEl.paused;
      if (scrubWasPlaying) videoEl.pause();
      // Captured only once it is a drag, so plain clicks on keyframes still reach them.
      timelineContainer.setPointerCapture?.(e.pointerId);
    }
    const rect = timelineContainer.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const onStart = isOnStartPoint(x, rect.width, duration);
    const time = onStart ? (startPoint as number) : Math.max(0, Math.min(1, x / rect.width)) * duration;
    scrubTarget = time;
    currentTime = time;
    hoverOnStartPoint = onStart;
    hoveredTime = time;
    hoveredKeyframe = nearestKeyframe(time);
    if (!scrubFrame) {
      scrubFrame = requestAnimationFrame(() => {
        scrubFrame = 0;
        if (videoEl && scrubTarget != null) videoEl.currentTime = scrubTarget;
      });
    }
  }

  function handleTimelinePointerUp(e: PointerEvent) {
    if (scrubPointerId !== e.pointerId) return;
    scrubPointerId = null;
    if (!isScrubbing) return; // a plain click: handled by on:click
    isScrubbing = false;
    suppressDragClick = true;
    setTimeout(() => { suppressDragClick = false; }, 0);
    timelineContainer?.releasePointerCapture?.(e.pointerId);
    if (scrubFrame) {
      cancelAnimationFrame(scrubFrame);
      scrubFrame = 0;
    }
    const target = scrubTarget ?? scrubFromTime;
    scrubTarget = null;
    seekVideoTo(target, false);
    if (scrubWasPlaying) videoEl?.play().catch(() => {});
    dispatch('playerAction', { action: 'seekDrag', currentTime: scrubFromTime, targetTime: target });
    // Keep the preview only while the pointer is still over the timeline.
    const rect = timelineContainer?.getBoundingClientRect();
    const inside = rect && e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top - 24 && e.clientY <= rect.bottom + 8;
    if (!inside) handleTimelineLeave();
  }

  function handleTimelineLeave() {
    if (isScrubbing) return;
    hoverOnStartPoint = false;
    if (!isScrolling) {
      hoveredTime = null;
      hoveredKeyframe = null;
    }
  }

  function handleTimelineClick(e: MouseEvent) {
    if (consumeDragClick()) return;
    if (!timelineContainer || !videoEl) return;
    
    const rect = timelineContainer.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const percentage = Math.max(0, Math.min(1, x / rect.width));
    const duration = getEffectiveDuration();
    if (!duration) {
      pendingTimelineSeekPercent = percentage;
      return;
    }

    // A click close to the start point snaps to it: no need to hit it exactly.
    if (isOnStartPoint(x, rect.width, duration)) {
      returnToStart();
      return;
    }

    const targetTime = percentage * duration;
    const previousTime = videoEl.currentTime || 0;
    seekVideoTo(targetTime, false);
    dispatch('playerAction', {
      action: 'seekTimeline',
      targetTime,
      currentTime: previousTime
    });
  }

  // Where the video started when it was opened (usually the shot of the clicked
  // keyframe): marked on the timeline so the user can always come back to it.
  $: startPoint = Number.isFinite(Number(startTime)) && Number(startTime) > 0 ? Number(startTime) : null;
  // Half the width of the flag's clickable area (w-7).
  const START_POINT_SNAP_PX = 14;
  let hoverOnStartPoint = false;
  $: isAtStartPoint = startPoint != null && Math.abs(currentTime - startPoint) < 0.25;

  function returnToStart(event?: Event) {
    event?.stopPropagation();
    if (startPoint == null || !videoEl) return;
    const previousTime = videoEl.currentTime || 0;
    seekVideoTo(startPoint);
    dispatch('playerAction', { action: 'seekStart', currentTime: previousTime, targetTime: startPoint });
  }

  // Salta al keyframe cliccato
  function jumpToKeyframe(timestamp: number, imgId: string = '') {
    const previousTime = videoEl?.currentTime || 0;
    seekVideoTo(timestamp);
    dispatch('playerAction', {
      action: 'seekKeyframe',
      targetTime: timestamp,
      currentTime: previousTime,
      imgId
    });
  }

  function handleWheel(e: WheelEvent) {
    if (!videoEl || !timelineContainer) return;

    const duration = getEffectiveDuration();
    if (!duration) return;
    
    e.preventDefault();
    
    let delta;
    if (e.shiftKey) {
      delta = e.deltaY > 0 ? 1 : -1;
    } else if (e.ctrlKey || e.metaKey) {
      delta = e.deltaY > 0 ? 10 : -10;
    } else {
      delta = e.deltaY > 0 ? 5 : -5;
    }
    
    const previousTime = videoEl.currentTime || 0;
    const newTime = Math.max(0, Math.min(duration, previousTime + delta));
    seekVideoTo(newTime, false);
    dispatch('playerAction', {
      action: 'seekWheel',
      targetTime: newTime,
      currentTime: previousTime
    });
    
    if (keyframes.length > 0) {
      isScrolling = true;
      hoverOnStartPoint = false;
      hoveredTime = newTime;
      hoveredKeyframe = keyframes.reduce((prev, curr) => 
        Math.abs(curr.timestamp - newTime) < Math.abs(prev.timestamp - newTime) ? curr : prev
      );
      
      clearTimeout(scrollPreviewTimeout);
      const container = timelineContainer;
      scrollPreviewTimeout = setTimeout(() => {
        if (!container) return;
        const rect = container.getBoundingClientRect();
        const isMouseOver = e.clientX >= rect.left && e.clientX <= rect.right && 
                           e.clientY >= rect.top && e.clientY <= rect.bottom;
        
        isScrolling = false;
        
        if (!isMouseOver) {
          hoveredTime = null;
          hoveredKeyframe = null;
        } else {
          handleTimelineHover(e);
        }
      }, 1200);
    }
  }

  function submitCurrentFrame() {
    if (!allowFrameSubmit) return;
    if (!videoEl) return;
    const w = videoEl.videoWidth || 0;
    const h = videoEl.videoHeight || 0;
    if (!w || !h) return;

    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    try {
      ctx.drawImage(videoEl, 0, 0, w, h);
    } catch (err) {
      console.error("drawImage failed", err);
      return;
    }

    let dataUrl = "";
    try {
      dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    } catch (err) {
      console.error("toDataURL failed (CORS?)", err);
      dataUrl = "";
    }

    const vid = deriveVideoId();
    const tsMs = Math.round((videoEl.currentTime || 0) * 1000);
    const imgId = `${vid}-T${tsMs}`;
    dispatch("submitFrame", { imgId, videoId: vid, dataUrl, currentTime: videoEl.currentTime || 0 });
  }

  function formatTime(seconds: number) {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }

  $: highlightedSet = new Set(highlightedKeyframes.map(k => 
    typeof k === 'string' ? k : k.imgId
  ));

  $: rankMap = new Map(
    highlightedKeyframes.map((item, index) => {
      const imgId = typeof item === 'string' ? item : item.imgId;
      const rank = typeof item === 'object' && item.rank !== undefined 
        ? item.rank 
        : index;
      return [imgId, rank];
    })
  );
  $: isQaChallenge = String(challengeType ?? 'KIS').toUpperCase() === 'Q&A';
  // The "video already submitted" hints only matter in AVS, where repeat frames of a video are penalized.
  $: isAvsChallenge = String(challengeType ?? 'KIS').toUpperCase() === 'AVS';
  // videoId/videoUrl passati come argomenti solo per far ricalcolare il valore quando cambiano
  // (deriveVideoId() li legge)
  const isCurrentVideoSubmitted = (ids: Set<string>, _videoId: unknown, _videoUrl: unknown) =>
    ids.has(deriveVideoId());
  $: videoAlreadySubmitted = isAvsChallenge && isCurrentVideoSubmitted($submittedVideoIds, videoId, videoUrl);
  $: allowFrameSubmit = showSubmitUI;
  // Precomputed once per rankMap change instead of inside getRankColor/getRankCategory,
  // which were each recomputing Math.max(...rankMap.values()) — O(n) — on every call,
  // and are called once per visible keyframe on every video timeupdate tick (O(n²)/tick).
  $: maxRank = rankMap.size > 0 ? Math.max(...Array.from(rankMap.values())) : 0;

  function getRankColor(imgId: string) {
    if (!rankMap.has(imgId)) return 'rgb(107, 114, 128)';

    const rank = rankMap.get(imgId) ?? 0;
    const normalized = maxRank > 0 ? rank / maxRank : 0;
    
    const position = normalized * (RANK_COLORS.length - 1);
    const index = Math.floor(position);
    const t = position - index;
    
    if (index >= RANK_COLORS.length - 1) {
      const c = RANK_COLORS[RANK_COLORS.length - 1];
      return `rgb(${c.r}, ${c.g}, ${c.b})`;
    }
    
    const c1 = RANK_COLORS[index];
    const c2 = RANK_COLORS[index + 1];
    
    const r = Math.round(c1.r + (c2.r - c1.r) * t);
    const g = Math.round(c1.g + (c2.g - c1.g) * t);
    const b = Math.round(c1.b + (c2.b - c1.b) * t);
    
    return `rgb(${r}, ${g}, ${b})`;
  }

  function getRankPaletteColor(index: number) {
    const c = RANK_COLORS[Math.max(0, Math.min(RANK_COLORS.length - 1, index))];
    return `rgb(${c.r}, ${c.g}, ${c.b})`;
  }
  
  function getRankLabel(imgId: string) {
    if (!rankMap.has(imgId)) return '';
    const rank = rankMap.get(imgId) ?? 0;
    return `#${rank + 1}`;
  }
  
  function getRankCategory(imgId: string) {
    if (!rankMap.has(imgId)) return '';
    const rank = rankMap.get(imgId) ?? 0;
    const normalized = maxRank > 0 ? rank / maxRank : 0;
    
    if (normalized < 0.33) return 'TOP';
    if (normalized < 0.66) return 'MID';
    return 'LOW';
  }

  function handleTimelineKeydown(e: KeyboardEvent) {
    if (!videoEl) return;
    const previousTime = videoEl.currentTime || 0;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      videoEl.currentTime = Math.max(0, videoEl.currentTime - 5);
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      videoEl.currentTime = Math.min(videoDuration || videoEl.duration || videoEl.currentTime, videoEl.currentTime + 5);
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      dispatch('playerAction', { action: 'seekKey', currentTime: previousTime, targetTime: videoEl.currentTime || 0 });
    }
  }

  function handlePreviewImageError(e: Event) {
    const target = e.currentTarget as HTMLImageElement | null;
    if (!target) return;
    target.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="160" height="96"%3E%3Crect fill="%23374151" width="160" height="96"/%3E%3Ctext x="80" y="48" text-anchor="middle" fill="white" font-size="12"%3ENo preview%3C/text%3E%3C/svg%3E';
  }
</script>

<svelte:document on:fullscreenchange={fullscreen.handleFullscreenChange} />

{#if isOpen}
  <!-- svelte-ignore a11y-no-static-element-interactions -->
  <div use:focusTrap class="ui-video-player-overlay fixed inset-0 {overlayZClass} bg-black/80 flex items-center justify-center" class:hidden={parked} aria-hidden={parked ? "true" : undefined}>
    <button
      type="button"
      class="absolute inset-0"
      on:click={() => dispatch("close")}
      aria-label="Close video player modal"
    ></button>
    <div
      use:resizableModal={resizeOptions()}
      class="ui-video-player-modal relative {contentZClass} bg-gray-900 shadow-2xl {fillLayout ? 'flex flex-col' : ''} {isMaximized ? '' : 'rounded-xl'}"
      style={isMaximized
        ? "width: 100vw; height: 100vh;"
        : (customSize
          ? `width: ${customSize.width}px; height: ${customSize.height}px; transform: translate(${dragOffsetX}px, ${dragOffsetY}px);`
          : `width: ${modalWidth}; transform: translate(${dragOffsetX}px, ${dragOffsetY}px);`)}
    >
      
      <!-- Header -->
      <div
        class="ui-video-player-header px-4 py-3 bg-gray-800 border-b border-gray-700 flex items-center justify-between select-none touch-none {isMaximized ? '' : 'rounded-t-xl cursor-move'}"
        on:pointerdown={startDrag}
        on:pointermove={moveDrag}
        on:pointerup={endDrag}
        on:pointercancel={endDrag}
      >
        <div class="flex items-center space-x-3">
          <svg class="w-5 h-5 text-blue-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polygon points="5 3 19 12 5 21 5 3"/>
          </svg>
          <span class="text-sm font-medium text-white">{title}</span>
        </div>
        <!-- Same buttons, order and size as the image modal; dark like the rest of the player. -->
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="ui-video-player-header-btn inline-flex items-center justify-center w-8 h-8 rounded-md border transition-colors"
            on:click={openContextView}
            use:tooltip={{ text: 'Context view (the video is paused and kept here)', shortcut: 'V' }}
            aria-label="Open context view"
          >
            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="2.75" y="2.75" width="4.5" height="4.5" rx="1"/>
              <rect x="9.75" y="2.75" width="4.5" height="4.5" rx="1"/>
              <rect x="16.75" y="2.75" width="4.5" height="4.5" rx="1"/>
              <rect x="2.75" y="9.75" width="4.5" height="4.5" rx="1"/>
              <rect x="16.75" y="9.75" width="4.5" height="4.5" rx="1"/>
              <rect x="2.75" y="16.75" width="4.5" height="4.5" rx="1"/>
              <rect x="9.75" y="16.75" width="4.5" height="4.5" rx="1"/>
              <rect x="16.75" y="16.75" width="4.5" height="4.5" rx="1"/>
              <rect x="8.6" y="8.6" width="6.8" height="6.8" rx="1.4" opacity="0.6"/>
            </svg>
          </button>

          <button
            type="button"
            class="ui-video-player-header-btn inline-flex items-center justify-center w-8 h-8 rounded-md border transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            on:click={zoomOut}
            disabled={isMaximized}
            title={isMaximized ? "Exit full screen to change the size" : "Decrease video size"}
            aria-label="Decrease video size"
          >
            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
              <path d="M5 12h14"/>
            </svg>
          </button>

          <button
            type="button"
            class="ui-video-player-header-btn inline-flex items-center justify-center w-8 h-8 rounded-md border transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            on:click={zoomIn}
            disabled={isMaximized}
            title={isMaximized ? "Exit full screen to change the size" : "Increase video size"}
            aria-label="Increase video size"
          >
            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
              <path d="M12 5v14M5 12h14"/>
            </svg>
          </button>

          <button
            type="button"
            class="ui-video-player-header-btn inline-flex items-center justify-center w-8 h-8 rounded-md border transition-colors"
            on:click={toggleFullscreen}
            use:tooltip={{ text: isMaximized ? 'Exit full screen' : 'Full screen', shortcut: 'F' }}
            aria-label={isMaximized ? "Exit full screen" : "Full screen"}
            aria-pressed={isMaximized}
          >
            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              {#if isMaximized}
                <path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3"/>
              {:else}
                <path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>
              {/if}
            </svg>
          </button>

          <button
            type="button"
            class="ui-image-modal-close-btn inline-flex items-center justify-center w-8 h-8 rounded-md text-white shadow-md transition-all hover:scale-105 active:scale-95"
            on:click={() => dispatch("close")}
            use:tooltip={{ text: 'Close', shortcut: 'Esc' }}
            aria-label="Close video player"
          >
            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M18 6L6 18M6 6l12 12"/>
            </svg>
          </button>
        </div>
      </div>

      <!-- Video -->
      <div class="ui-video-player-stage relative bg-black group {fillLayout ? 'flex-1 min-h-0' : ''}">
        <!-- svelte-ignore a11y_media_has_caption -->
        <video
          bind:this={videoEl}
          src={videoUrl}
          class="w-full cursor-pointer {fillLayout ? 'h-full object-contain' : 'h-auto'}"
          style={fillLayout ? "" : `max-height: ${videoMaxHeight};`}
          autoplay
          playsinline
          preload="metadata"
          crossOrigin="anonymous"
          on:loadedmetadata={onLoaded}
          on:canplay={onCanPlay}
          on:durationchange={onDurationChange}
          on:play={onVideoTimeUpdate}
          on:pause={onVideoTimeUpdate}
          on:timeupdate={onVideoTimeUpdate}
          on:click={togglePlayPause}
          on:error={onVideoError}
          on:volumechange={onVolumeChange}
        ></video>
        
        <!-- Overlay scuro (appare solo all'hover) -->
        <div class="absolute inset-0 bg-black/0 group-hover:bg-black/15 transition-all duration-200 pointer-events-none z-10"></div>
      </div>


      <!-- Controls bar -->
      <div class="ui-video-player-controls px-4 py-2 bg-gray-850 border-t border-gray-700 flex items-center gap-3">
        <!-- Play/Pause -->
        <button
          class="ui-video-player-control-btn text-gray-300 hover:text-white transition-colors p-1 rounded hover:bg-gray-700"
          on:click={togglePlayPause}
          use:tooltip={{ text: isVideoPaused ? 'Play' : 'Pause', shortcut: 'Space' }}
          aria-label={isVideoPaused ? 'Play' : 'Pause'}
        >
          {#if isVideoPaused}
            <svg class="w-5 h-5" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21"/></svg>
          {:else}
            <svg class="w-5 h-5" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
          {/if}
        </button>

        <!-- Frame step backward -->
        <span
          class="inline-flex {isVideoPaused ? '' : 'cursor-not-allowed'}"
          use:tooltip={{ text: 'Previous frame (pause first)', shortcut: ',' }}
        >
          <button
            class="ui-video-player-control-btn text-gray-400 hover:text-white transition-colors p-1 rounded hover:bg-gray-700 {isVideoPaused ? '' : 'opacity-40 pointer-events-none'}"
            on:mousedown={() => startFrameStep(-1)}
            on:mouseup={stopFrameStep}
            on:mouseleave={stopFrameStep}
            aria-label="Step backward one frame"
            disabled={!isVideoPaused}
          >
            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M19 20L9 12l10-8v16z"/><line x1="5" y1="4" x2="5" y2="20"/>
            </svg>
          </button>
        </span>

        <!-- Frame step forward -->
        <span
          class="inline-flex {isVideoPaused ? '' : 'cursor-not-allowed'}"
          use:tooltip={{ text: 'Next frame (pause first)', shortcut: '.' }}
        >
          <button
            class="ui-video-player-control-btn text-gray-400 hover:text-white transition-colors p-1 rounded hover:bg-gray-700 {isVideoPaused ? '' : 'opacity-40 pointer-events-none'}"
            on:mousedown={() => startFrameStep(1)}
            on:mouseup={stopFrameStep}
            on:mouseleave={stopFrameStep}
            aria-label="Step forward one frame"
            disabled={!isVideoPaused}
          >
            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M5 4l10 8-10 8V4z"/><line x1="19" y1="4" x2="19" y2="20"/>
            </svg>
          </button>
        </span>

        <div class="ui-video-player-divider w-px h-5 bg-gray-600"></div>

        <!-- Playback speed -->
        <div class="relative">
          <button
            class="text-xs font-mono px-2 py-1 rounded transition-colors {playbackSpeed !== 1 ? 'bg-blue-600/30 text-blue-300 hover:bg-blue-600/50' : 'text-gray-400 hover:text-white hover:bg-gray-700'}"
            on:click={() => showSpeedMenu = !showSpeedMenu}
            use:tooltip={{ text: 'Playback speed', shortcut: 'Shift+<', enabled: !showSpeedMenu }}
            aria-label="Playback speed: {playbackSpeed}x"
          >
            {playbackSpeed}x
          </button>
          {#if showSpeedMenu}
            <div class="ui-video-player-speed-menu absolute bottom-full mb-1 left-0 bg-gray-800 border border-gray-600 rounded-lg shadow-xl py-1 z-50 min-w-[72px]">
              {#each PLAYBACK_SPEEDS as speed}
                <button
                  class="block w-full text-left text-xs font-mono px-3 py-1.5 transition-colors {speed === playbackSpeed ? 'bg-blue-600/30 text-blue-300' : 'text-gray-300 hover:bg-gray-700 hover:text-white'}"
                  on:click={() => setPlaybackSpeed(speed)}
                >
                  {speed}x
                </button>
              {/each}
            </div>
            <!-- Click-away to close speed menu -->
            <button
              class="fixed inset-0 z-40"
              on:click={() => showSpeedMenu = false}
              aria-label="Close speed menu"
            ></button>
          {/if}
        </div>

        <div class="ui-video-player-divider w-px h-5 bg-gray-600"></div>

        <!-- Capture frame for similarity -->
        <button
          class="ui-video-player-control-btn inline-flex items-center gap-1.5 text-xs text-gray-400 hover:text-purple-300 transition-colors px-2 py-1 rounded hover:bg-gray-700"
          on:click={captureFrameForSimilarity}
          use:tooltip={{ text: 'Capture frame for similarity' }}
          aria-label="Capture frame for similarity"
        >
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="3" y="3" width="18" height="18" rx="2"/>
            <circle cx="12" cy="12" r="3"/>
            <path d="M3 9h2M19 9h2M9 3v2M9 19v2M15 3v2M15 19v2M3 15h2M19 15h2"/>
          </svg>
          <span>Similarity</span>
        </button>

        <div class="ui-video-player-divider w-px h-5 bg-gray-600"></div>

        <!-- Volume -->
        <div class="flex items-center gap-1.5 group/volume">
          <button
            class="ui-video-player-control-btn text-gray-300 hover:text-white transition-colors p-1 rounded hover:bg-gray-700"
            on:click={toggleMute}
            use:tooltip={{ text: isMuted || volume === 0 ? 'Unmute' : 'Mute', shortcut: 'M' }}
            aria-label={isMuted || volume === 0 ? 'Unmute' : 'Mute'}
          >
            {#if isMuted || volume === 0}
              <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M11 5 6 9H3v6h3l5 4V5z"/>
                <path d="M23 9l-6 6M17 9l6 6"/>
              </svg>
            {:else}
              <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M11 5 6 9H3v6h3l5 4V5z"/>
                <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 6a9 9 0 0 1 0 12"/>
              </svg>
            {/if}
          </button>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={isMuted ? 0 : volume}
            on:input={(e) => setVolume(Number((e.target as HTMLInputElement).value))}
            class="w-16 h-1 accent-cyan-400 cursor-pointer opacity-70 group-hover/volume:opacity-100 transition-opacity"
            use:tooltip={{ text: 'Volume' }}
            aria-label="Volume"
          />
        </div>

        <!-- Spacer -->
        <div class="flex-1"></div>

        <!-- Back to the start point -->
        {#if startPoint != null}
          <button
            type="button"
            class="ui-video-player-start-btn inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-xs font-mono transition-colors {isAtStartPoint ? 'opacity-60' : ''}"
            on:click={returnToStart}
            use:tooltip={{ text: `Back to start point (${formatTime(startPoint)})`, shortcut: 'R' }}
            aria-label="Back to start point at {formatTime(startPoint)}"
          >
            <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8"/>
              <path d="M3 3v5h5"/>
            </svg>
            <span class="font-sans font-semibold">Start</span>
            {formatTime(startPoint)}
          </button>
        {/if}

        <!-- Time display -->
        <span class="text-xs font-mono text-gray-400">
          {formatTime(currentTime)} / {formatTime(videoDuration)}
        </span>

        {#if allowFrameSubmit}
          {#if videoAlreadySubmitted}
            <span class="ui-submit-badge ui-submit-badge-video inline-flex items-center px-2 py-1 rounded-full text-[10px] font-semibold border select-none"
              title="A frame of this video has already been submitted">
              Video submitted
            </span>
          {/if}
          <button
            class="inline-flex items-center gap-1.5 px-3 py-1.5 {videoAlreadySubmitted ? 'bg-amber-600 hover:bg-amber-500' : 'bg-green-600 hover:bg-green-500'} text-white rounded-lg shadow-md transition-colors font-semibold text-xs"
            on:click={submitCurrentFrame}
            use:tooltip={{ text: 'Submit frame', shortcut: 'S', position: 'top' }}
            aria-label={isQaChallenge ? 'Submit answer' : 'Submit current frame'}
            title={isQaChallenge ? 'Submit answer' : 'Submit frame'}
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M12 19V7M5 12l7-7 7 7"/>
            </svg>
            Submit
          </button>
        {/if}
      </div>

      <!-- Timeline -->
      <div class="ui-video-player-timeline-panel px-4 pb-3 {startPoint != null ? 'pt-6' : 'pt-3'} bg-gray-800 border-t border-gray-700">
        <div class="space-y-2">
          <div 
            bind:this={timelineContainer}
            class="ui-video-player-timeline relative h-2 bg-slate-800 ring-1 ring-slate-600/70 rounded-full group hover:h-2.5 transition-all touch-none {isScrubbing ? 'cursor-grabbing' : 'cursor-pointer'}"
            on:pointerdown={handleTimelinePointerDown}
            on:pointermove={handleTimelinePointerMove}
            on:pointerup={handleTimelinePointerUp}
            on:pointercancel={handleTimelinePointerUp}
            on:mousemove={handleTimelineHover}
            on:mouseleave={handleTimelineLeave}
            on:click={handleTimelineClick}
            on:wheel={handleWheel}
            on:keydown={handleTimelineKeydown}
            role="slider"
            tabindex="0"
            aria-label="Video timeline"
            aria-valuemin="0"
            aria-valuemax={Math.max(0, Math.floor(videoDuration || 0))}
            aria-valuenow={Math.max(0, Math.floor(currentTime || 0))}
          >
            <!-- Progress -->
            {#if videoDuration > 0}
              <div 
                class="absolute inset-y-0 left-0 bg-cyan-400 rounded-full pointer-events-none shadow-[0_0_10px_rgba(34,211,238,0.35)] {isScrubbing ? '' : 'transition-all duration-200'}"
                style="width: {(currentTime / videoDuration * 100)}%"
              ></div>

            {/if}

            <!-- Hover preview -->
            <!-- Above the start point's flag, so the flag stays visible and clickable. -->
            {#if hoverOnStartPoint && startPoint != null}
              <div
                class="absolute bottom-full mb-6 pointer-events-none z-50"
                style="left: {(startPoint / videoDuration * 100)}%; transform: translateX(-50%);"
              >
                <div class="ui-video-player-preview ui-video-player-start-preview bg-gray-900 rounded-lg shadow-2xl border-2 overflow-hidden">
                  {#if hoveredKeyframe}
                    <img
                      src={hoveredKeyframe.thumbnailUrl}
                      alt="Start point"
                      class="w-40 h-24 object-cover"
                      on:error={handlePreviewImageError}
                    />
                  {/if}
                  <div class="ui-video-player-preview-strip px-2 py-1.5 bg-gray-800 text-center w-40">
                    <div class="ui-video-player-start-legend inline-flex items-center gap-1 text-xs font-semibold">
                      <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>
                      </svg>
                      Back to start point
                    </div>
                    <div class="text-xs font-mono font-semibold text-white">{formatTime(startPoint)}</div>
                    <div class="text-[9px] text-gray-400 mt-0.5">Click, or press R</div>
                  </div>
                </div>
              </div>
            {:else if hoveredKeyframe && hoveredTime !== null}
              <div 
                class="absolute bottom-full {startPoint != null ? 'mb-6' : 'mb-3'} pointer-events-none z-50 transition-all duration-75"
                style="left: {(hoveredTime / videoDuration * 100)}%; transform: translateX(-50%);"
              >
                <div class="ui-video-player-preview bg-gray-900 rounded-lg shadow-2xl border-2 overflow-hidden"
                     style="border-color: {getRankColor(hoveredKeyframe.imgId)}">
                  <div class="relative">
                    <img 
                      src={hoveredKeyframe.thumbnailUrl} 
                      alt="Preview"
                      class="w-40 h-24 object-cover"
                      on:error={handlePreviewImageError}
                    />
                    
                    {#if rankMap.has(hoveredKeyframe.imgId)}
                      <div 
                        class="absolute top-1 left-1 text-white text-[10px] font-bold px-2 py-1 rounded shadow-lg flex items-center space-x-1"
                        style="background-color: {getRankColor(hoveredKeyframe.imgId)}"
                      >
                        <span>{getRankLabel(hoveredKeyframe.imgId)}</span>
                        <span class="opacity-75">•</span>
                        <span>{getRankCategory(hoveredKeyframe.imgId)}</span>
                      </div>
                    {/if}
                    
                    <div class="absolute top-1 right-1 bg-black/70 rounded px-1.5 py-0.5 flex items-center space-x-0.5">
                      <svg class="w-3 h-3 text-blue-400 animate-bounce" style="animation-duration: 1.5s;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
                        <path d="M5 15l7-7 7 7"/>
                      </svg>
                      <svg class="w-3 h-3 text-blue-400 animate-bounce" style="animation-duration: 1.5s; animation-delay: 0.2s;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
                        <path d="M19 9l-7 7-7-7"/>
                      </svg>
                    </div>
                  </div>
                  
                  <div class="ui-video-player-preview-strip px-2 py-1 bg-gray-800">
                    <div class="text-center">
                      <span class="text-xs font-mono font-semibold text-white">{formatTime(hoveredTime)}</span>
                    </div>
                    <div class="text-[9px] text-gray-500 text-center mt-0.5 flex items-center justify-center space-x-2">
                      <span>Scroll: ±5s</span>
                      <span class="text-gray-600">|</span>
                      <span>Shift: ±1s</span>
                      <span class="text-gray-600">|</span>
                      <span>Ctrl: ±10s</span>
                      <span class="text-gray-600">|</span>
                      <span>Drag</span>
                    </div>
                  </div>
                </div>
              </div>
            {/if}

            <!-- Keyframe markers cliccabili -->
            {#each keyframes as frame}
              {#if rankMap.has(frame.imgId)}
                <!-- Keyframe evidenziato - CLICCABILE -->
                <button
                  class="absolute inset-y-0 w-1 rounded-full shadow-md transition-all hover:w-2 hover:scale-y-150 cursor-pointer z-10"
                  style="left: {(frame.timestamp / videoDuration * 100)}%; background-color: {getRankColor(frame.imgId)}"
                  use:tooltip={{ text: `Jump to ${getRankLabel(frame.imgId)} at ${formatTime(frame.timestamp)}`, position: 'top' }}
                  aria-label="Jump to keyframe {getRankLabel(frame.imgId)} at {formatTime(frame.timestamp)}"
                  on:click|stopPropagation={() => { if (!consumeDragClick()) jumpToKeyframe(frame.timestamp, frame.imgId); }}
                ></button>
              {:else}
                <!-- Keyframe normale grigio -->
                <div 
                  class="absolute inset-y-0 w-px bg-gray-500/30 pointer-events-none"
                  style="left: {(frame.timestamp / videoDuration * 100)}%"
                ></div>
              {/if}
            {/each}

            <!-- Start point: a flag above the bar, on top of the keyframe markers -->
            {#if startPoint != null && videoDuration > 0}
              <button
                type="button"
                class="ui-video-player-start-marker absolute -top-5 -bottom-2 w-7 -translate-x-1/2 z-20 flex flex-col items-center cursor-pointer {hoverOnStartPoint ? 'is-hovered' : ''}"
                style="left: {Math.min(100, startPoint / videoDuration * 100)}%"
                aria-label="Back to start point at {formatTime(startPoint)}"
                on:click|stopPropagation={(e) => { if (!consumeDragClick()) returnToStart(e); }}
              >
                <svg class="w-4 h-3.5 shrink-0" viewBox="0 0 12 10" aria-hidden="true">
                  <path d="M0 0h12L6 10z" fill="currentColor"/>
                </svg>
                <span class="w-1 flex-1 rounded-full bg-current"></span>
              </button>
            {/if}

            <!-- Current position: drawn last so the keyframe markers never cover it.
                 Always visible: a white knob with a dark halo stands out on any marker colour. -->
            {#if videoDuration > 0}
              <div
                class="ui-video-player-playhead absolute -top-1.5 -bottom-1.5 w-0 z-30 pointer-events-none {isScrubbing ? '' : 'transition-all duration-200'}"
                style="left: {Math.min(100, currentTime / videoDuration * 100)}%"
              >
                <div class="absolute inset-y-0 left-1/2 -translate-x-1/2 w-0.5 bg-white rounded-full"></div>
                <!-- The knob takes the pointer (to grab it); the drag itself is handled by the timeline. -->
                <div class="ui-video-player-playhead-knob absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-white border-[3px] border-cyan-400 pointer-events-auto transition-transform {isScrubbing ? 'scale-125 cursor-grabbing' : 'cursor-grab group-hover:scale-110'}"></div>
              </div>
            {/if}
          </div>

          <!-- Keyframes info + legenda -->
          <div class="flex items-center justify-end gap-3 text-xs text-gray-400">
            {#if startPoint != null}
              <span class="ui-video-player-start-legend mr-auto inline-flex items-center gap-1 text-[10px]">
                <svg class="w-2.5 h-2" viewBox="0 0 12 10" aria-hidden="true"><path d="M0 0h12L6 10z" fill="currentColor"/></svg>
                Start point {formatTime(startPoint)} · R to go back
              </span>
            {/if}
            <span class="text-[10px]">
              {loadingKeyframes ? 'Loading...' : `${keyframes.length} keyframes`}
            </span>
            {#if highlightedKeyframes.length > 0}
              <div class="flex items-center space-x-1.5 text-[10px]">
                <span class="text-gray-500">•</span>
                <span class="font-semibold">{highlightedKeyframes.length} in results:</span>
                <div class="w-2 h-2 rounded-full" style="background-color: {getRankPaletteColor(0)}" title="Best (Top ranked)"></div>
                <span style="color: {getRankPaletteColor(1)}">→</span>
                <div class="w-2 h-2 rounded-full" style="background-color: {getRankPaletteColor(2)}" title="Good (Mid ranked)"></div>
                <span style="color: {getRankPaletteColor(3)}">→</span>
                <div class="w-2 h-2 rounded-full" style="background-color: {getRankPaletteColor(4)}" title="Lower (Low ranked)"></div>
              </div>
            {/if}
          </div>

          <!-- Keyframe thumbnail strip -->
          {#if keyframes.length > 0}
            <div
              bind:this={keyframeStripEl}
              class="flex gap-1 overflow-x-auto py-1 scrollbar-thin"
              style="scrollbar-color: var(--ui-scrollbar-thumb) transparent;"
              on:wheel|preventDefault={(e) => {
                if (keyframeStripEl) keyframeStripEl.scrollLeft += e.deltaY;
              }}
            >
              {#each keyframes as frame}
                {@const isHighlighted = highlightedSet.has(frame.imgId)}
                {@const isActive = Math.abs(frame.timestamp - currentTime) < (videoDuration / Math.max(1, keyframes.length) / 2)}
                <button
                  class="flex-shrink-0 rounded overflow-hidden border-2 transition-all duration-150 hover:scale-105 focus:outline-none focus:ring-2 focus:ring-blue-400
                    {isActive ? 'border-blue-500 ring-1 ring-blue-400/50' : isHighlighted ? 'border-opacity-80' : 'border-transparent opacity-60 hover:opacity-100'}"
                  style={isHighlighted && !isActive ? `border-color: ${getRankColor(frame.imgId)}` : ''}
                  on:click|stopPropagation={(e) => {
                    e.preventDefault();
                    jumpToKeyframe(frame.timestamp, frame.imgId);
                  }}
                  title="{formatTime(frame.timestamp)}{isHighlighted ? ' — ' + getRankLabel(frame.imgId) : ''}"
                  aria-label="Jump to keyframe at {formatTime(frame.timestamp)}"
                >
                  <img
                    src={frame.thumbnailUrl}
                    alt="Keyframe at {formatTime(frame.timestamp)}"
                    class="w-16 h-10 object-cover"
                    loading="lazy"
                    on:error={handlePreviewImageError}
                  />
                </button>
              {/each}
            </div>
          {/if}
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .ui-video-player-overlay {
    background: var(--ui-video-player-overlay-bg);
  }

  .ui-video-player-modal {
    background: var(--ui-video-player-bg);
  }

  .ui-video-player-header,
  .ui-video-player-timeline-panel,
  .ui-video-player-speed-menu,
  .ui-video-player-preview-strip {
    background: var(--ui-video-player-panel-bg);
    border-color: var(--ui-video-player-border);
  }

  .ui-video-player-header {
    background: var(--ui-video-player-header-bg);
  }

  .ui-video-player-stage {
    background: var(--ui-video-player-stage-bg);
  }

  .ui-video-player-controls {
    background: var(--ui-video-player-controls-bg);
    border-color: var(--ui-video-player-border);
  }

  .ui-video-player-header-btn {
    background: var(--ui-video-player-controls-bg);
    border-color: var(--ui-video-player-divider);
    color: var(--ui-video-player-button-text);
  }

  .ui-video-player-header-btn:hover:not(:disabled) {
    background: var(--ui-video-player-button-hover-bg);
    color: #fff;
  }

  /* Start point: magenta, distinct from the cyan progress and the red→yellow rank markers. */
  .ui-video-player-start-marker,
  .ui-video-player-start-legend {
    color: #e879f9;
  }

  .ui-video-player-start-marker:hover,
  .ui-video-player-start-marker.is-hovered {
    color: #f5d0fe;
  }

  .ui-video-player-playhead > div:first-child {
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.7);
  }

  .ui-video-player-playhead-knob {
    box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.75), 0 0 10px rgba(34, 211, 238, 0.8);
  }

  .ui-video-player-start-preview {
    border-color: #e879f9;
  }

  .ui-video-player-start-btn {
    color: #f0abfc;
    border-color: rgba(232, 121, 249, 0.5);
    background: rgba(232, 121, 249, 0.1);
  }

  .ui-video-player-start-btn:hover {
    color: #fff;
    background: rgba(232, 121, 249, 0.25);
  }

  .ui-video-player-control-btn {
    color: var(--ui-video-player-button-muted);
  }

  .ui-video-player-control-btn:hover {
    background: var(--ui-video-player-button-hover-bg);
    color: var(--ui-toast-text);
  }

  .ui-video-player-divider {
    background: var(--ui-video-player-divider);
  }

  .ui-video-player-speed-menu {
    border-color: var(--ui-video-player-menu-border);
  }

  .ui-video-player-timeline {
    background: var(--ui-video-player-timeline-bg);
    box-shadow: 0 0 0 1px var(--ui-video-player-timeline-ring);
  }

  .ui-video-player-preview {
    background: var(--ui-video-player-preview-bg);
  }

  video::-webkit-media-controls-timeline {
    display: none;
  }
  .scrollbar-thin::-webkit-scrollbar {
    height: 4px;
  }
  .scrollbar-thin::-webkit-scrollbar-track {
    background: transparent;
  }
  .scrollbar-thin::-webkit-scrollbar-thumb {
    background: var(--ui-scrollbar-thumb);
    border-radius: 2px;
  }
  .scrollbar-thin::-webkit-scrollbar-thumb:hover {
    background: var(--ui-scrollbar-thumb-hover);
  }
</style>

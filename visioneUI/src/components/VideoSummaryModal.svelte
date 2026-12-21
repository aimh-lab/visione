<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import { resizableModal, loadModalSize, saveModalSize, MODAL_SIZE_STEP } from "$lib/modalResize.js";
  import { focusTrap } from "../utils/ui";
  import ResultsGrid from "./ResultsGrid.svelte";
  import { eventLogger, logEvent } from "../services/logging/eventLogger.js";
  import { recordDisplay, clearDisplay, displayFieldsOf } from "../services/logging/displayLog.js";
  import ImageModal from "./ImageModal.svelte";
  import { DEFAULT_DRES_CHALLENGE_TYPE } from "../config/dresConfig.js";
  const ResultsGridAny = ResultsGrid as any;

  type Frame = { imgId?: string; videoId?: string; [key: string]: unknown };
  type PinnedSummary = {
    videoId: string;
    highlightImgId?: string | null;
    label?: string;
    scope?: string;
  };

  export let isOpen = false;
  export let loading = false;
  export let error: string | null = null;
  export let frames: Frame[] | null = null;
  export let videoId: string | null = null;
  export let contextScope: "hour" | "day" = "hour";
  export let contextDay: { year?: number; month?: number; day?: number } | null = null;

  export let pinnedSummaries: PinnedSummary[] = [];
  export let activePinnedSummaryKey = "";

  export let videoBadgeOrientation = "vertical";
  export let showSubmitUI = false;
  export let challengeType = DEFAULT_DRES_CHALLENGE_TYPE;
  export let runtimeProfile: any = {};
  export let discoveryMetadataFields: string[] = [];
  export let showLocalTimeInTitles = true;
  export let resultsetBadgeLabelMode = "both";
  export let virtualizationEnabled = true;
  export let virtualizationThreshold = 40;
  export let justifyResultRows = false;
  export let contextKeyframeSize = 130;
  export let imageModalScale = 100;
  export let rfPositive: Frame[] = [];
  export let rfNegative: Frame[] = [];

  export let selectedFrameId: string | null = null;

  export let onClose = () => {};
  export let onPinCurrent = () => {};
  export let onScopeChange = (_scope: "hour" | "day", _imgId?: string | null, _videoId?: string | null) => {};
  export let onOpenPinned = (_item: PinnedSummary) => {};
  export let onUnpinPinned = (_item: PinnedSummary) => {};

  export let onVideoSummary = (_videoId: string, _imgId?: string | null) => {};
  export let onSimilarity = (_imgId: string, _img?: Frame | null) => {};
  export let onPinImage = (_img?: Frame | null) => {};
  export let isImagePinned = (_imgId: string) => false;
  export let addRFPositiveByImg = (_imgId: string, _img?: Frame | null) => {};
  export let addRFNegativeByImg = (_imgId: string, _img?: Frame | null) => {};
  export let submitByImgId = (_imgId: string, _img?: Frame | null) => {};
  // True while another modal (e.g. the video player) is stacked above this one.
  export let keyboardSuspended = false;
  export let openVideoPlayerBy = (_imgId: string, _videoId: string, _startAt?: number, _img?: unknown, _options?: unknown) => {};
  export let onAdjustContextKeyframeSize = (_delta: number) => {};
  export let onAdjustImageModalScale = (_delta: number) => {};

  const summaryKey = (item: PinnedSummary) =>
    `${String(item?.scope || "hour").trim()}::${String(item?.videoId || "").trim()}::${String(item?.highlightImgId || "").trim()}`;

  $: currentContextKey = summaryKey({
    videoId: videoId || "",
    highlightImgId: selectedFrameId || null,
    scope: safeContextScope
  });
  $: isCurrentContextPinned = (pinnedSummaries || []).some((item) => summaryKey(item) === currentContextKey);
  $: framesAsRows = frames ? [frames] : [];

  // ---- Interaction logging (docs/logging/LOGGING.md) ----
  // The summary grid has its own display file; summary events carry its
  // displayId and the 1-based position of the keyframe in it.
  // scope as in the other summary events: video | hour | day.
  $: summaryLogContext = {
    ...eventLogger.sequenceRef(videoId),
    scope: safeContextScope === "day" ? "day" : (hasVideos ? "video" : "hour")
  };
  $: if (isOpen && !loading && hasFrames) {
    recordDisplay({
      view: "summary",
      rows: framesAsRows,
      contextKey: `${videoId || ""}/${safeContextScope}`,
      header: summaryLogContext,
      causeOf: (previous: object | null) => (previous ? "layout" : "summary")
    });
  }
  $: if (!isOpen) clearDisplay("summary");
  onDestroy(() => clearDisplay("summary"));

  function summaryFrameFields(frame: Frame | null | undefined) {
    const id = String(frame?.imgId || "");
    const display = displayFieldsOf(id, "summary");
    return { displayId: display.displayId, ...(eventLogger.ref(frame || id) || {}), position: display.position };
  }
  $: hasFrames = (frames?.length ?? 0) > 0;
  $: summaryImageModalTotal = Array.isArray(frames) ? frames.length : 0;
  $: safeContextScope = contextScope === "day" ? "day" : "hour";
  $: contextDayLabel = contextDay?.year && contextDay?.month && contextDay?.day
    ? `${String(contextDay.day).padStart(2, "0")}/${String(contextDay.month).padStart(2, "0")}/${contextDay.year}`
    : "";
  // For real video datasets the "hour" scope is really "this video"; LSC-style
  // datasets (hasVideos: false) group pseudo-videos by hour bucket instead.
  $: hasVideos = runtimeProfile?.media?.hasVideos !== false;
  $: hourScopeLabel = hasVideos ? "Video" : "Hour";
  $: hasDayFilterSupport = ['year', 'month', 'day'].some((field) => {
    const normalized = field.toLowerCase();
    if ((discoveryMetadataFields || []).some((f) => String(f || '').trim().toLowerCase() === normalized)) return true;
    const configured = runtimeProfile?.queryFilters?.metadataFields;
    return Array.isArray(configured) && configured.some((f) => String(f || '').trim().toLowerCase() === normalized);
  });
  $: contextSubtitle = safeContextScope === "day"
    ? `Day${contextDayLabel ? ` ${contextDayLabel}` : ""}`
    : (videoId ? `${hourScopeLabel} ${videoId}` : "Quick inspect mode");
  $: effectiveContextImageSize = Math.round(Number(contextKeyframeSize) || 130);

  const MIN_WIDTH = 820;
  const MIN_HEIGHT = 520;
  const EDGE_GAP = 8;
  // Dimensione scelta dall'utente (bordi o angolo): ricordata solo per il context view.
  const SIZE_KEY = "context";

  let modalRect = { x: 40, y: 40, width: 1200, height: 760 };
  let hasInitializedRect = false;
  let isDragging = false;
  let isResizing = false;
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let resizeStartX = 0;
  let resizeStartY = 0;
  let resizeStartWidth = 0;
  let resizeStartHeight = 0;
  let summaryImageModalOpen = false;
  let summarySelectedFrame: Frame | null = null;
  let localSelectedFrameId: string | null = null;

  function openSummaryImageModal(frame: Frame | null | undefined) {
    if (!frame) return;
    summarySelectedFrame = frame;
    localSelectedFrameId = String(frame?.imgId || '') || null;
    summaryImageModalOpen = true;
    logEvent('browsing.intra_video.summary_inspection.open_frame', String(frame?.imgId || ''), summaryFrameFields(frame));
  }

  function requestScope(scope: "hour" | "day") {
    if (scope === safeContextScope) return;
    const imgId = localSelectedFrameId || selectedFrameId || String(frames?.[0]?.imgId || "") || null;
    const selectedFrame = imgId && Array.isArray(frames)
      ? frames.find((frame) => String(frame?.imgId || "") === String(imgId))
      : null;
    const nextVideoId = String(selectedFrame?.videoId || videoId || "").trim() || null;
    onScopeChange(scope, imgId, nextVideoId);
  }

  function closeSummaryImageModal() {
    summaryImageModalOpen = false;
  }

  function findFrameIndex(frame: Frame | null) {
    if (!Array.isArray(frames) || frames.length === 0 || !frame) return -1;
    const imgId = String(frame?.imgId || '').trim();
    const explicitIndex = Number(frame?.index ?? frame?.idx);
    if (imgId) {
      const byId = frames.findIndex((entry) => String(entry?.imgId || '').trim() === imgId);
      if (byId >= 0) return byId;
    }
    if (Number.isFinite(explicitIndex) && explicitIndex >= 0 && explicitIndex < frames.length) {
      return explicitIndex;
    }
    return -1;
  }

  function navigateSummaryImageModal(offset: number) {
    if (!Array.isArray(frames) || frames.length === 0) return;
    const currentIndex = findFrameIndex(summarySelectedFrame);
    const baseIndex = currentIndex >= 0 ? currentIndex : 0;
    const nextIndex = Math.max(0, Math.min(frames.length - 1, baseIndex + offset));
    const nextFrame = frames[nextIndex];
    if (!nextFrame) return;
    if (nextIndex !== currentIndex) {
      logEvent('browsing.intra_video.summary_inspection.navigate_frame', String(nextFrame?.imgId || ''), {
        ...summaryFrameFields(nextFrame),
        // frame_id of the keyframe shown before.
        from: String(summarySelectedFrame?.imgId || ''),
        direction: offset < 0 ? 'previous' : 'next'
      });
    }
    summarySelectedFrame = nextFrame;
    localSelectedFrameId = String(nextFrame?.imgId || '') || null;
  }

  function isTypingTarget(target: EventTarget | null) {
    const el = target as HTMLElement | null;
    const tagName = String(el?.tagName || "").toLowerCase();
    return tagName === "input" || tagName === "textarea" || tagName === "select" || !!el?.isContentEditable;
  }

  function isIncreaseKey(event: KeyboardEvent) {
    return event.key === "+" || event.key === "=" || event.code === "Equal" || event.code === "NumpadAdd";
  }

  function isDecreaseKey(event: KeyboardEvent) {
    return event.key === "-" || event.code === "Minus" || event.code === "NumpadSubtract";
  }

  function handleSummaryWindowKeydown(event: KeyboardEvent) {
    if (!isOpen || keyboardSuspended || isTypingTarget(event.target)) return;

    if (isIncreaseKey(event) || isDecreaseKey(event)) {
      event.preventDefault();
      event.stopPropagation();
      const delta = isIncreaseKey(event) ? 10 : -10;
      if (summaryImageModalOpen) {
        onAdjustImageModalScale(Math.sign(delta) * MODAL_SIZE_STEP);
      } else {
        onAdjustContextKeyframeSize(delta);
      }
      return;
    }

    if (!summaryImageModalOpen) return;
    if (!["Escape", "ArrowLeft", "ArrowRight"].includes(event.key)) return;

    event.preventDefault();
    event.stopPropagation();

    if (event.key === "Escape") {
      closeSummaryImageModal();
    } else if (event.key === "ArrowLeft") {
      navigateSummaryImageModal(-1);
    } else if (event.key === "ArrowRight") {
      navigateSummaryImageModal(1);
    }
  }

  function clampRect(rect: { x: number; y: number; width: number; height: number }) {
    if (typeof window === 'undefined') return rect;
    const maxWidth = Math.max(MIN_WIDTH, window.innerWidth - EDGE_GAP * 2);
    const maxHeight = Math.max(MIN_HEIGHT, window.innerHeight - EDGE_GAP * 2);
    const width = Math.max(MIN_WIDTH, Math.min(maxWidth, rect.width));
    const height = Math.max(MIN_HEIGHT, Math.min(maxHeight, rect.height));
    const x = Math.max(EDGE_GAP, Math.min(window.innerWidth - width - EDGE_GAP, rect.x));
    const y = Math.max(EDGE_GAP, Math.min(window.innerHeight - height - EDGE_GAP, rect.y));
    return { x, y, width, height };
  }

  function initializeRect() {
    if (typeof window === 'undefined') return;
    const saved = loadModalSize(SIZE_KEY);
    const width = saved ? saved.width : Math.max(MIN_WIDTH, Math.floor(window.innerWidth * 0.9));
    const height = saved ? saved.height : Math.max(MIN_HEIGHT, Math.floor(window.innerHeight * 0.86));
    const x = Math.max(EDGE_GAP, Math.floor((window.innerWidth - width) / 2));
    const y = Math.max(EDGE_GAP, Math.floor((window.innerHeight - height) / 2));
    modalRect = clampRect({ x, y, width, height });
  }

  $: if (isOpen && !hasInitializedRect) {
    initializeRect();
    hasInitializedRect = true;
  }

  $: if (!isOpen && hasInitializedRect) {
    hasInitializedRect = false;
  }

  function startDrag(event: MouseEvent) {
    if (event.button !== 0) return;
    isDragging = true;
    dragOffsetX = event.clientX - modalRect.x;
    dragOffsetY = event.clientY - modalRect.y;
    event.preventDefault();
  }

  function startResize(event: MouseEvent) {
    if (event.button !== 0) return;
    isResizing = true;
    resizeStartX = event.clientX;
    resizeStartY = event.clientY;
    resizeStartWidth = modalRect.width;
    resizeStartHeight = modalRect.height;
    event.preventDefault();
    event.stopPropagation();
  }

  function handlePointerMove(event: MouseEvent) {
    if (!isOpen) return;
    if (isDragging) {
      modalRect = clampRect({
        ...modalRect,
        x: event.clientX - dragOffsetX,
        y: event.clientY - dragOffsetY
      });
      return;
    }

    if (isResizing) {
      const nextWidth = resizeStartWidth + (event.clientX - resizeStartX);
      const nextHeight = resizeStartHeight + (event.clientY - resizeStartY);
      modalRect = clampRect({
        ...modalRect,
        width: nextWidth,
        height: nextHeight
      });
    }
  }

  function handlePointerUp() {
    if (isResizing) saveModalSize(SIZE_KEY, { width: modalRect.width, height: modalRect.height });
    isDragging = false;
    isResizing = false;
  }

  // Bordi e angoli (azione resizableModal): il bordo trascinato segue il cursore.
  let edgeResizeStart = modalRect;
  const resizeOptions = () => ({
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    onStart: () => { edgeResizeStart = modalRect; },
    onResize: ({ width, height, dir }: { width: number; height: number; dir: string }) => {
      const start = edgeResizeStart;
      modalRect = clampRect({
        width,
        height,
        x: dir.includes('w') ? start.x + start.width - width : start.x,
        y: dir.includes('n') ? start.y + start.height - height : start.y
      });
    },
    onEnd: () => saveModalSize(SIZE_KEY, { width: modalRect.width, height: modalRect.height }),
    onReset: () => { saveModalSize(SIZE_KEY, null); initializeRect(); }
  });

  function handleWindowResize() {
    modalRect = clampRect(modalRect);
  }

  /* ── scroll-to-selected keyframe ── */
  let gridContainer: HTMLElement | null = null;
  let scrollTimerId: ReturnType<typeof setTimeout> | null = null;

  function registerGridContainer(el: HTMLElement) {
    gridContainer = el;
  }

  function clearPendingScroll() {
    if (scrollTimerId !== null) { clearTimeout(scrollTimerId); scrollTimerId = null; }
  }

  function scrollContainerToElement(container: HTMLElement, el: HTMLElement, smooth = true) {
    // Don't use scrollIntoView — it scrolls ALL ancestors including overflow:hidden
    // wrappers, which shifts the modal layout and causes wrong scroll positions.
    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const elTop = eRect.top - cRect.top + container.scrollTop;
    const target = elTop - cRect.height / 2 + eRect.height / 2;
    container.scrollTo({ top: Math.max(0, target), behavior: smooth ? "smooth" : "instant" });
  }

  function tryScrollToSelected() {
    clearPendingScroll();
    if (!gridContainer || !selectedFrameId) return;

    const base = String(selectedFrameId);

    function findEl(): HTMLElement | null {
      if (!gridContainer) return null;
      return gridContainer.querySelector(`[data-frame-id="${base}"], [data-img-id="${base}"]`) as HTMLElement | null;
    }

    const deadline = Date.now() + 9000;
    function attempt() {
      if (!gridContainer) return;
      const el = findEl();
      if (el) {
        scrollContainerToElement(gridContainer, el, false);
        // Refine after layout stabilizes (images loading, flex reflow)
        scrollTimerId = setTimeout(() => {
          const el2 = findEl();
          if (el2 && gridContainer) scrollContainerToElement(gridContainer, el2, true);
        }, 400);
        return;
      }
      if (Date.now() < deadline) {
        scrollTimerId = setTimeout(attempt, 80);
      }
    }
    attempt();
  }

  $: if (isOpen && selectedFrameId && frames?.length) {
    tick().then(() => requestAnimationFrame(() => tryScrollToSelected()));
  }

  onDestroy(() => {
    isDragging = false;
    isResizing = false;
    clearPendingScroll();
  });
</script>

<svelte:window
  on:mousemove={handlePointerMove}
  on:mouseup={handlePointerUp}
  on:resize={handleWindowResize}
  on:keydown|capture={handleSummaryWindowKeydown}
/>

{#if isOpen}
  <!-- svelte-ignore a11y-no-static-element-interactions -->
  <div use:focusTrap class="fixed inset-0 z-[var(--z-modal-overlay)]">
    <button
      type="button"
      class="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
      aria-label="Close context view"
      on:click={onClose}
    ></button>

    <div
      use:resizableModal={resizeOptions()}
      class="video-summary-modal ui-context-modal fixed z-[var(--z-modal-content)] overflow-hidden rounded-xl border border-slate-600 bg-slate-900 shadow-[0_24px_60px_rgba(2,6,23,0.65)] ring-1 ring-sky-500/30 flex flex-col animate-modal-in"
      style={`left:${modalRect.x}px; top:${modalRect.y}px; width:${modalRect.width}px; height:${modalRect.height}px;`}
    >
      <div
        class="ui-context-modal-header flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-700 bg-gradient-to-b from-slate-900 to-slate-950 cursor-move select-none"
        on:mousedown={startDrag}
      >
        <div class="min-w-0 flex items-start gap-2.5">
          <div class="mt-0.5 inline-flex items-center justify-center w-6 h-6 rounded-md bg-sky-900/50 border border-sky-700/45 text-sky-200">
            <img src="/icons/context-view.svg" alt="" class="w-4 h-4 opacity-95" aria-hidden="true" />
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <h3 class="text-sm font-semibold text-slate-100 truncate">Context View</h3>
              <span class="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded border border-sky-700/40 bg-sky-900/25 text-sky-200">Modal</span>
            </div>
            <p class="text-[11px] text-slate-400 truncate">{contextSubtitle} · Drag header to move · ESC to close</p>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <div class="inline-flex items-center gap-1 rounded-md border border-slate-600/70 bg-slate-800/80 p-0.5" title="Context image size">
            <button
              type="button"
              class="inline-flex h-7 w-7 items-center justify-center rounded text-slate-200 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 transition-colors"
              on:mousedown|stopPropagation
              on:click={() => onAdjustContextKeyframeSize(-10)}
              disabled={Number(contextKeyframeSize) <= 80}
              aria-label="Decrease context image size"
              title="Decrease context image size"
            >
              <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true">
                <path d="M5 12h14"/>
              </svg>
            </button>
            <button
              type="button"
              class="inline-flex h-7 w-7 items-center justify-center rounded text-slate-200 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 transition-colors"
              on:mousedown|stopPropagation
              on:click={() => onAdjustContextKeyframeSize(10)}
              disabled={Number(contextKeyframeSize) >= 400}
              aria-label="Increase context image size"
              title="Increase context image size"
            >
              <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14"/>
              </svg>
            </button>
          </div>

          <div class="ui-context-scope-toggle inline-flex rounded-md border border-slate-600/70 bg-slate-800/80 p-0.5">
            <button
              type="button"
              class="px-2 py-1 text-[11px] font-semibold rounded transition-colors {safeContextScope === 'hour' ? 'bg-sky-700 text-white' : 'text-slate-300 hover:bg-slate-700'}"
              on:click={() => requestScope("hour")}
              title={hasVideos ? "Show frames from the same video" : "Show frames from the same hour"}
            >
              {hourScopeLabel}
            </button>
            {#if hasDayFilterSupport}
              <button
                type="button"
                class="px-2 py-1 text-[11px] font-semibold rounded transition-colors {safeContextScope === 'day' ? 'bg-sky-700 text-white' : 'text-slate-300 hover:bg-slate-700'}"
                on:click={() => requestScope("day")}
                title="Show frames from the same day"
              >
                Day
              </button>
            {/if}
          </div>
          <button
            type="button"
            class="inline-flex items-center justify-center w-8 h-8 rounded-md border transition-colors {isCurrentContextPinned ? 'border-amber-400/80 bg-amber-500/25 text-amber-100 ring-1 ring-amber-400/45 hover:bg-amber-500/35' : 'border-amber-600/50 bg-amber-900/35 text-amber-200 hover:bg-amber-800/45'}"
            on:click={onPinCurrent}
            title={isCurrentContextPinned ? "Unpin this context" : "Pin this context"}
            aria-label={isCurrentContextPinned ? "Unpin this context" : "Pin this context"}
            aria-pressed={isCurrentContextPinned}
          >
            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <!-- Push pin (thumbtack), tilted as if stuck in a board -->
              <g transform="rotate(45 12 12)">
                <path d="M12 17v5"/>
                <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/>
              </g>
            </svg>
          </button>
          <button
            type="button"
            class="ui-context-close-btn inline-flex items-center justify-center w-8 h-8 rounded-md border border-slate-600/70 bg-slate-800/80 text-slate-200 hover:bg-slate-700 transition-colors"
            on:click={onClose}
            title="Close"
            aria-label="Close"
          >
            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
              <path d="M18 6L6 18M6 6l12 12"/>
            </svg>
          </button>
        </div>
      </div>

      {#if pinnedSummaries.length > 0}
        <div class="ui-context-pinned-bar px-4 py-2 border-b border-slate-700 bg-slate-900/85 flex items-center gap-2 flex-wrap">
          <span class="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Pinned</span>
          {#each pinnedSummaries as item}
            <div
              class="inline-flex items-center rounded-md border text-slate-200 {summaryKey(item) === activePinnedSummaryKey
                ? 'border-sky-500/60 bg-sky-900/30 ring-1 ring-sky-500/40'
                : 'border-slate-600/70 bg-slate-800'}"
            >
              <button
                type="button"
                class="px-2 py-1 text-[11px] transition-colors rounded-l-md {summaryKey(item) === activePinnedSummaryKey
                  ? 'text-sky-100 font-semibold hover:bg-sky-800/35'
                  : 'hover:bg-slate-700'}"
                on:click={() => onOpenPinned(item)}
                title={`Open pinned context ${item.videoId}`}
              >
                {item.label || item.videoId}
              </button>
              <button
                type="button"
                class="inline-flex items-center justify-center w-6 h-6 border-l border-slate-600/70 text-slate-400 hover:text-red-300 hover:bg-red-900/25 transition-colors rounded-r-md"
                on:click={() => onUnpinPinned(item)}
                aria-label={`Unpin ${item.label || item.videoId}`}
                title="Unpin"
              >
                <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true">
                  <path d="M18 6L6 18M6 6l12 12"/>
                </svg>
              </button>
            </div>
          {/each}
        </div>
      {/if}

      <div class="ui-context-modal-body flex-1 overflow-hidden bg-slate-900">
        {#if loading}
              <div class="h-full flex items-center justify-center text-slate-300 text-sm">Loading context…</div>
        {:else if error}
          <div class="h-full flex items-center justify-center px-6">
            <div class="ui-context-error rounded-lg border border-red-500/40 bg-red-900/20 text-red-200 px-4 py-3 text-sm">{error}</div>
          </div>
        {:else if !hasFrames}
          <div class="h-full flex items-center justify-center text-slate-400 text-sm">No keyframes available</div>
        {:else}
          <div class="h-full min-h-0 p-2 overflow-hidden">
            <svelte:component
              this={ResultsGridAny}
              logView="summary"
              items={framesAsRows}
              selectedId={(localSelectedFrameId || selectedFrameId) as any}
              layout="rows"
              showVideoSummary={false}
              {videoBadgeOrientation}
              {showSubmitUI}
              {challengeType}
              {runtimeProfile}
              {showLocalTimeInTitles}
              {resultsetBadgeLabelMode}
              imageSize={effectiveContextImageSize}
              strongSelectedHighlight={true}
              {rfPositive}
              {rfNegative}
              {justifyResultRows}
              virtualizeRows={virtualizationEnabled}
              virtualizeThreshold={virtualizationThreshold}
              registerContainer={registerGridContainer}
              on:open={(e: any) => openSummaryImageModal(e.detail.frame)}
              on:openVideoPlayer={(e: any) => openVideoPlayerBy(e.detail.imgId, e.detail.videoId ?? e.detail.img.videoId, e.detail.startAt, e.detail.img ?? null, { closeVideoSummary: false })}
              on:similarity={(e: any) => {
                onSimilarity(e.detail.imgId, e.detail.frame ?? e.detail.img ?? null);
              }}
              on:rfPositive={(e: any) => addRFPositiveByImg(e.detail.img.imgId, e.detail.img)}
              on:rfNegative={(e: any) => addRFNegativeByImg(e.detail.img.imgId, e.detail.img)}
              on:submit={(e: any) => submitByImgId(e.detail.img.imgId, e.detail.img)}
            />
          </div>
        {/if}
      </div>

      <button
        type="button"
        class="ui-context-resize-handle absolute bottom-1.5 right-1.5 w-4 h-4 rounded-sm bg-slate-700/70 hover:bg-slate-600/90 border border-slate-500/70 cursor-se-resize"
        title="Resize"
        aria-label="Resize summary window"
        on:mousedown={startResize}
      >
        <svg class="w-3 h-3 text-slate-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M8 16l8-8M12 20l8-8M16 20l4-4"/>
        </svg>
      </button>

      <ImageModal
        isOpen={summaryImageModalOpen}
        image={summarySelectedFrame as any}
        total={summaryImageModalTotal}
        modalScale={imageModalScale}
        layer="dialog"
        {showSubmitUI}
        {challengeType}
        {runtimeProfile}
        {showLocalTimeInTitles}
        isPinned={isImagePinned(String(summarySelectedFrame?.imgId || ""))}
        on:close={closeSummaryImageModal}
        on:prev={() => navigateSummaryImageModal(-1)}
        on:next={() => navigateSummaryImageModal(1)}
        on:adjustScale={(e) => onAdjustImageModalScale(Number(e?.detail?.delta || 0))}
        on:submit={(e) => submitByImgId(e.detail.img.imgId, e.detail.img)}
        on:pinImage={(e) => onPinImage(e.detail.img)}
        on:videoSummary={(e) => {
          closeSummaryImageModal();
          onVideoSummary(e.detail.img.videoId, e.detail.img.imgId);
        }}
        on:similarity={(e) => {
          closeSummaryImageModal();
          onSimilarity(e.detail.imgId, e.detail.img ?? null);
        }}
        on:rfPositive={(e) => addRFPositiveByImg(e.detail.img.imgId, e.detail.img)}
        on:rfNegative={(e) => addRFNegativeByImg(e.detail.img.imgId, e.detail.img)}
        on:openVideoPlayer={(e) => {
          closeSummaryImageModal();
          openVideoPlayerBy(e.detail.imgId, e.detail.videoId, e.detail.startAt, e.detail.img ?? null, { closeVideoSummary: false });
        }}
      />
    </div>
  </div>
{/if}

<style>
  /* Red selection box for the current keyframe: the theme's default (light
     blue) is hard to spot among the context frames. */
  :global(.video-summary-modal) {
    --ui-context-selected-border: #dc2626;
    --ui-context-selected-ring: rgba(239, 68, 68, 0.9);
    --ui-context-selected-glow: rgba(220, 38, 38, 0.4);
    --ui-context-selected-overlay: rgba(220, 38, 38, 0.1);
  }

  :global(.video-summary-modal .custom-scrollbar) {
    overflow-y: scroll !important;
    scrollbar-gutter: stable;
    scrollbar-width: auto;
    scrollbar-color: rgba(96, 165, 250, 0.75) rgba(15, 23, 42, 0.45);
  }

  :global(.video-summary-modal .custom-scrollbar::-webkit-scrollbar) {
    width: 12px;
  }

  :global(.video-summary-modal .custom-scrollbar::-webkit-scrollbar-track) {
    background: rgba(15, 23, 42, 0.45);
  }

  :global(.video-summary-modal .custom-scrollbar::-webkit-scrollbar-thumb) {
    background: rgba(96, 165, 250, 0.75);
    border-radius: 7px;
  }

  :global(.video-summary-modal .custom-scrollbar::-webkit-scrollbar-thumb:hover) {
    background: rgba(59, 130, 246, 0.95);
  }

  @keyframes modal-in {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.985);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }

  .animate-modal-in {
    animation: modal-in 0.16s ease-out;
  }
</style>

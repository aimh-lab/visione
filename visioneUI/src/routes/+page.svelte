<script>
  import { APP_SETTINGS_DEFAULTS } from '../config/appDefaults.js';
  import * as ui from '../utils/ui';
  import { createModalController } from '../stores/modalController.js';
  import { DEFAULT_TEXT_MODEL, DEFAULT_IMAGE_MODEL, DEFAULT_RELEVANCE_FEEDBACK_MODEL as DEFAULT_RF_MODEL } from '../config/modelDefaults.js';
  import { RF_METHODS, DEFAULT_RF_METHOD } from '../config/relevanceFeedbackConfig.js';
  import { DEFAULT_DRES_CHALLENGE_TYPE } from '../config/dresConfig.js';
  import { getRawMetadata, toIntOrNull, resolveEpochSeconds, buildHourGroupKey as resolveHourGroupKey } from '../lib/epochResolution.js';
  import {
    extractMetadataFieldsFromDiscovery,
    extractDiscoveryCollectionName,
    extractAvailableModelsFromDiscovery,
    computeSearchMetadataConfig
  } from '../lib/discoveryConfig.js';
  import {
    getAnySelectedDresEvaluationId,
    getSelectedDresEvaluationIdForChallenge,
    normalizeEvaluationOptions,
    canLoadDresEvaluations,
    computeDresEvaluationLoadKey
  } from '../lib/dresEvaluationOptions.js';
  import { normalizeAvailableModelEntry, supportsTextModel, supportsImageModel, parseModelList, formatModelList } from '../lib/modelDiscovery.js';
  import SearchView from "../views/SearchView.svelte";
  import AdaptiveTabLayout from "../components/AdaptiveTabLayout.svelte";

  import SettingsModal from "../components/SettingsModal.svelte";
  import InputModal from "../components/InputModal.svelte";
  import { MODAL_SIZE_STEP } from '../lib/modalResize.js';
  import Keybindings from "../components/Keybindings.svelte";
  import { visioneAPI } from '../services/api.js';
  import { transformSearchResults, transformVideoKeyframes } from '../services/transformers.js';
  import VideoPlayerModal from "../components/VideoPlayerModal.svelte";
  import SlideshowModal from "../components/SlideshowModal.svelte";
  import VideoSummaryModal from "../components/VideoSummaryModal.svelte";
  import ImageModal from "../components/ImageModal.svelte";
  import { recentSearches } from '../stores/recentSearches.js';
  import { deserializeFromURL, updateURL } from '../utils/urlState.js';
  import { tabsPosition } from '../stores/tabsPosition.js';
  import { toasts } from '../stores/toastStore.js';
  import ToastContainer from '../components/ToastContainer.svelte';
  import TourOverlay from '../components/TourOverlay.svelte';
  import { tour } from '../stores/tourStore.js';
  import StatusBar from '../components/StatusBar.svelte';
  import { uiStore } from '../stores/uiStore.js';
  import { get } from 'svelte/store';
  import { sessionStore, submittedFramesOfVideo } from '../stores/sessionStore.js';
  import { browser } from '$app/environment';
  import { pushState } from '$app/navigation';
  import { createSearchController } from '$lib/controllers/searchController.js';
  import { createVideoController } from '$lib/controllers/videoController.js';
  import { createDresController } from '$lib/controllers/dresController.js';
  import { createScrollManager } from '$lib/controllers/scrollManager.js';
  import { createVideoPlayerController } from '$lib/controllers/videoPlayerController.js';
  import { resolveVideoId, parseVideoIdFromImgId } from '$lib/videoIdentity.js';
  import { warnFallback } from '$lib/fallbackWarn.js';
  import { eventLogger, logEvent } from '../services/logging/eventLogger.js';
  import { classifyQuery, dresEventsOf } from '../services/logging/queryClassifier.js';
  import { findResultsArray } from '../utils/results';
  import { serializeResults, backendRankOf } from '../services/logging/resultSerializer.js';
  import { recordDisplay, displayFieldsOf } from '../services/logging/displayLog.js';
  import { resolveRuntimeProfile } from '$lib/runtimeProfile.js';
  import { resolveActiveApiService, DEFAULT_API_SERVICE_NAME } from '$lib/apiServices.js';
  import { VISIONE_SERVICES_URL } from '$lib/urlConfig.js';
  import { resolveGroupByConfig, resolveViewMode, resolveSortMode, isVideoLikeGroupBy } from '$lib/groupByConfig.js';
  import { formatGroupDateLabel, formatGroupHourLabel } from '$lib/titleFormatting.js';
  import { addTextarea as _addTextarea, removeTextarea as _removeTextarea, toggleTextarea as _toggleTextarea, swapTextareas as _swapTextareas, loadExampleQuery as _loadExampleQuery, clearSimilarityDisableMarker, restoreSimilarityDisabledSteps } from '$lib/controllers/textareaController.js';
  import { buildRows } from '$lib/ui/buildRows.js';
  import { getFirstOfNextRowDOM } from '$lib/ui/domRowNav.js';

  import { onMount, onDestroy, tick } from "svelte";

  // ---------------------------
  // Non-UI local state
  // ---------------------------
  // Scroll manager (owns listeners + position save/restore)
  const scrollMgr = createScrollManager();

  // Local refs to containers (updated via register callbacks)
  let imagesContainer;

  // Drag & Drop for Similarity
  let showDropzone = false;
  let dragCounter = 0;

  function onGlobalDragEnter(e) {
    const types = e.dataTransfer?.types;
    if (types && (types.includes ? (types.includes('Files') || types.includes('text/uri-list')) : (types.indexOf('Files') !== -1 || types.indexOf('text/uri-list') !== -1))) {
      e.preventDefault();
      dragCounter++;
      showDropzone = true;
    }
  }

  function onGlobalDragLeave(e) {
    e.preventDefault();
    dragCounter--;
    if (dragCounter <= 0) {
      dragCounter = 0;
      showDropzone = false;
    }
  }

  function onGlobalDragOver(e) {
    const types = e.dataTransfer?.types;
    if (types && (types.includes ? (types.includes('Files') || types.includes('text/uri-list')) : (types.indexOf('Files') !== -1 || types.indexOf('text/uri-list') !== -1))) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (!showDropzone) {
         showDropzone = true;
         dragCounter = 1;
      }
    }
  }

  function onGlobalDrop(e) {
    e.preventDefault();
    dragCounter = 0;
    showDropzone = false;
    
    if (e.dataTransfer && e.dataTransfer.files) {
      const file = Array.from(e.dataTransfer.files).find(f => f.type.startsWith('image/'));
      if (file) {
        const reader = new FileReader();
        reader.onload = (event) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement("canvas");
            let { width, height } = img;
            const MAX_DIM = 512;
            if (width > MAX_DIM || height > MAX_DIM) {
              if (width > height) {
                height = Math.round((height * MAX_DIM) / width);
                width = MAX_DIM;
              } else {
                width = Math.round((width * MAX_DIM) / height);
                height = MAX_DIM;
              }
            }
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0, width, height);
            
            // Compressione leggera a JPEG
            const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
            const fakeImgId = `upload-${Date.now()}`;
            const frame = { imgId: fakeImgId, url: dataUrl, title: file.name };
            
            // Add the step and trigger search
            addSimilarityAsSearchStep(dataUrl, frame, 'drop');
          };
          img.src = event.target.result;
        };
        reader.readAsDataURL(file);
        return;
      }
    }
    
    // Fallback: check whether a URL was dropped
    const url = e.dataTransfer?.getData('URL') || e.dataTransfer?.getData('text/uri-list');
    if (url && url.startsWith('http')) {
       const fakeImgId = `url-${Date.now()}`;
       const frame = { imgId: fakeImgId, url: url, title: "Dropped Image" };
       addSimilarityAsSearchStep(url, frame, 'drop');
    }
  }

  function resetSearchScroll() {
    lastViewedSearchIndex = 0;
    scrollMgr.resetScroll('View1');
  }

  function resolveSummaryLabel(videoId, highlightImgId = null) {
    const normalizedHighlight = String(highlightImgId || '').trim();
    if (normalizedHighlight) {
      const fromSearch = images.find((i) => i?.imgId === normalizedHighlight);
      const fromView2 = (view2Frames || []).find((i) => i?.imgId === normalizedHighlight);
      const source = fromSearch || fromView2;
      return source?.title || source?.imgId || normalizedHighlight;
    }
    return String(videoId || '').trim();
  }

  function toPinnedSummaryKey(videoId, highlightImgId = null, scope = 'hour') {
    const safeVideoId = String(videoId || '').trim();
    const safeHighlight = String(highlightImgId || '').trim();
    const safeScope = String(scope || 'hour').trim().toLowerCase() === 'day' ? 'day' : 'hour';
    return `${safeScope}::${safeVideoId}::${safeHighlight}`;
  }

  function pinCurrentVideoSummary() {
    const videoId = String(activeVideoSummaryContext.videoId || '').trim();
    if (!videoId) return;

    const highlightImgId = String(activeVideoSummaryContext.highlightImgId || '').trim() || null;
    const scope = view2ContextScope || activeVideoSummaryContext.scope || 'hour';
    const currentKey = toPinnedSummaryKey(videoId, highlightImgId, scope);
    const existing = (pinnedVideoSummaries || []).find((item) =>
      toPinnedSummaryKey(item.videoId, item.highlightImgId || null, item.scope || 'hour') === currentKey
    );

    if (existing) {
      unpinVideoSummary(existing);
      toasts.info('Context unpinned');
      return;
    }
    logEvent('browsing.intra_video.summary_inspection.pin_summary', videoId, { ...eventLogger.sequenceRef(videoId), scope: summaryScopeLabel(scope), kind: 'pin' });

    const result = sessionStore.actions.pinVideoSummary({
      videoId,
      highlightImgId,
      label: activeVideoSummaryContext.label || videoId,
      scope
    });

    if (!result?.added) {
      toasts.info('Context already pinned');
      return;
    }

    toasts.success('Context pinned');
  }

  function openPinnedVideoSummary(item) {
    if (!item?.videoId) return;
    logEvent('browsing.intra_video.summary_inspection.pin_summary', String(item.videoId), {
      ...eventLogger.sequenceRef(item.videoId), scope: summaryScopeLabel(item.scope), kind: 'open'
    });
    pendingSummaryOrigin = 'pinned';
    openVideoSummary(item.videoId, item.highlightImgId || null, item.scope || 'hour');
  }

  function unpinVideoSummary(item) {
    if (!item?.videoId) return;
    logEvent('browsing.intra_video.summary_inspection.pin_summary', String(item.videoId), {
      ...eventLogger.sequenceRef(item.videoId), scope: summaryScopeLabel(item.scope), kind: 'unpin'
    });
    sessionStore.actions.unpinVideoSummary({
      videoId: item.videoId,
      highlightImgId: item.highlightImgId || null,
      scope: item.scope || 'hour'
    });
  }

  function clearPinnedVideoSummaries() {
    sessionStore.actions.clearPinnedVideoSummaries();
  }

  function pinImage(img) {
    if (!img?.imgId) return;
    if (isImagePinned(img.imgId)) {
      logEvent('browsing.inter_video.pinning.unpin_image', String(img.imgId), eventLogger.ref(img));
      sessionStore.actions.unpinImage({ imgId: img.imgId });
      toasts.info('Image unpinned');
      return;
    }
    logEvent('browsing.inter_video.pinning.pin_image', String(img.imgId), describeItem(img));

    const result = sessionStore.actions.pinImage({
      img,
      label: img?.title || img?.imgId
    });

    if (!result?.added) {
      toasts.info('Image already pinned');
      return;
    }

    toasts.success('Image pinned');
  }

  function isImagePinned(imgId) {
    const safeImgId = String(imgId || '').trim();
    if (!safeImgId) return false;
    return (pinnedImages || []).some((item) => String(item?.imgId || '').trim() === safeImgId);
  }

  function openPinnedImage(item) {
    if (!item?.imgId) return;
    logEvent('browsing.inter_video.pinning.open_pinned_image', String(item.imgId), eventLogger.ref(item));
    pinnedImageModalImage = item;
    pinnedImageModalOpen = true;
  }

  function closePinnedImageModal() {
    pinnedImageModalOpen = false;
  }

  function unpinImage(item) {
    if (!item?.imgId) return;
    logEvent('browsing.inter_video.pinning.unpin_image', String(item.imgId), eventLogger.ref(item));
    sessionStore.actions.unpinImage({ imgId: item.imgId });
  }

  function clearPinnedImages() {
    logEvent('browsing.inter_video.pinning.unpin_image', '', { all: true });
    sessionStore.actions.clearPinnedImages();
  }


  // VideoPlayerModal
  let isVideoPlayerOpen = false;
  // The player is hidden (not closed) while the context view opened from it is shown.
  let videoPlayerParked = false;
  $: if (videoPlayerParked && (!isVideoSummaryModalOpen || !isVideoPlayerOpen)) videoPlayerParked = false;
  // Player on screen and owning the keyboard.
  $: isVideoPlayerActive = isVideoPlayerOpen && !videoPlayerParked;
  let isSlideshowOpen = false;
  let videoPlayer = {
    url: "",
    startTime: 0,
    title: "",
    videoId: "",
    highlightedKeyframes: []
  };
  let slideshowPlayer = {
    videoId: "",
    selectedImgId: "",
    title: "",
    contextItem: null,
    highlightedKeyframes: []
  };

  // Settings modal (open/close state only)
  let isSettingsOpen = false;
  let isVideoSummaryModalOpen = false;
  let dresEvaluationOptions = [];
  let selectedDresEvaluationLabel = '';
  let dresEvaluationLoadKey = '';
  let isLoadingDresEvaluationOptions = false;
  // Set once a load of the DRES evaluations ended (with or without success).
  let dresEvaluationLoadAttempted = false;
  let dresEvaluationRefreshTimer = null;
  let isQaAnswerModalOpen = false;
  let qaAnswerContext = { imgId: '', source: '', title: '' };
  let qaAgentStream = { isStreaming: false, events: [], finalAnswer: '', error: '' };
  let qaAgentAbortController = null;
  let qaAgentRequestId = '';
  let sessionResetKey = 0;
  let queryStateRevision = 0;
  let pinnedVideoSummaries = [];
  let pinnedImages = [];
  let pinnedImageModalOpen = false;
  let pinnedImageModalImage = null;
  let pinnedImageModalFrame = null;
  let activeVideoSummaryContext = { videoId: null, highlightImgId: null, label: '', scope: 'hour' };
  let activePinnedSummaryKey = '';
  let activeCollectionName = 'default';
  let runtimeProfile = resolveRuntimeProfile(activeCollectionName, $uiStore.dresChallengeType || 'default');
  let lastDiscoveryPayload = null;
  let discoveryMetadataFields = [];
  let settingsHydrated = false;

  // Back/forward
  let isRestoringFromHistory = false;


  // Controller modali
  const searchModal = createModalController();

  // Stati derivati dai controller
  let selectedImage = null;
  let isModalOpen = false;

  $: ({ isOpen: isModalOpen, selected: selectedImage } = $searchModal);
  $: runtimeProfile = resolveRuntimeProfile(activeCollectionName, $uiStore.dresChallengeType || 'default');
  $: discoveryMetadataFields = extractMetadataFieldsFromDiscovery(lastDiscoveryPayload, activeCollectionName);
  $: {
    const challengeType = String($uiStore.dresChallengeType || DEFAULT_DRES_CHALLENGE_TYPE);
    const selectedId = getSelectedDresEvaluationIdForChallenge($uiStore.dresEvaluationIdByChallenge, challengeType);
    const match = dresEvaluationOptions.find((item) => item.id === selectedId);
    selectedDresEvaluationLabel = String(match?.displayName || match?.name || '').trim();
    // For the challenge button: '' (DRES off), 'missing' (none selected), 'ok',
    // 'pending' (evaluations still loading) or 'unavailable' (the saved one is
    // not among those DRES returned, or DRES could not be reached).
    dresEvaluationStatus = !$uiStore.dresEnabled ? ''
      : !selectedId ? 'missing'
      : selectedDresEvaluationLabel ? 'ok'
      : (isLoadingDresEvaluationOptions || !dresEvaluationLoadAttempted) ? 'pending'
      : 'unavailable';
  }
  let dresEvaluationStatus = '';
  $: {
    const safeViewMode = resolveViewMode($uiStore.viewMode, runtimeProfile);
    if (safeViewMode !== $uiStore.viewMode) {
      uiStore.actions.setViewMode(safeViewMode);
    }
    const safeSortMode = resolveSortMode($uiStore.sortMode);
    if (safeSortMode !== $uiStore.sortMode) {
      uiStore.actions.setSortMode(safeSortMode);
    }
  }
  $: if (settingsHydrated && runtimeProfile?.settingsDefaults) {
    uiStore.actions.applyRuntimeSettingsDefaults(runtimeProfile.settingsDefaults, activeCollectionName);
  }
  // getGlobalDefaultTextModel/ImageModel read $uiStore via get(uiStore) internally
  // (they're also called imperatively from many other places, so they can't just
  // take $uiStore as a param) — an imperative get() isn't tracked by Svelte's
  // reactivity, so without referencing $uiStore.defaultTextModel/defaultImageModel
  // directly here, these two statements would only re-run when `availableModels`
  // changes (at discovery time), not when the user changes the default model in
  // Settings afterwards.
  // The defaults may be a combination of models (comma-separated); the API's
  // fallback model (used e.g. by plain similarity search) is the first one.
  $: { void $uiStore.defaultTextModel; visioneAPI.defaultTextModel = parseModelList(getGlobalDefaultTextModel())[0]; }
  $: { void $uiStore.defaultImageModel; visioneAPI.defaultImageModel = parseModelList(getGlobalDefaultImageModel())[0]; }

  // When the default models change in Settings, steps still using the previous
  // default follow the new one; steps with their own model selection are kept.
  let lastDefaultTextModel = null;
  let lastDefaultImageModel = null;
  $: syncStepsToDefaultModels($uiStore.defaultTextModel, $uiStore.defaultImageModel);

  function syncStepsToDefaultModels(_text, _image) {
    const nextText = getGlobalDefaultTextModel();
    const nextImage = getGlobalDefaultImageModel();
    const prevText = lastDefaultTextModel;
    const prevImage = lastDefaultImageModel;
    lastDefaultTextModel = nextText;
    lastDefaultImageModel = nextImage;
    if (prevText === null || (prevText === nextText && prevImage === nextImage)) return;

    const follow = (value, prev, next) => (formatModelList(parseModelList(value)) === prev ? next : value);
    const updated = textareas.map((t) => ({
      ...t,
      textModel: follow(t?.textModel, prevText, nextText),
      imageModel: follow(t?.imageModel, prevImage, nextImage)
    }));
    if (updated.some((t, i) => t.textModel !== textareas[i]?.textModel || t.imageModel !== textareas[i]?.imageModel)) {
      textareas = updated;
    }
  }
  $: { void $uiStore.relevanceFeedbackModel; void availableModels; visioneAPI.defaultRelevanceFeedbackModel = resolveRelevanceFeedbackModel(); }
  $: visioneAPI.setPreferredVideoQuality($uiStore.videoQuality);
  // Read the renditions when Settings opens: only dataserver-served videos have them.
  $: if (isSettingsOpen) refreshVideoQualityOptions(runtimeProfile);
  async function refreshVideoQualityOptions(profile) {
    const fromDataserver = String(profile?.videoPlayer?.urlSource || '').trim().toLowerCase() === 'dataserver';
    if (!fromDataserver || profile?.media?.hasVideos === false) {
      videoQualityOptions = [];
      return;
    }
    try {
      videoQualityOptions = await visioneAPI.getVideoQualityOptions();
    } catch {
      videoQualityOptions = [];
    }
  }
  // Fixed per collection (runtime profile), not a user setting.
  $: visioneAPI.modelFusionK = Number(runtimeProfile?.search?.modelFusionK) || null;
  // The API service (dataset) this page works with, fixed at load: switching
  // to another one saves the choice and reloads the page (switchApiService).
  let loadedApiService = { name: DEFAULT_API_SERVICE_NAME, url: '', isDefault: true };
  function syncVisioneApiHosts(uiState = get(uiStore), profile = runtimeProfile) {
    visioneAPI.setServicesHost(loadedApiService.isDefault ? (profile?.api?.servicesHost || '') : loadedApiService.url);
    visioneAPI.setDataserverHost(uiState.dataserverHostOverrideEnabled ? uiState.dataserverHost : '');
  }
  $: syncVisioneApiHosts($uiStore, runtimeProfile);
  $: visioneAPI.setAiServicesToken($uiStore.aiServicesToken);
  // The translator and the QA agent need the AI services token: without it
  // both are disabled (the user's auto-translate preference is kept).
  $: aiServicesAvailable = !!String($uiStore.aiServicesToken || '').trim();
  const AI_SERVICES_TOKEN_REQUIRED = 'Set the AI services token in Settings to use the translator and the agent.';
  $: visioneAPI.setActiveCollectionName(activeCollectionName);

  // ---------------------------
  // CSS vars (driven only by uiStore)
  // ---------------------------
  $: if (browser) {
    const { keyframeSize, theme, dresEnabled } = $uiStore;
    document.documentElement.style.setProperty('--kf-size', `${keyframeSize}px`);
    document.documentElement.style.setProperty('--min-card-w', `${Math.round(keyframeSize * 1.1)}px`);
    document.documentElement.setAttribute('data-theme', theme || 'default');
    document.documentElement.setAttribute('data-dres-enabled', dresEnabled ? 'true' : 'false');
  }


  // ---------------------------
  // Datasets / risultati
  // ---------------------------
  let images = [];
  let searchResultSet = null;
  let searchLoading = false;
  let searchError = null;
  let searchTextareasSnapshot = null;

  // submittedImages: currently in-session (Commit 2: sessionStore)
  $: submittedImages = $sessionStore.submittedImages;
  $: submittedAnswers = $sessionStore.submittedAnswers;
  $: pinnedVideoSummaries = $sessionStore.pinnedVideoSummaries || [];
  $: pinnedImages = $sessionStore.pinnedImages || [];
  $: pinnedImageModalFrame = pinnedImageModalImage ? { ...pinnedImageModalImage, index: 0, idx: 0 } : null;
  $: activePinnedSummaryKey = toPinnedSummaryKey(
    activeVideoSummaryContext.videoId,
    activeVideoSummaryContext.highlightImgId,
    view2ContextScope || activeVideoSummaryContext.scope || 'hour'
  );

  // Derivate
  $: totalImages = images.length;

  // Query UI
  let textareas = [{ value: "", enabled: true, textModel: DEFAULT_TEXT_MODEL, imageModel: DEFAULT_IMAGE_MODEL }];
  let availableModels = [];
  // Video renditions of the active collection (dataserver /discovery), for Settings.
  let videoQualityOptions = [];
  let textareaImages = {};
  $: rfPositive = $sessionStore.rfPositive;
  $: rfNegative = $sessionStore.rfNegative;
  let rfEnabled = true;
  let rfMethod = DEFAULT_RF_METHOD;
  let selectedIndex = 0;

  // Video summary state (shared by VideoSummaryModal)
  let view2Frames = null;
  let view2VideoId = null;
  let view2Loading = false;
  let view2Error = null;
  let view2ContextScope = 'hour';
  let view2ContextDay = null;
  let view2SelectedImgId = null;

  let focusSearchInputHandler = () => {};
  let searchViewRef;

  let lastViewedSearchIndex = 0;

  let searchTime = 0;
  let translatedQueryHints = {};
  let logCount = 0;
    function normalizeTranslationHints(rawHints, steps) {
      const source = rawHints && typeof rawHints === 'object' ? rawHints : {};
      const out = {};

      Object.entries(source).forEach(([key, hint]) => {
        const idx = Number(key);
        if (!Number.isInteger(idx) || idx < 0) return;

        const from = String(hint?.from || '').trim();
        const to = String(hint?.to || '').trim();
        if (!from || !to || from === to) return;

        const current = String(steps?.[idx]?.value || '').trim();
        if (!current) return;
        if (current !== from && current !== to) return;

        out[idx] = { from, to };
      });

      return out;
    }

    function hintsEqual(a, b) {
      const aa = JSON.stringify(a || {});
      const bb = JSON.stringify(b || {});
      return aa === bb;
    }

    $: {
      const normalized = normalizeTranslationHints(translatedQueryHints, textareas);
      if (!hintsEqual(normalized, translatedQueryHints)) {
        translatedQueryHints = normalized;
      }
    }

  let logUserFolder = 'unknown-user';
  let isExportingLogs = false;
  let isDeletingLogs = false;
  let logResultsLimit = 10000;
  const STATUS_BAR_HEIGHT_PX = 34;
  const URL_SYNC_DEBOUNCE_MS = 180;
  let urlSyncTimer = null;
  let lastSearchResultSet = null;

  function getSearchImageIdFromTextareas() {
    const similarityStep = textareas.find((t) => String(t?.similarityImgId || '').trim());
    return String(similarityStep?.similarityImgId || '').trim() || null;
  }

  // Default models from Settings: one model or a combination (comma-separated),
  // restricted to the models the active dataset offers.
  function getGlobalDefaultTextModel() {
    const configured = parseModelList(get(uiStore).defaultTextModel);
    const discovered = getDiscoveredModelNames('text');
    const smartText = resolveSmartTextModel(discovered);

    if (configured.length === 1 && configured[0].toLowerCase() === DEFAULT_TEXT_MODEL && smartText) {
      return smartText;
    }

    const available = configured.filter((m) => discovered.length === 0 || discovered.includes(m));
    if (available.length > 0) return formatModelList(available);

    return smartText || discovered[0] || DEFAULT_TEXT_MODEL;
  }

  function getGlobalDefaultImageModel() {
    const configured = parseModelList(get(uiStore).defaultImageModel);
    const discovered = getDiscoveredModelNames('image');

    const available = configured.filter((m) => discovered.length === 0 || discovered.includes(m));
    if (available.length > 0) return formatModelList(available);

    return discovered[0] || DEFAULT_IMAGE_MODEL;
  }

  function getDiscoveredModelNames(kind = 'text') {
    const entries = (Array.isArray(availableModels) ? availableModels : [])
      .map((m) => normalizeAvailableModelEntry(m))
      .filter((m) => !!m);

    const filtered = kind === 'image'
      ? entries.filter((m) => supportsImageModel(m))
      : entries.filter((m) => supportsTextModel(m));

    return Array.from(new Set(filtered.map((m) => m.name).filter(Boolean)));
  }

  function resolveSmartTextModel(models = []) {
    return (Array.isArray(models) ? models : [])
      .map((name) => String(name || '').trim())
      .find((name) => name.toLowerCase().startsWith(DEFAULT_TEXT_MODEL)) || '';
  }

  // Relevance feedback model: the one chosen in Settings when the active dataset
  // has it, otherwise the first discovered model (same list as in Settings). The
  // backend rejects unknown model names, so the choice is always checked against
  // the dataset's models.
  function resolveRelevanceFeedbackModel() {
    const discovered = Array.from(new Set([...getDiscoveredModelNames('text'), ...getDiscoveredModelNames('image')]));
    const configured = String(get(uiStore).relevanceFeedbackModel || '').trim();
    if (configured && (discovered.length === 0 || discovered.includes(configured))) return configured;
    if (configured) {
      warnFallback(
        'page.resolveRelevanceFeedbackModel',
        `Relevance feedback model "${configured}" is not available for the active dataset; using "${discovered[0]}" instead.`,
        { configured, available: discovered }
      );
    }
    return discovered[0] || DEFAULT_RF_MODEL;
  }

  function normalizeTextareaModels(textarea) {
    const legacyModel = String(textarea?.model || '').trim();
    const rawTextModel = String(textarea?.textModel || legacyModel || getGlobalDefaultTextModel()).trim();
    const rawImageModel = String(textarea?.imageModel || legacyModel || getGlobalDefaultImageModel()).trim();

    const discoveredText = getDiscoveredModelNames('text');
    const discoveredImage = getDiscoveredModelNames('image');

    // A step may select several models (comma-separated): keep those the
    // active dataset offers, falling back to the default when none is left.
    const keepAvailable = (raw, discovered, fallback) => {
      const models = parseModelList(raw).filter((m) => discovered.length === 0 || discovered.includes(m));
      return models.length > 0 ? formatModelList(models) : fallback;
    };
    const textModel = keepAvailable(rawTextModel, discoveredText, getGlobalDefaultTextModel());
    const imageModel = keepAvailable(rawImageModel, discoveredImage, getGlobalDefaultImageModel());

    return {
      ...textarea,
      textModel,
      imageModel
    };
  }

  function alignModelDefaultsFromDiscovery() {
    const discoveredText = getDiscoveredModelNames('text');
    const discoveredImage = getDiscoveredModelNames('image');
    if (discoveredText.length === 0 && discoveredImage.length === 0) return;

    const ui = get(uiStore);
    const configuredText = String(ui?.defaultTextModel || '').trim();
    const configuredImage = String(ui?.defaultImageModel || '').trim();
    const smartText = resolveSmartTextModel(discoveredText);

    const shouldAutoSetText = !configuredText || (configuredText.toLowerCase() === DEFAULT_TEXT_MODEL && !!smartText);
    const shouldAutoSetImage = !configuredImage;

    const fallbackText = smartText || discoveredText[0] || configuredText || DEFAULT_TEXT_MODEL;
    const fallbackImage = discoveredImage[0] || configuredImage || DEFAULT_IMAGE_MODEL;

    const nextText = shouldAutoSetText ? fallbackText : configuredText;
    const nextImage = shouldAutoSetImage ? fallbackImage : configuredImage;

    if (nextText !== configuredText || nextImage !== configuredImage) {
      uiStore.actions.applySettings({
        defaultTextModel: nextText,
        defaultImageModel: nextImage
      });
    }

    const normalized = textareas.map((t) => normalizeTextareaModels(t));
    const changed = normalized.some((n, idx) =>
      n.textModel !== textareas[idx]?.textModel || n.imageModel !== textareas[idx]?.imageModel
    );
    if (changed) {
      textareas = normalized;
    }
  }

  function getInlineQueryImagesForURL() {
    const out = [];

    textareas.forEach((t, idx) => {
      // Keep inline image state separate from similarity-step semantics.
      if (String(t?.similarityImgId || '').trim()) return;

      const imagesForStep = Array.isArray(textareaImages[idx]) ? textareaImages[idx] : [];
      const primaryResultImage = imagesForStep.find((img) => {
        const imgId = String(img?.imgId || '').trim();
        return img?.type === 'result' && imgId.length > 0;
      });

      const imgId = String(primaryResultImage?.imgId || '').trim();
      if (!imgId) return;

      out.push({ index: idx, imgId });
    });

    return out;
  }

  function getRecentSimilarityPreview(searchTextareas = textareas) {
    const steps = Array.isArray(searchTextareas) ? searchTextareas : [];
    const similarityIndex = steps.findIndex((t) => {
      return !!t?.enabled && !!String(t?.similarityImgId || '').trim();
    });
    if (similarityIndex < 0) return null;

    const similarityImgId = String(steps[similarityIndex]?.similarityImgId || '').trim();
    const imagesForStep = Array.isArray(textareaImages[similarityIndex]) ? textareaImages[similarityIndex] : [];
    const primaryImage = imagesForStep.find((img) => img?.type === 'result') || imagesForStep[0] || null;

    const rawUrl = String(primaryImage?.url || '').trim();
    const safeUrl = rawUrl && !rawUrl.startsWith('data:') && rawUrl.length <= 2048 ? rawUrl : '';
    const fallbackImgId = String(primaryImage?.imgId || '').trim();
    const imgId = similarityImgId || fallbackImgId || null;

    if (!imgId && !safeUrl) return null;

    return {
      imgId,
      url: safeUrl || null,
      name: String(primaryImage?.name || similarityImgId || 'Similarity').trim()
    };
  }

  // `{ url, name, type: 'result', imgId }` textareaImages entry, optionally
  // spreading an existing entry's other fields first (matches the previous
  // `{ ...primary, url, name, type: 'result', imgId }` call sites). Repeated
  // 8 times identically across the similarity/inline-image hydration flows
  // below before being factored out here.
  function buildResultImageEntry(url, name, imgId, extra = null) {
    return extra ? { ...extra, url, name, type: 'result', imgId } : { url, name, type: 'result', imgId };
  }

  async function hydrateSimilarityTextareaImagesFromState() {
    const nextTextareaImages = { ...textareaImages };
    let changed = false;
    const pendingResolves = [];

    textareas.forEach((t, idx) => {
      const rawImgId = String(t?.similarityImgId || '').trim();
      if (!rawImgId) return;

      const currentImages = nextTextareaImages[idx] || [];
      const alreadyHasQueryImage = currentImages.some(
        (img) => String(img?.imgId || '').trim() === rawImgId
      );
      if (alreadyHasQueryImage) return;

      const { videoId } = parseVideoIdFromImgId(rawImgId);
      if (!videoId) return;

      nextTextareaImages[idx] = [buildResultImageEntry('', rawImgId, rawImgId)];
      changed = true;
      pendingResolves.push({ idx, rawImgId });
    });

    if (changed) {
      textareaImages = nextTextareaImages;
    }

    await Promise.allSettled(
      pendingResolves.map(async ({ idx, rawImgId }) => {
        try {
          const urls = await visioneAPI.getElementUrls(rawImgId, ['thumbnails', 'images']);

          const resolvedUrl = String(urls?.thumbnails || urls?.images || '').trim();
          if (!resolvedUrl) return;

          const activeSimilarity = String(textareas[idx]?.similarityImgId || '').trim();
          if (activeSimilarity !== rawImgId) return;

          const currentImages = Array.isArray(textareaImages[idx]) ? textareaImages[idx] : [];
          const primary = currentImages[0] || {};

          textareaImages = {
            ...textareaImages,
            [idx]: [buildResultImageEntry(resolvedUrl, String(primary?.name || rawImgId), rawImgId, primary)]
          };
        } catch {
          // Keep synthesized fallback URL when metadata lookup fails.
        }
      })
    );
  }

  async function resolveSimilarityPreviewForStep(stepIndex, rawImgId, fallbackName = 'Similarity') {
    const safeImgId = String(rawImgId || '').trim();
    if (!safeImgId) return;

    try {
      const urls = await visioneAPI.getElementUrls(safeImgId, ['thumbnails', 'images']);
      const resolvedUrl = String(urls?.thumbnails || urls?.images || '').trim();
      if (!resolvedUrl) return;

      let targetIndex = Number(stepIndex);
      if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= textareas.length) {
        targetIndex = textareas.findIndex((t) => String(t?.similarityImgId || '').trim() === safeImgId);
      }
      if (targetIndex < 0) return;

      const activeSimilarity = String(textareas[targetIndex]?.similarityImgId || '').trim();
      if (activeSimilarity !== safeImgId) {
        const relocatedIndex = textareas.findIndex((t) => String(t?.similarityImgId || '').trim() === safeImgId);
        if (relocatedIndex < 0) return;
        targetIndex = relocatedIndex;
      }

      const currentImages = Array.isArray(textareaImages[targetIndex]) ? textareaImages[targetIndex] : [];
      const primary = currentImages[0] || {};

      textareaImages = {
        ...textareaImages,
        [targetIndex]: [buildResultImageEntry(resolvedUrl, String(primary?.name || fallbackName || safeImgId), safeImgId, primary)]
      };
    } catch {
      // Keep placeholder when URL resolution fails.
    }
  }

  async function hydrateInlineTextareaImagesFromState(urlState) {
    const entries = Array.isArray(urlState?.inlineQueryImages)
      ? urlState.inlineQueryImages
      : [];
    if (entries.length === 0) return;

    const nextTextareaImages = { ...textareaImages };
    let changed = false;

    for (const entry of entries) {
      const index = Number(entry?.index);
      const rawImgId = String(entry?.imgId || '').trim();
      if (!Number.isInteger(index) || index < 0 || !rawImgId) continue;
      if (index >= textareas.length) continue;

      // Do not inject inline images into explicit similarity steps (different semantics).
      if (String(textareas[index]?.similarityImgId || '').trim()) continue;

      const currentImages = Array.isArray(nextTextareaImages[index]) ? nextTextareaImages[index] : [];
      const alreadyThere = currentImages.some(
        (img) => String(img?.imgId || '').trim() === rawImgId
      );
      if (alreadyThere) continue;

      nextTextareaImages[index] = [buildResultImageEntry('', rawImgId, rawImgId)];
      changed = true;
    }

    if (changed) textareaImages = nextTextareaImages;

    await Promise.allSettled(
      entries.map(async (entry) => {
        const index = Number(entry?.index);
        const rawImgId = String(entry?.imgId || '').trim();
        if (!Number.isInteger(index) || index < 0 || !rawImgId) return;
        if (index >= textareas.length) return;
        if (String(textareas[index]?.similarityImgId || '').trim()) return;

        try {
          const urls = await visioneAPI.getElementUrls(rawImgId, ['thumbnails', 'images']);

          const resolvedUrl = String(urls?.thumbnails || urls?.images || '').trim();
          if (!resolvedUrl) return;

          // Guard against stale async updates.
          if (String(textareas[index]?.similarityImgId || '').trim()) return;
          const currentImages = Array.isArray(textareaImages[index]) ? textareaImages[index] : [];
          if (currentImages.length === 0) return;

          const primary = currentImages[0] || {};
          textareaImages = {
            ...textareaImages,
            [index]: [buildResultImageEntry(resolvedUrl, String(primary?.name || rawImgId), rawImgId, primary)]
          };
        } catch {
          // Keep placeholder metadata if URL resolution fails.
        }
      })
    );
  }

  function scheduleURLSync(textareasOverride = null) {
    if (isRestoringFromHistory || !browser) return;

    if (urlSyncTimer) {
      clearTimeout(urlSyncTimer);
      urlSyncTimer = null;
    }

    const effectiveTextareas = Array.isArray(textareasOverride) ? textareasOverride : textareas;

    urlSyncTimer = setTimeout(() => {
      urlSyncTimer = null;
      updateURL(
        {
          textareas: effectiveTextareas,
          activeTab: get(uiStore).layoutTab,
          imageId: getSearchImageIdFromTextareas(),
          inlineQueryImages: getInlineQueryImagesForURL()
        },
        false
      );
    }, URL_SYNC_DEBOUNCE_MS);
  }

  // Memoized flat lists (recomputed only when display rows change)
  let flatDisplayList = [];
  $: flatDisplayList = displayRows?.flat?.() ?? [];
  // A display file is written whenever the order shown in the grid changes.
  $: logDisplay(displayRows);

  const registerContainer = (el) => { scrollMgr.registerContainer('View1', el); imagesContainer = el; };

  let prevLayoutTab = null;
  $: if ($uiStore.layoutTab && $uiStore.layoutTab !== prevLayoutTab) {
    const nextTab = $uiStore.layoutTab;
    scrollMgr.handleTabChange(nextTab);
    prevLayoutTab = nextTab;
  }

  let _submittedIdsSet = new Set();
  let _submittedByIdMap = new Map();
  $: _submittedIdsSet = new Set(($sessionStore.submittedImages || []).map(s => s.imgId));
  $: _submittedByIdMap = new Map(
    ($sessionStore.submittedImages || [])
      .map((item) => [String(item?.imgId || '').trim(), item])
      .filter(([imgId]) => !!imgId)
  );
  const getSubmittedIds = () => _submittedIdsSet;
  const getSubmittedLookup = () => _submittedByIdMap;

  const syncURL = (searchTextareas = null) => {
    scheduleURLSync(searchTextareas);
  };

  function getTextareasForSearch(rawTextareas = textareas) {
    const source = Array.isArray(rawTextareas) ? rawTextareas : [];
    const modelSelectionPerStepEnabled = !!get(uiStore).modelSelectionPerStepEnabled;
    const globalTextModel = getGlobalDefaultTextModel();
    const globalImageModel = getGlobalDefaultImageModel();

    return source.map((t, idx) => {
      const explicitSimilarity = String(t?.similarityImgId || '').trim();
      const baseStep = modelSelectionPerStepEnabled
        ? t
        : {
            ...t,
            textModel: globalTextModel,
            imageModel: globalImageModel
          };

      if (explicitSimilarity) return baseStep;

      const attached = Array.isArray(textareaImages[idx]) ? textareaImages[idx] : [];
      const resultImage = attached.find((img) => {
        const imgId = String(img?.imgId || '').trim();
        return img?.type === 'result' && imgId.length > 0;
      });

      if (!resultImage) return baseStep;

      const imgId = String(resultImage.imgId || '').trim();
      if (!imgId) return baseStep;

      return {
        ...baseStep,
        similarityImgId: imgId
      };
    });
  }

  // ---------------------------
  // Interaction logging (format and semantics: docs/logging/LOGGING.md)
  // ---------------------------
  // Practice actions during the guided tour are not logged. The pause itself
  // is: 'paused' is written before logging stops, 'resumed' after it restarts.
  let loggingPaused = false;
  $: {
    const active = !!$tour.active;
    if (active !== loggingPaused) {
      if (active) logEvent('other.session.logging_paused', 'paused', { kind: 'paused' });
      eventLogger.setPaused(active);
      if (!active) logEvent('other.session.logging_paused', 'resumed', { kind: 'resumed' });
      loggingPaused = active;
    }
  }

  // Side panels shown or hidden.
  let loggedPanels = null;
  $: {
    const panels = { left: !!$uiStore.isSidebarOpen, right: !!$uiStore.isSidebarRightOpen };
    if (loggedPanels && settingsHydrated) {
      for (const name of ['left', 'right']) {
        if (panels[name] !== loggedPanels[name]) {
          logEvent('other.interface.toggle_panel', name, { name, kind: panels[name] ? 'show' : 'hide', enabled: panels[name] });
        }
      }
    }
    if (settingsHydrated) loggedPanels = panels;
  }

  // Query whose results are currently in `images`; browsing events refer to it.
  let currentQueryId = '';
  $: eventLogger.setCurrentQueryId(currentQueryId);
  // request JSON -> data_file, so a cache hit references the file already written.
  const resultFileByRequest = new Map();
  // How logged keyframes get their item and frame_t (services/logging/frameRef.js).
  eventLogger.setMediaContext(() => ({
    hasVideos: runtimeProfile?.media?.hasVideos !== false,
    timeFields: visioneAPI.videoTimeReferenceFields || {},
    lookupTime: (frameId) => visioneAPI.middleTimestampCache?.get(String(frameId))?.value
  }));
  eventLogger.setDescriber((entry) => describeItem(entry));

  // Live state the guided tour checks to know when a "do it" step is done.
  let tourSearchCount = 0;
  let tourResetCount = 0;
  let tourReorderCount = 0;
  function countTourSearch(resultSet) {
    if (resultSet) tourSearchCount += 1;
  }
  $: countTourSearch(searchResultSet);
  $: tourContext = {
    searchCount: tourSearchCount,
    resultCount: images.length,
    stepCount: textareas.length,
    enabledStepCount: textareas.filter((t) => t?.enabled !== false).length,
    filledStepCount: textareas.filter((t) => String(t?.value || '').trim()).length,
    viewMode: $uiStore.viewMode,
    rfPositiveCount: rfPositive.length,
    rfNegativeCount: rfNegative.length,
    isVideoPlayerOpen,
    isVideoSummaryOpen: isVideoSummaryModalOpen,
    agentStreaming: !!qaAgentStream?.isStreaming,
    aiServicesAvailable,
    resetCount: tourResetCount,
    reorderCount: tourReorderCount,
    modalOpen:
      $searchModal.isOpen ||
      isVideoPlayerOpen ||
      isSlideshowOpen ||
      isVideoSummaryModalOpen ||
      pinnedImageModalOpen ||
      isSettingsOpen ||
      isQaAnswerModalOpen
  };

  function getLoggerContext() {
    const ui = get(uiStore);
    const username = String(ui?.dresUsername || '').trim();
    const memberId = String(ui?.dresMemberId || '').trim();
    // Task type and evaluation only exist while answers are sent to DRES.
    const challengeType = ui?.dresEnabled ? String(ui?.dresChallengeType || DEFAULT_DRES_CHALLENGE_TYPE) : '';
    return {
      user: username || memberId || 'unknown-user',
      memberId,
      challengeType,
      evaluationId: challengeType
        ? String(getSelectedDresEvaluationIdForChallenge(ui?.dresEvaluationIdByChallenge, challengeType) || '')
        : '',
      settings: {
        groupBy: ui?.viewMode,
        sort: ui?.sortMode,
        resultsPerGroup: ui?.resultsPerGroup,
        dedupeResults: !!ui?.dedupeResults,
        cacheEnabled: !!ui?.cacheEnabled,
        queryResultK: ui?.queryResultK,
        temporalWindowSeconds: ui?.temporalWindowSeconds,
        temporalCandidateK: ui?.temporalCandidateK,
        autoTranslateQueries: !!ui?.autoTranslateQueries,
        defaultTextModel: ui?.defaultTextModel,
        defaultImageModel: ui?.defaultImageModel,
        relevanceFeedbackModel: ui?.relevanceFeedbackModel,
        videoQuality: ui?.videoQuality,
        videoPlayerModalMode: ui?.videoPlayerModalMode,
        logResultsLimit,
        collection: loadedApiService.name,
        collectionUrl: visioneAPI.baseUrl
      }
    };
  }

  let logStorageLabel = '';
  let logFolderName = '';
  const formatMegabytes = (bytes) => `${(Number(bytes) / (1024 * 1024)).toFixed(bytes > 100 * 1024 * 1024 ? 0 : 1)} MB`;

  // Counts of what is still buffered in this browser (shown in Settings).
  async function refreshLogCount() {
    logUserFolder = eventLogger.getUser();
    try {
      const status = await eventLogger.getStatus();
      logCount = status.events + status.files;
      logStorageLabel = status.quota ? `${formatMegabytes(status.usage)} of ${formatMegabytes(status.quota)}` : '';
      logFolderName = await eventLogger.getSaveDirectoryName();
    } catch {
      logCount = 0;
    }
  }
  $: if (isSettingsOpen) refreshLogCount();

  // Event fields of a keyframe: item, frame_id, frame_t and, when it belongs to
  // the result set on screen, its queryId/rank and its displayId/position.
  function describeItem(imgIdOrItem) {
    const given = imgIdOrItem && typeof imgIdOrItem === 'object' ? imgIdOrItem : null;
    const imgId = String(given ? (given.imgId || '') : (imgIdOrItem || '')).trim();
    const resultItem = imgId && _imagesIdx.has(imgId) ? images[_imagesIdx.get(imgId)] : null;
    const ref = eventLogger.ref(resultItem || given || imgId) || {};
    if (!resultItem) return ref;
    const display = displayFieldsOf(imgId, 'results');
    return {
      queryId: currentQueryId || undefined,
      displayId: display.displayId,
      ...ref,
      rank: backendRankOf(resultItem) ?? undefined,
      position: display.position
    };
  }

  // Result file + system.query_result for an executed search.
  function logQueryResult({ queryId, status, elapsedMs, resultSet, request, error }) {
    if (!queryId) return;
    const fields = { queryId, elapsedMs: Number(elapsedMs) || 0 };

    if (status === 'ok' || status === 'cache') {
      const requestKey = JSON.stringify(request);
      const results = serializeResults(resultSet, logResultsLimit, eventLogger.getMediaContext());
      let dataFile = status === 'cache' ? resultFileByRequest.get(requestKey) : '';
      if (!dataFile) {
        const timestamp = Date.now();
        const query = classifyQuery(request);
        dataFile = eventLogger.logFile('results', [{
          timestamp,
          queryId,
          action: query.action,
          request,
          sortType: getResultLogSortType(),
          source: 'rankingModel',
          resultSetAvailability: 'all',
          events: dresEventsOf(request, timestamp),
          results
        }], timestamp);
        if (dataFile) resultFileByRequest.set(requestKey, dataFile);
      }
      fields.count = (findResultsArray(resultSet) || []).length;
      fields.logged = results.length;
      fields.data_file = dataFile;
      currentQueryId = queryId;
    } else if (error) {
      fields.error = String(error);
    }

    eventLogger.logSystem('system.query_result', status, fields);
  }

  // Display file + system.display whenever the order shown in the result grid changes.
  function logDisplay(rows) {
    if (!currentQueryId || !Array.isArray(rows) || rows.length === 0) return;
    writeResultsDisplay(rows);
  }

  function writeResultsDisplay(rows) {
    const settings = get(uiStore);
    const groupBy = String(resolveGroupByConfig(settings?.viewMode, runtimeProfile).mode || '');
    const sort = String(resolveSortMode(settings?.sortMode) || '');
    recordDisplay({
      view: 'results',
      rows,
      contextKey: currentQueryId,
      header: {
        queryId: currentQueryId,
        data_file: resultFileByRequest.get(currentRequestKey) || '',
        groupBy,
        sort,
        dedupe: !!settings?.dedupeResults
      },
      // query: a new result set | group_by | sort | layout: another display
      // setting changed the order (e.g. the per-group cap).
      causeOf: (previous) => (!previous ? 'query'
        : previous.groupBy !== groupBy ? 'group_by'
          : previous.sort !== sort ? 'sort' : 'layout')
    });
  }
  let currentRequestKey = '';

  function getResultLogSortType(settings = get(uiStore)) {
    const order = resolveSortMode(settings?.sortMode);
    const layout = resolveGroupByConfig(settings?.viewMode, runtimeProfile).mode;
    return `${order}/${layout}`;
  }

  const searchController = createSearchController({
    api: visioneAPI,
    recentSearches,
    toasts,
    transformSearchResults,
    tick,

    getTextareas: () => textareas,
    getSearchTextareas: getTextareasForSearch,
    setTextareas: (t) => { textareas = t; },
    getFramesPerRow: () => get(uiStore).resultsPerGroup,
    getCacheEnabled: () => get(uiStore).cacheEnabled,
    getDedupeResultsEnabled: () => get(uiStore).dedupeResults,
    getAutoTranslateEnabled: () => !!get(uiStore).autoTranslateQueries && !!String(get(uiStore).aiServicesToken || '').trim(),
    getTemporalWindowSeconds: () => Number(get(uiStore).temporalWindowSeconds) || 25200,
    getQueryResultK: () => Number(get(uiStore).queryResultK) || APP_SETTINGS_DEFAULTS.queryResultK,
    getTemporalCandidateK: () => Number(get(uiStore).temporalCandidateK) || APP_SETTINGS_DEFAULTS.temporalCandidateK,
    getSubmittedIds: getSubmittedLookup,
    getSimilarityPreview: getRecentSimilarityPreview,
    getRelevanceFeedback: () => {
      if (!rfEnabled) {
        return null;
      }

      const positiveIds = (rfPositive || []).map((r) => String(r?.imgId || '').trim()).filter(Boolean);
      const negativeIds = (rfNegative || []).map((r) => String(r?.imgId || '').trim()).filter(Boolean);

      if (positiveIds.length === 0 && negativeIds.length === 0) {
        return null;
      }

      return {
        positiveIds,
        negativeIds,
        method: rfMethod,
        model: resolveRelevanceFeedbackModel(),
        numAdditionalNegatives: negativeIds.length === 0 ? 4 : 0
      };
    },

    setSearchState: ({ loading, error, resultSet, searchTime: st }) => {
      if (loading !== undefined) searchLoading = loading;
      if (loading === false) searchTextareasSnapshot = null;
      if (error !== undefined) searchError = error;
      if (resultSet !== undefined) {
        searchResultSet = resultSet;
        if (resultSet && resultSet !== lastSearchResultSet) {
          lastSearchResultSet = resultSet;
          resetSearchScroll();
        }
        if (!resultSet) {
          lastSearchResultSet = null;
        }
      }
      if (st !== undefined) searchTime = st;
    },

    setImages: (transformed) => {
      images = transformed;
      selectedIndex = 0;
    },

    onTranslatedTextareas: ({ textareas: translatedTextareas }) => {
      const translated = Array.isArray(translatedTextareas) ? translatedTextareas : [];
      const nextHints = { ...translatedQueryHints };

      textareas = textareas.map((t, idx) => {
        const candidate = translated[idx];
        const from = String(candidate?.translatedFrom || '').trim();
        const to = String(candidate?.value || '').trim();
        const current = String(t?.value || '').trim();

        if (!from || !to || from === to) {
          return t;
        }

        nextHints[idx] = { from, to };

        if (current !== from) {
          return t;
        }

        return {
          ...t,
          value: to
        };
      });

      translatedQueryHints = normalizeTranslationHints(nextHints, textareas);
    },

    onSearchSnapshot: ({ source, textareas: queryTextareas, relevanceFeedback, resultSet, searchTime: elapsed, translation }) => {
      const hints = { ...translatedQueryHints };
      (Array.isArray(queryTextareas) ? queryTextareas : []).forEach((t, idx) => {
        const from = String(t?.translatedFrom || '').trim();
        const to = String(t?.value || '').trim();
        if (from && to && from !== to) {
          hints[idx] = { from, to };
        }
      });
      translatedQueryHints = normalizeTranslationHints(hints, textareas);
    },

    onQuerySubmit: ({ request, trigger, origin, translation, timestamp }) => {
      const queryId = eventLogger.nextQueryId();
      const query = classifyQuery(request);
      logEvent(query.action, query.value, {
        queryId,
        trigger,
        origin: query.action.endsWith('.visual_similarity_query') ? origin : undefined,
        request,
        translation,
        steps: query.steps,
        modality: query.modality,
        filters: query.filters.length ? query.filters : undefined,
        feedback: query.feedback || undefined
      }, timestamp);
      return queryId;
    },

    onQueryResult: (result) => {
      if (result.status === 'ok' || result.status === 'cache') currentRequestKey = JSON.stringify(result.request);
      logQueryResult(result);
    },

    isRestoringFromHistory: () => isRestoringFromHistory,
    syncURL
  });

  const videoController = createVideoController({
    api: visioneAPI,
    transformVideoKeyframes,
    transformSearchResults,
    tick,

    getSubmittedIds: getSubmittedLookup,
    getResultK: () => Number(get(uiStore).queryResultK) || APP_SETTINGS_DEFAULTS.queryResultK,

    setVideoState: ({ loading, error, frames, videoId, selectedImgId, contextScope, contextDay }) => {
      if (loading !== undefined) view2Loading = loading;
      if (error !== undefined) view2Error = error;
      if (frames !== undefined) view2Frames = frames;
      if (videoId !== undefined) view2VideoId = videoId;
      if (selectedImgId !== undefined) view2SelectedImgId = selectedImgId;
      if (contextScope !== undefined) view2ContextScope = contextScope || 'hour';
      if (contextDay !== undefined) view2ContextDay = contextDay || null;
    }
  });

  // Reactive O(1) lookup indexes for imgId-based operations (DRES, RF, etc.)
  let _imagesIdx = new Map();
  let _v2Idx = new Map();
  $: _imagesIdx = new Map(images.map((img, i) => [img.imgId, i]));
  $: _v2Idx = new Map((view2Frames || []).map((f, i) => [f.imgId, i]));

  // DRES submission controller
  // Frame da sottomettere: dalla griglia, dalla View2 o, per i submit dal player, dal fallback.
  function findSubmissionFrame(imgId, fallback) {
      const gIdx = _imagesIdx.get(imgId);
      if (gIdx !== undefined) return images[gIdx];
      const fIdx = _v2Idx.get(imgId);
      if (fIdx !== undefined) return view2Frames[fIdx];
      return fallback
        ? {
            title: fallback.title ?? fallback.imgId,
            videoId: resolveVideoId(fallback.imgId, fallback.videoId).videoId,
            imgId: fallback.imgId,
            url: fallback.url || "",
            submitted: true,
            submissionVerdict: fallback.submissionVerdict,
            raw: fallback.raw ?? null
          }
        : null;
  }

  const dresCtrl = createDresController({
    sessionStore,
    getRuntimeProfile: () => runtimeProfile,
    findFrame: findSubmissionFrame,
    updateVerdictInViews: (imgId, verdict) => {
      const fIdx = _v2Idx.get(imgId);
      if (fIdx !== undefined) {
        view2Frames[fIdx] = { ...view2Frames[fIdx], submissionVerdict: verdict };
        view2Frames = [...view2Frames];
      }
      const gIdx = _imagesIdx.get(imgId);
      if (gIdx !== undefined) {
        images[gIdx] = { ...images[gIdx], submissionVerdict: verdict };
        images = [...images];
      }
    },
    markSubmittedInViews: (id) => {
      const submittedRecord = getSubmittedLookup().get(String(id || '').trim()) || null;
      const patch = {
        submitted: true,
        ...(submittedRecord?.submissionVerdict ? { submissionVerdict: submittedRecord.submissionVerdict } : {})
      };
      const fIdx = _v2Idx.get(id);
      if (fIdx !== undefined) {
        view2Frames[fIdx] = { ...view2Frames[fIdx], ...patch };
        view2Frames = [...view2Frames];
      }
      const gIdx = _imagesIdx.get(id);
      if (gIdx !== undefined) {
        images[gIdx] = { ...images[gIdx], ...patch };
        images = [...images];
      }
    },
  });

  let submissionSeq = 0;
  // Answer Submission event at the moment of the gesture, then the DRES outcome.
  async function loggedSubmission(action, value, fields, send) {
    submissionSeq += 1;
    const submissionId = `s-${Date.now()}-${submissionSeq}`;
    const start = Date.now();
    logEvent(action, value, {
      submissionId,
      challengeType: getLoggerContext().challengeType || undefined,
      ...fields
    }, start);
    let response = null;
    let failure = '';
    try {
      response = await send();
      return response;
    } catch (error) {
      failure = error?.message || String(error);
      throw error;
    } finally {
      // 'not_sent': the answer never reached DRES (disabled, cancelled, no evaluation selected).
      const status = failure ? 'error' : (response?.accepted ? 'accepted' : (response?.evaluationId ? 'rejected' : 'not_sent'));
      eventLogger.logSystem('system.submission_result', status, {
        submissionId,
        verdict: response?.verdict,
        description: failure || response?.description,
        evaluationId: response?.evaluationId,
        elapsedMs: Date.now() - start
      });
    }
  }

  // Frame dello stesso video già sottomessi (stesso criterio della conferma AVS in dresController).
  function countSubmittedFramesOfSameVideo(imgId, fallback) {
    const frame = findSubmissionFrame(imgId, fallback);
    return submittedFramesOfVideo(resolveVideoId(imgId, frame?.videoId ?? fallback?.videoId).videoId).length;
  }

  const submitByImgIdRaw = (imgId, fallback, origin = 'grid') => loggedSubmission(
    'answer_submission.frame_answer',
    String(imgId || ''),
    {
      ...describeItem(fallback && typeof fallback === 'object' ? { ...fallback, imgId: String(imgId || '') } : String(imgId || '')),
      // Submitted from the player: the playback position actually submitted.
      t: Number.isFinite(Number(fallback?.raw?.currentTime)) ? Number(fallback.raw.currentTime) : undefined,
      origin,
      videoAlreadySubmitted: countSubmittedFramesOfSameVideo(imgId, fallback) || undefined
    },
    () => dresCtrl.submitByImgId(imgId, fallback)
  );
  const submitTextAnswer = (text) => loggedSubmission(
    'answer_submission.text_answer',
    String(text || ''),
    { text: String(text || '') },
    () => dresCtrl.submitTextAnswer(text)
  );

  async function handleTestDresConnection(e) {
    const result = await dresCtrl.testConnection(e);
    if (!result?.ok) return;
  }

  async function refreshDresEvaluationOptions() {
    const currentSettings = get(uiStore);
    if (!canLoadDresEvaluations(currentSettings)) {
      dresEvaluationOptions = [];
      dresEvaluationLoadKey = '';
      return;
    }

    const currentKey = computeDresEvaluationLoadKey(currentSettings);
    if (currentKey === dresEvaluationLoadKey && dresEvaluationOptions.length > 0) {
      return;
    }

    isLoadingDresEvaluationOptions = true;
    try {
      const evaluations = await dresCtrl.listEvaluations();
      const options = normalizeEvaluationOptions(evaluations);
      dresEvaluationOptions = options;
      dresEvaluationLoadKey = currentKey;

      const challengeType = String(currentSettings.dresChallengeType || DEFAULT_DRES_CHALLENGE_TYPE);
      const selectedEvaluationId = getAnySelectedDresEvaluationId(currentSettings.dresEvaluationIdByChallenge);
      const firstAvailable = String(options[0]?.id || '').trim();
      if (firstAvailable && !selectedEvaluationId) {
        uiStore.actions.setDresEvaluationId(challengeType, firstAvailable);
      }
    } catch (error) {
      dresEvaluationOptions = [];
      dresEvaluationLoadKey = '';
      console.warn('[DRES] Unable to load evaluations', error);
    } finally {
      isLoadingDresEvaluationOptions = false;
      dresEvaluationLoadAttempted = true;
    }
  }

  function scheduleDresEvaluationRefresh(delay = 500) {
    if (dresEvaluationRefreshTimer) {
      clearTimeout(dresEvaluationRefreshTimer);
      dresEvaluationRefreshTimer = null;
    }

    dresEvaluationRefreshTimer = setTimeout(() => {
      dresEvaluationRefreshTimer = null;
      refreshDresEvaluationOptions().catch(() => {});
    }, delay);
  }

  let qaAgentAsked = { question: '', at: 0 };

  async function stopQaAgent() {
    if (qaAgentStream?.isStreaming) {
      logEvent('query_submission.qa_agent.stop', qaAgentAsked.question, { durationMs: qaAgentAsked.at ? Date.now() - qaAgentAsked.at : undefined });
    }
    const requestIdToCancel = String(qaAgentRequestId || '').trim();
    if (requestIdToCancel) {
      try {
        await visioneAPI.cancelQaRequest(requestIdToCancel);
      } catch {
        // Ignore backend cancel failures and still abort local stream.
      }
    }

    if (qaAgentAbortController) {
      qaAgentAbortController.abort();
      qaAgentAbortController = null;
    }

    qaAgentRequestId = '';
    qaAgentStream = { ...qaAgentStream, isStreaming: false };
  }

  async function askQaAgent(question) {
    const value = String(question || '').trim();
    if (!value) {
      return { answer: '', sources: [] };
    }
    if (!aiServicesAvailable) {
      toasts.warning(AI_SERVICES_TOKEN_REQUIRED);
      return { answer: '', sources: [] };
    }

    if (qaAgentAbortController) {
      qaAgentAbortController.abort();
    }

    qaAgentAbortController = new AbortController();
    qaAgentRequestId = '';
    qaAgentStream = { isStreaming: true, events: [], finalAnswer: '', error: '' };
    qaAgentAsked = { question: value, at: Date.now() };
    logEvent('query_submission.qa_agent.ask', value, { text: value }, qaAgentAsked.at);

    try {
      const result = await visioneAPI.streamQaAgent({
        question: value,
        signal: qaAgentAbortController.signal,
        onRequestId: (requestId) => {
          qaAgentRequestId = String(requestId || '').trim();
        },
        onEvent: (evt) => {
          qaAgentStream = {
            ...qaAgentStream,
            events: [...qaAgentStream.events, evt].slice(-80),
            finalAnswer: evt?.type === 'answer'
              ? String(evt?.data?.content || qaAgentStream.finalAnswer || '')
              : qaAgentStream.finalAnswer,
            error: evt?.type === 'error'
              ? String(evt?.data?.detail || 'QA stream error')
              : qaAgentStream.error
          };
        }
      });

      qaAgentStream = {
        ...qaAgentStream,
        isStreaming: false,
        finalAnswer: String(result?.answer || qaAgentStream.finalAnswer || '')
      };
      qaAgentRequestId = '';

      return result;
    } catch (error) {
      const isAbort = String(error?.message || '').toLowerCase().includes('abort');
      qaAgentStream = {
        ...qaAgentStream,
        isStreaming: false,
        error: isAbort ? '' : String(error?.message || 'QA stream failed')
      };
      return { answer: '', sources: [] };
    } finally {
      qaAgentAbortController = null;
      qaAgentRequestId = '';
    }
  }

  function isQaChallengeMode() {
    return String(get(uiStore).dresChallengeType || '').trim().toUpperCase() === 'Q&A';
  }

  function openQaAnswerModal({ imgId = '', source = 'submit', title = '' } = {}) {
    qaAnswerContext = {
      imgId: String(imgId || '').trim(),
      source: String(source || 'submit').trim(),
      title: String(title || '').trim()
    };
    pauseAllPlayingVideos();
    isQaAnswerModalOpen = true;
  }

  // The Q&A prompt sits above every modal: stop any playing video (main or nested player)
  // so the user can type the answer without the clip running underneath.
  function pauseAllPlayingVideos() {
    if (typeof document === 'undefined') return;
    for (const video of document.querySelectorAll('video')) {
      if (!video.paused) video.pause();
    }
  }

  async function handleQaAnswerSubmit(event) {
    const answer = String(event?.detail?.answer || '').trim();
    await submitTextAnswer(answer);
    isQaAnswerModalOpen = false;
  }

  function submitByImgId(imgId, fallback = null, source = 'submit') {
    if (isQaChallengeMode()) {
      openQaAnswerModal({ imgId, source, title: fallback?.title || fallback?.imgId || '' });
      return Promise.resolve({ accepted: false, verdict: '', description: 'Q&A answer dialog opened' });
    }
    return submitByImgIdRaw(imgId, fallback, source === 'video-player' ? 'player' : (source === 'submit' ? 'grid' : String(source)));
  }

  // Video player controller
  const videoPlayerCtrl = createVideoPlayerController({
    getImages: () => images,
    getRuntimeProfile: () => runtimeProfile,
  });

  // Aggiorna i dataset nei controller quando cambiano
  $: searchModal.setItems(images);

  // ---------------------------
  // URL restore
  // ---------------------------
  async function restoreFromURLState(urlState) {
    let restoredTextareas = null;
    if (urlState.textareas) {
      restoredTextareas = urlState.textareas.map((t) => normalizeTextareaModels(t));
      textareas = restoredTextareas;
      queryStateRevision += 1;
    }
    await hydrateInlineTextareaImagesFromState(urlState);
    await hydrateSimilarityTextareaImagesFromState();

    if (urlState.activeTab) {
      uiStore.actions.setLayoutTab(urlState.activeTab);
    }

    await tick();

    const hasTextQuery = (urlState.textareas || []).some((t) => String(t?.value || '').trim());
    const hasImageQuery =
      (urlState.textareas || []).some((t) => String(t?.similarityImgId || '').trim()) ||
      (Array.isArray(urlState.inlineQueryImages) && urlState.inlineQueryImages.length > 0);

    if (urlState.textareas?.length > 0 && (hasTextQuery || hasImageQuery)) {
      const sourceForSearch = Array.isArray(restoredTextareas) ? restoredTextareas : textareas;
      const searchTextareas = getTextareasForSearch(sourceForSearch);
      await runSearchImmediate({ textareas: searchTextareas });
    }
  }

  onMount(() => {
    const clearInitialSidebarBootstrap = () => {
      if (!browser) return;
      const root = document.documentElement;
      root.removeAttribute('data-initial-sidebar-left-open');
      root.removeAttribute('data-initial-sidebar-right-open');
      root.removeAttribute('data-initial-dres-enabled');
      root.style.removeProperty('--initial-sidebar-left-width');
      root.style.removeProperty('--initial-sidebar-right-width');
    };

    const init = async () => {
      uiStore.actions.hydrateFromSettings();
      settingsHydrated = true;
      loadedApiService = resolveActiveApiService(get(uiStore).apiServices, get(uiStore).activeApiService, '');
      syncVisioneApiHosts(
        get(uiStore),
        resolveRuntimeProfile(activeCollectionName, get(uiStore).dresChallengeType || 'default')
      );
      // Strict startup: keep video URLs disabled until discovery resolves a profile.
      visioneAPI.setSupportsVideos(false);
      eventLogger.start(getLoggerContext());
      logEvent('other.session.session_start', window.location.search, {
        challengeType: getLoggerContext().challengeType,
        evaluationId: getLoggerContext().evaluationId
      });
      uiStore.actions.setLayoutTab('View1'); // refresh sempre View1
      await tick();
      clearInitialSidebarBootstrap();

      // Load /discovery before any initial search so runtime profile is stable.
      try {
        const data = await visioneAPI.discovery();
        lastDiscoveryPayload = data;

        const discoveredModels = extractAvailableModelsFromDiscovery(data);
        if (discoveredModels.length > 0) {
          availableModels = discoveredModels;
          alignModelDefaultsFromDiscovery();
        }

        const discoveredCollection = extractDiscoveryCollectionName(data, activeCollectionName);
        if (discoveredCollection) {
          activeCollectionName = discoveredCollection;
        }

        const profileForMetadata = resolveRuntimeProfile(
          discoveredCollection,
          get(uiStore).dresChallengeType || 'default'
        );
        visioneAPI.setSupportsVideos(profileForMetadata?.media?.hasVideos !== false);
        // Not calling configureSearchMetadataFromDiscovery(data, profileForMetadata)
        // here: the `$: if (lastDiscoveryPayload) { ... }` block below already does
        // it, and will run with `runtimeProfile` recomputed from the
        // `activeCollectionName` assignment just above (same effective profile as
        // `profileForMetadata`) once Svelte flushes reactivity — calling it here too
        // was redundant, doing the same metadata-config work twice on every startup.
      } catch {
        // Keep strict startup behavior when discovery is unavailable.
      }

      const urlState = deserializeFromURL();
      if (Object.keys(urlState).length > 0) {
        isRestoringFromHistory = true;
        eventLogger.setNextQueryCause({ trigger: 'other.session.session_start' });
        await restoreFromURLState(urlState);
        isRestoringFromHistory = false;
      }

      refreshDresEvaluationOptions().catch(() => {});
    };

    const handlePopState = async () => {
      isRestoringFromHistory = true;
      const urlState = deserializeFromURL();
      // The browser does not tell back from forward.
      logEvent('traversing.session_history.history_navigation', window.location.search, { direction: 'unknown' });
      eventLogger.setNextQueryCause({ trigger: 'traversing.session_history.history_navigation' });
      await restoreFromURLState(urlState);
      isRestoringFromHistory = false;
    };

    // Whether VISIONE can be seen: the tab is hidden (another tab, window
    // minimized, screen locked) or shown again, with how long it was hidden.
    // Window focus is not logged: it also changes with DevTools, the address
    // bar or the submit confirmation while the page stays in view.
    let hiddenAt = document.hidden ? Date.now() : null;
    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        logEvent('other.session.page_visibility', 'hidden');
      } else {
        const awayMs = hiddenAt === null ? undefined : Date.now() - hiddenAt;
        hiddenAt = null;
        logEvent('other.session.page_visibility', 'visible', { awayMs });
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    init();
    window.addEventListener('popstate', handlePopState);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('popstate', handlePopState);
    };
  });

  onDestroy(() => {
    if (urlSyncTimer) {
      clearTimeout(urlSyncTimer);
      urlSyncTimer = null;
    }
    if (dresEvaluationRefreshTimer) {
      clearTimeout(dresEvaluationRefreshTimer);
      dresEvaluationRefreshTimer = null;
    }
    scrollMgr.destroy();
  });

  // ---------------------------
  // Handler UI minimi
  // ---------------------------
  function handleRemovePositive(e) {
    const { imgId, index } = e.detail || {};
    const item = imgId
      ? $sessionStore.rfPositive.find(r => r.imgId === imgId)
      : $sessionStore.rfPositive.find(r => r.index === index);

    if (!item?.imgId) return;
    logFeedbackLabel('positive', item.imgId, 'feedback_list');
    sessionStore.actions.toggleRFPositive({ imgId: item.imgId, imgObj: item });
  }

  function handleRemoveNegative(e) {
    const { imgId, index } = e.detail || {};
    const item = imgId
      ? $sessionStore.rfNegative.find(r => r.imgId === imgId)
      : $sessionStore.rfNegative.find(r => r.index === index);

    if (!item?.imgId) return;
    logFeedbackLabel('negative', item.imgId, 'feedback_list');
    sessionStore.actions.toggleRFNegative({ imgId: item.imgId, imgObj: item });
  }

  function handleUpdateImages(e) {
    const { index, images } = e.detail || {};
    textareaImages = { ...textareaImages, [index]: images };
  }

  function handleReplaceSimilarityImage(e) {
    const { index, imgId, url, name } = e.detail || {};
    if (typeof index !== 'number' || index < 0 || index >= textareas.length) return;

    const defaultTextModel = getGlobalDefaultTextModel();
    const defaultImageModel = getGlobalDefaultImageModel();

    textareas = textareas.map((t, idx) => {
      if (idx !== index) return t;
      return {
        ...t,
        enabled: true,
        textModel: String(t?.textModel || t?.model || '').trim() || defaultTextModel,
        imageModel: String(t?.imageModel || t?.model || '').trim() || defaultImageModel,
        similarityImgId: String(imgId || t?.similarityImgId || '').trim()
      };
    });

    textareaImages = {
      ...textareaImages,
      [index]: [buildResultImageEntry(url, name || String(imgId || `Similarity ${index + 1}`), imgId || null)]
    };

    setTimeout(() => triggerSearchFromQueryChange({ trigger: 'formulation.image_input.drag_to_step' }), 0);
  }

  function handleCloseSimilarityStep(e) {
    const { index } = e.detail || {};
    if (typeof index !== 'number' || index < 0 || index >= textareas.length) return;

    const shouldSearchFrom = (steps) => {
      const searchTextareas = getTextareasForSearch(steps);
      return searchTextareas.some((t) => {
        if (!t?.enabled) return false;
        const text = String(t?.value || '').trim();
        const simId = String(t?.similarityImgId || '').trim();
        return text.length > 0 || simId.length > 0;
      });
    };

    const hasText = String(textareas[index]?.value || '').trim().length > 0;

    if (!hasText) {
      const result = _removeTextarea(textareas, index, textareaImages);
      textareas = restoreSimilarityDisabledSteps(result.textareas);
      textareaImages = result.textareaImages;
      if (shouldSearchFrom(textareas)) {
        setTimeout(() => triggerSearchFromQueryChange({ trigger: 'formulation.image_input.remove_image' }), 0);
      }
      return;
    }

    const nextTextareas = textareas.map((t, idx) => {
      if (idx !== index) return t;
      return {
        ...t,
        similarityImgId: '',
        enabled: true,
        _disabledBySimilarity: false,
        _wasEnabledBeforeSimilarity: false
      };
    });

    textareas = restoreSimilarityDisabledSteps(nextTextareas);

    if (shouldSearchFrom(textareas)) {
      setTimeout(() => triggerSearchFromQueryChange({ trigger: 'formulation.image_input.remove_image' }), 0);
    }
  }

  function handleUpdateURLRequest() {
    scheduleURLSync();
  }

  $: if (lastDiscoveryPayload) {
    configureSearchMetadataFromDiscovery(lastDiscoveryPayload, runtimeProfile);
  }

  function configureSearchMetadataFromDiscovery(data, profile = runtimeProfile) {
    const config = computeSearchMetadataConfig(data, profile, activeCollectionName);

    // Same set drives which typed shortcuts (y:, hr:, music:, ...) VisioneAPI accepts
    // as structured filters vs. plain free-text search — see #isKnownMetadataField.
    visioneAPI.knownMetadataFields = config.knownMetadataFields;
    visioneAPI.itemIdField = config.itemIdField;
    // Dataset-declared field used to fetch "all frames in this video/group"
    // (see VisioneAPI#getVideoKeyframes).
    visioneAPI.videoGroupField = config.videoGroupField;
    // Dataset-declared mapping used to seek a video to its exact start second
    // (see src/lib/videoTimeReference.js) — empty for a dataset that doesn't
    // declare it (e.g. LSC).
    visioneAPI.videoTimeReferenceFields = config.videoTimeReferenceFields;
    visioneAPI.defaultMetadataToRetrieve = config.defaultMetadataToRetrieve;
  }

  // Another dataset means other queries: the page reloads on the new service,
  // without the URL state, so discovery, profile, models and caches start again.
  async function switchApiService(name) {
    const target = resolveActiveApiService(get(uiStore).apiServices, name, VISIONE_SERVICES_URL);
    if (target.name === loadedApiService.name) return;
    if (!window.confirm(`Switch to the "${target.name}" collection?\nVISIONE reloads: the current query and results are cleared.`)) return;
    logEvent('other.session.change_collection', target.name, { from: loadedApiService.name, url: target.url });
    try {
      await eventLogger.flush();
    } catch {
      // The event stays queued in memory and is lost with the page; switching matters more.
    }
    uiStore.actions.selectApiService(target.isDefault ? '' : target.name);
    window.location.assign(window.location.pathname);
  }

  function applySettings(e) {
    const previousDresKey = computeDresEvaluationLoadKey(get(uiStore));
    const previousSettings = get(uiStore);
    uiStore.actions.applySettings(e.detail);
    const detail = e?.detail || {};
    const nextDresKey = computeDresEvaluationLoadKey({ ...get(uiStore), ...detail });
    if (nextDresKey !== previousDresKey && nextDresKey !== dresEvaluationLoadKey) {
      dresEvaluationOptions = [];
      dresEvaluationLoadKey = '';
      scheduleDresEvaluationRefresh();
    }

    // Log only what actually changed (the modal saves on every keystroke).
    // Secrets are never written to the log.
    const nextState = get(uiStore);
    const changes = {};
    for (const key of Object.keys(e?.detail || {})) {
      if (/password|token/i.test(key)) continue;
      const before = previousSettings?.[key];
      const after = nextState?.[key];
      if (JSON.stringify(before) !== JSON.stringify(after)) changes[key] = after;
    }
    if (Object.keys(changes).length > 0) {
      logEvent('other.configuration.change_settings', Object.keys(changes).join(','), { changes });
      eventLogger.setContext(getLoggerContext());
    }
  }

  function adjustImageModalScale(delta = 0) {
    const step = Number(delta) || 0;
    if (!step) return;
    const current = Number(get(uiStore).imageModalScale) || 500;
    uiStore.actions.applySettings({ imageModalScale: Math.max(80, Math.round(current + step)) });
  }

  function adjustSlideshowModalScale(delta = 0) {
    const step = Number(delta) || 0;
    if (!step) return;
    const current = Number(get(uiStore).slideshowModalScale) || 500;
    uiStore.actions.applySettings({ slideshowModalScale: Math.max(80, Math.round(current + step)) });
  }

  function logKeyframeSize(view, from, to) {
    const leaf = `browsing.inter_video.inspection.close_up.${to > from ? 'enlarge' : 'shrink'}_keyframes`;
    logEvent(leaf, String(to), { view, from, to });
  }

  function adjustKeyframeSize(delta = 0) {
    const step = Number(delta) || 0;
    if (!step) return false;
    const current = Number(get(uiStore).keyframeSize) || 170;
    const next = current + step;
    const safe = Math.min(400, Math.max(80, Number(next) || 170));
    if (safe === current) return false;
    logKeyframeSize('results', current, safe);
    uiStore.actions.setKeyframeSize(safe);
    return true;
  }

  function adjustContextKeyframeSize(delta = 0) {
    const step = Number(delta) || 0;
    if (!step) return false;
    const current = Number(get(uiStore).contextKeyframeSize) || 170;
    const next = current + step;
    const safe = Math.min(400, Math.max(80, Number(next) || 170));
    if (safe === current) return false;
    logKeyframeSize('summary', current, safe);
    uiStore.actions.setContextKeyframeSize(safe);
    return true;
  }

  function adjustActiveImageViewScale(delta = 0) {
    const step = Number(delta) || 0;
    if (!step) return false;

    // Modals grow in bigger steps than the result thumbnails.
    const modalStep = Math.sign(step) * MODAL_SIZE_STEP;
    if (isSlideshowOpen || isVideoPlayerActive) {
      adjustSlideshowModalScale(modalStep);
      return true;
    }

    if (isVideoSummaryModalOpen) {
      return adjustContextKeyframeSize(step);
    }

    if ($searchModal.isOpen || pinnedImageModalOpen) {
      adjustImageModalScale(modalStep);
      return true;
    }

    return adjustKeyframeSize(step);
  }

  function handleChangeChallengeType(e) {
    const nextType = String(e?.detail?.type || DEFAULT_DRES_CHALLENGE_TYPE);
    const previousType = String(get(uiStore).dresChallengeType || DEFAULT_DRES_CHALLENGE_TYPE);
    uiStore.actions.setDresChallengeType(nextType);
    refreshDresEvaluationOptions().catch(() => {});
    logEvent('other.configuration.change_challenge', nextType, { from: previousType, to: nextType });
    eventLogger.setContext(getLoggerContext());
  }

  function handleSetEvaluationId(e) {
    const challengeType = String(e?.detail?.challengeType || get(uiStore).dresChallengeType || DEFAULT_DRES_CHALLENGE_TYPE);
    const evaluationId = String(e?.detail?.evaluationId || '').trim();
    if (!evaluationId) return;

    uiStore.actions.setDresEvaluationId(challengeType, evaluationId);
    logEvent('other.configuration.select_evaluation', evaluationId, {
      evaluationId,
      name: String(dresEvaluationOptions.find((o) => String(o?.id || '') === evaluationId)?.name || '')
    });
    eventLogger.setContext(getLoggerContext());
  }

  function handleToggleAutoTranslate() {
    if (!aiServicesAvailable) {
      toasts.warning(AI_SERVICES_TOKEN_REQUIRED);
      return;
    }
    const current = !!get(uiStore).autoTranslateQueries;
    const next = !current;
    uiStore.actions.setAutoTranslateQueries(next);

    toasts.info(next ? 'Auto-translate enabled.' : 'Auto-translate disabled.');

    logEvent('formulation.text_input.toggle_auto_translate', String(next), { enabled: next });
  }

  function describeSave(result) {
    const parts = [`${result.segments} session segment${result.segments === 1 ? '' : 's'}`, `${result.files} files`];
    return `Logs saved to folder "${result.folder}" (${parts.join(', ')}).`;
  }

  // Move the buffered logs to disk. `interactive` may ask for the folder.
  async function saveLogsToDisk({ interactive = false, forcePick = false, quiet = false } = {}) {
    const result = await eventLogger.saveToDisk({ interactive, forcePick });
    if (result.status === 'saved') toasts.success(describeSave(result));
    else if (result.status === 'error') toasts.error(`Saving logs failed: ${result.error}. They are kept in the browser.`);
    else if (!quiet && result.status === 'empty') toasts.info('No new logs to save.');
    else if (!quiet && result.status === 'no-folder') toasts.info('No log folder selected. Logs are kept in the browser.');
    return result;
  }

  // "Save logs" in Settings: folder when the browser supports it, otherwise one bundle file.
  async function handleExportLogs(e) {
    isExportingLogs = true;
    try {
      if (eventLogger.supportsDirectoryAccess()) {
        const result = await saveLogsToDisk({ interactive: true, forcePick: !!e?.detail?.changeFolder });
        logEvent('other.interface.manage_logs', e?.detail?.changeFolder ? 'change_folder' : 'save', { kind: e?.detail?.changeFolder ? 'change_folder' : 'save', count: result.files });
      } else {
        const bundle = await eventLogger.exportBundle();
        const fileCount = Object.keys(bundle?.files || {}).length;
        if (!fileCount) {
          toasts.info('No logs to export.');
          return;
        }
        const blob = new Blob([JSON.stringify(bundle)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `visione_logs_${eventLogger.getUser()}_${Date.now()}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        logEvent('other.interface.manage_logs', 'export', { kind: 'export', count: fileCount });
        toasts.warning(`This browser cannot write to a folder: downloaded one bundle with ${fileCount} files. Expand it with docs/logging/tools/unpack-bundle.mjs. Logs stay in the browser until you delete them.`);
      }
    } catch (error) {
      toasts.error(`Log export failed: ${error?.message || String(error)}`);
    } finally {
      isExportingLogs = false;
      await refreshLogCount();
    }
  }

  async function handleDeleteLogs() {
    if (logCount <= 0) {
      toasts.info('No buffered logs to delete.');
      return;
    }

    const firstConfirm = window.confirm(
      `Delete the ${logCount} log records still buffered in this browser? Files already saved to disk are not touched. This cannot be undone.`
    );
    if (!firstConfirm) return;

    const safetyCode = `DELETE-${logCount}`;
    const typed = window.prompt(
      `Safe mode: type ${safetyCode} to confirm permanent deletion.`
    );
    if (typed !== safetyCode) {
      toasts.warning('Deletion cancelled: safety code mismatch.');
      return;
    }

    isDeletingLogs = true;
    try {
      await eventLogger.deleteBuffered();
      resultFileByRequest.clear();
      logEvent('other.interface.manage_logs', 'delete', { kind: 'delete', count: logCount });
      await refreshLogCount();
      toasts.success('Buffered logs deleted.');
    } catch (error) {
      toasts.error(`Log deletion failed: ${error?.message || String(error)}`);
    } finally {
      isDeletingLogs = false;
    }
  }

  // ---------------------------
  // Video player helpers
  // ---------------------------
  function normalizeVideoId(value) {
    return String(value || '');
  }

  function extractVideoIdFromImageId(imgId) {
    return parseVideoIdFromImgId(imgId).videoId;
  }

  function getEpochSecondsFromItem(item) {
    return resolveEpochSeconds(item, runtimeProfile);
  }

  function buildDayGroupKeyForItem(item) {
    const metadata = getRawMetadata(item);
    const year = toIntOrNull(metadata?.year ?? item?.raw?.year ?? item?.year);
    const month = toIntOrNull(metadata?.month ?? item?.raw?.month ?? item?.month);
    const day = toIntOrNull(metadata?.day ?? item?.raw?.day ?? item?.day);

    if (
      Number.isFinite(year) && year >= 0
      && Number.isFinite(month) && month >= 1 && month <= 12
      && Number.isFinite(day) && day >= 1 && day <= 31
    ) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }

    const epochSeconds = getEpochSecondsFromItem(item);
    if (epochSeconds == null) return '';
    const date = new Date(epochSeconds * 1000);
    return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  }

  function buildHourGroupKeyForItem(item, fallbackVideoId = '') {
    return resolveHourGroupKey(item, runtimeProfile, fallbackVideoId);
  }

  function buildSlideshowTitle(item, videoId) {
    const fallback = String(videoId || '').trim();
    const activeGroupBy = resolveGroupByConfig($uiStore.viewMode, runtimeProfile);
    const kind = String(activeGroupBy?.kind || '').trim().toLowerCase();

    if (kind === 'date') {
      const dayKey = buildDayGroupKeyForItem(item);
      const label = dayKey ? formatGroupDateLabel(dayKey, item, runtimeProfile, $uiStore.showLocalTimeInTitles) : '';
      return label || fallback;
    }

    if (isVideoLikeGroupBy(activeGroupBy)) {
      const hourKey = buildHourGroupKeyForItem(item, fallback);
      const label = hourKey ? formatGroupHourLabel(hourKey, item, runtimeProfile, $uiStore.showLocalTimeInTitles) : '';
      return label || fallback;
    }

    return fallback;
  }

  function useSlideshowModal() {
    const hasCollectionVideos = runtimeProfile?.media?.hasVideos !== false;
    if (!hasCollectionVideos) return true;

    const overrideMode = String($uiStore.videoPlayerModalMode || 'profile').trim().toLowerCase();
    if (overrideMode === 'slideshow') return true;
    if (overrideMode === 'video') return false;

    const mode = String(runtimeProfile?.videoPlayer?.modal || 'video').trim().toLowerCase();
    return mode === 'slideshow';
  }

  let playerOpenedAt = 0;
  let pendingViewerOrigin = '';
  let pendingSummaryOrigin = '';
  const summaryScopeLabel = (scope) => (String(scope || '').toLowerCase() === 'day'
    ? 'day'
    : (runtimeProfile?.media?.hasVideos === false ? 'hour' : 'video'));

  // Close events are logged from the open/closed state itself, because a
  // viewer can be closed in several ways (button, Esc, another viewer, reset).
  function createOpenWatcher(onClose) {
    let openedAt = 0;
    let context = null;
    return (isOpen, currentContext) => {
      if (isOpen) {
        if (!openedAt) openedAt = Date.now();
        context = currentContext;
      } else if (openedAt) {
        onClose(context, Date.now() - openedAt);
        openedAt = 0;
        context = null;
      }
    };
  }
  // item/frame_id/frame_t of a keyframe, with the metadata of the result item when it is one.
  function refOf(imgId) {
    const id = String(imgId || '').trim();
    return eventLogger.ref(_imagesIdx.has(id) ? images[_imagesIdx.get(id)] : id) || {};
  }

  const watchImageViewer = createOpenWatcher((imgId, durationMs) => {
    logEvent('browsing.inter_video.inspection.image_viewer.close', String(imgId || ''), { ...refOf(imgId), durationMs });
  });
  const watchVideoPlayer = createOpenWatcher((videoId, durationMs) => {
    logEvent('browsing.intra_video.video_player.close', String(videoId || ''), { ...eventLogger.sequenceRef(videoId), viewer: 'video', durationMs });
  });
  const watchSlideshow = createOpenWatcher((videoId, durationMs) => {
    logEvent('browsing.intra_video.video_player.close', String(videoId || ''), { ...eventLogger.sequenceRef(videoId), viewer: 'slideshow', durationMs });
  });
  const watchVideoSummary = createOpenWatcher((ctx, durationMs) => {
    logEvent('browsing.intra_video.summary_inspection.close', String(ctx?.videoId || ''), {
      ...eventLogger.sequenceRef(ctx?.videoId), scope: summaryScopeLabel(ctx?.scope), durationMs
    });
  });
  $: watchImageViewer($searchModal.isOpen, $searchModal.selected?.imgId);
  $: watchVideoPlayer(isVideoPlayerOpen, videoPlayer?.videoId);
  $: watchSlideshow(isSlideshowOpen, slideshowPlayer?.videoId);
  $: watchVideoSummary(isVideoSummaryModalOpen, activeVideoSummaryContext);

  async function openVideoPlayerBy(imgId, videoId, startAt, item = null, options = {}) {
    const normalizedVideoId = normalizeVideoId(videoId || extractVideoIdFromImageId(imgId));
    const normalizedImgId = String(imgId || '');
    const sourceItem = item && typeof item === 'object' ? item : { imgId: normalizedImgId, videoId: normalizedVideoId };
    const shouldUseSlideshow = useSlideshowModal();
    const shouldKeepVideoSummaryOpen = options?.closeVideoSummary === false;

    // Opening a video from the context view replaces the parked one.
    videoPlayerParked = false;
    // Callers outside the summary close it; callers inside it keep it open and the
    // player is stacked above it (dialog layer), preserving the summary's scroll state.
    if (isVideoSummaryModalOpen && !shouldKeepVideoSummaryOpen) {
      isVideoSummaryModalOpen = false;
      await tick();
    }

    if (shouldUseSlideshow) {
      slideshowPlayer = {
        videoId: normalizedVideoId,
        selectedImgId: normalizedImgId,
        title: buildSlideshowTitle(sourceItem, normalizedVideoId),
        contextItem: sourceItem,
        highlightedKeyframes: videoPlayerCtrl.getHighlightedKeyframesForVideo(normalizedVideoId)
      };
      isSlideshowOpen = true;
      playerOpenedAt = Date.now();
      logEvent('browsing.intra_video.video_player.open', normalizedVideoId, {
        ...describeItem({ ...sourceItem, imgId: normalizedImgId }), ...eventLogger.sequenceRef(normalizedVideoId), viewer: 'slideshow'
      });
      return;
    }

    try {
      videoPlayer = await videoPlayerCtrl.buildPlayerData(imgId, videoId, startAt);
    } catch (error) {
      console.error('Failed to open video player', error);
      toasts.error(`Could not load video: ${error?.message || String(error)}`);
      return;
    }
    isVideoPlayerOpen = true;
    playerOpenedAt = Date.now();
    // frame_t: the keyframe the player was opened from; t: where playback actually starts (e.g. its shot start).
    const playbackStart = Number(videoPlayer?.startTime ?? startAt);
    logEvent('browsing.intra_video.video_player.open', normalizedVideoId, {
      ...describeItem({ ...sourceItem, imgId: normalizedImgId }),
      ...eventLogger.sequenceRef(normalizedVideoId),
      t: Number.isFinite(playbackStart) ? Math.round(playbackStart * 1000) / 1000 : 0,
      viewer: 'video'
    });
  }

  // Maps the actions emitted by VideoPlayerModal to the Video Player leaves.
  function logPlayerAction(d) {
    const videoId = String(videoPlayer?.videoId || '');
    const video = eventLogger.sequenceRef(videoId);
    const action = String(d.action || '');
    const t = toPlaybackSeconds(d.currentTime) ?? 0;
    const base = 'browsing.intra_video.video_player';
    if (action === 'play' || action === 'pause') {
      logEvent(`${base}.${action}`, videoId, { ...video, t });
    } else if (action.startsWith('seek')) {
      const via = { seekTimeline: 'timeline', seekKeyframe: 'keyframe', seekWheel: 'wheel', seekStart: 'start', seekDrag: 'drag' }[action] || 'key';
      // A seek to a keyframe of the strip also names that keyframe.
      const keyframe = d.imgId ? refOf(d.imgId) : {};
      // The keyframes of the strip carry their own time: the target of the seek.
      const frameT = keyframe.frame_t ?? (action === 'seekKeyframe' ? toPlaybackSeconds(d.targetTime) : undefined);
      logEvent(`${base}.seek`, videoId, { ...video, frame_id: keyframe.frame_id, frame_t: frameT, from_t: t, t: toPlaybackSeconds(d.targetTime) ?? t, via });
    } else if (action === 'speedChange') {
      logEvent(`${base}.change_speed`, String(d.playbackRate ?? ''), { ...video, to: Number(d.playbackRate) });
    } else if (action === 'mute' || action === 'unmute') {
      logEvent(`${base}.change_volume`, action === 'mute' ? 'muted' : 'unmuted', { ...video, to: action === 'mute' ? 'muted' : 'unmuted' });
    } else if (action === 'frameStep') {
      // A held key or button repeats quickly: one event per burst.
      burst('frameStep', { from: t, direction: d.direction < 0 ? 'previous' : 'next' }, { to: toPlaybackSeconds(d.targetTime) ?? t }, (b) => {
        logEvent(`${base}.frame_step`, videoId, { ...video, from_t: b.from, t: b.to, count: b.count, direction: b.direction }, b.startedAt);
      });
    } else if (action === 'volume') {
      // Dragging the slider fires continuously: one event when it settles.
      burst('volume', { from: Number(d.previousVolume) }, { to: Number(d.volume) }, (b) => {
        logEvent(`${base}.change_volume`, String(b.to), { ...video, from: b.from, to: b.to }, b.startedAt);
      });
    }
  }

  // Playback position in seconds, rounded to the millisecond.
  function toPlaybackSeconds(value) {
    if (value === null || value === undefined || value === '') return undefined;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : undefined;
  }

  // Collapses a rapid series of the same action into one log event: `first`
  // is kept from the first call, `last` from the latest, and `flush` runs
  // 400 ms after the series stops.
  const bursts = new Map();
  function burst(key, first, last, flush) {
    const current = bursts.get(key);
    if (current) clearTimeout(current.timer);
    const state = current
      ? { ...current.state, ...last, count: current.state.count + 1 }
      : { ...first, ...last, count: 1, startedAt: Date.now() };
    const timer = setTimeout(() => { bursts.delete(key); flush(state); }, 400);
    bursts.set(key, { state, timer });
  }

  // Maps the actions emitted by SlideshowModal to the Slideshow leaves.
  function logSlideshowAction(d) {
    const videoId = String(slideshowPlayer?.videoId || '');
    const sequence = eventLogger.sequenceRef(videoId);
    const imgId = String(d.imgId || '');
    const shown = { ...refOf(imgId), ...sequence };
    const action = String(d.action || '');
    const base = 'browsing.intra_video.slideshow';
    // 1-based position of the keyframe in the slideshow.
    const index = Number.isFinite(Number(d.currentIndex)) ? Number(d.currentIndex) + 1 : undefined;
    if (action === 'play' || action === 'pause') {
      logEvent(`${base}.autoplay`, action === 'play' ? 'on' : 'off', { ...sequence, kind: action === 'play' ? 'on' : 'off', enabled: action === 'play' });
    } else if (action === 'speedChange') {
      logEvent(`${base}.autoplay`, String(d.intervalMs ?? ''), { ...sequence, kind: 'delay', to: Number(d.intervalMs) });
    } else if (action === 'seekKeyframe' || action === 'seek' || (action === 'seekTimeline' && !d.offset)) {
      logEvent(`${base}.jump`, imgId, { ...shown, to: index, via: action === 'seekKeyframe' ? 'keyframe' : 'timeline' });
    } else {
      // prev / next / autoplay / timeline arrow keys / image viewer arrows
      const via = { prev: 'button', next: 'button', autoplay: 'autoplay', seekTimeline: 'timeline', imageModalNavigate: 'image_viewer' }[action] || 'button';
      logEvent(`${base}.step`, imgId, { ...shown, to: index, direction: Number(d.offset) < 0 ? 'previous' : 'next', via });
    }
  }

  function handleSubmitFrameFromPlayer(e) {
    const { imgId, videoId, dataUrl, currentTime } = e.detail || {};
    submitByImgId(imgId, {
      imgId,
      videoId,
      url: dataUrl || "",
      title: imgId,
      raw: { source: "video-modal", currentTime }
    }, 'video-player');
  }

  // ---------------------------
  // Modal navigation
  // ---------------------------
  function openModal(index) {
    const item = images[index];
    if (item) {
      const alreadyShown = $searchModal.isOpen && String($searchModal.selected?.imgId || '') === String(item?.imgId || '');
      searchModal.open(item);
      lastViewedSearchIndex = index;
      if (!alreadyShown) {
        logEvent('browsing.inter_video.inspection.image_viewer.open', String(item?.imgId || ''), {
          ...describeItem(item), origin: pendingViewerOrigin || 'grid'
        });
      }
      pendingViewerOrigin = '';
      tick().then(() => ui.scrollToImage(imagesContainer, index));
    }
  }

  const closeModal = () => {
    searchModal.close({ keepSelection: true });
  };

  // Primo frame del gruppo (video, dive site, ...) precedente/successivo, in ordine di
  // visualizzazione. Le righe di displayRows portano la chiave del gruppo in
  // __visioneGroupKey; un gruppo può occupare più righe consecutive. Ai bordi non
  // fa il giro: resta sul gruppo corrente (restituisce -1).
  function getFirstOfAdjacentGroup(currentIndex, direction) {
    const rows = Array.isArray(displayRows) ? displayRows : [];
    const groupKeyOf = (rowIdx) => String(rows[rowIdx]?.__visioneGroupKey ?? `row-${rowIdx}`);
    const currentRow = rows.findIndex((row) => row.some((item) => item.index === currentIndex));
    if (currentRow < 0) return rows[0]?.[0]?.index ?? -1;

    const currentKey = groupKeyOf(currentRow);
    let r = currentRow;
    // Esce dal video corrente
    while (r >= 0 && r < rows.length && groupKeyOf(r) === currentKey) r += direction;
    if (r < 0 || r >= rows.length) return -1;
    // Andando indietro, risale alla prima riga di quel video
    if (direction < 0) {
      const targetKey = groupKeyOf(r);
      while (r > 0 && groupKeyOf(r - 1) === targetKey) r -= 1;
    }
    return rows[r]?.[0]?.index ?? -1;
  }

  // Frecce su/giù (toFirstOfRow): in by rank si comportano come sinistra/destra;
  // by video e nei raggruppamenti per metadato (es. MVK by dive site / dive session)
  // vanno al gruppo precedente/successivo; by date alla riga precedente/successiva.
  // Restituisce l'etichetta per il feedback.
  function navigateImage(offset, toFirstOfRow = false) {
    const currentIndex = $searchModal.selected?.index ?? lastViewedSearchIndex ?? -1;
    let targetIndex = -1;
    let feedback = offset < 0 ? 'Previous frame' : 'Next frame';
    let moveBy = 'frame';

    const activeGroupBy = resolveGroupByConfig($uiStore.viewMode, runtimeProfile);
    const groupKind = String(activeGroupBy?.kind || '').trim().toLowerCase();
    if (toFirstOfRow && groupKind === 'rank') {
      toFirstOfRow = false;
    }

    if (toFirstOfRow && (isVideoLikeGroupBy(activeGroupBy) || groupKind === 'metadata')) {
      // "video" by video; per i metadati il nome del campo (dive_site -> "dive site")
      const unit = isVideoLikeGroupBy(activeGroupBy)
        ? 'video'
        : (String(activeGroupBy?.metadata || '').replace(/_/g, ' ').trim() || 'group');
      feedback = offset < 0 ? `Previous ${unit}` : `Next ${unit}`;
      moveBy = 'group';
      targetIndex = getFirstOfAdjacentGroup(currentIndex, offset < 0 ? -1 : 1);
      if (targetIndex < 0) return offset < 0 ? `First ${unit}` : `Last ${unit}`;
    } else if (toFirstOfRow) {
      feedback = offset < 0 ? 'Row up' : 'Row down';
      moveBy = 'row';
      targetIndex = getFirstOfNextRow(Math.max(0, currentIndex), offset);
    } else {
      // Navigate in display order (respects byvideo/bydate grouping)
      const list = flatDisplayList;
      if (!list || list.length === 0) return;
      const curPos = list.findIndex(item => item.index === currentIndex);
      const nextPos = curPos < 0
        ? 0
        : (curPos + offset + list.length) % list.length;
      targetIndex = list[nextPos]?.index ?? 0;
    }

    if (targetIndex >= 0 && targetIndex < images.length) {
      const targetItem = images[targetIndex];
      searchModal.select(targetItem);
      lastViewedSearchIndex = targetIndex;
      // With the viewer closed the arrow keys only move the selection in the grid.
      const leaf = $searchModal.isOpen
        ? 'browsing.inter_video.inspection.image_viewer.navigate'
        : 'browsing.inter_video.inspection.move_selection';
      logEvent(leaf, String(targetItem?.imgId || ''), {
        ...describeItem(targetItem),
        // frame_id of the keyframe shown before.
        from: $searchModal.isOpen ? String(images[currentIndex]?.imgId || '') : undefined,
        direction: offset < 0 ? 'previous' : 'next',
        moveBy
      });
      tick().then(() => ui.scrollToImage(imagesContainer, targetIndex));
    }
    return feedback;
  }

  // Cambio di raggruppamento/ordinamento scelto dall'utente (toolbar), con il relativo evento di log.
  function changeViewMode(mode) {
    const from = get(uiStore).viewMode;
    uiStore.actions.setViewMode(mode);
    const to = get(uiStore).viewMode;
    if (to !== from) logEvent('browsing.inter_video.arrangement.group_by', String(to), { from, to, queryId: currentQueryId || undefined });
  }

  function changeSortMode(mode) {
    const from = get(uiStore).sortMode;
    uiStore.actions.setSortMode(mode);
    const to = get(uiStore).sortMode;
    if (to !== from) logEvent('browsing.inter_video.arrangement.sort', String(to), { from, to, queryId: currentQueryId || undefined });
  }

  // Quick actions dalla status bar
function handleViewSubmitted() {
    if (!get(uiStore).dresEnabled) return;
    if (!get(uiStore).isSidebarRightOpen) uiStore.actions.toggleRightSidebar();
    uiStore.actions.focusRightTab("Submitted");
    toasts.info("Viewing submitted frames");
  }

  function handleViewRF() {
    if (!get(uiStore).isSidebarRightOpen) uiStore.actions.toggleRightSidebar();
    uiStore.actions.focusRightTab("RF");
    toasts.info("Viewing relevance feedback");
  }

  function addSubmittedToRFPositive() {
    if (!($sessionStore.submittedImages || []).length) {
      toasts.info('No submitted frames to add');
      return;
    }

    const result = sessionStore.actions.addSubmittedToRFPositive();
    const addedCount = Number(result?.addedCount || 0);
    logEvent('formulation.state_based.relevance_feedback.add_submitted_positives', String(addedCount), { count: addedCount });
    if (addedCount > 0) {
      toasts.success(`Added ${addedCount} submitted frame${addedCount === 1 ? '' : 's'} to positive RF`);
    } else {
      toasts.info('Submitted frames are already in positive RF');
    }
  }

  // ---------------------------
  // Open by imgId
  // ---------------------------
  function openByImgId(imgId) {
    if (!imgId) return;
    const idx = ui.indexOfImgId(images, imgId);
    if (idx >= 0) openModal(idx);
  }

  // ---------------------------
  // RF helpers
  // ---------------------------
  // The store toggles: labelling an already labelled keyframe removes the label.
  function logFeedbackLabel(polarity, imgId, origin) {
    const id = String(imgId || '');
    const labelled = (polarity === 'positive' ? rfPositive : rfNegative) || [];
    const base = 'formulation.state_based.relevance_feedback';
    if (labelled.some((r) => String(r?.imgId || '') === id)) {
      logEvent(`${base}.remove_label`, id, { ...refOf(id), polarity, origin });
    } else {
      logEvent(`${base}.add_${polarity}`, id, { ...describeItem(id), origin });
    }
  }

  function addRFPositiveByImg(imgId, fallback = null, origin = undefined) {
    const fromSearch = images.find(i => i.imgId === imgId);
    const imgObj = fromSearch || ui.ensureImgObj(imgId, fallback);
    if (!imgObj) return;
    logFeedbackLabel('positive', imgId, origin);

    sessionStore.actions.toggleRFPositive({ imgId, imgObj });
  }

  function addRFNegativeByImg(imgId, fallback = null, origin = undefined) {
    const fromSearch = images.find(i => i.imgId === imgId);
    const imgObj = fromSearch || ui.ensureImgObj(imgId, fallback);
    if (!imgObj) return;
    logFeedbackLabel('negative', imgId, origin);

    sessionStore.actions.toggleRFNegative({ imgId, imgObj });
  }


  function updateImagesFromResult(resultset) {
    const transformed = transformSearchResults(resultset, getSubmittedLookup());
    images = transformed;
    selectedIndex = 0;
  }


  function getSelectedItemForShortcuts() {
    return images[lastViewedSearchIndex] || images[selectedIndex] || null;
  }

  async function focusSearchBox() {
    if (isSlideshowOpen) isSlideshowOpen = false;
    if (isVideoPlayerOpen) isVideoPlayerOpen = false;
    if (isVideoSummaryModalOpen) isVideoSummaryModalOpen = false;
    if (pinnedImageModalOpen) pinnedImageModalOpen = false;
    searchModal.close({ keepSelection: true });
    uiStore.actions.setLayoutTab("View1");
    if (!get(uiStore).isSidebarOpen) uiStore.actions.toggleSidebar();
    await tick();
    focusSearchInputHandler?.();
  }

  // ---------------------------
  // Search
  // ---------------------------
  async function runSearch(payloadOrEvent = null) {
    const payload = payloadOrEvent && typeof payloadOrEvent === 'object' && 'detail' in payloadOrEvent
      ? payloadOrEvent.detail
      : payloadOrEvent;
    const textareasOverride = Array.isArray(payload?.textareas) ? payload.textareas : null;
    searchTextareasSnapshot = getTextareasForSearch(textareasOverride || textareas);
    return searchController.runSearch({ textareasOverride, ...eventLogger.takeQueryCause() });
  }

  async function runSearchImmediate(payloadOrEvent = null) {
    const payload = payloadOrEvent && typeof payloadOrEvent === 'object' && 'detail' in payloadOrEvent
      ? payloadOrEvent.detail
      : payloadOrEvent;
    const textareasOverride = Array.isArray(payload?.textareas) ? payload.textareas : null;
    searchTextareasSnapshot = getTextareasForSearch(textareasOverride || textareas);
    return searchController.runSearchImmediate({ textareasOverride, ...eventLogger.takeQueryCause() });
  }

  // `cause`: why this search runs, logged with the query (see eventLogger.setNextQueryCause).
  function triggerSearchFromQueryChange(cause = null) {
    if (cause) eventLogger.setNextQueryCause(cause);
    if (typeof searchViewRef?.triggerSearchLikeButton === 'function') {
      searchViewRef.triggerSearchLikeButton();
      return;
    }
    runSearch();
  }

  function updateTextareaModel(index, model, kind) {
    if (!get(uiStore).modelSelectionPerStepEnabled) return;
    const targetField = kind === 'image' ? 'imageModel' : 'textModel';
    if (String(textareas[index]?.[targetField] || '') !== String(model || '')) {
      logEvent('formulation.model_selection.change_model', String(model || ''), { step: index + 1, kind: kind === 'image' ? 'image' : 'text' });
    }
    textareas = textareas.map((t, idx) => (idx === index ? { ...t, [targetField]: model } : t));
  }


  async function handleRestoreFromURL() {
    const urlState = deserializeFromURL();
    let restoredTextareas = null;

    if (urlState.textareas && urlState.textareas.length > 0) {
      restoredTextareas = urlState.textareas.map((t) => normalizeTextareaModels(t));
      textareas = restoredTextareas;
      queryStateRevision += 1;
      await hydrateInlineTextareaImagesFromState(urlState);
      await hydrateSimilarityTextareaImagesFromState();
    }

    if (urlState.activeTab) uiStore.actions.setLayoutTab(urlState.activeTab);

    await tick();
    const sourceForSearch = Array.isArray(restoredTextareas) ? restoredTextareas : textareas;
    const searchTextareas = getTextareasForSearch(sourceForSearch);
    await runSearchImmediate({ textareas: searchTextareas });
  }

  async function handleRestoreRecentSearch(e) {
    const savedTextareas = Array.isArray(e?.detail?.textareas) ? e.detail.textareas : [];
    if (savedTextareas.length === 0) return;

    const restoredTextareas = savedTextareas.map((t) => ({ ...t }));
    textareas = restoredTextareas;
    queryStateRevision += 1;
    await hydrateSimilarityTextareaImagesFromState();
    uiStore.actions.setLayoutTab('View1');

    await tick();
    await runSearchImmediate({ textareas: getTextareasForSearch(restoredTextareas) });
  }

  // Context view from the video player: the player is paused (by the modal) and hidden,
  // so the position the user reached is still there when the context view closes.
  async function openVideoSummaryFromPlayer(e) {
    const { videoId, imgId } = e?.detail || {};
    videoPlayerParked = true;
    pendingSummaryOrigin = 'player';
    await openVideoSummary(videoId || videoPlayer.videoId, imgId || null);
  }

  async function openVideoSummary(videoId, highlightImgId = null, scope = 'hour') {
    isVideoSummaryModalOpen = true;
    const normalizedVideoId = String(videoId || '');
    const normalizedHighlight = String(highlightImgId || '') || null;
    const normalizedScope = String(scope || 'hour').trim().toLowerCase() === 'day' ? 'day' : 'hour';
    activeVideoSummaryContext = {
      videoId: normalizedVideoId,
      highlightImgId: normalizedHighlight,
      label: resolveSummaryLabel(normalizedVideoId, normalizedHighlight),
      scope: normalizedScope
    };

    const summaryStart = Date.now();
    logEvent('browsing.inter_video.load_video_summary', normalizedVideoId, {
      ...describeItem(normalizedHighlight || ''),
      ...eventLogger.sequenceRef(normalizedVideoId),
      scope: summaryScopeLabel(normalizedScope),
      origin: pendingSummaryOrigin || undefined
    }, summaryStart);
    pendingSummaryOrigin = '';
    await videoController.openVideoSummary(normalizedVideoId, normalizedHighlight, normalizedScope);
    eventLogger.logSystem('system.summary_loaded', view2Error ? 'error' : 'ok', {
      ...eventLogger.sequenceRef(normalizedVideoId),
      scope: summaryScopeLabel(normalizedScope),
      count: Array.isArray(view2Frames) ? view2Frames.length : 0,
      elapsedMs: Date.now() - summaryStart
    });
  }

  // ---------------------------
  // Similarity
  // ---------------------------
  // `origin`: UI element of this one-gesture similarity search (logged with the query).
  function addSimilarityAsSearchStep(baseImgId, frame = null, origin = 'grid') {
    const imgId = String(baseImgId || "").trim();
    if (!imgId) return;

    const defaultTextModel = getGlobalDefaultTextModel();
    const defaultImageModel = getGlobalDefaultImageModel();

    const existingSimilarityIndex = textareas.findIndex((t) => String(t?.similarityImgId || "").trim());
    let targetIndex = existingSimilarityIndex;
    let nextTextareas;

    if (existingSimilarityIndex >= 0) {
      nextTextareas = textareas.map((t, idx) => {
        if (idx === existingSimilarityIndex) {
          return {
            ...t,
            value: "",
            enabled: true,
            textModel: String(t?.textModel || t?.model || '').trim() || defaultTextModel,
            imageModel: defaultImageModel,
            similarityImgId: imgId,
            _disabledBySimilarity: false,
            _wasEnabledBeforeSimilarity: false
          };
        }
        return clearSimilarityDisableMarker(t);
      });
    } else {
      const similarityStep = {
        value: "",
        enabled: true,
        textModel: defaultTextModel,
        imageModel: defaultImageModel,
        similarityImgId: imgId,
        _disabledBySimilarity: false,
        _wasEnabledBeforeSimilarity: false
      };
      nextTextareas = [...textareas.map((t) => clearSimilarityDisableMarker(t)), similarityStep];
      targetIndex = nextTextareas.length - 1;
    }

    const resolvedFrame =
      frame ||
      images.find((i) => i?.imgId === imgId) ||
      (view2Frames || []).find((i) => i?.imgId === imgId) ||
      null;

    const resolvedFrameUrl = String(
      resolvedFrame?.url || resolvedFrame?.imageUrl || resolvedFrame?.thumbnailUrl || ''
    ).trim();
    const resolvedFrameName = String(
      resolvedFrame?.title || resolvedFrame?.name || resolvedFrame?.imgId || `Similarity ${targetIndex + 1}`
    ).trim();
    const resolvedFrameImgId = String(resolvedFrame?.imgId || imgId).trim();

    textareas = nextTextareas;

    if (resolvedFrameUrl) {
      textareaImages = {
        ...textareaImages,
        [targetIndex]: [buildResultImageEntry(resolvedFrameUrl, resolvedFrameName, resolvedFrameImgId)]
      };
    } else {
      // Keep replacement semantics deterministic: clear stale preview, then resolve by imgId.
      textareaImages = {
        ...textareaImages,
        [targetIndex]: [buildResultImageEntry('', resolvedFrameName, resolvedFrameImgId || imgId)]
      };

      const pendingImgId = String(resolvedFrameImgId || imgId).trim();
      if (pendingImgId) {
        void resolveSimilarityPreviewForStep(targetIndex, pendingImgId, resolvedFrameName);
      }
    }

    uiStore.actions.setLayoutTab("View1");
    toasts.info(existingSimilarityIndex >= 0 ? "Similarity image replaced in query step" : "Similarity added as new query step");
    setTimeout(() => triggerSearchFromQueryChange({ origin }), 0);
  }

  // ---------------------------
  // Textareas ops (delegated to textareaController)
  // ---------------------------
  function addTextarea(index) {
    const stepsBefore = textareas.length;
    textareas = _addTextarea(textareas, index).map((t) => normalizeTextareaModels(t));
    if (textareas.length > stepsBefore) {
      const newStep = Number.isInteger(index) ? Math.min(index + 1, textareas.length - 1) : textareas.length - 1;
      logEvent('formulation.query_steps.add_step', String(newStep + 1), { step: newStep + 1 });
    }
    toasts.info("New query step added");
  }

  function removeTextarea(index) {
    const previousTextareas = textareas;
    const result = _removeTextarea(textareas, index, textareaImages);
    if (result.textareas !== previousTextareas) {
      logEvent('formulation.query_steps.remove_step', String(previousTextareas[index]?.value || ''), { step: index + 1 });
    }
    textareas = result.textareas;
    textareaImages = result.textareaImages;
    if (result.shouldSearch) {
      toasts.info("Query step removed, updating results...");
      setTimeout(() => {
        triggerSearchFromQueryChange({ trigger: 'formulation.query_steps.remove_step' });
      }, 0);
    } else if (result.textareas !== previousTextareas) {
      toasts.info("Query step removed");
    }
  }

  function toggleTextarea(index) {
    const wasDisabledBySimilarity = !!textareas[index]?._disabledBySimilarity;
    const next = _toggleTextarea(textareas, index);
    const status = next[index].enabled ? "enabled" : "disabled";

    // If user manually re-enables a step that was disabled by similarity,
    // clear similarity-only disable markers.
    if (next[index].enabled && wasDisabledBySimilarity) {
      next[index] = {
        ...next[index],
        _disabledBySimilarity: false,
        _wasEnabledBeforeSimilarity: false
      };
    }

    textareas = next;
    logEvent('formulation.query_steps.toggle_step', String(!!next[index].enabled), { step: index + 1, enabled: !!next[index].enabled });
    toasts.info(`Query step ${index + 1} ${status}`);

    // TextareasManager dispatches a search event on toggle via
    // triggerSearchWithMetadata(), which is the same path as Search button.
  }

  function swapTextareas(indexA, indexB, mode = "swap") {
    const result = _swapTextareas(textareas, textareaImages, indexA, indexB, mode);
    if (!result) return;
    logEvent('formulation.query_steps.reorder_step', `${indexA + 1}->${indexB + 1}`, { from: indexA + 1, to: indexB + 1, kind: mode === 'move' ? 'move' : 'swap' });
    textareas = result.textareas;
    textareaImages = result.textareaImages;
    tourReorderCount += 1;
    toasts.info("Queries reordered, updating results...");
  }

  // ---------------------------
  // Row navigation helper (DOM-based)
  // ---------------------------
  function getFirstOfNextRow(currentIndex, direction) {
    return getFirstOfNextRowDOM({
      currentIndex,
      direction,
      container: imagesContainer,
      items: images
    });
  }

  // ---------------------------
  // Reset search session (preserva settings utente)
  // ---------------------------
  async function resetApp() {
    // Every reset (about once per task) moves the buffered logs to disk. The
    // folder is asked for here, before the confirm dialog, while the click
    // still counts as a user gesture; later resets reuse it silently.
    // Without DRES the folder is never asked for: logs stay in the browser
    // until saved from Settings.
    const canSaveLogs = !$tour.active && eventLogger.supportsDirectoryAccess();
    if (canSaveLogs && get(uiStore).dresEnabled && !(await eventLogger.hasSaveDirectory())) {
      await eventLogger.prepareSaveDirectory();
    }

    const ok = window.confirm(
      "Reset current search session? This will clear queries, results, RF and submitted items, but keep your app settings."
    );
    if (!ok) return;
    tourResetCount += 1;
    logEvent('query_submission.reset.reset_application', '');
    currentQueryId = '';

    try {
      await stopQaAgent();
    } catch {
      // Ignore agent stop errors during full reset.
    }

    qaAgentStream = { isStreaming: false, events: [], finalAnswer: '', error: '' };

    uiStore.actions.setLayoutTab('View1');

    textareas = [{ value: "", enabled: true, textModel: getGlobalDefaultTextModel(), imageModel: getGlobalDefaultImageModel() }];
    queryStateRevision += 1;
    textareaImages = {};

    images = [];
    searchResultSet = null;
    searchError = null;
    searchLoading = false;

    view2Frames = null;
    view2VideoId = null;
    view2ContextScope = 'hour';
    view2ContextDay = null;
    view2SelectedImgId = null;
    view2Loading = false;
    view2Error = null;

    searchModal.close();
    pinnedImageModalOpen = false;
    isVideoPlayerOpen = false;
    isSlideshowOpen = false;
    isVideoSummaryModalOpen = false;
    activeVideoSummaryContext = { videoId: null, highlightImgId: null, label: '', scope: 'hour' };

    lastViewedSearchIndex = 0;
    selectedIndex = 0;

    scrollMgr.resetAllScrollPositions();
    prevLayoutTab = null;

    if (typeof window !== "undefined") {
      pushState(window.location.pathname, {});
    }

    sessionStore.actions.clearAll();
    sessionResetKey += 1;
    queryStateRevision += 1;
    toasts.success("🔄 Search session cleared (settings preserved)");

    if (canSaveLogs) saveLogsToDisk({ quiet: true });
  }

  // ---------------------------
  // Rows derivation (UI store driven)
  // ---------------------------
  // buildRows() sorts/groups/chunks the whole result set (can be thousands of
  // items) so it must not re-run on every uiStore emission — and it would:
  // uiStore is one monolithic store, so subscribing to $uiStore at all makes
  // Svelte re-run this block on ANY setting change (theme, sidebar width,
  // DRES fields, ...), not just the few fields buildRows actually reads.
  // Guard with an explicit equality check so buildRows only runs when a
  // field it actually depends on (or `images`/`runtimeProfile`) changed.
  let displayRows = [];
  let _displayRowsDeps = null;
  $: {
    const nextDeps = [
      images,
      $uiStore.viewMode,
      $uiStore.sortMode,
      $uiStore.resultsPerGroup,
      $uiStore.showLocalTimeInTitles,
      $uiStore.timeBadgeTimezoneOverride,
      runtimeProfile
    ];
    const changed = !_displayRowsDeps || nextDeps.some((v, i) => v !== _displayRowsDeps[i]);
    if (changed) {
      // Another grouping or sorting reorders the whole grid: the old scroll
      // offset would land on unrelated results, so start again from the top.
      const reordered = !!_displayRowsDeps && (nextDeps[1] !== _displayRowsDeps[1] || nextDeps[2] !== _displayRowsDeps[2]);
      _displayRowsDeps = nextDeps;
      if (reordered) resetSearchScroll();
      displayRows = buildRows(images, {
        viewMode: nextDeps[1],
        sortMode: nextDeps[2],
        resultsPerGroup: nextDeps[3],
        resultsAutoFit: true,
        runtimeProfile,
        showLocalTimeInTitles: nextDeps[4],
        timeBadgeTimezoneOverride: nextDeps[5]
      });
    }
  }


  // Se vuoi auto-run di query esempio
  function loadExampleQuery(queries) {
    textareas = _loadExampleQuery(queries).map((t) => normalizeTextareaModels(t));
    queryStateRevision += 1;
    toasts.info("Example loaded! Running search...");
    const exampleSteps = (Array.isArray(queries) ? queries : [queries]).map((q) => String(q || '').trim()).filter(Boolean);
    logEvent('traversing.saved_queries.load_example', exampleSteps.join(' >> '), { steps: exampleSteps.length });
    setTimeout(() => triggerSearchFromQueryChange({ trigger: 'traversing.saved_queries.load_example' }), 300);
  }

</script>

<svelte:window 
  on:dragenter={onGlobalDragEnter}
  on:dragleave={onGlobalDragLeave}
  on:dragover={onGlobalDragOver}
  on:drop={onGlobalDrop}
/>

{#if showDropzone}
  <div class="fixed inset-0 z-[9999] bg-blue-900/80 backdrop-blur-[4px] flex items-center justify-center transition-all duration-300 pointer-events-none">
    <div class="border-4 border-dashed border-blue-300 rounded-3xl p-16 text-center transform scale-105">
      <svg class="w-24 h-24 text-blue-200 mx-auto mb-6 animate-bounce" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
      </svg>
      <h2 class="text-4xl font-bold text-white mb-3">Drop image here</h2>
      <p class="text-blue-200 text-xl font-medium">Instantly run a visual similarity search</p>
    </div>
  </div>
{/if}

<!-- Template invariato -->
<Keybindings
  isModalOpen={$searchModal.isOpen || isVideoSummaryModalOpen || pinnedImageModalOpen}
  isVideoPlayerOpen={isVideoPlayerActive || isSlideshowOpen}
  onSwitchTab={() => uiStore.actions.setLayoutTab('View1')}
  onSubmitSelected={() => {
    const item = getSelectedItemForShortcuts();
    if (item?.imgId) submitByImgId(item.imgId, item, 'keyboard-shortcut');
  }}
  onToggleSidebar={() => uiStore.actions.toggleSidebar()}
  onOpenSettings={() => (isSettingsOpen = true)}
  onIncreaseActiveImageSize={() => adjustActiveImageViewScale(10)}
  onDecreaseActiveImageSize={() => adjustActiveImageViewScale(-10)}
  onFocusQuery={focusSearchBox}
  onRFPositiveSelected={() => {
    const item = getSelectedItemForShortcuts();
    if (item?.imgId) addRFPositiveByImg(item.imgId, item, 'keyboard');
  }}
  onRFNegativeSelected={() => {
    const item = getSelectedItemForShortcuts();
    if (item?.imgId) addRFNegativeByImg(item.imgId, item, 'keyboard');
  }}
  onSimilaritySelected={() => {
    const item = getSelectedItemForShortcuts();
    if (item?.imgId) addSimilarityAsSearchStep(item.imgId, item, 'keyboard');
  }}
  onVideoSummarySelected={() => {
    const item = getSelectedItemForShortcuts();
    if (!item?.imgId) return;
    pendingSummaryOrigin = 'keyboard';
    const videoId = resolveVideoId(item.imgId, item.videoId).videoId;
    openVideoSummary(videoId, item.imgId);
  }}
  onOpenAtSelected={() => {
    if ($searchModal.isOpen) return;
    pendingViewerOrigin = 'keyboard';
    openModal(lastViewedSearchIndex);
  }}
  onNavigateImage={(offset, toFirstOfRow = false) => navigateImage(offset, toFirstOfRow)}
  onCloseModal={() => {
    if (isSlideshowOpen) isSlideshowOpen = false;
    else if (isVideoSummaryModalOpen) isVideoSummaryModalOpen = false;
    else closeModal();
  }}
/>

<TourOverlay ctx={tourContext} />

<InputModal
  isOpen={isQaAnswerModalOpen}
  layer="prompt"
  blurBackdrop={false}
  movable={true}
  backdropClass="bg-black/25"
  title="Submit Q&A answer"
  icon="default"
  submitLabel="Submit answer"
  cancelLabel="Cancel"
  autoFocusFirstTextInput={true}
  description={qaAnswerContext.imgId
    ? `Frame ${qaAnswerContext.imgId}${qaAnswerContext.source ? ` · from ${qaAnswerContext.source}` : ''}`
    : 'Type the textual answer to submit to DRES'}
  fields={[
    {
      name: 'answer',
      label: 'Answer',
      type: 'textarea',
      placeholder: 'Type your Q&A answer...',
      value: '',
      rows: 4,
      required: true,
      hint: 'Submitted as DRES text answer for Q&A challenge.'
    }
  ]}
  on:close={() => (isQaAnswerModalOpen = false)}
  on:submit={handleQaAnswerSubmit}
/>

<VideoPlayerModal
  isOpen={isVideoPlayerOpen}
  parked={videoPlayerParked}
  layer={isVideoSummaryModalOpen ? 'dialog' : 'modal'}
  modalScale={$uiStore.slideshowModalScale}
  videoUrl={videoPlayer.url}
  startTime={videoPlayer.startTime}
  title={videoPlayer.title}
  videoId={videoPlayer.videoId}
  highlightedKeyframes={videoPlayer.highlightedKeyframes || []}
  showSubmitUI={$uiStore.dresEnabled}
  challengeType={$uiStore.dresChallengeType}
  on:adjustScale={(e) => adjustSlideshowModalScale(e?.detail?.delta)}
  on:playerAction={(e) => {
    logPlayerAction(e?.detail || {});
  }}
  on:submitFrame={handleSubmitFrameFromPlayer}
  on:openVideoSummary={openVideoSummaryFromPlayer}
  on:captureForSimilarity={(e) => {
    isVideoPlayerOpen = false;
    addSimilarityAsSearchStep(e.detail.imgId, {
      imgId: e?.detail?.imgId,
      url: e?.detail?.dataUrl || '',
      title: e?.detail?.imgId || 'Similarity'
    }, 'player');
  }}
  on:close={() => {
    isVideoPlayerOpen = false;
  }}
/>

<SlideshowModal
  isOpen={isSlideshowOpen}
  videoId={slideshowPlayer.videoId}
  selectedImgId={slideshowPlayer.selectedImgId}
  title={slideshowPlayer.title}
  contextItem={slideshowPlayer.contextItem}
  modalScale={$uiStore.slideshowModalScale}
  imageModalScale={$uiStore.imageModalScale}
  layer={isVideoSummaryModalOpen ? 'dialog' : 'modal'}
  highlightedKeyframes={slideshowPlayer.highlightedKeyframes}
  showSubmitUI={$uiStore.dresEnabled}
  challengeType={$uiStore.dresChallengeType}
  {runtimeProfile}
  showLocalTimeInTitles={$uiStore.showLocalTimeInTitles}
  {isImagePinned}
  on:submitFrame={(e) => {
    const { imgId, videoId, dataUrl, currentTime } = e.detail || {};
    submitByImgId(imgId, {
      imgId,
      videoId,
      url: dataUrl || "",
      title: imgId,
      raw: { source: "slideshow-modal", currentTime }
    }, 'slideshow');
  }}
  on:captureForSimilarity={(e) => {
    isSlideshowOpen = false;
    const frameFromEvent = (e?.detail?.frame && typeof e.detail.frame === 'object') ? e.detail.frame : null;
    const eventUrl = String(e?.detail?.dataUrl || '').trim();
    addSimilarityAsSearchStep(e.detail.imgId, {
      ...(frameFromEvent || {}),
      imgId: String(e?.detail?.imgId || frameFromEvent?.imgId || '').trim(),
      url: String(frameFromEvent?.url || frameFromEvent?.imageUrl || frameFromEvent?.thumbnailUrl || eventUrl).trim(),
      imageUrl: String(frameFromEvent?.imageUrl || eventUrl).trim(),
      thumbnailUrl: String(frameFromEvent?.thumbnailUrl || eventUrl).trim(),
      title: String(frameFromEvent?.title || e?.detail?.imgId || 'Similarity').trim()
    }, 'slideshow');
  }}
  on:videoSummary={(e) => {
    const imgId = String(e?.detail?.imgId || e?.detail?.img?.imgId || '');
    const videoId = String(e?.detail?.videoId || e?.detail?.img?.videoId || slideshowPlayer.videoId || '');
    if (videoId) openVideoSummary(videoId, imgId || null);
  }}
  on:rfPositive={(e) => addRFPositiveByImg(e.detail.img.imgId, e.detail.img)}
  on:rfNegative={(e) => addRFNegativeByImg(e.detail.img.imgId, e.detail.img)}
  on:pinImage={(e) => pinImage(e.detail.img)}
  on:openVideoPlayer={(e) => {
    isSlideshowOpen = false;
    openVideoPlayerBy(e.detail.imgId, e.detail.videoId, e.detail.startAt, e.detail.img ?? null, { closeVideoSummary: false });
  }}
  on:adjustScale={(e) => adjustSlideshowModalScale(e?.detail?.delta)}
  on:adjustImageScale={(e) => adjustImageModalScale(e?.detail?.delta)}
  on:playerAction={(e) => logSlideshowAction(e?.detail || {})}
  on:close={() => {
    isSlideshowOpen = false;
  }}
/>

<ImageModal
  isOpen={pinnedImageModalOpen}
  image={pinnedImageModalFrame}
  total={1}
  modalScale={$uiStore.imageModalScale}
  showSubmitUI={$uiStore.dresEnabled}
  challengeType={$uiStore.dresChallengeType}
  {runtimeProfile}
  showLocalTimeInTitles={$uiStore.showLocalTimeInTitles}
  isPinned={isImagePinned(String(pinnedImageModalFrame?.imgId || ''))}
  on:close={closePinnedImageModal}
  on:prev={() => {}}
  on:next={() => {}}
  on:adjustScale={(e) => adjustImageModalScale(Number(e?.detail?.delta || 0))}
  on:submit={(e) => submitByImgId(e.detail.img.imgId, e.detail.img)}
  on:pinImage={(e) => pinImage(e.detail.img)}
  on:videoSummary={(e) => {
    closePinnedImageModal();
    openVideoSummary(e.detail.img.videoId, e.detail.img.imgId);
  }}
  on:similarity={(e) => {
    closePinnedImageModal();
    addSimilarityAsSearchStep(e.detail.imgId, e.detail.img ?? null, 'pinned');
  }}
  on:rfPositive={(e) => addRFPositiveByImg(e.detail.img.imgId, e.detail.img)}
  on:rfNegative={(e) => addRFNegativeByImg(e.detail.img.imgId, e.detail.img)}
  on:openVideoPlayer={(e) => {
    closePinnedImageModal();
    openVideoPlayerBy(e.detail.imgId, e.detail.videoId, e.detail.startAt, e.detail.img ?? null);
  }}
/>

<VideoSummaryModal
  isOpen={isVideoSummaryModalOpen}
  loading={view2Loading}
  error={view2Error}
  frames={view2Frames}
  videoId={view2VideoId || activeVideoSummaryContext.videoId}
  contextScope={view2ContextScope}
  contextDay={view2ContextDay}
  selectedFrameId={view2SelectedImgId}
  pinnedSummaries={pinnedVideoSummaries}
  {activePinnedSummaryKey}
  showSubmitUI={$uiStore.dresEnabled}
  challengeType={$uiStore.dresChallengeType}
  {rfPositive}
  {rfNegative}
  {runtimeProfile}
  {discoveryMetadataFields}
  showLocalTimeInTitles={$uiStore.showLocalTimeInTitles}
  resultsetBadgeLabelMode={$uiStore.resultsetBadgeLabelMode}
  contextKeyframeSize={$uiStore.contextKeyframeSize}
  imageModalScale={$uiStore.imageModalScale}
  videoBadgeOrientation={$uiStore.videoBadgeOrientation}
  virtualizationEnabled={$uiStore.virtualizationEnabled}
  virtualizationThreshold={$uiStore.virtualizationThreshold}
  justifyResultRows={$uiStore.justifyResultRows}
  keyboardSuspended={isVideoPlayerActive}
  onClose={() => { isVideoSummaryModalOpen = false; }}
  onPinCurrent={pinCurrentVideoSummary}
  onScopeChange={(scope, imgId, videoId) => openVideoSummary(videoId || activeVideoSummaryContext.videoId || view2VideoId, imgId || view2SelectedImgId, scope)}
  onOpenPinned={openPinnedVideoSummary}
  onUnpinPinned={unpinVideoSummary}
  onVideoSummary={(vid, imgId) => openVideoSummary(vid, imgId)}
  onSimilarity={(imgId, img) => addSimilarityAsSearchStep(imgId, img, 'summary')}
  onPinImage={pinImage}
  {isImagePinned}
  onAdjustContextKeyframeSize={adjustContextKeyframeSize}
  onAdjustImageModalScale={adjustImageModalScale}
  addRFPositiveByImg={addRFPositiveByImg}
  addRFNegativeByImg={addRFNegativeByImg}
  submitByImgId={submitByImgId}
  openVideoPlayerBy={openVideoPlayerBy}
/>

<SettingsModal
  isOpen={isSettingsOpen}
  theme={$uiStore.theme}
  keyframeSize={$uiStore.keyframeSize}
  contextKeyframeSize={$uiStore.contextKeyframeSize}
  resultsPerGroup={$uiStore.resultsPerGroup}
  queryResultK={$uiStore.queryResultK}
  resultsAutoFit={$uiStore.resultsAutoFit}
  cacheEnabled={$uiStore.cacheEnabled}
  dedupeResults={$uiStore.dedupeResults}
  apiServices={$uiStore.apiServices}
  activeApiService={$uiStore.activeApiService}
  loadedApiService={loadedApiService.name}
  dataserverHostOverrideEnabled={$uiStore.dataserverHostOverrideEnabled}
  dataserverHost={$uiStore.dataserverHost}
  justifyResultRows={$uiStore.justifyResultRows}
  tupleIndicatorMode={$uiStore.tupleIndicatorMode}
  videoBadgeOrientation={$uiStore.videoBadgeOrientation}
  resultsetBadgeLabelMode={$uiStore.resultsetBadgeLabelMode}
  showLocalTimeInTitles={$uiStore.showLocalTimeInTitles}
  timeBadgeTimezoneOverride={$uiStore.timeBadgeTimezoneOverride}
  virtualizationEnabled={$uiStore.virtualizationEnabled}
  virtualizationThreshold={$uiStore.virtualizationThreshold}
  dresEnabled={$uiStore.dresEnabled}
  dresChallengeType={$uiStore.dresChallengeType}
  dresSubmitServer={$uiStore.dresSubmitServer}
  dresUsername={$uiStore.dresUsername}
  dresPassword={$uiStore.dresPassword}
  dresMemberId={$uiStore.dresMemberId}
  {logCount}
  {logUserFolder}
  {isExportingLogs}
  {isDeletingLogs}
  {logStorageLabel}
  {logFolderName}
  logFolderSupported={eventLogger.supportsDirectoryAccess()}
  aiServicesToken={$uiStore.aiServicesToken}
  autoTranslateQueries={$uiStore.autoTranslateQueries}
  showAutoTranslateToggle={$uiStore.showAutoTranslateToggle}
  temporalWindowSeconds={$uiStore.temporalWindowSeconds}
  temporalCandidateK={$uiStore.temporalCandidateK}
  videoPlayerModalMode={$uiStore.videoPlayerModalMode}
  imageModalScale={$uiStore.imageModalScale}
  slideshowModalScale={$uiStore.slideshowModalScale}
  modelSelectionPerStepEnabled={$uiStore.modelSelectionPerStepEnabled}
  defaultTextModel={$uiStore.defaultTextModel}
  defaultImageModel={$uiStore.defaultImageModel}
  relevanceFeedbackModel={$uiStore.relevanceFeedbackModel}
  videoQuality={$uiStore.videoQuality}
  {videoQualityOptions}
  {availableModels}
  on:close={() => (isSettingsOpen = false)}
  on:save={applySettings}
  on:testDres={handleTestDresConnection}
  on:exportLogs={handleExportLogs}
  on:deleteLogs={handleDeleteLogs}
/>

<AdaptiveTabLayout
  active={$uiStore.layoutTab}
  tabs={[]}
  isSidebarOpen={$uiStore.isSidebarOpen}
  isSidebarRightOpen={$uiStore.isSidebarRightOpen}
  viewMode={$uiStore.viewMode}
  sortMode={$uiStore.sortMode}
  keyframeSize={$uiStore.keyframeSize}
  showViewModeRadios={true}
  {runtimeProfile}
  dresEnabled={$uiStore.dresEnabled}
  challengeType={$uiStore.dresChallengeType}
  evaluationOptions={dresEvaluationOptions}
  selectedEvaluationId={getSelectedDresEvaluationIdForChallenge($uiStore.dresEvaluationIdByChallenge, $uiStore.dresChallengeType)}
  evaluationLabel={selectedDresEvaluationLabel}
  evaluationStatus={dresEvaluationStatus}
  loadingEvaluationOptions={isLoadingDresEvaluationOptions}
  {pinnedVideoSummaries}
  {pinnedImages}
  {activePinnedSummaryKey}
  apiServices={$uiStore.apiServices}
  activeApiService={loadedApiService.name}
  defaultApiServiceUrl={VISIONE_SERVICES_URL}
  on:selectApiService={(e) => switchApiService(e.detail.name)}
  on:change={(e) => uiStore.actions.setLayoutTab(e.detail.tab)}
  on:toggleSidebar={() => uiStore.actions.toggleSidebar()}
  on:toggleRightSidebar={() => uiStore.actions.toggleRightSidebar()}
  on:changeViewMode={(e) => changeViewMode(e.detail.mode)}
  on:changeSortMode={(e) => changeSortMode(e.detail.mode)}
  on:adjustKeyframeSize={(e) => adjustActiveImageViewScale(e?.detail?.delta)}
  on:openSettings={() => (isSettingsOpen = true)}
  on:changeChallengeType={handleChangeChallengeType}
  on:requestEvaluationOptions={refreshDresEvaluationOptions}
  on:setEvaluationId={handleSetEvaluationId}
  on:reset={resetApp}
  on:openPinnedVideoSummary={(e) => openPinnedVideoSummary(e.detail.item)}
  on:unpinVideoSummary={(e) => unpinVideoSummary(e.detail.item)}
  on:clearPinnedVideoSummaries={clearPinnedVideoSummaries}
  on:openPinnedImage={(e) => openPinnedImage(e.detail.item)}
  on:unpinImage={(e) => unpinImage(e.detail.item)}
  on:clearPinnedImages={clearPinnedImages}
>
  <div
    class="views-wrapper w-full overflow-x-hidden"
    style="height: {$tabsPosition === 'top' ? `calc(100vh - 41px - ${STATUS_BAR_HEIGHT_PX}px)` : `calc(100vh - ${STATUS_BAR_HEIGHT_PX}px)`};"
  >
    {#if $uiStore.layoutTab === "View1"}
      <SearchView
        bind:this={searchViewRef}
        registerContainer={registerContainer}
        isSidebarOpen={$uiStore.isSidebarOpen}
        isSidebarRightOpen={$uiStore.isSidebarRightOpen}
        sidebarRightTab={$uiStore.sidebarRightTab}
        {textareas}
        {searchTextareasSnapshot}
        {translatedQueryHints}
        {availableModels}
        modelSelectionPerStepEnabled={$uiStore.modelSelectionPerStepEnabled}
        showAutoTranslateToggle={$uiStore.showAutoTranslateToggle}
        autoTranslateEnabled={$uiStore.autoTranslateQueries && aiServicesAvailable}
        {aiServicesAvailable}
        onToggleAutoTranslate={handleToggleAutoTranslate}
        {textareaImages}
        {searchLoading}
        {searchError}
        {searchResultSet}
        {rfPositive}
        {rfNegative}
        {rfEnabled}
        {rfMethod}
        {submittedImages}
        {submittedAnswers}
        viewMode={$uiStore.viewMode}
        selectedImage={$searchModal.selected}
        isModalOpen={$searchModal.isOpen}
        totalImages={totalImages}
        rows={displayRows}
        images={images}
        virtualizationEnabled={$uiStore.virtualizationEnabled}
        virtualizationThreshold={$uiStore.virtualizationThreshold}
        justifyResultRows={$uiStore.justifyResultRows}
        tupleIndicatorMode={$uiStore.tupleIndicatorMode}
        videoBadgeOrientation={$uiStore.videoBadgeOrientation}
        showSubmitUI={$uiStore.dresEnabled}
        challengeType={$uiStore.dresChallengeType}
        contextKeyframeSize={$uiStore.contextKeyframeSize}
        imageModalScale={$uiStore.imageModalScale}
        {runtimeProfile}
        {discoveryMetadataFields}
        showLocalTimeInTitles={$uiStore.showLocalTimeInTitles}
        resultsetBadgeLabelMode={$uiStore.resultsetBadgeLabelMode}
        submitTextAnswer={submitTextAnswer}
        askQaAgent={askQaAgent}
        stopQaAgent={stopQaAgent}
        {qaAgentStream}
        {sessionResetKey}
        {queryStateRevision}
        qaStreamPanelHeight={$uiStore.qaStreamPanelHeight}
        onUpdateQaAgentPanelPrefs={(patch) => {
          uiStore.actions.applySettings(patch || {});
        }}

        on:selectRightTab={(e) => uiStore.actions.focusRightTab(e.detail.tab)}

        on:loadCachedResults={(e) => {
          searchResultSet = e.detail.cachedResults;
          updateImagesFromResult(searchResultSet);
          resetSearchScroll();
          toasts.success(`📦 Loaded ${images.length} cached results!`);
        }}

        on:restoreRecentSearch={handleRestoreRecentSearch}
        on:restoreFromURL={handleRestoreFromURL}
        on:updateURL={handleUpdateURLRequest}

        onToggleSidebar={() => uiStore.actions.toggleSidebar()}
        registerFocusSearchHandler={(fn) => {
          focusSearchInputHandler = typeof fn === "function" ? fn : () => {};
        }}
        sidebarLeftWidth={$uiStore.sidebarLeftWidth}
        sidebarRightWidth={$uiStore.sidebarRightWidth}
        onResizeLeftSidebar={(width) => uiStore.actions.setSidebarLeftWidth(width)}
        onResizeRightSidebar={(width) => uiStore.actions.setSidebarRightWidth(width)}
        onToggleRightSidebar={() => uiStore.actions.toggleRightSidebar()}

        openVideoPlayerBy={openVideoPlayerBy}
        onAddTextarea={addTextarea}
        onRemoveTextarea={removeTextarea}
        onToggleTextarea={toggleTextarea}
        onUpdateTextarea={(i, v) => {
          textareas = textareas.map((t, idx) => (idx === i ? { ...t, value: v } : t));
        }}
        onSwapTextarea={swapTextareas}
        on:updateModel={(e) => {
          const { index: i, model: m, kind } = e.detail;
          updateTextareaModel(i, m, kind);
        }}
        onRunSearch={runSearch}
        onClearResults={() => {
          logEvent('query_submission.reset.clear_results', '', { queryId: currentQueryId || undefined });
          currentQueryId = '';
          searchResultSet = null;
          searchError = null;
          images = [];
          selectedIndex = 0;
        }}

        onRemovePositive={handleRemovePositive}
        onRemoveNegative={handleRemoveNegative}
        onAddSubmittedToRFPositive={addSubmittedToRFPositive}
        on:updateRFEnabled={(e) => {
          rfEnabled = !!e?.detail?.enabled;
          const leaf = 'formulation.state_based.relevance_feedback.toggle_feedback';
          logEvent(leaf, String(rfEnabled), { enabled: rfEnabled });
          setTimeout(() => { eventLogger.setNextQueryCause({ trigger: leaf }); runSearchImmediate(); }, 0);
        }}
        on:updateRFMethod={(e) => {
          const next = String(e?.detail?.method || '').trim().toLowerCase();
          const previousMethod = rfMethod;
          rfMethod = RF_METHODS.includes(next) ? next : DEFAULT_RF_METHOD;
          const leaf = 'formulation.state_based.relevance_feedback.change_method';
          logEvent(leaf, rfMethod, { name: rfMethod, from: previousMethod });
          setTimeout(() => { eventLogger.setNextQueryCause({ trigger: leaf }); runSearchImmediate(); }, 0);
        }}

        onOpenFromRF={(idx) => {
          uiStore.actions.setLayoutTab("View1");
          tick().then(() => {
            ui.scrollToImage(imagesContainer, idx);
            openModal(idx);
          });
        }}
        onOpenFromSubmitted={(idx) => {
          uiStore.actions.setLayoutTab("View1");
          tick().then(() => {
            ui.scrollToImage(imagesContainer, idx);
            openModal(idx);
          });
        }}

        openByImgId={openByImgId}
        addRFPositiveByImg={addRFPositiveByImg}
        addRFNegativeByImg={addRFNegativeByImg}
        submitByImgId={submitByImgId}
        onVideoSummary={(vid, imgId) => openVideoSummary(vid, imgId)}
        onSimilarity={(imgId, img, origin) => addSimilarityAsSearchStep(imgId, img, origin || 'grid')}
        onPinImage={pinImage}
        {isImagePinned}
        onCloseModal={closeModal}
        onPrev={() => navigateImage(-1)}
        onNext={() => navigateImage(1)}
        onAdjustImageModalScale={adjustImageModalScale}

        onLoadExample={(queries) => loadExampleQuery(queries)}
        on:updateImages={handleUpdateImages}
        on:replaceSimilarityImage={handleReplaceSimilarityImage}
        on:closeSimilarityStep={handleCloseSimilarityStep}
        on:clearQueryInputs={() => {
          logEvent('formulation.query_steps.clear_all', String(textareas.length), { count: textareas.length });
          textareas = [{ value: "", enabled: true, textModel: getGlobalDefaultTextModel(), imageModel: getGlobalDefaultImageModel() }];
          textareaImages = {};
          queryStateRevision += 1;
          toasts.info("Query inputs cleared");
        }}
      />

    {/if}
  </div>

  <ToastContainer />

  <StatusBar
    totalImages={totalImages}
    submittedCount={submittedImages.length}
    rfPositiveCount={rfPositive.length}
    rfNegativeCount={rfNegative.length}
    challengeType={$uiStore.dresChallengeType}
    viewMode={$uiStore.viewMode}
    sortMode={$uiStore.sortMode}
    {runtimeProfile}
    searchTime={searchTime}
    isLoading={searchLoading || view2Loading}
    showSubmitted={$uiStore.dresEnabled}
    dresEnabled={$uiStore.dresEnabled}
    dresUsername={$uiStore.dresUsername}
    dresEvaluationLabel={selectedDresEvaluationLabel}
    dresEvaluationStatus={dresEvaluationStatus}
    collectionName={loadedApiService.name}
    collectionUrl={loadedApiService.url || VISIONE_SERVICES_URL}
    collectionDataset={activeCollectionName}
    onViewSubmitted={handleViewSubmitted}
    onViewRF={handleViewRF}
  />
</AdaptiveTabLayout>

<script>
  import { createEventDispatcher } from "svelte";
  import { focusTrap } from "../utils/ui";
  import ModelMultiSelect from "./ModelMultiSelect.svelte";
  import { APP_SETTINGS_DEFAULTS as D } from "../config/appDefaults.js";
  import { tabsPosition } from "../stores/tabsPosition.js";
  import { DRES_CHALLENGE_TYPES } from "../config/dresConfig.js";
  import { MIN_QUERY_RESULT_K, MAX_QUERY_RESULT_K, MIN_TEMPORAL_WINDOW_SECONDS, MAX_TEMPORAL_WINDOW_SECONDS, MIN_TEMPORAL_CANDIDATE_K, MAX_TEMPORAL_CANDIDATE_K } from "../config/searchLimits.js";
  import { VISIONE_SERVICES_URL, VISIONE_BASE_URL } from "$lib/urlConfig.js";
  import { DEFAULT_API_SERVICE_NAME, normalizeApiServices, normalizeServiceName, validateApiServices } from "$lib/apiServices.js";
  import { warnFallback } from "$lib/fallbackWarn.js";
  import { normalizeAvailableModelEntry, supportsTextModel, supportsImageModel, parseModelList, formatModelList } from "$lib/modelDiscovery.js";

  export let isOpen = false;
  export let theme = D.theme;
  export let resultsAutoFit = D.resultsAutoFit;
  export let keyframeSize = D.keyframeSize;
  export let contextKeyframeSize = D.contextKeyframeSize;
  export let resultsPerGroup = D.resultsPerGroup;
  export let queryResultK = D.queryResultK;
  export let justifyResultRows = D.justifyResultRows;
  export let cacheEnabled = D.cacheEnabled;
  export let dedupeResults = D.dedupeResults;
  export let apiServices = D.apiServices;
  /** Saved choice of the active service ('' = built-in). */
  export let activeApiService = D.activeApiService;
  /** Name of the service the page was loaded with. */
  export let loadedApiService = DEFAULT_API_SERVICE_NAME;
  export let dataserverHostOverrideEnabled = D.dataserverHostOverrideEnabled;
  export let dataserverHost = D.dataserverHost;
  export let virtualizationEnabled = D.virtualizationEnabled;
  export let tupleIndicatorMode = D.tupleIndicatorMode;
  export let resultsetBadgeLabelMode = D.resultsetBadgeLabelMode;
  export let showLocalTimeInTitles = D.showLocalTimeInTitles;
  export let timeBadgeTimezoneOverride = D.timeBadgeTimezoneOverride;
  export let virtualizationThreshold = D.virtualizationThreshold;
  export let dresEnabled = D.dresEnabled;
  export let dresChallengeType = D.dresChallengeType;
  export let dresSubmitServer = D.dresSubmitServer;
  export let dresUsername = D.dresUsername;
  export let dresPassword = D.dresPassword;
  export let dresMemberId = D.dresMemberId;
  export let logCount = 0;
  export let logUserFolder = 'unknown-user';
  export let isExportingLogs = false;
  export let isDeletingLogs = false;
  export let logStorageLabel = '';
  export let logFolderName = '';
  export let logFolderSupported = true;
  export let aiServicesToken = D.aiServicesToken;
  export let autoTranslateQueries = D.autoTranslateQueries;
  export let showAutoTranslateToggle = D.showAutoTranslateToggle;
  export let temporalWindowSeconds = D.temporalWindowSeconds;
  export let temporalCandidateK = D.temporalCandidateK;
  export let videoPlayerModalMode = D.videoPlayerModalMode;
  export let imageModalScale = D.imageModalScale;
  export let slideshowModalScale = D.slideshowModalScale;
  export let modelSelectionPerStepEnabled = D.modelSelectionPerStepEnabled;
  export let defaultTextModel = D.defaultTextModel;
  export let defaultImageModel = D.defaultImageModel;
  export let relevanceFeedbackModel = D.relevanceFeedbackModel;
  export let videoQuality = D.videoQuality;
  // Video types declared by the dataserver /discovery, e.g. ["video", "video/medium"].
  export let videoQualityOptions = [];
  export let availableModels = [];
  export let videoBadgeOrientation = D.videoBadgeOrientation;

  const dispatch = createEventDispatcher();
  const FALLBACK_TEXT_MODEL = D.defaultTextModel;
  const FALLBACK_IMAGE_MODEL = D.defaultImageModel;

  let normalizedModelEntries = [];
  let textModelOptions = [];
  let imageModelOptions = [];

  $: normalizedModelEntries = (Array.isArray(availableModels) ? availableModels : [])
    .map((m) => normalizeAvailableModelEntry(m))
    .filter((m) => !!m);

  $: discoveredTextModels = Array.from(new Set(
    normalizedModelEntries.filter(supportsTextModel).map((m) => m.name).filter(Boolean)
  ));

  $: discoveredImageModels = Array.from(new Set(
    normalizedModelEntries.filter(supportsImageModel).map((m) => m.name).filter(Boolean)
  ));

  // Relevance feedback works in one model's embedding space: any discovered model.
  // Until the user picks one, the first of the list is used.
  $: relevanceFeedbackModelOptions = Array.from(new Set([...discoveredTextModels, ...discoveredImageModels]));
  $: effectiveRelevanceFeedbackModel = relevanceFeedbackModelOptions.includes(String(local.relevanceFeedbackModel || '').trim())
    ? String(local.relevanceFeedbackModel).trim()
    : (relevanceFeedbackModelOptions[0] || '');

  // Until the user picks one, the first video type of the /discovery list is used.
  $: safeVideoQualityOptions = (Array.isArray(videoQualityOptions) ? videoQualityOptions : [])
    .map((q) => String(q || '').trim())
    .filter(Boolean);
  $: effectiveVideoQuality = safeVideoQualityOptions.includes(String(local.videoQuality || '').trim())
    ? String(local.videoQuality).trim()
    : (safeVideoQualityOptions[0] || '');

  // "video" -> "Original", "video/medium" -> "Medium".
  function formatVideoQualityLabel(type) {
    const quality = String(type || '').split('/').slice(1).join('/');
    if (!quality) return 'Original';
    return quality.charAt(0).toUpperCase() + quality.slice(1);
  }

  $: textModelOptions = discoveredTextModels.length > 0
    ? discoveredTextModels
    : [FALLBACK_TEXT_MODEL];

  $: imageModelOptions = discoveredImageModels.length > 0
    ? discoveredImageModels
    : [FALLBACK_IMAGE_MODEL];

  function resolveSmartTextModelOption(options = []) {
    return (Array.isArray(options) ? options : [])
      .map((name) => String(name || '').trim())
      .find((name) => name.toLowerCase().startsWith(FALLBACK_TEXT_MODEL)) || '';
  }

  function buildLocalState() {
    return {
      theme,
      keyframeSize,
      contextKeyframeSize: contextKeyframeSize ?? keyframeSize,
      resultsPerGroup,
      queryResultK,
      resultsAutoFit,
      cacheEnabled,
      dedupeResults,
      // Rows being edited; `orig` is the saved name, to follow a renamed active service.
      apiServiceRows: (apiServices || []).map((svc) => ({ name: svc.name, url: svc.url, orig: svc.name })),
      activeApiServiceAtOpen: activeApiService,
      dataserverHostOverrideEnabled,
      dataserverHost,
      justifyResultRows,
      tupleIndicatorMode,
      videoBadgeOrientation,
      resultsetBadgeLabelMode,
      showLocalTimeInTitles,
      timeBadgeTimezoneOverride,
      virtualizationEnabled,
      virtualizationThreshold,
      dresEnabled,
      dresChallengeType,
      dresSubmitServer,
      dresUsername,
      dresPassword,
      dresMemberId,
      aiServicesToken,
      autoTranslateQueries,
      showAutoTranslateToggle,
      temporalWindowSeconds,
      temporalCandidateK,
      videoPlayerModalMode,
      imageModalScale,
      slideshowModalScale,
      modelSelectionPerStepEnabled,
      defaultTextModel,
      defaultImageModel,
      relevanceFeedbackModel,
      videoQuality
    };
  }

  let local = buildLocalState();
  let activeSettingsTab = 'search';
  let wasOpen = false;
  let themeTouched = false;
  let hasLocalEdits = false;
  let showDresPassword = false;
  let showAiServicesToken = false;
  let lastSyncedContextKeyframeSize = contextKeyframeSize;
  // Debounce the actual 'save' dispatch (store update + localStorage write + DRES
  // interaction log) so typing/dragging a numeric field doesn't fire it on every
  // keystroke. Local `bind:value={local.x}` state (and the direct --kf-size CSS
  // var updates for keyframe size) stay instant — only persisting is delayed.
  const SAVE_DEBOUNCE_MS = 200;
  let pendingSettings = null;
  let saveDebounceTimer = null;
  const settingsTabs = [
    { id: 'search', label: 'Search' },
    { id: 'appearance', label: 'Display' },
    { id: 'models', label: 'Models' },
    { id: 'dres', label: 'DRES' }
  ];

  $: if (isOpen && !hasLocalEdits) {
    local = buildLocalState();
  }

  $: if (isOpen && contextKeyframeSize !== lastSyncedContextKeyframeSize) {
    local = {
      ...local,
      contextKeyframeSize: contextKeyframeSize ?? keyframeSize
    };
    lastSyncedContextKeyframeSize = contextKeyframeSize;
  }
  
  $: if (isOpen && !wasOpen) {
    local = buildLocalState();
    hasLocalEdits = false;
    themeTouched = false;
    activeSettingsTab = 'search';
    showDresPassword = false;
    showAiServicesToken = false;
    lastSyncedContextKeyframeSize = contextKeyframeSize;
  }

  $: wasOpen = isOpen;

  function flushSave() {
    if (saveDebounceTimer) {
      clearTimeout(saveDebounceTimer);
      saveDebounceTimer = null;
    }
    if (pendingSettings) {
      dispatch('save', pendingSettings);
      pendingSettings = null;
    }
  }

  function close() {
    flushSave();
    dispatch('close');
  }

  function testDresConnection() {
    dispatch('testDres', {
      dresEnabled: !!local.dresEnabled,
      dresChallengeType: DRES_CHALLENGE_TYPES.includes(local.dresChallengeType) ? local.dresChallengeType : DRES_CHALLENGE_TYPES[0],
      dresSubmitServer: (local.dresSubmitServer ?? '').trim(),
      dresUsername: (local.dresUsername ?? '').trim(),
      dresPassword: local.dresPassword ?? '',
      dresMemberId: (local.dresMemberId ?? '').trim()
    });
  }

  function exportLogs(changeFolder = false) {
    dispatch('exportLogs', { changeFolder });
  }

  function deleteLogs() {
    dispatch('deleteLogs');
  }

  function save() {
    hasLocalEdits = true;
    const kf = Math.min(400, Math.max(80, Number(local.keyframeSize) || D.keyframeSize));
    const contextKf = Math.min(400, Math.max(80, Number(local.contextKeyframeSize) || D.contextKeyframeSize));
    const perGroup = Math.max(1, Number(local.resultsPerGroup) || D.resultsPerGroup);
    const safeQueryResultK = Math.min(MAX_QUERY_RESULT_K, Math.max(MIN_QUERY_RESULT_K, Math.floor(Number(local.queryResultK) || D.queryResultK)));
    const virtThreshold = Math.min(300, Math.max(10, Number(local.virtualizationThreshold) || D.virtualizationThreshold));
    const safeTemporalCandidateK = Math.min(MAX_TEMPORAL_CANDIDATE_K, Math.max(MIN_TEMPORAL_CANDIDATE_K, Math.floor(Number(local.temporalCandidateK) || D.temporalCandidateK)));
    const safeTemporalWindowSeconds = Math.min(MAX_TEMPORAL_WINDOW_SECONDS, Math.max(MIN_TEMPORAL_WINDOW_SECONDS, Number(local.temporalWindowSeconds) || D.temporalWindowSeconds));
    if (local.videoPlayerModalMode && !['profile', 'video', 'slideshow'].includes(local.videoPlayerModalMode)) {
      warnFallback('SettingsModal.save.videoPlayerModalMode', `Unrecognized videoPlayerModalMode "${local.videoPlayerModalMode}", using "profile".`, { value: local.videoPlayerModalMode });
    }
    const safeVideoPlayerModalMode = ['profile', 'video', 'slideshow'].includes(local.videoPlayerModalMode)
      ? local.videoPlayerModalMode
      : 'profile';
    const safeImageModalScale = Math.max(80, Math.round(Number(local.imageModalScale) || D.imageModalScale));
    const safeSlideshowModalScale = Math.max(80, Math.round(Number(local.slideshowModalScale) || D.slideshowModalScale));
    // Default models may be a combination (comma-separated): keep the ones the
    // active dataset offers, falling back as before when none is left.
    const safeDefaultTextModelRaw = formatModelList(parseModelList(local.defaultTextModel));
    const safeDefaultImageModelRaw = formatModelList(parseModelList(local.defaultImageModel));
    const availableTextDefaults = parseModelList(safeDefaultTextModelRaw).filter((m) => textModelOptions.includes(m));
    const availableImageDefaults = parseModelList(safeDefaultImageModelRaw).filter((m) => imageModelOptions.includes(m));
    if (safeDefaultTextModelRaw && discoveredTextModels.length > 0 && availableTextDefaults.length === 0) {
      warnFallback('SettingsModal.save.defaultTextModel', `Selected text model "${safeDefaultTextModelRaw}" is not available for the active dataset; falling back to a discovered model.`, { value: safeDefaultTextModelRaw, available: textModelOptions });
    }
    if (safeDefaultImageModelRaw && discoveredImageModels.length > 0 && availableImageDefaults.length === 0) {
      warnFallback('SettingsModal.save.defaultImageModel', `Selected image model "${safeDefaultImageModelRaw}" is not available for the active dataset; falling back to a discovered model.`, { value: safeDefaultImageModelRaw, available: imageModelOptions });
    }
    const smartTextModelOption = resolveSmartTextModelOption(textModelOptions);
    const safeDefaultTextModel = discoveredTextModels.length === 0
      ? (safeDefaultTextModelRaw || FALLBACK_TEXT_MODEL)
      : (safeDefaultTextModelRaw.toLowerCase() === FALLBACK_TEXT_MODEL && smartTextModelOption)
      ? smartTextModelOption
      : availableTextDefaults.length > 0
      ? formatModelList(availableTextDefaults)
      : (smartTextModelOption || textModelOptions[0] || FALLBACK_TEXT_MODEL);
    const safeDefaultImageModel = discoveredImageModels.length === 0
      ? (safeDefaultImageModelRaw || FALLBACK_IMAGE_MODEL)
      : availableImageDefaults.length > 0
      ? formatModelList(availableImageDefaults)
      : (imageModelOptions[0] || FALLBACK_IMAGE_MODEL);
    if (local.tupleIndicatorMode && !['badge+bar', 'badge', 'none'].includes(local.tupleIndicatorMode)) {
      warnFallback('SettingsModal.save.tupleIndicatorMode', `Unrecognized tupleIndicatorMode "${local.tupleIndicatorMode}", using "badge+bar".`, { value: local.tupleIndicatorMode });
    }
    const safeTupleIndicatorMode = ['badge+bar', 'badge', 'none'].includes(local.tupleIndicatorMode)
      ? local.tupleIndicatorMode
      : 'badge+bar';
    if (local.resultsetBadgeLabelMode && !['both', 'id', 'date'].includes(local.resultsetBadgeLabelMode)) {
      warnFallback('SettingsModal.save.resultsetBadgeLabelMode', `Unrecognized resultsetBadgeLabelMode "${local.resultsetBadgeLabelMode}", using "both".`, { value: local.resultsetBadgeLabelMode });
    }
    const safeResultsetBadgeLabelMode = ['both', 'id', 'date'].includes(local.resultsetBadgeLabelMode)
      ? local.resultsetBadgeLabelMode
      : 'both';
    if (local.timeBadgeTimezoneOverride && !['profile', 'utc', 'local'].includes(local.timeBadgeTimezoneOverride)) {
      warnFallback('SettingsModal.save.timeBadgeTimezoneOverride', `Unrecognized timeBadgeTimezoneOverride "${local.timeBadgeTimezoneOverride}", using "profile".`, { value: local.timeBadgeTimezoneOverride });
    }
    const safeTimeBadgeTimezoneOverride = ['profile', 'utc', 'local'].includes(local.timeBadgeTimezoneOverride)
      ? local.timeBadgeTimezoneOverride
      : 'profile';
    const currentTheme = ['default', 'dark', 'light'].includes(theme) ? theme : 'default';
    if (themeTouched && local.theme && !['default', 'dark', 'light'].includes(local.theme)) {
      warnFallback('SettingsModal.save.theme', `Unrecognized theme "${local.theme}", keeping "${currentTheme}".`, { value: local.theme });
    }
    const safeTheme = themeTouched
      ? (['default', 'dark', 'light'].includes(local.theme) ? local.theme : currentTheme)
      : currentTheme;
    if (local.videoBadgeOrientation && !['horizontal', 'vertical'].includes(local.videoBadgeOrientation)) {
      warnFallback('SettingsModal.save.videoBadgeOrientation', `Unrecognized videoBadgeOrientation "${local.videoBadgeOrientation}", using "horizontal".`, { value: local.videoBadgeOrientation });
    }
    const safeVideoBadgeOrientation = ['horizontal', 'vertical'].includes(local.videoBadgeOrientation) ? local.videoBadgeOrientation : 'horizontal';
    if (local.dresChallengeType && !DRES_CHALLENGE_TYPES.includes(local.dresChallengeType)) {
      warnFallback('SettingsModal.save.dresChallengeType', `Unrecognized dresChallengeType "${local.dresChallengeType}", using "${DRES_CHALLENGE_TYPES[0]}".`, { value: local.dresChallengeType });
    }
    const safeDresChallengeType = DRES_CHALLENGE_TYPES.includes(local.dresChallengeType) ? local.dresChallengeType : DRES_CHALLENGE_TYPES[0];

    const newSettings = {
      theme: safeTheme,
      keyframeSize: kf,
      contextKeyframeSize: contextKf,
      resultsPerGroup: perGroup,
      queryResultK: safeQueryResultK,
      resultsAutoFit: true,
      cacheEnabled: !!local.cacheEnabled,
      dedupeResults: !!local.dedupeResults,
      // Services only once every row is valid; until then the saved ones stay.
      ...(validateApiServices(local.apiServiceRows || []).some(Boolean) ? {} : servicesPatch(local.apiServiceRows)),
      dataserverHostOverrideEnabled: !!local.dataserverHostOverrideEnabled,
      dataserverHost: String(local.dataserverHost ?? '').trim(),
      justifyResultRows: !!local.justifyResultRows,
      tupleIndicatorMode: safeTupleIndicatorMode,
      videoBadgeOrientation: safeVideoBadgeOrientation,
      resultsetBadgeLabelMode: safeResultsetBadgeLabelMode,
      showLocalTimeInTitles: !!local.showLocalTimeInTitles,
      timeBadgeTimezoneOverride: safeTimeBadgeTimezoneOverride,
      virtualizationEnabled: !!local.virtualizationEnabled,
      virtualizationThreshold: virtThreshold,
      dresEnabled: !!local.dresEnabled,
      dresChallengeType: safeDresChallengeType,
      dresSubmitServer: (local.dresSubmitServer ?? '').trim(),
      dresUsername: (local.dresUsername ?? '').trim(),
      dresPassword: local.dresPassword ?? '',
      dresMemberId: (local.dresMemberId ?? '').trim(),
      aiServicesToken: String(local.aiServicesToken ?? '').trim(),
      autoTranslateQueries: !!local.autoTranslateQueries,
      showAutoTranslateToggle: !!local.showAutoTranslateToggle,
      temporalWindowSeconds: safeTemporalWindowSeconds,
      temporalCandidateK: safeTemporalCandidateK,
      videoPlayerModalMode: safeVideoPlayerModalMode,
      imageModalScale: safeImageModalScale,
      slideshowModalScale: safeSlideshowModalScale,
      modelSelectionPerStepEnabled: !!local.modelSelectionPerStepEnabled,
      defaultTextModel: safeDefaultTextModel,
      defaultImageModel: safeDefaultImageModel,
      relevanceFeedbackModel: String(local.relevanceFeedbackModel || '').trim(),
      videoQuality: String(local.videoQuality || '').trim()
    };

    pendingSettings = newSettings;
    if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
    saveDebounceTimer = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
  }

  $: serviceRowErrors = validateApiServices(local.apiServiceRows || []);

  function servicesPatch(rows = []) {
    const active = normalizeServiceName(local.activeApiServiceAtOpen);
    const activeRow = active ? rows.find((row) => row.orig === active) : null;
    return {
      apiServices: normalizeApiServices(rows),
      // A renamed active service stays active; a removed one falls back to the built-in.
      activeApiService: activeRow ? normalizeServiceName(activeRow.name) : ''
    };
  }

  function addServiceRow() {
    local.apiServiceRows = [...(local.apiServiceRows || []), { name: '', url: '', orig: '' }];
    hasLocalEdits = true;
  }

  function removeServiceRow(index) {
    local.apiServiceRows = (local.apiServiceRows || []).filter((_, i) => i !== index);
    save();
  }

  function adjustNumber(field, delta, min, max) {
    const current = Number(local[field]);
    const base = Number.isFinite(current) ? current : min;
    const next = Math.min(max, Math.max(min, base + delta));
    local[field] = next;

    if (field === 'keyframeSize') {
      document.documentElement.style.setProperty('--kf-size', `${next}px`);
      document.documentElement.style.setProperty('--min-card-w', `${Math.round(next * 1.1)}px`);
    }

    save();
  }

  function handleTemporalWindowInput(event) {
    hasLocalEdits = true;
    const raw = String(event?.currentTarget?.value ?? '');
    if (raw.trim() === '') {
      // Allow clearing the field while typing; commit happens on blur.
      local.temporalWindowSeconds = '';
      return;
    }

    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;

    local.temporalWindowSeconds = Math.min(MAX_TEMPORAL_WINDOW_SECONDS, Math.max(MIN_TEMPORAL_WINDOW_SECONDS, Math.trunc(parsed)));
    save();
  }

  function commitTemporalWindowInput() {
    const parsed = Number(local.temporalWindowSeconds);
    local.temporalWindowSeconds = Number.isFinite(parsed)
      ? Math.min(MAX_TEMPORAL_WINDOW_SECONDS, Math.max(MIN_TEMPORAL_WINDOW_SECONDS, Math.trunc(parsed)))
      : D.temporalWindowSeconds;
    save();
  }

  function handleKeyframeSizeInput(event) {
    hasLocalEdits = true;
    const raw = String(event?.currentTarget?.value ?? '');
    if (raw.trim() === '') {
      local.keyframeSize = '';
      return;
    }

    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;

    local.keyframeSize = Math.min(400, Math.trunc(parsed));

    // Keep live preview responsive only when value is in a sensible visual range.
    if (local.keyframeSize >= 80 && local.keyframeSize <= 400) {
      document.documentElement.style.setProperty('--kf-size', `${local.keyframeSize}px`);
      document.documentElement.style.setProperty('--min-card-w', `${Math.round(local.keyframeSize * 1.1)}px`);
      save();
    }
  }

  function commitKeyframeSizeInput() {
    const parsed = Number(local.keyframeSize);
    const safe = Number.isFinite(parsed)
      ? Math.min(400, Math.max(80, Math.trunc(parsed)))
      : D.keyframeSize;

    local.keyframeSize = safe;
    document.documentElement.style.setProperty('--kf-size', `${safe}px`);
    document.documentElement.style.setProperty('--min-card-w', `${Math.round(safe * 1.1)}px`);
    save();
  }

  function handleContextKeyframeSizeInput(event) {
    hasLocalEdits = true;
    const raw = String(event?.currentTarget?.value ?? '');
    if (raw.trim() === '') {
      local.contextKeyframeSize = '';
      return;
    }

    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;

    local.contextKeyframeSize = Math.min(400, Math.trunc(parsed));
    if (local.contextKeyframeSize >= 80 && local.contextKeyframeSize <= 400) {
      save();
    }
  }

  function commitContextKeyframeSizeInput() {
    const parsed = Number(local.contextKeyframeSize);
    local.contextKeyframeSize = Number.isFinite(parsed)
      ? Math.min(400, Math.max(80, Math.trunc(parsed)))
      : D.contextKeyframeSize;
    save();
  }
</script>

<!-- Template invariato, cambiano solo i binding on:input e on:change -->
{#if isOpen}
  <!-- svelte-ignore a11y-no-static-element-interactions -->
  <div use:focusTrap class="fixed inset-0 z-50 flex items-center justify-center p-4">
    <button
      type="button"
      class="absolute inset-0 bg-black/50 backdrop-blur-sm"
      on:click={close}
      aria-label="Close settings"
    ></button>
    
    <div class="relative bg-white rounded-xl shadow-2xl w-full max-w-lg h-[66vh] max-h-[36rem] min-h-[24rem] flex flex-col overflow-hidden">
      <div class="px-5 py-3 border-b border-gray-200 flex items-center justify-between">
        <div class="flex items-center space-x-2">
          <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5 text-blue-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01c.23.56.78.92 1.39 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
          <h3 class="text-lg font-semibold text-gray-800">Settings</h3>
        </div>
        <button class="p-1.5 rounded-lg hover:bg-gray-100 transition-colors" on:click={close} aria-label="Close">
          <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5 text-gray-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M18 6L6 18M6 6l12 12"/>
          </svg>
        </button>
      </div>

      <div class="px-5 pt-2 pb-0 border-b {local.theme === 'dark' ? 'border-slate-700 bg-transparent' : 'border-gray-200 bg-transparent'}">
        <div class="flex items-end gap-1 overflow-x-auto">
          {#each settingsTabs as tab}
            <button
              type="button"
              class="px-3 py-1 rounded-t-md text-[11px] font-medium border transition-colors whitespace-nowrap {activeSettingsTab === tab.id
                ? (local.theme === 'dark'
                  ? 'bg-slate-900 text-slate-100 border-slate-600 border-b-slate-900'
                  : 'bg-white text-gray-800 border-gray-300 border-b-white shadow-[0_-1px_0_rgba(255,255,255,0.65)_inset]')
                : (local.theme === 'dark'
                  ? 'bg-transparent text-slate-400 border-transparent hover:bg-slate-800/60 hover:text-slate-200'
                  : 'bg-transparent text-gray-500 border-transparent hover:bg-gray-100 hover:text-gray-700')}"
              on:click={() => (activeSettingsTab = tab.id)}
              aria-pressed={activeSettingsTab === tab.id}
            >
              {tab.label}
            </button>
          {/each}
        </div>
      </div>

      <div class="px-5 py-4 overflow-y-auto">
        {#if activeSettingsTab === 'appearance'}
          <div class="space-y-3">
            <h4 class="text-xs font-semibold text-gray-500 uppercase tracking-wider">Display</h4>

            <div class="flex items-center justify-between py-2">
              <label for="settings-theme" class="ui-settings-label text-sm font-medium text-gray-700">Theme</label>
              <select
                id="settings-theme"
                class="ui-settings-input ui-settings-select w-36 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                bind:value={local.theme}
                on:change={() => {
                  themeTouched = true;
                  save();
                }}
              >
                <option value="default">Dark sidebar</option>
                <option value="dark">Dark</option>
                <option value="light">Light</option>
              </select>
            </div>

            <div class="flex items-center justify-between py-2">
              <label for="settings-toolbar-position" class="ui-settings-label text-sm font-medium text-gray-700">Toolbar position</label>
              <select
                id="settings-toolbar-position"
                class="ui-settings-input ui-settings-select w-36 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                value={$tabsPosition}
                on:change={(e) => tabsPosition.set(e.currentTarget.value)}
              >
                <option value="top">Top</option>
                <option value="left">Left</option>
                <option value="right">Right</option>
              </select>
            </div>

            <div class="flex items-center justify-between py-2">
              <label for="settings-keyframe-size" class="ui-settings-label text-sm font-medium text-gray-700">Keyframe size</label>
              <div class="flex items-center space-x-2">
                <div class="relative">
                  <input
                    id="settings-keyframe-size"
                    type="number"
                    min="80"
                    max="400"
                    step="10"
                    class="ui-settings-input w-20 pr-7 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                    bind:value={local.keyframeSize}
                    on:input={handleKeyframeSizeInput}
                    on:blur={commitKeyframeSizeInput}
                  />
                  <div class="ui-settings-stepper">
                    <button type="button" class="ui-settings-stepper-btn" aria-label="Increase keyframe size" on:click={() => adjustNumber('keyframeSize', 10, 80, 400)}>
                      <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 14l6-6 6 6"/></svg>
                    </button>
                    <button type="button" class="ui-settings-stepper-btn" aria-label="Decrease keyframe size" on:click={() => adjustNumber('keyframeSize', -10, 80, 400)}>
                      <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 10l6 6 6-6"/></svg>
                    </button>
                  </div>
                </div>
                <span class="ui-settings-unit text-xs text-gray-500">px</span>
              </div>
            </div>

            <div class="flex items-center justify-between py-2">
              <label for="settings-context-keyframe-size" class="ui-settings-label text-sm font-medium text-gray-700">Context image size</label>
              <div class="flex items-center space-x-2">
                <div class="relative">
                  <input
                    id="settings-context-keyframe-size"
                    type="number"
                    min="80"
                    max="400"
                    step="10"
                    class="ui-settings-input w-20 pr-7 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                    bind:value={local.contextKeyframeSize}
                    on:input={handleContextKeyframeSizeInput}
                    on:blur={commitContextKeyframeSizeInput}
                  />
                  <div class="ui-settings-stepper">
                    <button type="button" class="ui-settings-stepper-btn" aria-label="Increase context image size" on:click={() => adjustNumber('contextKeyframeSize', 10, 80, 400)}>
                      <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 14l6-6 6 6"/></svg>
                    </button>
                    <button type="button" class="ui-settings-stepper-btn" aria-label="Decrease context image size" on:click={() => adjustNumber('contextKeyframeSize', -10, 80, 400)}>
                      <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 10l6 6 6-6"/></svg>
                    </button>
                  </div>
                </div>
                <span class="ui-settings-unit text-xs text-gray-500">px</span>
              </div>
            </div>

            <div class="flex items-center justify-between py-2">
              <label for="settings-results-per-row" class="ui-settings-label text-sm font-medium text-gray-700">Results per group</label>
              <div class="flex items-center">
                <div class="relative">
                  <input
                    id="settings-results-per-row"
                    type="number"
                    min="1"
                    step="1"
                    class="ui-settings-input w-16 pr-7 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
                    bind:value={local.resultsPerGroup}
                    on:input={(e) => {
                      const n = Math.max(1, Number(e.currentTarget.value) || D.resultsPerGroup);
                      local.resultsPerGroup = n;
                      save();
                    }}
                  />
                  <div class="ui-settings-stepper">
                    <button type="button" class="ui-settings-stepper-btn" aria-label="Increase results per group" on:click={() => adjustNumber('resultsPerGroup', 1, 1, Number.MAX_SAFE_INTEGER)}>
                      <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 14l6-6 6 6"/></svg>
                    </button>
                    <button type="button" class="ui-settings-stepper-btn" aria-label="Decrease results per group" on:click={() => adjustNumber('resultsPerGroup', -1, 1, Number.MAX_SAFE_INTEGER)}>
                      <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 10l6 6 6-6"/></svg>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <p class="ui-settings-hint -mt-1 mb-1 text-[11px] text-gray-500">
              Applies to grouped modes (date, hour, metadata): max items shown per group row.
            </p>

            <div class="flex items-center justify-between py-2">
              <label for="settings-justify-result-rows" class="ui-settings-label text-sm font-medium text-gray-700">Justify result rows</label>
              <input
                id="settings-justify-result-rows"
                type="checkbox"
                class="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-2 focus:ring-blue-500"
                bind:checked={local.justifyResultRows}
                on:change={() => save()}
              />
            </div>

            <h4 class="text-xs font-semibold text-gray-500 uppercase tracking-wider pt-2">Media display</h4>

            <div class="flex items-center justify-between py-2">
              <label for="settings-video-badge-orientation" class="ui-settings-label text-sm font-medium text-gray-700">Video badge</label>
              <select
                id="settings-video-badge-orientation"
                class="ui-settings-input ui-settings-select w-36 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                bind:value={local.videoBadgeOrientation}
                on:change={() => save()}
              >
                <option value="vertical">Vertical</option>
                <option value="horizontal">Horizontal</option>
              </select>
            </div>

            <div class="flex items-center justify-between py-2">
              <label for="settings-tuple-indicator-mode" class="ui-settings-label text-sm font-medium text-gray-700">Tuple indicator</label>
              <select
                id="settings-tuple-indicator-mode"
                class="ui-settings-input ui-settings-select w-44 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                bind:value={local.tupleIndicatorMode}
                on:change={() => save()}
              >
                <option value="badge+bar">Badge + side bar</option>
                <option value="badge">Badge only</option>
                <option value="none">None</option>
              </select>
            </div>

            <div class="flex items-center justify-between py-2">
              <label for="settings-resultset-badge-label-mode" class="ui-settings-label text-sm font-medium text-gray-700">Resultset badge label</label>
              <select
                id="settings-resultset-badge-label-mode"
                class="ui-settings-input ui-settings-select w-44 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                bind:value={local.resultsetBadgeLabelMode}
                on:change={() => save()}
              >
                <option value="both">ID + date</option>
                <option value="id">ID only</option>
                <option value="date">Date only</option>
              </select>
            </div>

            <div class="flex items-center justify-between py-2">
              <label for="settings-local-time-titles" class="ui-settings-label text-sm font-medium text-gray-700">Local time in titles</label>
              <input
                id="settings-local-time-titles"
                type="checkbox"
                class="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-2 focus:ring-blue-500"
                bind:checked={local.showLocalTimeInTitles}
                on:change={() => save()}
              />
            </div>

            <div class="flex items-center justify-between py-2">
              <label for="settings-time-badge-timezone" class="ui-settings-label text-sm font-medium text-gray-700">Time badge timezone</label>
              <select
                id="settings-time-badge-timezone"
                class="ui-settings-input ui-settings-select w-44 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                bind:value={local.timeBadgeTimezoneOverride}
                on:change={() => save()}
              >
                <option value="profile">Use profile</option>
                <option value="utc">Force UTC</option>
                <option value="local">Force local (dataset UTC offset)</option>
              </select>
            </div>
            <p class="ui-settings-hint -mt-1 mb-1 text-[11px] text-gray-500">
              Profile follows runtime config; UTC ignores offsets; Local applies the dataset's configured UTC offset field when available.
            </p>

            <div class="flex items-center justify-between py-2">
              <label for="settings-video-player-modal-mode" class="ui-settings-label text-sm font-medium text-gray-700">Player modal mode (testing)</label>
              <select
                id="settings-video-player-modal-mode"
                class="ui-settings-input ui-settings-select w-44 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                bind:value={local.videoPlayerModalMode}
                on:change={() => save()}
              >
                <option value="profile">Use runtime profile</option>
                <option value="video">Force video player</option>
                <option value="slideshow">Force slideshow</option>
              </select>
            </div>

            {#if safeVideoQualityOptions.length > 0}
              <div class="flex items-center justify-between py-2">
                <label for="settings-video-quality" class="ui-settings-label text-sm font-medium text-gray-700">Video quality</label>
                <select
                  id="settings-video-quality"
                  class="ui-settings-input ui-settings-select w-44 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                  value={effectiveVideoQuality}
                  on:change={(e) => { local.videoQuality = e.currentTarget.value; save(); }}
                >
                  {#each safeVideoQualityOptions as q}
                    <option value={q}>{formatVideoQualityLabel(q)}</option>
                  {/each}
                </select>
              </div>
              <p class="ui-settings-hint -mt-1 mb-1 text-[11px] text-gray-500">
                Rendition served by the dataserver for the video player and previews. Applies to the next video opened.
              </p>
            {/if}

            <div class="flex items-center justify-between py-2">
              <label for="settings-image-modal-scale" class="ui-settings-label text-sm font-medium text-gray-700">Image preview size (px)</label>
              <div class="relative">
                <input
                  id="settings-image-modal-scale"
                  type="number"
                  min="80"
                  step="10"
                  class="ui-settings-input w-24 pr-7 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                  bind:value={local.imageModalScale}
                  on:input={() => save()}
                />
                <div class="ui-settings-stepper">
                  <button type="button" class="ui-settings-stepper-btn" aria-label="Increase image modal size" on:click={() => adjustNumber('imageModalScale', 10, 80, Number.MAX_SAFE_INTEGER)}>
                    <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 14l6-6 6 6"/></svg>
                  </button>
                  <button type="button" class="ui-settings-stepper-btn" aria-label="Decrease image modal size" on:click={() => adjustNumber('imageModalScale', -10, 80, Number.MAX_SAFE_INTEGER)}>
                    <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 10l6 6 6-6"/></svg>
                  </button>
                </div>
              </div>
            </div>

            <div class="flex items-center justify-between py-2">
              <label for="settings-slideshow-modal-scale" class="ui-settings-label text-sm font-medium text-gray-700">Slideshow / video size (px)</label>
              <div class="relative">
                <input
                  id="settings-slideshow-modal-scale"
                  type="number"
                  min="80"
                  step="10"
                  class="ui-settings-input w-24 pr-7 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                  bind:value={local.slideshowModalScale}
                  on:input={() => save()}
                />
                <div class="ui-settings-stepper">
                  <button type="button" class="ui-settings-stepper-btn" aria-label="Increase slideshow and video size" on:click={() => adjustNumber('slideshowModalScale', 10, 80, Number.MAX_SAFE_INTEGER)}>
                    <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 14l6-6 6 6"/></svg>
                  </button>
                  <button type="button" class="ui-settings-stepper-btn" aria-label="Decrease slideshow and video size" on:click={() => adjustNumber('slideshowModalScale', -10, 80, Number.MAX_SAFE_INTEGER)}>
                    <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 10l6 6 6-6"/></svg>
                  </button>
                </div>
              </div>
            </div>
          </div>
        {/if}

        {#if activeSettingsTab === 'search'}
          <div class="space-y-3">
            <h4 class="text-xs font-semibold text-gray-500 uppercase tracking-wider">Query behavior</h4>

            <div class="flex items-center justify-between py-2">
              <label for="settings-query-result-k" class="ui-settings-label text-sm font-medium text-gray-700">Max results per query</label>
              <div class="relative">
                <input
                  id="settings-query-result-k"
                  type="number"
                  min={MIN_QUERY_RESULT_K}
                  max={MAX_QUERY_RESULT_K}
                  step="100"
                  class="ui-settings-input w-28 pr-7 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                  bind:value={local.queryResultK}
                  on:input={(e) => {
                    const n = Math.min(MAX_QUERY_RESULT_K, Math.max(MIN_QUERY_RESULT_K, Math.floor(Number(e.currentTarget.value) || D.queryResultK)));
                    local.queryResultK = n;
                    save();
                  }}
                />
                <div class="ui-settings-stepper">
                  <button type="button" class="ui-settings-stepper-btn" aria-label="Increase max results per query" on:click={() => adjustNumber('queryResultK', 100, MIN_QUERY_RESULT_K, MAX_QUERY_RESULT_K)}>
                    <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 14l6-6 6 6"/></svg>
                  </button>
                  <button type="button" class="ui-settings-stepper-btn" aria-label="Decrease max results per query" on:click={() => adjustNumber('queryResultK', -100, MIN_QUERY_RESULT_K, MAX_QUERY_RESULT_K)}>
                    <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 10l6 6 6-6"/></svg>
                  </button>
                </div>
              </div>
            </div>

            <p class="ui-settings-hint -mt-1 mb-1 text-[11px] text-gray-500">
              Number of results returned to the interface and written to the logs. The higher it is, the slower the search. Default: 10,000.
            </p>

            <h4 class="text-xs font-semibold text-gray-500 uppercase tracking-wider pt-2">Temporal search</h4>
            <p class="ui-settings-hint -mt-2 text-[11px] text-gray-500">
              Used by queries with more than one step (<b>Describe Next Scene</b>): each step is searched on its own, then the results are matched in time to find videos where the scenes appear in order.
            </p>

            <div class="flex items-center justify-between py-2">
              <label for="settings-temporal-candidate-k" class="ui-settings-label text-sm font-medium text-gray-700">Candidate results per step</label>
              <div class="relative">
                <input
                  id="settings-temporal-candidate-k"
                  type="number"
                  min={MIN_TEMPORAL_CANDIDATE_K}
                  max={MAX_TEMPORAL_CANDIDATE_K}
                  step="1000"
                  class="ui-settings-input w-28 pr-7 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                  bind:value={local.temporalCandidateK}
                  on:input={(e) => {
                    const n = Math.min(MAX_TEMPORAL_CANDIDATE_K, Math.max(MIN_TEMPORAL_CANDIDATE_K, Math.floor(Number(e.currentTarget.value) || D.temporalCandidateK)));
                    local.temporalCandidateK = n;
                    save();
                  }}
                />
                <div class="ui-settings-stepper">
                  <button type="button" class="ui-settings-stepper-btn" aria-label="Increase candidate results per step" on:click={() => adjustNumber('temporalCandidateK', 1000, MIN_TEMPORAL_CANDIDATE_K, MAX_TEMPORAL_CANDIDATE_K)}>
                    <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 14l6-6 6 6"/></svg>
                  </button>
                  <button type="button" class="ui-settings-stepper-btn" aria-label="Decrease candidate results per step" on:click={() => adjustNumber('temporalCandidateK', -1000, MIN_TEMPORAL_CANDIDATE_K, MAX_TEMPORAL_CANDIDATE_K)}>
                    <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 10l6 6 6-6"/></svg>
                  </button>
                </div>
              </div>
            </div>

            <p class="ui-settings-hint -mt-1 mb-1 text-[11px] text-gray-500">
              How many results each step keeps before the steps are matched in time. Larger sets lower the risk of missing a match, but make the search slower. Default: 10,000.
            </p>

            <div class="flex items-center justify-between py-2">
              <label for="settings-temporal-window-seconds" class="ui-settings-label text-sm font-medium text-gray-700">Temporal window (seconds)</label>
              <div class="relative">
                <input
                  id="settings-temporal-window-seconds"
                  type="number"
                  min={MIN_TEMPORAL_WINDOW_SECONDS}
                  max={MAX_TEMPORAL_WINDOW_SECONDS}
                  step="1"
                  class="ui-settings-input w-24 pr-7 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                  bind:value={local.temporalWindowSeconds}
                  on:input={handleTemporalWindowInput}
                  on:blur={commitTemporalWindowInput}
                />
                <div class="ui-settings-stepper">
                  <button type="button" class="ui-settings-stepper-btn" aria-label="Increase temporal window" on:click={() => adjustNumber('temporalWindowSeconds', 1, MIN_TEMPORAL_WINDOW_SECONDS, MAX_TEMPORAL_WINDOW_SECONDS)}>
                    <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 14l6-6 6 6"/></svg>
                  </button>
                  <button type="button" class="ui-settings-stepper-btn" aria-label="Decrease temporal window" on:click={() => adjustNumber('temporalWindowSeconds', -1, MIN_TEMPORAL_WINDOW_SECONDS, MAX_TEMPORAL_WINDOW_SECONDS)}>
                    <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 10l6 6 6-6"/></svg>
                  </button>
                </div>
              </div>
            </div>

            <p class="ui-settings-hint -mt-1 mb-1 text-[11px] text-gray-500">
              Maximum time between two consecutive steps for them to count as the same sequence: a short window finds scenes close together, a long one also allows scenes far apart. The default depends on the collection.
            </p>

            <h4 class="text-xs font-semibold text-gray-500 uppercase tracking-wider pt-2">Translation</h4>

            <div class="flex items-center justify-between py-2">
              <label for="settings-auto-translate-toggle" class="ui-settings-label text-sm font-medium text-gray-700">Enable auto-translate</label>
              <input
                id="settings-auto-translate-toggle"
                type="checkbox"
                bind:checked={local.showAutoTranslateToggle}
                on:change={() => save()}
                class="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
              />
            </div>

            <h4 class="text-xs font-semibold text-gray-500 uppercase tracking-wider pt-2">Result handling</h4>

            <div class="flex items-center justify-between py-2">
              <label for="settings-cache-enabled" class="ui-settings-label text-sm font-medium text-gray-700">Enable search cache</label>
              <input
                id="settings-cache-enabled"
                type="checkbox"
                class="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-2 focus:ring-blue-500"
                bind:checked={local.cacheEnabled}
                on:change={() => save()}
              />
            </div>

            <div class="flex items-center justify-between py-2">
              <label for="settings-dedupe-results" class="ui-settings-label text-sm font-medium text-gray-700">Remove duplicate result IDs</label>
              <input
                id="settings-dedupe-results"
                type="checkbox"
                class="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-2 focus:ring-blue-500"
                bind:checked={local.dedupeResults}
                on:change={() => save()}
              />
            </div>

            <p class="ui-settings-hint -mt-1 mb-1 text-[11px] text-gray-500">
              When disabled, all results are shown even with repeated imgId values.
            </p>

            <h4 class="text-xs font-semibold text-gray-500 uppercase tracking-wider pt-2">Advanced network</h4>

            <div>
              <div class="mb-1 flex items-center justify-between">
                <span class="ui-settings-label text-sm font-medium text-gray-700">Collections</span>
                <button
                  type="button"
                  class="ui-settings-input px-2 py-0.5 text-xs border border-gray-300 rounded-md hover:border-blue-400 bg-white text-gray-700"
                  on:click={addServiceRow}
                >+ Add</button>
              </div>
              <p class="ui-settings-hint mb-2 text-[11px] text-gray-500">
                One core/search API service per collection (dataset), chosen from the toolbar. <b>{DEFAULT_API_SERVICE_NAME}</b> is the built-in
                service ({VISIONE_SERVICES_URL}). In use: <b>{loadedApiService}</b>; changes to it apply after switching or reloading.
              </p>
              {#each local.apiServiceRows as row, i}
                <div class="flex items-center gap-1.5 mb-1">
                  <input
                    type="text"
                    placeholder="name"
                    aria-label="Collection name"
                    class="ui-settings-input w-28 shrink-0 px-2 py-1 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white text-gray-900"
                    bind:value={row.name}
                    on:input={() => save()}
                  />
                  <input
                    type="text"
                    placeholder="https://host:port"
                    aria-label="Collection API service URL"
                    class="ui-settings-input min-w-0 flex-1 px-2 py-1 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white text-gray-900"
                    bind:value={row.url}
                    on:input={() => save()}
                  />
                  <button
                    type="button"
                    class="shrink-0 p-1 text-gray-500 hover:text-red-600"
                    title="Remove collection"
                    aria-label="Remove collection"
                    on:click={() => removeServiceRow(i)}
                  >
                    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
                  </button>
                </div>
                {#if serviceRowErrors[i]}
                  <p class="mb-1 text-[11px] text-red-600">{serviceRowErrors[i]}</p>
                {/if}
              {/each}
              {#if serviceRowErrors.some(Boolean)}
                <p class="text-[11px] text-red-600">Collections are not saved until every row is fixed.</p>
              {/if}
            </div>

            <div>
              <label for="settings-ai-services-token" class="ui-settings-label block text-sm font-medium mb-1">AI services token</label>
              <div class="relative">
                <input
                  id="settings-ai-services-token"
                  type={showAiServicesToken ? 'text' : 'password'}
                  autocomplete="off"
                  spellcheck="false"
                  class="ui-settings-input w-full pr-10 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                  bind:value={local.aiServicesToken}
                  on:input={() => save()}
                />
                <button
                  type="button"
                  class="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-500 hover:text-gray-700"
                  on:click={() => (showAiServicesToken = !showAiServicesToken)}
                  aria-label={showAiServicesToken ? 'Hide AI services token' : 'Show AI services token'}
                  title={showAiServicesToken ? 'Hide token' : 'Show token'}
                >
                  {#if showAiServicesToken}
                    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-5 0-9.27-3.11-11-7.5a11.8 11.8 0 0 1 5.08-5.94"/>
                      <path d="M10.58 10.58a2 2 0 1 0 2.83 2.83"/>
                      <path d="M1 1l22 22"/>
                      <path d="M9.88 4.24A10.94 10.94 0 0 1 12 4c5 0 9.27 3.11 11 7.5a11.78 11.78 0 0 1-1.67 2.68"/>
                    </svg>
                  {:else}
                    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/>
                      <circle cx="12" cy="12" r="3"/>
                    </svg>
                  {/if}
                </button>
              </div>
              <p class="ui-settings-hint mt-1 text-[11px] text-gray-500">
                Bearer token sent to the translator (/translate) and the QA agent (/qa). Without it, auto-translate and the agent are disabled.
              </p>
            </div>

            <div>
              <div class="mb-2 flex items-center justify-between">
                <label for="settings-dataserver-host-override-enabled" class="ui-settings-label text-sm font-medium text-gray-700">Enable dataserver override</label>
                <input
                  id="settings-dataserver-host-override-enabled"
                  type="checkbox"
                  class="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-2 focus:ring-blue-500"
                  bind:checked={local.dataserverHostOverrideEnabled}
                  on:change={() => save()}
                />
              </div>
              <label for="settings-dataserver-host" class="ui-settings-label block text-sm font-medium mb-1">Dataserver host override</label>
              <input
                id="settings-dataserver-host"
                type="text"
                placeholder={VISIONE_BASE_URL}
                class="ui-settings-input w-full px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                bind:value={local.dataserverHost}
                disabled={!local.dataserverHostOverrideEnabled}
                on:input={() => save()}
              />
              <p class="ui-settings-hint mt-1 text-[11px] text-gray-500">
                Used to build media URLs. Leave empty to use default_dataserver from core /discovery.
              </p>
            </div>

            <h4 class="text-xs font-semibold text-gray-500 uppercase tracking-wider pt-2">Performance</h4>

            <div class="flex items-center justify-between py-2">
              <label for="virtualization-enabled" class="ui-settings-label text-sm font-medium text-gray-700">Virtualize results</label>
              <input
                id="virtualization-enabled"
                type="checkbox"
                class="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-2 focus:ring-blue-500"
                bind:checked={local.virtualizationEnabled}
                on:change={() => save()}
              />
            </div>

            <div class="flex items-center justify-between py-2">
              <label for="virtualization-threshold" class="ui-settings-label text-sm font-medium text-gray-700">Virtualization threshold (rows)</label>
              <div class="relative">
                <input
                  id="virtualization-threshold"
                  type="number"
                  min="10"
                  max="300"
                  step="5"
                  class="ui-settings-input w-20 pr-7 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all disabled:bg-gray-100 disabled:text-gray-400"
                  bind:value={local.virtualizationThreshold}
                  disabled={!local.virtualizationEnabled}
                  on:input={(e) => {
                    const n = Math.min(300, Math.max(10, Number(e.currentTarget.value) || D.virtualizationThreshold));
                    local.virtualizationThreshold = n;
                    save();
                  }}
                />
                <div class="ui-settings-stepper">
                  <button type="button" class="ui-settings-stepper-btn" aria-label="Increase virtualization threshold" disabled={!local.virtualizationEnabled} on:click={() => adjustNumber('virtualizationThreshold', 5, 10, 300)}>
                    <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 14l6-6 6 6"/></svg>
                  </button>
                  <button type="button" class="ui-settings-stepper-btn" aria-label="Decrease virtualization threshold" disabled={!local.virtualizationEnabled} on:click={() => adjustNumber('virtualizationThreshold', -5, 10, 300)}>
                    <svg viewBox="0 0 24 24" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 10l6 6 6-6"/></svg>
                  </button>
                </div>
              </div>
            </div>

          </div>
        {/if}

        {#if activeSettingsTab === 'models'}
          <div class="space-y-3">
            <h4 class="text-xs font-semibold text-gray-500 uppercase tracking-wider">Models</h4>

            <div class="flex items-center justify-between py-2">
              <label for="settings-model-selection-per-step" class="ui-settings-label text-sm font-medium text-gray-700">Enable model selection per step</label>
              <input
                id="settings-model-selection-per-step"
                type="checkbox"
                bind:checked={local.modelSelectionPerStepEnabled}
                on:change={() => save()}
                class="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
              />
            </div>

            <div class="flex items-center justify-between py-2">
              <label for="settings-default-text-model" class="ui-settings-label text-sm font-medium text-gray-700">Default text model</label>
              <ModelMultiSelect
                id="settings-default-text-model"
                buttonClass="ui-settings-input ui-settings-select w-56 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                options={textModelOptions}
                selected={parseModelList(local.defaultTextModel)}
                title="Default text models for new query steps (pick several to fuse them with RRF)"
                on:change={(e) => { local.defaultTextModel = formatModelList(e.detail.models); save(); }}
              />
            </div>

            <div class="flex items-center justify-between py-2">
              <label for="settings-default-image-model" class="ui-settings-label text-sm font-medium text-gray-700">Default image model</label>
              <ModelMultiSelect
                id="settings-default-image-model"
                buttonClass="ui-settings-input ui-settings-select w-56 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                options={imageModelOptions}
                selected={parseModelList(local.defaultImageModel)}
                title="Default image models for new query steps (pick several to fuse them with RRF)"
                on:change={(e) => { local.defaultImageModel = formatModelList(e.detail.models); save(); }}
              />
            </div>

            <div class="flex items-center justify-between py-2">
              <label for="settings-relevance-feedback-model" class="ui-settings-label text-sm font-medium text-gray-700">Relevance feedback model</label>
              <select
                id="settings-relevance-feedback-model"
                class="ui-settings-input ui-settings-select w-56 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all bg-white text-gray-900"
                value={effectiveRelevanceFeedbackModel}
                on:change={(e) => { local.relevanceFeedbackModel = e.currentTarget.value; save(); }}
              >
                {#each relevanceFeedbackModelOptions as m}
                  <option value={m}>{m}</option>
                {/each}
              </select>
            </div>
            <p class="ui-settings-hint -mt-1 mb-1 text-[11px] text-gray-500">
              Embedding model used to move results toward 👍 and away from 👎 frames. One model only.
            </p>
          </div>
        {/if}

        {#if activeSettingsTab === 'dres'}
          <div class="space-y-3">
            <h4 class="text-xs font-semibold text-gray-500 uppercase tracking-wider">DRES Submit</h4>
            <p class="ui-settings-hint text-xs">Configure endpoint and credentials used for manual DRES submissions.</p>

            <div class="flex items-center justify-between py-1">
              <label for="dres-enabled" class="ui-settings-label text-sm font-medium text-gray-700">Enable DRES submit</label>
              <input
                id="dres-enabled"
                type="checkbox"
                class="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-2 focus:ring-blue-500"
                bind:checked={local.dresEnabled}
                on:change={() => save()}
              />
            </div>

            <div>
              <label for="dres-server" class="ui-settings-label block text-sm font-medium mb-1">Submit server URL</label>
              <input
                id="dres-server"
                type="text"
                placeholder="https://dres.example.org"
                class="ui-settings-input w-full px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all disabled:bg-gray-100 disabled:text-gray-400"
                bind:value={local.dresSubmitServer}
                disabled={!local.dresEnabled}
                on:input={() => save()}
              />
            </div>

            <div>
              <label for="dres-user" class="ui-settings-label block text-sm font-medium mb-1">Username</label>
              <input
                id="dres-user"
                type="text"
                class="ui-settings-input w-full px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all disabled:bg-gray-100 disabled:text-gray-400"
                bind:value={local.dresUsername}
                disabled={!local.dresEnabled}
                on:input={() => save()}
              />
            </div>

            <div>
              <label for="dres-password" class="ui-settings-label block text-sm font-medium mb-1">Password</label>
              <div class="relative">
                <input
                  id="dres-password"
                  type={showDresPassword ? 'text' : 'password'}
                  class="ui-settings-input w-full pr-10 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all disabled:bg-gray-100 disabled:text-gray-400"
                  bind:value={local.dresPassword}
                  disabled={!local.dresEnabled}
                  on:input={() => save()}
                />
                <button
                  type="button"
                  class="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-500 hover:text-gray-700 disabled:opacity-40 disabled:cursor-not-allowed"
                  on:click={() => (showDresPassword = !showDresPassword)}
                  disabled={!local.dresEnabled}
                  aria-label={showDresPassword ? 'Hide DRES password' : 'Show DRES password'}
                  title={showDresPassword ? 'Hide password' : 'Show password'}
                >
                  {#if showDresPassword}
                    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-5 0-9.27-3.11-11-7.5a11.8 11.8 0 0 1 5.08-5.94"/>
                      <path d="M10.58 10.58a2 2 0 1 0 2.83 2.83"/>
                      <path d="M1 1l22 22"/>
                      <path d="M9.88 4.24A10.94 10.94 0 0 1 12 4c5 0 9.27 3.11 11 7.5a11.78 11.78 0 0 1-1.67 2.68"/>
                    </svg>
                  {:else}
                    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/>
                      <circle cx="12" cy="12" r="3"/>
                    </svg>
                  {/if}
                </button>
              </div>
            </div>

            <div>
              <label for="dres-member-id" class="ui-settings-label block text-sm font-medium mb-1">Member ID (optional)</label>
              <input
                id="dres-member-id"
                type="text"
                class="ui-settings-input w-full px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all disabled:bg-gray-100 disabled:text-gray-400"
                bind:value={local.dresMemberId}
                disabled={!local.dresEnabled}
                on:input={() => save()}
              />
            </div>

            <div class="pt-1">
              <button
                class="px-4 py-2 text-sm font-medium text-white bg-blue-600 border border-blue-700 rounded-lg hover:bg-blue-700 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                on:click={testDresConnection}
                disabled={!local.dresEnabled || !local.dresSubmitServer || !local.dresUsername || !local.dresPassword}
              >
                Test DRES connection
              </button>
            </div>

            <h4 class="text-xs font-semibold text-gray-500 uppercase tracking-wider pt-2">Interaction logs</h4>
            <p class="ui-settings-hint text-xs">
              Logs are buffered in this browser and saved to disk at every reset (click on the VISIONE logo), under the folder
              <span class="font-mono">{String(logUserFolder || 'unknown-user')}</span>.
              {#if logFolderSupported}
                Save folder: <span class="font-mono">{logFolderName || 'not chosen yet'}</span>.
              {:else}
                This browser cannot write to a folder: use "Export logs" to download them as one file.
              {/if}
              Still in the browser: <span class="font-semibold">{Number(logCount) || 0}</span> records{logStorageLabel ? ` (browser storage used: ${logStorageLabel})` : ''}.
            </p>

            <div class="flex flex-wrap items-center gap-2 pt-1">
              <button
                class="px-3 py-1.5 text-sm font-medium text-white bg-emerald-600 border border-emerald-700 rounded-lg hover:bg-emerald-700 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                on:click={() => exportLogs(false)}
                disabled={isExportingLogs || isDeletingLogs}
              >
                {isExportingLogs ? 'Saving...' : (logFolderSupported ? 'Save logs now' : 'Export logs')}
              </button>
              {#if logFolderSupported}
                <button
                  class="px-3 py-1.5 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                  on:click={() => exportLogs(true)}
                  disabled={isExportingLogs || isDeletingLogs}
                >
                  Change folder
                </button>
              {/if}
              <button
                class="px-3 py-1.5 text-sm font-medium text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-50 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                on:click={deleteLogs}
                disabled={isDeletingLogs || isExportingLogs || Number(logCount) <= 0}
              >
                {isDeletingLogs ? 'Deleting...' : 'Delete logs in browser'}
              </button>
            </div>
          </div>
        {/if}
      </div>

      <div class="px-5 py-3 bg-gray-50 border-t border-gray-200 rounded-b-xl flex items-center justify-end">
        <button
          class="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors shadow-sm"
          on:click={close}
        >
          Close
        </button>
      </div>
    </div>
  </div>
{/if}

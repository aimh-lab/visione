<script>
  import { createEventDispatcher } from 'svelte';
  import { tabsPosition } from '../stores/tabsPosition.js';
  import { tabConfig, getTabConfig } from '$lib/tabConfig.js';
  import MainToolbar from './MainToolbar.svelte';
  import ApiServiceSelect from './ApiServiceSelect.svelte';
  import { normalizeGroupByOptions, getAvailableSortModeOptions } from '$lib/groupByConfig.js';
  import { LOGO_SRC } from '../config/branding.js';
  import { DEFAULT_DRES_CHALLENGE_TYPE, DRES_CHALLENGE_TYPES } from '../config/dresConfig.js';
  
  export let active;
  export let tabs;
  export let isSidebarOpen;
  export let isSidebarRightOpen;
  export let viewMode;
  export let sortMode = 'relevance';
  export let showViewModeRadios;
  export let runtimeProfile = {};
  export let keyframeSize = 130;
  export let dresEnabled = false;
  export let challengeType = DEFAULT_DRES_CHALLENGE_TYPE;
  export let evaluationOptions = [];
  export let selectedEvaluationId = '';
  export let evaluationLabel = '';
  /** '' | 'missing' | 'ok' | 'pending' | 'unavailable' (see +page dresEvaluationStatus). */
  export let evaluationStatus = '';
  export let loadingEvaluationOptions = false;
  export let pinnedVideoSummaries = [];
  export let pinnedImages = [];
  export let activePinnedSummaryKey = '';
  export let apiServices = [];
  export let activeApiService = 'default';
  export let defaultApiServiceUrl = '';
  
  const dispatch = createEventDispatcher();

  // Submitting needs an evaluation DRES knows: otherwise the challenge button warns.
  $: evaluationWarning = evaluationStatus === 'missing' ? 'no evaluation'
    : evaluationStatus === 'unavailable' ? 'evaluation unavailable' : '';
  $: evaluationText = evaluationStatus === 'ok' ? String(evaluationLabel || '').trim() : '';
  $: challengeTitle = `Challenge: ${challengeType}` + (
    evaluationStatus === 'missing' ? ' - no DRES evaluation selected: submissions will fail'
    : evaluationStatus === 'unavailable' ? ' - the selected DRES evaluation is not available (DRES unreachable or evaluation ended): submissions will fail'
    : evaluationText ? ` - evaluation: ${evaluationText}` : '');
  
  let isGroupDropdownOpen = false;
  let isSortDropdownOpen = false;
  let isChallengeDropdownOpen = false;
  let isPinnedDropdownOpen = false;
  const challengeOptions = DRES_CHALLENGE_TYPES;
  
  let sortOptions = [];
  
  const getConfig = getTabConfig;
  
  
  function setMode(mode) {
    dispatch('changeViewMode', { mode });
    isSortDropdownOpen = false;
    isGroupDropdownOpen = false;
  }

  function setSortMode(mode) {
    dispatch('changeSortMode', { mode });
    isSortDropdownOpen = false;
  }

  function adjustKeyframeSize(delta) {
    dispatch('adjustKeyframeSize', { delta });
  }

  function setChallengeType(type) {
    dispatch('changeChallengeType', { type });
    dispatch('requestEvaluationOptions');
    isChallengeDropdownOpen = false;
  }

  function toggleChallengeDropdown() {
    isChallengeDropdownOpen = !isChallengeDropdownOpen;
    if (isChallengeDropdownOpen) {
      dispatch('requestEvaluationOptions');
    }
  }

  function setEvaluationId(evaluationId) {
    dispatch('setEvaluationId', { challengeType, evaluationId });
  }

  function openPinnedSummary(item) {
    dispatch('openPinnedVideoSummary', { item });
    isPinnedDropdownOpen = false;
  }

  function unpinSummary(event, item) {
    event.stopPropagation();
    dispatch('unpinVideoSummary', { item });
  }

  function clearPinnedSummaries() {
    dispatch('clearPinnedVideoSummaries');
    isPinnedDropdownOpen = false;
  }

  function openPinnedImage(item) {
    dispatch('openPinnedImage', { item });
    isPinnedDropdownOpen = false;
  }

  function unpinImage(event, item) {
    event.stopPropagation();
    dispatch('unpinImage', { item });
  }

  function clearPinnedImages() {
    dispatch('clearPinnedImages');
    isPinnedDropdownOpen = false;
  }

  const summaryKey = (item) => `${String(item?.scope || 'hour').trim()}::${String(item?.videoId || '').trim()}::${String(item?.highlightImgId || '').trim()}`;
  $: pinnedCount = (pinnedVideoSummaries?.length || 0) + (pinnedImages?.length || 0);
  $: sortOptions = normalizeGroupByOptions(runtimeProfile);
  $: currentSort = sortOptions.find((option) => option.value === viewMode) || sortOptions[0] || { label: 'Standard', icon: '' };
  $: availableSortModeOptions = getAvailableSortModeOptions(runtimeProfile);
  $: currentSortMode = availableSortModeOptions.find((option) => option.value === sortMode) || availableSortModeOptions[0] || { label: 'Relevance', icon: '' };
  $: showImageSizeControls = showViewModeRadios || active === "View2";
  
  function handleClickOutside(event) {
    if (isSortDropdownOpen && !event.target.closest('.sort-dropdown-container')) {
      isSortDropdownOpen = false;
    }
    if (isGroupDropdownOpen && !event.target.closest('.group-dropdown-container')) {
      isGroupDropdownOpen = false;
    }
    if (isChallengeDropdownOpen && !event.target.closest('.challenge-dropdown-container')) {
      isChallengeDropdownOpen = false;
    }
    if (isPinnedDropdownOpen && !event.target.closest('.pinned-dropdown-container')) {
      isPinnedDropdownOpen = false;
    }
  }

  function handleWindowKeydown(event) {
    if (event.key !== 'Escape') return;
    isGroupDropdownOpen = false;
    isSortDropdownOpen = false;
    isChallengeDropdownOpen = false;
  }
</script>

<svelte:window on:click={handleClickOutside} on:keydown={handleWindowKeydown} />

{#if $tabsPosition === 'top'}
  <!-- Layout TOP con MainToolbar completo -->
  <div class="flex flex-col h-full">
    <div class="relative">
      <MainToolbar 
        {active} 
        {tabs} 
        {isSidebarOpen}
        {isSidebarRightOpen}
        {viewMode} 
        {sortMode}
        {showViewModeRadios}
        {runtimeProfile}
        {keyframeSize}
        {dresEnabled}
        {challengeType}
        {evaluationOptions}
        {selectedEvaluationId}
        {evaluationLabel}
        {evaluationStatus}
        {loadingEvaluationOptions}
        pinnedSummaries={pinnedVideoSummaries}
        {pinnedImages}
        {activePinnedSummaryKey}
        {apiServices}
        {activeApiService}
        {defaultApiServiceUrl}
        on:selectApiService
        on:change
        on:toggleSidebar
        on:toggleRightSidebar 
        on:changeViewMode
        on:changeSortMode
        on:adjustKeyframeSize
        on:changeChallengeType
        on:requestEvaluationOptions
        on:setEvaluationId
        on:openSettings
        on:reset
        on:openPinnedVideoSummary
        on:unpinVideoSummary
        on:clearPinnedVideoSummaries
        on:openPinnedImage
        on:unpinImage
        on:clearPinnedImages
      />
      

      <button
        class="top-toolbar-logo absolute top-1/2 -translate-y-1/2 left-3 z-[220] h-8 px-1 inline-flex items-center rounded-lg bg-white/80 hover:bg-white transition-all focus:outline-none focus:ring-2 focus:ring-blue-500"
        on:click={() => dispatch('reset')}
        data-tour="logo"
        title="Clear current search session"
        aria-label="Clear current search session"
      >
        <img src={LOGO_SRC} alt="Visione Logo" class="h-5"/>
      </button>
      
    </div>
    
    <div class="flex-1 overflow-hidden">
      <slot />
    </div>
  </div>

{:else if $tabsPosition === 'left'}
  <!-- Layout LEFT -->
  <div class="flex h-full">
    <div class="w-10 bg-gradient-to-b from-gray-100 to-gray-200 border-r border-gray-300 flex flex-col items-center pt-4 pb-12 space-y-2 shadow-sm">
      <!-- Menu grip in alto -->

      <button
        class="w-8 h-8 inline-flex items-center justify-center rounded-lg bg-white/80 hover:bg-white border border-gray-300 hover:border-blue-400 transition-all shadow-sm"
        on:click={() => dispatch('reset')}
        data-tour="logo"
        title="Clear current search session"
        aria-label="Clear current search session"
      >
        <!-- The whole logo is ~107px wide: the 40px column shows only its "V" -->
        <span class="block w-6 h-5 overflow-hidden">
          <img src={LOGO_SRC} alt="Visione Logo" class="h-5 max-w-none"/>
        </span>
      </button>

      <ApiServiceSelect
        services={apiServices}
        active={activeApiService}
        defaultUrl={defaultApiServiceUrl}
        placement="left"
        on:select={(e) => dispatch('selectApiService', e.detail)}
      />

      <div class="relative challenge-dropdown-container ui-challenge-control" data-dres-enabled={dresEnabled ? 'true' : 'false'}>
        <button
          on:click|stopPropagation={toggleChallengeDropdown}
          class="ui-toolbar-btn ui-toolbar-sort relative w-8 h-8 inline-flex items-center justify-center rounded-lg border border-gray-300 hover:border-blue-400 shadow-sm transition-all {evaluationWarning ? 'ring-2 ring-inset ring-amber-400' : ''}"
          title={challengeTitle}
          aria-label="Challenge"
        >
          <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 text-gray-600 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/>
            <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/>
            <path d="M4 22h16"/>
            <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/>
            <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/>
            <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>
          </svg>
        </button>

        {#if isChallengeDropdownOpen}
          <div class="ui-sort-dropdown-menu absolute top-0 left-20 mb-0 w-72 rounded-lg shadow-xl border py-1 z-50 challenge-dropdown-container">
            <div class="px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-gray-500">Challenge</div>
            {#each challengeOptions as option}
              <button
                on:click={() => setChallengeType(option)}
                class="ui-sort-option w-full flex items-center justify-between px-3 py-2 hover:bg-blue-50 transition-colors text-left {challengeType === option ? 'bg-blue-50 ui-sort-option-active' : ''}"
              >
                <span class="text-sm font-medium {challengeType === option ? 'text-blue-700' : 'text-gray-800'}">{option}</span>
                {#if challengeType === option}
                  <svg class="w-3.5 h-3.5 text-blue-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                    <polyline points="20 6 9 17 4 12"/>
                  </svg>
                {/if}
              </button>
            {/each}

            {#if dresEnabled}
              <div class="px-3 pt-2 pb-1 border-t border-gray-200 mt-1">
                <div class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Evaluations</div>
              </div>

              {#if loadingEvaluationOptions}
                <div class="px-3 py-2 text-xs text-gray-500">Loading evaluations...</div>
              {:else if evaluationOptions.length === 0}
                <div class="px-3 py-2 text-xs text-gray-500">No evaluations available.</div>
              {:else}
                {#each evaluationOptions as item}
                  <button
                    type="button"
                    class="ui-sort-option w-full flex items-center justify-between gap-2 px-3 py-2 transition-colors text-left {selectedEvaluationId === item.id ? 'ui-sort-option-active' : ''}"
                    on:click={() => setEvaluationId(item.id)}
                    title={item.displayName || item.name || 'Evaluation'}
                  >
                    <div class="min-w-0 flex-1">
                      <div class="text-xs font-medium text-gray-800 truncate">{item.displayName || item.name || 'Evaluation'}</div>
                      <div class="text-[10px] text-gray-500 truncate">{item.status || item.type || ''}</div>
                    </div>
                    {#if selectedEvaluationId === item.id}
                      <svg class="w-3.5 h-3.5 text-blue-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                        <polyline points="20 6 9 17 4 12"/>
                      </svg>
                    {/if}
                  </button>
                {/each}
              {/if}
            {/if}
          </div>
        {/if}
      </div>

      <!-- Top: chosen at the start of a challenge; bottom: used during it
           (as left and right in the top toolbar) -->
      <div class="flex-1"></div>
      
      
      <!-- Tab buttons verticali -->
      {#each tabs as tab}
        {@const config = getConfig(tab)}
        <button
          on:click={() => dispatch('change', { tab })}
          class="w-8 h-8 rounded-lg flex flex-col items-center justify-center transition-all
                 {active === tab 
                   ? 'bg-white text-blue-600 shadow-lg border-2 border-blue-600' 
                   : 'bg-gray-300 text-gray-600 hover:bg-gray-200'}"
          title={config.label}
        >
          <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            {@html config.icon}
          </svg>
        </button>
      {/each}

      {#if showViewModeRadios}
        <div class="relative sort-dropdown-container">
          <button
            on:click|stopPropagation={() => isSortDropdownOpen = !isSortDropdownOpen}
            class="ui-toolbar-btn ui-toolbar-sort w-8 h-8 inline-flex items-center justify-center rounded-lg border border-gray-300 hover:border-blue-400 shadow-sm transition-all"
            title={`Results layout: ${currentSort.label}; order: ${currentSortMode.label}`}
            aria-label={`Results layout: ${currentSort.label}; order: ${currentSortMode.label}`}
          >
            <span class="inline-flex flex-col items-center justify-center gap-0.5 text-gray-600">
              <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                {@html currentSort.icon}
              </svg>
              <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                {@html currentSortMode.icon}
              </svg>
            </span>
          </button>
          
          {#if isSortDropdownOpen}
            <div class="ui-sort-dropdown-menu absolute bottom-0 left-20 mb-0 w-64 rounded-lg shadow-xl border py-1 z-50 sort-dropdown-container">
              <div class="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-gray-500">Results Layout</div>
              {#each sortOptions as option}
                <button
                  on:click={() => setMode(option.value)}
                  class="ui-sort-option w-full flex items-start space-x-3 px-3 py-2.5 hover:bg-blue-50 transition-colors text-left
                         {viewMode === option.value ? 'bg-blue-50 ui-sort-option-active' : ''}"
                >
                  <svg class="w-4 h-4 mt-0.5 flex-shrink-0 {viewMode === option.value ? 'text-blue-600' : 'text-gray-500'}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    {@html option.icon}
                  </svg>
                  <div class="flex-1">
                    <div class="text-sm {viewMode === option.value ? 'text-blue-700 font-medium' : 'text-gray-700'}">{option.label}</div>
                    <div class="text-xs text-gray-500 mt-0.5">{option.description}</div>
                  </div>
                  {#if viewMode === option.value}
                    <svg class="w-3.5 h-3.5 ml-auto text-blue-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                      <polyline points="20 6 9 17 4 12"/>
                    </svg>
                  {/if}
                </button>
              {/each}
              {#if availableSortModeOptions.length > 1}
                <div class="my-1 h-px bg-gray-200"></div>
                <div class="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-gray-500">Order</div>
                {#each availableSortModeOptions as option}
                  <button
                    on:click={() => setSortMode(option.value)}
                    class="ui-sort-option w-full flex items-start space-x-3 px-3 py-2.5 hover:bg-blue-50 transition-colors text-left
                           {sortMode === option.value ? 'bg-blue-50 ui-sort-option-active' : ''}"
                  >
                    <svg class="w-4 h-4 mt-0.5 flex-shrink-0 {sortMode === option.value ? 'text-blue-600' : 'text-gray-500'}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      {@html option.icon}
                    </svg>
                    <div class="flex-1">
                      <div class="text-sm {sortMode === option.value ? 'text-blue-700 font-medium' : 'text-gray-700'}">{option.label}</div>
                      <div class="text-xs text-gray-500 mt-0.5">{option.description}</div>
                    </div>
                    {#if sortMode === option.value}
                      <svg class="w-3.5 h-3.5 ml-auto text-blue-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                        <polyline points="20 6 9 17 4 12"/>
                      </svg>
                    {/if}
                  </button>
                {/each}
              {/if}
            </div>
          {/if}
        </div>
      {/if}

      <!-- Image size controls -->
      {#if showImageSizeControls}
        <div class="flex flex-col items-center" title="Thumbnail size">
          <button
            type="button"
            class="ui-toolbar-btn w-8 h-8 rounded-t-lg border border-gray-300 bg-white text-gray-700 hover:bg-blue-50 hover:border-blue-400 active:scale-95 disabled:opacity-35 disabled:cursor-not-allowed shadow-sm transition-all inline-flex items-center justify-center"
            on:click={() => adjustKeyframeSize(-10)}
            aria-label="Decrease thumbnail size"
            title="Decrease thumbnail size"
            disabled={keyframeSize <= 80}
          >
            <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true">
              <path d="M5 12h14"/>
            </svg>
          </button>
          <button
            type="button"
            class="ui-toolbar-btn w-8 h-8 -mt-px rounded-b-lg border border-gray-300 bg-white text-gray-700 hover:bg-blue-50 hover:border-blue-400 active:scale-95 disabled:opacity-35 disabled:cursor-not-allowed shadow-sm transition-all inline-flex items-center justify-center"
            on:click={() => adjustKeyframeSize(10)}
            aria-label="Increase thumbnail size"
            title="Increase thumbnail size"
            disabled={keyframeSize >= 400}
          >
            <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14"/>
            </svg>
          </button>
        </div>
      {/if}

      <div class="w-6 h-px bg-gray-400/60 my-1" role="separator" aria-hidden="true"></div>

      <div class="relative pinned-dropdown-container">
        <button
          type="button"
          class="ui-toolbar-btn ui-toolbar-settings w-8 h-8 inline-flex items-center justify-center rounded-lg bg-white/60 hover:bg-white border border-gray-300 hover:border-blue-400 transition-all shadow-sm relative"
          on:click|stopPropagation={() => isPinnedDropdownOpen = !isPinnedDropdownOpen}
          title="Pinned items"
          aria-label="Pinned items"
        >
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <!-- Push pin (thumbtack), tilted as if stuck in a board -->
            <g transform="rotate(45 12 12)">
              <path d="M12 17v5"/>
              <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/>
            </g>
          </svg>
          {#if pinnedCount > 0}
            <span class="absolute -top-1 -right-1 min-w-[14px] h-3.5 px-1 rounded-full bg-blue-600 text-white text-[9px] leading-3.5 text-center font-semibold">{Math.min(pinnedCount, 99)}</span>
          {/if}
        </button>

        {#if isPinnedDropdownOpen}
          <div class="ui-sort-dropdown-menu absolute bottom-0 left-20 w-56 rounded-lg shadow-xl border py-1 z-50">
            <div class="ui-position-menu-header px-3 py-2 border-b flex items-center justify-between">
              <span class="text-xs font-semibold">Pinned</span>
              {#if pinnedCount > 0}
                <button type="button" class="text-[11px] font-medium text-red-500 hover:text-red-400" on:click={() => { clearPinnedSummaries(); clearPinnedImages(); }}>Clear</button>
              {/if}
            </div>
            {#if pinnedCount === 0}
              <div class="px-3 py-3 text-xs text-gray-500">No pinned items yet</div>
            {:else}
              {#each pinnedVideoSummaries as item}
                <button
                  type="button"
                  class="ui-sort-option w-full flex items-center justify-between gap-2 px-3 py-2 transition-colors text-left {summaryKey(item) === activePinnedSummaryKey ? 'ui-sort-option-active' : ''}"
                  on:click={() => openPinnedSummary(item)}
                  title={`Open ${item.label || item.videoId}`}
                >
                  <span class="min-w-0 flex-1 text-xs truncate {summaryKey(item) === activePinnedSummaryKey ? 'text-blue-700 font-semibold' : ''}">{item.label || item.videoId}</span>
                  <span
                    role="button"
                    tabindex="0"
                    class="inline-flex items-center justify-center w-5 h-5 rounded text-gray-500 hover:text-red-600 hover:bg-red-50"
                    on:click={(event) => unpinSummary(event, item)}
                    on:keydown={(event) => (event.key === 'Enter' || event.key === ' ') && unpinSummary(event, item)}
                    aria-label={`Unpin ${item.label || item.videoId}`}
                    title="Unpin"
                  >
                    <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                      <path d="M18 6L6 18M6 6l12 12"/>
                    </svg>
                  </span>
                </button>
              {/each}
              {#if pinnedImages.length > 0}
                <div class="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide opacity-60">Images</div>
                {#each pinnedImages as item}
                  <button
                    type="button"
                    class="ui-sort-option w-full flex items-center justify-between gap-2 px-3 py-2 transition-colors text-left"
                    on:click={() => openPinnedImage(item)}
                    title={`Open ${item.label || item.imgId}`}
                  >
                    <span class="min-w-0 flex-1 text-xs truncate">{item.label || item.imgId}</span>
                    <span
                      role="button"
                      tabindex="0"
                      class="inline-flex items-center justify-center w-5 h-5 rounded text-gray-500 hover:text-red-600 hover:bg-red-50"
                      on:click={(event) => unpinImage(event, item)}
                      on:keydown={(event) => (event.key === 'Enter' || event.key === ' ') && unpinImage(event, item)}
                      aria-label={`Unpin ${item.label || item.imgId}`}
                      title="Unpin"
                    >
                      <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                        <path d="M18 6L6 18M6 6l12 12"/>
                      </svg>
                    </span>
                  </button>
                {/each}
              {/if}
            {/if}
          </div>
        {/if}
      </div>

      <div class="w-6 h-px bg-gray-400/60 my-1" role="separator" aria-hidden="true"></div>

      <!-- Sidebar toggle -->
      <button
        class="ui-toolbar-btn ui-toolbar-sidebar w-8 h-8 inline-flex items-center justify-center rounded-lg transition-all border shadow-sm
               {isSidebarOpen 
                 ? 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100' 
                 : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-100'}"
        title={isSidebarOpen ? "Hide left sidebar" : "Show left sidebar"}
        aria-label={isSidebarOpen ? "Hide left sidebar" : "Show left sidebar"}
        on:click={() => dispatch('toggleSidebar')}
      >
        <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          {#if isSidebarOpen}<rect x="3" y="3" width="6" height="18" rx="2" fill="currentColor" fill-opacity="0.35" stroke="none"/>{/if}
          <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
          <line x1="9" y1="3" x2="9" y2="21"/>
        </svg>
      </button>

      <!-- Sidebar RIGHT toggle -->
      <button
        class="ui-toolbar-btn ui-toolbar-sidebar w-8 h-8 inline-flex items-center justify-center rounded-lg transition-all border shadow-sm
               {isSidebarRightOpen
                 ? 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
                 : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-100'}"
        title={isSidebarRightOpen ? "Hide right sidebar" : "Show right sidebar"}
        aria-label={isSidebarRightOpen ? "Hide right sidebar" : "Show right sidebar"}
        on:click={() => dispatch('toggleRightSidebar')}
      >
        <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          {#if isSidebarRightOpen}<rect x="15" y="3" width="6" height="18" rx="2" fill="currentColor" fill-opacity="0.35" stroke="none"/>{/if}
          <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
          <line x1="15" y1="3" x2="15" y2="21"/>
        </svg>
      </button>

      <!-- Settings -->
      <button
        class="ui-toolbar-btn ui-toolbar-settings w-8 h-8 inline-flex items-center justify-center rounded-lg bg-white/60 hover:bg-white border border-gray-300 hover:border-blue-400 transition-all shadow-sm"
        on:click={() => dispatch('openSettings')}
        title="Settings"
        aria-label="Open settings"
      >
        <svg class="w-4 h-4 text-gray-600 hover:text-blue-600 transition-colors" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"/>
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09c.69 0 1.31-.4 1.51-1a1.65 1.65 0 0 0-.33-1.82l-.06-.06A2 2 0 1 1 7.04 3.5l.06.06c.47.47 1.15.61 1.82.33.56-.23.92-.78 1-1.39V2.5a2 2 0 1 1 4 0v.09c.08.6.44 1.16 1 1.39.67.28 1.35.14 1.82-.33l.06-.06A2 2 0 1 1 20.22 7l-.06.06c-.47.47-.61 1.15-.33 1.82.23.56.78.92 1.39 1H21a2 2 0 1 1 0 4h-.09c-.6.08-1.16.44-1.39 1z"/>
        </svg>
      </button>

    </div>
    
    <div class="flex-1 overflow-hidden">
      <slot />
    </div>
  </div>

{:else}
  <!-- Layout RIGHT (copia di LEFT ma specchiato) -->
  <div class="flex h-full">
    <div class="flex-1 overflow-hidden">
      <slot />
    </div>
    
    <div class="w-10 bg-gradient-to-b from-gray-100 to-gray-200 border-l border-gray-300 flex flex-col items-center pt-4 pb-12 space-y-2 shadow-sm">

      <button
        class="w-8 h-8 inline-flex items-center justify-center rounded-lg bg-white/80 hover:bg-white border border-gray-300 hover:border-blue-400 transition-all shadow-sm"
        on:click={() => dispatch('reset')}
        data-tour="logo"
        title="Clear current search session"
        aria-label="Clear current search session"
      >
        <!-- The whole logo is ~107px wide: the 40px column shows only its "V" -->
        <span class="block w-6 h-5 overflow-hidden">
          <img src={LOGO_SRC} alt="Visione Logo" class="h-5 max-w-none"/>
        </span>
      </button>

      <ApiServiceSelect
        services={apiServices}
        active={activeApiService}
        defaultUrl={defaultApiServiceUrl}
        placement="right"
        on:select={(e) => dispatch('selectApiService', e.detail)}
      />

      <div class="relative challenge-dropdown-container ui-challenge-control" data-dres-enabled={dresEnabled ? 'true' : 'false'}>
        <button
          on:click|stopPropagation={toggleChallengeDropdown}
          class="ui-toolbar-btn ui-toolbar-sort relative w-8 h-8 inline-flex items-center justify-center rounded-lg border border-gray-300 hover:border-blue-400 shadow-sm transition-all {evaluationWarning ? 'ring-2 ring-inset ring-amber-400' : ''}"
          title={challengeTitle}
          aria-label="Challenge"
        >
          <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 text-gray-600 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/>
            <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/>
            <path d="M4 22h16"/>
            <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/>
            <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/>
            <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>
          </svg>
        </button>

        {#if isChallengeDropdownOpen}
          <div class="ui-sort-dropdown-menu absolute top-0 right-20 mb-0 w-72 rounded-lg shadow-xl border py-1 z-50 challenge-dropdown-container">
            <div class="px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-gray-500">Challenge</div>
            {#each challengeOptions as option}
              <button
                on:click={() => setChallengeType(option)}
                class="ui-sort-option w-full flex items-center justify-between px-3 py-2 hover:bg-blue-50 transition-colors text-left {challengeType === option ? 'bg-blue-50 ui-sort-option-active' : ''}"
              >
                <span class="text-sm font-medium {challengeType === option ? 'text-blue-700' : 'text-gray-800'}">{option}</span>
                {#if challengeType === option}
                  <svg class="w-3.5 h-3.5 text-blue-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                    <polyline points="20 6 9 17 4 12"/>
                  </svg>
                {/if}
              </button>
            {/each}

            {#if dresEnabled}
              <div class="px-3 pt-2 pb-1 border-t border-gray-200 mt-1">
                <div class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Evaluations</div>
              </div>

              {#if loadingEvaluationOptions}
                <div class="px-3 py-2 text-xs text-gray-500">Loading evaluations...</div>
              {:else if evaluationOptions.length === 0}
                <div class="px-3 py-2 text-xs text-gray-500">No evaluations available.</div>
              {:else}
                {#each evaluationOptions as item}
                  <button
                    type="button"
                    class="ui-sort-option w-full flex items-center justify-between gap-2 px-3 py-2 transition-colors text-left {selectedEvaluationId === item.id ? 'ui-sort-option-active' : ''}"
                    on:click={() => setEvaluationId(item.id)}
                    title={item.displayName || item.name || 'Evaluation'}
                  >
                    <div class="min-w-0 flex-1">
                      <div class="text-xs font-medium text-gray-800 truncate">{item.displayName || item.name || 'Evaluation'}</div>
                      <div class="text-[10px] text-gray-500 truncate">{item.status || item.type || ''}</div>
                    </div>
                    {#if selectedEvaluationId === item.id}
                      <svg class="w-3.5 h-3.5 text-blue-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                        <polyline points="20 6 9 17 4 12"/>
                      </svg>
                    {/if}
                  </button>
                {/each}
              {/if}
            {/if}
          </div>
        {/if}
      </div>

      <!-- Top: chosen at the start of a challenge; bottom: used during it
           (as left and right in the top toolbar) -->
      <div class="flex-1"></div>
      
      
      {#each tabs as tab}
        {@const config = getConfig(tab)}
        <button
          on:click={() => dispatch('change', { tab })}
          class="w-8 h-8 rounded-lg flex items-center justify-center transition-all
                 {active === tab ? 'bg-white text-blue-600 shadow-lg border-2 border-blue-600' : 'bg-gray-300 text-gray-600 hover:bg-gray-200'}"
          title={config.label}
        >
          <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            {@html config.icon}
          </svg>
        </button>
      {/each}

      {#if showViewModeRadios}
        <div class="relative sort-dropdown-container">
          <button
            on:click|stopPropagation={() => isSortDropdownOpen = !isSortDropdownOpen}
            class="ui-toolbar-btn ui-toolbar-sort w-8 h-8 inline-flex items-center justify-center rounded-lg border border-gray-300 hover:border-blue-400 shadow-sm transition-all"
            title={`Results layout: ${currentSort.label}; order: ${currentSortMode.label}`}
            aria-label={`Results layout: ${currentSort.label}; order: ${currentSortMode.label}`}
          >
            <span class="inline-flex flex-col items-center justify-center gap-0.5 text-gray-600">
              <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                {@html currentSort.icon}
              </svg>
              <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                {@html currentSortMode.icon}
              </svg>
            </span>
          </button>
          
          {#if isSortDropdownOpen}
            <div class="ui-sort-dropdown-menu absolute bottom-0 right-20 mb-0 w-64 rounded-lg shadow-xl border py-1 z-50 sort-dropdown-container">
              <div class="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-gray-500">Results Layout</div>
              {#each sortOptions as option}
                <button
                  on:click={() => setMode(option.value)}
                  class="ui-sort-option w-full flex items-start space-x-3 px-3 py-2.5 hover:bg-blue-50 transition-colors text-left
                         {viewMode === option.value ? 'bg-blue-50 ui-sort-option-active' : ''}"
                >
                  <svg class="w-4 h-4 mt-0.5 flex-shrink-0 {viewMode === option.value ? 'text-blue-600' : 'text-gray-500'}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    {@html option.icon}
                  </svg>
                  <div class="flex-1">
                    <div class="text-sm {viewMode === option.value ? 'text-blue-700 font-medium' : 'text-gray-700'}">{option.label}</div>
                    <div class="text-xs text-gray-500 mt-0.5">{option.description}</div>
                  </div>
                  {#if viewMode === option.value}
                    <svg class="w-3.5 h-3.5 ml-auto text-blue-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                      <polyline points="20 6 9 17 4 12"/>
                    </svg>
                  {/if}
                </button>
              {/each}
              {#if availableSortModeOptions.length > 1}
                <div class="my-1 h-px bg-gray-200"></div>
                <div class="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-gray-500">Order</div>
                {#each availableSortModeOptions as option}
                  <button
                    on:click={() => setSortMode(option.value)}
                    class="ui-sort-option w-full flex items-start space-x-3 px-3 py-2.5 hover:bg-blue-50 transition-colors text-left
                           {sortMode === option.value ? 'bg-blue-50 ui-sort-option-active' : ''}"
                  >
                    <svg class="w-4 h-4 mt-0.5 flex-shrink-0 {sortMode === option.value ? 'text-blue-600' : 'text-gray-500'}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      {@html option.icon}
                    </svg>
                    <div class="flex-1">
                      <div class="text-sm {sortMode === option.value ? 'text-blue-700 font-medium' : 'text-gray-700'}">{option.label}</div>
                      <div class="text-xs text-gray-500 mt-0.5">{option.description}</div>
                    </div>
                    {#if sortMode === option.value}
                      <svg class="w-3.5 h-3.5 ml-auto text-blue-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                        <polyline points="20 6 9 17 4 12"/>
                      </svg>
                    {/if}
                  </button>
                {/each}
              {/if}
            </div>
          {/if}
        </div>
      {/if}

      <!-- Image size controls -->
      {#if showImageSizeControls}
        <div class="flex flex-col items-center" title="Thumbnail size">
          <button
            type="button"
            class="ui-toolbar-btn w-8 h-8 rounded-t-lg border border-gray-300 bg-white text-gray-700 hover:bg-blue-50 hover:border-blue-400 active:scale-95 disabled:opacity-35 disabled:cursor-not-allowed shadow-sm transition-all inline-flex items-center justify-center"
            on:click={() => adjustKeyframeSize(-10)}
            aria-label="Decrease thumbnail size"
            title="Decrease thumbnail size"
            disabled={keyframeSize <= 80}
          >
            <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true">
              <path d="M5 12h14"/>
            </svg>
          </button>
          <button
            type="button"
            class="ui-toolbar-btn w-8 h-8 -mt-px rounded-b-lg border border-gray-300 bg-white text-gray-700 hover:bg-blue-50 hover:border-blue-400 active:scale-95 disabled:opacity-35 disabled:cursor-not-allowed shadow-sm transition-all inline-flex items-center justify-center"
            on:click={() => adjustKeyframeSize(10)}
            aria-label="Increase thumbnail size"
            title="Increase thumbnail size"
            disabled={keyframeSize >= 400}
          >
            <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14"/>
            </svg>
          </button>
        </div>
      {/if}

      <div class="w-6 h-px bg-gray-400/60 my-1" role="separator" aria-hidden="true"></div>

      <div class="relative pinned-dropdown-container">
        <button
          type="button"
          class="ui-toolbar-btn ui-toolbar-settings w-8 h-8 inline-flex items-center justify-center rounded-lg bg-white/60 hover:bg-white border border-gray-300 hover:border-blue-400 transition-all shadow-sm relative"
          on:click|stopPropagation={() => isPinnedDropdownOpen = !isPinnedDropdownOpen}
          title="Pinned items"
          aria-label="Pinned items"
        >
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <!-- Push pin (thumbtack), tilted as if stuck in a board -->
            <g transform="rotate(45 12 12)">
              <path d="M12 17v5"/>
              <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/>
            </g>
          </svg>
          {#if pinnedCount > 0}
            <span class="absolute -top-1 -right-1 min-w-[14px] h-3.5 px-1 rounded-full bg-blue-600 text-white text-[9px] leading-3.5 text-center font-semibold">{Math.min(pinnedCount, 99)}</span>
          {/if}
        </button>

        {#if isPinnedDropdownOpen}
          <div class="ui-sort-dropdown-menu absolute bottom-0 right-20 w-56 rounded-lg shadow-xl border py-1 z-50">
            <div class="ui-position-menu-header px-3 py-2 border-b flex items-center justify-between">
              <span class="text-xs font-semibold">Pinned</span>
              {#if pinnedCount > 0}
                <button type="button" class="text-[11px] font-medium text-red-500 hover:text-red-400" on:click={() => { clearPinnedSummaries(); clearPinnedImages(); }}>Clear</button>
              {/if}
            </div>
            {#if pinnedCount === 0}
              <div class="px-3 py-3 text-xs text-gray-500">No pinned items yet</div>
            {:else}
              {#each pinnedVideoSummaries as item}
                <button
                  type="button"
                  class="ui-sort-option w-full flex items-center justify-between gap-2 px-3 py-2 transition-colors text-left {summaryKey(item) === activePinnedSummaryKey ? 'ui-sort-option-active' : ''}"
                  on:click={() => openPinnedSummary(item)}
                  title={`Open ${item.label || item.videoId}`}
                >
                  <span class="min-w-0 flex-1 text-xs truncate {summaryKey(item) === activePinnedSummaryKey ? 'text-blue-700 font-semibold' : ''}">{item.label || item.videoId}</span>
                  <span
                    role="button"
                    tabindex="0"
                    class="inline-flex items-center justify-center w-5 h-5 rounded text-gray-500 hover:text-red-600 hover:bg-red-50"
                    on:click={(event) => unpinSummary(event, item)}
                    on:keydown={(event) => (event.key === 'Enter' || event.key === ' ') && unpinSummary(event, item)}
                    aria-label={`Unpin ${item.label || item.videoId}`}
                    title="Unpin"
                  >
                    <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                      <path d="M18 6L6 18M6 6l12 12"/>
                    </svg>
                  </span>
                </button>
              {/each}
              {#if pinnedImages.length > 0}
                <div class="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide opacity-60">Images</div>
                {#each pinnedImages as item}
                  <button
                    type="button"
                    class="ui-sort-option w-full flex items-center justify-between gap-2 px-3 py-2 transition-colors text-left"
                    on:click={() => openPinnedImage(item)}
                    title={`Open ${item.label || item.imgId}`}
                  >
                    <span class="min-w-0 flex-1 text-xs truncate">{item.label || item.imgId}</span>
                    <span
                      role="button"
                      tabindex="0"
                      class="inline-flex items-center justify-center w-5 h-5 rounded text-gray-500 hover:text-red-600 hover:bg-red-50"
                      on:click={(event) => unpinImage(event, item)}
                      on:keydown={(event) => (event.key === 'Enter' || event.key === ' ') && unpinImage(event, item)}
                      aria-label={`Unpin ${item.label || item.imgId}`}
                      title="Unpin"
                    >
                      <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                        <path d="M18 6L6 18M6 6l12 12"/>
                      </svg>
                    </span>
                  </button>
                {/each}
              {/if}
            {/if}
          </div>
        {/if}
      </div>

      <div class="w-6 h-px bg-gray-400/60 my-1" role="separator" aria-hidden="true"></div>

      <button class="ui-toolbar-btn ui-toolbar-sidebar w-8 h-8 inline-flex items-center justify-center rounded-lg transition-all border shadow-sm {isSidebarOpen ? 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-100'}" on:click={() => dispatch('toggleSidebar')} aria-label={isSidebarOpen ? 'Hide left sidebar' : 'Show left sidebar'} title={isSidebarOpen ? 'Hide left sidebar' : 'Show left sidebar'}>
        <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          {#if isSidebarOpen}<rect x="3" y="3" width="6" height="18" rx="2" fill="currentColor" fill-opacity="0.35" stroke="none"/>{/if}
          <rect x="3" y="3" width="18" height="18" rx="2"/>
          <line x1="9" y1="3" x2="9" y2="21"/>
        </svg>
      </button>

      <button
        class="ui-toolbar-btn ui-toolbar-sidebar w-8 h-8 inline-flex items-center justify-center rounded-lg transition-all border shadow-sm {isSidebarRightOpen ? 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-100'}"
        on:click={() => dispatch('toggleRightSidebar')}
        aria-label={isSidebarRightOpen ? 'Hide right sidebar' : 'Show right sidebar'}
        title={isSidebarRightOpen ? 'Hide right sidebar' : 'Show right sidebar'}
      >
        <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          {#if isSidebarRightOpen}<rect x="15" y="3" width="6" height="18" rx="2" fill="currentColor" fill-opacity="0.35" stroke="none"/>{/if}
          <rect x="3" y="3" width="18" height="18" rx="2"/>
          <line x1="15" y1="3" x2="15" y2="21"/>
        </svg>
      </button>

      <button
        class="ui-toolbar-btn ui-toolbar-settings w-8 h-8 inline-flex items-center justify-center rounded-lg bg-white/60 hover:bg-white border border-gray-300 hover:border-blue-400 transition-all shadow-sm"
        on:click={() => dispatch('openSettings')}
        aria-label="Open settings"
        title="Settings"
      >
        <svg class="w-4 h-4 text-gray-600 hover:text-blue-600 transition-colors" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"/>
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09c.69 0 1.31-.4 1.51-1a1.65 1.65 0 0 0-.33-1.82l-.06-.06A2 2 0 1 1 7.04 3.5l.06.06c.47.47 1.15.61 1.82.33.56-.23.92-.78 1-1.39V2.5a2 2 0 1 1 4 0v.09c.08.6.44 1.16 1 1.39.67.28 1.35.14 1.82-.33l.06-.06A2 2 0 1 1 20.22 7l-.06.06c-.47.47-.61 1.15-.33 1.82.23.56.78.92 1.39 1H21a2 2 0 1 1 0 4h-.09c-.6.08-1.16.44-1.39 1z"/>
        </svg>
      </button>

    </div>
  </div>
{/if}

<style>
  @media (max-width: 900px) {
    .top-toolbar-logo {
      display: none;
    }
  }
</style>

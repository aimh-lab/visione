<script>
  // Toolbar menu of the collections, i.e. the named API services (Settings >
  // Search > Collections): shows the one in use and dispatches `select` with
  // the name of another one.
  // Hidden while no service is configured besides the built-in one.
  import { createEventDispatcher } from 'svelte';
  import { DEFAULT_API_SERVICE_NAME } from '$lib/apiServices.js';

  /** @type {{name: string, url: string}[]} */
  export let services = [];
  /** Name of the service the page was loaded with. */
  export let active = DEFAULT_API_SERVICE_NAME;
  /** URL of the built-in service, shown in its entry. */
  export let defaultUrl = '';
  /** 'top' = toolbar at the top (label and menu below); 'left' / 'right' = side toolbars. */
  export let placement = 'top';
  /** Top toolbar only: side of the button the menu lines up with. */
  export let align = 'right';

  const dispatch = createEventDispatcher();
  let open = false;

  $: options = [{ name: DEFAULT_API_SERVICE_NAME, url: defaultUrl }, ...(services || [])];
  $: activeUrl = options.find((s) => s.name === active)?.url || '';

  function choose(name) {
    open = false;
    if (name !== active) dispatch('select', { name });
  }

  function handleWindowClick(event) {
    if (open && !event.target.closest('.api-service-dropdown-container')) open = false;
  }

  function handleWindowKeydown(event) {
    if (event.key === 'Escape') open = false;
  }
</script>

<svelte:window on:click={handleWindowClick} on:keydown={handleWindowKeydown} />

{#if services && services.length > 0}
  <div class="relative api-service-dropdown-container">
    <button
      on:click|stopPropagation={() => (open = !open)}
      class="ui-toolbar-btn ui-toolbar-sort flex items-center {placement === 'top' ? 'h-8 space-x-2 px-3 border' : 'w-8 h-8 justify-center border border-gray-300 hover:border-blue-400'} rounded-lg shadow-sm hover:shadow-md transition-all"
      title={`Collection: ${active}${activeUrl ? ` (${activeUrl})` : ''}`}
      aria-label="Collection"
      aria-expanded={open}
    >
      <!-- Collection icon (database) -->
      <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 text-gray-600 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <ellipse cx="12" cy="5" rx="9" ry="3"/>
        <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>
        <path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/>
      </svg>
      {#if placement === 'top'}
        <span class="text-xs font-semibold text-gray-800 max-w-[10rem] truncate">{active}</span>
        <svg xmlns="http://www.w3.org/2000/svg" class="w-3 h-3 text-gray-500 transition-transform {open ? 'rotate-180' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="6 9 12 15 18 9"/>
        </svg>
      {/if}
    </button>

    {#if open}
      <div
        class="ui-sort-dropdown-menu absolute w-72 rounded-lg shadow-xl border py-1 z-50
               {placement === 'top' ? `${align === 'left' ? 'left-0' : 'right-0'} top-full mt-2` : placement === 'left' ? 'top-0 left-20' : 'top-0 right-20'}"
      >
        <div class="px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-gray-500">Collection</div>
        {#each options as option (option.name)}
          <button
            type="button"
            on:click={() => choose(option.name)}
            class="ui-sort-option w-full flex items-center justify-between gap-2 px-3 py-2 hover:bg-blue-50 transition-colors text-left {active === option.name ? 'bg-blue-50 ui-sort-option-active' : ''}"
            title={option.url}
          >
            <div class="min-w-0 flex-1">
              <div class="text-sm font-medium truncate {active === option.name ? 'text-blue-700' : 'text-gray-800'}">{option.name}</div>
              <div class="text-[10px] text-gray-500 truncate">{option.url}</div>
            </div>
            {#if active === option.name}
              <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 text-blue-600 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                <polyline points="20 6 9 17 4 12"/>
              </svg>
            {/if}
          </button>
        {/each}
        <div class="px-3 pt-2 pb-1 border-t border-gray-200 mt-1 text-[10px] text-gray-500">
          Switching reloads VISIONE: the current query and results are cleared.
        </div>
      </div>
    {/if}
  </div>
{/if}

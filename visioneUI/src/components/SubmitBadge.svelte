<script>
  export let submitted = false; // boolean: img.submitted
  export let label = "Submitted"; // testo visualizzato (personalizzabile)
  export let verdict = "";
  // "video": frame non sottomesso, ma un altro frame dello stesso video sì
  export let variant = "frame";

  $: normalizedVerdict = String(verdict ?? "").toUpperCase();
  $: isWrongSubmission = normalizedVerdict === "WRONG";
  $: isAmberSubmission = normalizedVerdict === "PENDING"
    || normalizedVerdict === "INDETERMINATE"
    || normalizedVerdict === "UNDECIDABLE";
  $: badgeClass = variant === 'video'
    ? 'ui-submit-badge-video'
    : isAmberSubmission
    ? 'ui-submit-badge-warning'
    : isWrongSubmission
      ? 'ui-submit-badge-error'
      : 'ui-submit-badge-success';
</script>

{#if submitted}
  <div class="absolute top-2 right-2 z-30">
    <span
      class={`ui-submit-badge inline-flex items-center px-2 py-1 rounded-full text-[10px] font-semibold border select-none ${
        badgeClass
      }`}
    >
      {#if variant === 'video'}
        <svg class="w-3 h-3 mr-1 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
          <path d="M20 6L9 17l-5-5"/>
        </svg>
      {/if}
      {label}
    </span>
  </div>
{/if}

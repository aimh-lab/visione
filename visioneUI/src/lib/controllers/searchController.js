// src/lib/controllers/searchController.js
export function createSearchController({
  api,                    // visioneAPI
  recentSearches,
  toasts,
  transformSearchResults,
  tick,

  // data accessors
  getTextareas,
  getSearchTextareas,
  setTextareas,
  getFramesPerRow,        // () => number
  getCacheEnabled,        // () => boolean
  getDedupeResultsEnabled,// () => boolean
  getAutoTranslateEnabled,// () => boolean
  getTemporalWindowSeconds, // () => number
  getTemporalCandidateK,    // () => number
  getQueryResultK,       // () => number
  getSubmittedIds,        // () => Set<string>
  getSimilarityPreview,   // (textareas) => { imgId?, url?, name? } | null
  getRelevanceFeedback,   // () => { positiveIds, negativeIds, method, model?, numAdditionalNegatives? } | null

  // state sinks
  setSearchState,         // ({ loading?, error?, resultSet?, searchTime? }) => void
  setImages,              // (images) => void

  // URL sync
  isRestoringFromHistory, // () => boolean
  syncURL,                // (searchTextareas?) => void
  onTranslatedTextareas,   // ({ textareas, translatedCount }) => void
  onSearchSnapshot,       // ({ source, textareas, relevanceFeedback, resultSet, searchTime }) => void

  // Interaction logging (see src/services/logging and docs/logging/LOGGING.md)
  onQuerySubmit,          // ({ request, trigger, origin, translation, timestamp }) => queryId
  onQueryResult           // ({ queryId, status: 'ok'|'cache'|'error'|'discarded', elapsedMs, resultSet?, request, error? }) => void
}) {
  let reqId = 0;
  let debounceTimer = null;
  const DEBOUNCE_MS = 250;

  async function hydrateMediaUrls(items = []) {
    const list = Array.isArray(items) ? items : [];
    if (list.length === 0) return list;

    const ids = Array.from(new Set(
      list
        .map((item) => String(item?.imgId || '').trim())
        .filter(Boolean)
    ));
    if (ids.length === 0) return list;

    const rows = await api.getElementUrlsBatch(ids, ['images']);
    const urlById = new Map(
      (Array.isArray(rows) ? rows : [])
        .map((row) => [
          String(row?.id || '').trim(),
          String(row?.images || '').trim() || null
        ])
        .filter(([id, url]) => !!id && !!url)
    );

    return list.map((item) => {
      const id = String(item?.imgId || '').trim();
      if (!id) return item;

      const resolved = urlById.get(id);
      if (!resolved) return item;

      return {
        ...item,
        url: resolved,
        imageUrl: resolved,
        thumbnailUrl: resolved
      };
    });
  }

  function hasQueryFilterShortcuts(rawValue) {
    const value = String(rawValue || '').trim();
    if (!value) return false;

    // Keep user-authored shortcut filters untouched in the visible query text.
    return /(^|\s)(date|type|semantic|sem|semantic_name|new_semantic_name|ns|y|year|m|month|d|day|h|hour|tz|timezone|country|location|location_country|music|hr|heart_rate_bpm|epoch|epoch_from|epoch_to|ef|et|video_id|vid|item_time|start_time_seconds):/i.test(value);
  }

  async function maybeTranslateTextareas(rawTextareas) {
    const source = Array.isArray(rawTextareas) ? rawTextareas : [];
    const autoTranslateEnabled = typeof getAutoTranslateEnabled === 'function'
      ? !!getAutoTranslateEnabled()
      : false;

    if (!autoTranslateEnabled) {
      return {
        translatedTextareas: source,
        translatedCount: 0,
        failedCount: 0
      };
    }

    let translatedCount = 0;
    let failedCount = 0;
    const translatedTextareas = await Promise.all(source.map(async (t) => {
      const rawValue = String(t?.value || '').trim();
      if (!rawValue) return t;

      if (hasQueryFilterShortcuts(rawValue)) {
        // Do not rewrite user-visible query when filters are present.
        return t;
      }

      const lowerRaw = rawValue.toLowerCase();
      if (lowerRaw.startsWith('image:') || lowerRaw.startsWith('similarity:')) {
        return t;
      }

      try {
        const translated = await api.translateText(rawValue, { target: 'en', source: 'auto' });
        const normalized = String(translated || '').trim();
        if (!normalized || normalized === rawValue) {
          return t;
        }

        translatedCount += 1;
        return {
          ...t,
          value: normalized,
          translatedFrom: rawValue
        };
      } catch {
        failedCount += 1;
        // Non-blocking fallback to original query text.
        return t;
      }
    }));

    return { translatedTextareas, translatedCount, failedCount };
  }

  function countDuplicateImageIds(items) {
    if (!Array.isArray(items) || items.length === 0) return 0;
    const seen = new Set();
    let duplicates = 0;
    for (const item of items) {
      const id = String(item?.imgId ?? '').trim();
      if (!id) continue;
      if (seen.has(id)) {
        duplicates += 1;
      } else {
        seen.add(id);
      }
    }
    return duplicates;
  }

  function dedupeByTopRank(items) {
    if (!Array.isArray(items) || items.length === 0) {
      return { items: [], removedCount: 0 };
    }

    const seen = new Set();
    const deduped = [];
    let removedCount = 0;

    for (const item of items) {
      const id = String(item?.imgId ?? '').trim();
      if (!id) {
        deduped.push(item);
        continue;
      }

      // Input order is rank order, so keep first occurrence (highest rank).
      // This is a plain cross-tuple/cross-candidate dedup: two entries can
      // share an imgId by coincidence (the same frame surfaces as a
      // candidate in two otherwise-unrelated tuples/results), in which case
      // dropping one is correct and there's nothing to merge. The one case
      // that DOES need to preserve both step numbers — the same frame
      // matching two steps of the SAME temporal-tuple sequence — is handled
      // earlier, per-tuple, in transformers.js's expandTupleAwareItems
      // (see matchedTupleMemberIndexes), before items ever reach here.
      if (seen.has(id)) {
        removedCount += 1;
        continue;
      }

      seen.add(id);
      deduped.push(item);
    }

    return { items: deduped, removedCount };
  }

  function prepareResultItems(transformedItems) {
    const reindex = (list) => (Array.isArray(list)
      ? list.map((item, index) => ({ ...item, index }))
      : []);

    const dedupeEnabled = typeof getDedupeResultsEnabled === 'function'
      ? !!getDedupeResultsEnabled()
      : true;

    if (dedupeEnabled) {
      const { items, removedCount } = dedupeByTopRank(transformedItems);
      const normalized = reindex(items);
      return {
        items: normalized,
        removedCount,
        duplicateCount: removedCount,
        dedupeEnabled: true
      };
    }

    const normalized = reindex(transformedItems);
    return {
      items: normalized,
      removedCount: 0,
      duplicateCount: countDuplicateImageIds(transformedItems),
      dedupeEnabled: false
    };
  }

  function runSearch(options = {}) {
    // Flip loading on synchronously, right at click time — before the
    // debounce settles and before _doSearch's async auto-translate step.
    // Previously this only happened inside _doSearch, after `await
    // maybeTranslateTextareas(...)` resolved, so the Search button stayed
    // enabled for the whole translator round trip; a slow translator let
    // the user click Search repeatedly and queue up redundant identical
    // searches. The button's `disabled` prop reads this same loading flag,
    // so it now greys out immediately on click instead.
    setSearchState({ loading: true, error: null });

    return new Promise((resolve) => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        resolve(_doSearch(options));
      }, DEBOUNCE_MS);
    });
  }

  /** Bypass debounce — used by internal programmatic calls that already waited. */
  function runSearchImmediate(options = {}) {
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
    return _doSearch(options);
  }

  async function _doSearch(options = {}) {
    const overrideTextareas = Array.isArray(options?.textareasOverride) ? options.textareasOverride : null;
    const rawTextareas = overrideTextareas || getTextareas();
    if (!rawTextareas?.length) {
      // runSearch() already optimistically flips loading on before this
      // function even runs (see there), so an empty-query no-op here must
      // flip it back off — otherwise the Search button would stay disabled
      // forever after a click with nothing to search.
      setSearchState({ loading: false });
      return;
    }

    // Also set here (not just in runSearch()) so runSearchImmediate() callers
    // — programmatic searches that bypass the debounce, e.g. history
    // restore, initial URL query — get the same "loading before translate"
    // behavior, not just clicks routed through runSearch().
    setSearchState({ loading: true, error: null });

    const preparedTextareas = typeof getSearchTextareas === 'function'
      ? getSearchTextareas(rawTextareas)
      : rawTextareas;
    const {
      translatedTextareas: textareas,
      translatedCount,
      failedCount
    } = await maybeTranslateTextareas(preparedTextareas);

    if (translatedCount > 0) {
      onTranslatedTextareas?.({
        textareas,
        translatedCount
      });
    } else if (failedCount > 0) {
      toasts.warning('Auto-translation unavailable. Using original query text.');
    }

    const req = ++reqId;

    const query = textareas
      .filter((t) => {
        const text = String(t?.value || '').trim();
        const simId = String(t?.similarityImgId || '').trim();
        return !!t?.enabled && (text.length > 0 || simId.length > 0);
      })
      .map((t) => {
        const text = String(t?.value || '').trim();
        const simId = String(t?.similarityImgId || '').trim();
        const legacyModel = String(t?.model || '').trim();
        const textModel = String(t?.textModel || legacyModel || '').trim();
        const imageModel = String(t?.imageModel || legacyModel || '').trim();
        let part = '';
        if (simId && text) part = `sim:${simId} text:${text}`;
        else if (simId) part = `sim:${simId}`;
        else part = text;
        // Include separate text/image model fingerprints in cache key so model changes bust cache.
        const tm = textModel || '__default_text__';
        const im = imageModel || '__default_image__';
        return `${part} tm:${tm} im:${im}`;
      })
      .join(' ');

    const relevanceFeedback = typeof getRelevanceFeedback === 'function'
      ? (getRelevanceFeedback() || null)
      : null;

    const rfFingerprint = relevanceFeedback
      ? ` rf:method=${String(relevanceFeedback.method || 'svm')} pos=${(relevanceFeedback.positiveIds || []).join(',')} neg=${(relevanceFeedback.negativeIds || []).join(',')} model=${String(relevanceFeedback.model || '')} addNeg=${Number.isFinite(Number(relevanceFeedback.numAdditionalNegatives)) ? Number(relevanceFeedback.numAdditionalNegatives) : ''}`
      : '';

    const queryResultK = typeof getQueryResultK === 'function'
      ? Number(getQueryResultK())
      : undefined;
    const queryKFingerprint = Number.isFinite(queryResultK) ? ` k:${Math.floor(queryResultK)}` : '';
    // Temporal parameters change multi-step results, so they are part of the cache key too.
    const temporalCandidateK = typeof getTemporalCandidateK === 'function' ? Number(getTemporalCandidateK()) : undefined;
    const temporalWindowForKey = typeof getTemporalWindowSeconds === 'function' ? Number(getTemporalWindowSeconds()) : undefined;
    const temporalFingerprint = textareas.filter((t) => t?.enabled).length > 1
      ? ` tk:${Number.isFinite(temporalCandidateK) ? Math.floor(temporalCandidateK) : ''} tw:${Number.isFinite(temporalWindowForKey) ? temporalWindowForKey : ''}`
      : '';
    const metadataFingerprint = Array.isArray(api?.defaultMetadataToRetrieve)
      ? ` meta:${api.defaultMetadataToRetrieve.map((field) => String(field || '').trim()).filter(Boolean).sort().join(',')}`
      : '';
    const cacheKey = `${query}${rfFingerprint}${queryKFingerprint}${temporalFingerprint}${metadataFingerprint}`;
    const cacheEnabled = typeof getCacheEnabled === 'function' ? !!getCacheEnabled() : true;

    const start = Date.now();
    let queryId = null;
    let request = null;
    // Exactly one outcome per submitted query: a failure while displaying an
    // already-received result set must not add a second one.
    let resultReported = false;
    const reportResult = (status, extra = {}) => {
      if (queryId == null || resultReported) return;
      resultReported = true;
      onQueryResult?.({ queryId, status, elapsedMs: Date.now() - start, request, ...extra });
    };

    // 1) Cache
    try {
      // The request body is built once, after translation: this exact object
      // is both sent to the backend and logged.
      request = api.buildSearchRequest(textareas, relevanceFeedback, temporalWindowForKey, queryResultK, temporalCandidateK);
      if (request) {
        queryId = onQuerySubmit?.({
          request,
          trigger: String(options?.trigger || 'explicit'),
          origin: options?.origin,
          timestamp: start,
          translation: {
            applied: translatedCount > 0,
            steps: textareas
              .map((t, index) => ({ step: index + 1, original: String(t?.translatedFrom || ''), translated: String(t?.value || '') }))
              .filter((t) => t.original && t.original !== t.translated)
          }
        }) ?? null;
      }

      const cached = cacheEnabled ? recentSearches.find(cacheKey) : null;
      if (cacheEnabled && cached?.results) {
        if (req !== reqId) return;

        if (cached.textareas?.length && isRestoringFromHistory()) {
          setTextareas(cached.textareas.map(t => ({ ...t })));
        }

        const submittedIds = getSubmittedIds();
        const transformed = transformSearchResults(cached.results, submittedIds);
        const { items: preparedItems, removedCount, duplicateCount, dedupeEnabled } = prepareResultItems(transformed);

        setSearchState({
          resultSet: cached.results,
          searchTime: Date.now() - start,
          error: null
        });

        reportResult('cache', { resultSet: cached.results });
        onSearchSnapshot?.({
          source: 'cache',
          textareas,
          relevanceFeedback,
          resultSet: cached.results,
          searchTime: Date.now() - start,
          translation: {
            enabled: typeof getAutoTranslateEnabled === 'function' ? !!getAutoTranslateEnabled() : false,
            translatedCount
          }
        });

        if (translatedCount > 0) {
          toasts.info(`Translated ${translatedCount} query step${translatedCount > 1 ? 's' : ''} to English.`);
        }

        const hydratedItems = await hydrateMediaUrls(preparedItems);
        if (req !== reqId) return;
        setImages(hydratedItems);
        setSearchState({ loading: false });

        await tick();
        if (!isRestoringFromHistory()) syncURL(textareas);

        if (removedCount > 0) {
          toasts.info(`Removed ${removedCount} duplicate result${removedCount > 1 ? 's' : ''} (kept top-ranked).`);
        }

        if (!dedupeEnabled && duplicateCount > 0) {
          toasts.info(`Detected ${duplicateCount} duplicate result${duplicateCount > 1 ? 's' : ''} (dedupe disabled).`);
        }

        toasts.success(`📦 Loaded ${hydratedItems.length} cached results!`);
        return;
      }

      // 2) API
      const framesPerRow = getFramesPerRow();
      const temporalWindowSeconds = typeof getTemporalWindowSeconds === 'function'
        ? Number(getTemporalWindowSeconds())
        : undefined;
      const resultSet = await api.search({
        request,
        textareas,
        relevanceFeedback,
        simReorder: false,
        framesPerRow,
        temporalWindowSeconds,
        resultK: queryResultK,
        temporalCandidateK
      });

      if (req !== reqId) {
        reportResult('discarded');
        return;
      }

      reportResult('ok', { resultSet });

      setSearchState({
        resultSet,
        searchTime: Date.now() - start,
        error: null
      });

      onSearchSnapshot?.({
        source: 'api',
        textareas,
        relevanceFeedback,
        resultSet,
        searchTime: Date.now() - start,
        translation: {
          enabled: typeof getAutoTranslateEnabled === 'function' ? !!getAutoTranslateEnabled() : false,
          translatedCount
        }
      });

      if (translatedCount > 0) {
        toasts.info(`Translated ${translatedCount} query step${translatedCount > 1 ? 's' : ''} to English.`);
      }

      const submittedIds = getSubmittedIds();
      const transformed = transformSearchResults(resultSet, submittedIds);
      const { items: preparedItems, removedCount, duplicateCount, dedupeEnabled } = prepareResultItems(transformed);
      const hydratedItems = await hydrateMediaUrls(preparedItems);
      if (req !== reqId) return;
      setImages(hydratedItems);
      setSearchState({ loading: false });

      await tick();
      if (!isRestoringFromHistory()) syncURL(textareas);

      if (hydratedItems.length > 0) {
        // Recent searches are always kept; the result set itself (the cache)
        // only when caching is enabled.
        if (cacheKey) {
          const similarityPreview = typeof getSimilarityPreview === 'function'
            ? getSimilarityPreview(rawTextareas)
            : null;
          recentSearches.add(cacheKey, hydratedItems.length, cacheEnabled ? resultSet : null, textareas, similarityPreview);
        }
        if (removedCount > 0) {
          toasts.info(`Removed ${removedCount} duplicate result${removedCount > 1 ? 's' : ''} (kept top-ranked).`);
        }

        if (!dedupeEnabled && duplicateCount > 0) {
          toasts.info(`Detected ${duplicateCount} duplicate result${duplicateCount > 1 ? 's' : ''} (dedupe disabled).`);
        }

        toasts.success(`🌐 Found ${hydratedItems.length} new results!`);
      } else {
        toasts.warning('No results found. Try different keywords.');
      }
    } catch (err) {
      reportResult(req !== reqId ? 'discarded' : 'error', { error: err?.message ?? String(err) });
      if (req !== reqId) return;

      setSearchState({
        resultSet: null,
        loading: false,
        error: err?.message ?? String(err)
      });

      toasts.error(`Search failed: ${err?.message ?? String(err)}`);
    }
  }

  return { runSearch, runSearchImmediate };
}

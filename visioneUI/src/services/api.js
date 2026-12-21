// src/services/api.js
import { VISIONE_SERVICES_URL, VISIONE_VIDEOS_URL, VISIONE_SEARCH_URL } from '$lib/urlConfig.js';
import { DEFAULT_TEXT_MODEL, DEFAULT_IMAGE_MODEL, DEFAULT_RELEVANCE_FEEDBACK_MODEL } from '../config/modelDefaults.js';
import { RF_METHODS, DEFAULT_RF_METHOD } from '../config/relevanceFeedbackConfig.js';
import { MIN_QUERY_RESULT_K, MAX_QUERY_RESULT_K, MIN_TEMPORAL_WINDOW_SECONDS, MAX_TEMPORAL_WINDOW_SECONDS } from '../config/searchLimits.js';
import { API_CONFIG } from '../config/apiConfig.js';
import { warnFallback } from '../lib/fallbackWarn.js';
import { resolveVideoTimeReferenceSeconds } from '../lib/videoTimeReference.js';
import { parseModelList } from '../lib/modelDiscovery.js';

class APIError extends Error {
  constructor(message, status, response) {
    super(message);
    this.name = 'APIError';
    this.status = status;
    this.response = response;
  }
}

// The dataserver's /discovery response declares, per collection, which
// element renditions/media kinds it can serve — and the name it uses for the
// same kind has changed across dataserver releases (older releases: plural
// "images"/"thumbnails"; current: singular "image"/"thumbnail"), and is
// growing to cover new kinds (video, and soon sound/audio). A literal
// equality check against one hardcoded spelling breaks — silently, since
// #buildCollectionElementUrl just returns null on no match — every time the
// backend renames a type again.
//
// Fix: resolve by a stable *semantic* kind instead. ELEMENT_TYPE_CANONICAL
// maps every spelling this frontend has ever used as a request (old or new)
// to that canonical kind, and ELEMENT_TYPE_ALIASES lists the known
// dataserver-side spellings to try, live, against whatever the active
// /discovery response actually declares. This means callers don't need to
// agree with the backend's current naming, and adapting to a future rename
// is a one-line addition to these tables instead of hunting down every call
// site again.
const ELEMENT_TYPE_CANONICAL = {
  image: 'image', images: 'image',
  thumbnail: 'thumbnail', thumbnails: 'thumbnail',
  video: 'video', videos: 'video',
  audio: 'audio', sound: 'audio', sounds: 'audio'
};

const ELEMENT_TYPE_ALIASES = {
  image: ['image', 'images'],
  thumbnail: ['thumbnail', 'thumbnails'],
  video: ['video', 'videos'],
  audio: ['audio', 'sound', 'sounds']
};

/**
 * Resolves `requestedType` (whatever spelling a caller used, old or new) to
 * whichever matching spelling `availableTypes` (the live /discovery list for
 * the active collection) actually declares, or null if none of the known
 * aliases for that kind are present.
 */
function resolveElementTypeAlias(requestedType, availableTypes) {
  const normalized = String(requestedType || '').trim().toLowerCase();
  if (!normalized) return null;
  const canonical = ELEMENT_TYPE_CANONICAL[normalized] || normalized;
  const aliases = ELEMENT_TYPE_ALIASES[canonical] || [normalized];
  const list = Array.isArray(availableTypes) ? availableTypes : [];
  return aliases.find((alias) => list.includes(alias)) || null;
}

// A /discovery element type that serves a video: "video"/"videos", or one of
// its renditions "video/<quality>".
function isVideoElementType(type) {
  const base = String(type || '').trim().toLowerCase().split('/')[0];
  return ELEMENT_TYPE_CANONICAL[base] === 'video';
}

// src/services/api.js
export class VisioneAPI {
  constructor(baseUrl = VISIONE_SERVICES_URL, videosBase = VISIONE_VIDEOS_URL, searchUrl = VISIONE_SEARCH_URL) {
    this.defaultBaseUrl = String(baseUrl || '').trim().replace(/\/+$/, '');
    this.defaultSearchUrl = String(searchUrl || '').trim();
    this.baseUrl = baseUrl;
    this.videosBase = videosBase;
    this.searchUrl = searchUrl;
    this.middleTimestampCache = new Map();
    this.middleTimestampInFlight = new Map();
    this.middleTimestampCacheMax = API_CONFIG.MIDDLE_TIMESTAMP_CACHE_MAX;
    this.middleTimestampTtlMs = API_CONFIG.MIDDLE_TIMESTAMP_CACHE_TTL_MS;
    this.defaultTextModel = DEFAULT_TEXT_MODEL;
    this.defaultImageModel = DEFAULT_IMAGE_MODEL;
    this.defaultSubqueryK = 10000;
    // k of each model's subquery when a step fuses several models with RRF.
    // Set per collection from the runtime profile ("search.modelFusionK", e.g.
    // 10000 for V3C); null keeps the step's own k.
    this.modelFusionK = null;
    this.defaultSingleK = 1000;
    this.defaultAggregatedK = 1000;
    this.defaultTemporalWindowSeconds = 50;
    this.defaultRelevanceFeedbackModel = DEFAULT_RELEVANCE_FEEDBACK_MODEL;
    // Bootstrap defaults only: both are overwritten as soon as /discovery resolves
    // (see configureSearchMetadataFromDiscovery in +page.svelte), which is the
    // dataset-agnostic source of truth (discovery's groupby_attribute, runtime
    // profile's queryFilters/titleFormatting fields).
    this.defaultMetadataToRetrieve = [];
    this.videoGroupField = 'hour_id';
    // Dataset's own declared mapping of semantic video-time keys ("item_time",
    // "item_start_time", "item_end_time") to the metadata field name that
    // carries them (e.g. V3C/V3C12's /discovery declares
    // { item_time: "start_time_seconds", ... }). Empty until
    // configureSearchMetadataFromDiscovery sets it; a dataset that never
    // declares this (e.g. LSC) just keeps it empty, so consumers fall back to
    // their own heuristics — see src/lib/videoTimeReference.js.
    this.videoTimeReferenceFields = {};
    // Field name that uniquely identifies an item/frame row in /field responses
    // (used by getVideoKeyframes). Empty until configureSearchMetadataFromDiscovery
    // (+page.svelte) sets it from runtimeProfiles.json's "media.itemIdField" — there's
    // no dataset-agnostic default worth guessing here.
    this.itemIdField = '';
    // Empty = unrestricted (discovery not resolved yet); populated with the active
    // dataset's real column names once available (see #isKnownMetadataField below).
    this.knownMetadataFields = new Set();
    this.supportsVideos = true;
    // Video rendition chosen in Settings: a /discovery type such as "video" or
    // "video/medium". Empty, or not declared by the active collection, means the
    // first video type of the /discovery list.
    this.preferredVideoQuality = '';
    this.elementUrlCache = new Map();
    this.elementUrlInFlight = new Map();
    this.elementUrlCacheMax = API_CONFIG.ELEMENT_URL_CACHE_MAX;
    this.elementUrlTtlMs = API_CONFIG.ELEMENT_URL_CACHE_TTL_MS;
    this.dataserverHost = '';
    this.discoveryCache = null;
    this.discoveryInFlight = null;
    this.dataserverDiscoveryCache = null;
    this.dataserverDiscoveryInFlight = null;
    this.activeCollectionName = '';
    this.translationCache = new Map();
    this.translationInFlight = new Map();
    this.translationCacheMax = API_CONFIG.TRANSLATION_CACHE_MAX;
    this.translationCacheTtlMs = API_CONFIG.TRANSLATION_CACHE_TTL_MS;
    // Bearer token required by the translator and QA agent endpoints; set
    // from Settings (uiStore.aiServicesToken) by +page.svelte.
    this.aiServicesToken = '';
  }

  #normalizeResultK(value, fallback = this.defaultSingleK) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
      if (value !== undefined) {
        warnFallback('api.normalizeResultK', `Non-numeric resultK "${value}", using fallback.`, { value, fallback });
      }
      return fallback;
    }
    return Math.min(MAX_QUERY_RESULT_K, Math.max(MIN_QUERY_RESULT_K, Math.floor(numeric)));
  }

  /** Fetch /discovery once and cache the result for the session. */
  async discovery() {
    if (this.discoveryCache) return this.discoveryCache;
    if (this.discoveryInFlight) return this.discoveryInFlight;

    const run = (async () => {
      const response = await this.#makeRequest(`${this.baseUrl}/discovery`, { retries: API_CONFIG.DISCOVERY_RETRIES });
      const data = await response.json();
      this.discoveryCache = data;
      return data;
    })();

    this.discoveryInFlight = run;
    try {
      return await run;
    } finally {
      this.discoveryInFlight = null;
    }
  }

  async dataserverDiscovery() {
    if (this.dataserverDiscoveryCache) return this.dataserverDiscoveryCache;
    if (this.dataserverDiscoveryInFlight) return this.dataserverDiscoveryInFlight;

    const run = (async () => {
      const dataserverBaseUrl = await this.#resolveDataserverBaseUrl();
      const response = await this.#makeRequest(`${dataserverBaseUrl}/discovery`, {
        retries: API_CONFIG.DATASERVER_DISCOVERY_RETRIES,
        timeout: API_CONFIG.DATASERVER_DISCOVERY_TIMEOUT_MS
      });
      const data = await response.json();
      this.dataserverDiscoveryCache = data;
      return data;
    })();

    this.dataserverDiscoveryInFlight = run;
    try {
      return await run;
    } finally {
      this.dataserverDiscoveryInFlight = null;
    }
  }

  #normalizeVideoId(videoId) {
    return String(videoId || '');
  }

  // ... #makeRequest e metodi esistenti ...

  async getMiddleTimestamp(imgId) {
    if (!imgId) throw new APIError('imgId is required', 400);

    // Collection has no videos: avoid requesting video-only timing fields.
    if (!this.supportsVideos) {
      return 0;
    }

    const key = String(imgId);
    const now = Date.now();
    const cached = this.middleTimestampCache.get(key);

    if (cached && now - cached.ts < this.middleTimestampTtlMs) {
      this.middleTimestampCache.delete(key);
      this.middleTimestampCache.set(key, cached);
      return cached.value;
    }

    if (this.middleTimestampInFlight.has(key)) {
      return this.middleTimestampInFlight.get(key);
    }

    const run = (async () => {
      let num = null;

      // Prefer the dataset's own declared time reference (e.g. V3C/V3C12's
      // /discovery "item_time" -> "start_time_seconds") — fetched by whatever
      // field name that dataset actually declares, instead of a fixed name.
      const itemTimeField = String(this.videoTimeReferenceFields?.item_time || '').trim();
      if (itemTimeField) {
        try {
          const metadata = await this.getField(imgId, [itemTimeField]);
          const value = Number(metadata?.[itemTimeField]);
          if (Number.isFinite(value) && value >= 0) num = value;
        } catch {
          // Fall through to the LSC-style fields below.
        }
      }

      // LSC-style metadata: hour_msb_middletime, fallback to video_offset_seconds.
      // Only requested when the active dataset actually declares them
      // (#isKnownMetadataField) — a dataset without these columns (e.g. V3C)
      // would otherwise make the backend fail on an undefined-column SQL error.
      if (!Number.isFinite(num)) {
        const candidateFields = ['hour_msb_middletime', 'video_offset_seconds']
          .filter((field) => this.#isKnownMetadataField(field));
        if (candidateFields.length > 0) {
          try {
            const metadata = await this.getField(imgId, candidateFields);
            const middle = Number(metadata?.hour_msb_middletime);
            const offset = Number(metadata?.video_offset_seconds);
            if (Number.isFinite(middle) && middle >= 0) {
              num = middle;
            } else if (Number.isFinite(offset) && offset >= 0) {
              num = offset;
            }
          } catch {
            // Fallback handled below.
          }
        }
      }

      // Legacy fallback kept for older deployments.
      if (!Number.isFinite(num)) {
        warnFallback(
          'api.getMiddleTimestamp',
          `Neither hour_msb_middletime nor video_offset_seconds available for "${imgId}"; falling back to legacy /core/getMiddleTimestamp endpoint.`,
          { imgId }
        );
        const url = `${this.baseUrl}/core/getMiddleTimestamp?id=${encodeURIComponent(imgId)}`;
        const res = await this.#makeRequest(url, {
          retries: API_CONFIG.LEGACY_MIDDLE_TIMESTAMP_RETRIES,
          timeout: API_CONFIG.LEGACY_MIDDLE_TIMESTAMP_TIMEOUT_MS
        });
        const text = await res.text();
        const legacyNum = Number(text);
        if (!Number.isFinite(legacyNum)) throw new APIError(`Non-numeric response: ${text}`, 500);
        num = legacyNum;
      }

      this.middleTimestampCache.set(key, { value: num, ts: Date.now() });
      while (this.middleTimestampCache.size > this.middleTimestampCacheMax) {
        const oldestKey = this.middleTimestampCache.keys().next().value;
        if (oldestKey === undefined) break;
        this.middleTimestampCache.delete(oldestKey);
      }

      return num;
    })();

    this.middleTimestampInFlight.set(key, run);
    try {
      return await run;
    } finally {
      this.middleTimestampInFlight.delete(key);
    }
  }

  getVideoUrl(videoId, quality = 'medium') {
    const vid = this.#normalizeVideoId(videoId);
    if (/^\d+$/.test(vid)) {
      return `${this.videosBase}/${vid}-${quality}.mp4`;
    }
    return `${this.videosBase}/${vid}.mp4`;
  }

  // Dataset-driven video URL resolution: some collections (e.g. V3C/V3C12) serve
  // full videos through the dataserver's per-collection route
  // (https://<dataserver>/<collection>/<video_id>/video, the same mechanism
  // already used for images/thumbnails via getElementUrl) rather than the flat
  // "<videosBase>/<id>[-quality].mp4" scheme getVideoUrl() assumes. Which one to
  // use is driven entirely by runtimeProfile.videoPlayer.urlSource — no dataset
  // name is checked here. Unset/anything else keeps the historical getVideoUrl()
  // behavior, so this is a non-breaking addition.
  //
  // No fallback between the two schemes: a dataset opts into exactly one, and
  // the legacy flat-mp4 scheme is no longer served by any current deployment —
  // silently falling back to it on a dataserver-lookup failure would just mask
  // the real error instead of surfacing it.
  async getPlayableVideoUrl(videoId, { urlSource, quality = 'medium' } = {}) {
    if (String(urlSource || '').trim().toLowerCase() === 'dataserver') {
      const url = String(await this.#buildPreferredVideoUrl(videoId) || '').trim();
      if (!url) {
        // Throw rather than return null: a caller that doesn't check for null
        // (e.g. handing this straight to a <video src>) would otherwise render
        // a silent black screen with no error anywhere — exactly the failure
        // mode this is meant to surface instead of hide.
        throw new APIError(
          `No playable "video" URL for id "${videoId}" (dataserver /discovery may not declare a "video"/"videos" ` +
          `type for the active collection, or the id doesn't exist there).`,
          502
        );
      }
      return url;
    }
    return this.getVideoUrl(videoId, quality);
  }

  setPreferredVideoQuality(quality = '') {
    this.preferredVideoQuality = String(quality || '').trim();
  }

  /**
   * Video renditions the dataserver declares for the active collection, in
   * /discovery order: "video" (or "videos") plus one "video/<quality>" entry per
   * pre-built rendition, e.g. ["video", "video/medium", "video/tiny"].
   * @returns {Promise<string[]>}
   */
  async getVideoQualityOptions() {
    const { availableTypes } = await this.#getDataserverCollectionAndTypes();
    return availableTypes.filter((type) => isVideoElementType(type));
  }

  async #buildPreferredVideoUrl(videoId) {
    const safeId = String(videoId || '').trim();
    if (!safeId) return null;
    const { collectionName, availableTypes } = await this.#getDataserverCollectionAndTypes();
    const videoTypes = availableTypes.filter((type) => isVideoElementType(type));
    const preferred = this.preferredVideoQuality;
    const selectedType = videoTypes.includes(preferred) ? preferred : videoTypes[0];
    if (!selectedType) return null;
    const dataserverBaseUrl = await this.#resolveDataserverBaseUrl();
    const typePath = selectedType.split('/').map((part) => encodeURIComponent(part)).join('/');
    return `${dataserverBaseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(safeId)}/${typePath}`;
  }

  setSupportsVideos(enabled) {
    this.supportsVideos = Boolean(enabled);
  }

  setServicesHost(host = '') {
    const normalized = this.#normalizeDataserverBaseUrl(host);
    const nextBaseUrl = normalized || this.defaultBaseUrl;
    if (!nextBaseUrl || nextBaseUrl === this.baseUrl) return;

    this.baseUrl = nextBaseUrl;
    this.searchUrl = `${nextBaseUrl}/search`;
    this.discoveryCache = null;
    this.discoveryInFlight = null;
  }

  setAiServicesToken(token = '') {
    this.aiServicesToken = String(token || '').trim();
  }

  #aiServicesAuthHeaders() {
    return this.aiServicesToken ? { Authorization: `Bearer ${this.aiServicesToken}` } : {};
  }

  setDataserverHost(host = '') {
    const normalized = String(host || '').trim().replace(/\/+$/, '');
    if (normalized === this.dataserverHost) return;

    this.dataserverHost = normalized;
    this.elementUrlCache.clear();
    this.elementUrlInFlight.clear();
    this.dataserverDiscoveryCache = null;
    this.dataserverDiscoveryInFlight = null;
  }

  setActiveCollectionName(collectionName = '') {
    const normalized = String(collectionName || '').trim().toLowerCase();
    if (normalized === this.activeCollectionName) return;
    this.activeCollectionName = normalized;
    this.elementUrlCache.clear();
    this.elementUrlInFlight.clear();
  }

  #normalizeDataserverBaseUrl(rawHost = '') {
    const raw = String(rawHost || '').trim().replace(/\/+$/, '');
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    return `https://${raw}`;
  }

  async #resolveDataserverBaseUrl() {
    const manual = this.#normalizeDataserverBaseUrl(this.dataserverHost);
    if (manual) return manual;

    const coreDiscovery = await this.discovery();
    const fromCore = this.#extractDefaultDataserverFromCoreDiscovery(coreDiscovery);
    const normalized = this.#normalizeDataserverBaseUrl(fromCore);

    if (!normalized) {
      throw new APIError('Unable to resolve dataserver host from /discovery', 500);
    }

    return normalized;
  }

  #extractDefaultDataserverFromCoreDiscovery(payload) {
    const direct = String(payload?.default_dataserver || '').trim();
    if (direct) return direct;

    const dataField = payload?.data;
    if (dataField && typeof dataField === 'object') {
      const nested = String(dataField?.default_dataserver || '').trim();
      if (nested) return nested;
    }

    const collections = Array.isArray(payload?.collections)
      ? payload.collections
      : (Array.isArray(payload?.data?.collections) ? payload.data.collections : []);

    for (const entry of collections) {
      const candidate = String(entry?.default_dataserver || '').trim();
      if (candidate) return candidate;
    }

    return '';
  }

  #extractDataserverCollectionsMap(payload) {
    if (!payload || typeof payload !== 'object') return {};

    const looksLikeMap = Object.values(payload).every((v) => Array.isArray(v));
    if (looksLikeMap) {
      return payload;
    }

    if (payload.data && typeof payload.data === 'object') {
      const nested = payload.data;
      const nestedLooksLikeMap = Object.values(nested).every((v) => Array.isArray(v));
      if (nestedLooksLikeMap) return nested;
    }

    return {};
  }

  async #getDataserverCollectionAndTypes() {
    const discovery = await this.dataserverDiscovery();
    const map = this.#extractDataserverCollectionsMap(discovery);
    const collectionNames = Object.keys(map);
    if (collectionNames.length === 0) {
      throw new APIError('Dataserver /discovery returned no collections', 500);
    }

    const active = String(this.activeCollectionName || '').trim().toLowerCase();
    const matchedCollection = collectionNames.find((name) => String(name || '').trim().toLowerCase() === active);
    if (!matchedCollection && active) {
      warnFallback(
        'api.getDataserverCollectionAndTypes',
        `Active collection "${active}" not found in dataserver /discovery (${collectionNames.join(', ')}); using "${collectionNames[0]}" instead.`,
        { active, collectionNames }
      );
    }
    const selectedCollection = matchedCollection || collectionNames[0];

    const availableTypes = (Array.isArray(map[selectedCollection]) ? map[selectedCollection] : [])
      .map((t) => String(t || '').trim())
      .filter(Boolean);

    return { collectionName: selectedCollection, availableTypes };
  }

  async #buildCollectionElementUrl(id, requestedType, availableTypes, collectionName) {
    const safeId = String(id || '').trim();
    if (!safeId) return null;

    const selectedType = resolveElementTypeAlias(requestedType, availableTypes);

    if (!selectedType) return null;

    const dataserverBaseUrl = await this.#resolveDataserverBaseUrl();
    return `${dataserverBaseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(safeId)}/${encodeURIComponent(selectedType)}`;
  }

  async #makeRequest(url, options = {}) {
    const { retries = API_CONFIG.DEFAULT_RETRIES, timeout = API_CONFIG.DEFAULT_TIMEOUT_MS, signal: externalSignal, ...fetchOptions } = options;
    
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const controller = new AbortController();
        const abortFromExternal = () => controller.abort();
        if (externalSignal) {
          if (externalSignal.aborted) {
            controller.abort();
          } else {
            externalSignal.addEventListener('abort', abortFromExternal, { once: true });
          }
        }
        const hasTimeout = Number(timeout) > 0;
        const timeoutId = hasTimeout ? setTimeout(() => controller.abort(), Number(timeout)) : null;
        
        const response = await fetch(url, {
          ...fetchOptions,
          signal: controller.signal
        });
        
        if (timeoutId) clearTimeout(timeoutId);
        if (externalSignal) {
          externalSignal.removeEventListener('abort', abortFromExternal);
        }
        
        if (!response.ok) {
          const text = await response.text();
          throw new APIError(`HTTP ${response.status}: ${text}`, response.status, response);
        }
        
        return response;
      } catch (error) {
        if (externalSignal?.aborted) {
          throw new APIError('Request aborted', 499);
        }
        if (attempt === retries) {
          if (error.name === 'AbortError') {
            throw new APIError('Request timeout', 408);
          }
          if (error instanceof APIError) throw error;
          throw new APIError(`Network error: ${error.message}`, 0, null);
        }
        // Exponential backoff for each retry
        await new Promise(resolve => setTimeout(resolve, Math.pow(2, attempt) * API_CONFIG.RETRY_BACKOFF_BASE_MS));
      }
    }
  }

  // Search API
  /**
   * Build the exact JSON body of POST /search for a query state. The body is
   * built once per search: the same object is sent (see search()) and logged,
   * so a logged request reproduces the query.
   * @returns {object|null} null when no enabled step has content
   */
  buildSearchRequest(textareas = [], relevanceFeedback = null, temporalWindowSeconds = undefined, resultK = undefined, temporalCandidateK = undefined) {
    const activeTextareas = (Array.isArray(textareas) ? textareas : []).filter((t) => {
      const text = String(t?.value || "").trim();
      const simId = String(t?.similarityImgId || "").trim();
      return !!t?.enabled && (text.length > 0 || simId.length > 0);
    });

    if (activeTextareas.length === 0) return null;

    const payload = this.#buildSearchPayload(activeTextareas, temporalWindowSeconds, resultK, temporalCandidateK);
    const normalizedRF = this.#buildRelevanceFeedback(relevanceFeedback);
    if (normalizedRF) {
      payload.relevance_feedback = normalizedRF;
    }
    return payload;
  }

  /**
   * Run a search. Pass `request` (from buildSearchRequest) to send that exact
   * body; otherwise it is built from the other arguments.
   */
  async search({ request = null, textareas, relevanceFeedback = null, temporalWindowSeconds = undefined, resultK = undefined, temporalCandidateK = undefined } = {}) {
    const payload = request
      || this.buildSearchRequest(textareas, relevanceFeedback, temporalWindowSeconds, resultK, temporalCandidateK);

    if (!payload) {
      throw new APIError('At least one textarea must be enabled and contain text or image similarity', 400);
    }
    const payloadText = JSON.stringify(payload);

    console.info('[VisioneAPI] POST /search payload', payload);
    console.info('[VisioneAPI] POST /search payload (text)', payloadText);

    const response = await this.#makeRequest(this.searchUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payloadText,
      retries: API_CONFIG.SEARCH_RETRIES
    });

    const data = await response.json();
    console.info('[VisioneAPI] POST /search response', data);
    return data;
  }

  // Similarity Search API
  async similaritySearch(baseImgId) {
    if (!baseImgId) {
      throw new APIError('BaseImgId is required for similarity search', 400);
    }

    const payload = {
      query: {
        item: `image:${String(baseImgId).trim()}`,
        model: this.defaultImageModel,
        k: this.defaultSingleK
      },
      metadata_to_retrieve: this.defaultMetadataToRetrieve
    };
    const payloadText = JSON.stringify(payload);

    console.info('[VisioneAPI] POST /search payload (similarity)', payload);
    console.info('[VisioneAPI] POST /search payload (similarity, text)', payloadText);

    const response = await this.#makeRequest(this.searchUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      retries: API_CONFIG.SEARCH_RETRIES
    });

    const data = await response.json();
    console.info('[VisioneAPI] POST /search response (similarity)', data);
    return data;
  }

  /**
   * @param {string[]|string} ids
   * @param {string[]|string} what
   * @returns {Promise<Array<{ id: string } & Record<string, string | null>>>}
   *   One row per id, each carrying an `id` plus one resolved URL (or null)
   *   per requested `what` slot (e.g. row.thumbnails, row.images) — the slot
   *   keys are dynamic (built from `what`), so without this JSDoc annotation
   *   TypeScript infers the return type as just `{ id: string }` from the
   *   `const row = { id }` literal below, and callers reading e.g.
   *   `row.thumbnails` (checkJs is off for this file, but its callers in
   *   .ts/lang="ts" files still get it type-checked) fail to compile.
   */
  async getElementUrlsBatch(ids = [], what = ['images']) {
    const normalizedIds = (Array.isArray(ids) ? ids : [ids])
      .map((v) => String(v || '').trim())
      .filter(Boolean);
    if (normalizedIds.length === 0) throw new APIError('ids is required', 400);

    const list = (Array.isArray(what) ? what : [what]).map((w) => String(w).trim()).filter(Boolean);
    if (list.length === 0) throw new APIError('what is required', 400);

    const { collectionName, availableTypes } = await this.#getDataserverCollectionAndTypes();
    const rows = await Promise.all(
      normalizedIds.map(async (id) => {
        const row = { id };
        await Promise.all(
          list.map(async (slot) => {
            row[slot] = await this.#buildCollectionElementUrl(id, slot, availableTypes, collectionName);
          })
        );
        return row;
      })
    );
    return rows;
  }

  async getElementUrl(id, what = ['images']) {
    if (!id) throw new APIError('id is required', 400);
    const list = (Array.isArray(what) ? what : [what]).map((w) => String(w).trim()).filter(Boolean);
    if (list.length === 0) throw new APIError('what is required', 400);

    const rows = await this.getElementUrlsBatch([id], list);
    const normalizedId = String(id).trim();
    return rows.find((row) => String(row?.id || '').trim() === normalizedId) || rows[0] || null;
  }

  async getElementUrls(id, what = ['images', 'thumbnails']) {
    if (!id) throw new APIError('id is required', 400);
    const list = (Array.isArray(what) ? what : [what]).map((w) => String(w).trim()).filter(Boolean);
    if (list.length === 0) throw new APIError('what is required', 400);

    const cacheKey = `${String(id)}::${list.join(',')}`;
    const now = Date.now();
    const cached = this.elementUrlCache.get(cacheKey);
    if (cached && now - cached.ts < this.elementUrlTtlMs) {
      this.elementUrlCache.delete(cacheKey);
      this.elementUrlCache.set(cacheKey, cached);
      return cached.value;
    }

    if (this.elementUrlInFlight.has(cacheKey)) {
      return this.elementUrlInFlight.get(cacheKey);
    }

    const run = (async () => {
      const raw = await this.getElementUrl(id, list);
      const urls = raw && typeof raw === 'object' ? raw : {};

      const normalized = {
        images: String(urls.images || '').trim() || null,
        thumbnails: String(urls.thumbnails || '').trim() || null,
        resizedVideosTiny: String(urls['resized-videos-tiny'] || urls.resizedVideosTiny || '').trim() || null,
      };

      this.elementUrlCache.set(cacheKey, { value: normalized, ts: Date.now() });
      while (this.elementUrlCache.size > this.elementUrlCacheMax) {
        const oldestKey = this.elementUrlCache.keys().next().value;
        if (oldestKey === undefined) break;
        this.elementUrlCache.delete(oldestKey);
      }

      return normalized;
    })();

    this.elementUrlInFlight.set(cacheKey, run);
    try {
      return await run;
    } finally {
      this.elementUrlInFlight.delete(cacheKey);
    }
  }

  async getField(id, fields = ['epoch']) {
    if (!id) throw new APIError('id is required', 400);
    const list = (Array.isArray(fields) ? fields : [fields]).map((f) => String(f).trim()).filter(Boolean);
    if (list.length === 0) throw new APIError('field is required', 400);

    const params = new URLSearchParams();
    params.set('id', String(id));
    list.forEach((f) => params.append('field', f));

    const response = await this.#makeRequest(`${this.baseUrl}/field?${params.toString()}`, {
      retries: API_CONFIG.FIELD_RETRIES
    });
    return response.json();
  }

  // Video Keyframes API
  // Returns Array<{ imgId: string, timestamp: number | null }>
  // New API only returns the item id field; timestamp is null and may be resolved later.
  async getVideoKeyframes(videoId) {
    if (!videoId) {
      throw new APIError('VideoId is required', 400);
    }
    if (!this.itemIdField) {
      throw new APIError('itemIdField is not configured (configureSearchMetadataFromDiscovery has not run yet)', 500);
    }

    const normalizedVideoId = this.#normalizeVideoId(videoId);

    // New API: /field?select_field=<videoGroupField>&select_value=<videoId>&field=<itemIdField>&...
    // videoGroupField/itemIdField are dataset-dependent (see configureSearchMetadataFromDiscovery
    // in +page.svelte). IMPORTANT: /field runs a literal `SELECT <fields> FROM table`, so
    // requesting a field that doesn't exist for the active dataset fails the *entire* request
    // (SQL "column does not exist"), not just that one field — hence the #isKnownMetadataField
    // filter below, instead of requesting a fixed LSC-shaped field list unconditionally.
    const optionalFields = ['epoch', 'year', 'month', 'day', 'hour', 'utc_offset_hours', 'location_country']
      .filter((field) => this.#isKnownMetadataField(field));

    // The dataset's own declared video-time-reference field(s) (e.g. V3C's
    // /discovery item_time -> "start_time_seconds") — without these, keyframes
    // returned here (used by VideoSummaryModal's "context view") never carry
    // the value getVideoPlayerStartFromProfile()/resolveVideoTimeReferenceSeconds()
    // need to seek the video player to this keyframe's time, unlike a regular
    // search result item (whose metadata already includes it via
    // defaultMetadataToRetrieve) — that mismatch is why playing a video from
    // the context view fell back to starting at 0 while the main results grid
    // didn't.
    const videoTimeReferenceFieldNames = Array.from(
      new Set(Object.values(this.videoTimeReferenceFields || {}))
    )
      .map((field) => String(field || '').trim())
      .filter((field) => field && this.#isKnownMetadataField(field));

    const requestedFields = Array.from(new Set([...optionalFields, ...videoTimeReferenceFieldNames]));

    const params = new URLSearchParams();
    params.set('select_field', this.videoGroupField);
    params.set('select_value', normalizedVideoId);
    [this.itemIdField, ...requestedFields].forEach((field) => params.append('field', field));

    const response = await this.#makeRequest(`${this.baseUrl}/field?${params.toString()}`, {
      retries: API_CONFIG.FIELD_RETRIES
    });

    const data = await response.json();

    if (!Array.isArray(data)) {
      throw new APIError('Invalid response from /field: expected array', 500);
    }

    const itemIdField = this.itemIdField;
    return data
      .filter((item) => item?.[itemIdField])
      .map((item) => {
        const videoTimeReferenceValues = {};
        videoTimeReferenceFieldNames.forEach((field) => {
          videoTimeReferenceValues[field] = item?.[field] ?? null;
        });

        // Prefer the dataset's own declared item_time field (e.g. V3C's
        // start_time_seconds) over epoch: datasets without a video concept
        // (LSC) only have epoch, but datasets with one (V3C) don't have
        // epoch at all, so falling back to epoch there always resolves to
        // null and made every keyframe's seek time wrong (see loadKeyframes'
        // linear index/count fallback in VideoPlayerModal.svelte).
        const resolvedTimestamp = resolveVideoTimeReferenceSeconds(item, this.videoTimeReferenceFields, 'item_time');

        return {
          imgId: String(item[itemIdField]),
          timestamp: resolvedTimestamp ?? (item?.epoch ?? null),
          epoch: item?.epoch ?? null,
          year: item?.year ?? null,
          month: item?.month ?? null,
          day: item?.day ?? null,
          hour: item?.hour ?? null,
          utc_offset_hours: item?.utc_offset_hours ?? null,
          location_country: item?.location_country ?? null,
          ...videoTimeReferenceValues,
          metadata: {
            epoch: item?.epoch ?? null,
            year: item?.year ?? null,
            month: item?.month ?? null,
            day: item?.day ?? null,
            hour: item?.hour ?? null,
            utc_offset_hours: item?.utc_offset_hours ?? null,
            location_country: item?.location_country ?? null,
            ...videoTimeReferenceValues
          }
        };
      });
  }

  async searchFramesByDay({ year, month, day, k = 7200 }) {
    const safeYear = Math.floor(Number(year));
    const safeMonth = Math.floor(Number(month));
    const safeDay = Math.floor(Number(day));
    const safeK = this.#normalizeResultK(k, 7200);

    if (!Number.isFinite(safeYear) || !Number.isFinite(safeMonth) || !Number.isFinite(safeDay)) {
      throw new APIError('Valid year, month, and day are required', 400);
    }

    const metadataToRetrieve = Array.from(new Set([
      ...this.defaultMetadataToRetrieve,
      'year',
      'month',
      'day',
      'hour',
      'epoch'
    ]));

    const payload = {
      query: {
        item: '',
        k: safeK,
        filters: {
          operator: 'and',
          arguments: [
            { comparator: 'eq', attribute: 'year', value: safeYear },
            { comparator: 'eq', attribute: 'month', value: safeMonth },
            { comparator: 'eq', attribute: 'day', value: safeDay }
          ]
        }
      },
      metadata_to_retrieve: metadataToRetrieve,
      reorder_by: { columns: ['epoch'] }
    };

    const payloadText = JSON.stringify(payload);
    console.info('[VisioneAPI] POST /search payload (context day)', payload);
    console.info('[VisioneAPI] POST /search payload (context day, text)', payloadText);

    try {
      const response = await this.#makeRequest(this.searchUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payloadText,
        retries: API_CONFIG.SEARCH_RETRIES
      });

      const data = await response.json();
      console.info('[VisioneAPI] POST /search response (context day)', data);
      return data;
    } catch (error) {
      console.error('[VisioneAPI] POST /search failed (context day)', { payload, error });
      throw error;
    }
  }

  // Health check API (optional)
  async healthCheck() {
    try {
      const response = await this.#makeRequest(`${this.baseUrl}/health`, {
        timeout: API_CONFIG.HEALTH_CHECK_TIMEOUT_MS
      });
      return { status: 'ok', timestamp: new Date().toISOString() };
    } catch (error) {
      return { status: 'error', error: error.message, timestamp: new Date().toISOString() };
    }
  }

  async translateText(text, { target = 'en', source = 'auto' } = {}) {
    const raw = String(text || '').trim();
    if (!raw) return raw;

    const cacheKey = `${source}|${target}|${raw}`;
    const now = Date.now();
    const cached = this.translationCache.get(cacheKey);
    if (cached && now - cached.ts < this.translationCacheTtlMs) {
      this.translationCache.delete(cacheKey);
      this.translationCache.set(cacheKey, cached);
      return cached.value;
    }

    if (this.translationInFlight.has(cacheKey)) {
      return this.translationInFlight.get(cacheKey);
    }

    const run = (async () => {
      const translated = await this.#translateTextRequest(raw, { target, source });
      this.translationCache.set(cacheKey, { value: translated, ts: Date.now() });
      while (this.translationCache.size > this.translationCacheMax) {
        const oldestKey = this.translationCache.keys().next().value;
        if (oldestKey === undefined) break;
        this.translationCache.delete(oldestKey);
      }
      return translated;
    })();

    this.translationInFlight.set(cacheKey, run);
    try {
      return await run;
    } finally {
      this.translationInFlight.delete(cacheKey);
    }
  }

  async streamQaAgent({ question, onEvent = null, onRequestId = null, signal = null } = {}) {
    const safeQuestion = String(question || '').trim();
    if (!safeQuestion) {
      throw new APIError('question is required', 400);
    }

    const payload = { question: safeQuestion };

    const response = await this.#makeRequest(`${this.baseUrl}/qa`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'text/event-stream',
        ...this.#aiServicesAuthHeaders()
      },
      body: JSON.stringify(payload),
      retries: API_CONFIG.QA_STREAM_RETRIES,
      timeout: API_CONFIG.QA_STREAM_TIMEOUT_MS,
      signal
    });

    if (!response.body) {
      throw new APIError('Streaming is not supported by this browser/environment', 500);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let currentEvent = null;
    let dataLines = [];
    let finalAnswer = '';
    let submitAnswer = '';
    let sources = [];

    const emit = (eventName, rawData) => {
      if (!eventName) return;

      let parsedData = rawData;
      try {
        parsedData = JSON.parse(rawData);
      } catch {
        // Keep raw string payload when JSON parsing fails.
      }

      if (eventName === 'answer') {
        finalAnswer = String(parsedData?.content || finalAnswer || '').trim();
      }
      if (eventName === 'answer_submit') {
        submitAnswer = String(parsedData?.content || submitAnswer || '').trim();
      }
      if (eventName === 'request_id') {
        const requestId = String(parsedData?.request_id || '').trim();
        if (requestId && typeof onRequestId === 'function') {
          onRequestId(requestId);
        }
      }
      if (eventName === 'sources') {
        const nextSources = Array.isArray(parsedData?.sources) ? parsedData.sources : [];
        sources = nextSources;
      }

      if (typeof onEvent === 'function') {
        onEvent({ type: eventName, data: parsedData, rawData });
      }
    };

    const flushCurrent = () => {
      if (!currentEvent) return;
      const rawData = dataLines.join('\n');
      emit(currentEvent, rawData);
      currentEvent = null;
      dataLines = [];
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIndex = -1;
        while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newlineIndex).replace(/\r$/, '');
          buffer = buffer.slice(newlineIndex + 1);

          if (line.startsWith('event:')) {
            flushCurrent();
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trimStart());
          } else if (line === '') {
            flushCurrent();
          }
        }
      }

      if (buffer.trim() || currentEvent) {
        if (buffer.trim()) {
          dataLines.push(buffer.trim());
        }
        flushCurrent();
      }

      return {
        answer: finalAnswer,
        submitAnswer,
        sources
      };
    } catch (error) {
      if (error?.name === 'AbortError' || signal?.aborted) {
        throw new APIError('QA stream aborted', 499);
      }
      if (error instanceof APIError) throw error;
      throw new APIError(`QA stream failed: ${error?.message || String(error)}`, 500);
    } finally {
      try { reader.releaseLock(); } catch {}
    }
  }

  async cancelQaRequest(requestId) {
    const id = String(requestId || '').trim();
    if (!id) return { cancelled: false, reason: 'missing-request-id' };

    try {
      const response = await this.#makeRequest(`${this.baseUrl}/qa/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Accept: 'application/json', ...this.#aiServicesAuthHeaders() },
        retries: API_CONFIG.QA_CANCEL_RETRIES,
        timeout: API_CONFIG.QA_CANCEL_TIMEOUT_MS
      });
      const payload = await response.json().catch(() => ({}));
      return payload && typeof payload === 'object'
        ? payload
        : { cancelled: true, request_id: id };
    } catch (error) {
      return { cancelled: false, request_id: id, reason: error?.message || 'cancel-request-failed' };
    }
  }

  async #translateTextRequest(raw, { target, source }) {
    const endpoint = `${this.baseUrl}/translate`;

    const response = await this.#makeRequest(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...this.#aiServicesAuthHeaders() },
      body: JSON.stringify({
        text: raw,
        source_language: source,
        target_language: target
      }),
      retries: API_CONFIG.TRANSLATE_RETRIES,
      timeout: API_CONFIG.TRANSLATE_TIMEOUT_MS
    });

    return await this.#extractTranslatedText(response, raw);
  }

  async #extractTranslatedText(response, fallbackRaw) {
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      const plain = String(await response.text() || '').trim();
      return plain || fallbackRaw;
    }

    const data = await response.json();
    const translated = this.#readTranslatedTextFromPayload(data, fallbackRaw);
    return translated || fallbackRaw;
  }

  #readTranslatedTextFromPayload(payload, fallbackRaw) {
    if (typeof payload === 'string') {
      const direct = payload.trim();
      return direct || fallbackRaw;
    }

    if (!payload || typeof payload !== 'object') {
      return fallbackRaw;
    }

    const candidates = [
      payload.translated_text,
      payload.translatedText,
      payload.translation,
      payload.translated,
      payload.english,
      payload.result,
      payload.text
    ];

    for (const value of candidates) {
      const normalized = String(value || '').trim();
      if (normalized) return normalized;
    }

    const nested = payload.data;
    if (nested && typeof nested === 'object') {
      return this.#readTranslatedTextFromPayload(nested, fallbackRaw);
    }

    return fallbackRaw;
  }

  #buildSearchPayload(activeTextareas, temporalWindowSeconds = undefined, resultK = undefined, temporalCandidateK = undefined) {
    const safeResultK = this.#normalizeResultK(resultK, this.defaultSingleK);
    // k of each step's result set before the steps are matched in time.
    const candidateK = Number.isFinite(Number(temporalCandidateK)) && Number(temporalCandidateK) > 0
      ? Math.floor(Number(temporalCandidateK))
      : this.defaultSubqueryK;
    const textareaNodes = activeTextareas
      .map((t) => this.#buildTextareaQueryNode(t, candidateK, candidateK))
      .filter(Boolean);

    if (textareaNodes.length === 0) {
      throw new APIError('No valid query items', 400);
    }

    if (textareaNodes.length === 1) {
      const singleTextareaNode = this.#buildTextareaQueryNode(
        activeTextareas[0],
        safeResultK,
        safeResultK
      );

      if (!singleTextareaNode) {
        throw new APIError('No valid query items', 400);
      }

      const metadataToRetrieve = this.#buildMetadataToRetrieve(singleTextareaNode);

      const payload = {
        query: singleTextareaNode,
        metadata_to_retrieve: metadataToRetrieve
      };

      if (this.#isFilterOnlyQueryNode(singleTextareaNode)) {
        payload.reorder_by = { columns: [this.#filterOnlyReorderColumn()] };
      }

      return payload;
    }

    if (temporalWindowSeconds !== undefined && !Number.isFinite(Number(temporalWindowSeconds))) {
      warnFallback(
        'api.buildSearchPayload.temporalWindowSeconds',
        `Non-numeric temporalWindowSeconds "${temporalWindowSeconds}", using default (${this.defaultTemporalWindowSeconds}).`,
        { temporalWindowSeconds }
      );
    }
    const safeTemporalWindowSeconds = Number.isFinite(Number(temporalWindowSeconds))
      ? Math.min(MAX_TEMPORAL_WINDOW_SECONDS, Math.max(MIN_TEMPORAL_WINDOW_SECONDS, Number(temporalWindowSeconds)))
      : this.defaultTemporalWindowSeconds;

    const temporalQuery = {
      query: {
        item: textareaNodes,
        aggregation_type: 'temporal',
        window_seconds: safeTemporalWindowSeconds,
        k: safeResultK
      }
    };

    const metadataToRetrieve = this.#buildMetadataToRetrieve(temporalQuery.query);

    const payload = {
      ...temporalQuery,
      metadata_to_retrieve: metadataToRetrieve
    };

    if (this.#isFilterOnlyQueryNode(temporalQuery.query)) {
      payload.reorder_by = { columns: [this.#filterOnlyReorderColumn()] };
    }

    return payload;
  }

  // Column that orders filter-only results chronologically: the dataset's own
  // declared "item_time" field (e.g. V3C's start_time_seconds, from /discovery),
  // falling back to LSC's "epoch" for datasets that don't declare one.
  #filterOnlyReorderColumn() {
    const itemTimeField = String(this.videoTimeReferenceFields?.item_time || '').trim();
    if (itemTimeField && this.#isKnownMetadataField(itemTimeField)) return itemTimeField;
    return 'epoch';
  }

  #isFilterOnlyQueryNode(node) {
    if (!node || typeof node !== 'object') return false;

    const item = node.item;

    if (Array.isArray(item)) {
      return item.length > 0 && item.every((child) => this.#isFilterOnlyQueryNode(child));
    }

    const value = typeof item === 'string' ? item.trim() : '';
    const hasFilters = Array.isArray(node?.filters?.arguments) && node.filters.arguments.length > 0;
    return value === '' && hasFilters;
  }

  #buildTextareaQueryNode(textarea, leafK, groupK) {
    const queryItems = this.#expandTextareaToItems(textarea);
    if (queryItems.length === 0) return null;

    const fusionK = Number(this.modelFusionK) > 0 ? Math.floor(Number(this.modelFusionK)) : null;
    const subqueries = queryItems.map((item) => {
      const defaultModel = item.type === 'image' ? this.defaultImageModel : this.defaultTextModel;
      const node = {
        item: item.value,
        model: item.model || defaultModel,
        k: item.multiModel && fusionK ? fusionK : leafK
      };

      if (item.filters && Array.isArray(item.filters.arguments) && item.filters.arguments.length > 0) {
        node.filters = this.#normalizeFilterComparators(item.filters);
      }

      return node;
    });

    if (subqueries.length === 1) {
      return subqueries[0];
    }

    return {
      item: subqueries,
      aggregation_type: 'rrf',
      k: groupK
    };
  }

  #expandTextareaToItems(textarea) {
    const raw = String(textarea?.value || '').trim();
    const { cleanText, filters } = this.#extractFiltersFromRawQuery(raw);
    const similarityImgId = String(textarea?.similarityImgId || '').trim();
    const legacyModel = String(textarea?.model || '').trim();
    // A step may select several models (comma-separated, see parseModelList):
    // each one becomes its own subquery, fused with RRF by #buildTextareaQueryNode.
    const textModels = parseModelList(textarea?.textModel || legacyModel);
    const imageModels = parseModelList(textarea?.imageModel || legacyModel);
    if (textModels.length === 0) textModels.push('');
    if (imageModels.length === 0) imageModels.push('');
    const out = [];
    const pushImage = (value) => imageModels.forEach((model) => out.push({ type: 'image', value, model, filters, multiModel: imageModels.length > 1 }));

    if (similarityImgId) {
      pushImage(`image:${similarityImgId}`);
    }

    if (cleanText) {
      const lowerRaw = cleanText.toLowerCase();
      if (lowerRaw.startsWith('similarity:')) {
        const legacyId = cleanText.slice('similarity:'.length).trim();
        if (legacyId) {
          pushImage(`image:${legacyId}`);
        }
      } else if (lowerRaw.startsWith('image:')) {
        pushImage(cleanText);
      } else {
        textModels.forEach((model) => out.push({ type: 'text', value: cleanText, model, filters, multiModel: textModels.length > 1 }));
      }
    }

    // Allow API requests with filter-only queries (e.g. "hour:10 day:12").
    // Emit an empty item and rely on filters + reorder_by for deterministic ordering.
    if (out.length === 0 && filters && Array.isArray(filters.arguments) && filters.arguments.length > 0) {
      // Filters only: the model doesn't affect the result, so one subquery is enough.
      out.push({ type: 'text', value: '', model: textModels[0], filters });
    }

    return out;
  }

  #buildMetadataToRetrieve(queryNode) {
    const defaults = Array.isArray(this.defaultMetadataToRetrieve)
      ? this.defaultMetadataToRetrieve.map((v) => String(v || '').trim()).filter(Boolean)
      : [];
    const fromFilters = Array.from(this.#collectFilterAttributes(queryNode));
    return Array.from(new Set([...defaults, ...fromFilters]));
  }

  #collectFilterAttributes(queryNode) {
    const out = new Set();

    const walk = (node) => {
      if (!node || typeof node !== 'object') return;

      const args = node?.filters?.arguments;
      if (Array.isArray(args)) {
        for (const arg of args) {
          const attr = String(arg?.attribute || '').trim();
          if (attr) out.add(attr);
        }
      }

      const item = node?.item;
      if (Array.isArray(item)) {
        item.forEach((sub) => walk(sub));
      }
    };

    walk(queryNode);
    return out;
  }

  #extractFiltersFromRawQuery(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return { cleanText: '', filters: null };

    const tokenPattern = /[^\s:]+:"[^"]*"|[^\s:]+:'[^']*'|\S+/g;
    const tokens = text.match(tokenPattern) || [];
    const passthroughTokens = [];
    const args = [];

    for (const token of tokens) {
      const firstColon = token.indexOf(':');
      if (firstColon <= 0) {
        passthroughTokens.push(token);
        continue;
      }

      const rawKey = token.slice(0, firstColon).trim();
      const rawValue = token.slice(firstColon + 1).trim();
      const parsed = this.#parseFilterToken(rawKey, rawValue);

      if (!parsed || !Array.isArray(parsed.arguments) || parsed.arguments.length === 0) {
        passthroughTokens.push(token);
        continue;
      }

      args.push(...parsed.arguments);
    }

    const cleanText = passthroughTokens.join(' ').replace(/\s+/g, ' ').trim();
    if (args.length === 0) return { cleanText: text, filters: null };

    return {
      cleanText,
      filters: {
        operator: 'and',
        arguments: args
      }
    };
  }

  // True when `attribute` is a real column of the active dataset. `knownMetadataFields`
  // is populated from /discovery's column schema (see configureSearchMetadataFromDiscovery
  // in +page.svelte); when empty (discovery not resolved yet, or the backend didn't
  // report a schema) we stay permissive, matching the pre-existing canRequestField
  // behavior elsewhere in the app.
  #isKnownMetadataField(attribute) {
    const set = this.knownMetadataFields;
    if (!(set instanceof Set) || set.size === 0) return true;
    return set.has(String(attribute || '').trim());
  }

  #parseFilterToken(key, rawValue) {
    const alias = String(key || '').trim().toLowerCase();
    const value = this.#unquoteValue(rawValue);
    if (!value) return null;

    if (alias === 'epoch_from' || alias === 'ef') {
      if (!this.#isKnownMetadataField('epoch')) return null;
      const parsed = this.#extractComparatorValue(value, 'gte');
      const numericValue = Number(parsed.value);
      if (!Number.isFinite(numericValue)) return null;
      return {
        arguments: [{ comparator: parsed.comparator, attribute: 'epoch', value: Math.floor(numericValue) }]
      };
    }

    if (alias === 'epoch_to' || alias === 'et') {
      if (!this.#isKnownMetadataField('epoch')) return null;
      const parsed = this.#extractComparatorValue(value, 'lte');
      const numericValue = Number(parsed.value);
      if (!Number.isFinite(numericValue)) return null;
      return {
        arguments: [{ comparator: parsed.comparator, attribute: 'epoch', value: Math.floor(numericValue) }]
      };
    }

    // Shortcut vocabulary for metadata fields that only some datasets have
    // (LSC-style lifelog fields, mostly). Gated below by #isKnownMetadataField
    // so a shortcut for a field the active dataset doesn't have falls through
    // to plain free-text search instead of silently filtering on nothing.
    const numericShortcuts = {
      y: 'year',
      year: 'year',
      m: 'month',
      month: 'month',
      d: 'day',
      day: 'day',
      h: 'hour',
      hour: 'hour',
      epoch: 'epoch',
      hr: 'heart_rate_bpm',
      heart_rate_bpm: 'heart_rate_bpm'
    };

    const textShortcuts = {
      semantic: 'semantic_name',
      sem: 'semantic_name',
      semantic_name: 'semantic_name',
      new_semantic_name: 'new_semantic_name',
      ns: 'new_semantic_name',
      type: 'type',
      country: 'location_country',
      location_country: 'location_country',
      location: 'location',
      music: 'music',
      timezone: 'timezone',
      tz: 'timezone',
      video_id: 'video_id',
      vid: 'video_id',
      id: 'id',
      shot_id: 'id'
    };

    // Exact-match fields (compared like "type" below, not free-text "fts").
    const exactMatchTextShortcuts = new Set(['type', 'video_id', 'id']);
    // Fields that only support equality, whatever comparator the token carries.
    const equalOnlyTextShortcuts = new Set(['id']);

    if (alias === 'date') {
      if (!this.#isKnownMetadataField('epoch')) return null;
      const dateArgs = this.#parseDateFilterArguments(value);
      return dateArgs.length > 0 ? { arguments: dateArgs } : null;
    }

    // Range filter over the dataset's own declared "item_time" semantic field
    // (e.g. V3C/V3C12's start_time_seconds — see videoTimeReferenceFields,
    // populated from /discovery's video_time_reference_attributes). Mirrors
    // "date" above, but resolves the real column name dynamically instead of
    // a hardcoded "epoch", so it stays a no-op (falls through to free text)
    // for a dataset that doesn't declare this mapping (e.g. LSC).
    if (alias === 'item_time' || alias === 'start_time_seconds') {
      const attribute = String(this.videoTimeReferenceFields?.item_time || '').trim();
      if (!attribute || !this.#isKnownMetadataField(attribute)) return null;
      const timeArgs = this.#parseItemTimeFilterArguments(value, attribute);
      return timeArgs.length > 0 ? { arguments: timeArgs } : null;
    }

    if (Object.prototype.hasOwnProperty.call(numericShortcuts, alias)) {
      const attribute = numericShortcuts[alias];
      if (!this.#isKnownMetadataField(attribute)) return null;
      const parsed = this.#extractComparatorValue(value, 'eq');
      const numericValue = Number(parsed.value);
      if (!Number.isFinite(numericValue)) return null;
      return {
        arguments: [{ comparator: parsed.comparator, attribute, value: numericValue }]
      };
    }

    if (Object.prototype.hasOwnProperty.call(textShortcuts, alias)) {
      const attribute = textShortcuts[alias];
      if (!this.#isKnownMetadataField(attribute)) return null;
      const parsed = this.#extractComparatorValue(value, exactMatchTextShortcuts.has(attribute) ? 'eq' : 'fts');
      const normalized = this.#normalizeTextFilterValue(parsed.value);
      if (!normalized) return null;
      const comparator = equalOnlyTextShortcuts.has(attribute) ? 'eq' : this.#normalizeComparator(parsed.comparator);
      return {
        arguments: [{ comparator, attribute, value: normalized }]
      };
    }

    return null;
  }

  #unquoteValue(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
      return raw.slice(1, -1).trim();
    }
    return raw;
  }

  #extractComparatorValue(raw, fallbackComparator) {
    const value = String(raw || '').trim();
    if (!value) return { comparator: fallbackComparator, value: '' };

    const namedMatch = value.match(/^(eq|ne|lt|gt|gte|lte|fts):(.*)$/i);
    if (namedMatch) {
      return { comparator: this.#normalizeComparator(namedMatch[1]), value: this.#unquoteValue(namedMatch[2]) };
    }

    const symbolicMatch = value.match(/^(>=|<=|!=|>|<|=|~)(.*)$/);
    if (symbolicMatch) {
      const symbol = symbolicMatch[1];
      const mapped = symbol === '>'
        ? 'gt'
        : symbol === '>='
          ? 'gte'
        : symbol === '<'
          ? 'lt'
          : symbol === '<='
              ? 'lte'
          : symbol === '!='
            ? 'ne'
            : symbol === '~'
              ? 'fts'
              : 'eq';
      return { comparator: mapped, value: this.#unquoteValue(symbolicMatch[2]) };
    }

    return { comparator: this.#normalizeComparator(fallbackComparator), value: this.#unquoteValue(value) };
  }

  #normalizeComparator(comparator) {
    const normalized = String(comparator || '').trim().toLowerCase();
    if (!normalized) return 'eq';
    const known = ['eq', 'ne', 'lt', 'gt', 'gte', 'lte', 'fts'];
    if (!known.includes(normalized)) {
      warnFallback('api.normalizeComparator', `Unrecognized comparator "${comparator}", using "fts".`, { comparator });
      return 'fts';
    }
    return normalized;
  }

  #normalizeFilterComparators(filters) {
    if (!filters || typeof filters !== 'object') return filters;
    const args = Array.isArray(filters.arguments) ? filters.arguments : [];
    return {
      ...filters,
      arguments: args.map((arg) => {
        if (!arg || typeof arg !== 'object') return arg;
        return {
          ...arg,
          comparator: this.#normalizeComparator(arg.comparator)
        };
      })
    };
  }

  #normalizeTextFilterValue(rawValue) {
    const value = String(rawValue || '').trim();
    if (!value) return '';
    return value;
  }

  #parseDateFilterArguments(rawValue) {
    const input = String(rawValue || '').trim();
    if (!input) return [];

    if (input.includes('..')) {
      const [fromRaw, toRaw] = input.split('..', 2);
      const from = this.#toEpochStart(fromRaw);
      const to = this.#toEpochEnd(toRaw);
      const out = [];
      if (Number.isFinite(from)) {
        out.push({ comparator: 'gt', attribute: 'epoch', value: Math.floor(from) - 1 });
      } else if (String(fromRaw || '').trim()) {
        warnFallback('api.parseDateFilterArguments', `Could not parse date range start "${fromRaw}"; dropping that bound.`, { fromRaw });
      }
      if (Number.isFinite(to)) {
        out.push({ comparator: 'lt', attribute: 'epoch', value: Math.floor(to) + 1 });
      } else if (String(toRaw || '').trim()) {
        warnFallback('api.parseDateFilterArguments', `Could not parse date range end "${toRaw}"; dropping that bound.`, { toRaw });
      }
      return out;
    }

    const parsed = this.#extractComparatorValue(input, 'eq');
    const comparator = parsed.comparator;
    const value = parsed.value;
    const start = this.#toEpochStart(value);
    const end = this.#toEpochEnd(value);

    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      warnFallback('api.parseDateFilterArguments', `Could not parse date value "${value}" from token "date:${input}"; the whole date filter is being silently dropped.`, { input, value });
      return [];
    }

    if (comparator === 'eq') {
      return [
        { comparator: 'gt', attribute: 'epoch', value: Math.floor(start) - 1 },
        { comparator: 'lt', attribute: 'epoch', value: Math.floor(end) + 1 }
      ];
    }

    if (comparator === 'ne') {
      return [{ comparator: 'ne', attribute: 'epoch', value: Math.floor(start) }];
    }

    if (comparator === 'gt') {
      return [{ comparator: 'gt', attribute: 'epoch', value: Math.floor(end) }];
    }

    if (comparator === 'lt') {
      return [{ comparator: 'lt', attribute: 'epoch', value: Math.floor(start) }];
    }

    return [];
  }

  // Parses "item_time:10..120" (range, inclusive) or "item_time:>=10" /
  // "item_time:gte:10" (single-bound comparator) against `attribute`, the
  // dataset's resolved item_time column (e.g. V3C's start_time_seconds).
  // Numeric analogue of #parseDateFilterArguments — no epsilon fudging since
  // gte/lte are plain numeric comparators here, not calendar-day boundaries.
  #parseItemTimeFilterArguments(rawValue, attribute) {
    const input = String(rawValue || '').trim();
    if (!input) return [];

    if (input.includes('..')) {
      const [fromRaw, toRaw] = input.split('..', 2);
      const fromTrimmed = String(fromRaw || '').trim();
      const toTrimmed = String(toRaw || '').trim();
      const from = fromTrimmed ? Number(fromTrimmed) : NaN;
      const to = toTrimmed ? Number(toTrimmed) : NaN;
      const out = [];
      if (Number.isFinite(from)) {
        out.push({ comparator: 'gte', attribute, value: from });
      } else if (fromTrimmed) {
        warnFallback('api.parseItemTimeFilterArguments', `Could not parse item_time range start "${fromRaw}"; dropping that bound.`, { fromRaw });
      }
      if (Number.isFinite(to)) {
        out.push({ comparator: 'lte', attribute, value: to });
      } else if (toTrimmed) {
        warnFallback('api.parseItemTimeFilterArguments', `Could not parse item_time range end "${toRaw}"; dropping that bound.`, { toRaw });
      }
      return out;
    }

    const parsed = this.#extractComparatorValue(input, 'eq');
    const numericValue = Number(parsed.value);
    if (!Number.isFinite(numericValue)) {
      warnFallback('api.parseItemTimeFilterArguments', `Could not parse item_time value "${parsed.value}" from token "item_time:${input}"; the whole filter is being silently dropped.`, { input, value: parsed.value });
      return [];
    }

    return [{ comparator: parsed.comparator, attribute, value: numericValue }];
  }

  #toEpochStart(rawDate) {
    const normalized = String(rawDate || '').trim();
    const withHour = normalized.match(/^(\d{4})-(\d{2})-(\d{2})(?:\s+([01]\d|2[0-3]))?$/);
    if (!withHour) return NaN;

    const year = Number(withHour[1]);
    const month = Number(withHour[2]);
    const day = Number(withHour[3]);
    const hour = withHour[4] != null ? Number(withHour[4]) : 0;

    const epochMs = Date.UTC(year, month - 1, day, hour, 0, 0, 0);
    if (!Number.isFinite(epochMs)) return NaN;
    return Math.floor(epochMs / 1000);
  }

  #toEpochEnd(rawDate) {
    const normalized = String(rawDate || '').trim();
    const withHour = normalized.match(/^(\d{4})-(\d{2})-(\d{2})(?:\s+([01]\d|2[0-3]))?$/);
    if (!withHour) return NaN;

    const year = Number(withHour[1]);
    const month = Number(withHour[2]);
    const day = Number(withHour[3]);
    const hour = withHour[4] != null ? Number(withHour[4]) : 23;
    const minute = withHour[4] != null ? 59 : 59;
    const second = withHour[4] != null ? 59 : 59;
    const millisecond = withHour[4] != null ? 999 : 999;

    const epochMs = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
    if (!Number.isFinite(epochMs)) return NaN;
    return Math.floor(epochMs / 1000);
  }

  #buildRelevanceFeedback(config) {
    if (!config || typeof config !== 'object') return null;

    const positiveIds = Array.from(new Set(
      (Array.isArray(config.positiveIds) ? config.positiveIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    ));

    const negativeIds = Array.from(new Set(
      (Array.isArray(config.negativeIds) ? config.negativeIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    ));

    if (positiveIds.length === 0 && negativeIds.length === 0) return null;

    const rawMethod = String(config.method || '').trim().toLowerCase();
    if (rawMethod && !RF_METHODS.includes(rawMethod)) {
      warnFallback('api.buildRelevanceFeedback.method', `Unrecognized relevance feedback method "${config.method}", using "${DEFAULT_RF_METHOD}".`, { method: config.method });
    }
    const method = RF_METHODS.includes(rawMethod) ? rawMethod : DEFAULT_RF_METHOD;

    const model = String(config.model || this.defaultRelevanceFeedbackModel).trim()
      || this.defaultRelevanceFeedbackModel;

    const explicitAdditional = Number(config.numAdditionalNegatives);
    const hasExplicitAdditional = Number.isFinite(explicitAdditional) && explicitAdditional >= 0;
    const fallbackAdditional = negativeIds.length === 0 ? 4 : 0;

    const out = {
      positive_ids: positiveIds,
      model,
      method
    };

    if (negativeIds.length > 0) {
      out.negative_ids = negativeIds;
    }

    if (hasExplicitAdditional) {
      out.num_additional_negatives = Math.floor(explicitAdditional);
    } else if (fallbackAdditional > 0) {
      out.num_additional_negatives = fallbackAdditional;
    }

    return out;
  }
}

// Export singleton instance
export const visioneAPI = new VisioneAPI();
export { APIError };
// Exported for unit testing (resolveElementTypeAlias.test.js) — not otherwise
// used outside this module.
export { resolveElementTypeAlias };

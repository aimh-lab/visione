// Named API services (core/search backends), one per dataset: the user lists
// them in Settings as name + URL and picks the active one from the toolbar.
// Switching reloads the page, so discovery, runtime profile, models and caches
// all start again from the new service. Pure module.

/** Name shown for the service built into the deployment (VITE_VISIONE_SERVICES_URL). */
export const DEFAULT_API_SERVICE_NAME = 'default';

/** 'host:port' or 'https://host:port/' -> 'https://host:port'; '' when empty. */
export function normalizeServiceUrl(raw) {
  const url = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!url) return '';
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

export function normalizeServiceName(raw) {
  return String(raw ?? '').trim();
}

/**
 * The services worth keeping: name and URL both set, the name not the built-in
 * one, each name once (the first wins, compared without case).
 * @param {unknown} list
 * @returns {{name: string, url: string}[]}
 */
export function normalizeApiServices(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of list) {
    const name = normalizeServiceName(entry?.name);
    const url = normalizeServiceUrl(entry?.url);
    const key = name.toLowerCase();
    if (!name || !url || key === DEFAULT_API_SERVICE_NAME || seen.has(key)) continue;
    seen.add(key);
    out.push({ name, url });
  }
  return out;
}

/**
 * Problems of the services as the user is editing them, one message per row
 * (null when the row is fine). Empty rows are fine: they are dropped on save.
 * @param {{name?: string, url?: string}[]} list
 */
export function validateApiServices(list) {
  const counts = new Map();
  for (const entry of list || []) {
    const key = normalizeServiceName(entry?.name).toLowerCase();
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
  }
  return (list || []).map((entry) => {
    const name = normalizeServiceName(entry?.name);
    const url = String(entry?.url ?? '').trim();
    if (!name && !url) return null;
    if (!name) return 'Name required';
    if (!url) return 'URL required';
    if (name.toLowerCase() === DEFAULT_API_SERVICE_NAME) return `"${DEFAULT_API_SERVICE_NAME}" is reserved for the built-in service`;
    if (counts.get(name.toLowerCase()) > 1) return 'Duplicate name';
    try {
      new URL(normalizeServiceUrl(url));
    } catch {
      return 'Invalid URL';
    }
    return null;
  });
}

/**
 * The service in use: the active one when it is still listed, else the built-in one.
 * @param {{name: string, url: string}[]} services
 * @param {string} activeName
 * @param {string} defaultUrl URL of the built-in service
 * @returns {{name: string, url: string, isDefault: boolean}}
 */
export function resolveActiveApiService(services, activeName, defaultUrl) {
  const key = normalizeServiceName(activeName).toLowerCase();
  const match = key ? normalizeApiServices(services).find((s) => s.name.toLowerCase() === key) : null;
  if (match) return { ...match, isDefault: false };
  return { name: DEFAULT_API_SERVICE_NAME, url: normalizeServiceUrl(defaultUrl), isDefault: true };
}

// Catalog of loggable events, read from the single source of truth
// docs/logging/hierarchy.json (documented in docs/logging/HIERARCHY.md and
// docs/logging/LOGGING.md). Pure module: no browser APIs.
import hierarchy from '../../../docs/logging/hierarchy.json';

export const LOG_VERSION = Number(hierarchy.logVersion) || 1;
export const HIERARCHY_VERSION = String(hierarchy.version || '');

/** Keys every record carries, on top of the per-action fields. */
export const BASE_KEYS = ['timestamp', 'action', 'value'];

/** @type {Map<string, {label: string, fields: Set<string>}>} */
export const LEAVES = new Map();
/** @type {Map<string, {fields: Set<string>}>} */
export const SYSTEM_RECORDS = new Map();
export const ATTRIBUTES = hierarchy.attributes || {};

(function collect(node, path) {
  if (!Array.isArray(node.children)) {
    LEAVES.set(path.join('.'), { label: node.label, fields: new Set(node.fields || []) });
    return;
  }
  node.children.forEach((child) => collect(child, path.concat(child.key)));
})(hierarchy, []);

for (const record of hierarchy.system || []) {
  SYSTEM_RECORDS.set(record.action, { fields: new Set(Object.keys(record.fields || {})) });
}

export function isKnownAction(action) {
  return LEAVES.has(action) || SYSTEM_RECORDS.has(action);
}

/** Top-level class of an action id: 'browsing', 'formulation', ..., or 'system'. */
export function classOf(action) {
  return String(action || '').split('.')[0];
}

/**
 * Check one event against the catalog.
 * @returns {string[]} problems found (empty when the event is valid)
 */
export function validateEvent(event) {
  const problems = [];
  if (!event || typeof event !== 'object') return ['event is not an object'];
  if (!Number.isFinite(event.timestamp)) problems.push('timestamp is not a number');
  const spec = LEAVES.get(event.action) || SYSTEM_RECORDS.get(event.action);
  if (!spec) {
    problems.push(`unknown action "${event.action}"`);
    return problems;
  }
  for (const key of Object.keys(event)) {
    if (BASE_KEYS.includes(key)) continue;
    if (!spec.fields.has(key)) problems.push(`field "${key}" is not declared for ${event.action}`);
  }
  return problems;
}

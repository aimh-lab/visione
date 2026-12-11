// Derives the Query Submission leaf of a search from the exact request body
// sent to POST /search (see rule 4 in docs/logging/HIERARCHY.md).
// Pure module.

const FILTER_FAMILY_BY_ATTRIBUTE = {
  date: 'time', year: 'time', month: 'time', day: 'time', hour: 'time',
  epoch: 'time', epoch_from: 'time', epoch_to: 'time', timezone: 'time',
  item_time: 'time', start_time_seconds: 'time',
  location_country: 'location', location: 'location',
  semantic_name: 'location', new_semantic_name: 'location',
  heart_rate_bpm: 'sensor', music: 'sensor',
  video_id: 'identifier', id: 'identifier'
};

export function filterFamilyOf(attribute) {
  return FILTER_FAMILY_BY_ATTRIBUTE[String(attribute || '').trim().toLowerCase()] || 'other';
}

/** Leaf sub-queries of one step (a step is a leaf, or an rrf group of leaves, one per model). */
function leavesOf(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node.item)) node.item.forEach((child) => leavesOf(child, out));
  else out.push(node);
  return out;
}

function describeStep(stepNode) {
  let text = '';
  let image = '';
  const attributes = new Set();
  for (const leaf of leavesOf(stepNode)) {
    const item = typeof leaf.item === 'string' ? leaf.item.trim() : '';
    if (item.toLowerCase().startsWith('image:')) image = image || item;
    else if (item) text = text || item;
    for (const arg of leaf?.filters?.arguments || []) {
      const attribute = String(arg?.attribute || '').trim();
      if (attribute) attributes.add(attribute);
    }
  }
  return { text, image, attributes };
}

const LEAF_BY_MODALITY = {
  text: ['query_submission.textual.text_query', 'query_submission.textual.temporal_text_query'],
  metadata: ['query_submission.textual.metadata_query', 'query_submission.textual.temporal_metadata_query'],
  image: ['query_submission.state_based.visual_similarity_query', 'query_submission.state_based.temporal_visual_similarity_query'],
  multimodal: ['query_submission.multimodal.multimodal_query', 'query_submission.multimodal.temporal_multimodal_query']
};

/**
 * @param {object} request exact body of POST /search
 * @returns {{action: string, value: string, steps: number, modality: string, filters: string[], feedback: {positive: number, negative: number} | null}}
 */
export function classifyQuery(request) {
  const query = request?.query;
  const isTemporal = query?.aggregation_type === 'temporal' && Array.isArray(query?.item);
  const steps = (isTemporal ? query.item : [query]).map(describeStep);

  const hasText = steps.some((s) => s.text);
  const hasImage = steps.some((s) => s.image);
  const modality = hasText && hasImage ? 'multimodal' : hasImage ? 'image' : hasText ? 'text' : 'metadata';

  const families = new Set();
  steps.forEach((s) => s.attributes.forEach((a) => families.add(filterFamilyOf(a))));

  const rf = request?.relevance_feedback;
  const positive = Array.isArray(rf?.positive_ids) ? rf.positive_ids.length : 0;
  const negative = Array.isArray(rf?.negative_ids) ? rf.negative_ids.length : 0;
  const feedback = positive + negative > 0 ? { positive, negative } : null;

  const action = feedback
    ? 'query_submission.state_based.relevance_feedback_query'
    : LEAF_BY_MODALITY[modality][steps.length > 1 ? 1 : 0];

  const value = steps
    .map((s) => [s.image, s.text].filter(Boolean).join(' '))
    .join(' >> ');

  return { action, value, steps: steps.length, modality, filters: Array.from(families).sort(), feedback };
}

/** DRES-style query events (TEXT / IMAGE / FILTER) for the result log, one per sub-query. */
export function dresEventsOf(request, timestamp) {
  const query = request?.query;
  const isTemporal = query?.aggregation_type === 'temporal' && Array.isArray(query?.item);
  const events = [];
  (isTemporal ? query.item : [query]).forEach((stepNode) => {
    for (const leaf of leavesOf(stepNode)) {
      const item = typeof leaf.item === 'string' ? leaf.item.trim() : '';
      if (item.toLowerCase().startsWith('image:')) {
        events.push({ timestamp, category: 'IMAGE', type: 'globalFeatures', value: item.slice('image:'.length), model: leaf.model });
      } else if (item) {
        events.push({ timestamp, category: 'TEXT', type: 'jointEmbedding', value: item, model: leaf.model });
      }
      for (const arg of leaf?.filters?.arguments || []) {
        events.push({ timestamp, category: 'FILTER', type: String(arg?.attribute || ''), value: JSON.stringify(arg) });
      }
    }
  });
  if (request?.relevance_feedback) {
    events.push({ timestamp, category: 'IMAGE', type: 'feedbackModel', value: JSON.stringify(request.relevance_feedback) });
  }
  return events;
}

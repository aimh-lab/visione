import { describe, it, expect } from 'vitest';
import { classifyQuery, dresEventsOf, filterFamilyOf } from './queryClassifier.js';
import { LEAVES } from './catalog.js';

const text = (value, extra = {}) => ({ item: value, model: 'clip', k: 100, ...extra });
const image = (id) => ({ item: `image:${id}`, model: 'dino', k: 100 });
const filters = (...attributes) => ({ filters: { arguments: attributes.map((attribute) => ({ attribute, comparator: '=', value: 1 })) } });
const rrf = (...items) => ({ item: items, aggregation_type: 'rrf', k: 100 });
const temporal = (...items) => ({ query: { item: items, aggregation_type: 'temporal', window_seconds: 60, k: 100 } });
const single = (node) => ({ query: node });
const leaf = (request) => classifyQuery(request).action.split('.').pop();

describe('classifyQuery', () => {
  it('covers the structure x modality matrix', () => {
    expect(leaf(single(text('a dog')))).toBe('text_query');
    expect(leaf(temporal(text('a dog'), text('a cat')))).toBe('temporal_text_query');
    expect(leaf(single(text('', filters('year'))))).toBe('metadata_query');
    expect(leaf(temporal(text('', filters('year')), text('', filters('hour'))))).toBe('temporal_metadata_query');
    expect(leaf(single(image('v1_3')))).toBe('visual_similarity_query');
    expect(leaf(temporal(image('v1_3'), image('v2_4')))).toBe('temporal_visual_similarity_query');
    expect(leaf(single(rrf(image('v1_3'), text('a dog'))))).toBe('multimodal_query');
    expect(leaf(temporal(image('v1_3'), text('a dog')))).toBe('temporal_multimodal_query');
  });

  it('returns leaves that exist in the catalog', () => {
    const requests = [single(text('a')), temporal(text('a'), image('b')), single(text('', filters('year'))),
      { ...single(text('a')), relevance_feedback: { positive_ids: ['x'] } }];
    for (const r of requests) expect(LEAVES.has(classifyQuery(r).action)).toBe(true);
  });

  it('treats several models of one step as one modality', () => {
    const r = classifyQuery(single(rrf(text('a dog'), text('a dog'))));
    expect(r.action).toMatch(/text_query$/);
    expect(r.steps).toBe(1);
    expect(r.value).toBe('a dog');
  });

  it('keeps filters as an attribute when combined with content', () => {
    const r = classifyQuery(single(text('a dog', filters('year', 'location_country', 'video_id', 'weird'))));
    expect(r.action).toMatch(/text_query$/);
    expect(r.filters).toEqual(['identifier', 'location', 'other', 'time']);
  });

  it('gives relevance feedback precedence and keeps structure and modality', () => {
    const r = classifyQuery({ ...temporal(text('a'), text('b')), relevance_feedback: { positive_ids: ['x', 'y'], negative_ids: ['z'] } });
    expect(r.action).toBe('query_submission.state_based.relevance_feedback_query');
    expect(r.steps).toBe(2);
    expect(r.modality).toBe('text');
    expect(r.feedback).toEqual({ positive: 2, negative: 1 });
  });

  it('builds a readable value', () => {
    expect(classifyQuery(temporal(rrf(image('v1_3'), text('red car')), text('a dog'))).value).toBe('image:v1_3 red car >> a dog');
  });
});

describe('dresEventsOf', () => {
  it('emits one DRES event per sub-query and filter', () => {
    const events = dresEventsOf(single(rrf(image('v1_3'), text('a dog', filters('year')))), 5);
    expect(events.map((e) => e.category)).toEqual(['IMAGE', 'TEXT', 'FILTER']);
    expect(events[0].value).toBe('v1_3');
  });
});

describe('filterFamilyOf', () => {
  it('maps attributes to families', () => {
    expect(filterFamilyOf('Year')).toBe('time');
    expect(filterFamilyOf('music')).toBe('sensor');
    expect(filterFamilyOf('unknown_field')).toBe('other');
  });
});

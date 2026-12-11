import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { LEAVES, SYSTEM_RECORDS, ATTRIBUTES, isKnownAction, classOf, validateEvent } from './catalog.js';

describe('catalog', () => {
  it('loads every leaf and system record of the hierarchy', () => {
    expect(LEAVES.size).toBeGreaterThan(80);
    expect(SYSTEM_RECORDS.has('system.segment_start')).toBe(true);
    expect(isKnownAction('browsing.inter_video.inspection.scroll')).toBe(true);
    expect(isKnownAction('browsing.inter_video')).toBe(false);
    expect(classOf('browsing.inter_video.inspection.scroll')).toBe('browsing');
  });

  it('declares only fields that exist in the attribute vocabulary', () => {
    for (const [id, leaf] of LEAVES) {
      for (const field of leaf.fields) expect(ATTRIBUTES[field], `${id} -> ${field}`).toBeTruthy();
    }
  });

  it('validates events against the declared fields', () => {
    expect(validateEvent({ timestamp: 1, action: 'browsing.inter_video.inspection.hover', value: 'a_1', item: 'a', frame_id: 'a_1', frame_t: 3.5, rank: 1, position: 1, queryId: 'q', displayId: 'd', durationMs: 80 })).toEqual([]);
    expect(validateEvent({ timestamp: 1, action: 'browsing.inter_video.inspection.hover', value: 'a', bogus: 1 })).toHaveLength(1);
    expect(validateEvent({ timestamp: 1, action: 'browsing.inter_video.inspection.hover', value: 'a', imgId: 'a', videoId: 'v' })).toHaveLength(2);
    expect(validateEvent({ timestamp: 1, action: 'nope', value: '' })[0]).toMatch(/unknown action/);
    expect(validateEvent({ action: 'answer_submission.text_answer', value: '' })[0]).toMatch(/timestamp/);
  });

  it('is fully documented in docs/logging/LOGGING.md', () => {
    const doc = readFileSync(new URL('../../../docs/logging/LOGGING.md', import.meta.url), 'utf8');
    for (const id of [...LEAVES.keys(), ...SYSTEM_RECORDS.keys()]) expect(doc.includes(`\`${id}\``), id).toBe(true);
    for (const name of Object.keys(ATTRIBUTES)) expect(doc.includes(`| \`${name}\` |`), name).toBe(true);
  });
});

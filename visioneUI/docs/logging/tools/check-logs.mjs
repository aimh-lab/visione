#!/usr/bin/env node
// Validates a folder of VISIONE logs against the catalog (../hierarchy.json)
// and prints a summary. Format: ../LOGGING.md.
//
//   node docs/logging/tools/check-logs.mjs <folder>
//
// <folder> is the folder chosen in VISIONE (containing one sub-folder per
// user) or a single user folder. Exit code 1 when problems are found.
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const catalog = JSON.parse(readFileSync(join(here, '..', 'hierarchy.json'), 'utf8'));

const fieldsByAction = new Map();
(function collect(node, path) {
  if (!Array.isArray(node.children)) return void fieldsByAction.set(path.join('.'), new Set(node.fields || []));
  node.children.forEach((child) => collect(child, path.concat(child.key)));
})(catalog, []);
for (const record of catalog.system || []) fieldsByAction.set(record.action, new Set(Object.keys(record.fields || {})));
const BASE = new Set(['timestamp', 'action', 'value']);

const root = process.argv[2];
if (!root || !existsSync(root)) {
  console.error('Usage: node check-logs.mjs <folder>');
  process.exit(2);
}

const isDir = (p) => existsSync(p) && statSync(p).isDirectory();
const userDirs = isDir(join(root, 'eventlog'))
  ? [root]
  : readdirSync(root).map((name) => join(root, name)).filter((p) => isDir(join(p, 'eventlog')));
if (userDirs.length === 0) {
  console.error(`No user folder with an eventlog/ sub-folder found in ${root}`);
  process.exit(2);
}

const problems = [];
const problem = (where, message) => problems.push(`${where}: ${message}`);
const notes = []; // not errors
// A keyframe (result row, display item, event): item and frame_id
// are required; frame_t is expected whenever item is a video (item !== frame_id).
let framesWithoutTime = 0;
let framesChecked = 0;
function checkFrame(where, frame, { rankRequired = false } = {}) {
  if (!frame || typeof frame !== 'object') return void problem(where, 'keyframe is not an object');
  framesChecked += 1;
  if (!frame.frame_id) problem(where, 'keyframe without frame_id');
  if (!frame.item) problem(where, 'keyframe without item');
  for (const legacy of ['frame', 'imgId', 'videoId']) if (legacy in frame) problem(where, `legacy field "${legacy}"`);
  if (frame.item && frame.frame_id && frame.item !== frame.frame_id && !Number.isFinite(frame.frame_t)) framesWithoutTime += 1;
  for (const key of ['rank', 'position']) {
    if (frame[key] !== undefined && !(Number.isInteger(frame[key]) && frame[key] >= 1)) problem(where, `${key} ${frame[key]} is not a 1-based integer`);
  }
  if (rankRequired && frame.rank === undefined) problem(where, 'keyframe without rank');
}

const readJson = (path) => {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (error) { problem(path, `not valid JSON (${error.message})`); return null; }
};

for (const userDir of userDirs) {
  const user = basename(userDir);
  const counts = new Map();
  const queries = new Map(); // queryId -> {submitted, result}
  const displays = new Map(); // displayId -> {count, viewed, at} for the displays written so far
  const isView = (action) => action === 'system.viewport' || action.endsWith('inspection.scroll');
  let events = 0;
  const files = readdirSync(join(userDir, 'eventlog')).filter((f) => f.endsWith('.json')).sort();

  for (const file of files) {
    const where = `${user}/eventlog/${file}`;
    const log = readJson(join(userDir, 'eventlog', file));
    if (!Array.isArray(log)) { if (log) problem(where, 'is not a JSON array'); continue; }
    if (log[0]?.action !== 'system.segment_start') problem(where, 'does not start with system.segment_start');
    if (log[0] && Number(log[0].logVersion) !== Number(catalog.logVersion)) {
      problem(where, `logVersion ${log[0].logVersion} differs from the catalog (${catalog.logVersion})`);
    }

    const [start, end] = file.split('_').map(Number);
    const stamps = log.map((e) => e.timestamp);
    if (start !== Math.min(...stamps) || end !== Math.max(...stamps)) problem(where, 'file name does not match the first/last event timestamps');

    let previous = -Infinity;
    log.forEach((event, i) => {
      const at = `${where}[${i}]`;
      events += 1;
      counts.set(event.action, (counts.get(event.action) || 0) + 1);
      if (!Number.isFinite(event.timestamp)) problem(at, 'timestamp is not a number');
      else if (event.timestamp < previous) problem(at, 'timestamp goes back in time');
      else previous = event.timestamp;

      const declared = fieldsByAction.get(event.action);
      if (!declared) return void problem(at, `unknown action "${event.action}"`);
      for (const key of Object.keys(event)) {
        if (!BASE.has(key) && !declared.has(key)) problem(at, `field "${key}" is not declared for ${event.action}`);
      }

      if (event.action === 'system.display') {
        if (!event.displayId) problem(at, 'system.display without displayId');
        else displays.set(event.displayId, { count: event.count, viewed: false, at });
      } else if (event.displayId && !displays.has(event.displayId)) {
        problem(at, `displayId ${event.displayId} has no earlier system.display`);
      }
      // Views: the range first..last of display positions on screen.
      if (isView(event.action)) {
        const display = displays.get(event.displayId);
        if (!event.displayId) problem(at, 'view without displayId');
        if (!(Number.isInteger(event.first) && Number.isInteger(event.last) && event.first >= 1 && event.first <= event.last)) {
          problem(at, `range ${event.first}-${event.last} is not 1 <= first <= last`);
        } else if (display && Number.isInteger(display.count) && event.last > display.count) {
          problem(at, `range ${event.first}-${event.last} beyond the ${display.count} keyframes of the display`);
        }
        if (event.value !== `${event.first}-${event.last}`) problem(at, `value "${event.value}" does not match first/last`);
        const firstView = event.action === 'system.viewport' && event.cause === 'display';
        if (display && !display.viewed && !firstView) problem(at, `first view of ${event.displayId} is not a system.viewport with cause display`);
        if (display && display.viewed && firstView) problem(at, `second system.viewport with cause display for ${event.displayId}`);
        if (display) display.viewed = true;
      }
      if (event.frame_id) checkFrame(at, event);
      else for (const key of ['rank', 'position']) {
        if (event[key] !== undefined && !(Number.isInteger(event[key]) && event[key] >= 1)) problem(at, `${key} ${event[key]} is not a 1-based integer`);
      }
      if (Array.isArray(event.items)) event.items.forEach((it, k) => checkFrame(`${at}.items[${k}]`, it, { rankRequired: event.view === 'results' }));

      if (event.action.startsWith('query_submission.') && event.request) {
        queries.set(event.queryId, { ...(queries.get(event.queryId) || {}), submitted: true });
      }
      if (event.action === 'system.query_result') {
        queries.set(event.queryId, { ...(queries.get(event.queryId) || {}), result: event.value });
        if ((event.value === 'ok' || event.value === 'cache') && !event.data_file) problem(at, 'no data_file');
      }
      for (const key of ['data_file', 'display_file']) {
        if (!event[key]) continue;
        const path = join(userDir, event[key]);
        if (!existsSync(path)) { problem(at, `${key} ${event[key]} does not exist`); continue; }
        const content = readJson(path);
        if (!content) continue;
        if (key === 'data_file') {
          const entry = Array.isArray(content) ? content[0] : null;
          if (!entry || !Array.isArray(entry.results)) problem(event[key], 'has no results array');
          else if (!entry.request) problem(event[key], 'has no request');
          else if (event.value === 'ok' && entry.queryId !== event.queryId) problem(event[key], 'queryId does not match the event');
          if (entry && Array.isArray(entry.results)) {
            entry.results.forEach((row, k) => {
              const rowAt = `${event[key]}.results[${k}]`;
              checkFrame(rowAt, row, { rankRequired: true });
              if (row.rank !== k + 1) problem(rowAt, `rank ${row.rank} should be ${k + 1}`);
              if (row.tuple !== undefined) {
                if (!Array.isArray(row.tuple)) problem(rowAt, 'tuple is not an array');
                else row.tuple.forEach((member, m) => { if (member !== null) checkFrame(`${rowAt}.tuple[${m}]`, member); });
              }
            });
          }
        } else {
          if (content.displayId !== event.displayId) problem(event[key], 'displayId does not match system.display');
          if (!Array.isArray(content.items)) problem(event[key], 'has no items array');
          else {
            if (content.items.length !== event.count) problem(event[key], 'number of items differs from the event count');
            content.items.forEach((it, k) => {
              const itemAt = `${event[key]}.items[${k}]`;
              checkFrame(itemAt, it, { rankRequired: content.view === 'results' });
              if (it.position !== k + 1) problem(itemAt, `position ${it.position} should be ${k + 1}`);
            });
          }
          if (content.data_file && !existsSync(join(userDir, content.data_file))) problem(event[key], `data_file ${content.data_file} does not exist`);
        }
      }
    });
  }

  const unseen = [...displays.entries()].filter(([, d]) => !d.viewed);
  if (unseen.length) {
    notes.push(`${user}: ${unseen.length} display(s) never on screen (grid hidden, or closed within 600 ms): ${unseen.slice(0, 5).map(([id]) => id).join(', ')}${unseen.length > 5 ? ', …' : ''}`);
  }

  for (const [queryId, state] of queries) {
    if (state.submitted && !state.result) problem(`${user} query ${queryId}`, 'has no system.query_result (the page was closed before the answer arrived?)');
    if (!state.submitted && state.result) problem(`${user} query ${queryId}`, 'has a result but no Query Submission event');
  }

  const byClass = new Map();
  for (const [action, n] of counts) byClass.set(action.split('.')[0], (byClass.get(action.split('.')[0]) || 0) + n);
  const count = (dir) => (isDir(join(userDir, dir)) ? readdirSync(join(userDir, dir)).length : 0);
  console.log(`\nUser ${user}: ${files.length} segment(s), ${events} events, ${count('results')} result files, ${count('display')} display files`);
  for (const [name, n] of [...byClass].sort((a, b) => b[1] - a[1])) console.log(`  ${name.padEnd(18)} ${n}`);
  if (process.argv.includes('--actions')) {
    for (const [name, n] of [...counts].sort((a, b) => b[1] - a[1])) console.log(`    ${String(n).padStart(6)}  ${name}`);
  }
}

if (notes.length) {
  console.log('\nNotes:');
  notes.forEach((n) => console.log(`  - ${n}`));
}

if (framesWithoutTime) {
  console.log(`\n${framesWithoutTime} of ${framesChecked} video keyframes have no frame_t (the backend did not return their time).`);
}

if (problems.length) {
  console.error(`\n${problems.length} problem(s):`);
  problems.slice(0, 200).forEach((p) => console.error(`  - ${p}`));
  process.exit(1);
}
console.log('\nNo problems found.');

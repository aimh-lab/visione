#!/usr/bin/env node
// Renders docs/logging/hierarchy.json (single source of truth of the VISIONE
// interaction hierarchy) into:
//   - visione-hierarchy.svg            dendrogram in the style of Fig. 1/2 of
//                                      Jäckl et al., ICMR '26 (leaves left, root right)
//   - HIERARCHY.md                     Mermaid diagram and leaf tables, between
//                                      <!-- BEGIN:x --> / <!-- END:x --> markers
//   - LOGGING.md                       attribute vocabulary, per-action reference
//                                      and system records, between the same markers
// Usage: node docs/logging/render-hierarchy.mjs   (from visioneUI/)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const tree = JSON.parse(readFileSync(join(here, 'hierarchy.json'), 'utf8'));

// ---------- normalise + validate ----------
const errors = [];
const ids = new Set();
function walk(node, parent, depth, top) {
  node.id = parent ? (parent.id ? `${parent.id}.${node.key}` : node.key) : '';
  node.depth = depth;
  node.top = top ?? node;
  if (parent) {
    if (!/^[a-z][a-z0-9_]*$/.test(node.key)) errors.push(`bad key "${node.key}" at ${node.id}`);
    if (ids.has(node.id)) errors.push(`duplicate id ${node.id}`);
    ids.add(node.id);
  }
  node.isLeaf = !node.children || node.children.length === 0;
  if (node.isLeaf) {
    for (const f of ['label', 'description', 'ui', 'equivalent', 'value']) {
      if (!node[f]) errors.push(`leaf ${node.id} missing "${f}"`);
    }
    if (!Array.isArray(node.fields)) errors.push(`leaf ${node.id} missing "fields"`);
    for (const field of node.fields || []) {
      if (!tree.attributes?.[field]) errors.push(`leaf ${node.id} uses undeclared attribute "${field}"`);
    }
    if (typeof node.logged !== 'boolean') errors.push(`leaf ${node.id} missing "logged"`);
  } else {
    node.children.forEach((c) => walk(c, node, depth + 1, parent ? node.top : c));
  }
}
walk(tree, null, 0, null);
tree.children.forEach((c) => { c.top = c; });
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

const leaves = [];
(function collect(n) { if (n.isLeaf) leaves.push(n); else n.children.forEach(collect); })(tree);

// ---------- SVG ----------
const COLORS = {
  formulation: '#2f6db5',
  query_submission: '#c96a12',
  traversing: '#7b4bb3',
  answer_submission: '#2f8a4c',
  browsing: '#13808a',
  other: '#6b7280'
};
const LEAF_W = 200, NODE_W = 178, BOX_H = 18, ROW = 22, GAP = 30, PAD = 16;
const maxInternalDepth = Math.max(...[...(function* g(n) { if (!n.isLeaf) { yield n.depth; for (const c of n.children) yield* g(c); } })(tree)]);
// column 0 = leaves (left); internal node at depth d sits in column (maxInternalDepth - d + 1)
const colX = (col) => PAD + (col === 0 ? 0 : LEAF_W + GAP + (col - 1) * (NODE_W + GAP));
const width = colX(maxInternalDepth + 1) + NODE_W + PAD;

let row = 0;
let lastTop = null;
(function place(n) {
  if (n.isLeaf) {
    if (lastTop && lastTop !== n.top) row += 0.6; // breathing space between top classes
    lastTop = n.top;
    n.y = PAD + row * ROW + BOX_H / 2;
    row += 1;
    n.x = colX(0);
    n.w = LEAF_W;
  } else {
    n.children.forEach(place);
    n.y = (n.children[0].y + n.children[n.children.length - 1].y) / 2;
    n.x = colX(maxInternalDepth - n.depth + 1);
    n.w = NODE_W;
  }
})(tree);
const height = Math.ceil(PAD * 2 + row * ROW);

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const parts = [];
(function draw(n) {
  const color = n === tree ? '#111827' : COLORS[n.top.key] || '#333';
  const dashed = n.top?.comparable === false ? ' stroke-dasharray="4 3"' : '';
  if (!n.isLeaf) {
    const busX = n.x - GAP / 2;
    const ys = n.children.map((c) => c.y);
    parts.push(`<path d="M${busX} ${Math.min(...ys)}V${Math.max(...ys)}M${busX} ${n.y}H${n.x}" stroke="${color}" fill="none"${dashed}/>`);
    for (const c of n.children) parts.push(`<path d="M${c.x + c.w} ${c.y}H${busX}" stroke="${color}" fill="none"${dashed}/>`);
    n.children.forEach(draw);
  }
  const weight = n.isLeaf ? 'normal' : 'bold';
  const fill = n.isLeaf ? '#ffffff' : n === tree ? '#111827' : color;
  const textFill = n.isLeaf ? '#111827' : '#ffffff';
  parts.push(
    `<g><title>${esc(n.id || 'visione')}${n.description ? ` — ${esc(n.description)}` : ''}</title>` +
    `<rect x="${n.x}" y="${n.y - BOX_H / 2}" width="${n.w}" height="${BOX_H}" rx="3" fill="${fill}" stroke="${color}"${dashed}/>` +
    `<text x="${n.x + 6}" y="${n.y + 4}" font-weight="${weight}" fill="${textFill}">${esc(n.label)}</text></g>`
  );
})(tree);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Helvetica, Arial, sans-serif" font-size="11">
<rect width="100%" height="100%" fill="#ffffff"/>
${parts.join('\n')}
</svg>
`;
writeFileSync(join(here, 'visione-hierarchy.svg'), svg);

// ---------- Mermaid ----------
const mid = (n) => (n.id ? n.id.replace(/\./g, '__') : 'visione');
const mlines = ['flowchart LR'];
(function m(n) {
  if (n.isLeaf) return;
  mlines.push(`  ${mid(n)}["<b>${n.label}</b>"]`);
  const leafKids = n.children.filter((c) => c.isLeaf);
  if (leafKids.length) {
    const label = leafKids.map((c) => c.label).join('<br/>');
    mlines.push(`  ${mid(n)}__leaves["${label}"]`);
    mlines.push(`  ${mid(n)} --> ${mid(n)}__leaves`);
  }
  for (const c of n.children.filter((c) => !c.isLeaf)) {
    mlines.push(`  ${mid(n)} --> ${mid(c)}`);
    m(c);
  }
})(tree);
for (const top of tree.children) {
  const c = COLORS[top.key];
  const nodes = [];
  (function g(n) { if (n.isLeaf) return; nodes.push(mid(n)); if (n.children.some((k) => k.isLeaf)) nodes.push(`${mid(n)}__leaves`); n.children.forEach(g); })(top);
  mlines.push(`  classDef ${top.key} stroke:${c},stroke-width:2px${top.comparable === false ? ',stroke-dasharray:4 3' : ''}`);
  mlines.push(`  class ${nodes.join(',')} ${top.key}`);
}
const mermaid = '```mermaid\n' + mlines.join('\n') + '\n```';

// ---------- Tables ----------
const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const tables = tree.children.map((top) => {
  const rows = leaves.filter((l) => l.top === top);
  const pathOf = (l) => l.id.split('.').slice(1, -1).length
    ? l.id.split('.').slice(1, -1).reduce((acc, k) => { const node = acc.node.children.find((c) => c.key === k); return { node, labels: [...acc.labels, node.label] }; }, { node: top, labels: [] }).labels.join(' › ')
    : '—';
  return [
    `### ${top.label}${top.comparable === false ? ' (not part of the cross-system hierarchy)' : ''}`,
    '',
    top.description ? `${top.description}\n` : '',
    '| ID | Interaction | Group | Definition | Where in VISIONE | PraK / Exquisitor equivalent |',
    '|---|---|---|---|---|---|',
    ...rows.map((l) => `| \`${l.id}\` | ${cell(l.label)} | ${cell(pathOf(l))} | ${cell(l.description)} | ${cell(l.ui)} | ${cell(l.equivalent)} |`),
    ''
  ].join('\n');
}).join('\n');

// ---------- inject into HIERARCHY.md ----------
const mdPath = join(here, 'HIERARCHY.md');
let md = readFileSync(mdPath, 'utf8');
function inject(name, content) {
  const re = new RegExp(`(<!-- BEGIN:${name} -->)[\\s\\S]*?(<!-- END:${name} -->)`);
  if (!re.test(md)) { console.error(`marker ${name} not found in HIERARCHY.md`); process.exit(1); }
  md = md.replace(re, `$1\n${content}\n$2`);
}
inject('mermaid', mermaid);
inject('tables', tables);
inject('stats', `_${leaves.length} leaf interactions in ${tree.children.length} top-level classes (hierarchy version ${tree.version})._`);
writeFileSync(mdPath, md);

// ---------- LOGGING.md (log format reference) ----------
const logPath = join(here, 'LOGGING.md');
let logMd = readFileSync(logPath, 'utf8');
function injectLog(name, content) {
  const re = new RegExp(`(<!-- BEGIN:${name} -->)[\\s\\S]*?(<!-- END:${name} -->)`);
  if (!re.test(logMd)) { console.error(`marker ${name} not found in LOGGING.md`); process.exit(1); }
  logMd = logMd.replace(re, `$1\n${content}\n$2`);
}
const fieldList = (fields) => (fields.length ? fields.map((f) => `\`${f}\``).join(', ') : '—');

injectLog('attributes', [
  '| Attribute | Type | Meaning |',
  '|---|---|---|',
  ...Object.entries(tree.attributes).map(([name, a]) => `| \`${name}\` | ${cell(a.type)} | ${cell(a.description)} |`)
].join('\n'));

injectLog('actions', tree.children.map((top) => [
  `### ${top.label}`,
  '',
  '| `action` | Logged | When | `value` | Other fields |',
  '|---|---|---|---|---|',
  ...leaves.filter((l) => l.top === top).map((l) => `| \`${l.id}\` | ${l.logged ? 'yes' : 'not yet'} | ${cell(l.description)} | ${cell(l.value)} | ${fieldList(l.fields)} |`),
  ''
].join('\n')).join('\n'));

injectLog('system', (tree.system || []).map((record) => [
  `### \`${record.action}\``,
  '',
  `${record.description}`,
  '',
  `\`value\`: ${record.value}`,
  '',
  '| Field | Meaning |',
  '|---|---|',
  ...Object.entries(record.fields).map(([name, meaning]) => `| \`${name}\` | ${cell(meaning)} |`),
  ''
].join('\n')).join('\n'));

const loggedCount = leaves.filter((l) => l.logged).length;
injectLog('stats', `_Log format version ${tree.logVersion}, hierarchy version ${tree.version}: ${loggedCount} of ${leaves.length} interactions are logged._`);
writeFileSync(logPath, logMd);

console.log(`OK: ${leaves.length} leaves (${loggedCount} logged), svg ${width}x${height}`);

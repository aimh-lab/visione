#!/usr/bin/env node
// Expands a log bundle (the single file exported by VISIONE in browsers that
// cannot write to a folder) into the standard folder layout of ../LOGGING.md.
//
//   node docs/logging/tools/unpack-bundle.mjs <bundle.json> <output-folder>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';

const [bundlePath, outDir] = process.argv.slice(2);
if (!bundlePath || !outDir) {
  console.error('Usage: node unpack-bundle.mjs <bundle.json> <output-folder>');
  process.exit(2);
}

const bundle = JSON.parse(readFileSync(bundlePath, 'utf8'));
if (bundle?.format !== 'visione-log-bundle' || typeof bundle.files !== 'object') {
  console.error('Not a VISIONE log bundle.');
  process.exit(2);
}

let written = 0;
for (const [path, content] of Object.entries(bundle.files)) {
  const relative = normalize(path);
  if (relative.startsWith('..') || relative.startsWith(sep)) {
    console.error(`Skipped unsafe path: ${path}`);
    continue;
  }
  const target = join(outDir, relative);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(content, null, 1));
  written += 1;
}
console.log(`Wrote ${written} files to ${outDir}`);

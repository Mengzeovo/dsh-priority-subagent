#!/usr/bin/env node
/** Build client.js from src/client/*.js. --check exits 1 when out of date. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { buildClientSource, listParts, OUTPUT } from './client-source.mjs';

const args = new Set(process.argv.slice(2));
let source;
try {
  source = buildClientSource({ allowPartial: args.has('--allow-partial') });
} catch (error) {
  console.error('build-client: ' + error.message);
  process.exit(1);
}
if (args.has('--check')) {
  const current = existsSync(OUTPUT) ? readFileSync(OUTPUT, 'utf8') : '';
  if (current !== source) {
    console.error('build-client: client.js is out of date; run node scripts/build-client.mjs');
    process.exit(1);
  }
  console.log('build-client: client.js is up to date (' + listParts().length + ' parts)');
} else {
  writeFileSync(OUTPUT, source);
  console.log('build-client: wrote client.js (' + source.split('\n').length + ' lines from ' + listParts().length + ' parts)');
}

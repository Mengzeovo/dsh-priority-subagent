import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGIN_PACKAGE, SUPPORTED_HOST } from '../lib/preset.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('package.json satisfies DSH publishable bundle and client manifest conventions', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.name, PLUGIN_PACKAGE);
  assert.equal(pkg.private, undefined, 'publishable bundle must not set private: true');
  assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.license, 'SEE LICENSE IN LICENSE');
  assert.equal(pkg.engines?.dsh, SUPPORTED_HOST);
  assert.equal(pkg.dsh?.manifestVersion, 1);
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh?.client?.platform, 'web');
  assert.ok(Array.isArray(pkg.keywords) && pkg.keywords.includes('dsh-plugin'));
  assert.equal(pkg.scripts?.prepare, undefined, 'prebuilt JS package should not require pnpm allowBuilds');
  assert.equal(pkg.exports?.['.'], './index.js');
  assert.equal(pkg.exports?.['./client'], './client.js');
  assert.equal(pkg.exports?.['./delegation'], './delegation.js');
  assert.equal(pkg.exports?.['./preset'], './lib/preset.js');
  assert.equal(pkg.exports?.['./cordis.patch.yml'], './cordis.patch.yml');
  assert.equal(pkg.exports?.['./locale/*.json'], './locale/*.json');
  assert.equal(pkg.exports?.['./icon'], './icon.svg');
  assert.equal(pkg.exports?.['./package.json'], './package.json');
  assert.equal(pkg.icon, './icon.svg');
  for (const entry of pkg.files) {
    assert.ok(existsSync(join(root, entry)), 'Missing published file entry: ' + entry);
  }
});

test('cordis.patch.yml and client.js stay bound to the declared package name', () => {
  const pkg = JSON.parse(read('package.json'));
  const patch = read('cordis.patch.yml');
  assert.match(patch, new RegExp(`id:\\s*priority-subagent\\b`));
  assert.match(patch, new RegExp(`name:\\s*['"]?${pkg.name}['"]?\\s*$`, 'm'));
  assert.doesNotMatch(patch, /@local\//);
  const client = read('client.js');
  assert.ok(client.includes(`id: '${pkg.name}'`), 'client.js module loader id must match package.json name');
  assert.ok(client.includes(`const PLUGIN_ID = '${pkg.name}';`), 'PLUGIN_ID must match package.json name');
});

test('offline DSH display metadata (icon and en/zh locale) is self-contained and valid', () => {
  const iconPath = join(root, 'icon.svg');
  const iconSize = statSync(iconPath).size;
  assert.ok(iconSize > 0 && iconSize <= 32 * 1024, 'icon.svg must be <= 32 KiB for market indexes');
  const svg = read('icon.svg');
  assert.match(svg, /^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.doesNotMatch(svg, /<script\b|javascript:|https?:\/\/(?!www\.w3\.org\/2000\/svg)/i);

  for (const lang of ['en', 'zh']) {
    const meta = JSON.parse(read(`locale/${lang}.json`)).meta;
    assert.equal(typeof meta?.title, 'string');
    assert.ok(meta.title.trim().length > 0, `locale/${lang}.json meta.title must be non-empty`);
    assert.equal(typeof meta?.description, 'string');
    assert.ok(meta.description.trim().length > 0, `locale/${lang}.json meta.description must be non-empty`);
  }
});

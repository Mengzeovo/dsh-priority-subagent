import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, previewMigration } from '../lib/config.js';

// Regression sample: five authorized routes across providers, in order,
// and the effective (last-declared) legacy efforts of the plugin row.
const SAMPLE_ALLOWED = [
  { provider: 'acme', model: 'alpha-pro' },
  { provider: 'lab', model: 'gamma-1' },
  { provider: 'acme', model: 'alpha-max' },
  { provider: 'beta', model: 'delta-flash' },
  { provider: 'beta', model: 'delta-max' },
];
const SAMPLE_LEGACY = {
  recommendedEfforts: {
    'acme/alpha-max': 'max',
    'lab/gamma-1': 'xhigh',
    'acme/alpha-pro': 'xhigh',
  },
};

test('a configuration without candidates has no automatic candidates', () => {
  assert.deepEqual(normalizeConfig(undefined), { candidates: [] });
  assert.deepEqual(normalizeConfig({}), { candidates: [] });
});

test('candidates keep their order, optional effort and slash-containing model ids', () => {
  const raw = {
    note: 'kept by the editor, ignored at runtime',
    candidates: [
      { provider: 'lab', model: 'gamma-1', effort: 'xhigh' },
      { provider: 'openrouter', model: 'org/model:free' },
    ],
  };
  const config = normalizeConfig(raw);
  assert.deepEqual(config, {
    candidates: [
      { provider: 'lab', model: 'gamma-1', effort: 'xhigh' },
      { provider: 'openrouter', model: 'org/model:free' },
    ],
  });
  assert.equal(Object.hasOwn(config.candidates[1], 'effort'), false);
  assert.ok(Object.isFrozen(config.candidates) && Object.isFrozen(config.candidates[0]));
  raw.candidates[0].model = 'changed';
  assert.equal(config.candidates[0].model, 'gamma-1');
});

test('malformed configuration or candidates are rejected', () => {
  for (const raw of [[], 'x', { candidates: {} }, { candidates: null }]) {
    assert.throws(() => normalizeConfig(raw), /priority-subagent/);
  }
  const route = { provider: 'lab', model: 'a' };
  for (const candidate of [
    null,
    [],
    'lab/a',
    { model: 'a' },
    { provider: 'lab' },
    { provider: '', model: 'a' },
    { provider: 'lab', model: '' },
    { provider: 1, model: 'a' },
    { ...route, effort: '' },
    { ...route, effort: 3 },
    { ...route, effort: null },
    { ...route, reasoningEffort: 'high' },
  ]) {
    assert.throws(
      () => normalizeConfig({ candidates: [candidate] }),
      /priority-subagent/,
      JSON.stringify(candidate),
    );
  }
  assert.throws(
    () => normalizeConfig({ candidates: [route, { ...route, effort: 'high' }] }),
    /repeats candidate "lab\/a"/,
  );
});

test('migration preview keeps the five sample routes in authorization order with their efforts', () => {
  assert.deepEqual(previewMigration(SAMPLE_LEGACY, SAMPLE_ALLOWED), {
    candidates: [
      { provider: 'acme', model: 'alpha-pro', effort: 'xhigh' },
      { provider: 'lab', model: 'gamma-1', effort: 'xhigh' },
      { provider: 'acme', model: 'alpha-max', effort: 'max' },
      { provider: 'beta', model: 'delta-flash' },
      { provider: 'beta', model: 'delta-max' },
    ],
    warnings: [],
  });
});

test('migration preview reports legacy preferences it cannot carry over instead of authorizing them', () => {
  const legacy = {
    onExhausted: 'inherit',
    recommendedEfforts: {
      'p/org/model': 'low',
      'acme/alpha-max': 'max',
      'gone/model-x': 'high',
      noslash: 'high',
      'lab/b': 3,
    },
  };
  const allowed = [
    { provider: 'p', model: 'org/model' },
    { provider: 'lab', model: 'b' },
    { provider: 'p', model: 'org/model' },
  ];
  const preview = previewMigration(legacy, allowed);
  assert.deepEqual(preview.candidates, [
    { provider: 'p', model: 'org/model', effort: 'low' },
    { provider: 'lab', model: 'b' },
  ]);
  assert.deepEqual(preview.warnings.map((w) => w.code).sort(), [
    'inherit-fallback',
    'invalid-preference',
    'invalid-preference',
    'unauthorized-preference',
    'unauthorized-preference',
  ]);
  const unauthorized = preview.warnings.filter((w) => w.code === 'unauthorized-preference').map((w) => w.route);
  assert.deepEqual(unauthorized, [
    { provider: 'acme', model: 'alpha-max', effort: 'max' },
    { provider: 'gone', model: 'model-x', effort: 'high' },
  ]);
  for (const warning of preview.warnings) assert.equal(typeof warning.message, 'string');
  assert.match(preview.warnings.find((w) => w.code === 'inherit-fallback').message, /继承/);
});

test('migration preview keeps distinct routes whose provider/model spellings coincide', () => {
  const allowed = [
    { provider: 'a', model: 'b/c' },
    { provider: 'a/b', model: 'c' },
  ];
  // 0.x keyed efforts as provider + '/' + model, so one key applied to both routes.
  assert.deepEqual(previewMigration({ recommendedEfforts: { 'a/b/c': 'high' } }, allowed), {
    candidates: [
      { provider: 'a', model: 'b/c', effort: 'high' },
      { provider: 'a/b', model: 'c', effort: 'high' },
    ],
    warnings: [],
  });
});

test('migration preview without legacy settings follows the authorization order only', () => {
  assert.deepEqual(previewMigration(undefined, SAMPLE_ALLOWED.slice(0, 2)), {
    candidates: SAMPLE_ALLOWED.slice(0, 2),
    warnings: [],
  });
  assert.deepEqual(previewMigration({ onExhausted: 'error' }, []), { candidates: [], warnings: [] });
});

test('legacy fields never become runtime candidates', () => {
  const legacy = {
    toolName: 'subagent_priority',
    provider: 'spawn',
    onExhausted: 'inherit',
    recommendedEfforts: { 'acme/alpha-max': 'max' },
  };
  assert.deepEqual(normalizeConfig(legacy), { candidates: [] });
});

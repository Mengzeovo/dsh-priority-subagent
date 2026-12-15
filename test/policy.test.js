import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAuthorization, readPolicy } from '../lib/policy.js';

const routes = [
  { provider: 'lab', model: 'a' },
  { provider: 'lab', model: 'org/b' },
];
const entry = (config) => ({
  options: {
    id: 'subagent-model-selection-settings',
    name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
    config,
  },
});

function rcHost(config, { entries = () => [entry(config)], mounted = true } = {}) {
  const services = {
    ...(mounted ? { subagentModelSelection: {} } : {}),
    configEditor: { entries },
  };
  return { get: (name) => services[name] };
}

test('enabled settings return the current ordered routes, detached from the configuration', () => {
  const read = readPolicy(rcHost({ enabled: true, allowedModels: routes }));
  assert.deepEqual(read, routes);
  read[0].model = 'changed';
  assert.equal(routes[0].model, 'a');
});

// Disabled routes are still parsed for display, so malformed ones are invalid
// even while disabled (see the shared verdict test below).
test('disabled settings are refused as turned off', () => {
  for (const config of [{ enabled: false, allowedModels: routes }, { allowedModels: routes }, undefined]) {
    assert.throws(() => readPolicy(rcHost(config)), { code: 'MODEL_SELECTION_DISABLED' });
  }
});

test('authorization that cannot be located or read is refused, never treated as absent', () => {
  const enabled = { enabled: true, allowedModels: routes };
  const cases = [
    rcHost(enabled, { mounted: false }),
    { get: (name) => (name === 'subagentModelSelection' ? null : { entries: () => [entry(enabled)] }) },
    rcHost(enabled, { entries: () => [] }),
    rcHost(enabled, { entries: () => [entry(enabled), entry(enabled)] }),
    rcHost(enabled, {
      entries: () => {
        throw new Error('loader busy');
      },
    }),
    { get: (name) => (name === 'subagentModelSelection' ? {} : undefined) },
    {
      get: () => {
        throw new Error('context disposed');
      },
    },
  ];
  for (const ctx of cases) {
    assert.throws(() => readPolicy(ctx), { code: 'MODEL_SELECTION_UNAVAILABLE' });
  }
});

test('enabled settings with missing, empty, malformed or duplicate routes are refused', () => {
  for (const allowedModels of [
    undefined,
    [],
    null,
    {},
    [null],
    [{ provider: '', model: 'm' }],
    [routes[0], { ...routes[0] }],
  ]) {
    assert.throws(() => readPolicy(rcHost({ enabled: true, allowedModels })), {
      code: 'INVALID_MODEL_SELECTION_SETTINGS',
    });
  }
  assert.throws(() => readPolicy(rcHost({ enabled: 'true', allowedModels: routes })), {
    code: 'INVALID_MODEL_SELECTION_SETTINGS',
  });
});

function outcome(read) {
  try {
    return { value: read() };
  } catch (error) {
    return { code: error.code };
  }
}

test('offline rows and the running host get one authorization verdict from the same row', () => {
  const id = 'subagent-model-selection-settings';
  const name = '@deepseek-ai/dsh-tool-subagent/model-selection-settings';
  const cases = [
    [
      { id, name: 'example', config: { enabled: true, allowedModels: routes } },
      { code: 'MODEL_SELECTION_UNAVAILABLE' },
    ],
    [{ id, name, config: { enabled: true, allowedModels: routes } }, { value: { enabled: true, routes } }],
    [
      { id, name, disabled: true, config: { enabled: true, allowedModels: routes } },
      { code: 'MODEL_SELECTION_UNAVAILABLE' },
    ],
    [{ id, name, config: { enabled: false, allowedModels: routes } }, { value: { enabled: false, routes } }],
    [{ id, name, config: { allowedModels: routes } }, { value: { enabled: false, routes } }],
    [
      { id, name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings' },
      { value: { enabled: false, routes: [] } },
    ],
    [
      { id, name, config: { enabled: false, allowedModels: [null] } },
      { code: 'INVALID_MODEL_SELECTION_SETTINGS' },
    ],
    [{ id, name, config: { enabled: true, allowedModels: [] } }, { code: 'INVALID_MODEL_SELECTION_SETTINGS' }],
    [
      { id, name, config: { enabled: 'true', allowedModels: routes } },
      { code: 'INVALID_MODEL_SELECTION_SETTINGS' },
    ],
  ];
  const live = (verdict) =>
    verdict.value === undefined
      ? verdict
      : verdict.value.enabled
        ? { value: verdict.value.routes }
        : { code: 'MODEL_SELECTION_DISABLED' };
  for (const [row, verdict] of cases) {
    const host = rcHost(undefined, { entries: () => [{ options: row }] });
    assert.deepEqual(
      outcome(() => readPolicy(host)),
      live(verdict),
      JSON.stringify(row),
    );
  }
  for (const [row, verdict] of cases) {
    assert.deepEqual(
      outcome(() => parseAuthorization(row)),
      verdict,
      JSON.stringify(row),
    );
  }
  for (const missing of [undefined, null, { id: 'other', config: { enabled: true, allowedModels: routes } }]) {
    assert.deepEqual(
      outcome(() => parseAuthorization(missing)),
      { code: 'MODEL_SELECTION_UNAVAILABLE' },
    );
  }
});

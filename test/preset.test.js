import { test } from 'node:test';
import assert from 'node:assert/strict';
import { derivePreset, prepareOverride, PLUGIN_PACKAGE } from '../lib/preset.js';
const official = '@deepseek-ai/dsh-tool-subagent';
const spawn = {
  id: 'tool-subagent',
  name: official,
  config: { provider: 'spawn', toolName: 'subagent', modelSelection: true, modelDiscovery: true },
};
const fork = { id: 'tool-subagent-fork', name: official, config: { provider: 'fork', toolName: 'subagent_fork' } };
function preset() {
  return structuredClone({
    id: 'preset-ptc',
    name: '@deepseek-ai/dsh-agent-preset',
    config: {
      id: 'ptc',
      plugins: [
        { id: 'delegation', name: 'cordis:group', group: true, config: [spawn, fork] },
        { id: 'other', name: 'example', disabled: { __jsExpr: 'false' } },
      ],
    },
  });
}
test('derive only the ordinary delegation slot without changing the source or conditions', () => {
  const source = preset();
  const expected = preset();
  expected.config.plugins[0].config[0].name = PLUGIN_PACKAGE + '/delegation';
  assert.deepEqual(derivePreset(source), expected);
  assert.deepEqual(source, preset());
  assert.throws(() => derivePreset(expected));
});
test('reject ambiguous delegated ownership even inside another nested group', () => {
  const source = preset();
  source.config.plugins.push({
    id: 'others',
    name: 'cordis:group',
    group: true,
    config: [{ ...spawn, id: 'conflict' }],
  });
  assert.throws(() => derivePreset(source), /ambiguous/i);
});
test('a version-locked override replaces only PTC config and accepts official defaultModel fallback in DSH 0.3', () => {
  const row = { ...preset(), disabled: false };
  const version = '0.3.0-rc.2';
  const effective = [{ id: 'tool-subagent', disabled: true }, row];
  assert.throws(() => prepareOverride(effective, '0.2.2-rc.5'), /version/);
  assert.throws(() => prepareOverride(effective, '0.4.0'), /version/);
  assert.throws(() => prepareOverride([...effective, row], version));
  assert.doesNotThrow(() =>
    prepareOverride(
      [
        ...effective,
        {
          id: 'subagent-model-selection-settings',
          name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
          config: { defaultModel: { provider: 'p', model: 'm' } },
        },
      ],
      version,
    ),
  );
  assert.deepEqual(prepareOverride(effective, version), {
    id: row.id,
    name: row.name,
    config: derivePreset(row).config,
  });
  row.config.plugins[0].config[0].config.agentOptions = { model: 'unexpected' };
  assert.throws(() => prepareOverride(effective, version));
});

test('configuration preview rejects duplicate or malformed official authorization', async () => {
  const { previewSettings } = await import('../lib/preset.js');
  const model = { provider: 'lab', model: 'a' };
  const official = {
    id: 'subagent-model-selection-settings',
    name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
    config: { enabled: true, allowedModels: [model] },
  };
  const old = { id: 'priority-subagent', name: PLUGIN_PACKAGE, config: { candidates: [model] } };
  assert.deepEqual(previewSettings([official, old]).candidates, [model]);
  official.config.allowedModels.push(model);
  assert.throws(() => previewSettings([official, old]), /repeat/);
  assert.throws(() => previewSettings([old, old, official]));
});

test('a second native default-name owner through a file URL blocks generation', () => {
  const source = preset();
  source.config.plugins.push({
    id: 'alias',
    name: 'file:///D:/DSH/node_modules/@deepseek-ai/dsh-tool-subagent/lib/index.js',
    config: { provider: 'spawn' },
  });
  assert.throws(() => prepareOverride([source], '0.3.0-rc.2'), /ambiguous/i);
});

test('do not silently accept a disabled, malformed or ambiguous delegation group', () => {
  for (const patch of [{ disabled: true }, { disabled: { __jsExpr: 'false' } }, { name: 'other' }]) {
    const current = preset();
    Object.assign(current.config.plugins[0], patch);
    assert.throws(() => prepareOverride([current], '0.3.0-rc.2'), /group/);
  }
  for (const alias of [
    { name: 'other-owner', config: { toolName: 'list_subagent_models' } },
    { name: 'native-alias', config: { provider: 'spawn' } },
    { name: '@deepseek-ai/dsh-tool-subagent', config: { provider: 'spawn', toolName: 'subagent_fork' } },
  ]) {
    const current = preset();
    current.config.plugins.push(alias);
    assert.throws(() => prepareOverride([current], '0.3.0-rc.2'), /ambiguous/i);
  }
});

test('offline preview reports the same typed authorization failure as live selection', async () => {
  const { previewSettings } = await import('../lib/preset.js');
  const bad = {
    id: 'subagent-model-selection-settings',
    name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
    config: { enabled: 'true', allowedModels: [] },
  };
  assert.throws(() => previewSettings([bad, { id: 'priority-subagent', name: PLUGIN_PACKAGE }]), {
    code: 'INVALID_MODEL_SELECTION_SETTINGS',
  });
});

test('a bare package alias can own the same implicit name even with another provider', () => {
  const source = preset();
  source.config.plugins.push({ id: 'fork-alias', name: 'renamed-package', config: { provider: 'fork' } });
  assert.throws(() => prepareOverride([source], '0.3.0-rc.2'), /ambiguous/i);
});

test('inspect named Cordis groups without a group marker and reject opaque include owners', () => {
  const source = preset();
  const nested = {
    name: '@deepseek-ai/cordis-plugin-group',
    config: [{ id: 'duplicate', name: official, config: { provider: 'spawn' } }],
  };
  source.config.plugins.push(nested);
  assert.throws(() => prepareOverride([source], '0.3.0-rc.2'), /ambiguous/i);
  nested.config = [];
  assert.doesNotThrow(() => prepareOverride([source], '0.3.0-rc.2'));
  nested.config.push({ name: '@deepseek-ai/cordis-plugin-include', config: { path: 'not-loaded.yml' } });
  assert.throws(() => prepareOverride([source], '0.3.0-rc.2'), /ambiguous/i);
});

test('matching ids on unrelated or missing modules do not establish authorization or routing ownership', async () => {
  const { previewSettings } = await import('../lib/preset.js');
  const row = {
    id: 'subagent-model-selection-settings',
    name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
    config: { enabled: true, allowedModels: [{ provider: 'lab', model: 'a' }] },
  };
  const plugin = { id: 'priority-subagent', name: PLUGIN_PACKAGE };
  for (const name of ['unrelated-example', undefined]) {
    assert.throws(() => previewSettings([{ ...row, name }, plugin]), { code: 'MODEL_SELECTION_UNAVAILABLE' });
    assert.throws(() => previewSettings([row, { ...plugin, name }]), /router/i);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import {
  PLUGIN_PACKAGE,
  SUPPORTED_HOST,
  isSupportedHostVersion,
  stockSpawn,
  derivePreset,
  prepareOverride,
  previewSettings,
  buildCompanionManifest,
} from '../lib/preset.js';

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function makeStock030Preset() {
  return {
    id: 'preset-ptc',
    name: '@deepseek-ai/dsh-agent-preset',
    config: {
      id: 'ptc',
      order: 3,
      plugins: [
        { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: 'You are a coding agent.' } },
        {
          id: 'tool-bash',
          name: '@deepseek-ai/dsh-tool-bash',
          disabled: { __jsExpr: "process.platform === 'win32'" },
        },
        {
          id: 'tool-pwsh',
          name: '@deepseek-ai/dsh-tool-pwsh',
          disabled: { __jsExpr: "process.platform !== 'win32'" },
        },
        { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs' },
        {
          id: 'skill-filesystem',
          name: '@deepseek-ai/dsh-skill-filesystem',
          config: {
            customSkillDirs: [
              {
                __jsExpr:
                  "process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills')",
              },
            ],
          },
        },
        {
          id: 'delegation',
          name: 'cordis:group',
          group: true,
          isolate: { workflowEngine: true },
          config: [
            { id: 'tool-subagent-control', name: '@deepseek-ai/dsh-tool-subagent-control', config: { interrupt: false } },
            {
              id: 'tool-subagent',
              name: '@deepseek-ai/dsh-tool-subagent',
              config: { provider: 'spawn', toolName: 'subagent', modelSelection: true, modelDiscovery: true },
            },
            {
              id: 'tool-subagent-fork',
              name: '@deepseek-ai/dsh-tool-subagent',
              config: { provider: 'fork', toolName: 'subagent_fork' },
            },
          ],
        },
        { id: 'tool-registry-ptc', name: '@deepseek-ai/dsh-tool-registry-ptc' },
        { id: 'tool-document', name: '@deepseek-ai/dsh-tool-document' },
        {
          id: 'tool-plugin-manager',
          name: '@deepseek-ai/dsh-plugin-manager/tools',
          disabled: { __jsExpr: "!ctx.get('profileContext')" },
        },
      ],
    },
  };
}

test('isSupportedHostVersion accepts DSH 0.3.0-rc.2 through 0.3.x GA and rejects incompatible versions', () => {
  assert.equal(SUPPORTED_HOST, '>=0.3.0-rc.2 <0.4.0');
  for (const ok of ['0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.10', '0.3.0', '0.3.1-rc.1', '0.3.1', '0.3.99']) {
    assert.equal(isSupportedHostVersion(ok), true, `expected ${ok} to be supported`);
  }
  for (const bad of [
    '0.2.2-rc.5',
    '0.2.3-alpha.1',
    '0.3.0-alpha.1',
    '0.3.0-beta.2',
    '0.3.0-rc.1',
    '0.4.0-alpha.1',
    '0.4.0',
    '1.0.0',
    '',
    'invalid',
    null,
    undefined,
  ]) {
    assert.equal(isSupportedHostVersion(bad), false, `expected ${String(bad)} to be rejected`);
  }
});

test('prepareOverride & derivePreset preserve 0.3.0-rc.2 upgrades, !!js nodes, and allow official defaultModel', () => {
  const preset = makeStock030Preset();
  const rows = [
    preset,
    {
      id: 'subagent-model-selection-settings',
      name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
      config: {
        enabled: true,
        allowedModels: [{ provider: 'acme', model: 'alpha-pro' }],
        defaultModel: { provider: 'lab', model: 'gamma-1' },
      },
    },
    {
      id: 'priority-subagent',
      name: PLUGIN_PACKAGE,
      config: {
        candidates: [{ provider: 'acme', model: 'alpha-pro', effort: 'xhigh' }],
      },
    },
  ];

  // Must not throw when defaultModel is present, and must accept both 0.3.0-rc.2 and 0.3.0 GA
  const override = prepareOverride(rows, '0.3.0-rc.2');
  assert.doesNotThrow(() => prepareOverride(rows, '0.3.0'));
  assert.throws(() => prepareOverride(rows, '0.2.2-rc.5'), /Unsupported DSH version/);

  assert.equal(override.config.order, 3);
  const delegation = override.config.plugins.find((p) => p.id === 'delegation');
  const spawn = delegation.config.find((p) => p.id === 'tool-subagent');
  const fork = delegation.config.find((p) => p.id === 'tool-subagent-fork');
  assert.equal(spawn.name, PLUGIN_PACKAGE + '/delegation');
  assert.equal(stockSpawn(spawn.config), true);
  assert.equal(fork.name, '@deepseek-ai/dsh-tool-subagent');

  // Verify original preset was not mutated
  assert.equal(
    preset.config.plugins.find((p) => p.id === 'delegation').config.find((p) => p.id === 'tool-subagent').name,
    '@deepseek-ai/dsh-tool-subagent',
  );

  // Verify every !!js expression node survived derivePreset verbatim
  assert.deepEqual(
    override.config.plugins.find((p) => p.id === 'tool-bash').disabled,
    { __jsExpr: "process.platform === 'win32'" },
  );
  assert.deepEqual(
    override.config.plugins.find((p) => p.id === 'skill-filesystem').config.customSkillDirs[0],
    preset.config.plugins.find((p) => p.id === 'skill-filesystem').config.customSkillDirs[0],
  );
  assert.deepEqual(
    override.config.plugins.find((p) => p.id === 'tool-plugin-manager').disabled,
    { __jsExpr: "!ctx.get('profileContext')" },
  );

  // previewSettings succeeds and surfaces defaultModel
  const summary = previewSettings(rows);
  assert.equal(summary.grants, 1);
  assert.deepEqual(summary.defaultModel, { provider: 'lab', model: 'gamma-1' });

  const manifest = buildCompanionManifest({
    version: '1.1.0',
    sourceSha256: 'aaa',
    overlaySha256: 'bbb',
  });
  assert.equal(manifest.engines.dsh, SUPPORTED_HOST);
  assert.equal(manifest.name, '@local/dsh-priority-subagent-ptc');
  assert.equal(manifest.private, true);
  assert.equal(manifest.dsh.bundle.patch, 'cordis.patch.yml');
});

test('scripts/preview.mjs uses DSH 0.3 parseEntryYaml/stringifyEntryYaml and overlayPaths (no entryListSchema/js-yaml)', () => {
  const previewSrc = readFileSync(join(pluginRoot, 'scripts/preview.mjs'), 'utf8');
  assert.match(previewSrc, /parseEntryYaml/);
  assert.match(previewSrc, /stringifyEntryYaml/);
  assert.match(previewSrc, /overlayPaths/);
  assert.doesNotMatch(previewSrc, /entryListSchema/);
  assert.doesNotMatch(previewSrc, /js-yaml/);
});

test('all plugin .js and .mjs files pass node --check syntax verification', () => {
  const files = [
    'index.js',
    'delegation.js',
    'client.js',
    'lib/catalog.js',
    'lib/config.js',
    'lib/plugin.js',
    'lib/policy.js',
    'lib/preset.js',
    'lib/selection.js',
    'lib/settings.js',
    'scripts/preview.mjs',
  ];
  for (const rel of files) {
    execFileSync(process.execPath, ['--check', join(pluginRoot, rel)], { stdio: 'pipe' });
  }
});

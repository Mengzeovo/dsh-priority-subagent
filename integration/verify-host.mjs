// Real DSH 0.3.x host verification against a disposable profile and the installed
// app-boot / cordis-plugin-include / dsh-tool-subagent modules. Never touches user data.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packageRoot = resolve(process.argv[2] || project);
const install = process.env.ROUTE_TEST_ROOT;
if (!install) throw new Error('ROUTE_TEST_ROOT must point to the DSH Desktop installation directory');

const hostCandidates = [
  resolve(install, 'resources/app.asar/dsh'),
  resolve(install, 'Contents/Resources/app.asar/dsh'),
  resolve(install),
];
const host = hostCandidates.find((c) => existsSync(join(c, 'package.json'))) ?? hostCandidates[0];
const anchor = join(host, 'package.json');
const req = createRequire(anchor);
const loadDsh = (name) => {
  try {
    return import(pathToFileURL(req.resolve('@deepseek-ai/' + name)).href);
  } catch {
    return import(pathToFileURL(join(host, 'node_modules/@deepseek-ai', name, 'lib/index.js')).href);
  }
};

const app = await loadDsh('dsh-app-boot');
const { parseEntryYaml, stringifyEntryYaml } = await loadDsh('cordis-plugin-include');
const nativeSubagent = await loadDsh('dsh-tool-subagent');
const hostVersion = app.getDshRuntimeVersion();

// 1. Manifest, compatibility, and offline display metadata (icon + en/zh locale)
const pkg = app.readProfileManifest('dsh', packageRoot);
assert.equal(pkg.name, 'dsh-priority-subagent');
assert.equal(pkg.dsh?.manifestVersion, 1);
assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
assert.equal(app.evaluatePluginCompatibility(pkg, {}), undefined, `Expected ${hostVersion} to be compatible`);
assert.ok(app.evaluatePluginCompatibility(pkg, {}, '0.2.2-rc.5'), 'Must reject 0.2.2-rc.5');
assert.ok(app.evaluatePluginCompatibility(pkg, {}, '0.4.0'), 'Must reject 0.4.0');

const temp = mkdtempDisposableSync(join(tmpdir(), 'dsh-priority-host-03-'));
try {
  const dir = join(temp.path, 'profiles', 'lab');
  const home = join(temp.path, 'home');
  const baseName = '@fixture/base';
  const baseDir = join(dir, 'node_modules', baseName);
  const pluginDir = join(dir, 'node_modules', pkg.name);
  const liveFile = join(dir, 'cordis.patch.yml');
  const homeFile = join(home, 'cordis.patch.yml');
  const overlayFile = join(temp.path, 'extra.patch.yml');
  mkdirSync(baseDir, { recursive: true });
  mkdirSync(pluginDir, { recursive: true });
  mkdirSync(home, { recursive: true });

  for (const file of ['package.json', ...pkg.files]) {
    cpSync(join(packageRoot, file), join(pluginDir, file), { recursive: true });
  }

  const meta = await app.readPluginMeta(pkg.name, pathToFileURL(join(dir, 'package.json')).href);
  assert.ok(meta?.title?.en && meta?.title?.zh, 'Expected bilingual titles from readPluginMeta');
  assert.ok(meta?.description?.en && meta?.description?.zh, 'Expected bilingual descriptions from readPluginMeta');
  assert.match(meta?.icon ?? '', /^data:image\/svg\+xml;base64,/, 'Expected inline SVG icon');
  console.log('META PASS:', JSON.stringify({ hostVersion, name: pkg.name, version: pkg.version, titles: meta.title }));

  // 2. Load shipped DSH 0.3 PTC preset and exercise preview.mjs --stage / --verify / drift / shadowing
  const ptcPatchPath = join(host, 'node_modules/@deepseek-ai/dsh-web-app/presets/ptc.patch.yml');
  const nativePtc = app.composeEntries([app.loadOverlayPatches('dsh', ptcPatchPath)])[0];
  assert.equal(nativePtc?.id, 'preset-ptc');

  const grants = [
    { provider: 'fixture', model: 'A' },
    { provider: 'fixture', model: 'B' },
  ];
  const defaultModel = { provider: 'fixture', model: 'C' };
  const baseRows = [
    nativePtc,
    { id: 'priority-subagent', name: pkg.name, config: { candidates: [{ ...grants[0], effort: 'high' }, grants[1]] } },
    {
      id: 'subagent-model-selection-settings',
      name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
      config: { enabled: true, allowedModels: grants, defaultModel },
    },
  ];
  const writeYaml = (file, value) => writeFileSync(file, stringifyEntryYaml(value, { lineWidth: -1 }));
  const writeJson = (folder, value) => writeFileSync(join(folder, 'package.json'), JSON.stringify(value, null, 2));
  writeJson(baseDir, { name: baseName, version: '1.0.0', dsh: { bundle: { patch: 'base.yml' } } });
  writeYaml(join(baseDir, 'base.yml'), [{ insert: baseRows }]);
  for (const f of [liveFile, homeFile, overlayFile]) writeFileSync(f, '[]\n');

  const declare = (bundles) =>
    writeJson(dir, {
      name: 'lab',
      private: true,
      dependencies: { [pkg.name]: pkg.version },
      dsh: { profile: { bundles } },
    });
  declare([baseName]);

  const cli = join(packageRoot, 'scripts/preview.mjs');
  const invoke = (args = []) => {
    const child = spawnSync(process.execPath, ['--expose-internals', cli, install, dir, home, overlayFile, ...args], {
      encoding: 'utf8',
      timeout: 20000,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ROUTING_PREVIEW_OUTPUT: '' },
    });
    if (child.error) throw child.error;
    return { ok: child.status === 0 && !!child.stdout.trim(), out: child.stdout, err: child.stderr };
  };

  const dry = invoke();
  assert(dry.ok, dry.err);
  const drySummary = JSON.parse(dry.out);
  assert.equal(drySummary.host, hostVersion);
  assert.deepEqual(drySummary.defaultModel, defaultModel);

  // Reject shadowed PTC preset across profile, home, and CLI launch overlays
  const later = [{ id: 'preset-ptc', config: { ...nativePtc.config, order: 99 } }];
  for (const file of [liveFile, homeFile, overlayFile]) {
    writeYaml(file, later);
    const shadowed = invoke();
    assert(!shadowed.ok && /shadowed/i.test(shadowed.err), 'Shadowing overlay must be rejected');
    writeFileSync(file, '[]\n');
  }
  console.log('SHADOW PASS: profile, home, and launch overlay shadowing rejected');

  // Stage companion bundle and verify hashes, !!js preservation, and real loadProfileDirectory
  const stageDir = join(temp.path, 'staged-companion');
  const staged = invoke(['--stage', stageDir]);
  assert(staged.ok, staged.err);
  const bundle = app.readProfileManifest('dsh', stageDir);
  assert.equal(bundle.name, '@local/dsh-priority-subagent-ptc');
  assert.equal(bundle.version, pkg.version);
  assert.equal(bundle.engines.dsh, '>=0.3.0-rc.2 <0.4.0');
  const patchText = readFileSync(join(stageDir, 'cordis.patch.yml'), 'utf8');
  assert.equal(createHash('sha256').update(patchText, 'utf8').digest('hex'), bundle.routing.overlaySha256);
  assert.match(patchText, /!!js /);
  assert.doesNotThrow(() => parseEntryYaml(patchText));

  const installedCompanion = join(dir, 'node_modules', bundle.name);
  cpSync(stageDir, installedCompanion, { recursive: true });
  declare([baseName, bundle.name]);

  const load = () => app.loadProfileDirectory('dsh', dir, anchor);
  const presetOf = (profile) =>
    app.composeEntries(profile.layers.map((l) => l.patches)).find((r) => r.id === 'preset-ptc');
  const toolNameOf = (preset, id) =>
    preset.config.plugins.find((g) => g.id === 'delegation').config.find((t) => t.id === id).name;
  assert.equal(toolNameOf(presetOf(load()), 'tool-subagent'), pkg.name + '/delegation');
  assert.equal(toolNameOf(presetOf(load()), 'tool-subagent-fork'), '@deepseek-ai/dsh-tool-subagent');
  assert(invoke(['--verify', stageDir]).ok, 'Staged bundle must verify cleanly');

  // Drift detection when base preset changes
  const nextPtc = structuredClone(nativePtc);
  nextPtc.config.plugins.push({ id: 'future-tool', name: 'fixture-future-tool' });
  writeYaml(join(baseDir, 'base.yml'), [{ insert: [nextPtc, ...baseRows.slice(1)] }]);
  const drifted = invoke(['--verify', stageDir]);
  assert(!drifted.ok && /drift/i.test(drifted.err), 'Base drift must invalidate staged bundle');

  // Incompatible companion skipped cleanly while keeping upgraded stock preset
  writeJson(installedCompanion, { ...bundle, engines: { dsh: '0.0.1' } });
  const skipped = load();
  assert(skipped.skippedBundles.some((b) => b.packageName === bundle.name));
  assert.equal(toolNameOf(presetOf(skipped), 'tool-subagent'), '@deepseek-ai/dsh-tool-subagent');
  assert(presetOf(skipped).config.plugins.some((p) => p.id === 'future-tool'));
  console.log('LIFECYCLE PASS: stage, verify, drift detection, and incompatible skip verified on ' + hostVersion);

  // 3. Mount real @deepseek-ai/dsh-tool-subagent through createRoutingContext
  const { createRoutingContext } = await import(pathToFileURL(join(packageRoot, 'lib/plugin.js')).href);
  const { EventEmitter } = await import('node:events');
  const emitter = new EventEmitter();
  const registered = new Map();
  const started = [];
  let failAllCandidates = false;
  const priorityEntry = {
    options: {
      id: 'priority-subagent',
      disabled: false,
      config: { candidates: [{ provider: 'fixture', model: 'A', effort: 'high' }, { provider: 'fixture', model: 'B', effort: 'max' }] },
    },
    fiber: { assertActive() {} },
  };
  const spawnProvider = {
    name: 'spawn',
    continuable: true,
    inheritsParentContext: false,
    capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
  };
  const llmService = {
    ctx: { fiber: {} },
    async resolveCallConfig(opts) {
      if (failAllCandidates && opts.model !== 'C') {
        throw Object.assign(new Error('missing'), { code: 'UNKNOWN_MODEL' });
      }
      if (!failAllCandidates && opts.model === 'A') {
        throw Object.assign(new Error('no adapter'), { code: 'NO_ADAPTER' });
      }
      return { ...opts, reasoningEffort: opts.reasoningEffort ?? 'medium' };
    },
  };
  const selectionService = {
    allowedRoutes: () => grants.map((r) => ({ ...r })),
    defaultRoute: () => ({ ...defaultModel }),
  };
  const hostCtx = {
    fiber: { assertActive() {} },
    systemPrompt: { context() {}, getContextOrder: () => 10 },
    logger: { info() {}, warn() {} },
    on: emitter.on.bind(emitter),
    effect: (fn) => fn(),
    tools: {
      register(def) {
        registered.set(def.name, def);
        return () => registered.delete(def.name);
      },
      get: (n) => registered.get(n),
    },
    configEditor: {
      entries: () => [priorityEntry],
    },
    get(key) {
      if (key === 'subagentModelSelection') return selectionService;
      if (key === 'llm') return llmService;
      return undefined;
    },
    subagents: {
      get maxActiveSubagents() {
        return 8;
      },
      getProvider(id) {
        return id === 'spawn' ? spawnProvider : undefined;
      },
      resolveMaxDepth: () => 1,
      async startActivation(spec) {
        started.push(spec);
        return { name: spec.name ?? 'child-1' };
      },
    },
  };

  await nativeSubagent.apply(createRoutingContext(hostCtx), {
    provider: 'spawn',
    toolName: 'subagent',
    modelSelection: true,
    modelDiscovery: true,
  });
  const subagentTool = registered.get('subagent');
  assert.ok(subagentTool && registered.get('list_subagent_models'));
  assert.match(subagentTool.description, /send_message/);
  assert.match(subagentTool.description, /automatic priority queue/);

  const execCtx = {
    signal: new AbortController().signal,
    agent: {
      session: { id: 'host-verify-session' },
      options: { provider: 'fixture', model: 'P', reasoningEffort: 'low' },
      model: { current: () => ({ provider: 'fixture', model: 'P', reasoningEffort: 'low' }) },
    },
  };
  await subagentTool.execute({ name: 't1', description: 'failover', prompt: 'hello' }, execCtx);
  assert.deepEqual(started[0].agentOptions, { provider: 'fixture', model: 'B', reasoningEffort: 'max' });

  failAllCandidates = true;
  await subagentTool.execute({ name: 't2', description: 'default fallback', prompt: 'hello' }, execCtx);
  assert.deepEqual(started[1].agentOptions, { provider: 'fixture', model: 'C', reasoningEffort: undefined });
  console.log('RUNTIME PASS: real @deepseek-ai/dsh-tool-subagent failover (A->B) and defaultModel fallback (C) verified');
  console.log('HOST-CHECK-PASS');
} finally {
  temp.remove();
}

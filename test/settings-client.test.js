import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createSettingsService } from '../lib/settings.js';
import { PLUGIN_PACKAGE } from '../lib/preset.js';

function createSettingsFixture({ defaultModel = undefined, enabled = true, candidates } = {}) {
  let rowConfig = candidates === undefined ? { candidates: [{ provider: 'alpha', model: 'model-pro', effort: 'high' }] } : { candidates };
  const entry = {
    options: { id: 'priority-subagent', config: rowConfig },
  };
  let allowedModels = [
    { provider: 'alpha', model: 'model-pro' },
    { provider: 'acme', model: 'model-pro' },
    { provider: 'lab', model: 'gamma-1' },
  ];
  const services = {
    subagentModelSelection: {
      allowedRoutes: () => (enabled ? allowedModels.map((r) => ({ ...r })) : undefined),
      defaultRoute: () => (defaultModel ? { ...defaultModel } : undefined),
    },
    configEditor: {
      entries: () => [entry],
      async edit(target, mutate) {
        assert.equal(target, entry);
        rowConfig = mutate(rowConfig);
        entry.options.config = rowConfig;
      },
    },
    llm: {
      listProviders: async () => [
        { id: 'alpha', name: 'Alpha' },
        { id: 'acme', name: 'Acme' },
        { id: 'lab', name: 'Lab' },
      ],
      listModels: async (id) =>
        allowedModels.filter((r) => r.provider === id).map((r) => ({ id: r.model, name: r.model })),
      resolveModelInfo: async (provider, model) => ({
        id: model,
        name: model,
        reasoning: {
          efforts: [
            { id: 'low', name: 'Low' },
            { id: 'high', name: 'High' },
            { id: 'xhigh', name: 'XHigh' },
          ],
          defaultEffort: 'high',
        },
      }),
    },
  };
  const service = createSettingsService({
    getService: (name) => services[name],
    getConfig: () => rowConfig,
    getEntry: () => entry,
  });
  return {
    service,
    getRowConfig: () => rowConfig,
    setAllowedModels: (list) => {
      allowedModels = list;
    },
  };
}

test('settings.read surfaces official defaultModel and settings.save validates revision & grants', async () => {
  const f = createSettingsFixture({
    defaultModel: { provider: 'lab', model: 'gamma-1' },
  });
  const initial = await f.service.read();
  assert.deepEqual(initial.defaultModel, { provider: 'lab', model: 'gamma-1' });
  assert.equal(initial.allowlist.enabled, true);
  assert.equal(initial.allowlist.routes.length, 3);
  assert.equal(initial.editable, true);

  const saved = await f.service.save({
    revision: initial.revision,
    candidates: [
      { provider: 'alpha', model: 'model-pro', effort: 'high' },
      { provider: 'acme', model: 'model-pro', effort: 'xhigh' },
    ],
  });
  assert.equal(saved.saved, true);
  assert.notEqual(saved.revision, initial.revision);
  assert.equal(f.getRowConfig().candidates.length, 2);

  // Adding unauthorized route is rejected
  await assert.rejects(
    () =>
      f.service.save({
        revision: saved.revision,
        candidates: [{ provider: 'unknown', model: 'rogue' }],
      }),
    { code: 'settings-conflict' },
  );

  // Null defaultModel when official setting is unset
  const noDefault = await createSettingsFixture({ defaultModel: undefined }).service.read();
  assert.equal(noDefault.defaultModel, null);
});

test('client.js registers PrioritySection on plugins.detail.section and renders official defaultModel notices', async () => {
  const clientSource = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  let registeredModule;

  // Lightweight React harness sufficient to invoke PrioritySection -> PrioritySettings render tree
  let hookStates = [];
  let hookIndex = 0;
  let pendingEffects = [];
  const ReactMock = {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity).filter((c) => c != null && c !== false) };
    },
    useState(initial) {
      const i = hookIndex++;
      if (!(i in hookStates)) hookStates[i] = typeof initial === 'function' ? initial() : initial;
      const setState = (next) => {
        hookStates[i] = typeof next === 'function' ? next(hookStates[i]) : next;
      };
      return [hookStates[i], setState];
    },
    useRef(initial) {
      const i = hookIndex++;
      if (!(i in hookStates)) hookStates[i] = { current: initial };
      return hookStates[i];
    },
    useCallback(fn) {
      return fn;
    },
    useEffect(fn) {
      pendingEffects.push(fn);
    },
    useSyncExternalStore(_sub, getSnap) {
      return getSnap();
    },
  };

  let nextFetchPayload = null;
  const fetchMock = async () => ({
    status: 200,
    json: async () => ({ ok: true, value: nextFetchPayload }),
  });

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    AbortController,
    fetch: fetchMock,
    document: {
      createElement: () => ({ setAttribute() {}, remove() {}, textContent: '' }),
      head: { appendChild() {} },
    },
    window: {
      __ModuleLoader__: {
        load(mod) {
          registeredModule = mod;
        },
      },
    },
  };
  vm.runInNewContext(clientSource, sandbox, { filename: 'client.js' });
  assert.equal(registeredModule.id, PLUGIN_PACKAGE);

  const plugin = registeredModule.factory((id) => {
    if (id === 'react') return ReactMock;
    throw new Error('unexpected require: ' + id);
  });
  assert.deepEqual([...plugin.inject], ['slots', 'locale', 'configForms']);

  let slotRegistration;
  const formSnapshot = { status: 'ready', revision: 1 };
  const dictStore = {};
  const ctx = {
    effect: (fn) => fn(),
    on: () => () => {},
    locale: {
      register(ns, dict) {
        dictStore[ns] = dict;
        return () => {};
      },
      bind: (ns) => (key) => dictStore[ns]?.zh?.[key] ?? key,
    },
    configForms: {
      get: () => (sel) => sel(formSnapshot),
    },
    slots: {
      inject(_name, fn) {
        return fn();
      },
      register(meta, component) {
        slotRegistration = { meta, component };
        return () => {};
      },
    },
  };

  plugin.apply(ctx);
  assert.equal(slotRegistration.meta.name, 'plugins.detail.section');
  assert.equal(slotRegistration.meta.id, 'priority-subagent');

  // Renders null for unrelated plugin detail subjects
  assert.equal(
    slotRegistration.component({
      subject: { kind: 'item', id: 'other' },
      usePriorityGrants: (sel) => sel(formSnapshot),
    }),
    null,
  );

  function renderTree(node) {
    if (node == null || typeof node === 'string' || typeof node === 'number') return node;
    if (typeof node.type === 'function') {
      return renderTree(node.type(node.props));
    }
    return {
      ...node,
      children: (node.children ?? []).map(renderTree),
    };
  }

  function collectText(node) {
    if (node == null) return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    return (node.children ?? []).map(collectText).join(' ');
  }

  async function mountWithPayload(payload) {
    nextFetchPayload = payload;
    hookStates = [];
    pendingEffects = [];
    hookIndex = 0;
    renderTree(
      slotRegistration.component({
        subject: { kind: 'item', id: 'subagent' },
        usePriorityGrants: (sel) => sel(formSnapshot),
      }),
    );
    for (const eff of pendingEffects) eff();
    await new Promise((r) => setTimeout(r, 10));
    hookIndex = 0;
    pendingEffects = [];
    return renderTree(
      slotRegistration.component({
        subject: { kind: 'item', id: 'subagent' },
        usePriorityGrants: (sel) => sel(formSnapshot),
      }),
    );
  }

  // Case A: official defaultModel set + active candidate in queue -> precedence notice
  const treePrecedence = await mountWithPayload({
    config: { candidates: [{ provider: 'alpha', model: 'model-pro', effort: 'high' }] },
    revision: 'rev-1',
    allowlist: { enabled: true, routes: [{ provider: 'alpha', model: 'model-pro' }] },
    defaultModel: { provider: 'lab', model: 'gamma-1' },
    catalog: { groups: [] },
    editable: true,
    reason: null,
  });
  const textPrecedence = collectText(treePrecedence);
  assert.match(textPrecedence, /lab\/gamma-1/);
  assert.match(textPrecedence, /本候选队列优先按顺位生效/);

  // Case B: official defaultModel set + empty queue -> fallback notice
  const treeFallback = await mountWithPayload({
    config: { candidates: [] },
    revision: 'rev-2',
    allowlist: { enabled: true, routes: [{ provider: 'alpha', model: 'model-pro' }] },
    defaultModel: { provider: 'lab', model: 'gamma-1' },
    catalog: { groups: [] },
    editable: true,
    reason: null,
  });
  const textFallback = collectText(treeFallback);
  assert.match(textFallback, /lab\/gamma-1/);
  assert.match(textFallback, /回退使用该官方默认模型/);
  assert.doesNotMatch(textFallback, /不会选择模型/);
});

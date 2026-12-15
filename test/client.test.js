import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { buildCatalog } from '../lib/catalog.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// vm-realm objects have a different prototype; normalize before deep comparisons.
const plain = (value) => JSON.parse(JSON.stringify(value));

// Exercise the registered page's accessible controls and POST boundary without
// a server. React/Chromium integration is verified separately.
function mountPage(responses = []) {
  const slots = [];
  const effects = [];
  const pending = [];
  const calls = [];
  const registered = [];
  const dictionaries = [];
  let cursor = 0;
  let plugin;
  const react = {
    createElement: (tag, props, ...children) => ({ tag, props: props ?? {}, children }),
    useCallback: (fn) => (slots[cursor++] ??= fn),
    useEffect: (fn, deps) => {
      const previous = slots[cursor];
      if (!previous || deps.some((dep, i) => !Object.is(dep, previous[i]))) effects.push(fn);
      slots[cursor++] = deps;
    },
    useMemo: (fn) => fn(),
    useRef: (value) => (slots[cursor++] ??= { current: value }),
    useState: (initial) => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], (value) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useSyncExternalStore: (_, get) => get(),
  };
  const window = { __ModuleLoader__: { load: (p) => { plugin = p; } } };
  const document = { createElement: () => ({ setAttribute() {}, remove() {} }), head: { appendChild() {} } };
  const fetch = async (url, request) => {
    const route = url.replace('api/priority-subagent/', '');
    calls.push({ route, method: request.method, body: JSON.parse(request.body) });
    const next = await responses.shift();
    if (next instanceof Error || next === undefined) throw next ?? new Error('Unexpected request ' + route);
    return Response.json(next);
  };
  vm.runInNewContext(readFileSync(join(root, 'client.js'), 'utf8'), {
    window, document, console, setTimeout: (fn) => queueMicrotask(fn), clearTimeout() {}, AbortController, fetch,
  });
  const module = plugin.factory((name) => { assert.equal(name, 'react'); return react; });
  let accepted = { status: 'ready', revision: 1, value: { enabled: true, allowedModels: [] } };
  const grants = { getSnapshot: () => accepted, subscribe: () => () => {} };
  module.apply({
    get configForms() {
      // Desktop Cordis rejects undeclared services even with optional chaining.
      if (!module.inject.includes('configForms')) throw new Error('cannot get property "configForms" without inject');
      return { get(id) { assert.equal(id, 'subagent-model-selection-settings'); return grants; } };
    },
    effect: (fn) => fn(),
    locale: { register: (...args) => { dictionaries.push(args); return () => {}; }, bind: () => (key) => key },
    on: () => () => {},
    slots: { inject: (_, fn) => fn(), register: (entry, component) => registered.push({ entry, component }) },
  });
  const item = registered.find(({ entry }) => entry.name === 'plugins.detail.section');
  assert.ok(item, 'a section on the official plugin detail page is required');
  assert.equal(registered.some(({ entry }) => entry.name === 'plugins.item'), false, 'no separate card');
  // DSH binds each observable on the injected face to use<Name>(selector).
  const { hooks, ...props } = item.entry.inject();
  for (const [key, source] of Object.entries(hooks ?? {})) {
    props['use' + key[0].toUpperCase() + key.slice(1)] = (select) => select(source.getSnapshot());
  }
  const render = () => {
    cursor = 0;
    let tree = item.component({ subject: { kind: 'item', id: 'subagent' }, ...props });
    while (typeof tree?.tag === 'function') tree = tree.tag(tree.props);
    for (const effect of effects.splice(0)) pending.push(effect());
    return tree;
  };
  function elements(tag, tree = render()) {
    if (Array.isArray(tree)) return tree.flatMap((child) => elements(tag, child));
    if (tree === null || typeof tree !== 'object') return [];
    if (typeof tree.tag === 'function') return elements(tag, tree.tag(tree.props));
    return [...(tree.tag === tag ? [tree] : []), ...tree.children.flatMap((child) => elements(tag, child))];
  }
  const find = (tag, name) => {
    const node = elements(tag).find((n) => (n.props['aria-label'] ?? text(n)) === name);
    assert.ok(node, 'Missing ' + tag + ': ' + name);
    return node;
  };
  const click = async (name) => {
    const node = find('button', name);
    assert.ok(!node.props.disabled, 'Disabled button: ' + name);
    await node.props.onClick();
  };
  const start = async () => {
    render();
    await Promise.all(pending.splice(0));
    // Existing async mount effects may return only their cleanup function.
    await new Promise(setImmediate);
  };
  const publish = async (allowedModels, revision, enabled = true) => {
    accepted = { status: 'ready', revision, value: { enabled, allowedModels } };
    await start();
  };
  return { item, dictionaries, calls, render, elements, find, click, start, publish };
}

function text(node) {
  if (Array.isArray(node)) return node.map(text).join(' ');
  if (typeof node?.tag === 'function') return text(node.tag(node.props));
  return node?.children ? text(node.children) : typeof node === 'string' ? node : '';
}
const A = { provider: 'lab', model: 'org/a', effort: 'high' };
const B = { provider: 'other', model: 'b' };
const successful = (value) => ({ ok: true, value });
function settings(candidates, revision, extra) {
  return successful({ config: { candidates }, revision, allowlist: { enabled: true, routes: [A, B] }, catalog, editable: true, reason: null, ...extra });
}

const catalog = { groups: [
  { id: 'acme', models: [
    { id: 'alpha', reasoning: { efforts: [{ id: 'medium' }, { id: 'high' }, { id: 'max' }] } },
    { id: 'noeff', reasoning: { efforts: [] } },
    { id: 'unknown', reasoning: null },
  ] },
  { id: 'beta', models: [{ id: 'b4', reasoning: { efforts: [] } }] },
] };


test('sorting saves only ordered candidates and the loaded revision, then confirms by reading', async () => {
  const page = mountPage([
    settings([A, B], 'r1'),
    successful({ saved: true, config: { candidates: [B, A] }, revision: 'r2' }),
    settings([B, A], 'r2'),
  ]);
  await page.start();
  await page.click('上移 other/b');
  await page.click('保存队列');
  assert.deepEqual(page.calls, [
    { route: 'settings', method: 'POST', body: {} },
    { route: 'settings/save', method: 'POST', body: { patch: { candidates: [B, A], revision: 'r1' } } },
    { route: 'settings', method: 'POST', body: {} },
  ]);
  assert.match(text(page.render()), /已保存/);
  assert.equal(page.find('button', '保存队列').props.disabled, true);
});

test('a stale window keeps its draft and reloads the latest revision without resubmitting', async () => {
  const otherWindow = [{ ...A, effort: 'medium' }];
  const page = mountPage([
    settings([A, B], 'r1'),
    { ok: false, error: { code: 'settings-conflict', message: 'stale' } },
    settings(otherWindow, 'r2'),
    successful({ saved: true, revision: 'r3' }),
    settings([B, A], 'r3'),
  ]);
  await page.start();
  await page.click('下移 lab/org/a');
  await page.click('保存队列');
  assert.equal(page.calls.length, 2, 'a rejected write is not retried');
  assert.equal(page.find('button', '保存队列').props.disabled, true);
  assert.match(text(page.render()), /冲突.*草稿/);
  await page.click('重新读取设置');
  assert.deepEqual(page.calls.slice(2), [{ route: 'settings', method: 'POST', body: {} }]);
  assert.match(text(page.render()), /当前已保存的队列.*lab\/org\/a.*medium/);
  assert.match(text(page.render()), /1\. other\/b.*2\. lab\/org\/a/);
  await page.click('保存队列');
  assert.deepEqual(page.calls[3].body, { patch: { candidates: [B, A], revision: 'r2' } });
  assert.match(text(page.render()), /已保存/);
});

test('a lost save response is confirmed by a read, never by a second write', async () => {
  const page = mountPage([
    settings([A, B], 'r1'),
    new Error('save response lost during reload'),
    new Error('settings route restarting'),
    settings([B, A], 'r2', { allowlist: { enabled: true, routes: [A] } }),
  ]);
  await page.start();
  await page.click('上移 other/b');
  await page.click('保存队列');
  assert.match(text(page.render()), /已保存/);
  assert.deepEqual(page.calls.map(({ route }) => route), ['settings', 'settings/save', 'settings', 'settings']);
  assert.equal(page.find('button', '保存队列').props.disabled, true);
});

test('legacy migration is a read-only preview until adopted and saved, and does not return', async () => {
  const preview = { candidates: [A, B], warnings: [{ code: 'inherit-fallback', message: '新版不再继承父模型。' }] };
  const page = mountPage([
    settings([], 'legacy', { migration: preview }),
    successful({ saved: true, revision: 'migrated' }),
    settings([A, B], 'migrated'),
    settings([A, B], 'migrated'),
  ]);
  await page.start();
  assert.match(text(page.render()), /旧配置迁移预览.*lab\/org\/a.*high.*新版不再继承父模型/);
  assert.equal(page.find('button', '保存队列').props.disabled, true);
  assert.equal(page.calls.length, 1);
  await page.click('采用迁移预览');
  assert.equal(page.calls.length, 1, 'adoption itself changes only the draft');
  await page.click('保存队列');
  assert.deepEqual(page.calls[1].body, { patch: { candidates: [A, B], revision: 'legacy' } });
  await page.click('重新读取设置');
  assert.doesNotMatch(text(page.render()), /旧配置迁移预览/);
  assert.equal(page.find('button', '保存队列').props.disabled, true);
});

test('the picker only adds official grants; removing a candidate leaves its manual grant intact', async () => {
  const C = { provider: 'lab', model: 'org/retired' };
  const stranger = { provider: 'lab', model: 'org/not-granted' };
  const modelCatalog = { groups: [
    { id: 'lab', registered: true, models: [
      { id: A.model, registered: true, reasoning: { efforts: [{ id: 'medium' }] } },
      { id: C.model, registered: false, reasoning: null },
      { id: stranger.model, registered: true, reasoning: null },
    ] },
  ] };
  const source = { allowlist: { enabled: true, routes: [A, C] }, catalog: modelCatalog };
  const page = mountPage([
    settings([A], 'r1', source),
    successful({ saved: true, revision: 'r2' }),
    settings([C], 'r2', source),
  ]);
  await page.start();
  assert.match(text(page.render()), /不支持当前强度/);
  const picker = page.find('select', '添加模型');
  const options = page.elements('option', picker);
  const authorized = options.find((option) => text(option).includes('org/retired'));
  assert.ok(authorized, 'an unregistered but authorized model remains selectable');
  assert.match(text(authorized), /未注册/);
  assert.ok(!options.some((option) => text(option).includes(stranger.model)));
  assert.match(text(page.render()), /已授权 2 个模型，1 个未入队。.*上方「模型选择」/);
  picker.props.onChange({ target: { value: authorized.props.value } });
  await page.click('添加');
  await page.click('移出队列 lab/org/a');
  await page.click('保存队列');
  assert.deepEqual(page.calls[1].body, { patch: { candidates: [C], revision: 'r1' } });
  assert.match(text(page.render()), /lab\/org\/a.*仅手动/);
  assert.match(text(page.render()), /移出队列不会撤销授权/);
});

test('saved grants refresh the picker in place, keeping unsaved order, effort and the original queue revision', async () => {
  const C = { provider: 'lab', model: 'c' };
  const page = mountPage([
    settings([A, B], 'r1'),
    settings([A, B], 'r1', { allowlist: { enabled: true, routes: [A, B, C] } }),
    successful({ saved: true, revision: 'r2' }),
    settings([B, { ...A, effort: 'max' }, C], 'r2', { allowlist: { enabled: true, routes: [A, B, C] } }),
  ]);
  await page.start();
  await page.click('上移 other/b');
  page.find('input', 'lab/org/a 的推理强度').props.onChange({ target: { value: 'max' } });
  assert.ok(page.find('select', '添加模型').props.disabled);
  await page.publish([A, B, C], 2);
  await page.publish([A, B, C], 2); // repeated mirror notification, not a new grant
  const picker = page.find('select', '添加模型');
  assert.match(text(picker), /lab\/c/);
  assert.match(text(page.render()), /1\. other\/b.*2\. lab\/org\/a/);
  assert.equal(page.find('input', 'lab/org/a 的推理强度').props.value, 'max');
  assert.deepEqual(page.calls.map(({ route }) => route), ['settings', 'settings']);
  picker.props.onChange({ target: { value: page.elements('option', picker)[1].props.value } });
  await page.click('添加');
  await page.click('保存队列');
  assert.deepEqual(page.calls[2].body, { patch: { candidates: [B, { ...A, effort: 'max' }, C], revision: 'r1' } });
});

test('failed authorization refresh blocks stale additions without losing the draft; a later read restores it', async () => {
  const C = { provider: 'lab', model: 'c' };
  const page = mountPage([
    settings([A], 'r1', { allowlist: { enabled: true, routes: [A, B, C] } }),
    new Error('connection lost'),
    settings([A], 'r1', { allowlist: { enabled: true, routes: [A, C] } }),
  ]);
  await page.start();
  const picker = page.find('select', '添加模型');
  picker.props.onChange({ target: { value: page.elements('option', picker)[1].props.value } });
  await page.click('添加');
  await page.publish([A, C], 2);
  assert.match(text(page.render()), /读取设置失败/);
  assert.ok(page.find('select', '添加模型').props.disabled);
  assert.ok(page.find('button', '保存队列').props.disabled);
  assert.match(text(page.render()), /2\. other\/b/);
  await page.click('重新读取设置');
  assert.match(text(page.render()), /2\. other\/b.*未授权/);
  assert.ok(page.find('button', '保存队列').props.disabled);
  assert.match(text(page.find('select', '添加模型')), /lab\/c/);
  assert.equal(page.calls.some(({ route }) => route.endsWith('/save')), false);
});

test('an authorization changed during a pending read is applied afterward without rebasing a stale draft', async () => {
  const delayed = Promise.withResolvers();
  const C = { provider: 'lab', model: 'c' };
  const page = mountPage([
    settings([A, B], 'r1'), delayed.promise,
    settings([A], 'r2', { allowlist: { enabled: true, routes: [A, B, C] } }),
    { ok: false, error: { code: 'settings-conflict', message: 'stale' } },
  ]);
  await page.start();
  await page.click('上移 other/b');
  const reading = page.click('重新读取设置');
  await page.publish([A, B, C], 2);
  assert.equal(page.calls.length, 2, 'no parallel reload');
  delayed.resolve(settings([A, B], 'r1'));
  await reading;
  await page.start();
  assert.match(text(page.find('select', '添加模型')), /lab\/c/);
  assert.match(text(page.render()), /1\. other\/b.*2\. lab\/org\/a/);
  await page.click('保存队列');
  assert.deepEqual(page.calls[3].body, { patch: { candidates: [B, A], revision: 'r1' } });
  assert.match(text(page.render()), /冲突.*草稿/);
});

test('a disabled native model selection explains how to re-enable it while keeping the queue and its edits', async () => {
  const page = mountPage([
    settings([A, B], 'r1'),
    settings([A, B], 'r1', { allowlist: { enabled: false, routes: [A, B] } }),
    settings([A, B], 'r1'),
  ]);
  await page.start();
  await page.click('上移 other/b');
  await page.publish([A, B], 2, false);
  assert.match(text(page.render()), /上方.*开启.*保存/);
  assert.ok(page.find('select', '添加模型').props.disabled);
  assert.match(text(page.render()), /1\. other\/b.*未启用/);
  await page.publish([A, B], 3);
  assert.match(text(page.render()), /1\. other\/b.*已授权/);
  assert.equal(page.find('button', '保存队列').props.disabled, false);
});

test('authorization changes on reload prevent submitting a newly revoked draft addition', async () => {
  const entitled = { allowlist: { enabled: true, routes: [A, B] } };
  const revoked = { allowlist: { enabled: true, routes: [A] } };
  const page = mountPage([settings([A], 'r1', entitled), settings([A], 'r1', revoked)]);
  await page.start();
  const picker = page.find('select', '添加模型');
  const second = page.elements('option', picker).find((option) => text(option).includes('other/b'));
  picker.props.onChange({ target: { value: second.props.value } });
  await page.click('添加');
  await page.click('重新读取设置');
  assert.match(text(page.render()), /2\. other\/b.*未授权/);
  assert.equal(page.find('button', '保存队列').props.disabled, true);
  assert.match(text(page.render()), /草稿中有新增候选未获官方授权/);
  assert.deepEqual(page.calls.map(({ route }) => route), ['settings', 'settings']);
});

test('a save acknowledgement with a differing readback cannot report success', async () => {
  const changed = [{ ...A, effort: 'medium' }];
  const page = mountPage([
    settings([A, B], 'r1'),
    successful({ saved: true, revision: 'r2' }),
    settings([B, ...changed], 'r2'),
  ]);
  await page.start();
  await page.click('上移 other/b');
  await page.click('保存队列');
  assert.match(text(page.render()), /设置冲突/);
  assert.doesNotMatch(text(page.render()), /已保存。/);
  assert.equal(page.find('button', '保存队列').props.disabled, true);
  assert.deepEqual(page.calls.map(({ route }) => route), ['settings', 'settings/save', 'settings']);
});

test('a later manual read verifies a save whose response and automatic reads were all lost', async () => {
  const page = mountPage([
    settings([A], 'r1'),
    ...Array.from({ length: 6 }, () => new Error('connection lost')),
    settings([], 'r2'),
  ]);
  await page.start();
  await page.click('移出队列 lab/org/a');
  await page.click('保存队列');
  assert.equal(page.find('button', '保存队列').props.disabled, true);
  assert.match(text(page.render()), /无法核实保存结果/);
  await page.click('重新读取设置');
  assert.match(text(page.render()), /已保存。/);
  assert.match(text(page.render()), /队列为空/);
  assert.deepEqual(page.calls.filter(({ route }) => route === 'settings/save').map(({ body }) => body), [
    { patch: { candidates: [], revision: 'r1' } },
  ]);
});

test('a migration preview marks temporarily unregistered models without changing their saved order', async () => {
  const missing = { groups: [{ id: 'lab', registered: false, models: [{ id: A.model, registered: false, reasoning: null }] }] };
  const restored = { groups: [{ id: 'lab', registered: true, models: [{ id: A.model, registered: true, reasoning: { efforts: [{ id: 'high' }] } }] }] };
  const migration = { candidates: [A], warnings: [] };
  const page = mountPage([
    settings([], 'legacy', { catalog: missing, migration }),
    successful({ saved: true, revision: 'r1' }),
    settings([A], 'r1', { catalog: missing }),
    settings([A], 'r1', { catalog: restored }),
  ]);
  await page.start();
  const preview = page.elements('section').find((node) => node.props['aria-label'] === '旧配置迁移预览');
  assert.match(text(preview), /旧配置迁移预览.*lab\/org\/a.*未注册/);
  await page.click('采用迁移预览');
  await page.click('保存队列');
  assert.match(text(page.render()), /1\. lab\/org\/a.*未注册/);
  await page.click('重新读取设置');
  const queue = page.elements('section').find((node) => node.props['aria-label'] === '自动候选队列');
  assert.doesNotMatch(text(page.elements('li', queue)[0]), /未注册/);
  assert.equal(page.find('select', 'lab/org/a 的推理强度').props.value, 'high');
});

test('settings labels an unlisted model resolved by exact ID without calling it unregistered', async () => {
  const modelCatalog = await buildCatalog({
    listProviders: () => [{ id: A.provider, name: 'Lab' }],
    listModels: async () => [],
    resolveModelInfo: async () => ({ id: A.model, reasoning: { efforts: [{ id: 'high' }] } }),
  }, [A]);
  const page = mountPage([settings([A], 'r1', { catalog: modelCatalog })]);
  await page.start();
  const queue = page.elements('section').find((node) => node.props['aria-label'] === '自动候选队列');
  const row = text(page.elements('li', queue)[0]);
  assert.doesNotMatch(row, /未注册/);
  assert.match(row, /未公示（可按 ID 查询）/);
  assert.equal(page.find('select', 'lab/org/a 的推理强度').props.value, 'high');
});

test('settings distinguishes catalog errors, exact lookup errors, and absent providers', async () => {
  const noList = { provider: 'offline', model: 'c' };
  const badInfo = A;
  const missing = B;
  const modelCatalog = await buildCatalog({
    listProviders: () => [{ id: noList.provider }, { id: badInfo.provider }],
    listModels: async (provider) => {
      if (provider === noList.provider) throw new Error('private catalog error');
      return [];
    },
    resolveModelInfo: async () => { throw new Error('private metadata error'); },
  }, [noList, badInfo, missing]);
  const failingCatalog = await buildCatalog({
    listProviders: () => { throw new Error('private provider error'); },
  }, [badInfo]);
  const page = mountPage([
    settings([badInfo], 'r1', { catalog: modelCatalog, allowlist: { enabled: true, routes: [noList, badInfo, missing] } }),
    settings([badInfo], 'r1', { catalog: failingCatalog }),
  ]);
  await page.start();
  const queue = () => page.elements('section').find((node) => node.props['aria-label'] === '自动候选队列');
  assert.match(text(page.elements('li', queue())[0]), /lab\/org\/a.*按 ID 查询模型失败/);
  const picker = text(page.find('select', '添加模型'));
  assert.match(picker, /offline\/c.*模型目录查询失败/);
  assert.match(picker, /other\/b.*服务商未注册/);
  assert.doesNotMatch(text(page.render()), /private (catalog|metadata) error/);
  const { en } = page.dictionaries[0][1];
  assert.equal(en['settings.catalogQueryFailed'], 'Model catalog lookup failed');
  assert.equal(en['settings.modelQueryFailed'], 'Model lookup by ID failed');
  assert.equal(en['settings.providerMissing'], 'Provider not registered');
  assert.equal(en['settings.unlistedResolvable'], 'Not listed (resolvable by ID)');
  await page.click('重新读取设置');
  assert.match(text(page.elements('li', queue())[0]), /lab\/org\/a.*模型目录查询失败/);
});

test('the queue lives only below the official Subagent form, never on unrelated details or its own card', async () => {
  const page = mountPage([settings([A], 'r1')]);
  for (const subject of [{ kind: 'item', id: 'shell' }, { kind: 'row', row: { rowId: 'subagent' } },
    { kind: 'bundle', pkg: { name: 'subagent' } }]) {
    assert.equal(page.item.component({ subject, ...page.item.entry.inject() }), null);
  }
  assert.equal(page.calls.length, 0);
  await page.start();
  assert.equal(page.elements('section').filter((node) => node.props['aria-label'] === '自动候选队列').length, 1);
  assert.doesNotMatch(text(page.render()), /返回插件列表|官方模型授权（只读）/);
  assert.ok(page.find('button', '保存队列'));
  assert.equal(page.dictionaries[0][0], 'priority-subagent');
  assert.equal(page.dictionaries[0][1].en['settings.save'], 'Save queue');
});

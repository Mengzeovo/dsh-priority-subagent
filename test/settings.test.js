import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSettingsService, createSettingsRoutes, ROUTE_BASE, ALLOWLIST_ENTRY_ID } from '../lib/settings.js';

// Regression sample: five authorized routes across providers and the
// effective (last-declared) legacy efforts of the plugin row.
const LIVE_ALLOWED = [
  { provider: 'acme', model: 'alpha-pro' },
  { provider: 'lab', model: 'gamma-1' },
  { provider: 'acme', model: 'alpha-max' },
  { provider: 'beta', model: 'delta-flash' },
  { provider: 'beta', model: 'delta-max' },
];
const LIVE_LEGACY = {
  recommendedEfforts: {
    'acme/alpha-max': 'max',
    'lab/gamma-1': 'xhigh',
    'acme/alpha-pro': 'xhigh',
  },
};
const LIVE_PREVIEW = [
  { provider: 'acme', model: 'alpha-pro', effort: 'xhigh' },
  { provider: 'lab', model: 'gamma-1', effort: 'xhigh' },
  { provider: 'acme', model: 'alpha-max', effort: 'max' },
  { provider: 'beta', model: 'delta-flash' },
  { provider: 'beta', model: 'delta-max' },
];

/**
 * Host double with the ConfigEditor contract: edit(entry, change) hands change
 * a detached copy of the entry's current raw config inside the edit lock and
 * stores the returned raw config; a throwing change writes nothing.
 */
function makeEnv({
  ownConfig = structuredClone(LIVE_LEGACY),
  officialConfig,
  withOfficial = true,
  withSelection = true,
  withEditor = true,
  llm,
  editError,
} = {}) {
  const ownEntry = { options: { id: 'priority-subagent', config: ownConfig } };
  const officialEntry = {
    options: {
      id: ALLOWLIST_ENTRY_ID,
      name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
      config: officialConfig ?? { enabled: true, allowedModels: structuredClone(LIVE_ALLOWED) },
    },
  };
  const edits = [];
  // The official model-selection service is mounted while its settings row runs.
  const env = { ownEntry, officialEntry, edits, beforeChange: undefined, selectionMounted: withSelection };
  const editor = {
    entries: () => (withOfficial ? [ownEntry, officialEntry] : [ownEntry]),
    edit: async (entry, change) => {
      await Promise.resolve();
      env.beforeChange?.();
      if (editError !== undefined) throw editError;
      const next = change(structuredClone(entry.options.config ?? {}), {});
      edits.push({ id: entry.options.id, next: structuredClone(next) });
      entry.options.config = next;
    },
  };
  const warnings = [];
  env.warnings = warnings;
  env.service = createSettingsService({
    getService: (name) => {
      if (name === 'configEditor') return withEditor ? editor : undefined;
      if (name === 'subagentModelSelection') return env.selectionMounted ? {} : undefined;
      return name === 'llm' ? llm : undefined;
    },
    getConfig: () => ownEntry.options.config,
    getEntry: () => ownEntry,
    logger: { warn: (message) => warnings.push(message) },
  });
  return env;
}

test('a legacy row reads as no candidates plus a migration preview of the live routes', async () => {
  const { service } = makeEnv();
  const view = await service.read();
  assert.deepEqual(view.config, { candidates: [] });
  assert.deepEqual(view.migration, { candidates: LIVE_PREVIEW, warnings: [] });
  assert.deepEqual(view.allowlist, { enabled: true, routes: LIVE_ALLOWED });
  assert.equal(view.editable, true);
  assert.equal(view.reason, null);
  assert.equal(view.catalog, null);
  assert.equal(typeof view.revision, 'string');
  assert.equal((await service.read()).revision, view.revision);
});

test('saving the migration writes only this row, keeps its other fields and ends the preview', async () => {
  const { service, edits, ownEntry, officialEntry } = makeEnv({
    ownConfig: { ...structuredClone(LIVE_LEGACY), note: 'kept' },
  });
  const officialBefore = structuredClone(officialEntry.options.config);
  const first = await service.read();
  const saved = await service.save({ candidates: first.migration.candidates, revision: first.revision });
  assert.equal(saved.saved, true);
  assert.deepEqual(saved.config, { candidates: LIVE_PREVIEW });
  assert.deepEqual(
    edits.map((e) => e.id),
    ['priority-subagent'],
  );
  assert.deepEqual(ownEntry.options.config, { ...LIVE_LEGACY, note: 'kept', candidates: LIVE_PREVIEW });
  assert.deepEqual(officialEntry.options.config, officialBefore);

  const after = await service.read();
  assert.equal(after.revision, saved.revision);
  assert.notEqual(after.revision, first.revision);
  assert.deepEqual(after.config, { candidates: LIVE_PREVIEW });
  assert.equal(Object.hasOwn(after, 'migration'), false);
});

test('a user reorder survives: an existing candidate list is never offered a migration again', async () => {
  const reordered = [LIVE_PREVIEW[2], LIVE_PREVIEW[0]];
  const { service, ownEntry } = makeEnv({
    ownConfig: { ...structuredClone(LIVE_LEGACY), candidates: structuredClone(reordered) },
  });
  const view = await service.read();
  assert.deepEqual(view.config.candidates, reordered);
  assert.equal(Object.hasOwn(view, 'migration'), false);
  const empty = makeEnv({ ownConfig: { candidates: [] } });
  assert.equal(Object.hasOwn(await empty.service.read(), 'migration'), false);
  assert.deepEqual(ownEntry.options.config.candidates, reordered);
});

test('a save based on an older revision is refused and writes nothing', async () => {
  const env = makeEnv({ ownConfig: { candidates: [LIVE_PREVIEW[0]] } });
  const windowA = await env.service.read();
  const windowB = await env.service.read();
  await env.service.save({ candidates: [LIVE_PREVIEW[1]], revision: windowB.revision });
  await assert.rejects(env.service.save({ candidates: [LIVE_PREVIEW[2]], revision: windowA.revision }), {
    code: 'settings-conflict',
  });
  assert.deepEqual(env.ownEntry.options.config, { candidates: [LIVE_PREVIEW[1]] });
  assert.equal(env.edits.length, 1);
});

test('the revision is compared inside the edit lock, so a write that lands first wins', async () => {
  const env = makeEnv({ ownConfig: { candidates: [LIVE_PREVIEW[0]] } });
  const view = await env.service.read();
  env.beforeChange = () => {
    env.ownEntry.options.config = { candidates: [LIVE_PREVIEW[0]], note: 'edited by hand' };
  };
  await assert.rejects(env.service.save({ candidates: [], revision: view.revision }), {
    code: 'settings-conflict',
  });
  assert.deepEqual(env.ownEntry.options.config, { candidates: [LIVE_PREVIEW[0]], note: 'edited by hand' });
  assert.equal(env.edits.length, 0);
  env.beforeChange = undefined;
  const fresh = await env.service.read();
  assert.notEqual(fresh.revision, view.revision);
  await env.service.save({ candidates: [], revision: fresh.revision });
  assert.deepEqual(env.ownEntry.options.config, { candidates: [], note: 'edited by hand' });
});

test('a stale window cannot add a candidate revoked inside the lock, yet may keep, reorder or drop revoked entries', async () => {
  const [a, b, c] = LIVE_ALLOWED;
  const env = makeEnv({ ownConfig: { candidates: [a, b] } });
  const view = await env.service.read();
  env.beforeChange = () => {
    env.officialEntry.options.config = { enabled: true, allowedModels: [a] };
  };
  await assert.rejects(env.service.save({ candidates: [a, b, c], revision: view.revision }), {
    code: 'settings-conflict',
  });
  assert.deepEqual(env.edits, []);

  const reordered = await env.service.save({ candidates: [{ ...b, effort: 'high' }, a], revision: view.revision });
  await env.service.save({ candidates: [a], revision: reordered.revision });
  assert.deepEqual(env.ownEntry.options.config, { candidates: [a] });

  env.beforeChange = () => {
    env.selectionMounted = false;
  };
  const latest = await env.service.read();
  await assert.rejects(env.service.save({ candidates: [a, b], revision: latest.revision }), {
    code: 'settings-unavailable',
  });
  await env.service.save({ candidates: [], revision: latest.revision });
  assert.deepEqual(env.ownEntry.options.config, { candidates: [] });

  const legacy = makeEnv();
  const preview = await legacy.service.read();
  const extra = { provider: 'lab', model: 'never-granted' };
  await assert.rejects(
    legacy.service.save({ candidates: [...preview.migration.candidates, extra], revision: preview.revision }),
    {
      code: 'settings-conflict',
    },
  );
  assert.deepEqual(legacy.edits, []);
});

test('save refuses official authorization changes and malformed requests without editing', async () => {
  const env = makeEnv({ ownConfig: { candidates: [] } });
  const { revision } = await env.service.read();
  const route = { provider: 'lab', model: 'a' };
  for (const patch of [
    undefined,
    null,
    [],
    'x',
    { candidates: [route], revision, allowlist: { enabled: true, routes: [route] } },
    { candidates: [route], revision, recommendedEfforts: { 'lab/a': 'high' } },
    { candidates: [route] },
    { candidates: [route], revision: '' },
    { revision },
    { candidates: [route, route], revision },
    { candidates: [{ ...route, effort: '' }], revision },
  ]) {
    await assert.rejects(env.service.save(patch), { code: 'settings-invalid' }, JSON.stringify(patch));
  }
  assert.equal(env.edits.length, 0);
});

test('save reports an unavailable editor and host rejections as errors', async () => {
  const noEditor = makeEnv({ withEditor: false });
  const view = await noEditor.service.read();
  assert.equal(view.editable, false);
  assert.match(view.reason, /配置编辑服务/);
  await assert.rejects(noEditor.service.save({ candidates: [], revision: view.revision }), {
    code: 'settings-unavailable',
  });

  const rejected = makeEnv({
    editError: new Error('Configuration for "priority-subagent" is overridden by a home patch'),
  });
  const { revision } = await rejected.service.read();
  await assert.rejects(rejected.service.save({ candidates: [], revision }), (error) => {
    assert.equal(error.code, 'settings-rejected');
    assert.match(error.message, /overridden by a home patch/);
    return true;
  });
  assert.equal(rejected.warnings.length, 1);
  assert.deepEqual(rejected.ownEntry.options.config, LIVE_LEGACY);
});

function makeLlm({ failInfo = false } = {}) {
  const calls = { listModels: 0 };
  return {
    calls,
    listProviders: () => [{ id: 'acme', name: 'Acme' }],
    listModels: async () => {
      calls.listModels += 1;
      return [{ id: 'alpha-pro', name: 'Alpha Pro' }];
    },
    resolveModelInfo: async (provider, model) => {
      if (failInfo) throw new Error('Transient lookup failure');
      if (model === 'alpha-max') throw Object.assign(new Error('unknown model'), { code: 'UNKNOWN_MODEL' });
      return {
        id: model,
        name: model,
        reasoning: {
          efforts: [
            { id: 'high', name: 'High' },
            { id: 'xhigh', name: 'X-High' },
          ],
          defaultEffort: 'high',
        },
      };
    },
  };
}

test('the catalog marks registration and reasoning for advertised, candidate and authorized routes', async () => {
  const llm = makeLlm();
  const { service } = makeEnv({ llm, ownConfig: { candidates: [{ provider: 'lab', model: 'org/b' }] } });
  const { catalog } = await service.read();
  // Only the fields the page has always read; catalog.test.js owns status.
  const find = (provider, model) => {
    const found = catalog.groups.find((g) => g.id === provider)?.models.find((m) => m.id === model);
    return found && { id: found.id, name: found.name, registered: found.registered, reasoning: found.reasoning };
  };
  assert.equal(catalog.groups.find((g) => g.id === 'acme').registered, true);
  assert.equal(catalog.groups.find((g) => g.id === 'lab').registered, false);
  assert.deepEqual(find('acme', 'alpha-pro'), {
    id: 'alpha-pro',
    name: 'Alpha Pro',
    registered: true,
    reasoning: {
      efforts: [
        { id: 'high', name: 'High' },
        { id: 'xhigh', name: 'X-High' },
      ],
      defaultEffort: 'high',
    },
  });
  // No provider "lab" is registered, so no metadata is claimed for its routes.
  assert.equal(find('lab', 'org/b').registered, false);
  assert.equal(find('lab', 'org/b').reasoning, null);
  assert.equal(find('acme', 'alpha-max').registered, false);
  assert.equal(find('acme', 'alpha-max').reasoning, null);
  assert.equal(find('beta', 'delta-max').registered, false);
});

test('a transient metadata failure does not hide a listed model or poison the next explicit read', async () => {
  const llm = makeLlm({ failInfo: true });
  const { service } = makeEnv({ llm, ownConfig: { candidates: [] } });
  const first = (await service.read()).catalog.groups[0].models[0];
  assert.equal(first.status, 'listed');
  assert.equal(first.reasoning, null);
  llm.resolveModelInfo = makeLlm().resolveModelInfo;
  const second = (await service.read()).catalog.groups[0].models[0];
  assert.equal(second.reasoning?.defaultEffort, 'high');
});

test('the catalog is reused across re-reads until the listed routes change', async () => {
  const llm = makeLlm();
  const env = makeEnv({ llm, ownConfig: { candidates: [] } });
  await env.service.read();
  await env.service.read();
  assert.equal(llm.calls.listModels, 1);
  env.ownEntry.options.config = { candidates: [{ provider: 'new', model: 'x' }] };
  const { catalog } = await env.service.read();
  assert.equal(llm.calls.listModels, 2);
  assert.ok(catalog.groups.some((g) => g.id === 'new'));
});

test('each read reflects the current official authorization, or null without it', async () => {
  const env = makeEnv();
  env.officialEntry.options.config = { enabled: false, allowedModels: [LIVE_ALLOWED[1]] };
  const view = await env.service.read();
  assert.deepEqual(view.allowlist, { enabled: false, routes: [LIVE_ALLOWED[1]] });
  assert.deepEqual(view.migration.candidates, [LIVE_PREVIEW[1]]);
  const none = makeEnv({ withOfficial: false });
  const bare = await none.service.read();
  assert.equal(bare.allowlist, null);
  assert.equal(bare.migration, undefined);
  assert.equal(bare.editable, false);
  await assert.rejects(none.service.save({ candidates: [], revision: bare.revision }), {
    code: 'settings-unavailable',
  });
  assert.deepEqual(none.ownEntry.options.config, LIVE_LEGACY);
});

test('the page shows the authorization the host enforces: unset "enabled" is off, a disabled row is unreadable', async () => {
  const off = makeEnv({ officialConfig: { allowedModels: structuredClone(LIVE_ALLOWED) } });
  const view = await off.service.read();
  assert.deepEqual(view.allowlist, { enabled: false, routes: LIVE_ALLOWED });
  assert.deepEqual(view.migration.candidates, LIVE_PREVIEW);
  assert.equal(view.editable, false);
  await assert.rejects(off.service.save({ candidates: LIVE_PREVIEW, revision: view.revision }), {
    code: 'settings-unavailable',
  });

  const disabledRow = makeEnv();
  disabledRow.officialEntry.options.disabled = true;
  const bare = await disabledRow.service.read();
  assert.equal(bare.allowlist, null);
  assert.equal(bare.editable, false);
  assert.deepEqual([off.edits, disabledRow.edits], [[], []]);
});

test('migration cannot commit when the authorization used for the preview vanished inside the lock', async () => {
  const env = makeEnv();
  const before = await env.service.read();
  env.beforeChange = () => {
    env.officialEntry.options.config.allowedModels = [];
  };
  await assert.rejects(env.service.save({ candidates: before.migration.candidates, revision: before.revision }), {
    code: 'settings-unavailable',
  });
  assert.deepEqual(env.edits, []);
});

test('migration cannot be confirmed or saved while the official model-selection service is not mounted', async () => {
  const unmounted = makeEnv({ withSelection: false });
  const view = await unmounted.service.read();
  await assert.rejects(unmounted.service.save({ candidates: LIVE_PREVIEW, revision: view.revision }), {
    code: 'settings-unavailable',
  });
  assert.deepEqual(unmounted.edits, []);
  assert.equal(view.allowlist, null);
  assert.equal(view.editable, false);

  const env = makeEnv();
  const before = await env.service.read();
  env.beforeChange = () => {
    env.selectionMounted = false;
  };
  await assert.rejects(env.service.save({ candidates: before.migration.candidates, revision: before.revision }), {
    code: 'settings-unavailable',
  });
  assert.deepEqual(env.edits, []);
});

test('the POST routes keep their paths and answer ok/error envelopes', async () => {
  const env = makeEnv({ ownConfig: { candidates: [] } });
  const routes = createSettingsRoutes({ settings: env.service });
  assert.deepEqual(
    routes.map((r) => [r.path, r.methods]),
    [
      [ROUTE_BASE + '/settings', ['POST']],
      [ROUTE_BASE + '/settings/save', ['POST']],
    ],
  );
  const post = (route, body) =>
    route
      .fetch(new Request('http://x' + route.path, { method: 'POST', ...(body === undefined ? {} : { body }) }))
      .then((r) => r.json());

  const read = await post(routes[0]);
  assert.equal(read.ok, true);
  assert.deepEqual(read.value.config, { candidates: [] });

  const candidates = [{ ...LIVE_ALLOWED[1], effort: 'high' }];
  const saved = await post(routes[1], JSON.stringify({ patch: { candidates, revision: read.value.revision } }));
  assert.equal(saved.ok, true);
  assert.deepEqual(saved.value.config, { candidates });
  assert.equal(saved.value.revision, (await post(routes[0])).value.revision);

  const stale = await post(
    routes[1],
    JSON.stringify({ patch: { candidates: [], revision: read.value.revision } }),
  );
  assert.deepEqual([stale.ok, stale.error.code], [false, 'settings-conflict']);
  const garbage = await post(routes[1], '{');
  assert.deepEqual([garbage.ok, garbage.error.code], [false, 'bad-request']);
  assert.deepEqual(env.ownEntry.options.config, { candidates });
});

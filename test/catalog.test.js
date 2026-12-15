import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog, gatherRouteInfo } from '../lib/catalog.js';

const KIMI = { id: 'm' };
test('gatherRouteInfo keeps successful metadata and flags failures and timeouts', async () => {
  const llm = {
    resolveModelInfo: (provider) => {
      if (provider === 'ok') return Promise.resolve(KIMI);
      if (provider === 'bad') return Promise.reject(new Error('boom'));
      return new Promise(() => {});
    },
  };
  const results = await gatherRouteInfo(
    llm,
    [
      { provider: 'ok', model: 'm' },
      { provider: 'bad', model: 'm' },
      { provider: 'hang', model: 'm' },
    ],
    { timeoutMs: 30 },
  );
  assert.deepEqual(
    results.map((r) => r.info === undefined),
    [false, true, true],
  );
  assert.deepEqual(
    results.map((r) => r.failed),
    [false, true, true],
  );
  assert.equal(results[0].info, KIMI);
});

test('a failed provider model list is not evidence that a route is unlisted', async () => {
  const catalog = await buildCatalog(
    {
      listProviders: () => [{ id: 'lab' }],
      listModels: async () => {
        throw new Error('private catalog error');
      },
      resolveModelInfo: async () => ({ id: 'org/a', reasoning: { efforts: [{ id: 'high' }] } }),
    },
    [{ provider: 'lab', model: 'org/a' }],
  );
  const [model] = catalog.groups[0].models;
  assert.equal(model.status, 'catalog-query-failed');
  assert.equal(model.reasoning.efforts[0].id, 'high');
  assert.doesNotMatch(JSON.stringify(catalog), /private catalog error/);
});

test('failed provider enumeration does not claim any provider is absent', async () => {
  const catalog = await buildCatalog(
    {
      listProviders: () => {
        throw new Error('private provider error');
      },
      listModels: async () => [],
    },
    [{ provider: 'lab', model: 'org/a' }],
  );
  assert.deepEqual(catalog, { status: 'catalog-query-failed', groups: [] });
});

test('exact lookup distinguishes host errors from a transient metadata failure', async () => {
  const catalog = await buildCatalog(
    {
      listProviders: () => [{ id: 'lab' }],
      listModels: async () => [{ id: 'listed', name: 'Listed' }],
      resolveModelInfo: async (_, model) => {
        const code = model === 'absent' ? 'UNKNOWN_MODEL' : model === 'gone' ? 'NO_ADAPTER' : 'UNEXPECTED';
        throw Object.assign(new Error('private metadata error'), { code });
      },
    },
    ['failed', 'absent', 'gone'].map((model) => ({ provider: 'lab', model })),
  );
  const [listed, failed, absent, gone] = catalog.groups[0].models;
  assert.deepEqual(
    [listed.status, failed.status, absent.status, gone.status],
    ['listed', 'model-query-failed', 'unregistered', 'provider-missing'],
  );
  assert.deepEqual([listed.registered, failed.registered, absent.registered], [true, false, false]);
  assert.deepEqual([listed.reasoning, failed.reasoning, absent.reasoning], [null, null, null]);
  assert.doesNotMatch(JSON.stringify(catalog), /private metadata error/);
});

test('a missing provider is reported without querying it', async () => {
  let exactCalls = 0;
  const catalog = await buildCatalog(
    {
      listProviders: () => [],
      listModels: async () => [],
      resolveModelInfo: async () => {
        exactCalls += 1;
        throw new Error('unknown provider');
      },
    },
    [{ provider: 'removed', model: 'org/a' }],
  );
  const [group] = catalog.groups;
  assert.equal(group.registered, false);
  assert.equal(group.models[0].status, 'provider-missing');
  assert.equal(exactCalls, 0);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discover, resolve } from '../lib/selection.js';

const a = { provider: 'lab', model: 'org/model-a' };
const b = { provider: 'relay', model: 'model-b' };
const manual = { provider: 'lab', model: 'model-manual' };
const revoked = { provider: 'lab', model: 'model-revoked' };
const newlyGranted = { provider: 'relay', model: 'model-new' };

const sessionRoutes = [a, b, revoked, manual];
const liveRoutes = [b, newlyGranted, manual, a];

test('discovery lists only routes authorized both now and in the session, in live order', () => {
  assert.deepEqual(discover({}, { sessionRoutes, liveRoutes }), [b, manual, a]);
});

test('discovery filters by either or both route fields without exposing ungranted routes', () => {
  const context = { sessionRoutes, liveRoutes };
  assert.deepEqual(discover({ provider: 'lab' }, context), [manual, a]);
  assert.deepEqual(discover({ model: 'org/model-a' }, context), [a]);
  assert.deepEqual(discover({ provider: 'relay', model: 'model-b' }, context), [b]);
  assert.throws(() => discover({ model: newlyGranted.model }, context), /no authorized subagent route matches/i);
});

test('discovery fails closed if live authorization or an explicit session snapshot cannot be read', () => {
  for (const unreadable of [null, [a, null]]) {
    assert.throws(() => discover({}, { sessionRoutes: unreadable, liveRoutes }), /authorization is unavailable/i);
  }
  for (const unreadable of [null, undefined, [a, null]]) {
    assert.throws(() => discover({}, { sessionRoutes, liveRoutes: unreadable }), /authorization is unavailable/i);
  }
  assert.deepEqual(discover({}, { liveRoutes }), liveRoutes);
  assert.throws(() => discover({}, { sessionRoutes: [revoked], liveRoutes }), /no authorized subagent route/i);
});

test('automatic selection follows preference order rather than live authorization order', async () => {
  const signal = new AbortController().signal;
  const calls = [];
  const decision = await resolve(
    {},
    {
      sessionRoutes,
      liveRoutes,
      candidates: [{ ...a, effort: 'high' }, b],
      signal,
      resolveRoute: async (route, receivedSignal) => calls.push([route, receivedSignal]),
    },
  );
  assert.deepEqual(calls, [[{ ...a, reasoningEffort: 'high' }, signal]]);
  assert.deepEqual(decision, { ...a, reasoningEffort: 'high', reason: 'priority', priority: 1, skipped: [] });
});

test('explicit selection uses the requested effort, then route preference, then model default', async () => {
  const calls = [];
  const context = {
    sessionRoutes,
    liveRoutes,
    candidates: [{ ...a, effort: 'high' }, b],
    resolveRoute: async (route) => calls.push(route),
  };
  assert.deepEqual(await resolve({ ...a, reasoning_effort: 'low' }, context), {
    ...a,
    reasoningEffort: 'low',
    reason: 'explicit',
    skipped: [],
  });
  assert.deepEqual(await resolve(a, context), {
    ...a,
    reasoningEffort: 'high',
    reason: 'explicit',
    skipped: [],
  });
  assert.deepEqual(await resolve(manual, { ...context, candidates: [] }), {
    ...manual,
    reasoningEffort: undefined,
    reason: 'explicit',
    skipped: [],
  });
  assert.deepEqual(calls, [{ ...a, reasoningEffort: 'low' }, { ...a, reasoningEffort: 'high' }, manual]);
});

test('incomplete or unauthorized explicit requests never enter preflight', async () => {
  const calls = [];
  const context = { sessionRoutes, liveRoutes, candidates: [b], resolveRoute: async (route) => calls.push(route) };
  for (const request of [{ provider: a.provider }, { model: a.model }, { reasoning_effort: 'low' }]) {
    await assert.rejects(resolve(request, context), /requires both a non-empty provider and model/i);
  }
  for (const request of [revoked, newlyGranted]) {
    await assert.rejects(resolve(request, context), /not authorized/i);
  }
  assert.deepEqual(calls, []);
});

test('an explicit preflight failure reports its classified reason without falling back or leaking upstream text', async () => {
  const calls = [];
  await assert.rejects(
    resolve(a, {
      sessionRoutes,
      liveRoutes,
      candidates: [b, a],
      resolveRoute: async (route) => {
        calls.push(route);
        throw Object.assign(new Error('private adapter details'), { code: 'UNKNOWN_MODEL' });
      },
    }),
    (error) =>
      /UNKNOWN_MODEL/.test(error.message) &&
      !/private adapter details/.test(error.message) &&
      error.cause === undefined,
  );
  assert.deepEqual(calls, [a]);
});

test('automatic selection preflights only authorized candidates and skips each of the three classified failures', async () => {
  const alternate = { provider: 'relay', model: 'model-alt' };
  const calls = [];
  const failures = new Map([
    [a.model, 'NO_ADAPTER'],
    [manual.model, 'UNKNOWN_MODEL'],
    [alternate.model, 'UNSUPPORTED_REASONING_EFFORT'],
  ]);
  const decision = await resolve(
    {},
    {
      sessionRoutes: [...sessionRoutes, alternate],
      liveRoutes: [...liveRoutes, alternate],
      candidates: [revoked, a, newlyGranted, manual, { ...alternate, effort: 'high' }, b],
      resolveRoute: async (route) => {
        calls.push(route);
        const code = failures.get(route.model);
        if (code !== undefined) throw Object.assign(new Error('private adapter details'), { code });
      },
    },
  );
  assert.deepEqual(calls, [a, manual, { ...alternate, reasoningEffort: 'high' }, b]);
  assert.deepEqual(decision, {
    ...b,
    reasoningEffort: undefined,
    reason: 'priority',
    priority: 6,
    skipped: [
      { ...a, priority: 2, code: 'NO_ADAPTER' },
      { ...manual, priority: 4, code: 'UNKNOWN_MODEL' },
      { ...alternate, priority: 5, code: 'UNSUPPORTED_REASONING_EFFORT' },
    ],
  });
});

test('cancellation prevents preflight or discards an in-flight result without trying another route', async () => {
  const calls = [];
  const controller = new AbortController();
  let finishPreflight;
  const paused = new Promise((finish) => {
    finishPreflight = finish;
  });
  const context = {
    sessionRoutes,
    liveRoutes,
    candidates: [a, b],
    signal: controller.signal,
    resolveRoute: async (route) => {
      calls.push(route);
      await paused;
    },
  };
  const pending = resolve({}, context);
  assert.deepEqual(calls, [a]);
  controller.abort(new Error('private cancellation details'));
  finishPreflight();
  const isSanitizedAbort = (error) =>
    error.name === 'AbortError' && !/private cancellation details/.test(error.message);
  await assert.rejects(pending, isSanitizedAbort);
  await assert.rejects(resolve(b, context), isSanitizedAbort);
  assert.deepEqual(calls, [a]);
});

test('invalid candidate preferences stop selection before any preflight', async () => {
  const calls = [];
  const context = { sessionRoutes, liveRoutes, resolveRoute: async (route) => calls.push(route) };
  for (const candidates of [undefined, [a, null], [a, { ...b, effort: null }]]) {
    await assert.rejects(resolve({}, { ...context, candidates }), /invalid subagent route preferences/i);
  }
  assert.deepEqual(calls, []);
});

test('unknown errors stop automatic selection and omit upstream details', async () => {
  for (const failure of [new Error('NO_ADAPTER: private adapter details'), { code: 'private adapter details' }]) {
    const calls = [];
    await assert.rejects(
      resolve(
        {},
        {
          sessionRoutes,
          liveRoutes,
          candidates: [a, b],
          resolveRoute: async (route) => {
            calls.push(route);
            throw failure;
          },
        },
      ),
      (error) =>
        /unexpected error/i.test(error.message) &&
        !/private adapter details/.test(error.stack) &&
        error.cause === undefined,
    );
    assert.deepEqual(calls, [a]);
  }
});

test('no automatic candidate or exhausted preflights never fall back to the parent', async () => {
  const calls = [];
  const context = {
    sessionRoutes,
    liveRoutes,
    resolveRoute: async (route) => {
      calls.push(route);
      const code = route.model === a.model ? 'NO_ADAPTER' : 'UNKNOWN_MODEL';
      throw Object.assign(new Error('private adapter details'), { code });
    },
  };
  await assert.rejects(
    resolve({}, { ...context, candidates: [] }),
    /no authorized subagent route in the automatic queue/i,
  );
  await assert.rejects(
    resolve({}, { ...context, candidates: [revoked, newlyGranted] }),
    /no authorized subagent route in the automatic queue/i,
  );
  assert.deepEqual(calls, []);
  await assert.rejects(
    resolve({}, { ...context, candidates: [a, b] }),
    (error) =>
      /#1: NO_ADAPTER.*#2: UNKNOWN_MODEL/.test(error.message) && !/private adapter details/.test(error.message),
  );
  assert.deepEqual(calls, [a, b]);
});

test('later decisions use fresh authorization rather than a prior discovery result', async () => {
  const calls = [];
  const context = {
    sessionRoutes,
    liveRoutes,
    candidates: [a, b],
    resolveRoute: async (route) => calls.push(route),
  };
  assert.deepEqual(discover({ ...a }, context), [a]);
  context.liveRoutes = [b, newlyGranted];
  const decision = await resolve({}, context);
  assert.deepEqual(decision, { ...b, reasoningEffort: undefined, reason: 'priority', priority: 2, skipped: [] });
  await assert.rejects(resolve(a, context), /not authorized/i);
  await assert.rejects(resolve(b, { ...context, sessionRoutes: null }), /authorization is unavailable/i);
  assert.deepEqual(calls, [b]);
});

test('both modes carry the decision revision for submission checks', async () => {
  const context = { sessionRoutes, liveRoutes, candidates: [a], resolveRoute: async () => {}, revision: 'r1' };
  for (const request of [{}, a]) assert.equal((await resolve(request, context)).revision, 'r1');
});

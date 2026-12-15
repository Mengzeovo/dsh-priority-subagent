import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoutingContext } from '../lib/plugin.js';
import { parseAuthorization, parseDefaultRoute } from '../lib/policy.js';

// Simulate the documented DSH 0.3 call ordering, not the actual host.
const a = { provider: 'fixture', model: 'a' },
  b = { provider: 'fixture', model: 'b' };
async function mount() {
  const parent = { session: {} };
  const state = {
    backend: {},
    activated: [],
    events: new Map(),
    logs: [],
    signal: new AbortController(),
    definitions: new Map(),
  };
  const auth = {
    options: {
      id: 'subagent-model-selection-settings',
      name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
      config: { enabled: true, allowedModels: [a, b] },
    },
  };
  const prefs = {
    options: { id: 'priority-subagent', config: { candidates: [{ ...a, effort: 'high' }, b] } },
    fiber: { assertActive() {} },
  };
  const llm = {
    ctx: { fiber: {} },
    async resolveCallConfig(route, signal) {
      return state.probe?.(route, signal);
    },
  };
  const subagentModelSelection = {
    allowedRoutes() {
      const verdict = parseAuthorization(auth.options);
      return verdict.enabled ? verdict.routes : undefined;
    },
    defaultRoute() {
      return parseDefaultRoute(auth.options);
    },
  };
  const ctx = {
    configEditor: { entries: () => [auth, prefs] },
    get(name) {
      return { llm, configEditor: this.configEditor, subagentModelSelection }[name];
    },
    fiber: { assertActive() {} },
    effect: (fn) => fn(),
    on: (event, fn) => state.events.set(event, fn),
    logger: {
      info(line) {
        state.logs.push(line);
        return state.writeLog?.();
      },
    },
    tools: { register: (def) => state.definitions.set(def.name, def), get: (n) => state.definitions.get(n) },
    subagents: {
      getProvider: () => state.backend,
      resolveMaxDepth: () => 1,
      startActivation(spec) {
        state.activated.push(spec);
        return Promise.resolve({ name: spec.name });
      },
    },
  };
  const view = createRoutingContext(ctx);
  const mountedBackend = view.subagents.getProvider('spawn');
  view.tools.register({
    name: 'subagent',
    description: 'native',
    parameters: { properties: { reasoning_effort: {} } },
    async execute(input, exec) {
      const { agent, signal } = exec;
      const { name, route } = input;
      if (route) {
        const allowed = view.get('subagentModelSelection').allowedRoutes();
        if (!allowed?.some(({ provider, model }) => provider === route.provider && model === route.model)) {
          throw new Error(
            'child LLM route "' + route.provider + '/' + route.model + '" is not allowed for this Session',
          );
        }
        await view.get('llm').resolveCallConfig(route, signal);
        if (view.subagents.getProvider('spawn') !== mountedBackend)
          throw new Error('native spawn provider changed');
      }
      return view.subagents.startActivation({
        name,
        provider: 'spawn',
        parent: agent,
        signal,
        agentOptions: route,
        maxDepth: 1,
      });
    },
  });
  return Object.assign(state, {
    auth,
    prefs,
    dispatch: (name, route) =>
      ctx.tools.get('subagent').execute({ name, route, ...route }, { agent: parent, signal: state.signal.signal }),
  });
}

function diagnostics(lab) {
  const prefix = 'ranked-spawn: ';
  return lab.logs.filter((line) => line.startsWith(prefix)).map((line) => JSON.parse(line.slice(prefix.length)));
}

test('explicit preflight failure emits one safe classified diagnostic', async () => {
  const lab = await mount();
  lab.probe = () => {
    throw Object.assign(new Error('synthetic upstream credential'), { code: 'UNKNOWN_MODEL' });
  };
  await assert.rejects(
    lab.dispatch('synthetic prompt', { ...a, reasoningEffort: 'synthetic effort' }),
    /UNKNOWN_MODEL/,
  );
  assert.deepEqual(diagnostics(lab), [
    { outcome: 'failed', reason: 'explicit', code: 'UNKNOWN_MODEL', skipped: [] },
  ]);
  assert.deepEqual(lab.activated, []);
});

test('automatic queue without authorized candidates logs a fixed diagnostic', async () => {
  const lab = await mount();
  lab.prefs.options.config.candidates = [{ provider: 'untitled', model: 'not authorized' }];
  await assert.rejects(lab.dispatch('no candidate'), /no authorized subagent route in the automatic queue/i);
  assert.deepEqual(lab.activated, []);
  assert.deepEqual(diagnostics(lab), [
    {
      outcome: 'failed',
      reason: 'priority',
      code: 'NO_AUTHORIZED_CANDIDATES',
      skipped: [],
    },
  ]);
});

test('automatic exhaustion logs only the original authorized skip positions and codes', async () => {
  const lab = await mount();
  const dormant = { provider: 'synthetic unauthorized provider', model: 'synthetic unauthorized model' };
  lab.prefs.options.config.candidates = [dormant, a, b];
  const probes = [];
  lab.probe = ({ model }) => {
    probes.push(model);
    throw Object.assign(new Error('synthetic upstream credential'), {
      code: model === 'a' ? 'NO_ADAPTER' : 'UNSUPPORTED_REASONING_EFFORT',
    });
  };
  await assert.rejects(lab.dispatch('exhausted'), /all authorized automatic subagent routes failed/i);
  assert.deepEqual(probes, ['a', 'b']);
  assert.deepEqual(lab.activated, []);
  assert.deepEqual(diagnostics(lab), [
    {
      outcome: 'failed',
      reason: 'priority',
      code: 'CANDIDATES_EXHAUSTED',
      skipped: [
        { priority: 2, code: 'NO_ADAPTER' },
        { priority: 3, code: 'UNSUPPORTED_REASONING_EFFORT' },
      ],
    },
  ]);
});

test('revocation during a failed preflight stops before probing the next candidate', async () => {
  const lab = await mount();
  const probes = [];
  lab.probe = (route) => {
    probes.push(route.model);
    if (route.model === 'a') {
      lab.auth.options.config.allowedModels = [a];
      throw Object.assign(new Error('private adapter details'), { code: 'UNKNOWN_MODEL' });
    }
  };
  await assert.rejects(lab.dispatch('revoked'), /changed/);
  assert.deepEqual(probes, ['a']);
  assert.deepEqual(lab.activated, []);
  assert.deepEqual(diagnostics(lab), [
    {
      outcome: 'failed',
      reason: 'priority',
      code: 'PREFLIGHT_CHANGED',
      skipped: [{ priority: 1, code: 'UNKNOWN_MODEL' }],
    },
  ]);
});

test('native authorization denial emits no ungranted route or raw arguments', async () => {
  const lab = await mount();
  const probes = [];
  lab.probe = (route) => probes.push(route);
  await assert.rejects(
    lab.dispatch('synthetic private task', {
      provider: 'synthetic ungranted vendor',
      model: 'synthetic private model',
    }),
    /not allowed/,
  );
  assert.deepEqual(probes, []);
  assert.deepEqual(lab.activated, []);
  assert.deepEqual(diagnostics(lab), [
    {
      outcome: 'failed',
      reason: 'explicit',
      code: 'ROUTE_NOT_AUTHORIZED',
      skipped: [],
    },
  ]);
});

test('authorization diagnostics preserve known policy errors without echoing data', async () => {
  for (const [config, code] of [
    [{ enabled: true, allowedModels: [] }, 'INVALID_MODEL_SELECTION_SETTINGS'],
    [{ enabled: true, allowedModels: [{ provider: 'fixture', model: 'other' }] }, 'NO_AUTHORIZED_CANDIDATES'],
    [null, 'MODEL_SELECTION_UNAVAILABLE'],
  ]) {
    const lab = await mount();
    if (config === null) lab.auth.options.disabled = true;
    else lab.auth.options.config = config;
    await assert.rejects(lab.dispatch('hidden task'));
    assert.deepEqual(diagnostics(lab), [{ outcome: 'failed', reason: 'priority', code, skipped: [] }]);
  }
});

test('unavailable authorization emits a fixed permission code before preflight', async () => {
  const lab = await mount();
  lab.auth.options.config.enabled = false;
  const probes = [];
  lab.probe = (route) => probes.push(route);
  await assert.rejects(lab.dispatch('locked'), /selection/);
  assert.deepEqual(probes, []);
  assert.deepEqual(lab.activated, []);
  assert.deepEqual(diagnostics(lab), [
    {
      outcome: 'failed',
      reason: 'priority',
      code: 'MODEL_SELECTION_DISABLED',
      skipped: [],
    },
  ]);
});

test('in-flight cancellation emits an abort diagnostic without its supplied reason', async () => {
  const lab = await mount();
  const probes = [];
  lab.probe = ({ model }) => {
    probes.push(model);
    lab.signal.abort(new Error('synthetic private abort reason'));
  };
  await assert.rejects(lab.dispatch('cancelled'), { name: 'AbortError' });
  assert.deepEqual(probes, ['a']);
  assert.deepEqual(lab.activated, []);
  assert.deepEqual(diagnostics(lab), [
    { outcome: 'failed', reason: 'priority', code: 'ABORTED', priority: 1, skipped: [] },
  ]);
});

test('preflight failure with an unknown code logs only a generic classification', async () => {
  const lab = await mount();
  const probes = [];
  lab.probe = ({ model }) => {
    probes.push(model);
    throw Object.assign(new Error('synthetic upstream credential'), { code: 'synthetic unknown code' });
  };
  await assert.rejects(lab.dispatch('unexpected'), /unexpected error/);
  assert.deepEqual(probes, ['a']);
  assert.deepEqual(lab.activated, []);
  assert.deepEqual(diagnostics(lab), [
    {
      outcome: 'failed',
      reason: 'priority',
      code: 'PREFLIGHT_UNEXPECTED',
      priority: 1,
      skipped: [],
    },
  ]);
});

test('a model adapter replacement during a pending preflight cancels admission', async () => {
  const lab = await mount();
  lab.probe = () => lab.events.get('llm/adapters-updated')?.();
  await assert.rejects(lab.dispatch('a'), /changed/);
  assert.equal(lab.activated.length, 0);
});

for (const [what, mutate] of [
  [
    'revocation',
    (lab) => {
      lab.auth.options.config.allowedModels = [b];
    },
  ],
  [
    'queue change',
    (lab) => {
      lab.prefs.options.config.candidates = [b];
    },
  ],
  [
    'provider replacement',
    (lab) => {
      lab.backend = {};
    },
  ],
  ['cancel', (lab) => lab.signal.abort()],
])
  test(what + ' before submission cannot start a stale child', async () => {
    const lab = await mount();
    lab.probe = () => mutate(lab);
    await assert.rejects(lab.dispatch('changed', a), /changed|abort/i);
    assert.equal(lab.activated.length, 0);
    assert.deepEqual(diagnostics(lab), [
      {
        outcome: 'failed',
        reason: 'explicit',
        code: what === 'cancel' ? 'ABORTED' : 'PREFLIGHT_CHANGED',
        skipped: [],
      },
    ]);
  });

test('concurrent explicit requests on the same session cannot exchange prepared decisions', async () => {
  const lab = await mount();
  const release = Promise.withResolvers();
  lab.probe = (route) => (route.model === 'a' ? release.promise : undefined);
  const blocked = lab.dispatch('first', a);
  await lab.dispatch('second', b);
  release.resolve();
  await blocked;
  assert.deepEqual(
    lab.activated.map((s) => [s.name, s.agentOptions.model, s.agentOptions.reasoningEffort]),
    [
      ['second', 'b', undefined],
      ['first', 'a', 'high'],
    ],
  );
});

test('successful logs keep the selected route and effort, not private task arguments', async () => {
  const lab = await mount();
  await lab.dispatch('private-task-name');
  assert.deepEqual(diagnostics(lab), [
    {
      outcome: 'started',
      reason: 'priority',
      priority: 1,
      skipped: [],
      provider: 'fixture',
      model: 'a',
      reasoningEffort: 'high',
    },
  ]);
});

test('successful default effort comes from the existing preflight, never from the parent or a second lookup', async () => {
  const lab = await mount();
  let lookups = 0;
  lab.probe = () => {
    lookups++;
    return { ...b, reasoningEffort: 'low', privateField: 'must-not-appear' };
  };
  await lab.dispatch('private-task-name', b);
  assert.equal(lookups, 1);
  assert.equal(lab.activated[0].agentOptions.reasoningEffort, undefined);
  assert.deepEqual(diagnostics(lab), [
    {
      outcome: 'started',
      reason: 'explicit',
      provider: 'fixture',
      model: 'b',
      reasoningEffort: 'low',
      skipped: [],
    },
  ]);
});

test('logger errors neither replace outcomes nor cause another activation', async () => {
  for (const asyncLogger of [false, true]) {
    const lab = await mount();
    const loggerFailure = new Error('synthetic log failure');
    lab.writeLog = () => {
      if (asyncLogger) return Promise.reject(loggerFailure);
      throw loggerFailure;
    };
    lab.probe = ({ model }) => {
      if (model === 'a') throw Object.assign(new Error('synthetic adapter failure'), { code: 'NO_ADAPTER' });
    };
    assert.deepEqual(await lab.dispatch('returns child'), { name: 'returns child' });
    await assert.rejects(lab.dispatch('preserves original failure', a), /NO_ADAPTER/);
    assert.deepEqual(
      lab.activated.map((spec) => spec.agentOptions.model),
      ['b'],
    );
    assert.deepEqual(diagnostics(lab), [
      {
        outcome: 'started',
        reason: 'priority',
        provider: 'fixture',
        model: 'b',
        reasoningEffort: null,
        priority: 2,
        skipped: [{ priority: 1, code: 'NO_ADAPTER' }],
      },
      { outcome: 'failed', reason: 'explicit', code: 'NO_ADAPTER', skipped: [] },
    ]);
  }
});

test('missing preferences are not reported as a generic activation failure', async () => {
  const lab = await mount();
  lab.prefs.options.disabled = true;
  await assert.rejects(lab.dispatch('private task'), /preferences/);
  assert.deepEqual(diagnostics(lab), [
    { outcome: 'failed', reason: 'priority', code: 'PREFERENCES_UNAVAILABLE', skipped: [] },
  ]);
});

test('without migration, manual grants still work but automatic delegation stays closed', async () => {
  const lab = await mount();
  lab.prefs.options.config = { recommendedEfforts: { 'fixture/a': 'max' } };
  await assert.rejects(lab.dispatch('auto'), /migration/);
  assert.equal(diagnostics(lab)[0].code, 'MIGRATION_REQUIRED');
  await lab.dispatch('explicit', a);
  assert.equal(lab.activated.length, 1);
  assert.equal(lab.activated[0].agentOptions.reasoningEffort, undefined);
});

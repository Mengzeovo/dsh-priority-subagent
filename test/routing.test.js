import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  readAuthorization,
  readDefaultRoute,
  readPolicy,
  parseAuthorization,
  parseDefaultRoute,
  ALLOWLIST_ENTRY_ID,
  INVALID_MODEL_SELECTION_SETTINGS,
  MODEL_SELECTION_DISABLED,
  MODEL_SELECTION_UNAVAILABLE,
} from '../lib/policy.js';
import { resolve, discover } from '../lib/selection.js';
import {
  createRoutingContext,
  patchSubagentToolDefinition,
  ROUTING_DESCRIPTION_SUFFIX,
} from '../lib/plugin.js';

function makeError(code, message = code) {
  return Object.assign(new Error(message), { code });
}

/**
 * Simulates DSH 0.3.0-rc.2 `packages/subagent/tool-subagent/src/index.ts`
 * with `continuable: true` (in-process spawn) or `continuable: false` (external).
 */
function createNativeToolSubagentHarness({ continuable = true } = {}) {
  const registeredTools = new Map();
  const emitter = new EventEmitter();
  const startedActivations = [];
  const llmCalls = [];
  const logs = [];

  let maxActiveSubagents = 8;
  let maxDepth = 1;
  let modelSelectionEnabled = true;
  let allowedModels = [
    { provider: 'alpha', model: 'model-pro' },
    { provider: 'acme', model: 'model-pro' },
    { provider: 'lab', model: 'gamma-1' },
    { provider: 'acme', model: 'model-max' },
  ];
  let defaultModel = undefined;
  let priorityConfig = {
    candidates: [
      { provider: 'alpha', model: 'model-pro', effort: 'high' },
      { provider: 'acme', model: 'model-pro', effort: 'xhigh' },
      { provider: 'lab', model: 'gamma-1', effort: 'xhigh' },
    ],
  };

  let spawnProvider = {
    name: 'spawn',
    continuable,
    inheritsParentContext: false,
    capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
  };

  let resolveCallConfigImpl = async (options) => ({
    provider: options.provider,
    model: options.model,
    reasoningEffort: options.reasoningEffort ?? 'medium',
  });

  const priorityFiber = {
    assertActive() {},
  };
  const priorityEntry = {
    options: { id: 'priority-subagent', disabled: false, config: priorityConfig },
    fiber: priorityFiber,
  };
  const llmFiber = { uid: 1 };

  const llmService = {
    ctx: { fiber: llmFiber },
    resolveCallConfig: async (options, signal) => {
      llmCalls.push({ ...options });
      return resolveCallConfigImpl(options, signal);
    },
    listProviders: () => [
      { id: 'alpha', name: 'Alpha' },
      { id: 'acme', name: 'Acme' },
      { id: 'lab', name: 'Lab' },
    ],
    listModels: async (providerId) =>
      allowedModels
        .filter((r) => r.provider === providerId)
        .map((r) => ({ id: r.model, name: r.model })),
  };

  const subagentModelSelectionService = {
    allowedRoutes() {
      if (!modelSelectionEnabled) return undefined;
      if (allowedModels.length === 0) {
        throw makeError(
          INVALID_MODEL_SELECTION_SETTINGS,
          'enabled subagent model selection requires at least one allowed model',
        );
      }
      return allowedModels.map((r) => ({ ...r }));
    },
    defaultRoute() {
      return defaultModel === undefined ? undefined : { ...defaultModel };
    },
  };

  const services = {
    llm: llmService,
    subagentModelSelection: subagentModelSelectionService,
  };

  const hostCtx = {
    fiber: { assertActive() {} },
    systemPrompt: {
      context() {},
      getContextOrder: () => 10,
    },
    logger: {
      info(line) {
        logs.push(line);
      },
    },
    on: emitter.on.bind(emitter),
    effect(fn) {
      return fn();
    },
    tools: {
      register(def) {
        registeredTools.set(def.name, def);
        return () => registeredTools.delete(def.name);
      },
      get(name) {
        return registeredTools.get(name);
      },
    },
    configEditor: {
      entries: () => [priorityEntry],
    },
    get(key) {
      return services[key];
    },
    subagents: {
      get maxActiveSubagents() {
        return maxActiveSubagents;
      },
      getProvider(id) {
        return id === 'spawn' ? spawnProvider : undefined;
      },
      resolveMaxDepth(configured) {
        return configured === undefined ? maxDepth : configured;
      },
      async startActivation(spec) {
        startedActivations.push(spec);
        return { name: spec.name ?? 'agent-1' };
      },
    },
  };

  // Mount routing context and simulate DSH 0.3.0-rc.2 tool-subagent apply()
  const routingCtx = createRoutingContext(hostCtx);

  // Confirm sessionProjections is NOT present on routingCtx (removed in DSH 0.3)
  assert.equal(routingCtx.sessionProjections, undefined);

  const subagentTool = {
    name: 'subagent',
    guidance: {
      text: (available) =>
        `Start independent delegations with ${available.join(' or ')}. ` +
        `The concurrency limit of all the subagents is ${routingCtx.subagents.maxActiveSubagents}.`,
    },
    description:
      'Delegate a self-contained task to a subagent. This tool starts an independently managed subagent and immediately returns its name.' +
      (spawnProvider.continuable
        ? ' Use `send_message` to steer it while running or continue its conversation after it finishes.'
        : ' This backend does not accept follow-up messages.'),
    parameters: {
      properties: {
        provider: { type: 'string', description: 'LLM provider id for the subagent.' },
        model: { type: 'string', description: 'Model id within that provider; requires `provider`.' },
        reasoning_effort: {
          type: 'string',
          description: "Reasoning effort id; requires `provider` and `model`. Omit to use that model's default effort.",
        },
      },
    },
    async execute(args, exec) {
      const hasText = (v) => v !== undefined && v !== '';
      const modelRequest = {
        ...(hasText(args.provider) ? { provider: args.provider } : {}),
        ...(hasText(args.model) ? { model: args.model } : {}),
        ...(hasText(args.reasoning_effort) ? { reasoning_effort: args.reasoning_effort } : {}),
      };
      const hasReq =
        modelRequest.provider !== undefined ||
        modelRequest.model !== undefined ||
        modelRequest.reasoning_effort !== undefined;
      const settingsRoute = hasReq
        ? undefined
        : routingCtx.get('subagentModelSelection')?.defaultRoute();
      const routes = hasReq
        ? routingCtx.get('subagentModelSelection')?.allowedRoutes()
        : undefined;

      let requestedChildAgentOptions = settingsRoute
        ? { ...settingsRoute, reasoningEffort: undefined }
        : undefined;

      if (hasReq) {
        if (!modelRequest.provider || !modelRequest.model) {
          throw new Error('child LLM `provider` and `model` must be supplied together.');
        }
        const parentOpts = exec.agent.model.current();
        const allowed =
          routes === undefined
            ? modelRequest.provider === parentOpts.provider && modelRequest.model === parentOpts.model
            : routes.some((r) => r.provider === modelRequest.provider && r.model === modelRequest.model);
        if (!allowed) {
          throw makeError(
            'MODEL_ROUTE_NOT_ALLOWED',
            `child LLM route "${modelRequest.provider}/${modelRequest.model}" is not allowed`,
          );
        }
        requestedChildAgentOptions = {
          provider: modelRequest.provider,
          model: modelRequest.model,
          reasoningEffort: modelRequest.reasoning_effort,
        };
      }

      const requiresRoutePreflight = hasReq || settingsRoute !== undefined;
      // Mirrors packages/subagent/tool-subagent/src/index.ts:319
      if (spawnProvider.continuable !== true && requiresRoutePreflight) {
        const llm = routingCtx.get('llm');
        await llm.resolveCallConfig(
          {
            provider: requestedChildAgentOptions.provider,
            model: requestedChildAgentOptions.model,
            ...(requestedChildAgentOptions.reasoningEffort === undefined
              ? {}
              : { reasoningEffort: requestedChildAgentOptions.reasoningEffort }),
          },
          exec.signal,
        );
      }

      const started = await routingCtx.subagents.startActivation({
        provider: 'spawn',
        label: args.description ?? 'task',
        prompt: [{ type: 'text', text: args.prompt ?? 'do work' }],
        parent: exec.agent,
        ...(requestedChildAgentOptions !== undefined ? { agentOptions: requestedChildAgentOptions } : {}),
        maxDepth: routingCtx.subagents.resolveMaxDepth(),
        signal: exec.signal,
        delivery: 'parent',
      });
      return { kind: 'activation', name: started.name };
    },
  };

  routingCtx.tools.register(subagentTool);

  const defaultExec = (signal = new AbortController().signal) => ({
    signal,
    agent: {
      session: { id: 'sess-1' },
      model: { current: () => ({ provider: 'acme', model: 'model-pro', reasoningEffort: 'xhigh' }) },
    },
  });

  return {
    routingCtx,
    registeredTools,
    startedActivations,
    llmCalls,
    logs,
    emitter,
    defaultExec,
    setMaxActiveSubagents: (n) => {
      maxActiveSubagents = n;
    },
    setModelSelectionEnabled: (flag) => {
      modelSelectionEnabled = flag;
    },
    setAllowedModels: (list) => {
      allowedModels = list;
    },
    setDefaultModel: (route) => {
      defaultModel = route;
    },
    setPriorityConfig: (cfg) => {
      priorityConfig = cfg;
      priorityEntry.options.config = cfg;
    },
    setResolveCallConfig: (fn) => {
      resolveCallConfigImpl = fn;
    },
    setService: (key, val) => {
      services[key] = val;
    },
    replaceSpawnProvider: (next) => {
      spawnProvider = next;
    },
  };
}

test('policy: reads live ctx.subagentModelSelection allowedRoutes() and defaultRoute() with fallback', () => {
  const ctxLive = {
    get(name) {
      if (name === 'subagentModelSelection') {
        return {
          allowedRoutes: () => [{ provider: 'lab', model: 'gamma-1' }],
          defaultRoute: () => ({ provider: 'acme', model: 'model-pro' }),
        };
      }
      return undefined;
    },
  };
  assert.deepEqual(readAuthorization(ctxLive), {
    enabled: true,
    routes: [{ provider: 'lab', model: 'gamma-1' }],
  });
  assert.deepEqual(readPolicy(ctxLive), [{ provider: 'lab', model: 'gamma-1' }]);
  assert.deepEqual(readDefaultRoute(ctxLive), { provider: 'acme', model: 'model-pro' });

  // Disabled returns enabled: false from readAuthorization, throws MODEL_SELECTION_DISABLED from readPolicy,
  // while defaultRoute() remains readable independently.
  const ctxDisabledWithDefault = {
    get(name) {
      if (name === 'subagentModelSelection') {
        return {
          allowedRoutes: () => undefined,
          defaultRoute: () => ({ provider: 'lab', model: 'gamma-1' }),
        };
      }
      return undefined;
    },
  };
  assert.deepEqual(readAuthorization(ctxDisabledWithDefault), { enabled: false, routes: [] });
  assert.throws(() => readPolicy(ctxDisabledWithDefault), { code: MODEL_SELECTION_DISABLED });
  assert.deepEqual(readDefaultRoute(ctxDisabledWithDefault), { provider: 'lab', model: 'gamma-1' });

  // Missing service fails closed
  assert.throws(() => readAuthorization({ get: () => undefined }), { code: MODEL_SELECTION_UNAVAILABLE });
  assert.equal(readDefaultRoute({ get: () => undefined }), undefined);

  // Invalid settings error code preserved
  const ctxInvalid = {
    get(name) {
      if (name === 'subagentModelSelection') {
        return {
          allowedRoutes: () => {
            throw makeError(INVALID_MODEL_SELECTION_SETTINGS, 'empty allowlist');
          },
          defaultRoute: () => undefined,
        };
      }
    },
  };
  assert.throws(() => readAuthorization(ctxInvalid), { code: INVALID_MODEL_SELECTION_SETTINGS });

  // Graceful fallback to configEditor when service omits allowedRoutes()/defaultRoute()
  const row = {
    id: ALLOWLIST_ENTRY_ID,
    name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
    config: {
      enabled: true,
      allowedModels: [{ provider: 'p1', model: 'm1' }],
      defaultModel: { provider: 'p2', model: 'm2' },
    },
  };
  const ctxFallback = {
    get(name) {
      if (name === 'subagentModelSelection') return {};
      if (name === 'configEditor') return { entries: () => [{ options: row }] };
    },
  };
  assert.deepEqual(readAuthorization(ctxFallback), { enabled: true, routes: [{ provider: 'p1', model: 'm1' }] });
  assert.deepEqual(readDefaultRoute(ctxFallback), { provider: 'p2', model: 'm2' });
  assert.deepEqual(parseAuthorization(row), { enabled: true, routes: [{ provider: 'p1', model: 'm1' }] });
  assert.deepEqual(parseDefaultRoute(row), { provider: 'p2', model: 'm2' });
});

test('continuable: true spawn performs ranked candidate failover + per-route reasoningEffort without external preflight', async () => {
  const h = createNativeToolSubagentHarness({ continuable: true });
  h.setResolveCallConfig(async (opts) => {
    if (opts.provider === 'alpha') throw makeError('NO_ADAPTER');
    if (opts.provider === 'acme' && opts.reasoningEffort === 'xhigh') {
      throw makeError('UNSUPPORTED_REASONING_EFFORT');
    }
    return { ...opts };
  });

  const tool = h.registeredTools.get('subagent');
  const result = await tool.execute({ prompt: 'run check', description: 'check' }, h.defaultExec());
  assert.deepEqual(result, { kind: 'activation', name: 'agent-1' });
  assert.equal(h.startedActivations.length, 1);
  assert.deepEqual(h.startedActivations[0].agentOptions, {
    provider: 'lab',
    model: 'gamma-1',
    reasoningEffort: 'xhigh',
  });
  // Verify exact failover sequence: #1 alpha (high) -> #2 acme (xhigh) -> #3 lab (xhigh)
  assert.deepEqual(h.llmCalls, [
    { provider: 'alpha', model: 'model-pro', reasoningEffort: 'high' },
    { provider: 'acme', model: 'model-pro', reasoningEffort: 'xhigh' },
    { provider: 'lab', model: 'gamma-1', reasoningEffort: 'xhigh' },
  ]);
  const diag = JSON.parse(h.logs[0].replace(/^ranked-spawn: /, ''));
  assert.equal(diag.outcome, 'started');
  assert.equal(diag.reason, 'priority');
  assert.equal(diag.priority, 3);
  assert.deepEqual(diag.skipped, [
    { priority: 1, code: 'NO_ADAPTER' },
    { priority: 2, code: 'UNSUPPORTED_REASONING_EFFORT' },
  ]);
  assert.equal(diag.provider, 'lab');
  assert.equal(diag.model, 'gamma-1');
  assert.equal(diag.reasoningEffort, 'xhigh');
});

test('continuable: true spawn handles explicit provider/model override without Missing model preflight', async () => {
  const h = createNativeToolSubagentHarness({ continuable: true });
  const tool = h.registeredTools.get('subagent');

  // Explicit route in candidates without explicit reasoning_effort -> picks candidate effort ('xhigh')
  await tool.execute(
    { provider: 'acme', model: 'model-pro', prompt: 'p1', description: 'd1' },
    h.defaultExec(),
  );
  assert.deepEqual(h.startedActivations[0].agentOptions, {
    provider: 'acme',
    model: 'model-pro',
    reasoningEffort: 'xhigh',
  });

  // Explicit route WITH explicit reasoning_effort -> explicit effort wins over candidate effort
  await tool.execute(
    { provider: 'acme', model: 'model-pro', reasoning_effort: 'low', prompt: 'p2', description: 'd2' },
    h.defaultExec(),
  );
  assert.deepEqual(h.startedActivations[1].agentOptions, {
    provider: 'acme',
    model: 'model-pro',
    reasoningEffort: 'low',
  });

  // Explicit route authorized but NOT in candidates -> reasoningEffort undefined (model default)
  await tool.execute(
    { provider: 'acme', model: 'model-max', prompt: 'p3', description: 'd3' },
    h.defaultExec(),
  );
  assert.deepEqual(h.startedActivations[2].agentOptions, {
    provider: 'acme',
    model: 'model-max',
    reasoningEffort: undefined,
  });

  // Explicit unauthorized route is rejected cleanly with ROUTE_NOT_AUTHORIZED diagnostic
  await assert.rejects(
    () =>
      tool.execute(
        { provider: 'rogue', model: 'unauthorized', prompt: 'p4', description: 'd4' },
        h.defaultExec(),
      ),
    { code: 'MODEL_ROUTE_NOT_ALLOWED' },
  );
  const lastDiag = JSON.parse(h.logs.at(-1).replace(/^ranked-spawn: /, ''));
  assert.equal(lastDiag.outcome, 'failed');
  assert.equal(lastDiag.code, 'ROUTE_NOT_AUTHORIZED');
});

test('empty string args "" are treated as omitted (matching DSH 0.3 hasText)', async () => {
  const h = createNativeToolSubagentHarness({ continuable: true });
  const tool = h.registeredTools.get('subagent');
  await tool.execute(
    { provider: '', model: '', reasoning_effort: '', prompt: 'p', description: 'd' },
    h.defaultExec(),
  );
  assert.deepEqual(h.startedActivations[0].agentOptions, {
    provider: 'alpha',
    model: 'model-pro',
    reasoningEffort: 'high',
  });
});

test('defaultModel precedence: ranked queue wins when available; falls back to official defaultModel when queue empty, exhausted, or disabled', async () => {
  // 1. Both ranked queue and official defaultModel set -> ranked queue takes precedence
  {
    const h = createNativeToolSubagentHarness({ continuable: true });
    h.setDefaultModel({ provider: 'acme', model: 'model-max' });
    const tool = h.registeredTools.get('subagent');
    await tool.execute({ prompt: 'p', description: 'd' }, h.defaultExec());
    assert.deepEqual(h.startedActivations[0].agentOptions, {
      provider: 'alpha',
      model: 'model-pro',
      reasoningEffort: 'high',
    });
  }

  // 2. Ranked queue exhausted -> falls back to official defaultModel with model-default effort
  {
    const h = createNativeToolSubagentHarness({ continuable: true });
    h.setDefaultModel({ provider: 'acme', model: 'model-max' });
    h.setResolveCallConfig(async (opts) => {
      if (opts.model !== 'model-max') throw makeError('UNKNOWN_MODEL');
      return { ...opts, reasoningEffort: 'medium' };
    });
    const tool = h.registeredTools.get('subagent');
    await tool.execute({ prompt: 'p', description: 'd' }, h.defaultExec());
    assert.deepEqual(h.startedActivations[0].agentOptions, {
      provider: 'acme',
      model: 'model-max',
      reasoningEffort: undefined,
    });
    const diag = JSON.parse(h.logs[0].replace(/^ranked-spawn: /, ''));
    assert.equal(diag.outcome, 'started');
    assert.equal(diag.reason, 'default-model');
    assert.equal(diag.skipped.length, 3);
    assert.equal(diag.provider, 'acme');
    assert.equal(diag.model, 'model-max');
  }

  // 3. Ranked queue empty -> falls back to official defaultModel
  {
    const h = createNativeToolSubagentHarness({ continuable: true });
    h.setPriorityConfig({ candidates: [] });
    h.setDefaultModel({ provider: 'lab', model: 'gamma-1' });
    const tool = h.registeredTools.get('subagent');
    await tool.execute({ prompt: 'p', description: 'd' }, h.defaultExec());
    assert.deepEqual(h.startedActivations[0].agentOptions, {
      provider: 'lab',
      model: 'gamma-1',
      reasoningEffort: undefined,
    });
  }

  // 4. Official model selection disabled, but official defaultModel set -> uses defaultModel
  {
    const h = createNativeToolSubagentHarness({ continuable: true });
    h.setModelSelectionEnabled(false);
    h.setDefaultModel({ provider: 'lab', model: 'gamma-1' });
    const tool = h.registeredTools.get('subagent');
    await tool.execute({ prompt: 'p', description: 'd' }, h.defaultExec());
    assert.deepEqual(h.startedActivations[0].agentOptions, {
      provider: 'lab',
      model: 'gamma-1',
      reasoningEffort: undefined,
    });
  }

  // 5. Official model selection disabled and NO defaultModel -> fails closed (never inherits parent)
  {
    const h = createNativeToolSubagentHarness({ continuable: true });
    h.setModelSelectionEnabled(false);
    const tool = h.registeredTools.get('subagent');
    await assert.rejects(
      () => tool.execute({ prompt: 'p', description: 'd' }, h.defaultExec()),
      { code: MODEL_SELECTION_DISABLED },
    );
    assert.equal(h.startedActivations.length, 0);
  }
});

test('non-continuable provider still works without double-preflight or Missing model preflight', async () => {
  const h = createNativeToolSubagentHarness({ continuable: false });
  const tool = h.registeredTools.get('subagent');
  await tool.execute(
    { provider: 'lab', model: 'gamma-1', reasoning_effort: 'high', prompt: 'p', description: 'd' },
    h.defaultExec(),
  );
  assert.equal(h.llmCalls.length, 1);
  assert.deepEqual(h.startedActivations[0].agentOptions, {
    provider: 'lab',
    model: 'gamma-1',
    reasoningEffort: 'high',
  });
});

test('subagents.maxActiveSubagents forwards live getter and tool description patching avoids duplication', () => {
  const h = createNativeToolSubagentHarness({ continuable: true });
  const tool = h.registeredTools.get('subagent');

  // Dynamic getter reflects live updates
  assert.equal(h.routingCtx.subagents.maxActiveSubagents, 8);
  assert.match(tool.guidance.text(['subagent']), /is 8\./);
  assert.doesNotMatch(tool.guidance.text(['subagent']), /is undefined\./);
  h.setMaxActiveSubagents(12);
  assert.equal(h.routingCtx.subagents.maxActiveSubagents, 12);
  assert.match(tool.guidance.text(['subagent']), /is 12\./);

  // Tool description preserves 0.3 send_message guidance and appends routing suffix once
  assert.match(tool.description, /Use `send_message` to steer it while running/);
  assert.equal(
    tool.description.split(ROUTING_DESCRIPTION_SUFFIX).length - 1,
    1,
    'routing suffix should appear exactly once',
  );
  assert.match(
    tool.parameters.properties.reasoning_effort.description,
    /Omit to use the route preference or model default/,
  );

  // Idempotent on re-patch and strips legacy rc.5 anchor cleanly
  const before = tool.description;
  patchSubagentToolDefinition(tool);
  assert.equal(tool.description, before);

  const legacyDef = {
    description: 'Delegate task. Omit `provider`, `model`, and `reasoning_effort` to inherit parent.',
    parameters: { properties: { reasoning_effort: { description: 'old' } } },
  };
  patchSubagentToolDefinition(legacyDef);
  assert.equal(legacyDef.description, 'Delegate task.' + ROUTING_DESCRIPTION_SUFFIX);
});

test('live authorization changes and adapter updates mid-preflight are rejected cleanly', async () => {
  const h = createNativeToolSubagentHarness({ continuable: true });
  h.setResolveCallConfig(async (opts) => {
    // Mutate live allowlist while preflight is in flight
    h.setAllowedModels([{ provider: 'lab', model: 'gamma-1' }]);
    return { ...opts };
  });
  const tool = h.registeredTools.get('subagent');
  await assert.rejects(
    () => tool.execute({ prompt: 'p', description: 'd' }, h.defaultExec()),
    /Delegation settings or provider changed during preflight/,
  );
  assert.equal(h.startedActivations.length, 0);
  const diag = JSON.parse(h.logs[0].replace(/^ranked-spawn: /, ''));
  assert.equal(diag.code, 'PREFLIGHT_CHANGED');
});

test('selection.resolve & discover work directly with liveRoutes without sessionRoutes', async () => {
  const liveRoutes = [
    { provider: 'p1', model: 'm1' },
    { provider: 'p2', model: 'm2' },
  ];
  assert.deepEqual(discover({ provider: 'p2' }, { liveRoutes }), [{ provider: 'p2', model: 'm2' }]);

  const decision = await resolve(
    {},
    {
      enabled: true,
      liveRoutes,
      candidates: [
        { provider: 'p1', model: 'm1', effort: 'high' },
        { provider: 'p2', model: 'm2', effort: 'max' },
      ],
      resolveRoute: async (route) => {
        if (route.provider === 'p1') throw makeError('NO_ADAPTER');
      },
    },
  );
  assert.equal(decision.provider, 'p2');
  assert.equal(decision.model, 'm2');
  assert.equal(decision.reasoningEffort, 'max');
  assert.equal(decision.priority, 2);
  assert.equal(decision.skipped.length, 1);
});

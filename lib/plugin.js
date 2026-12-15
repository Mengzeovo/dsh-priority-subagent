/** Local dependency view for one instance of the DSH 0.3 delegation tool. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { normalizeConfig } from './config.js';
import {
  readAuthorization,
  readDefaultRoute,
  INVALID_MODEL_SELECTION_SETTINGS,
  MODEL_SELECTION_DISABLED,
  MODEL_SELECTION_UNAVAILABLE,
} from './policy.js';
import { resolve } from './selection.js';

const LEGACY_KEYS = ['toolName', 'provider', 'onExhausted', 'recommendedEfforts'];

export const ROUTING_DESCRIPTION_SUFFIX =
  ' Omit `provider`, `model`, and `reasoning_effort` to use the configured automatic priority queue' +
  ' (falling back to the official default model if configured). Explicit choices must be authorized.';

const LEGACY_OMIT_ANCHOR = ' Omit `provider`';

const policyCodes = new Set([
  MODEL_SELECTION_DISABLED,
  INVALID_MODEL_SELECTION_SETTINGS,
  MODEL_SELECTION_UNAVAILABLE,
  'NO_AUTHORIZED_ROUTES',
]);

function authorizationCode(error) {
  try {
    const code = error?.code;
    if (policyCodes.has(code)) return code;
  } catch {
    /* Never expose arbitrary thrown values in diagnostics. */
  }
  return MODEL_SELECTION_UNAVAILABLE;
}

function hasText(value) {
  return typeof value === 'string' && value !== '';
}

function extractModelRequest(args) {
  const request = {};
  if (hasText(args?.provider)) request.provider = args.provider;
  if (hasText(args?.model)) request.model = args.model;
  if (hasText(args?.reasoning_effort)) request.reasoning_effort = args.reasoning_effort;
  return request;
}

/**
 * Patch the native subagent tool definition cleanly for DSH 0.3 without dropping
 * continuable guidance or duplicating routing instructions.
 * @param {any} definition - unpublished tool definition created by tool-subagent.
 * @returns {any} the patched definition.
 */
export function patchSubagentToolDefinition(definition) {
  let base = typeof definition.description === 'string' ? definition.description : '';
  const ownIndex = base.indexOf(ROUTING_DESCRIPTION_SUFFIX);
  if (ownIndex >= 0) {
    base = base.slice(0, ownIndex);
  } else {
    const legacyIndex = base.indexOf(LEGACY_OMIT_ANCHOR);
    if (legacyIndex >= 0) base = base.slice(0, legacyIndex);
  }
  definition.description = base.trimEnd() + ROUTING_DESCRIPTION_SUFFIX;
  const effortProp = definition.parameters?.properties?.reasoning_effort;
  if (effortProp && typeof effortProp === 'object') {
    effortProp.description =
      'Reasoning effort id; requires `provider` and `model`. Omit to use the route preference or model default.';
  }
  return definition;
}

function preferences(ctx) {
  const matches = ctx.configEditor.entries().filter((entry) => entry.options.id === 'priority-subagent');
  if (matches.length !== 1 || matches[0].options.disabled || !matches[0].fiber) {
    throw new Error('Routing preferences unavailable');
  }
  const entry = matches[0];
  entry.fiber.assertActive();
  const raw = entry.options.config;
  const migrated = raw != null && Object.hasOwn(raw, 'candidates');
  const hasLegacyFields =
    raw != null && typeof raw === 'object' && LEGACY_KEYS.some((key) => Object.hasOwn(raw, key));
  return { entry, fiber: entry.fiber, migrated, hasLegacyFields, ...normalizeConfig(raw) };
}

/**
 * Supply the native tool only with the dependencies it consumes. Its registered
 * definitions keep their identity, so shared Fork guidance and tool masks work.
 * No global hooks or changes to an already-published tool or service.
 */
export function createRoutingContext(ctx) {
  const invocations = new AsyncLocalStorage();
  const host = ctx.subagents;
  let registryVersion = 0;
  ctx.on('llm/adapters-updated', () => {
    registryVersion++;
  });

  function readLiveAuth(session) {
    try {
      const { enabled, routes } = readAuthorization(ctx);
      const defaultRoute = readDefaultRoute(ctx);
      return { enabled, liveRoutes: routes, defaultRoute };
    } catch (error) {
      const call = invocations.getStore();
      if (call && call.session === session) call.diagnostic.code = authorizationCode(error);
      throw error;
    }
  }

  function capture(session) {
    const auth = readLiveAuth(session);
    let prefs;
    try {
      prefs = preferences(ctx);
    } catch (error) {
      const call = invocations.getStore();
      if (call && call.session === session) call.diagnostic.code = 'PREFERENCES_UNAVAILABLE';
      throw error;
    }
    const provider = host.getProvider('spawn');
    if (!provider || provider.agentRouteDefaults || provider.inheritsParentContext) {
      throw new Error('Ranked delegation requires the in-process spawn provider without route defaults');
    }
    const llm = ctx.get('llm');
    if (!llm) throw new Error('No model registry available');
    return {
      ...auth,
      ...prefs,
      provider,
      llm,
      llmOwner: llm.ctx?.fiber,
      maxDepth: host.resolveMaxDepth(),
      revision: JSON.stringify([registryVersion, auth, prefs.migrated, prefs.candidates]),
    };
  }

  function assertCurrent(call, state, signal, maxDepth) {
    if (signal?.aborted) throw new DOMException('Subagent route selection was aborted', 'AbortError');
    try {
      const now = capture(call.session);
      const expectedVersion = call.prepared?.decision.revision ?? state.revision;
      if (
        expectedVersion !== now.revision ||
        state.fiber !== now.fiber ||
        state.entry !== now.entry ||
        state.provider !== now.provider ||
        state.llmOwner !== now.llmOwner ||
        state.maxDepth !== now.maxDepth ||
        maxDepth !== now.maxDepth
      ) {
        throw new Error('Delegation settings or provider changed during preflight. Retry the task.');
      }
      ctx.fiber.assertActive();
    } catch (error) {
      call.diagnostic.code ??= 'PREFLIGHT_CHANGED';
      throw error;
    }
  }

  async function choose(call, request, signal) {
    const isExplicit =
      request.provider !== undefined ||
      request.model !== undefined ||
      request.reasoning_effort !== undefined;
    if (isExplicit) call.diagnostic.reason = 'explicit';
    const state = capture(call.session);
    if (!state.migrated && !isExplicit && (state.hasLegacyFields || !state.defaultRoute)) {
      call.diagnostic.code = 'MIGRATION_REQUIRED';
      throw new Error('Confirm routing preference migration in Settings');
    }
    const decision = await resolve(request, {
      ...state,
      signal,
      diagnostic: call.diagnostic,
      assertCurrent: () => assertCurrent(call, state, signal, state.maxDepth),
      resolveRoute: async (route, cancel) => {
        const checked = await state.llm.resolveCallConfig(route, cancel);
        // Observe the host default for diagnostics only. Never pin it on the child.
        const effort = checked?.reasoningEffort ?? route.reasoningEffort;
        call.diagnostic.effectiveEffort = typeof effort === 'string' ? effort : null;
      },
    });
    call.prepared = { state, decision };
    return decision;
  }

  async function startActivation(spec) {
    const call = invocations.getStore();
    if (!call || call.session !== spec.parent.session || spec.provider !== 'spawn')
      throw new Error('Missing delegation context');
    // DSH 0.3 in-process spawn declares continuable: true, so stock tool-subagent
    // skips preflightChildLlmRoute before startActivation(). Perform candidate
    // selection, preflight, and automatic failover right here when not yet prepared.
    if (!call.prepared) {
      const request = call.explicit
        ? {
            provider: spec.agentOptions?.provider ?? call.request.provider,
            model: spec.agentOptions?.model ?? call.request.model,
            ...(call.request.reasoning_effort !== undefined
              ? { reasoning_effort: call.request.reasoning_effort }
              : {}),
          }
        : {};
      await choose(call, request, spec.signal);
    }
    const { state, decision } = call.prepared;
    const { provider, model, reasoningEffort } = decision;
    if (
      call.explicit &&
      spec.agentOptions &&
      (spec.agentOptions.provider !== provider || spec.agentOptions.model !== model)
    ) {
      throw new Error('Unexpected route change during explicit delegation');
    }
    assertCurrent(call, state, spec.signal, spec.maxDepth);
    // Keep call-local decisions out of the asynchronous child lifetime.
    return invocations.exit(() =>
      host.startActivation({
        ...spec,
        agentOptions: { ...spec.agentOptions, provider, model, reasoningEffort },
      }),
    );
  }

  function logOutcome(call, outcome) {
    const { diagnostic } = call;
    const { reason, priority } = diagnostic;
    const code = outcome === 'failed' ? (diagnostic.code ?? 'DELEGATION_FAILED') : undefined;
    try {
      // Diagnostics are best effort and never affect the result or trigger another start.
      const skipped = diagnostic.skipped.map(({ priority, code }) => ({ priority, code }));
      // Retain traceability only for the validated route that started.
      const selected = outcome === 'started' ? call.prepared?.decision : undefined;
      const written = ctx.logger.info(
        'ranked-spawn: ' +
          JSON.stringify({
            outcome,
            reason,
            code,
            priority,
            skipped,
            provider: selected?.provider,
            model: selected?.model,
            reasoningEffort: selected ? diagnostic.effectiveEffort : undefined,
          }),
      );
      void Promise.resolve(written).catch(() => {});
    } catch {
      // The logger may be unavailable during plugin disposal.
    }
  }

  function register(definition) {
    if (definition.name === 'subagent') {
      // This is the unpublished definition created specifically for this scope.
      // Keep the original execute function (including defineTool validation).
      const execute = definition.execute;
      patchSubagentToolDefinition(definition);
      definition.execute = async (args, exec) => {
        const request = extractModelRequest(args);
        const explicit =
          request.provider !== undefined ||
          request.model !== undefined ||
          request.reasoning_effort !== undefined;
        const diagnostic = { reason: explicit ? 'explicit' : 'priority', skipped: [] };
        const call = {
          session: exec.agent?.session,
          diagnostic,
          explicit,
          request,
        };
        let outcome = 'failed';
        try {
          const result = await invocations.run(call, () => execute(args, exec));
          outcome = 'started';
          return result;
        } catch (error) {
          if (exec.signal?.aborted) diagnostic.code ??= 'ABORTED';
          throw error;
        } finally {
          logOutcome(call, outcome);
        }
      };
    }
    return ctx.tools.register(definition);
  }

  return {
    systemPrompt: ctx.systemPrompt,
    logger: ctx.logger,
    on: ctx.on.bind(ctx),
    effect: ctx.effect.bind(ctx),
    tools: { register, get: ctx.tools.get.bind(ctx.tools) },
    get(key) {
      const call = invocations.getStore();
      if (!call) return ctx.get(key);
      if (key === 'subagentModelSelection') {
        const service = ctx.get('subagentModelSelection');
        if (service == null) return service;
        return {
          allowedRoutes() {
            let routes;
            try {
              routes = service.allowedRoutes();
            } catch (error) {
              call.diagnostic.code = authorizationCode(error);
              throw error;
            }
            if (routes === undefined) {
              if (call.explicit) call.diagnostic.code = MODEL_SELECTION_DISABLED;
              return undefined;
            }
            if (
              call.explicit &&
              call.request.provider &&
              call.request.model &&
              !routes.some(
                ({ provider, model }) =>
                  provider === call.request.provider && model === call.request.model,
              )
            ) {
              call.diagnostic.code = 'ROUTE_NOT_AUTHORIZED';
            }
            return routes;
          },
          // Suppress native defaultModel injection so ranked queue runs first in startActivation(),
          // falling back to the live official defaultRoute() only when the queue yields no route.
          defaultRoute() {
            return undefined;
          },
        };
      }
      if (key === 'llm') {
        return {
          resolveCallConfig: (options, signal) =>
            choose(
              call,
              {
                provider: options.provider,
                model: options.model,
                reasoning_effort: options.reasoningEffort,
              },
              signal,
            ),
        };
      }
      return ctx.get(key);
    },
    subagents: {
      get maxActiveSubagents() {
        return host.maxActiveSubagents;
      },
      getProvider(id) {
        const provider = host.getProvider(id);
        const call = invocations.getStore();
        if (id === 'spawn' && call?.prepared && provider !== call.prepared.state.provider) {
          // Non-continuable explicit dispatch checks provider identity before calling startActivation.
          call.diagnostic.code = 'PREFLIGHT_CHANGED';
        }
        return provider;
      },
      resolveMaxDepth: (v) => host.resolveMaxDepth(v),
      startActivation,
    },
  };
}

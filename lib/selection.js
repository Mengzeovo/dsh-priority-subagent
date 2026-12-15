import { MODEL_SELECTION_DISABLED } from './policy.js';

function sameRoute(left, right) {
  return left.provider === right.provider && left.model === right.model;
}

function isNonBlankString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isRoute(route) {
  return (
    route !== null &&
    typeof route === 'object' &&
    !Array.isArray(route) &&
    isNonBlankString(route.provider) &&
    isNonBlankString(route.model)
  );
}

function isRouteList(routes) {
  if (!Array.isArray(routes)) return false;
  for (const route of routes) {
    if (!isRoute(route)) return false;
  }
  return true;
}

function authorizedRoutes({ sessionRoutes = undefined, liveRoutes }) {
  if (!isRouteList(liveRoutes)) {
    throw new Error('Subagent model authorization is unavailable');
  }
  let routes;
  if (sessionRoutes !== undefined) {
    if (!isRouteList(sessionRoutes)) {
      throw new Error('Subagent model authorization is unavailable');
    }
    routes = liveRoutes.filter((route) => sessionRoutes.some((candidate) => sameRoute(route, candidate)));
  } else {
    routes = liveRoutes;
  }
  if (routes.length === 0)
    throw Object.assign(new Error('No authorized subagent route is available for this session'), {
      code: 'NO_AUTHORIZED_ROUTES',
    });
  return routes;
}

/** Return matching authorized pairs in live host order, without consulting the model directory.
 * @param {{provider?:string,model?:string}} query Exact optional filters.
 * @param {{sessionRoutes?:unknown,liveRoutes:unknown}} context Host authorizations.
 */
export function discover({ provider, model }, context) {
  const matches = authorizedRoutes(context).filter(
    (route) =>
      (provider === undefined || route.provider === provider) && (model === undefined || route.model === model),
  );
  if (matches.length === 0) throw new Error('No authorized subagent route matches the query');
  return matches.map(({ provider, model }) => ({ provider, model }));
}

function preflightOptions({ provider, model }, reasoningEffort) {
  return { provider, model, ...(reasoningEffort === undefined ? {} : { reasoningEffort }) };
}

const CANDIDATE_FAILURES = new Set(['NO_ADAPTER', 'UNKNOWN_MODEL', 'UNSUPPORTED_REASONING_EFFORT']);

function candidateFailureCode(error) {
  // Inspect only the classification, never propagate upstream text or causes.
  try {
    const code = error?.code;
    if (CANDIDATE_FAILURES.has(code)) return code;
  } catch {
    // A thrown value need not be an Error with ordinary properties.
  }
  return undefined;
}

function abortIfRequested(signal) {
  if (signal?.aborted) throw new DOMException('Subagent route selection was aborted', 'AbortError');
}

async function preflight(options, { resolveRoute, signal, assertCurrent, diagnostic }, priority = undefined) {
  abortIfRequested(signal);
  // A stale snapshot is not a candidate failure and must not trigger fallback.
  assertCurrent?.();
  // Only report an index once this candidate has actually reached the adapter.
  if (diagnostic) diagnostic.priority = priority;
  try {
    await resolveRoute(options, signal);
  } catch (error) {
    abortIfRequested(signal);
    const code = candidateFailureCode(error);
    if (code !== undefined) return code;
    if (diagnostic) diagnostic.code = 'PREFLIGHT_UNEXPECTED';
    throw new Error('Subagent route preflight failed with an unexpected error');
  }
}

/**
 * Decide one route using live authorization, ranked candidates, and optional official defaultRoute.
 *
 * Precedence on omitted route:
 *   1. Ranked authorized candidates in queue order (when model selection is enabled).
 *   2. Official defaultRoute (when configured, with model default effort) if queue is
 *      empty, disabled, has no authorized candidates, or all candidates failed preflight.
 *   3. Fail closed (never silently inherit the parent route).
 */
export async function resolve(request, context) {
  const { candidates, signal, diagnostic, defaultRoute } = context;
  const enabled = context.enabled !== false;
  const version = context.revision === undefined ? {} : { revision: context.revision };
  abortIfRequested(signal);
  if (
    !isRouteList(candidates) ||
    candidates.some(({ effort }) => effort !== undefined && !isNonBlankString(effort))
  ) {
    throw new Error('Invalid subagent route preferences');
  }
  const { provider, model, reasoning_effort: explicitEffort } = request;
  if (provider !== undefined || model !== undefined || explicitEffort !== undefined) {
    if (!enabled) {
      if (diagnostic) diagnostic.code = MODEL_SELECTION_DISABLED;
      throw Object.assign(
        new Error('subagent model selection is turned off in the official Subagent settings'),
        { code: MODEL_SELECTION_DISABLED },
      );
    }
    const authorized = authorizedRoutes(context);
    if (!isNonBlankString(provider) || !isNonBlankString(model)) {
      throw new Error('Explicit subagent selection requires both a non-empty provider and model');
    }
    if (explicitEffort !== undefined && !isNonBlankString(explicitEffort)) {
      throw new Error('Subagent reasoning_effort must be a non-empty string');
    }
    const route = { provider, model };
    if (!authorized.some((candidate) => sameRoute(route, candidate))) {
      if (diagnostic) diagnostic.code = 'ROUTE_NOT_AUTHORIZED';
      throw new Error('The requested subagent route is not authorized for this session');
    }
    const reasoningEffort = explicitEffort ?? candidates.find((candidate) => sameRoute(route, candidate))?.effort;
    const failure = await preflight(preflightOptions(route, reasoningEffort), context);
    abortIfRequested(signal);
    if (failure !== undefined) {
      if (diagnostic) diagnostic.code = failure;
      throw new Error('Requested subagent route failed preflight: ' + failure);
    }
    return { ...version, ...route, reasoningEffort, reason: 'explicit', skipped: [] };
  }

  // One history, projected to non-sensitive fields only at the logging boundary.
  const skipped = diagnostic?.skipped ?? [];
  if (enabled) {
    const authorized = authorizedRoutes(context);
    for (const [index, candidate] of candidates.entries()) {
      // Filter unauthorized preferences before preflight, but retain original queue positions.
      if (!authorized.some((route) => sameRoute(route, candidate))) continue;
      const { provider, model, effort: reasoningEffort } = candidate;
      const route = { provider, model };
      const priority = index + 1;
      const code = await preflight(preflightOptions(route, reasoningEffort), context, priority);
      abortIfRequested(signal);
      if (code !== undefined) {
        skipped.push({ ...route, priority, code });
        if (diagnostic) diagnostic.priority = undefined;
        continue;
      }
      return { ...version, ...route, reasoningEffort, reason: 'priority', priority, skipped };
    }
  }

  if (isRoute(defaultRoute)) {
    const fallback = { provider: defaultRoute.provider, model: defaultRoute.model };
    if (diagnostic) {
      diagnostic.reason = 'default-model';
      diagnostic.priority = undefined;
    }
    const code = await preflight(preflightOptions(fallback, undefined), context);
    abortIfRequested(signal);
    if (code !== undefined) {
      if (diagnostic) diagnostic.code = code;
      if (skipped.length > 0) {
        const failures = skipped.map(({ priority, code }) => '#' + priority + ': ' + code);
        throw new Error(
          'All authorized automatic subagent routes (' +
            failures.join(', ') +
            ') and official defaultModel (' +
            code +
            ') failed preflight',
        );
      }
      throw new Error('Official subagent defaultModel failed preflight: ' + code);
    }
    return { ...version, ...fallback, reasoningEffort: undefined, reason: 'default-model', skipped };
  }

  if (!enabled) {
    if (diagnostic) diagnostic.code = MODEL_SELECTION_DISABLED;
    throw Object.assign(
      new Error('subagent model selection is turned off in the official Subagent settings'),
      { code: MODEL_SELECTION_DISABLED },
    );
  }
  if (skipped.length === 0) {
    if (diagnostic) diagnostic.code = 'NO_AUTHORIZED_CANDIDATES';
    throw new Error('No authorized subagent route in the automatic queue');
  }
  if (diagnostic) diagnostic.code = 'CANDIDATES_EXHAUSTED';
  const failures = skipped.map(({ priority, code }) => '#' + priority + ': ' + code);
  throw new Error('All authorized automatic subagent routes failed preflight (' + failures.join(', ') + ')');
}

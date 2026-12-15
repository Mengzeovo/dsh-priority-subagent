/**
 * Current official authorization and default route for ordinary delegation (DSH 0.3.x).
 *
 * parseAuthorization is the offline verdict for an official settings row.
 * readAuthorization / readPolicy read the live ctx.subagentModelSelection
 * service (allowedRoutes()) directly on every call, with a graceful fallback
 * to configEditor when a partial host omits allowedRoutes(). readDefaultRoute
 * reads ctx.subagentModelSelection.defaultRoute() independently of enabled /
 * allowedModels, matching DSH 0.3 semantics. Neither treats a missing,
 * disabled or unreadable setting as "no policy": missing or unreadable
 * settings fail closed instead of widening access or falling back to parent.
 */

import { routeKey } from './config.js';

/** Profile entry id of the official subagent model-selection settings service. */
export const ALLOWLIST_ENTRY_ID = 'subagent-model-selection-settings';

/** Enabled settings with malformed, empty or duplicate routes. */
export const INVALID_MODEL_SELECTION_SETTINGS = 'INVALID_MODEL_SELECTION_SETTINGS';
/** The user turned model selection off in the official settings. */
export const MODEL_SELECTION_DISABLED = 'MODEL_SELECTION_DISABLED';
/** The service, editor or entry is missing, ambiguous, or reading it failed. */
export const MODEL_SELECTION_UNAVAILABLE = 'MODEL_SELECTION_UNAVAILABLE';

function policyError(code, message) {
  return Object.assign(new Error(message), { code });
}

function isNonBlankRoute(route) {
  return (
    typeof route === 'object' &&
    route !== null &&
    !Array.isArray(route) &&
    typeof route.provider === 'string' &&
    typeof route.model === 'string' &&
    route.provider.trim().length > 0 &&
    route.model.trim().length > 0
  );
}

/**
 * Locate the single current Loader entry of the official settings.
 * @param {any} editor - host configEditor service.
 * @returns {any|undefined} the entry, or undefined when absent or not unique.
 */
export function findAllowlistEntry(editor) {
  const matches = (editor?.entries?.() ?? []).filter((entry) => entry.options.id === ALLOWLIST_ENTRY_ID);
  return matches.length === 1 ? matches[0] : undefined;
}

/**
 * Reject malformed or duplicate route entries, mirroring assertAllowedModelRoutes.
 * @param {unknown} routes - candidate route list.
 */
export function assertAllowedRoutes(routes) {
  if (!Array.isArray(routes)) {
    throw policyError(INVALID_MODEL_SELECTION_SETTINGS, 'subagent model selection requires an array of routes');
  }
  const seen = new Set();
  for (const candidate of routes) {
    if (!isNonBlankRoute(candidate)) {
      throw policyError(
        INVALID_MODEL_SELECTION_SETTINGS,
        'subagent model selection requires non-empty provider and model ids',
      );
    }
    const key = routeKey(candidate.provider, candidate.model);
    if (seen.has(key)) {
      throw policyError(
        INVALID_MODEL_SELECTION_SETTINGS,
        'subagent model selection repeats route "' + candidate.provider + '/' + candidate.model + '"',
      );
    }
    seen.add(key);
  }
}

/**
 * Parse the official defaultModel field from one settings row, if present.
 * @param {{id?: unknown, config?: any, disabled?: unknown, name?: unknown} | null | undefined} row - raw row.
 * @returns {{provider: string, model: string} | undefined} detached route or undefined.
 * @throws {Error} code INVALID_MODEL_SELECTION_SETTINGS when defaultModel is malformed.
 */
export function parseDefaultRoute(row) {
  if (
    row === null ||
    typeof row !== 'object' ||
    row.id !== ALLOWLIST_ENTRY_ID ||
    row.disabled ||
    row.name !== '@deepseek-ai/dsh-tool-subagent/model-selection-settings'
  ) {
    return undefined;
  }
  const config = row.config;
  if (config == null || typeof config !== 'object' || Array.isArray(config)) return undefined;
  const candidate = config.defaultModel;
  if (candidate === undefined || candidate === null) return undefined;
  if (!isNonBlankRoute(candidate)) {
    throw policyError(
      INVALID_MODEL_SELECTION_SETTINGS,
      'subagent model selection defaultModel requires non-empty provider and model ids',
    );
  }
  return { provider: candidate.provider, model: candidate.model };
}

/**
 * Parse one official settings row, as composed offline or as live Loader options.
 * A disabled row is not in effect, so it is refused like a missing one.
 * @param {{id?: unknown, config?: any, disabled?: unknown, name?: unknown} | null | undefined} row - raw row.
 * @returns {{enabled: boolean, routes: Array<{provider: string, model: string}>}} detached verdict.
 * @throws {Error} code MODEL_SELECTION_UNAVAILABLE or INVALID_MODEL_SELECTION_SETTINGS.
 */
export function parseAuthorization(row) {
  if (
    row === null ||
    typeof row !== 'object' ||
    row.id !== ALLOWLIST_ENTRY_ID ||
    row.disabled ||
    row.name !== '@deepseek-ai/dsh-tool-subagent/model-selection-settings'
  ) {
    throw policyError(
      MODEL_SELECTION_UNAVAILABLE,
      'the official subagent model-selection settings cannot be read',
    );
  }
  const config = row.config ?? {};
  if (typeof config !== 'object' || Array.isArray(config)) {
    throw policyError(INVALID_MODEL_SELECTION_SETTINGS, 'subagent model selection settings must be an object');
  }
  if (config.enabled !== undefined && typeof config.enabled !== 'boolean') {
    throw policyError(INVALID_MODEL_SELECTION_SETTINGS, 'subagent model selection "enabled" must be a boolean');
  }
  const enabled = config.enabled === true;
  const routes = config.allowedModels ?? (enabled ? undefined : []);
  assertAllowedRoutes(routes);
  if (enabled && routes.length === 0) {
    throw policyError(
      INVALID_MODEL_SELECTION_SETTINGS,
      'enabled subagent model selection requires at least one allowed model',
    );
  }
  return { enabled, routes: routes.map(({ provider, model }) => ({ provider, model })) };
}

/**
 * Read the official authorization in effect from live ctx.subagentModelSelection
 * (falling back to configEditor when allowedRoutes() is unavailable).
 * @param {{get: (name: string) => any}} ctx - plugin context or service lookup.
 * @returns {{enabled: boolean, routes: Array<{provider: string, model: string}>}}
 * @throws {Error} code MODEL_SELECTION_UNAVAILABLE or INVALID_MODEL_SELECTION_SETTINGS.
 */
export function readAuthorization(ctx) {
  let service;
  try {
    service = ctx.get('subagentModelSelection');
  } catch {
    service = undefined;
  }
  if (service == null) {
    throw policyError(
      MODEL_SELECTION_UNAVAILABLE,
      'the official subagent model-selection settings cannot be read',
    );
  }
  if (typeof service.allowedRoutes === 'function') {
    let routes;
    try {
      routes = service.allowedRoutes();
    } catch (error) {
      let code;
      try {
        code = error?.code;
      } catch {
        code = undefined;
      }
      if (code === INVALID_MODEL_SELECTION_SETTINGS) {
        const message =
          error instanceof Error ? error.message : 'invalid subagent model selection settings';
        throw policyError(INVALID_MODEL_SELECTION_SETTINGS, message);
      }
      throw policyError(
        MODEL_SELECTION_UNAVAILABLE,
        'the official subagent model-selection settings cannot be read',
      );
    }
    if (routes === undefined) return { enabled: false, routes: [] };
    assertAllowedRoutes(routes);
    if (routes.length === 0) {
      throw policyError(
        INVALID_MODEL_SELECTION_SETTINGS,
        'enabled subagent model selection requires at least one allowed model',
      );
    }
    return { enabled: true, routes: routes.map(({ provider, model }) => ({ provider, model })) };
  }
  let entry;
  try {
    entry = findAllowlistEntry(ctx.get('configEditor'));
  } catch {
    entry = undefined;
  }
  return parseAuthorization(entry?.options);
}

/**
 * Read the official default child route from ctx.subagentModelSelection.defaultRoute(),
 * falling back to configEditor when defaultRoute() is not exposed.
 * Returns undefined when no official defaultModel is configured or the service is absent.
 * @param {{get: (name: string) => any}} ctx - plugin context or service lookup.
 * @returns {{provider: string, model: string} | undefined}
 */
export function readDefaultRoute(ctx) {
  let service;
  try {
    service = ctx.get('subagentModelSelection');
  } catch {
    return undefined;
  }
  if (service == null) return undefined;
  if (typeof service.defaultRoute === 'function') {
    let route;
    try {
      route = service.defaultRoute();
    } catch {
      return undefined;
    }
    if (route === undefined || route === null) return undefined;
    if (!isNonBlankRoute(route)) return undefined;
    return { provider: route.provider, model: route.model };
  }
  try {
    return parseDefaultRoute(findAllowlistEntry(ctx.get('configEditor'))?.options);
  } catch {
    return undefined;
  }
}

/**
 * Read the current official authorization for delegation, synchronously.
 * @param {{get: (name: string) => any}} ctx - plugin context.
 * @returns {Array<{provider: string, model: string}>} non-empty ordered routes.
 * @throws {Error} code MODEL_SELECTION_UNAVAILABLE, MODEL_SELECTION_DISABLED or INVALID_MODEL_SELECTION_SETTINGS.
 */
export function readPolicy(ctx) {
  const { enabled, routes } = readAuthorization(ctx);
  if (!enabled) {
    throw policyError(
      MODEL_SELECTION_DISABLED,
      'subagent model selection is turned off in the official Subagent settings',
    );
  }
  return routes;
}

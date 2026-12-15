/** Catalog metadata only; listing and exact lookups do not change authorization. */
import { routeKey } from './config.js';
export const DEFAULT_LOOKUP_TIMEOUT_MS = 2000;

/**
 * Resolve model info with a per-route timeout. Keep lookup failure distinct
 * from a successful response with no match; never retain provider errors.
 * @param {{ resolveModelInfo: Function }} llm - live LLM runtime.
 * @param {Array<{provider: string, model: string}>} routes - routes to describe.
 * @param {{ timeoutMs?: number }} [options] - lookup bound.
 * @returns {Promise<Array<{provider: string, model: string, info: any, failed: boolean, unavailable?: string}>>} routes with info.
 */
export function gatherRouteInfo(llm, routes, { timeoutMs = DEFAULT_LOOKUP_TIMEOUT_MS } = {}) {
  return Promise.all(
    routes.map(async (route) => {
      const controller = new AbortController();
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('model info lookup timed out'));
        }, timeoutMs);
      });
      try {
        const info = await Promise.race([
          llm.resolveModelInfo(route.provider, route.model, controller.signal),
          timeout,
        ]);
        return { provider: route.provider, model: route.model, info, failed: false };
      } catch (error) {
        // rc.5 rejects unknown ids rather than returning undefined. Retain only
        // the two definitive, non-sensitive absence classifications.
        let unavailable;
        try {
          const code = error?.code;
          if (code === 'NO_ADAPTER') unavailable = 'provider-missing';
          if (code === 'UNKNOWN_MODEL') unavailable = 'unregistered';
        } catch {
          /* an adapter may throw an object with a throwing code getter */
        }
        return { provider: route.provider, model: route.model, info: undefined, failed: true, unavailable };
      } finally {
        clearTimeout(timer);
      }
    }),
  );
}

/**
 * Build the settings catalog, including candidates and authorized routes that
 * are absent from the listing. Keep registered as a listing flag for older
 * clients; status distinguishes absence, lookup errors, and exact matches.
 * A listing failure takes precedence over exact lookup status, but successful
 * exact metadata is still usable. Unknown reasoning stays null (free text).
 * @param {any} llm - live LLM runtime, or undefined when unavailable.
 * @param {Array<{provider: string, model: string}>} extraRoutes - routes that must appear even if unadvertised.
 * @param {{ timeoutMs?: number }} [options] - per-route effort lookup bound.
 * @returns {Promise<{groups: Array, status?: 'catalog-query-failed' | 'partial'}|null>} catalog, or null without an LLM runtime.
 */
export async function buildCatalog(llm, extraRoutes = [], options = {}) {
  if (!llm || typeof llm.listProviders !== 'function') return null;
  let providers;
  try {
    providers = await llm.listProviders();
  } catch {
    return { status: 'catalog-query-failed', groups: [] };
  }
  if (!Array.isArray(providers)) return { status: 'catalog-query-failed', groups: [] };
  const groups = [];
  const failedLists = new Set();
  const wanted = new Map();
  const want = (provider, model) => {
    const key = routeKey(provider, model);
    if (!wanted.has(key)) wanted.set(key, { provider, model });
  };
  for (const provider of providers) {
    let models = [];
    try {
      models = await llm.listModels(provider.id);
      if (!Array.isArray(models)) {
        failedLists.add(provider.id);
        models = [];
      }
    } catch {
      failedLists.add(provider.id);
    }
    const entries = models.map((m) => ({
      id: m.id,
      name: m.name,
      registered: true,
      reasoning: null,
    }));
    groups.push({ id: provider.id, name: provider.name, registered: true, models: entries });
    for (const entry of entries) want(provider.id, entry.id);
  }
  for (const route of extraRoutes) {
    let group = groups.find((g) => g.id === route.provider);
    if (group === undefined) {
      group = { id: route.provider, name: route.provider, registered: false, models: [] };
      groups.push(group);
    }
    if (!group.models.some((m) => m.id === route.model)) {
      group.models.push({ id: route.model, name: route.model, registered: false, reasoning: null });
      if (group.registered) want(route.provider, route.model);
    }
  }
  const infos = await gatherRouteInfo(llm, [...wanted.values()], options);
  const byKey = new Map(infos.map((r) => [routeKey(r.provider, r.model), r]));
  for (const group of groups) {
    for (const model of group.models) {
      const result = byKey.get(routeKey(group.id, model.id));
      const info = result?.info;
      if (!group.registered) model.status = 'provider-missing';
      else if (result?.unavailable) model.status = result.unavailable;
      else if (model.registered) model.status = 'listed';
      else if (failedLists.has(group.id)) model.status = 'catalog-query-failed';
      else if (result?.failed) model.status = 'model-query-failed';
      else model.status = info == null ? 'unregistered' : 'unlisted-resolvable';
      if (info == null) continue;
      const efforts = info.reasoning && Array.isArray(info.reasoning.efforts) ? info.reasoning.efforts : [];
      model.reasoning = {
        efforts: efforts.map((e) => ({ id: e.id, name: e.name })),
        defaultEffort: info.reasoning ? info.reasoning.defaultEffort : undefined,
      };
    }
  }
  const partial = failedLists.size > 0 || infos.some((r) => r.failed && !r.unavailable);
  return partial ? { groups, status: 'partial' } : { groups };
}

/**
 * Routing preferences for dsh-priority-subagent.
 *
 * The stored preference is one ordered list: candidates = [{provider, model,
 * effort?}]. A candidate is a preference, never an authorization: the
 * effective automatic queue is the candidates that are also authorized by the
 * official subagent model-selection settings. An empty list means "no
 * automatic candidates".
 *
 * Fields from the 0.x configuration (toolName, provider, onExhausted,
 * recommendedEfforts) are ignored at runtime. previewMigration only proposes
 * candidates from them; nothing converts them silently.
 */

const CANDIDATES_DESCRIPTION =
  '自动委派的候选模型，按顺序尝试。只有同时在官方子代理授权中的候选才会被使用；' +
  '这里不授予任何权限。effort 为该候选的推荐推理强度，留空则使用模型默认。';

/** Build the Loader Config schema with the runtime's own Schemastery. */
export function buildConfigSchema(Schema) {
  return Schema.object({
    candidates: Schema.array(
      Schema.object({
        provider: Schema.string().min(1).required(),
        model: Schema.string().min(1).required(),
        effort: Schema.string().min(1),
      }),
    )
      .default([])
      .description(CANDIDATES_DESCRIPTION),
  });
}

/**
 * Validate an ordered candidate list and return a frozen, detached copy.
 * @param {unknown} list - candidate list as stored or submitted.
 * @returns {ReadonlyArray<{provider: string, model: string, effort?: string}>}
 */
export function normalizeCandidates(list) {
  if (!Array.isArray(list)) throw new Error('priority-subagent candidates must be an array');
  const seen = new Set();
  return Object.freeze(
    list.map((candidate, index) => {
      const at = 'priority-subagent candidates[' + index + ']';
      if (!isPlainObject(candidate)) throw new Error(at + ' must be {provider, model, effort?}');
      for (const key of Object.keys(candidate)) {
        if (!CANDIDATE_KEYS.has(key)) throw new Error(at + ' has unknown field "' + key + '"');
      }
      const { provider, model, effort } = candidate;
      if (!isNonEmptyString(provider) || !isNonEmptyString(model)) {
        throw new Error(at + ' requires non-empty provider and model ids');
      }
      if (Object.hasOwn(candidate, 'effort') && !isNonEmptyString(effort)) {
        throw new Error(at + ' effort must be a non-empty effort id when present');
      }
      const key = routeKey(provider, model);
      if (seen.has(key)) throw new Error('priority-subagent repeats candidate "' + provider + '/' + model + '"');
      seen.add(key);
      return Object.freeze({ provider, model, ...(typeof effort === 'string' ? { effort } : {}) });
    }),
  );
}

/** Normalize and validate raw config; the authority regardless of schema path. */
export function normalizeConfig(raw) {
  const config = raw ?? {};
  if (!isPlainObject(config)) throw new Error('priority-subagent config must be an object');
  return { candidates: normalizeCandidates(Object.hasOwn(config, 'candidates') ? config.candidates : []) };
}

/**
 * Propose candidates from a 0.x configuration. Pure and read-only: the result
 * is shown for confirmation and saved only through an explicit settings save.
 *
 * 0.x priority was the official allowlist order, with efforts keyed
 * provider/model. Pass the effective (composed) row config and the effective
 * allowlist routes, not the first YAML declaration.
 * @param {unknown} legacyConfig - effective raw 0.x plugin config.
 * @param {ReadonlyArray<{provider:string,model:string}>} allowedModels - effective official allowlist routes, in order.
 * @returns {{candidates: Array<{provider: string, model: string, effort?: string}>, warnings: Array<object>}}
 */
export function previewMigration(legacyConfig, allowedModels) {
  const legacy = isPlainObject(legacyConfig) ? legacyConfig : {};
  const warnings = [];
  const efforts = new Map();
  const rawEfforts = legacy.recommendedEfforts ?? {};
  if (!isPlainObject(rawEfforts)) {
    warnings.push({
      code: 'invalid-preference',
      message: '旧设置 recommendedEfforts 不是 provider/model 到强度的映射，已忽略。',
    });
  } else {
    for (const [key, effort] of Object.entries(rawEfforts)) {
      const slash = key.indexOf('/');
      if (slash <= 0 || slash === key.length - 1 || !isNonEmptyString(effort)) {
        warnings.push({ code: 'invalid-preference', key, message: '旧强度设置 "' + key + '" 格式无效，已忽略。' });
        continue;
      }
      efforts.set(key, effort);
    }
  }

  const candidates = [];
  const routes = new Set();
  const matched = new Set();
  for (const { provider, model } of allowedModels) {
    const route = routeKey(provider, model);
    if (routes.has(route)) continue;
    routes.add(route);
    // 0.x looked efforts up by provider + '/' + model; match the same way.
    const key = provider + '/' + model;
    const effort = efforts.get(key);
    if (effort !== undefined) matched.add(key);
    candidates.push({ provider, model, ...(typeof effort === 'string' ? { effort } : {}) });
  }

  // Exact-key matching keeps slash-containing model ids intact; only unmatched
  // keys are split, at the first slash, for display.
  for (const [key, effort] of efforts) {
    if (matched.has(key)) continue;
    const slash = key.indexOf('/');
    const route = { provider: key.slice(0, slash), model: key.slice(slash + 1), effort };
    warnings.push({
      code: 'unauthorized-preference',
      route,
      message:
        '旧偏好 ' +
        key +
        '（强度 ' +
        effort +
        '）不在官方授权中，未加入候选。需要时先在官方子代理设置授权，再手动加入。',
    });
  }

  if (legacy.onExhausted === 'inherit') {
    warnings.push({
      code: 'inherit-fallback',
      message:
        '旧设置 onExhausted: inherit 会在候选全部不可用时改为继承父模型；新版不再回退，全部不可用时委派直接失败。',
    });
  }
  return { candidates, warnings };
}

export function routeKey(provider, model) {
  return JSON.stringify([provider, model]);
}

const CANDIDATE_KEYS = new Set(['provider', 'model', 'effort']);

/** @returns {value is Record<string, unknown>} */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @returns {value is string} */
function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

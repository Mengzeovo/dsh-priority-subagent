/**
 * Settings backend for the automatic queue section in the official Subagent settings page (plugins.detail.section).
 *
 * The page edits one thing: this plugin row's ordered candidates. The official
 * subagent authorization is shown read-only and is never written here.
 *
 * read returns the candidates, a revision of the row's raw config, the
 * official authorization, the host model catalog and, while the row has no
 * candidates yet, a migration preview built from the 0.x settings. The
 * authorization is the one the host enforces (policy.readAuthorization). save
 * writes candidates in a single ConfigEditor edit and refuses, inside the host
 * edit lock, when the row changed since the revision the page read or when it
 * adds a route the current official authorization does not grant.
 * Saving restarts this plugin, so the response may be lost; the page confirms
 * by re-reading and comparing the revision and candidates.
 */
import { createHash } from 'node:crypto';
import { routeKey, normalizeCandidates, normalizeConfig, previewMigration } from './config.js';
import { buildCatalog } from './catalog.js';
import { readAuthorization, readDefaultRoute } from './policy.js';

export { buildCatalog };

/** How long a built model catalog stays fresh across settings re-reads. */
export const CATALOG_TTL_MS = 60 * 1000;

export const ROUTE_BASE = '/api/priority-subagent';
export { ALLOWLIST_ENTRY_ID } from './policy.js';
const MAX_BODY = 64 * 1024;
const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
});

function settingsError(code, message) {
  return Object.assign(new Error(message), { code });
}

function toErrorPayload(error) {
  const code = error && typeof error.code === 'string' ? error.code : 'internal';
  const message = error instanceof Error ? error.message : String(error);
  return { code, message };
}

function jsonResponse(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: JSON_HEADERS });
}

export function ok(value) {
  return jsonResponse({ ok: true, value });
}

export function fail(error) {
  return jsonResponse({ ok: false, error: toErrorPayload(error) });
}

async function readJsonBody(request) {
  let text;
  try {
    text = await request.text();
  } catch {
    throw settingsError('bad-request', '读取请求失败。');
  }
  if (text.length > MAX_BODY) throw settingsError('bad-request', '请求体太大。');
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw settingsError('bad-request', '请求体不是 JSON。');
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body))
    throw settingsError('bad-request', '请求体必须是 JSON 对象。');
  return body;
}

function canonicalJson(value) {
  if (Array.isArray(value))
    return '[' + value.map((item) => canonicalJson(item === undefined ? null : item)).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort();
    return '{' + keys.map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * Revision of a row's whole raw config: any change, including fields this
 * plugin ignores, yields a different revision. Key order does not matter.
 * @param {unknown} raw - raw row config.
 * @returns {string}
 */
export function revisionOf(raw) {
  return createHash('sha256')
    .update(canonicalJson(raw ?? {}))
    .digest('hex')
    .slice(0, 32);
}

const SAVE_KEYS = new Set(['candidates', 'revision']);

/** Validate a save request: exactly {candidates, revision}; the official authorization is not accepted. */
function parseSavePatch(patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw settingsError('settings-invalid', '保存内容必须是 {candidates, revision}。');
  }
  for (const key of Object.keys(patch)) {
    if (!SAVE_KEYS.has(key)) {
      throw settingsError(
        'settings-invalid',
        key === 'allowlist'
          ? '这里不能修改官方授权，请到官方子代理设置中调整。'
          : '不支持保存字段 "' + key + '"。',
      );
    }
  }
  if (typeof patch.revision !== 'string' || patch.revision.length === 0) {
    throw settingsError('settings-invalid', '缺少读取时的 revision，请重新读取后再保存。');
  }
  let candidates;
  try {
    candidates = normalizeCandidates(patch.candidates);
  } catch (error) {
    throw settingsError('settings-invalid', error instanceof Error ? error.message : String(error));
  }
  return { candidates: candidates.map((c) => ({ ...c })), revision: patch.revision };
}

function routeKeys(routes) {
  return new Set(routes.map((route) => routeKey(route?.provider, route?.model)));
}

/** The authorization the host enforces, as the page shows it: null when unreadable or invalid. */
function readAllowlist(getService) {
  try {
    return readAuthorization({ get: getService });
  } catch {
    return null;
  }
}

/**
 * @param {{ getService: (name: string) => any, getConfig: () => any, getEntry: () => any, logger?: any, now?: () => number }} options
 */
export function createSettingsService({ getService, getConfig, getEntry, logger, now = Date.now }) {
  let catalogCache = null;
  async function readCatalog(extraRoutes) {
    const key = [...new Set(extraRoutes.map((r) => routeKey(r.provider, r.model)))].sort().join('\n');
    if (catalogCache !== null && catalogCache.key === key && now() - catalogCache.at < CATALOG_TTL_MS)
      return catalogCache.value;
    const value = await buildCatalog(getService('llm'), extraRoutes);
    // A transient directory or metadata failure should be retryable on the next read.
    if (value !== null && !value.status) catalogCache = { key, at: now(), value };
    return value;
  }

  function editTarget() {
    const editor = getService('configEditor');
    if (editor === undefined || editor === null || typeof editor.edit !== 'function') {
      return { reason: '这个 Harness 不提供配置编辑服务，请直接修改 profile 的 cordis.patch.yml。' };
    }
    const entry = getEntry();
    if (entry === undefined || entry === null) {
      return { reason: '找不到优先级委派的配置行，请直接修改 profile 的 cordis.patch.yml。' };
    }
    return { editor, entry };
  }

  /** The row's raw config: the Loader entry's effective options, not the schema-resolved value. */
  function rawConfig() {
    const entry = getEntry();
    const raw = entry ? entry.options.config : getConfig();
    return raw ?? {};
  }

  async function read() {
    const target = editTarget();
    const raw = rawConfig();
    const config = normalizeConfig(raw);
    const allowlist = readAllowlist(getService);
    const defaultModel = readDefaultRoute({ get: getService }) ?? null;
    const legacy = !Object.hasOwn(raw, 'candidates');
    const migration = legacy && allowlist?.routes.length ? previewMigration(raw, allowlist.routes) : undefined;
    const blocked = legacy && (!allowlist?.enabled || !migration);
    const catalog = await readCatalog([
      ...(allowlist === null ? [] : allowlist.routes),
      ...(defaultModel === null ? [] : [defaultModel]),
      ...config.candidates,
      ...(migration === undefined ? [] : migration.candidates),
    ]);
    return {
      config: { candidates: config.candidates.map((c) => ({ ...c })) },
      revision: revisionOf(legacy ? { raw, allowlist } : raw),
      allowlist,
      defaultModel,
      catalog,
      editable: target.editor !== undefined && !blocked,
      reason: target.reason ?? (blocked ? '请先在官方设置启用并确认模型授权，再重新读取迁移预览。' : null),
      ...(migration === undefined ? {} : { migration }),
    };
  }

  /**
   * Persist the ordered candidates of this row, nothing else.
   * @param {{candidates: unknown, revision: string}} patch - full candidate list and the revision it was based on.
   * @returns {Promise<{saved: true, config: {candidates: Array}, revision: string}>}
   */
  async function save(patch) {
    const { candidates, revision } = parseSavePatch(patch);
    const target = editTarget();
    if (target.editor === undefined) throw settingsError('settings-unavailable', target.reason);
    let written;
    try {
      await target.editor.edit(target.entry, (current) => {
        // Runs inside the host edit lock after Loader reconciliation: compare
        // against the latest raw config and authorization, so an older page
        // cannot overwrite the row or add a route whose grant was revoked.
        // Saved entries may stay, move or go without a current grant.
        const legacy = !Object.hasOwn(current, 'candidates');
        const kept = routeKeys(legacy || !Array.isArray(current.candidates) ? [] : current.candidates);
        const added = candidates.filter((c) => !kept.has(routeKey(c.provider, c.model)));
        const allowlist = legacy || added.length > 0 ? readAllowlist(getService) : undefined;
        if (legacy ? !allowlist?.enabled : allowlist === null) {
          throw settingsError('settings-unavailable', '新增或迁移候选需要可读的官方模型授权，请重新读取设置。');
        }
        if (revisionOf(legacy ? { raw: current, allowlist } : current) !== revision) {
          throw settingsError('settings-conflict', '配置已在别处修改，未保存。请重新读取后再保存。');
        }
        const granted = routeKeys(allowlist?.enabled ? allowlist.routes : []);
        if (added.some((c) => !granted.has(routeKey(c.provider, c.model)))) {
          throw settingsError('settings-conflict', '新增候选的官方授权已撤销，未保存。请重新读取后再保存。');
        }
        written = { ...current, candidates };
        return written;
      });
    } catch (error) {
      if (error?.code === 'settings-conflict' || error?.code === 'settings-unavailable') throw error;
      const message = error instanceof Error ? error.message : String(error);
      logger?.warn?.('priority-subagent: saving settings failed: ' + message);
      throw settingsError('settings-rejected', '保存失败：' + message);
    }
    return {
      saved: true,
      config: { candidates: candidates.map((c) => ({ ...c })) },
      revision: revisionOf(written),
    };
  }

  return { read, save };
}

/** Build the settings route table for connection.fetch.register. */
export function createSettingsRoutes({ settings }) {
  const route = (name, fetch) => ({
    path: ROUTE_BASE + '/' + name,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch,
  });
  async function read() {
    try {
      return ok(await settings.read());
    } catch (error) {
      return fail(error);
    }
  }
  async function save(request) {
    try {
      const body = await readJsonBody(request);
      return ok(await settings.save(body.patch));
    } catch (error) {
      return fail(error);
    }
  }
  return [route('settings', read), route('settings/save', save)];
}

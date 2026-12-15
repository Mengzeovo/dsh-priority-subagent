/*
 * Browser half of dsh-priority-subagent (priority subagent delegation).
 *
 * GENERATED FILE when read as client.js: assembled from src/client/*.js by
 * `node scripts/build-client.mjs`. Edit the parts and rebuild.
 *
 * Adds automatic candidate order and reasoning effort below the official
 * Subagent form (plugins.detail.section). The host supplies the
 * model catalog, official authorization, official defaultModel status, and any
 * legacy migration preview. Only this plugin's candidates are written through
 * its settings route.
 *
 * Parts share this factory's scope. Top-level code in a part may only declare
 * functions/constants or register into DICT and CSS_PARTS.
 */
window.__ModuleLoader__.load({
  id: 'dsh-priority-subagent',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React;

    const NS = 'priority-subagent';
    const PLUGIN_ID = 'dsh-priority-subagent';
    const API_BASE = 'api/priority-subagent/';
    const DICT = { zh: {}, en: {} };
    const CSS_PARTS = [];
    const HOST = { translate: null };

    function logError(where, error) {
      try { console.error('[priority-subagent] ' + where + ':', error); } catch {}
    }

    function createStore(initial) {
      let state = initial;
      const listeners = new Set();
      return {
        get: () => state,
        set(next) {
          const value = typeof next === 'function' ? next(state) : next;
          if (Object.is(value, state)) return;
          state = value;
          for (const listener of [...listeners]) { try { listener(); } catch (e) { logError('store listener', e); } }
        },
        subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
      };
    }

    function useStore(store, selector) {
      const read = selector === undefined ? store.get : () => selector(store.get());
      return useSyncExternalStore(store.subscribe, read, read);
    }

    const localeVersion = createStore(0);

    function tr(key, vars) {
      let text;
      try { text = HOST.translate === null ? undefined : HOST.translate(key); } catch { text = undefined; }
      if (typeof text !== 'string' || text === '' || text === key || text === NS + '.' + key) {
        text = DICT.zh[key] ?? DICT.en[key] ?? key;
      }
      if (vars !== undefined && vars !== null) {
        text = text.replace(/\{(\w+)\}/g, (all, name) => (vars[name] === undefined ? all : String(vars[name])));
      }
      return text;
    }

    function useT() { useStore(localeVersion); return tr; }

    Object.assign(DICT.zh, {
      'error.network': '连不上 Harness，请检查连接后重试。',
      'error.cancelled': '已取消。',
      'error.http': '请求失败（HTTP {status}）。',
    });
    Object.assign(DICT.en, {
      'error.network': 'Could not reach Harness. Check the connection and try again.',
      'error.cancelled': 'Cancelled.',
      'error.http': 'The request failed (HTTP {status}).',
    });

    async function postJson(route, body, signal) {
      let response;
      try {
        response = await fetch(API_BASE + route, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body ?? {}),
          credentials: 'same-origin',
          signal,
        });
      } catch {
        if (signal?.aborted) return { ok: false, error: { code: 'cancelled', message: tr('error.cancelled') } };
        return { ok: false, error: { code: 'network', message: tr('error.network') } };
      }
      let payload;
      try { payload = await response.json(); } catch { payload = undefined; }
      if (payload !== null && typeof payload === 'object' && typeof payload.ok === 'boolean') {
        if (payload.ok === false && (payload.error === null || typeof payload.error !== 'object')) {
          return { ok: false, error: { code: 'internal', message: tr('error.http', { status: response.status }) } };
        }
        return payload;
      }
      return { ok: false, error: { code: 'internal', message: tr('error.http', { status: response.status }) } };
    }

    function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

    CSS_PARTS.push([
      '.dshps-page{box-sizing:border-box;display:flex;flex-direction:column;gap:12px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;text-align:start;overflow-wrap:anywhere}',
      '.dshps-page p{margin:0;max-inline-size:72ch;font-size:12px;line-height:1.5;text-wrap:pretty}',
      '.dshps-section{display:flex;flex-direction:column;gap:8px;min-inline-size:0}',
      '.dshps-heading{margin:0;font-size:inherit;font-weight:600}',
      '.dshps-list,.dshps-snapshot{margin:0}',
      '.dshps-list{list-style:none;padding:0}',
      '.dshps-snapshot{padding-inline-start:24px}',
      '.dshps-muted,.dshps-tag{color:var(--dsw-alias-label-secondary)}',
      '.dshps-error{color:var(--dsw-alias-state-error-primary)}',
      '.dshps-ok{color:var(--dsw-alias-state-success-primary,var(--dsw-alias-label-secondary))}',
      '.dshps-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l1,var(--border))}',
      '.dshps-route{flex:1 1 156px;min-inline-size:0}',
      '.dshps-model{font-family:var(--ds-font-family-code,ui-monospace,Menlo,Consolas,monospace);font-size:12px;font-variant-numeric:tabular-nums}',
      '.dshps-select,.dshps-input{box-sizing:border-box;min-block-size:32px;min-inline-size:min(100%,150px);max-inline-size:100%;padding:0 8px;border:1px solid var(--dsw-alias-border-l2,var(--border));border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-bg-base,var(--background,Canvas));color:inherit;font:inherit;font-size:12px}',
      '.dshps-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;min-block-size:32px;max-inline-size:100%;padding:0 12px;border:1px solid transparent;border-radius:var(--dsw-radius-sm,6px);font:inherit;font-size:12px;cursor:pointer}',
      '.dshps-btn:disabled,.dshps-select:disabled,.dshps-input:disabled{opacity:.55;cursor:default}',
      '.dshps-btn-primary{font-weight:500;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,Highlight));color:var(--dsw-alias-label-primary-foreground,HighlightText)}',
      '.dshps-btn-ghost{background:transparent;color:inherit;border-color:var(--dsw-alias-border-l2,var(--border))}',
      '.dshps-btn-ghost:not(:disabled):hover{background:color-mix(in srgb,currentColor 8%,transparent)}',
      '.dshps-btn-primary:not(:disabled):hover{filter:brightness(.94)}',
      '.dshps-btn:focus-visible,.dshps-select:focus-visible,.dshps-input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,Highlight);outline-offset:2px}',
      '.dshps-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.dshps-add{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;max-inline-size:480px}',
      '.dshps-add .dshps-select{min-inline-size:0;width:100%}',
      '.dshps-tag{font-size:11px}',
      '.dshps-notice{margin:0;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2,var(--border));border-radius:var(--dsw-radius-sm,6px);background:color-mix(in srgb,var(--dsw-alias-brand-primary,Highlight) 6%,transparent);font-size:12px;line-height:1.5}',
      '@media (pointer:coarse){.dshps-btn,.dshps-input,.dshps-select{min-block-size:40px}.dshps-input,.dshps-select{font-size:16px}}',
    ].join('\n'));

    // ---- src/client/10-settings.js ----

    // ------------------------------------------------------------------
    // Plugins -> Subagent, after the official limits and authorization form.
    // Edits the automatic candidate queue. The official grants are read-only.
    // ------------------------------------------------------------------

    const RETRY_DELAYS = [400, 800, 1600, 3200];

    Object.assign(DICT.zh, {
      'settings.loading': '正在读取设置…',
      'settings.loadFailed': '读取设置失败：{message}',
      'settings.retry': '重试',
      'settings.queue': '自动候选队列',
      'settings.intro': '未指定模型时，按顺序尝试已授权的候选。推理强度可逐个设置。',
      'settings.noRoutes': '队列为空。不指定模型的委派不会选择模型。',
      'settings.noRoutesWithDefault': '队列为空。不指定模型的委派将回退使用上方的官方默认模型。',
      'settings.defaultModelPrecedence': '上方同时设置了官方默认模型 {route}。未指定模型时，本候选队列优先按顺位生效；仅当队列为空、无已授权候选或全部预检失败时，才回退使用该官方默认模型。',
      'settings.defaultModelFallback': '上方已设置官方默认模型 {route}。当前候选队列暂无可用已授权候选，未指定模型的委派将回退使用该官方默认模型。',
      'settings.authDisabled': '未启用',
      'settings.authUnknown': '无法读取',
      'settings.authorized': '已授权',
      'settings.unauthorized': '未授权',
      'settings.registerUnknown': '注册状态未知',
      'settings.unregistered': '未注册',
      'settings.unlistedResolvable': '未公示（可按 ID 查询）',
      'settings.catalogQueryFailed': '模型目录查询失败',
      'settings.modelQueryFailed': '按 ID 查询模型失败',
      'settings.providerMissing': '服务商未注册',
      'settings.manualOnly': '仅手动',
      'settings.manualAfterRemoval': '移出后仅手动',
      'settings.remaining': '已授权 {total} 个模型，{count} 个未入队。',
      'settings.authorizationHelp': '新增授权请在上方「模型选择」中保存。',
      'settings.enableSelection': '请在上方开启「模型选择」，勾选模型并保存。',
      'settings.effortUnset': '模型默认',
      'settings.effortNone': '无可选强度（模型默认）',
      'settings.effortUnsupported': '（不支持）',
      'settings.effortUnsupportedStatus': '不支持当前强度',
      'settings.effortUnknown': '强度支持未知',
      'settings.effortPlaceholder': '强度 ID，如 high',
      'settings.addModel': '添加模型',
      'settings.add': '添加',
      'settings.addPlaceholder': '选择已授权模型…',
      'settings.noMoreModels': '暂无可添加的已授权模型',
      'settings.addUnavailable': '暂无可用授权',
      'settings.checkAccess': '无法确认模型授权。请重新读取设置。',
      'settings.additionRevoked': '草稿中有新增候选未获官方授权。请移出这些模型，或在上方恢复授权并保存。',
      'settings.up': '上移',
      'settings.down': '下移',
      'settings.remove': '移出队列',
      'settings.effortFor': '{name} 的推理强度',
      'settings.invalidRead': '宿主返回的设置不完整。',
      'settings.saveFailedDetail': '保存失败：{message}',
      'settings.conflict': '设置冲突：草稿已保留。请重新读取设置，对照已保存的队列后再决定是否保存。',
      'settings.reload': '重新读取设置',
      'settings.reloading': '正在重新读取…',
      'settings.latest': '当前已保存的队列',
      'settings.review': '下方保留你的草稿。再次保存会用草稿替换上方队列。',
      'settings.empty': '无候选模型。',
      'settings.migration': '旧配置迁移预览',
      'settings.migrationIntro': '预览不会修改设置。采用后可调整草稿，点击「保存队列」才会写入。',
      'settings.migrationAdopted': '已采用到草稿，尚未保存。',
      'settings.adopt': '采用迁移预览',
      'settings.notEditable': '当前无法保存。',
      'settings.save': '保存队列',
      'settings.saving': '正在保存并核实…',
      'settings.saved': '已保存。',
      'settings.unverified': '暂时无法核实保存结果，草稿已保留。请先重新读取设置，不要重复提交。',
      'settings.revert': '撤销修改',
      'settings.where': '移出队列不会撤销授权。官方授权与候选队列修改均在下一次委派生效。',
    });
    Object.assign(DICT.en, {
      'settings.loading': 'Reading settings…',
      'settings.loadFailed': 'Could not read settings: {message}',
      'settings.retry': 'Retry',
      'settings.queue': 'Automatic candidate queue',
      'settings.intro': 'When no model is specified, delegation tries authorized, available candidates in order. Leave effort unset to use the model default.',
      'settings.noRoutes': 'The queue is empty. Delegation will not pick a model automatically.',
      'settings.noRoutesWithDefault': 'The queue is empty. Delegations without an explicit model will fall back to the official default model above.',
      'settings.defaultModelPrecedence': 'Official default model {route} is also configured above. When no model is specified, this automatic candidate queue takes precedence; the official default model is used only as a fallback if the queue is empty, has no authorized candidates, or all candidates fail preflight.',
      'settings.defaultModelFallback': 'Official default model {route} is configured above. Because the automatic queue currently has no usable authorized candidates, delegations without an explicit model will fall back to this official default model.',
      'settings.authDisabled': 'Disabled',
      'settings.authUnknown': 'Unavailable',
      'settings.authorized': 'Authorized',
      'settings.unauthorized': 'Not authorized',
      'settings.registerUnknown': 'Registration unknown',
      'settings.unregistered': 'Not registered',
      'settings.unlistedResolvable': 'Not listed (resolvable by ID)',
      'settings.catalogQueryFailed': 'Model catalog lookup failed',
      'settings.modelQueryFailed': 'Model lookup by ID failed',
      'settings.providerMissing': 'Provider not registered',
      'settings.manualOnly': 'Manual only',
      'settings.manualAfterRemoval': 'Manual only after removal',
      'settings.remaining': 'Authorized: {total}. Not in queue: {count}.',
      'settings.authorizationHelp': 'Save new authorizations in Model selection above.',
      'settings.enableSelection': 'Turn on Model selection above, choose models and save.',
      'settings.effortUnset': 'Model default',
      'settings.effortNone': 'No selectable efforts (model default)',
      'settings.effortUnsupported': ' (unsupported)',
      'settings.effortUnsupportedStatus': 'Current effort is unsupported',
      'settings.effortUnknown': 'Supported efforts unknown',
      'settings.effortPlaceholder': 'Effort ID, e.g. high',
      'settings.addModel': 'Add model',
      'settings.add': 'Add',
      'settings.addPlaceholder': 'Choose an authorized model…',
      'settings.noMoreModels': 'No other authorized models to add',
      'settings.addUnavailable': 'Official authorization is disabled or unavailable',
      'settings.checkAccess': 'Could not verify model authorization. Reload settings.',
      'settings.additionRevoked': 'New candidates in this draft lack official authorization. Remove them or restore and save their authorization above.',
      'settings.up': 'Move up',
      'settings.down': 'Move down',
      'settings.remove': 'Remove from queue',
      'settings.effortFor': 'Reasoning effort for {name}',
      'settings.invalidRead': 'The host returned incomplete settings.',
      'settings.saveFailedDetail': 'Could not save: {message}',
      'settings.conflict': 'Settings conflict. Your draft was kept. Reload settings and compare the saved queue before saving again.',
      'settings.reload': 'Reload settings',
      'settings.reloading': 'Reloading settings…',
      'settings.latest': 'Currently saved queue',
      'settings.review': 'Your draft is kept below. Saving again replaces the queue above with your draft.',
      'settings.empty': 'No candidate models.',
      'settings.migration': 'Legacy settings preview',
      'settings.migrationIntro': 'The preview does not change settings. Adopt it to edit a draft, then click Save queue to write it.',
      'settings.migrationAdopted': 'Adopted into the draft; not saved.',
      'settings.adopt': 'Adopt migration preview',
      'settings.notEditable': 'Saving is unavailable here.',
      'settings.save': 'Save queue',
      'settings.saving': 'Saving and verifying…',
      'settings.saved': 'Saved.',
      'settings.unverified': 'The save could not be verified. Your draft was kept. Reload settings before submitting again.',
      'settings.revert': 'Discard changes',
      'settings.where': 'Removing a model does not revoke authorization. Changes take effect on the next delegation.',
    });

    function routeKey(r) { return r.provider + '/' + r.model; }

    function effortsFor(catalog, provider, model) {
      if (!catalog || !Array.isArray(catalog.groups)) return null;
      const group = catalog.groups.find((g) => g.id === provider);
      const found = group && Array.isArray(group.models) ? group.models.find((m) => m.id === model) : undefined;
      if (!found || found.reasoning == null) return null;
      const efforts = Array.isArray(found.reasoning.efforts) ? found.reasoning.efforts : [];
      return efforts.map((e) => e.id);
    }

    // Dropdown choices for one route: null means unknown metadata (text field).
    // A saved effort the catalog no longer offers stays visible as its own
    // option so it can be seen and cleared instead of silently disappearing.
    function effortChoices(options, value) {
      if (options === null) return null;
      const choices = [{ value: '', kind: options.length === 0 ? 'none' : 'unset' }];
      for (const id of options) choices.push({ value: id, kind: 'effort' });
      if (value !== '' && !options.includes(value)) choices.push({ value, kind: 'unsupported' });
      return choices;
    }

    // Keep route identity structured even when provider/model display strings collide.
    function candidateKey({ provider, model }) { return JSON.stringify([provider, model]); }

    function sameCandidates(a, b) {
      return a.length === b.length && a.every((route, index) => {
        const other = b[index];
        return route.provider === other.provider && route.model === other.model && route.effort === other.effort;
      });
    }

    async function readSettings(signal) {
      const result = await postJson('settings', {}, signal);
      if (result.ok && (!Array.isArray(result.value?.config?.candidates)
        || typeof result.value?.revision !== 'string' || result.value.revision === '')) {
        return { ok: false, error: { message: tr('settings.invalidRead') } };
      }
      return result;
    }

    function confirmsSave(settings, check) {
      return settings.revision !== check.revision && (check.written === undefined || settings.revision === check.written)
        && settings.migration === undefined && sameCandidates(settings.config.candidates, check.candidates);
    }

    async function readAfterSave(check, signal) {
      // The host can briefly expose the old settings or lose the API entirely
      // during hot restart. Retry only these reads, never the write itself.
      let current = await readSettings(signal);
      for (const delay of RETRY_DELAYS) {
        if (signal.aborted || (current.ok && current.value.revision !== check.revision)) break;
        await sleep(delay);
        if (signal.aborted) break;
        current = await readSettings(signal);
      }
      return current;
    }

    function ready(settings, notice = null) {
      return { phase: 'ready', settings, draft: settings.config.candidates, pending: null, notice, recovery: null, review: false, adopted: false };
    }

    function SettingsButton({ label, primary, ...props }) {
      return h('button', { ...props, type: 'button', className: 'dshps-btn ' + (primary ? 'dshps-btn-primary' : 'dshps-btn-ghost') }, label);
    }

    function routeStatus(settings, grants, route) {
      if (settings.allowlist == null) return 'settings.authUnknown';
      if (!settings.allowlist.enabled) return 'settings.authDisabled';
      return grants.has(candidateKey(route)) ? 'settings.authorized' : 'settings.unauthorized';
    }

    function registrationStatus(catalog, { provider, model }) {
      if (catalog?.status === 'catalog-query-failed') return 'settings.catalogQueryFailed';
      if (!Array.isArray(catalog?.groups)) return 'settings.registerUnknown';
      const group = catalog.groups.find((g) => g.id === provider);
      const found = group?.models?.find((m) => m.id === model);
      switch (found?.status) {
        case 'listed': return null;
        case 'unlisted-resolvable': return 'settings.unlistedResolvable';
        case 'catalog-query-failed': return 'settings.catalogQueryFailed';
        case 'model-query-failed': return 'settings.modelQueryFailed';
        case 'provider-missing': return 'settings.providerMissing';
        case 'unregistered': return 'settings.unregistered';
        default: return group?.registered && found?.registered ? null : 'settings.unregistered';
      }
    }

    function CandidateSnapshot({ candidates, settings, grants }) {
      const t = useT();
      return candidates.length === 0 ? h('p', null, t('settings.empty')) : h('ol', { className: 'dshps-snapshot' },
        candidates.map((route) => {
          const { statuses } = candidateDetails(settings, grants, route);
          return h('li', { key: candidateKey(route) },
            h('span', { className: 'dshps-model' }, routeKey(route)), ' · ', route.effort ?? t('settings.effortUnset'),
            h('span', { className: 'dshps-tag' }, ' · ' + statuses.map((key) => t(key)).join(' · ')));
        }));
    }

    function MigrationPreview({ migration, adopted, disabled, onAdopt, settings, grants }) {
      const t = useT();
      return h('section', { className: 'dshps-section', 'aria-label': t('settings.migration') },
        h('h4', { className: 'dshps-heading' }, t('settings.migration')),
        adopted ? h('p', { role: 'status' }, t('settings.migrationAdopted')) : h('div', null,
          h('p', { className: 'dshps-muted' }, t('settings.migrationIntro')),
          h(CandidateSnapshot, { candidates: migration.candidates, settings, grants })),
        migration.warnings.length > 0 ? h('ul', { className: 'dshps-snapshot' }, migration.warnings.map((warning, index) =>
          h('li', { key: index }, warning.message))) : null,
        adopted ? null : h('div', { className: 'dshps-actions' }, h(SettingsButton, { label: t('settings.adopt'), disabled, onClick: onAdopt })));
    }

    function candidateDetails(settings, grants, route) {
      const options = effortsFor(settings.catalog, route.provider, route.model);
      const registration = registrationStatus(settings.catalog, route);
      const statuses = [routeStatus(settings, grants, route)];
      if (registration) statuses.push(registration);
      if (route.effort && options === null) statuses.push('settings.effortUnknown');
      if (route.effort && options !== null && !options.includes(route.effort)) statuses.push('settings.effortUnsupportedStatus');
      return { options, statuses };
    }

    function CandidateRow({ route, index, count, settings, grants, disabled, onEffort, onMove, onRemove }) {
      const t = useT();
      const name = routeKey(route);
      const value = route.effort ?? '';
      const { options, statuses } = candidateDetails(settings, grants, route);
      const choices = effortChoices(options, value);
      const props = { value, disabled, 'aria-label': t('settings.effortFor', { name }), onChange: (e) => onEffort(index, e.target.value) };
      const control = choices === null
        ? h('input', { ...props, className: 'dshps-input', type: 'text', placeholder: t('settings.effortPlaceholder') })
        : h('select', { ...props, className: 'dshps-select' }, choices.map((choice) =>
            h('option', { key: choice.value, value: choice.value, disabled: choice.kind === 'unsupported' },
              choice.kind === 'unset' ? t('settings.effortUnset')
                : choice.kind === 'none' ? t('settings.effortNone')
                  : choice.kind === 'unsupported' ? choice.value + t('settings.effortUnsupported')
                    : choice.value)));
      const action = (key, onClick, atLimit) => h(SettingsButton, {
        label: t(key), 'aria-label': t(key) + ' ' + name, disabled: disabled || atLimit, onClick,
      });
      return h('li', { className: 'dshps-row' },
        h('div', { className: 'dshps-route' },
          h('span', { className: 'dshps-model' }, (index + 1) + '. ' + name),
          h('div', { className: 'dshps-tag' }, statuses.map((key) => t(key)).join(' · '))),
        control,
        h('div', { className: 'dshps-actions' },
          action('settings.up', () => onMove(index, -1), index === 0),
          action('settings.down', () => onMove(index, 1), index === count - 1),
          action('settings.remove', () => onRemove(index))));
    }

    // Observe the native form's accepted values, never its private checkbox draft.
    // A change invalidates our view; the host policy remains the only grant source.
    function grantStamp({ status, revision }) {
      return status + ':' + revision;
    }

    function afterRead(previous, response, automatic) {
      if (previous.phase !== 'ready') {
        return response.ok ? ready(response.value) : { phase: 'error', error: response.error.message };
      }
      if (!response.ok) {
        // A changed grant must not stay selectable when its readback fails.
        const settings = automatic ? { ...previous.settings, allowlist: null } : previous.settings;
        return { ...previous, settings, pending: null, notice: { key: 'settings.loadFailed', message: response.error.message } };
      }
      const { settings, draft, adopted, recovery, review } = previous;
      const dirty = adopted || !sameCandidates(draft, settings.config.candidates);
      const current = response.value;
      if (automatic && (dirty || review || recovery)) {
        // Only a deliberate reload may rebase a draft or resolve a save conflict.
        const { allowlist, catalog, defaultModel } = current;
        const notice = previous.notice?.key === 'settings.loadFailed' ? null : previous.notice;
        return { ...previous, pending: null, notice, settings: { ...settings, allowlist, catalog, defaultModel } };
      }
      const verified = recovery?.check && confirmsSave(current, recovery.check);
      const next = ready(current, verified ? { key: 'settings.saved' } : null);
      if (!verified && dirty && (!sameCandidates(draft, next.draft)
        || (adopted && current.migration !== undefined && settings.revision === current.revision))) {
        next.draft = draft;
        next.adopted = adopted && current.migration !== undefined;
        next.review = review || recovery !== null || settings.revision !== current.revision;
      }
      return next;
    }

    function PrioritySettings({ usePriorityGrants }) {
      const t = useT();
      const [vm, setVm] = useState({ phase: 'loading' });
      const [addPick, setAddPick] = useState('');
      const request = useRef(null);
      const grantsKey = usePriorityGrants(grantStamp);
      const lastRead = useRef(grantsKey);

      const load = useCallback(async (automatic = false) => {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setVm((p) => p.phase === 'ready' ? { ...p, pending: 'read' } : { phase: 'loading' });
        const response = await readSettings(controller.signal);
        if (controller.signal.aborted) return;
        request.current = null;
        if (response.ok) setAddPick('');
        setVm((p) => afterRead(p, response, automatic));
      }, []);

      useEffect(() => {
        load();
        return () => { request.current?.abort(); request.current = null; };
      }, [load]);

      // If a grant changes during a read or save, consume the latest change
      // once that request settles instead of racing it or dropping the update.
      useEffect(() => {
        if (lastRead.current === grantsKey || vm.phase === 'loading' || vm.pending || request.current) return;
        lastRead.current = grantsKey;
        load(true);
      }, [grantsKey, vm.phase, vm.pending, load]);

      if (vm.phase === 'loading') return h('div', { className: 'dshps-page' }, h('p', { className: 'dshps-muted', role: 'status' }, t('settings.loading')));
      if (vm.phase === 'error') return h('div', { className: 'dshps-page' },
        h('p', { className: 'dshps-error', role: 'alert' }, t('settings.loadFailed', { message: vm.error })),
        h('div', { className: 'dshps-actions' }, h(SettingsButton, { label: t('settings.retry'), onClick: () => load() })));

      const { settings, draft, pending, notice, recovery, review, adopted } = vm;
      const locked = !settings.editable || pending !== null || recovery !== null;
      const dirty = adopted || !sameCandidates(draft, settings.config.candidates);
      const grants = new Map(settings.allowlist?.enabled ? settings.allowlist.routes.map((route) => [candidateKey(route), route]) : []);
      const queued = new Set(draft.map(candidateKey));
      const hasActiveCandidate = settings.allowlist?.enabled === true && draft.some((route) => grants.has(candidateKey(route)));
      const officialDefault = settings.defaultModel && typeof settings.defaultModel.provider === 'string' && typeof settings.defaultModel.model === 'string'
        ? settings.defaultModel
        : null;
      const addOptions = new Map([...grants].filter(([key]) => !queued.has(key)));
      const addition = addOptions.get(addPick);
      const existing = new Set(settings.config.candidates.map(candidateKey));
      if (adopted) {
        // Importing old preferences is explicit; it does not enable their grants.
        for (const route of settings.migration?.candidates ?? []) existing.add(candidateKey(route));
      }
      const revokedAddition = [...queued].some((key) => !existing.has(key) && !grants.has(key));
      const add = () => {
        if (locked || !addition) return;
        edit((routes) => [...routes, { provider: addition.provider, model: addition.model }]);
        setAddPick('');
      };
      const edit = (update) => setVm((p) => ({ ...p, draft: update(p.draft), notice: null }));
      const setEffort = (index, value) => edit((routes) => routes.map((route, i) => {
        if (i !== index) return route;
        const { provider, model } = route;
        return { provider, model, ...(value.trim() ? { effort: value.trim() } : {}) };
      }));
      const move = (index, delta) => edit((routes) => {
        const next = routes.slice();
        const target = index + delta;
        [next[index], next[target]] = [next[target], next[index]];
        return next;
      });
      const remove = (index) => edit((routes) => routes.filter((_, i) => i !== index));
      const discard = () => { setAddPick(''); setVm(ready(settings)); };
      const adopt = () => setVm((p) => ({ ...p, draft: settings.migration.candidates, adopted: true, notice: null }));

      const save = async () => {
        if (locked || !dirty || revokedAddition || request.current) return;
        const controller = new AbortController();
        request.current = controller;
        const { signal } = controller;
        const candidates = draft;
        const revision = settings.revision;
        setVm((p) => ({ ...p, pending: 'save', notice: null }));
        const result = await postJson('settings/save', { patch: { candidates, revision } }, signal);
        if (signal.aborted) return;
        const code = result.ok ? null : result.error.code;
        if (['settings-conflict', 'settings-invalid', 'settings-unavailable', 'bad-request'].includes(code)) {
          request.current = null;
          const conflicted = code === 'settings-conflict';
          setVm((p) => ({ ...p, pending: null, recovery: conflicted ? {} : null,
            notice: conflicted ? { key: 'settings.conflict' } : { key: 'settings.saveFailedDetail', message: result.error.message } }));
          return;
        }
        const written = result.ok && typeof result.value?.revision === 'string' ? result.value.revision : undefined;
        const check = { candidates, revision, written };
        const current = await readAfterSave(check, signal);
        if (signal.aborted) return;
        request.current = null;
        const confirmed = current.ok && confirmsSave(current.value, check);
        const mismatch = current.ok && (written !== undefined || current.value.revision !== revision);
        setVm((p) => confirmed ? ready(current.value, { key: 'settings.saved' })
          : { ...p, pending: null, recovery: { check }, notice: { key: mismatch ? 'settings.conflict' : 'settings.unverified' } });
      };

      return h('section', { className: 'dshps-page', 'aria-label': t('settings.queue') },
        h('h3', { className: 'dshps-heading' }, t('settings.queue')),
        h('p', { className: 'dshps-muted' }, t('settings.intro')),
        officialDefault ? h('p', { className: 'dshps-notice', role: 'status' },
          t(hasActiveCandidate ? 'settings.defaultModelPrecedence' : 'settings.defaultModelFallback', { route: routeKey(officialDefault) })) : null,
        settings.editable ? null : h('p', { className: 'dshps-error', role: 'alert' }, settings.reason || t('settings.notEditable')),
        settings.migration ? h(MigrationPreview, { migration: settings.migration, adopted, disabled: locked || dirty, onAdopt: adopt, settings, grants }) : null,
        review ? h('div', { role: 'status', className: 'dshps-section' },
          h('h4', { className: 'dshps-heading' }, t('settings.latest')),
          h(CandidateSnapshot, { candidates: settings.config.candidates, settings, grants }),
          h('p', { className: 'dshps-muted' }, t('settings.review'))) : null,
        h('div', { className: 'dshps-section' },
          draft.length === 0 ? h('p', { className: 'dshps-muted' }, t(officialDefault ? 'settings.noRoutesWithDefault' : 'settings.noRoutes')) : h('ol', { className: 'dshps-list', role: 'list' },
            draft.map((route, index) => h(CandidateRow, { key: candidateKey(route), route, index, count: draft.length,
              settings, grants, disabled: locked, onEffort: setEffort, onMove: move, onRemove: remove }))),
          h('p', { className: 'dshps-muted', role: 'status' }, settings.allowlist?.enabled
            ? t('settings.remaining', { total: grants.size, count: addOptions.size }) + ' ' + t('settings.authorizationHelp')
            : t(settings.allowlist == null ? 'settings.checkAccess' : 'settings.enableSelection')),
          h('div', { className: 'dshps-add' },
            h('select', { className: 'dshps-select', 'aria-label': t('settings.addModel'), value: addition ? addPick : '',
              disabled: locked || addOptions.size === 0, onChange: (e) => setAddPick(e.target.value) },
              h('option', { value: '' }, t(!settings.allowlist?.enabled ? 'settings.addUnavailable' : addOptions.size ? 'settings.addPlaceholder' : 'settings.noMoreModels')),
              [...addOptions].map(([key, route]) => {
                const registration = registrationStatus(settings.catalog, route);
                const usage = existing.has(key) ? 'settings.manualAfterRemoval' : 'settings.manualOnly';
                return h('option', { key, value: key }, routeKey(route) + ' · ' + t(registration ?? usage));
              })),
            h(SettingsButton, { label: t('settings.add'), disabled: locked || !addition, onClick: add }))),
        revokedAddition && settings.allowlist?.enabled ? h('p', { className: 'dshps-error', role: 'alert' }, t('settings.additionRevoked')) : null,
        h('div', { className: 'dshps-actions' },
          h(SettingsButton, { primary: true, disabled: locked || !dirty || revokedAddition, onClick: save, label: t(pending === 'save' ? 'settings.saving' : 'settings.save') }),
          h(SettingsButton, { disabled: pending !== null || recovery !== null || !dirty, onClick: discard, label: t('settings.revert') }),
          h(SettingsButton, { disabled: pending !== null, onClick: () => load(), label: t(pending === 'read' ? 'settings.reloading' : 'settings.reload') }),
          notice ? h('span', { role: notice.key === 'settings.saved' ? 'status' : 'alert', className: notice.key === 'settings.saved' ? 'dshps-ok' : 'dshps-error' },
            t(notice.key, notice)) : null),
        h('p', { className: 'dshps-muted' }, t('settings.where')));
    }

    // ---- src/client/90-apply.js ----

    // ------------------------------------------------------------------
    // Assembly: dictionaries, styles, and the official Subagent detail section
    // ------------------------------------------------------------------

    function registerDictionaries(locale) {
      try {
        return locale.register(NS, DICT);
      } catch {
        const disposers = [];
        for (const id of Object.keys(DICT)) {
          try { disposers.push(locale.register(NS, id, DICT[id])); } catch (error) { logError('dictionary ' + id, error); }
        }
        return () => { for (const dispose of disposers) dispose(); };
      }
    }

    function installStyles() {
      const style = document.createElement('style');
      style.setAttribute('data-plugin', PLUGIN_ID);
      style.textContent = CSS_PARTS.join('\n');
      document.head.appendChild(style);
      return () => { style.remove(); };
    }

    function PrioritySection({ subject, usePriorityGrants }) {
      if (subject?.kind !== 'item' || subject.id !== 'subagent') return null;
      return h(PrioritySettings, { usePriorityGrants });
    }

    function apply(ctx) {
      ctx.effect(() => registerDictionaries(ctx.locale), 'priority-subagent: dictionaries');
      ctx.effect(() => {
        try { HOST.translate = ctx.locale.bind(NS); } catch (error) { logError('locale.bind', error); }
        localeVersion.set((value) => value + 1);
        return () => { HOST.translate = null; };
      }, 'priority-subagent: translator');
      ctx.on('locale/change', () => localeVersion.set((value) => value + 1));
      ctx.effect(() => installStyles(), 'priority-subagent: styles');
      const grants = ctx.configForms.get('subagent-model-selection-settings');
      ctx.slots.inject('plugins.detail.section', () => ctx.slots.register({
        name: 'plugins.detail.section',
        id: 'priority-subagent',
        order: 12,
        locale: NS,
        inject: () => ({ hooks: { priorityGrants: grants } }),
      }, PrioritySection));
    }

    // ---- src/client/99-footer.js ----

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply,
    };
  },
});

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

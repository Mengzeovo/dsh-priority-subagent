# Changelog

All notable changes to `dsh-priority-subagent` are documented in this file.

## [1.1.0] - 2026-12-15

### Added
- Full **DeepSeek Harness `>=0.3.0-rc.2 <0.4.0`** (`ptc` preset) support via `isSupportedHostVersion` and live `ctx.subagentModelSelection` (`allowedRoutes()` / `defaultRoute()`), removing dependency on the retired `sessionProjections` service.
- Native **`continuable: true`** support for `subagent-spawn-in-process`: performs candidate selection, preflight, and automatic failover directly inside `startActivation()`, eliminating `Missing model preflight` failures while preserving DSH 0.3 `send_message` continuable tool guidance.
- **Official `defaultModel` Tier-2 fallback**: when no explicit route is given, the ranked automatic queue runs first; if the queue is empty, disabled, lacks authorized candidates, or all candidates fail preflight, delegation falls back to the official `defaultModel` (with model-default effort) before failing closed (never silently inheriting the parent model).
- Live `subagents.maxActiveSubagents` getter forwarding and idempotent tool description patching.
- Inline UI status banner explaining precedence/fallback whenever an official `defaultModel` is configured above the queue.
- Updated offline companion bundle generator (`scripts/preview.mjs`) using DSH 0.3 `parseEntryYaml` / `stringifyEntryYaml`, `overlayPaths`, and `buildCompanionManifest`, preserving all `!!js` expressions and 0.3 PTC upgrades verbatim while tolerating unrelated skipped bundles.
- DSH 0.3 regression test suites and real DSH 0.3 Desktop host integration verification (`integration/verify-host.mjs`).

## [1.0.0] - 2026-12-15

### Added
- Initial release for DeepSeek Harness Desktop `0.2.2-rc.5` (`ptc` preset).
- Inline **Automatic Candidate Queue** settings section mounted below the official **Plugins -> Subagent** form via `plugins.detail.section` (`item/subagent`).
- Scoped delegation adapter (`./delegation`), revision-checked settings API, offline preflight/staging/drift verification CLI, and DSH bundle display metadata (`icon.svg`, `locale/en.json`, `locale/zh.json`).

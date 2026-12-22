# dsh-priority-subagent

English | [中文](README.zh.md)

Ranked automatic model queue and per-route reasoning effort preferences for **DeepSeek Harness (DSH) 0.3** PTC subagent delegation — integrated directly below the official **Plugins -> Subagent** settings form, with seamless fallback to the official `defaultModel`.

- **Target runtime:** DeepSeek Harness `>=0.3.0-rc.2 <0.4.0` (`ptc` preset)
- **Node.js:** `>=22.12`
- **Install format:** Prebuilt plain ESM JavaScript (`dsh.bundle` + `dsh.client`, no build step or `allowBuilds` required for `github:` installation)

---

## Preview

| Desktop (Light) | Mobile / Narrow (Dark) |
| --- | --- |
| ![Subagent settings with Automatic Candidate Queue (Desktop)](docs/subagent-settings-desktop.png) | ![Subagent settings with Automatic Candidate Queue (Mobile Dark)](docs/subagent-settings-mobile-dark.png) |

*(UI layout preview captured with isolated fixture models on the real DSH Web shell, plugin manager, and official Subagent form.)*

---

## Features & Routing Precedence

### 1. Native Subagent Settings Integration
- Mounts via DSH's native `plugins.detail.section` slot strictly inside `item/subagent`, directly below the official **Execution Limits**, **Default Model (`defaultModel`)**, and **Model Selection** sections (no separate redundant plugin card).
- **Clean separation of responsibilities:**
  - The official form owns `enabled`, `allowedModels` (authorization), and `defaultModel` (official fallback).
  - **Automatic Candidate Queue** owns ordered `candidates: [{ provider, model, effort? }]` (routing preferences).
- When an official `defaultModel` is also set above, an inline status notice clarifies whether the ranked queue currently takes precedence or falls back to that default model.
- Saving official model grants refreshes the addable route picker in place while preserving unsaved candidate order, reasoning effort edits, and optimistic-lock revisions.
- Removing a candidate from the queue never revokes its official authorization; adding a candidate never expands authorization.

### 2. Routing Precedence & DSH 0.3 Runtime Compatibility (`ptc` Preset)
1. **Explicit route (`provider` + `model`, optional `reasoning_effort`):**
   - Verifies live `ctx.subagentModelSelection.allowedRoutes()`; unauthorized routes are rejected.
   - Reasoning effort resolves as: explicit argument -> candidate queue preference -> model default.
   - Explicit routes are preflighted only and **never** fail over to another model.
2. **Omitted route (`provider`, `model`, and `reasoning_effort` omitted or empty `""`):**
   - **Tier 1 — Automatic Candidate Queue:** When official model selection is enabled, evaluates authorized candidates in queue order through `llm.resolveCallConfig`, failing over only on `NO_ADAPTER`, `UNKNOWN_MODEL`, or `UNSUPPORTED_REASONING_EFFORT`. Preflight validates host configuration metadata only — it does not prove remote quota availability or perform request-level retries.
   - **Tier 2 — Official `defaultModel` fallback:** If the queue is empty, model selection is disabled, no authorized candidates are queued, or all candidates fail preflight, falls back to `ctx.subagentModelSelection.defaultRoute()` (with model-default effort) when configured.
   - **Tier 3 — Fail-closed:** If neither yields a valid route, delegation fails instead of silently inheriting the parent session's model.
3. **Native DSH 0.3 integration:**
   - Reads live `ctx.subagentModelSelection` (`allowedRoutes()` / `defaultRoute()`), with no dependency on the retired `sessionProjections` service.
   - Full `continuable: true` support for `subagent-spawn-in-process`: runs selection, preflight, and failover directly inside `startActivation()`, preserving 0.3 `send_message` continuable tool guidance.
   - Forwards live `ctx.subagents.maxActiveSubagents` getter and keeps `subagent_fork`, non-PTC presets, and direct `startActivation` callers on their native paths.

### 3. Safe Version-Scoped PTC Companion Bundle
- Installing `dsh-priority-subagent` alone mounts only the host settings API and browser UI section; it **never** mutates `preset-ptc` automatically.
- Because Cordis patches replace an entry's whole `config` rather than deep-merging nested preset rows, `scripts/preview.mjs` inspects the active profile read-only using DSH 0.3 `parseEntryYaml` / `stringifyEntryYaml` and stages a separate machine-local companion bundle (`@local/dsh-priority-subagent-ptc`) scoped to `engines.dsh: ">=0.3.0-rc.2 <0.4.0"`, preserving all `!!js` expressions and 0.3 PTC upgrades verbatim with SHA-256 fingerprints.
- Before upgrading to a new DSH minor/major line (e.g. `0.4.x`), withdraw the companion bundle; incompatible DSH versions also skip the version-scoped companion layer automatically.

---

## Installation

### Step 1: Install the settings & routing package

Install directly from GitHub (no `prepare` script or `allowBuilds` needed):

```sh
dsh plugin --profile desktop add github:Mengzeovo/dsh-priority-subagent#v1.1.0
```

*(Replace `desktop` with your target profile name, or omit `#v1.1.0` to track `main`. Pinned tags or commit SHAs are recommended.)*

After reloading/restarting your profile:
1. Open **Plugins -> Subagent** in DSH.
2. Enable **Model Selection**, check the models you want to authorize (and optionally set an official default model), then click the official **Save**.
3. In the **Automatic Candidate Queue** section below, add authorized models, set their order and reasoning effort, and click **Save queue**.

### Step 2: Preview, stage, and verify the local PTC companion bundle

To route ordinary `subagent` calls through the queue, run the **read-only** preflight first from the installed package directory (pass any extra launch `--patch` overlay paths after `<DSH_HOME>` in exact launch order):

```powershell
$install = '<DSH_DESKTOP_INSTALL_DIR>' # e.g. C:/Program Files/DeepSeek Harness
$env:ELECTRON_RUN_AS_NODE = '1'
$exe = "$install/DeepSeek Harness.exe"
$preview = @('--expose-internals', './scripts/preview.mjs', $install, "$HOME/.dsh/profiles/desktop", "$HOME/.dsh")
& $exe @preview | Out-String
```

Review the JSON summary, then stage the machine-local companion bundle into a **new directory outside DSH, your profile, and `$DSH_HOME`**:

```powershell
& $exe @preview --stage '<NEW_LOCAL_STAGE_DIR>' | Out-String
```

This creates a private local bundle (`@local/dsh-priority-subagent-ptc`) containing only `package.json` and the derived `cordis.patch.yml` (do not share this local bundle — it embeds your profile's composed PTC preset).

Before activating or after any preset change, re-verify the staged bundle against the current profile base:

```powershell
& $exe @preview --verify '<NEW_LOCAL_STAGE_DIR>' | Out-String
```

Activation rules:
- Add `@local/dsh-priority-subagent-ptc` as the **last** bundle in `dsh.profile.bundles` (before profile, home, and CLI launch overlays). Do not paste raw preset YAML into your profile `cordis.patch.yml`.
- Do not add a version compatibility exemption for `@local/dsh-priority-subagent-ptc`.
- Perform activation or rollback only when no subagent delegations are active.
- To roll back to stock DSH behavior, remove `@local/dsh-priority-subagent-ptc` from the profile bundle list.

---

## Repository Layout

```text
dsh-priority-subagent/
├── package.json            # DSH bundle + web client manifest & display metadata
├── cordis.patch.yml        # Host settings plugin row
├── index.js                # Host settings service & HTTP routes (/api/priority-subagent/*)
├── delegation.js           # Scoped DSH 0.3 PTC subagent adapter entry (./delegation)
├── client.js               # Prebuilt browser module (generated from src/client/*.js)
├── icon.svg                # Self-contained DSH plugin manager / market icon
├── locale/
│   ├── en.json             # English display metadata
│   └── zh.json             # Chinese display metadata
├── lib/
│   ├── catalog.js          # Model catalog & exact ID lookup classification
│   ├── config.js           # Candidate schema, validation, & 0.x migration preview
│   ├── plugin.js           # Scoped DSH 0.3 dependency view & sanitized diagnostics
│   ├── policy.js           # Live subagentModelSelection reader (allowedRoutes / defaultRoute)
│   ├── preset.js           # DSH 0.3 version range check, PTC derivation, & companion manifest
│   ├── selection.js        # Ranked queue, official defaultModel fallback, & preflight resolver
│   └── settings.js         # Revision-checked settings persistence
├── src/client/             # Modular browser client parts assembled by build-client.mjs
├── scripts/
│   ├── build-client.mjs    # Assemble & verify client.js
│   ├── preview.mjs         # Offline preflight, staging, and drift verifier (DSH 0.3 YAML)
│   └── check-host.ps1      # Windows Desktop DSH 0.3 host verification runner
├── test/                   # Unit, DSH 0.3 routing, & manifest contract tests (node --test)
└── integration/            # Disposable real DSH 0.3 host verification script
```

---

## Development & Verification

### Unit & Manifest Contract Tests (Cross-Platform)

```sh
npm run build     # Reassemble client.js after editing src/client/*.js
npm test          # Check client.js freshness + run all node:test suites
npm pack --dry-run
```

### Real DSH 0.3 Desktop Host Verification (Windows)

Requires DeepSeek Harness Desktop `>=0.3.0-rc.2 <0.4.0` and Node `>=22.12`:

```powershell
$env:DSH_INSTALL_DIR = '<DSH_DESKTOP_INSTALL_DIR>'
powershell -ExecutionPolicy Bypass -File ./scripts/check-host.ps1
```

This runs against a disposable temporary profile and real shipped DSH 0.3 modules (`dsh-app-boot`, `cordis-plugin-include`, `dsh-tool-subagent`, and the real `ptc.patch.yml`) without touching your active profile or calling any remote models.

---

## License

[MITNC-1.0 (MIT + No Claude)](LICENSE). MIT-style rights for everyone except Anthropic, PBC and its affiliates and other Excluded Parties, who receive no license of any kind. This is a source-available license, not an OSI-approved open-source license.

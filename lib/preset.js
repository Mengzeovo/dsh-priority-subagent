import { parseAuthorization, parseDefaultRoute, ALLOWLIST_ENTRY_ID } from './policy.js';
import { normalizeCandidates, previewMigration } from './config.js';

export const PLUGIN_PACKAGE = 'dsh-priority-subagent';
export const SUPPORTED_HOST = '>=0.3.0-rc.2 <0.4.0';

const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const NUMERIC_ID_RE = /^(0|[1-9]\d*)$/;
const MIN_PRERELEASE = ['rc', '2'];

function comparePrerelease(left, right) {
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i++) {
    if (i >= left.length) return -1;
    if (i >= right.length) return 1;
    const a = left[i];
    const b = right[i];
    if (a === b) continue;
    const aNum = NUMERIC_ID_RE.test(a);
    const bNum = NUMERIC_ID_RE.test(b);
    if (aNum && bNum) return Number(a) - Number(b);
    if (aNum !== bNum) return aNum ? -1 : 1;
    return a < b ? -1 : 1;
  }
  return 0;
}

/**
 * Verify that a host runtime version satisfies >=0.3.0-rc.2 <0.4.0 (including 0.3.0 GA and 0.3.x).
 * Rejects 0.2.x, 0.3.0-alpha/beta/rc.1, 0.4.0-alpha.1, 0.4.0+, and malformed strings.
 * @param {unknown} version - runtime semantic version string.
 * @returns {boolean}
 */
export function isSupportedHostVersion(version) {
  if (typeof version !== 'string') return false;
  const match = SEMVER_RE.exec(version.trim());
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const prerelease = match[4] ? match[4].split('.') : null;
  if (major !== 0 || minor !== 3) return false;
  if (patch > 0) return true;
  if (prerelease === null) return true;
  return comparePrerelease(prerelease, MIN_PRERELEASE) >= 0;
}

export function previewSettings(rows, packageName = PLUGIN_PACKAGE) {
  const plugins = rows.filter((row) => row.id === 'priority-subagent');
  const entries = rows.filter((row) => row.id === ALLOWLIST_ENTRY_ID);
  if (
    plugins.length !== 1 ||
    plugins[0].name !== packageName ||
    plugins[0].disabled ||
    entries.length !== 1
  )
    throw new Error('Expected single router and authorization rows');
  const { enabled, routes: allowedModels } = parseAuthorization(entries[0]);
  const defaultModel = parseDefaultRoute(entries[0]);
  if (!enabled && !defaultModel) throw new Error('Enable subagent model authorization before installing');
  const raw = plugins[0].config ?? {};
  const hasCandidates = Object.hasOwn(raw, 'candidates');
  if (!enabled && !hasCandidates) {
    throw new Error('Enable subagent model authorization before migrating legacy routing preferences');
  }
  const preview = hasCandidates
    ? { candidates: raw.candidates, warnings: [] }
    : previewMigration(raw, allowedModels);
  return {
    grants: enabled ? allowedModels.length : 0,
    candidates: normalizeCandidates(preview.candidates),
    warnings: preview.warnings.map((w) => w.code),
    ...(defaultModel ? { defaultModel } : {}),
  };
}

export function stockSpawn(config) {
  return (
    config?.provider === 'spawn' &&
    config.toolName === 'subagent' &&
    config.modelSelection === true &&
    config.modelDiscovery === true &&
    !config.agentOptions &&
    !config.agentPreset &&
    !config.allowedAgentPresets &&
    config.maxDepth === undefined
  );
}

const PACKAGE_ID = /^(?:@[a-z0-9_.-]+[/])?[a-z0-9_-][a-z0-9_.-]*(?:[/][a-z0-9_-][a-z0-9_.-]*)*$/;

/** Transform a detached, effective DSH 0.3 PTC declaration; never edit the running tree. */
export function derivePreset(
  current,
  moduleName = PLUGIN_PACKAGE + '/delegation',
  pluginPackage = PLUGIN_PACKAGE,
) {
  const next = structuredClone(current);
  const groups = next?.config?.plugins?.filter((row) => row.id === 'delegation');
  if (
    next?.id !== 'preset-ptc' ||
    next.name !== '@deepseek-ai/dsh-agent-preset' ||
    next.config?.id !== 'ptc' ||
    groups?.length !== 1 ||
    groups[0].group !== true ||
    groups[0].name !== 'cordis:group' ||
    groups[0].disabled ||
    !Array.isArray(groups[0].config)
  ) {
    throw new Error('Expected one PTC delegation group');
  }
  const rows = groups[0].config.filter((row) => row.id === 'tool-subagent');
  const row = rows[0];
  const config = row?.config;
  if (
    rows.length !== 1 ||
    row.disabled ||
    row.name !== '@deepseek-ai/dsh-tool-subagent' ||
    !stockSpawn(config) ||
    Object.keys(config).length !== 4
  ) {
    throw new Error('Unsupported PTC spawn configuration; not applying the overlay');
  }
  // The PTC profile only needs stock package ids. Unknown paths, aliases with
  // implicit spawn ownership and noncanonical group carriers are not safe to
  // evaluate during a read-only preview. Do not load them to guess ownership.
  const reserved = new Set(['subagent', 'list_subagent_models']);
  function check(entries) {
    for (const entry of entries) {
      if (entry === row || entry.disabled === true) continue;
      // Cordis recognizes its named group even without the group flag. Do not
      // read dynamic includes or execute foreign code to infer tool ownership.
      if (entry.name === 'cordis:group' || entry.name === '@deepseek-ai/cordis-plugin-group') {
        if (!Array.isArray(entry.config)) throw new Error('Ambiguous nested PTC group');
        check(entry.config);
        continue;
      }
      const isNative = entry.name === '@deepseek-ai/dsh-tool-subagent';
      const tool = entry.config?.toolName ?? (isNative ? 'subagent' : undefined);
      if (
        entry.group ||
        entry.id === row.id ||
        entry.name === moduleName ||
        entry.name === pluginPackage ||
        entry.name === '@deepseek-ai/cordis-plugin-include' ||
        entry.config?.modelDiscovery ||
        typeof entry.name !== 'string' ||
        !PACKAGE_ID.test(entry.name) ||
        entry.name.startsWith('@deepseek-ai/dsh-tool-subagent/') ||
        (entry.config?.provider !== undefined && !tool) ||
        (tool !== undefined && (typeof tool !== 'string' || reserved.has(tool)))
      ) {
        throw new Error('Ambiguous PTC delegation or discovery owner');
      }
      if (tool) reserved.add(tool);
    }
  }
  check(next.config.plugins);
  row.name = moduleName;
  return next;
}

/** A Cordis patch overrides config as a whole, not the nested tool id. */
export function prepareOverride(rows, version, moduleName, pluginPackage) {
  if (!isSupportedHostVersion(version)) throw new Error('Unsupported DSH version: ' + version);
  const matches = rows.filter((row) => row.id === 'preset-ptc');
  if (matches.length !== 1 || matches[0].disabled) throw new Error('Expected one active PTC preset');
  const { id, name, config } = derivePreset(matches[0], moduleName, pluginPackage);
  return { id, name, config };
}

/** Build the companion PTC bundle manifest with deterministic fingerprint metadata. */
export function buildCompanionManifest({
  packageName = '@local/dsh-priority-subagent-ptc',
  version,
  patchName = 'cordis.patch.yml',
  sourceSha256,
  overlaySha256,
}) {
  return {
    name: packageName,
    version,
    private: true,
    engines: { dsh: SUPPORTED_HOST },
    dsh: { bundle: { patch: patchName } },
    routing: { sourceSha256, overlaySha256 },
  };
}

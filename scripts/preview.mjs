// Offline preflight for DSH 0.3.x. Only an explicitly requested, *new* review
// artifact or staged companion bundle may be written. Never initialize a user
// profile or load the selected plugins here.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { join, resolve, dirname, basename, relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync, mkdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { buildCompanionManifest, prepareOverride, previewSettings } from '../lib/preset.js';

const pluginPkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const pluginName = pluginPkg.name;
const pluginVersion = pluginPkg.version;

const CORE_BUNDLES = new Set([
  '@deepseek-ai/dsh-base',
  '@deepseek-ai/dsh-web-app',
  '@deepseek-ai/dsh-desktop-host',
  pluginName,
]);

const [installation, profileDir, homeDir, ...args] = process.argv.slice(2);
if (!installation || !profileDir || !homeDir) throw new Error('Expected install, profile and DSH home paths');
const position = args.findIndex((s) => s.startsWith('--'));
const [action, output, ...unknown] = position < 0 ? [] : args.splice(position);
if (action && (!['--stage', '--verify'].includes(action) || !output || unknown.length))
  throw new Error('Expected [overlay files...] [--stage new-directory | --verify existing-directory]');

function resolveHostDir(installPath) {
  const candidates = [
    resolve(installPath, 'resources/app.asar/dsh'),
    resolve(installPath, 'Contents/Resources/app.asar/dsh'),
    resolve(installPath),
  ];
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'package.json'))) return candidate;
  }
  return candidates[0];
}

const host = resolveHostDir(installation);
const anchor = join(host, 'package.json');
const require = createRequire(anchor);
const load = (name) => {
  try {
    return import(pathToFileURL(require.resolve('@deepseek-ai/' + name)).href);
  } catch {
    return import(pathToFileURL(join(host, 'node_modules/@deepseek-ai', name, 'lib/index.js')).href);
  }
};
const app = await load('dsh-app-boot');
const { parseEntryYaml, stringifyEntryYaml } = await load('cordis-plugin-include');
if (typeof parseEntryYaml !== 'function' || typeof stringifyEntryYaml !== 'function') {
  throw new Error('Expected DSH 0.3 cordis-plugin-include exports parseEntryYaml and stringifyEntryYaml');
}

const profile = resolve(profileDir);
const version = app.getDshRuntimeVersion();
const packageName = '@local/dsh-priority-subagent-ptc';
const patchName = 'cordis.patch.yml';
const digest = (value) => createHash('sha256').update(value).digest('hex');

const bundles = app.readProfileManifest('dsh', profile).dsh.profile.bundles;
const active = bundles.indexOf(packageName);
if (
  active >= 0 &&
  (active !== bundles.lastIndexOf(packageName) || active !== bundles.length - 1 || action === '--stage')
) {
  throw new Error('Remove the old PTC routing bundle before changing profile composition');
}
const exemptions = app.readProfileVersionExemptions(profile);
if (Object.keys(exemptions).some((key) => key.startsWith(packageName + '@')))
  throw new Error('Routing bundle must not have a compatibility exemption');

// loadProfileDirectory may rewrite manifests. Mirror its layer admission without
// mutating profile files: core bundles must be valid and compatible; unrelated
// incompatible or platform-skipped bundles are skipped and reported just as
// DSH 0.3 loadProfileDirectory skips them at runtime.
const layers = [];
const skippedBundles = [];
for (const name of bundles) {
  if (name === packageName) continue;
  try {
    const dir = app.resolveBundleDir('dsh', name, anchor, profile);
    const pkg = app.readProfileManifest('dsh', dir);
    const bundle = pkg.dsh?.bundle;
    if (bundle === undefined) throw new Error('Bundle declares no dsh.bundle: ' + name);
    app.assertBundlePlatform(bundle.platforms, process.platform);
    const issue = app.evaluatePluginCompatibility(pkg, exemptions);
    if (issue && !issue.exempted) throw new Error('Review incompatible bundle before proceeding: ' + name);
    const patchPaths = app.bundlePatchPaths(dir, bundle);
    const patches = patchPaths.flatMap((path) => app.loadOverlayPatches('dsh', path));
    layers.push({ packageName: name, packageDir: dir, patchPaths, patches });
  } catch (error) {
    if (CORE_BUNDLES.has(name)) throw error;
    skippedBundles.push({ packageName: name, reason: error instanceof Error ? error.message : String(error) });
  }
}

const context = {
  name: basename(profile),
  dir: profile,
  home: resolve(homeDir),
  cwd: process.cwd(),
  installAnchor: anchor,
  patchPath: join(profile, patchName),
  startedBundles: bundles,
  overlayPaths: args.map((path) => resolve(path)),
  telemetryDisabledEnv: process.env.DSH_TELEMETRY_DISABLED,
};
const patches = app.readProfilePatches('dsh', context, {
  name: context.name,
  dir: profile,
  layers,
  patchPath: context.patchPath,
  patches: undefined,
  skippedBundles,
});
const split = layers.reduce((total, layer) => total + layer.patches.length, 0);
// The companion is the last bundle, before the profile, home and launch layers.
const compose = (additions = []) => app.composeEntries([patches.slice(0, split), additions, patches.slice(split)]);
const rows = compose();
const override = prepareOverride(rows, version, pluginName + '/delegation', pluginName);
const rendered = stringifyEntryYaml([override], { lineWidth: -1 });
const actual = compose(parseEntryYaml(rendered));
const expected = rows.map((r) => (r.id === override.id ? { ...r, config: override.config } : r));
if (!isDeepStrictEqual(actual, expected))
  throw new Error('PTC override shadowed or changed by a later layer; do not install');
const preview = previewSettings(rows, pluginName);
const fingerprint = {
  sourceSha256: digest(JSON.stringify(rows.find((r) => r.id === override.id))),
  overlaySha256: digest(rendered),
};
const manifest = buildCompanionManifest({
  packageName,
  version: pluginVersion,
  patchName,
  ...fingerprint,
});

function verify(dir) {
  const stored = app.readProfileManifest('dsh', dir);
  if (
    !isDeepStrictEqual(stored, manifest) ||
    digest(readFileSync(join(dir, patchName))) !== fingerprint.overlaySha256
  ) {
    throw new Error(
      'Routing bundle drift: withdraw it before changing the preset and regenerate from the current base',
    );
  }
}

function destination(name) {
  const path = resolve(name);
  const dir = realpathSync(dirname(path));
  for (const root of [homeDir, profileDir, installation]) {
    const rel = relative(realpathSync(root), dir);
    if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))
      throw new Error('Choose a fresh location outside DSH and its profiles');
  }
  return join(dir, basename(path));
}

if (active >= 0) verify(app.resolveBundleDir('dsh', packageName, anchor, profile));
if (action === '--verify') verify(resolve(output));
if (action === '--stage') {
  const dir = destination(output);
  mkdirSync(dir, { mode: 0o700 });
  writeFileSync(join(dir, patchName), rendered, { flag: 'wx', mode: 0o600 });
  // Publish the manifest last. Never append raw preset config into a profile.
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  verify(dir);
}

const summary = {
  host: version,
  profile: 'ptc',
  method: action?.slice(2) ?? 'preview-only',
  bundle: packageName,
  active: active >= 0,
  ...fingerprint,
  changed: 'delegation/tool-subagent',
  roundTrip: true,
  skippedBundles: skippedBundles.map((b) => b.packageName),
  ...preview,
};
if (process.env.ROUTING_PREVIEW_OUTPUT) {
  const path = destination(process.env.ROUTING_PREVIEW_OUTPUT);
  if (!basename(path).endsWith('.review.txt')) throw new Error('Expected .review.txt');
  writeFileSync(path, JSON.stringify(summary, null, 2), { flag: 'wx', mode: 0o600 });
}
console.log(JSON.stringify(summary));

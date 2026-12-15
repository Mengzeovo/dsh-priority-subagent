/** DSH 0.3 preset entry. Native registration owns the schemas, guidance and provider lifecycle. */
import * as native from '@deepseek-ai/dsh-tool-subagent';
import { getDshRuntimeVersion } from '@deepseek-ai/dsh-app-boot';
import { isSupportedHostVersion, stockSpawn } from './lib/preset.js';
import { createRoutingContext } from './lib/plugin.js';

export const name = 'ranked-spawn';
export const inject = [...native.inject, 'configEditor'];
export const Config = native.Config;

export async function apply(ctx, config) {
  const version = getDshRuntimeVersion();
  if (!isSupportedHostVersion(version) || !stockSpawn(config)) {
    throw new Error('Ranked delegation requires the supported stock DSH 0.3 PTC spawn configuration');
  }
  await native.apply(createRoutingContext(ctx), config);
}

/** Host settings only. The PTC preset owns both model-facing registrations. */
import Schema from '@deepseek-ai/schemastery';
import { buildConfigSchema, normalizeConfig } from './lib/config.js';
import { createSettingsRoutes, createSettingsService } from './lib/settings.js';

export const name = 'priority-subagent';
export const inject = ['connection', 'configEditor'];
export const Config = buildConfigSchema(Schema);

export function apply(ctx, config) {
  normalizeConfig(config);
  const settings = createSettingsService({
    getService: (name) => ctx.get(name),
    getConfig: () => config,
    getEntry: () => ctx.fiber.entry,
    logger: ctx.logger,
  });
  for (const route of createSettingsRoutes({ settings })) {
    ctx.effect(() => ctx.connection.fetch.register(route), 'priority-subagent: ' + route.path);
  }
}

import { registry, registerOptionalPlugins } from './registry.js'; // clean: dependency-cycle

export const metricsPlugin = { name: 'metrics', order: 99 };

export function pluginCount(): number {
  return registry.size;
}

void (async () => {
  await Promise.resolve();
  registerOptionalPlugins();
})();

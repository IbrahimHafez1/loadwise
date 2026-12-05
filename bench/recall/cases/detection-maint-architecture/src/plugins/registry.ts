import { auditPlugin, type Plugin } from './audit-plugin.js';
import { metricsPlugin } from './metrics-plugin.js'; // clean: dependency-cycle

export const registry = new Map<string, Plugin>();

try {
  registry.set(auditPlugin.name, auditPlugin);
} catch (error) {
  console.error('Plugin registration failed', error);
}

export function registerOptionalPlugins(): void {
  try {
    registry.set(metricsPlugin.name, metricsPlugin);
  } catch {
    // Metrics stay optional.
  }
}

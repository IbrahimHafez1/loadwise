import * as nodeModule from 'node:module';

export async function registerTestHooks(specifier: string, parentURL: string): Promise<void> {
  if (typeof nodeModule.registerHooks === 'function') {
    const hooks: nodeModule.RegisterHooksOptions = await import(new URL(specifier, parentURL).href);
    nodeModule.registerHooks(hooks);
  } else {
    // Node 22.13 and 22.14 load customization hooks in a worker.
    nodeModule.register(specifier, parentURL);
  }
}

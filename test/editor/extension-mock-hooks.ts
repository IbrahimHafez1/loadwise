import type { LoadHookSync, ResolveHookSync } from 'node:module';

export const resolve: ResolveHookSync = (specifier, context, nextResolve) => {
  if (specifier === 'vscode' || specifier === 'vscode-languageclient/node') {
    return { shortCircuit: true, url: `mock:${specifier}` };
  }
  return nextResolve(specifier, context);
};

export const load: LoadHookSync = (url, context, nextLoad) => {
  if (url === 'mock:vscode') {
    return {
      shortCircuit: true,
      format: 'module',
      source: `
            const state = globalThis[Symbol.for('loadwise.test.vscodeMockState')];
            export const workspace = {
              get isTrusted() { return state.isTrusted; },
              get workspaceFolders() { return state.workspaceFolders; },
              onDidChangeWorkspaceFolders(fn) { state.folderListeners.push(fn); return { dispose() {} }; },
              onDidGrantWorkspaceTrust(fn) { state.trustListeners.push(fn); return { dispose() {} }; },
            };
            export const commands = {
              registerCommand(name, handler) {
                state.commands.set(name, handler);
                return { dispose() { state.commands.delete(name); } };
              },
            };
          `,
    };
  }
  if (url === 'mock:vscode-languageclient/node') {
    return {
      shortCircuit: true,
      format: 'module',
      source: `
            const state = globalThis[Symbol.for('loadwise.test.vscodeMockState')];
            export default {
              TransportKind: { stdio: 1 },
              LanguageClient: class {
                start() { state.startCalls += 1; return state.nextStart(); }
                stop() { state.stopCalls += 1; return Promise.resolve(); }
                sendRequest(method, params) { state.requests.push({ method, params }); return Promise.resolve(); }
              },
            };
          `,
    };
  }
  return nextLoad(url, context);
};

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
            import { posix } from 'node:path';
            const state = globalThis[Symbol.for('loadwise.test.vscodeMockState')];
            function editorEvent(listener) {
              const subscription = { dispose() { state.editorSubscriptions.delete(subscription); } };
              state.editorSubscriptions.add(subscription);
              return subscription;
            }
            export class CancellationTokenSource {
              token = { isCancellationRequested: false };
              cancel() { this.token.isCancellationRequested = true; }
              dispose() {}
            }
            export class RelativePattern {
              constructor(folder, glob) { this.folder = folder; this.glob = glob; }
            }
            export const workspace = {
              get isTrusted() { return state.isTrusted; },
              get workspaceFolders() { return state.workspaceFolders; },
              onDidChangeWorkspaceFolders(fn) { state.folderListeners.push(fn); return { dispose() {} }; },
              onDidGrantWorkspaceTrust(fn) { state.trustListeners.push(fn); return { dispose() {} }; },
              onDidChangeConfiguration(fn) { state.configurationListeners.push(fn); return { dispose() {} }; },
              onDidOpenTextDocument(fn) { state.openListeners.push(fn); return { dispose() {} }; },
              onDidChangeTextDocument: editorEvent,
              onDidSaveTextDocument: editorEvent,
              getWorkspaceFolder(uri) {
                return state.workspaceFolders.find(({ uri: base }) => base.scheme === uri.scheme &&
                  (uri.fsPath === base.fsPath || uri.fsPath.startsWith(base.fsPath + '/')));
              },
              getConfiguration() { return { get() { return state.project; } }; },
              async findFiles(pattern, exclude, limit, token) {
                const root = pattern.folder.uri.fsPath;
                state.checkedFolders.push(root);
                await state.beforeFind();
                if (token.isCancellationRequested) return [];
                return (state.filesByFolder.get(root) ?? [])
                  .filter((file) => posix.matchesGlob(file, pattern.glob) && !posix.matchesGlob(file, exclude))
                  .slice(0, limit)
                  .map((file) => ({ scheme: 'file', fsPath: root + '/' + file }));
              },
              createFileSystemWatcher(glob, ignoreCreate, ignoreChange, ignoreDelete) {
                return {
                  onDidCreate(fn) { state.createListeners.push(fn); return { dispose() {} }; },
                  dispose() { state.createListeners = []; },
                };
              },
            };
            export const window = {
              onDidChangeActiveTextEditor: editorEvent,
              onDidChangeTextEditorSelection: editorEvent,
              showWarningMessage(message) { state.warnings.push(message); return Promise.resolve(); },
            };
            export const languages = { onDidChangeDiagnostics: editorEvent };
            export const commands = {
              async executeCommand(...args) { state.editorCommands.push(args); },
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

import * as vscode from 'vscode';
import languageClient from 'vscode-languageclient/node';
import { projectCli } from './project-cli.js';

let client;
let starting;
let deactivated = false;

async function configuration(params, token, next) {
  const settings = await next(params, token);
  return Promise.all(
    params.items.map(async (item, index) => {
      const current = settings[index];
      if (item.section !== 'loadwise' || !item.scopeUri || current?.cli) return current;
      const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.parse(item.scopeUri));
      if (folder?.uri.scheme !== 'file') return current;
      const cli = await projectCli(folder.uri.fsPath);
      return cli ? { ...current, cli } : current;
    }),
  );
}

export function activate(context) {
  deactivated = false;
  function start() {
    if (
      deactivated ||
      client ||
      starting ||
      !vscode.workspace.isTrusted ||
      !vscode.workspace.workspaceFolders?.some((folder) => folder.uri.scheme === 'file')
    )
      return starting;
    const candidate = new languageClient.LanguageClient(
      'loadwise',
      'Loadwise',
      {
        module: context.asAbsolutePath('server/dist/bin/loadwise.js'),
        args: ['lsp'],
        transport: languageClient.TransportKind.stdio,
      },
      {
        documentSelector: [{ scheme: 'file' }],
        middleware: { workspace: { configuration } },
      },
    );
    const promise = Promise.resolve(candidate.start())
      .then(
        async () => {
          if (deactivated) {
            await candidate.stop();
            return;
          }
          client = candidate;
        },
        (error) => {
          client = undefined;
          throw error;
        },
      )
      .finally(() => {
        if (starting === promise) starting = undefined;
      });
    starting = promise;
    return promise;
  }
  const retryStart = () => {
    start()?.catch(() => {});
  };
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(retryStart),
    vscode.workspace.onDidGrantWorkspaceTrust(retryStart),
  );
  // Swallow the initial rejection so the host records a successful activation and still calls deactivate().
  return start()?.catch((error) => {
    console.error('Loadwise language client failed to start', error);
  });
}

export async function deactivate() {
  deactivated = true;
  const active = client;
  client = undefined;
  const pending = starting;
  starting = undefined;
  if (pending) {
    try {
      await pending;
    } catch {
      // Startup failed; nothing to stop.
    }
  }
  await active?.stop();
}

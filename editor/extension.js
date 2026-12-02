import * as vscode from 'vscode';
import languageClient from 'vscode-languageclient/node';
import { projectCli } from './project-cli.js';

let client;
let starting;
let startingCandidate;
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
          // A stop() issued by deactivate() mid-startup can be a no-op, so stop the finished candidate here.
          if (deactivated) {
            await candidate.stop().catch(() => {});
          } else {
            client = candidate;
          }
        },
        async (error) => {
          client = undefined;
          // Stopping disables the default error handler's restart so a failed attempt cannot leave an unowned client running.
          await candidate.stop().catch(() => {});
          throw error;
        },
      )
      .finally(() => {
        if (starting === promise) {
          starting = undefined;
          startingCandidate = undefined;
        }
      });
    starting = promise;
    startingCandidate = candidate;
    return promise;
  }
  const retryStart = () => {
    start()?.catch(() => {});
  };
  const runServerCommand = (command) => async () => {
    try {
      await start();
      if (!client) {
        void vscode.window.showInformationMessage('Open a trusted local workspace to use Loadwise commands.');
        return;
      }
      await client.sendRequest('workspace/executeCommand', { command });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage('Loadwise: ' + message);
    }
  };
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(retryStart),
    vscode.workspace.onDidGrantWorkspaceTrust(retryStart),
    vscode.commands.registerCommand('loadwise.rescanWorkspace', runServerCommand('loadwise.scan')),
    vscode.commands.registerCommand('loadwise.manageDismissed', runServerCommand('loadwise.showDismissed')),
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
  const pending = startingCandidate;
  starting = undefined;
  startingCandidate = undefined;
  // Stop an unsettled startup directly instead of waiting on it, which may never resolve.
  await Promise.all([active?.stop(), pending?.stop().catch(() => {})]);
}

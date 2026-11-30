import * as vscode from 'vscode';
import languageClient from 'vscode-languageclient/node';
import { projectCli } from './project-cli.js';

let client;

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
  function start() {
    if (
      client ||
      !vscode.workspace.isTrusted ||
      !vscode.workspace.workspaceFolders?.some((folder) => folder.uri.scheme === 'file')
    )
      return;
    client = new languageClient.LanguageClient(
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
    return client.start();
  }
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(start),
    vscode.workspace.onDidGrantWorkspaceTrust(start),
  );
  return start();
}

export async function deactivate() {
  await client?.stop();
  client = undefined;
}

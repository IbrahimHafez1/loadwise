function isLoadwiseDiagnostic(diagnostic, line) {
  return diagnostic.source?.startsWith('loadwise ') && diagnostic.range.start.line === line;
}

function lineFix(actions, diagnostics) {
  const titles = new Set(
    diagnostics.flatMap(({ code }) => {
      const rule = typeof code === 'object' && code !== null ? code.value : code;
      return typeof rule === 'string' ? ['Apply fix: ' + rule, 'Review fix: ' + rule] : [];
    }),
  );
  // The editor's executeCodeActionProvider command can omit diagnostics from returned actions.
  const matches = (actions ?? []).filter(
    (action) =>
      !action.disabled && titles.has(action.title) && (action.edit || action.command?.command === 'loadwise.applyFix'),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

export function registerTabFix(vscode, subscriptions, options = {}) {
  const { command = 'loadwise.acceptTabAutofix', enabled = () => true } = options;
  const available = command + '.available';
  const setAvailable = (value) => vscode.commands.executeCommand('setContext', available, value);
  let revision = 0;
  let pendingFix;

  function currentSite() {
    const editor = vscode.window.activeTextEditor;
    const [selection] = editor?.selections ?? [];
    if (!vscode.workspace.isTrusted || !enabled() || !selection?.isEmpty || editor.selections.length !== 1) return;
    const { document } = editor;
    if (
      document.uri.scheme !== 'file' ||
      !vscode.workspace.getConfiguration('loadwise', document.uri).get('tabAutofix', true)
    )
      return;
    return {
      editor,
      selection,
      version: document.version,
      line: selection.active.line,
      column: selection.active.character,
    };
  }

  function stillAt(site) {
    const current = currentSite();
    return (
      current?.editor === site.editor &&
      current.version === site.version &&
      current.line === site.line &&
      current.column === site.column
    );
  }

  async function actionAt(site) {
    const { uri } = site.editor.document;
    const diagnostics = vscode.languages
      .getDiagnostics(uri)
      .filter((diagnostic) => isLoadwiseDiagnostic(diagnostic, site.line));
    if (!diagnostics.length) return;
    const actions = await vscode.commands.executeCommand(
      'vscode.executeCodeActionProvider',
      uri,
      site.selection,
      vscode.CodeActionKind.QuickFix.value,
    );
    const onToken = diagnostics.filter(
      ({ range }) =>
        range.start.character <= site.column && (range.end.line > site.line || range.end.character >= site.column),
    );
    return lineFix(actions, onToken.length ? onToken : diagnostics);
  }

  async function refresh() {
    const request = ++revision;
    pendingFix = undefined;
    await setAvailable(false);
    const site = currentSite();
    if (!site || request !== revision) return;
    const action = await actionAt(site);
    if (!action || request !== revision || !stillAt(site)) return;
    pendingFix = { site, action };
    await setAvailable(true);
  }

  async function accept() {
    const selected = pendingFix;
    if (!selected || !stillAt(selected.site)) return vscode.commands.executeCommand('tab');
    ++revision;
    pendingFix = undefined;
    void setAvailable(false);
    const { action } = selected;
    if (action.edit) {
      if (!(await vscode.workspace.applyEdit(action.edit)) && stillAt(selected.site))
        return vscode.commands.executeCommand('tab');
    } else if (action.command?.command === 'loadwise.applyFix') {
      await vscode.commands.executeCommand(action.command.command, ...(action.command.arguments ?? []));
    }
  }

  const update = () => refresh().catch(() => {});
  subscriptions.push(
    vscode.commands.registerCommand(command, accept),
    vscode.window.onDidChangeActiveTextEditor(update),
    vscode.window.onDidChangeTextEditorSelection(update),
    vscode.workspace.onDidChangeTextDocument(update),
    vscode.workspace.onDidSaveTextDocument(update),
    vscode.workspace.onDidChangeConfiguration(update),
    vscode.languages.onDidChangeDiagnostics(update),
    {
      dispose: () => {
        ++revision;
        pendingFix = undefined;
        void setAvailable(false);
      },
    },
  );
  void update();
}

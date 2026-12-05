import assert from 'node:assert/strict';
import test from 'node:test';
import { registerTabFix } from '../tab-fix.js';

function fixture() {
  const requests = [];
  const handlers = new Map();
  const disposables = [];
  const ready = 'loadwise.acceptTabAutofix.available';
  const context = new Map();
  const disposable = { dispose() {} };
  const position = { line: 4, character: 9 };
  const editor = {
    document: {
      uri: { scheme: 'file' },
      version: 1,
      lineAt: (line) => ({ range: { start: { line, character: 0 }, end: { line, character: 45 } } }),
    },
    selections: [{ isEmpty: true, active: position }],
  };
  const problem = { source: 'loadwise perf', code: { value: 'sample' }, range: { start: position, end: position } };
  const edit = { changes: 'exact edit' };
  const action = { title: 'Apply fix: sample', isPreferred: true, edit };
  const vscode = {
    CodeActionKind: { QuickFix: { value: 'quickfix' } },
    Selection: class {},
    languages: {
      getDiagnostics: () => [problem],
      onDidChangeDiagnostics: () => disposable,
    },
    window: {
      activeTextEditor: editor,
      showWarningMessage: async (...args) => {
        requests.push(['review', ...args]);
        return vscode.reviewChoice;
      },
      onDidChangeActiveTextEditor: () => disposable,
      onDidChangeTextEditorSelection: (callback) => {
        handlers.set('selection', callback);
        return disposable;
      },
    },
    workspace: {
      isTrusted: true,
      getConfiguration: () => ({ get: (_name, fallback) => fallback }),
      onDidChangeTextDocument: () => disposable,
      onDidSaveTextDocument: () => disposable,
      onDidChangeConfiguration: () => disposable,
      applyEdit: async (value) => {
        requests.push(['edit', value]);
        return true;
      },
    },
    commands: {
      registerCommand: (id, handler) => {
        handlers.set(id, handler);
        return disposable;
      },
      executeCommand: async (name, ...args) => {
        if (name === 'setContext') return context.set(...args);
        requests.push([name, ...args]);
        if (name === 'vscode.executeCodeActionProvider') return vscode.actions;
      },
    },
    actions: [action],
    reviewChoice: undefined,
  };
  registerTabFix(vscode, disposables);
  return { vscode, editor, requests, handlers, context, ready, action, edit };
}

test('one Tab applies the preferred Loadwise edit and preserves normal Tab when stale', async () => {
  const { editor, requests, handlers, context, ready, edit } = fixture();
  await handlers.get('selection')();
  assert.equal(context.get(ready), true);
  await handlers.get('loadwise.acceptTabAutofix')();
  assert.deepEqual(requests.at(-1), ['edit', edit]);
  editor.document.version++;
  await handlers.get('loadwise.acceptTabAutofix')();
  assert.deepEqual(requests.at(-1), ['tab']);
});

test('Tab applies a review-marked Quick Fix without an extra prompt', async () => {
  const { vscode, handlers, context, ready, action, requests, edit } = fixture();
  vscode.actions = [{ ...action, isPreferred: false }];
  await handlers.get('selection')();
  assert.equal(context.get(ready), true);
  await handlers.get('loadwise.acceptTabAutofix')();
  assert.deepEqual(requests.at(-1), ['edit', edit]);
  assert.ok(!requests.some(([kind]) => kind === 'review'));
});

test('Tab runs the existing Quick Fix command', async () => {
  const { vscode, handlers, action, requests } = fixture();
  vscode.actions = [
    {
      ...action,
      title: 'Review fix: sample',
      isPreferred: false,
      edit: undefined,
      command: { command: 'loadwise.applyFix', arguments: ['sample-fix'] },
    },
  ];
  await handlers.get('selection')();
  await handlers.get('loadwise.acceptTabAutofix')();
  assert.deepEqual(requests.at(-1), ['loadwise.applyFix', 'sample-fix']);
});

test('competing fixes leave Tab alone', async () => {
  const { vscode, handlers, context, ready, action, editor, requests } = fixture();
  const [first] = vscode.languages.getDiagnostics();
  const otherPosition = { line: 4, character: 39 };
  vscode.languages.getDiagnostics = () => [
    first,
    { ...first, code: 'another', range: { start: otherPosition, end: otherPosition } },
  ];
  vscode.actions = [action, { ...action, title: 'Apply fix: another', edit: {} }];
  await handlers.get('selection')();
  assert.equal(context.get(ready), false);
  assert.deepEqual(requests.at(-1)[2], editor.document.lineAt(4).range);
});

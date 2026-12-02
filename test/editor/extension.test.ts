import assert from 'node:assert/strict';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { packagePath } from '../../lib/shared/package-root.js';
import { registerTestHooks } from '../shared/register-test-hooks.js';

interface MockState {
  isTrusted: boolean;
  workspaceFolders: Array<{ uri: { scheme: string; fsPath: string } }>;
  folderListeners: Array<() => void>;
  trustListeners: Array<() => void>;
  commands: Map<string, () => Promise<void>>;
  requests: Array<{ method: string; params: unknown }>;
  startCalls: number;
  stopCalls: number;
  nextStart: () => Promise<void>;
}

const stateKey = Symbol.for('loadwise.test.vscodeMockState');
const state: MockState = {
  isTrusted: true,
  workspaceFolders: [],
  folderListeners: [],
  trustListeners: [],
  commands: new Map(),
  requests: [],
  startCalls: 0,
  stopCalls: 0,
  nextStart: async () => {},
};
Reflect.set(globalThis, stateKey, state);

test('extension retries startup after initial rejection, deduplicates pending starts, and cleans up on deactivate', async () => {
  await registerTestHooks('./extension-mock-hooks.js', import.meta.url);
  const extUrl = pathToFileURL(packagePath('editor/extension.js')).href;
  const mod: {
    activate: (context: {
      asAbsolutePath: (p: string) => string;
      subscriptions: unknown[];
    }) => Promise<void> | undefined;
    deactivate: () => Promise<void>;
  } = await import(extUrl);

  const reset = () => {
    state.isTrusted = true;
    state.workspaceFolders = [];
    state.folderListeners = [];
    state.trustListeners = [];
    state.commands.clear();
    state.requests = [];
    state.startCalls = 0;
    state.stopCalls = 0;
    state.nextStart = async () => {};
  };

  // Empty workspace does not start; granting trust or adding a folder later does.
  reset();
  const subscriptions: unknown[] = [];
  const ctx = { asAbsolutePath: (p: string) => p, subscriptions };
  await mod.activate(ctx);
  assert.equal(state.startCalls, 0);

  // First start rejects, second succeeds on workspace/trust event.
  let attempt = 0;
  state.nextStart = async () => {
    attempt += 1;
    if (attempt === 1) throw new Error('boom');
  };
  state.workspaceFolders = [{ uri: { scheme: 'file', fsPath: '/repo' } }];
  for (const listener of state.folderListeners) listener();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(state.startCalls, 1);

  for (const listener of state.trustListeners) listener();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(state.startCalls, 2);

  assert.deepEqual([...state.commands.keys()], ['loadwise.rescanWorkspace', 'loadwise.manageDismissed']);
  for (const run of state.commands.values()) await run();
  assert.deepEqual(state.requests, [
    { method: 'workspace/executeCommand', params: { command: 'loadwise.scan' } },
    { method: 'workspace/executeCommand', params: { command: 'loadwise.showDismissed' } },
  ]);
  assert.equal(state.startCalls, 2);

  // The failed first candidate is stopped too, so a restarting client cannot leak.
  await mod.deactivate();
  assert.equal(state.stopCalls, 2);

  // Pending start deduplicates concurrent folder/trust triggers and stops cleanly if deactivated mid-flight.
  reset();
  state.workspaceFolders = [{ uri: { scheme: 'file', fsPath: '/repo' } }];
  let releasePending: () => void = () => {};
  state.nextStart = () =>
    new Promise<void>((resolve) => {
      releasePending = resolve;
    });
  const pendingActivate = mod.activate({ asAbsolutePath: (p: string) => p, subscriptions: [] });
  for (const listener of state.folderListeners) listener();
  assert.equal(state.startCalls, 1);
  const deactivating = mod.deactivate();
  releasePending();
  await pendingActivate;
  await deactivating;
  // Stopped once by deactivate() and again when startup finishes after deactivation.
  assert.equal(state.stopCalls, 2);

  // A rejected first start must not reject activation, so the host keeps deactivate() ownership.
  reset();
  state.workspaceFolders = [{ uri: { scheme: 'file', fsPath: '/repo' } }];
  state.nextStart = async () => {
    throw new Error('boom');
  };
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    await assert.doesNotReject(async () => mod.activate({ asAbsolutePath: (p: string) => p, subscriptions: [] }));
  } finally {
    console.error = originalConsoleError;
  }
  assert.equal(state.startCalls, 1);
  await mod.deactivate();

  // deactivate() stops a startup that never settles instead of waiting on it.
  reset();
  state.workspaceFolders = [{ uri: { scheme: 'file', fsPath: '/repo' } }];
  state.nextStart = () => new Promise<void>(() => {});
  void mod.activate({ asAbsolutePath: (p: string) => p, subscriptions: [] });
  await mod.deactivate();
  assert.equal(state.stopCalls, 1);
});

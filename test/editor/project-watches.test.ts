import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { createProjectWatches } from '../../lib/editor/project-watches.js';

test('project watches retry registration and reconcile failed releases by ID', async () => {
  const registrations: string[] = [];
  const releases: string[] = [];
  let caughtUp = 0;
  const owner = {};
  const watches = createProjectWatches({
    async register(id) {
      registrations.push(id);
      if (registrations.length === 1) throw new Error('registration rejected once');
    },
    async unregister(id) {
      releases.push(id);
      if (releases.length < 3) throw new Error('unregistration temporarily rejected');
    },
    logError() {},
  });
  const catchUp = () => caughtUp++;
  const choice = { project: 'custom.json', pattern: '**/custom.json' };
  watches.update(owner, choice, catchUp);
  await setImmediate();
  assert.equal(registrations.length, 2);
  assert.equal(registrations[0], registrations[1]);
  assert.equal(caughtUp, 1);

  watches.update(owner, undefined, catchUp);
  await setImmediate();
  assert.deepEqual(releases, [registrations[0], registrations[0]]);
  watches.update(owner, undefined, catchUp);
  await setImmediate();
  assert.deepEqual(releases, [registrations[0], registrations[0], registrations[0]]);
  assert.equal(caughtUp, 1);
  watches.close();
});

test('late watch acknowledgement after shutdown unregisters without rescanning', async () => {
  const acknowledgement = Promise.withResolvers<void>();
  const releases: string[] = [];
  let requested: string | undefined;
  const watches = createProjectWatches({
    register(id) {
      requested = id;
      return acknowledgement.promise;
    },
    async unregister(id) {
      releases.push(id);
    },
    logError() {},
  });
  watches.update({}, { project: 'custom.json', pattern: '**/custom.json' }, () => assert.fail('stale catch-up'));
  watches.stop();
  acknowledgement.resolve();
  await setImmediate();
  assert.ok(requested);
  assert.deepEqual(releases, [requested]);
  watches.close();
});

test('permanent registration rejection is bounded and requests one catch-up scan', async () => {
  const attempts: string[] = [];
  const errors: string[] = [];
  let caughtUp = 0;
  const watches = createProjectWatches({
    async register(id) {
      attempts.push(id);
      throw new Error('registration rejected');
    },
    async unregister() {
      assert.fail('the rejected watch was never acknowledged');
    },
    logError: (error) => errors.push(error),
  });
  watches.update({}, { project: 'custom.json', pattern: '**/custom.json' }, () => caughtUp++);
  await setImmediate();
  assert.deepEqual(attempts, [attempts[0], attempts[0]]);
  assert.equal(caughtUp, 1);
  assert.deepEqual(errors, ['Could not watch project custom.json: Error: registration rejected']);
  watches.close();
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { runAgentCommand } from '../../../lib/shared/agent/agent-init.js';
import { prepareReviewRequest } from '../../../lib/shared/agent/review-request.js';
import { enableHistory, historyReport } from '../../../lib/shared/fix/fix-history.js';
import { packagePath } from '../../../lib/shared/package-root.js';
import { pillars } from '../../../lib/shared/reporting/pillars.js';
import { tempDirectory } from '../temp-project.js';

test('the shipped outcomes schema describes checker, ID, status and evidence to producers', (context) => {
  const printed: string[] = [];
  context.mock.method(console, 'log', (message: string) => {
    printed.push(message);
  });
  assert.equal(runAgentCommand(['instructions']), 0);
  assert.match(printed.join('\n'), /schema\/loadwise\.outcomes\.schema\.json/);

  const schema = JSON.parse(fs.readFileSync(packagePath('schema/loadwise.outcomes.schema.json'), 'utf8'));
  assert.deepEqual(schema.required, ['outcomes']);
  assert.equal(schema.properties.outcomes.type, 'array');
  const entry = schema.properties.outcomes.items;
  assert.equal(entry.type, 'object');
  assert.deepEqual(entry.required, ['checker', 'id', 'status', 'evidence']);
  assert.deepEqual(
    [...entry.properties.checker.enum].sort(),
    pillars.flatMap(({ name, jsonKey }) => [name, jsonKey]).sort(),
  );
  assert.deepEqual(entry.properties.status.enum, ['fixed', 'verified', 'intentional', 'false-positive', 'deferred']);
  const accepts = (outcome: Record<string, unknown>) =>
    entry.required.every((key: string) => typeof outcome[key] === 'string') &&
    entry.properties.checker.enum.includes(outcome.checker) &&
    entry.properties.status.enum.includes(outcome.status) &&
    ['id', 'evidence'].every((key) => new RegExp(entry.properties[key].pattern).test(String(outcome[key])));

  const outcome = {
    checker: 'perf',
    id: 'sample-id',
    status: 'verified',
    evidence: 'The scoped rescan reported no finding.',
  };
  assert.ok(accepts(outcome));
  assert.ok(accepts({ ...outcome, checker: 'performance' }));
  for (const invalid of [
    { ...outcome, checker: 'lint' },
    { ...outcome, status: 'closed' },
    { ...outcome, id: 'sample-id\n' },
    { ...outcome, evidence: undefined },
    { ...outcome, evidence: '  ' },
  ])
    assert.equal(accepts(invalid), false);
});

test('linked storage names the settings and leaves established direct storage usable', async (context) => {
  const directory = tempDirectory(context, 'loadwise-receipt-storage-');
  const project = path.join(directory, 'project');
  const state = path.join(directory, 'state');
  const linked = path.join(directory, 'linked-state');
  fs.mkdirSync(project, { mode: 0o700 });
  fs.writeFileSync(path.join(project, 'package.json'), '{}');
  fs.mkdirSync(state, { mode: 0o700 });
  const windows = process.platform === 'win32';
  fs.symlinkSync(state, linked, windows ? 'junction' : 'dir');
  const stateVariable = windows ? 'LOCALAPPDATA' : 'XDG_STATE_HOME';
  const temporaryVariable = windows ? 'LOCALAPPDATA' : 'TMPDIR';

  for (const name of new Set([stateVariable, temporaryVariable])) {
    const previous = process.env[name];
    context.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
    process.env[name] = linked;
  }

  const event = { version: 1, command: 'check', directory: project, report: { findings: [] } };
  const stateError = new RegExp('Linked Loadwise state base.*' + stateVariable);
  assert.throws(() => historyReport(project, []), stateError);
  await assert.rejects(prepareReviewRequest(event, { pending: true }), stateError);
  await assert.rejects(prepareReviewRequest(event), new RegExp('Linked Loadwise report base.*' + temporaryVariable));
  assert.deepEqual(fs.readdirSync(state), []);

  process.env[stateVariable] = state;
  process.env[temporaryVariable] = state;
  assert.ok(fs.statSync(enableHistory(project)).isDirectory());
  assert.equal(historyReport(project, []).enabled, true);
  for (const pending of [false, true]) {
    const receipt = await prepareReviewRequest(event, { pending });
    assert.deepEqual(JSON.parse(fs.readFileSync(receipt.file, 'utf8')), event);
  }
});

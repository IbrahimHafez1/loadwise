import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { comparisonArgs } from '../../lib/shared/reporting/action-comparison.js';
import { tempDirectory } from './temp-project.js';

const unavailableCommit = '1'.repeat(40);
const zeroCommit = '0'.repeat(40);
const knownCommit = 'a'.repeat(40);

function compare(directory: string, env: NodeJS.ProcessEnv) {
  const warnings: string[] = [];
  const errors: string[] = [];
  const requestedBases: string[] = [];
  const args = comparisonArgs(
    directory,
    { LOADWISE_CHANGED_ONLY: 'true', LOADWISE_CHECKERS: 'rel', ...env },
    {
      warn: (message: string) => {
        warnings.push(message);
      },
      error: (message: string) => {
        errors.push(message);
      },
    },
    (base) => {
      requestedBases.push(base);
      if (base === unavailableCommit) throw new Error('Unresolved commit');
      return base;
    },
  );
  return { ...args, warnings, errors, requestedBases };
}

function event(directory: string, name: string, payload: unknown): NodeJS.ProcessEnv {
  const filename = path.join(fs.mkdtempSync(path.join(directory, 'event-')), 'event.json');
  fs.writeFileSync(filename, JSON.stringify(payload));
  return { GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: filename };
}

test('changed-only reads the base field for each GitHub event and accepts explicit bases', (context) => {
  const project = tempDirectory(context);
  const base = knownCommit;
  const expected = {
    flags: ['--changed-since', base],
    incomplete: false,
    warnings: [],
    errors: [],
    requestedBases: [base],
  };
  for (const trigger of ['pull_request', 'pull_request_target']) {
    assert.deepEqual(compare(project, event(project, trigger, { pull_request: { base: { sha: base } } })), expected);
  }
  assert.deepEqual(compare(project, event(project, 'push', { before: base })), expected);
  assert.deepEqual(compare(project, event(project, 'merge_group', { merge_group: { base_sha: base } })), expected);
  assert.deepEqual(compare(project, { GITHUB_EVENT_NAME: 'workflow_dispatch', LOADWISE_BASE_SHA: base }), expected);
});

test('pushes with missing or unusable history get a full scan', (context) => {
  const project = tempDirectory(context);
  for (const candidate of ['', zeroCommit, unavailableCommit, 'malformed']) {
    const result = compare(project, event(project, 'push', { before: candidate }));
    assert.deepEqual(result.flags, []);
    assert.equal(result.incomplete, false);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.requestedBases, candidate === unavailableCommit ? [unavailableCommit] : []);
    assert.match(result.warnings.join('\n'), /no usable base commit; running a full scan/);
    assert.doesNotMatch(result.warnings.join('\n'), /malformed/);
  }
});

test('missing required bases remain incomplete for reliability at different fail-on thresholds', (context) => {
  const project = tempDirectory(context);
  const base = knownCommit;
  const payload = event(project, 'pull_request', { pull_request: { base: { sha: unavailableCommit } } });
  const zeroPull = event(project, 'pull_request', { pull_request: { base: { sha: zeroCommit } } });
  const invalidEvent = path.join(project, 'malformed.json');
  fs.writeFileSync(invalidEvent, '{');
  for (const [options, expected] of [
    [payload, 'pull request base commit'],
    [{ ...payload, LOADWISE_FAIL_ON: 'all' }, 'pull request base commit'],
    [zeroPull, 'pull request base commit'],
    [
      { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: invalidEvent, LOADWISE_FAIL_ON: 'all' },
      'pull request base commit',
    ],
    [
      { GITHUB_EVENT_NAME: 'pull_request_target', GITHUB_EVENT_PATH: path.join(project, 'absent.json') },
      'pull request base commit',
    ],
    [
      {
        ...event(project, 'pull_request', { pull_request: { base: { sha: base } } }),
        LOADWISE_BASE_SHA: unavailableCommit,
      },
      'base-sha override',
    ],
    [
      { GITHUB_EVENT_NAME: 'workflow_dispatch', LOADWISE_BASE_SHA: unavailableCommit, LOADWISE_FAIL_ON: 'all' },
      'base-sha override',
    ],
    [{ GITHUB_EVENT_NAME: 'workflow_dispatch', LOADWISE_BASE_SHA: zeroCommit }, 'base-sha override'],
  ] as const) {
    const result = compare(project, options);
    assert.deepEqual(result.flags, []);
    assert.equal(result.incomplete, true);
    assert.match(result.warnings.join('\n'), /no usable base commit; running a full scan/);
    assert.equal(result.errors.length, 1);
    assert.ok(result.errors[0].includes(expected), result.errors[0]);
    assert.match(result.errors[0], /changed-only scan is incomplete/);
  }
});

test('an unavailable comparison follows the explicit config and skip selection', (context) => {
  const project = tempDirectory(context);
  const opts = { LOADWISE_BASE_SHA: unavailableCommit, LOADWISE_CHECKERS: '', LOADWISE_CONFIG: 'scan config.json' };
  fs.writeFileSync(path.join(project, opts.LOADWISE_CONFIG), '{"checkers":["rel"]}');
  const selected = compare(project, opts);
  assert.equal(selected.incomplete, true);
  assert.match(selected.errors.join('\n'), /changed-only scan is incomplete/);
  const skipped = compare(project, { ...opts, LOADWISE_SKIP: 'rel,maint,sec,a11y' });
  assert.equal(skipped.incomplete, false);
  assert.deepEqual(skipped.errors, []);
});

import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { runNpm } from '../../scripts/pack-smoke.js';
import { tempProject } from './temp-project.js';

test(
  'Windows package smoke passes literal spaces and percent signs to npm',
  { skip: process.platform !== 'win32' },
  (context) => {
    const project = tempProject(
      context,
      { 'npm-cli.js': 'console.log(JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));' },
      { prefix: 'loadwise pack 100% ' },
    );
    const previousNpm = process.env.npm_execpath;
    process.env.npm_execpath = path.join(project, 'npm-cli.js');
    context.after(() => {
      if (previousNpm === undefined) delete process.env.npm_execpath;
      else process.env.npm_execpath = previousNpm;
    });

    const args = ['pack', '--pack-destination', path.join(project, 'output 100%')];
    const result = runNpm(args, project);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { args, cwd: project });
  },
);

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import { cliEntryPath } from '../../../lib/shared/package-root.js';
import { tempProject } from '../../shared/temp-project.js';

const referenceError = 'Watch a leaf project with -p. This config contains project references.';
// The first refresh builds the TypeScript program before it can report the error.
const firstOutputTimeout = 30_000;
// An explicit heap limit keeps the CLI from re-spawning itself, so killing the child stops the whole watch.
const heapFlag = '--max-old-space-size=4096';

interface WatchOutput {
  stdout: string;
  stderr: string;
}

// A solution-style config makes every watch refresh fail with the same error.
const referencingProject = {
  'tsconfig.json': '{"files":[],"references":[{"path":"./lib"}]}',
  'lib/tsconfig.json': '{"compilerOptions":{"composite":true},"files":["index.ts"]}',
  'lib/index.ts': 'export const value = 1;\n',
};

async function firstWatchOutput(directory: string, editorEvents: boolean): Promise<WatchOutput> {
  const child = spawn(process.execPath, [heapFlag, cliEntryPath, 'perf', '--watch', '--json', '-p', 'tsconfig.json'], {
    cwd: directory,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, LOADWISE_AGENT: '0', LOADWISE_EDITOR_WATCH_EVENTS: editorEvents ? '1' : '0' },
  });
  const closed = once(child, 'close');
  const output: WatchOutput = { stdout: '', stderr: '' };
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No watch error was reported')), firstOutputTimeout);
      const receive = (stream: keyof WatchOutput) => (text: string) => {
        output[stream] += text;
        if (!output[stream].includes(referenceError)) return;
        clearTimeout(timer);
        resolve();
      };
      child.stdout.setEncoding('utf8').on('data', receive('stdout'));
      child.stderr.setEncoding('utf8').on('data', receive('stderr'));
    });
  } finally {
    child.kill();
    await closed;
  }
  return output;
}

test('perf --watch --json reports watch errors as JSON on stdout for the editor', async (context) => {
  const directory = tempProject(context, referencingProject);
  const output = await firstWatchOutput(directory, true);
  assert.deepEqual(JSON.parse(output.stdout.trim().split('\n')[0]), { watchError: referenceError });
  assert.doesNotMatch(output.stderr, /Watch a leaf project/);
});

test('perf --watch --json keeps watch errors on stderr outside the editor', async (context) => {
  const directory = tempProject(context, referencingProject);
  const output = await firstWatchOutput(directory, false);
  assert.match(output.stderr, /Watch a leaf project with -p\./);
  assert.doesNotMatch(output.stdout, /watchError/);
});

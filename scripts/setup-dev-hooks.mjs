import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';

const root = realpathSync.native(path.resolve(import.meta.dirname, '..'));
const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
const gitPath = (result) => realpathSync.native(result.stdout.replace(/\r?\n$/, ''));

const checkout = git('rev-parse', '--show-toplevel');
if (checkout.status === 0 && gitPath(checkout) === root) {
  const directory = git('rev-parse', '--absolute-git-dir');
  const common = git('rev-parse', '--path-format=absolute', '--git-common-dir');
  if (directory.status === 0 && common.status === 0 && gitPath(directory) === gitPath(common)) {
    if (git('config', '--get', 'core.hooksPath').status === 1) {
      git('config', '--local', 'core.hooksPath', 'hooks');
    }
  }
}

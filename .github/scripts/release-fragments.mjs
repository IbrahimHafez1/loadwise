import fs from 'node:fs';
import path from 'node:path';

export function checkReleaseChangelog(rootDir = process.cwd()) {
  const errors = [];
  const changesDir = path.join(rootDir, 'changes');
  if (fs.existsSync(changesDir)) {
    const fragments = fs
      .readdirSync(changesDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md')
      .map((entry) => entry.name)
      .sort();
    if (fragments.length > 0) {
      errors.push(
        `Unfolded changelog fragments: ${fragments.join(', ')}\nRun npm run changelog before tagging a release.`,
      );
    }
  }

  const pkgPath = path.join(rootDir, 'package.json');
  const changelogPath = path.join(rootDir, 'CHANGELOG.md');
  if (!fs.existsSync(pkgPath) || !fs.existsSync(changelogPath)) {
    errors.push('Missing package.json or CHANGELOG.md for release changelog verification.');
    return errors;
  }
  const { version } = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const lines = fs.readFileSync(changelogPath, 'utf8').split(/\r?\n/);
  const releasePrefix = `## [${version}]`;
  if (!lines.some((line) => line === releasePrefix || line.startsWith(`${releasePrefix} `))) {
    errors.push(`CHANGELOG.md is missing the "${releasePrefix}" release section.`);
  }

  const unreleasedStart = lines.indexOf('## [Unreleased]');
  if (unreleasedStart === -1) {
    errors.push('CHANGELOG.md is missing the "## [Unreleased]" heading.');
  } else {
    let unreleasedEnd = lines.findIndex((line, index) => index > unreleasedStart && line.startsWith('## '));
    if (unreleasedEnd === -1) unreleasedEnd = lines.length;
    const leftover = lines
      .slice(unreleasedStart + 1, unreleasedEnd)
      .some((line) => line.trim() !== '' && !/^<!--.*-->$/.test(line.trim()));
    if (leftover) {
      errors.push('CHANGELOG.md still has entries under "## [Unreleased]"; run npm run changelog -- <version>.');
    }
  }
  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const errors = checkReleaseChangelog();
  if (errors.length > 0) {
    for (const error of errors) console.error(error);
    process.exitCode = 1;
  }
}

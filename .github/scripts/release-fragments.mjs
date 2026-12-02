import fs from 'node:fs';

const fragments = fs
  .readdirSync('changes', { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md')
  .map((entry) => entry.name)
  .sort();

if (fragments.length > 0) {
  console.error(
    `Unfolded changelog fragments: ${fragments.join(', ')}\nRun npm run changelog before tagging a release.`,
  );
  process.exitCode = 1;
}

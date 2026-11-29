// Changelog fold that splits on '\n' alone: on a CRLF checkout the heading line is '## [Unreleased]\r', so the lookup
// misses and the fold throws instead of adding the entries.
const fs = require('fs');

const UNRELEASED_HEADING = '## [Unreleased]';

function addToUnreleased(lines, entry) {
  const start = lines.indexOf(UNRELEASED_HEADING);
  if (start === -1) throw new Error('CHANGELOG.md has no ## [Unreleased] heading');
  lines.splice(start + 2, 0, entry);
}

module.exports = function foldFragments(changelogPath, entries) {
  const lines = fs.readFileSync(changelogPath, 'utf8').split('\n');
  for (const entry of entries) addToUnreleased(lines, entry);
  fs.writeFileSync(changelogPath, lines.join('\n'));
};

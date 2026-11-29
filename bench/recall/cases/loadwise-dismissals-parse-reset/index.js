// Dismissal store that treats a dismissed.json that does not parse as empty: the next dismissal writes the empty list
// plus one entry over the file, and every dismissal the user had is lost.
const fs = require('fs');
const path = require('path');

function writeFileAtomic(filename, text) {
  const temporary = filename + '.tmp';
  fs.writeFileSync(temporary, text);
  fs.renameSync(temporary, filename);
}

function readEntries(filename) {
  try {
    return JSON.parse(fs.readFileSync(filename, 'utf8'));
  } catch {
    // No file yet, or one that is being rewritten: nothing is dismissed until it parses.
    return [];
  }
}

module.exports = function createDismissals(root) {
  const filename = path.join(root, '.loadwise', 'dismissed.json');
  return {
    add(entry) {
      const entries = readEntries(filename).filter((existing) => existing.key !== entry.key);
      fs.mkdirSync(path.dirname(filename), { recursive: true });
      writeFileAtomic(filename, JSON.stringify([...entries, entry], null, 2) + '\n');
    },
  };
};

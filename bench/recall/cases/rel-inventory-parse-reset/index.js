const fs = require('node:fs');

function replaceInventory(filename, contents) {
  const pending = filename + '.next';
  fs.writeFileSync(pending, contents);
  fs.renameSync(pending, filename);
}

function readInventory(filename) {
  try {
    return JSON.parse(fs.readFileSync(filename, 'utf8'));
  } catch {
    return [];
  }
}

module.exports = function addInventoryItem(filename, item) {
  const items = readInventory(filename);
  replaceInventory(filename, JSON.stringify([...items, item]));
};

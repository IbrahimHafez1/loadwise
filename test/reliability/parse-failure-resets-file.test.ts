import assert from 'node:assert/strict';
import test from 'node:test';
import { checkParseFailureReset } from '../../lib/reliability/parse-failure-reset.js';
import { withProgram } from '../performance/helpers.js';
import type { Finding } from '../../lib/shared/types.js';

function scan(source: string, files: Record<string, string> = {}, file = 'main.ts'): Finding[] {
  return withProgram(source, files, (program, sourceFile) =>
    checkParseFailureReset(sourceFile, file, program.getTypeChecker()),
  );
}

function assertReported(sources: readonly string[]): void {
  for (const source of sources) {
    const findings = scan(source);
    assert.equal(findings.length, 1, source);
    assert.equal(findings[0].ruleId, 'parse-failure-resets-file', source);
    assert.ok(findings[0].contextualReason, source);
  }
}

function assertQuiet(sources: readonly string[]): void {
  for (const source of sources) assert.deepEqual(scan(source), [], source);
}

const fsImport = "import fs from 'node:fs';\n";

test('parse-failure-resets-file reports a parse failure turned into a default that is then written back', () => {
  assertReported([
    `${fsImport}const file = 'settings.json';\nexport function addSetting(key: string, value: string): void {\n  let settings: Record<string, string> = {};\n  try {\n    settings = JSON.parse(fs.readFileSync(file, 'utf8'));\n  } catch {}\n  settings[key] = value;\n  fs.writeFileSync(file, JSON.stringify(settings));\n}`,
    `${fsImport}export function addSetting(file: string, key: string): void {\n  let settings: Record<string, boolean>;\n  try {\n    settings = JSON.parse(fs.readFileSync(file, 'utf8'));\n  } catch (error) {\n    console.warn('settings unreadable', error);\n    settings = {};\n  }\n  settings[key] = true;\n  fs.writeFileSync(file, JSON.stringify(settings));\n}`,
    `${fsImport}const file = 'state.json';\nfunction load(): string[] {\n  try {\n    return JSON.parse(fs.readFileSync(file, 'utf8'));\n  } catch {\n    return [];\n  }\n}\nexport function add(entry: string): void {\n  const entries = load();\n  entries.push(entry);\n  fs.writeFileSync(file, JSON.stringify(entries));\n}`,
    `${fsImport}export function add(entry: string): void {\n  let entries = ['seed'];\n  try {\n    const text = fs.readFileSync('state.json', 'utf8');\n    entries = JSON.parse(text);\n  } catch {}\n  entries.push(entry);\n  fs.writeFileSync('state.json', JSON.stringify(entries));\n}`,
    `${fsImport}export function reset(file: string): unknown {\n  try {\n    return JSON.parse(fs.readFileSync(file, 'utf8'));\n  } catch {\n    fs.writeFileSync(file, '{}');\n    return {};\n  }\n}`,
  ]);
});

test('parse-failure-resets-file resolves fs and the parser through aliases, requires and namespaces', () => {
  const body = (read: string, write: string): string =>
    `export function add(key: string): void {\n  let data: Record<string, boolean> = {};\n  try {\n    data = JSON.parse(${read});\n  } catch {}\n  data[key] = true;\n  ${write};\n}`;
  assertReported([
    `import { readFileSync as read, writeFileSync as write } from 'node:fs';\n${body("read('a.json', 'utf8')", "write('a.json', JSON.stringify(data))")}`,
    `const fs = require('fs');\n${body("fs.readFileSync('a.json').toString()", "fs.writeFileSync('a.json', JSON.stringify(data))")}`,
    `import * as fs from 'fs';\n${body("fs.readFileSync('a.json', 'utf8')", "fs.renameSync('a.json.next', 'a.json')")}`,
    `const { readFileSync, writeFileSync } = require('node:fs');\n${body("readFileSync('a.json', 'utf8')", "writeFileSync('a.json', '')")}`,
    "import { readFile, writeFile } from 'node:fs/promises';\nexport async function add(path: string) {\n  let data: string[] = [];\n  try {\n    data = JSON.parse(await readFile(path, 'utf8'));\n  } catch {}\n  data.push('x');\n  await writeFile(path, JSON.stringify(data));\n}",
    "import fs from 'fs';\nexport async function add(path: string) {\n  let data: string[] = [];\n  try {\n    data = JSON.parse(await fs.promises.readFile(path, 'utf8'));\n  } catch {}\n  await fs.promises.writeFile(path, JSON.stringify(data));\n}",
    "import fs from 'fs';\nimport YAML from 'yaml';\nexport function add(path: string) {\n  let data: Record<string, unknown> = {};\n  try {\n    data = YAML.parse(fs.readFileSync(path, 'utf8'));\n  } catch {}\n  fs.writeFileSync(path, YAML.stringify(data));\n}",
    "import fs from 'fs-extra';\nexport function add(path: string) {\n  let data: Record<string, unknown> = {};\n  try {\n    data = fs.readJsonSync(path);\n  } catch {}\n  fs.writeJsonSync(path, data);\n}",
  ]);
});

test('parse-failure-resets-file follows the path through helpers, wrappers, classes and promise chains', () => {
  assertReported([
    `${fsImport}function readEntries(filename: string): string[] {\n  try {\n    return JSON.parse(fs.readFileSync(filename, 'utf8'));\n  } catch {\n    return [];\n  }\n}\nexport function createStore(root: string) {\n  const filename = root + '/dismissed.json';\n  return {\n    add(entry: string) {\n      const entries = readEntries(filename);\n      fs.writeFileSync(filename, JSON.stringify([...entries, entry]));\n    },\n  };\n}`,
    `${fsImport}const file = 'state.json';\nfunction save(path: string, data: unknown): void {\n  fs.writeFileSync(path, JSON.stringify(data));\n}\nexport function add(entry: string): void {\n  let entries: string[] = [];\n  try {\n    entries = JSON.parse(fs.readFileSync(file, 'utf8'));\n  } catch {}\n  entries.push(entry);\n  save(file, entries);\n}`,
    `${fsImport}export class Store {\n  constructor(private readonly file: string) {}\n  private load(): Record<string, string> {\n    try {\n      return JSON.parse(fs.readFileSync(this.file, 'utf8'));\n    } catch {\n      return {};\n    }\n  }\n  private save(data: Record<string, string>): void {\n    fs.writeFileSync(this.file, JSON.stringify(data));\n  }\n  set(key: string, value: string): void {\n    const data = this.load();\n    data[key] = value;\n    this.save(data);\n  }\n}`,
    "import { readFile, writeFile } from 'node:fs/promises';\nconst load = (path: string) => readFile(path, 'utf8').then(JSON.parse).catch(() => ({}));\nexport async function add(path: string, key: string) {\n  const data = await load(path);\n  data[key] = true;\n  await writeFile(path, JSON.stringify(data));\n}",
    "import { readFile, writeFile } from 'node:fs/promises';\nexport async function add(path: string, key: string) {\n  const data = await readFile(path, 'utf8').then((text) => JSON.parse(text)).catch(() => ({}));\n  data[key] = true;\n  await writeFile(path, JSON.stringify(data));\n}",
    `${fsImport}const file = 'config.json';\nexport function loadConfig(): Record<string, unknown> {\n  try {\n    return JSON.parse(fs.readFileSync(file, 'utf8'));\n  } catch {\n    return {};\n  }\n}\nexport function saveConfig(config: Record<string, unknown>): void {\n  fs.writeFileSync(file, JSON.stringify(config));\n}`,
  ]);
});

test('parse-failure-resets-file follows a write helper imported from another file', () => {
  const atomic =
    "import fs from 'node:fs';\nexport function writeFileAtomic(filename: string, text: string): void {\n  const target = fs.existsSync(filename) ? fs.realpathSync(filename) : filename;\n  fs.writeFileSync(target + '.tmp', text);\n  fs.renameSync(target + '.tmp', target);\n}";
  const source = [
    "import fs from 'node:fs';",
    "import { writeFileAtomic } from './atomic.js';",
    'function readEntries(filename: string): string[] {',
    '  try {',
    "    return JSON.parse(fs.readFileSync(filename, 'utf8'));",
    '  } catch {',
    '    return [];',
    '  }',
    '}',
    'export function createDismissals(root: string) {',
    "  const filename = root + '/.loadwise/dismissed.json';",
    '  let pending = Promise.resolve();',
    '  return {',
    '    add(entry: string) {',
    '      pending = pending.then(() => {',
    '        writeFileAtomic(filename, JSON.stringify([...readEntries(filename), entry]));',
    '      });',
    '    },',
    '  };',
    '}',
  ].join('\n');
  const findings = scan(source, { 'atomic.ts': atomic });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].line, 5);
  assert.match(findings[0].message, /line 16 writes the same path/);
});

test('parse-failure-resets-file requires the caller to read before it writes', () => {
  const inventory = `${fsImport}
const filename = 'inventory.json';
function readInventory(): string[] {
  try {
    return JSON.parse(fs.readFileSync(filename, 'utf8'));
  } catch {
    return [];
  }
}
function writeInventory(items: string[]): void {
  fs.writeFileSync(filename, JSON.stringify(items));
}
`;
  assertQuiet([
    `${inventory}export function saveAndVerify(items: string[]) {
  writeInventory(items);
  return readInventory();
}`,
    `${inventory}export function updateInventory(replace: boolean, items: string[]) {
  if (replace) writeInventory(items);
  else return readInventory();
}`,
  ]);
  assertReported([
    `${inventory}export function updateInventory(item: string) {
  writeInventory([...readInventory(), item]);
}`,
    `${inventory}export function updateInventory(item: string) {
  const items = readInventory();
  writeInventory([...items, item]);
}`,
  ]);
});

test('parse-failure-resets-file leaves uncertain path bindings and unrelated promise parsers quiet', () => {
  assertQuiet([
    `${fsImport}export function updateInventory(filename: string) {
  let items: string[] = [];
  try {
    items = JSON.parse(fs.readFileSync(filename, 'utf8'));
  } catch {}
  filename = 'inventory-export.json';
  fs.writeFileSync(filename, JSON.stringify(items));
}`,
    `${fsImport}export function updateInventory() {
  let filename = 'inventory.json';
  let items: string[] = [];
  try {
    items = JSON.parse(fs.readFileSync(filename, 'utf8'));
  } catch {}
  filename = 'inventory-export.json';
  fs.writeFileSync(filename, JSON.stringify(items));
}`,
    `${fsImport}export async function updateInventory(filename: string, options: string) {
  const inventory = await fs.promises.readFile(filename, 'utf8')
    .then((text) => ({ text, options: JSON.parse(options) }))
    .catch(() => ({}));
  await fs.promises.writeFile(filename, JSON.stringify(inventory));
}`,
  ]);
});

test('parse-failure-resets-file keeps caller ordering and path evidence tied to one read', () => {
  assertQuiet([
    `${fsImport}function readInventory(filename: string) {
  try { return JSON.parse(fs.readFileSync(filename, 'utf8')); }
  catch { return []; }
}
export function updateInventory() {
  const items = readInventory('incoming.json');
  fs.writeFileSync('inventory.json', JSON.stringify(items));
  return readInventory('inventory.json');
}`,
  ]);
});

test('parse-failure-resets-file requires the parser input to preserve the file contents', () => {
  const update = (input: string) => `${fsImport}export function updateInventory(filename: string, options: string) {
  let items: string[] = [];
  try {
    ${input}
  } catch {}
  fs.writeFileSync(filename, JSON.stringify(items));
}`;
  assertQuiet([
    update("let text = fs.readFileSync(filename, 'utf8'); text = options; items = JSON.parse(text);"),
    update("items = JSON.parse((fs.readFileSync(filename, 'utf8'), options));"),
  ]);
  assertReported([update("const text = fs.readFileSync(filename, 'utf8'); items = JSON.parse(text);")]);
});

test('parse-failure-resets-file stays quiet when the catch tells a missing file from a broken one', () => {
  const tail = "\n  data.x = true;\n  fs.writeFileSync('a.json', JSON.stringify(data));\n}";
  const head = `${fsImport}export function add() {\n  let data: Record<string, boolean> = {};\n  try {\n    data = JSON.parse(fs.readFileSync('a.json', 'utf8'));\n  }`;
  assertQuiet([
    `${head} catch (error) {\n    if ((error as { code?: string }).code !== 'ENOENT') throw error;\n  }${tail}`,
    `${head} catch (error) {\n    if (error instanceof SyntaxError) throw new Error('a.json is not valid JSON', { cause: error });\n  }${tail}`,
    `${head} catch (error) {\n    if (error instanceof SyntaxError) return;\n  }${tail}`,
    `${head} catch (error) {\n    const code = errorCode(error);\n    if (code === 'ENOENT') data = {};\n  }${tail}\nfunction errorCode(error: unknown): string { return String(error); }`,
    `${head} catch {\n    process.exit(1);\n  }${tail}`,
    `${head} catch {\n    fs.renameSync('a.json', 'a.json.corrupt');\n  }${tail}`,
    `${head} catch {\n    return;\n  }${tail}`,
    `${head} catch {\n    data = null as never;\n  }${tail}`,
  ]);
});

test('parse-failure-resets-file stays quiet without a later write of the same file', () => {
  assertQuiet([
    `${fsImport}export function load(file: string): unknown {\n  try {\n    return JSON.parse(fs.readFileSync(file, 'utf8'));\n  } catch (error) {\n    console.warn('unreadable', error);\n    return {};\n  }\n}`,
    `${fsImport}export function copy(): void {\n  let data = {};\n  try {\n    data = JSON.parse(fs.readFileSync('in.json', 'utf8'));\n  } catch {}\n  fs.writeFileSync('out.json', JSON.stringify(data));\n}`,
    `${fsImport}export function copy(input: string, output: string): void {\n  let data = {};\n  try {\n    data = JSON.parse(fs.readFileSync(input, 'utf8'));\n  } catch {}\n  fs.writeFileSync(output, JSON.stringify(data));\n}`,
    `${fsImport}export function add(file: string): void {\n  let data: string[] = [];\n  try {\n    data = JSON.parse(fs.readFileSync(file, 'utf8'));\n  } catch {}\n  fs.appendFileSync(file, 'x');\n  fs.writeFileSync(file, JSON.stringify(data), { flag: 'wx' });\n}`,
    `${fsImport}export function add(file: string): void {\n  let data: string[] = [];\n  try {\n    data = JSON.parse(fs.readFileSync(file, 'utf8'));\n    data.push('x');\n    fs.writeFileSync(file, JSON.stringify(data));\n  } catch {}\n}`,
    `${fsImport}export function add(file: string): string[] {\n  try {\n    return JSON.parse(fs.readFileSync(file, 'utf8'));\n  } catch {\n    return [];\n  }\n  fs.writeFileSync(file, '[]');\n}`,
  ]);
});

test('parse-failure-resets-file stays quiet for caches, temporary files and writes guarded by a failure flag', () => {
  const store = (file: string): string =>
    `${fsImport}const file = ${file};\nexport function add(key: string): void {\n  let data: Record<string, boolean> = {};\n  try {\n    data = JSON.parse(fs.readFileSync(file, 'utf8'));\n  } catch {}\n  data[key] = true;\n  fs.writeFileSync(file, JSON.stringify(data));\n}`;
  assertQuiet([
    store("'.cache/results.json'"),
    store("require('path').join(require('os').tmpdir(), 'state.json')"),
    store("'build/temp-state.json'"),
    `${fsImport}export function add(cacheFile: string): void {\n  let data: string[] = [];\n  try {\n    data = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));\n  } catch {}\n  fs.writeFileSync(cacheFile, JSON.stringify(data));\n}`,
    `${fsImport}export function add(file: string): void {\n  let data: string[] = [];\n  let corrupt = false;\n  try {\n    data = JSON.parse(fs.readFileSync(file, 'utf8'));\n  } catch {\n    corrupt = true;\n  }\n  data.push('x');\n  if (!corrupt) fs.writeFileSync(file, JSON.stringify(data));\n}`,
  ]);
  assertReported([store("'state.json'"), store("'templates.json'")]);
});

test('parse-failure-resets-file counts a write in a nested function only when that function runs', () => {
  const source = (call: string): string =>
    `${fsImport}export function add(file: string): string[] {\n  let data: string[] = [];\n  try {\n    data = JSON.parse(fs.readFileSync(file, 'utf8'));\n  } catch {}\n  function save(): void {\n    fs.writeFileSync(file, JSON.stringify(data));\n  }\n  ${call}\n  return data;\n}`;
  assertQuiet([source('')]);
  assertReported([source('save();')]);
});

test('parse-failure-resets-file does not treat a local JSON or an unrelated readFileSync as the real ones', () => {
  assertQuiet([
    `${fsImport}const JSON = { parse: (text: string) => text.length };\nexport function add(file: string): void {\n  let data = 1;\n  try {\n    data = JSON.parse(fs.readFileSync(file, 'utf8'));\n  } catch {}\n  fs.writeFileSync(file, String(data));\n}`,
    "import fs from 'node:fs';\nfunction readFileSync(file: string, encoding: string): string {\n  return file + encoding;\n}\nexport function add(file: string): void {\n  let data = {};\n  try {\n    data = JSON.parse(readFileSync(file, 'utf8'));\n  } catch {}\n  fs.writeFileSync(file, JSON.stringify(data));\n}",
  ]);
});

test('parse-failure-resets-file skips test sources', () => {
  const source = `${fsImport}export function add(): void {\n  let data = {};\n  try {\n    data = JSON.parse(fs.readFileSync('a.json', 'utf8'));\n  } catch {}\n  fs.writeFileSync('a.json', JSON.stringify(data));\n}`;
  assert.equal(scan(source).length, 1);
  assert.deepEqual(scan(source, {}, 'test/store.test.ts'), []);
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import type { TestContext } from 'node:test';
import { isolateHistory } from '../history-test-state.js';
import { tempDirectory } from '../temp-project.js';

const bin = path.resolve(import.meta.dirname, '../../../bin/loadwise.js');
const packageRoot = path.resolve(import.meta.dirname, '../../..', '..');
const hookScript = 'node_modules/loadwise/agent/hooks/check-edited-file.mjs';
const claudeHookCommand = `node "$CLAUDE_PROJECT_DIR/${hookScript}" claude`;
isolateHistory();

interface Project {
  root: string;
  home: string;
}

interface ProjectOptions {
  installed?: boolean;
  folders?: string[];
}

function installedProject(context: TestContext, { installed = true, folders = [] }: ProjectOptions = {}): Project {
  const root = tempDirectory(context, 'loadwise-integrations-');
  const home = tempDirectory(context, 'loadwise-home-');
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  for (const folder of folders) fs.mkdirSync(path.join(root, folder));
  if (installed) {
    fs.mkdirSync(path.dirname(path.join(root, hookScript)), { recursive: true });
    fs.writeFileSync(path.join(root, hookScript), '');
  }
  return { root, home };
}

function init({ root, home }: Project, ...args: string[]) {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.CLINE_MCP_SETTINGS_PATH;
  return spawnSync(process.execPath, [bin, 'agent', 'init', ...args], { cwd: root, encoding: 'utf8', env });
}

function readJson(root: string, file: string) {
  return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
}

function read(root: string, file: string) {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

function snapshot(root: string, files: string[]) {
  return files.map((file) => read(root, file));
}

// The command and arguments `agent mcp --print-config` prints for this project.
function printedServer(project: Project) {
  const result = spawnSync(process.execPath, [bin, 'agent', 'mcp', project.root, '--print-config'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const { command, args } = JSON.parse(result.stdout);
  return { command, args: [...args.slice(0, -1), project.root] };
}

// Reads `[mcp_servers.loadwise]` from the generated TOML; its values are JSON-compatible strings and arrays.
function tomlServer(text: string) {
  const table = /^\[mcp_servers\.loadwise\]\n((?:.+\n?)*)/m.exec(text)?.[1] ?? '';
  return Object.fromEntries(
    table
      .trim()
      .split('\n')
      .map((line) => {
        const [key, value] = line.split(/ = (.*)/s);
        return [key, JSON.parse(value)];
      }),
  );
}

const allTools = ['.gemini', '.codex', '.cursor', '.devin'];

test('agent init registers the Claude Code hook, command and MCP server, idempotently', (context) => {
  const project = installedProject(context);
  const { root } = project;
  const first = init(project);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /settings\.json: Claude Code PostToolUse hook/);
  assert.match(first.stdout, /Configured: Claude Code \(hook, MCP\)\./);
  assert.match(first.stdout, /Not detected, add with: .*Codex \(--tools codex\).*Cline CLI \(--global\)/);

  assert.deepEqual(readJson(root, '.claude/settings.json'), {
    hooks: {
      PostToolUse: [
        { matcher: 'Edit|Write|MultiEdit', hooks: [{ type: 'command', command: claudeHookCommand, timeout: 30 }] },
      ],
    },
  });
  assert.equal(read(root, '.claude/commands/loadwise.md'), read(packageRoot, 'agent/commands/loadwise.md'));
  assert.deepEqual(readJson(root, '.mcp.json'), {
    mcpServers: { loadwise: { type: 'stdio', ...printedServer(project) } },
  });
  for (const folder of allTools) assert.equal(fs.existsSync(path.join(root, folder)), false, folder);

  const files = ['.claude/settings.json', '.claude/commands/loadwise.md', '.mcp.json'];
  const before = snapshot(root, files);
  const second = init(project);
  assert.equal(second.status, 0, second.stderr);
  assert.doesNotMatch(second.stdout, /Wrote .*(settings|loadwise\.md|mcp)/);
  assert.deepEqual(snapshot(root, files), before);
});

test('detected tools get the same hook script and an identical MCP command in their documented files', (context) => {
  const project = installedProject(context, { folders: allTools });
  const { root } = project;
  const result = init(project);
  assert.equal(result.status, 0, result.stderr);

  const gemini = readJson(root, '.gemini/settings.json');
  assert.deepEqual(gemini.hooks.AfterTool, [
    {
      matcher: 'write_file|replace',
      hooks: [{ name: 'loadwise', type: 'command', command: `node ${hookScript} gemini`, timeout: 30_000 }],
    },
  ]);
  assert.deepEqual(readJson(root, '.codex/hooks.json'), {
    hooks: {
      PostToolUse: [
        { matcher: 'Edit|Write', hooks: [{ type: 'command', command: `node ${hookScript} codex`, timeout: 30 }] },
      ],
    },
  });

  const expected = printedServer(project);
  const launches = [
    readJson(root, '.mcp.json').mcpServers.loadwise,
    readJson(root, '.cursor/mcp.json').mcpServers.loadwise,
    gemini.mcpServers.loadwise,
    readJson(root, '.devin/mcp_config.json').mcpServers.loadwise,
    tomlServer(read(root, '.codex/config.toml')),
  ];
  for (const launch of launches) assert.deepEqual({ command: launch.command, args: launch.args }, expected);

  const files = ['.gemini/settings.json', '.codex/hooks.json', '.codex/config.toml', '.cursor/mcp.json'];
  const before = snapshot(root, files);
  assert.equal(init(project).status, 0);
  assert.deepEqual(snapshot(root, files), before);
});

test('--tools adds a tool without its folder, and --global writes the Cline CLI settings', (context) => {
  const project = installedProject(context);
  const result = init(project, '--tools', 'codex', '--global');
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(path.join(project.root, '.codex/hooks.json')));
  assert.equal(fs.existsSync(path.join(project.root, '.gemini')), false);
  const cline = readJson(project.home, '.cline/data/settings/cline_mcp_settings.json');
  assert.deepEqual(cline.mcpServers.loadwise, printedServer(project));
  assert.equal(init(project, '--tools', 'vim').status, 2);
});

test('agent init merges into existing files and removal keeps their other entries and indentation', (context) => {
  const project = installedProject(context, { folders: ['.codex', '.cursor'] });
  const { root } = project;
  const otherHook = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] };
  fs.mkdirSync(path.join(root, '.claude'));
  fs.writeFileSync(
    path.join(root, '.claude/settings.json'),
    JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, hooks: { PostToolUse: [otherHook] } }, null, 4) + '\n',
  );
  fs.writeFileSync(path.join(root, '.cursor/mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
  const codexConfig = 'model = "gpt-test"\n\n[mcp_servers.other]\ncommand = "other"\n';
  fs.writeFileSync(path.join(root, '.codex/config.toml'), codexConfig);
  assert.equal(init(project).status, 0);

  const settingsText = read(root, '.claude/settings.json');
  assert.match(settingsText, /^ {4}"permissions"/m);
  const settings = JSON.parse(settingsText);
  assert.deepEqual(settings.hooks.PostToolUse[0], otherHook);
  assert.equal(settings.hooks.PostToolUse[1].hooks[0].command, claudeHookCommand);
  assert.deepEqual(readJson(root, '.cursor/mcp.json').mcpServers.other, { command: 'x' });
  assert.ok(read(root, '.codex/config.toml').startsWith(codexConfig + '\n[mcp_servers.loadwise]\n'));

  const removal = init(project, '--edit-hooks', 'off', '--mcp', 'off');
  assert.equal(removal.status, 0, removal.stderr);
  assert.deepEqual(readJson(root, '.claude/settings.json'), {
    permissions: { allow: ['Bash(ls)'] },
    hooks: { PostToolUse: [otherHook] },
  });
  assert.deepEqual(readJson(root, '.cursor/mcp.json'), { mcpServers: { other: { command: 'x' } } });
  assert.equal(read(root, '.codex/config.toml'), codexConfig);
  for (const removed of ['.claude/commands/loadwise.md', '.mcp.json', '.codex/hooks.json'])
    assert.equal(fs.existsSync(path.join(root, removed)), false, removed);
});

test('agent init leaves invalid JSON untouched and warns', (context) => {
  const project = installedProject(context, { folders: ['.gemini'] });
  const { root } = project;
  const invalid = '{ "mcpServers": { // comment\n';
  fs.writeFileSync(path.join(root, '.mcp.json'), invalid);
  fs.writeFileSync(path.join(root, '.gemini/settings.json'), '[]');
  const result = init(project);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Skipped .*\.mcp\.json: it is not a valid JSON object/);
  assert.match(result.stderr, /Skipped .*settings\.json: it is not a valid JSON object/);
  assert.equal(read(root, '.mcp.json'), invalid);
  assert.equal(read(root, '.gemini/settings.json'), '[]');
  assert.ok(fs.existsSync(path.join(root, '.claude/settings.json')));
});

test('agent init honours --no-edit-hooks and --no-mcp and rejects conflicting flags', (context) => {
  const project = installedProject(context);
  const { root } = project;
  assert.equal(init(project, '--no-edit-hooks').status, 0);
  assert.equal(fs.existsSync(path.join(root, '.claude')), false);
  assert.ok(fs.existsSync(path.join(root, '.mcp.json')));

  const other = installedProject(context);
  assert.equal(init(other, '--no-mcp').status, 0);
  assert.equal(fs.existsSync(path.join(other.root, '.mcp.json')), false);
  assert.ok(fs.existsSync(path.join(other.root, '.claude/settings.json')));

  for (const args of [
    ['--edit-hooks', 'maybe'],
    ['--edit-hooks', 'off', '--no-edit-hooks'],
    ['--print-config', '--no-mcp'],
  ])
    assert.equal(init(project, ...args).status, 2, args.join(' '));
});

test('agent init skips the Claude Code hook while the removed plugin is still enabled', (context) => {
  const project = installedProject(context);
  const userSettings = path.join(project.home, '.claude/settings.json');
  fs.mkdirSync(path.dirname(userSettings), { recursive: true });
  fs.writeFileSync(userSettings, JSON.stringify({ enabledPlugins: { 'loadwise@loadwise': true } }));
  const result = init(project);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /\/plugin uninstall loadwise/);
  assert.equal(fs.existsSync(path.join(project.root, '.claude')), false);
  assert.ok(fs.existsSync(path.join(project.root, '.mcp.json')));
});

test('agent init without a local install explains how to enable the integrations', (context) => {
  const project = installedProject(context, { installed: false });
  const result = init(project);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /npm install --save-dev loadwise/);
  assert.equal(fs.existsSync(path.join(project.root, '.claude')), false);
  assert.equal(fs.existsSync(path.join(project.root, '.mcp.json')), false);
});

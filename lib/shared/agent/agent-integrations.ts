// `agent init` integrations: registers the after-edit hook and the MCP server for each AI coding tool in the files
// that tool documents, from the project's installed loadwise package. Every tool runs the same hook script and the
// same MCP command; only the file location and its JSON or TOML shape differ.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { packagePath } from '../package-root.js';
import { realTarget } from '../system/real-target.js';
import { unlinkWithRetry, writeFileAtomic } from '../system/atomic-write.js';

type JsonObject = Record<string, unknown>;
type IntegrationAction = 'on' | 'off';

const serverName = 'loadwise';
const legacyPluginId = 'loadwise@loadwise';
const hookScript = 'node_modules/loadwise/agent/hooks/check-edited-file.mjs';
const installedCliScript = 'dist/bin/loadwise.js';
// Earlier versions installed a Claude Code `/loadwise` command. Removal still recognises it by its marker line or by
// the description line every shipped copy carried.
const legacyCommandFile = '.claude/commands/loadwise.md';
const legacyCommandMarker = '<!-- loadwise:agent-command -->';
const legacyCommandDescription = 'description: Check a project or fix its Loadwise findings in this session';
// A line in the hook scripts written for Cline that tells them apart from a script the user wrote.
const scriptMarker = '# loadwise:agent-hook';
const installHint =
  'Install loadwise in this project (npm install --save-dev loadwise) and rerun npx loadwise agent init to set up the agent hooks and MCP servers.';

// Runs the project's installed hook script, found by walking up from the project directory (or the session directory),
// so a subfolder session or a hoisted install still resolves it. It exits 0 silently when nothing is installed yet.
// No `$`, backticks or single quotes outside the script's own strings, so Git Bash, cmd and PowerShell pass it through.
function hookCommand(toolId: string): string {
  const script = [
    "const p=require('path'),f=require('fs');",
    'let d=process.env.CLAUDE_PROJECT_DIR||process.cwd();',
    'for(;;){',
    `const s=p.join(d,'${hookScript}');`,
    `if(f.existsSync(s)){process.argv=[process.argv[0],s,'${toolId}'];import(require('url').pathToFileURL(s).href);break}`,
    'const u=p.dirname(d);if(u===d)break;d=u}',
  ].join('');
  return `node -e "${script}"`;
}

interface HookTarget {
  file: string;
  event: string;
  matcher: string;
  handler: JsonObject;
  // `flat`: handlers sit directly under the event, with a `version` field (Copilot, Cursor). `root`: the file is the
  // hooks object itself (Devin). Otherwise `hooks.<event>` holds `{ matcher, hooks }` groups.
  shape?: 'flat' | 'root';
}

// A hook script for a tool that runs executables by path. It runs the same launcher as the JSON hooks.
interface ScriptHook {
  file: string;
  toolMode: string;
  // The script prints this when the launcher stays silent, as the Cline extension expects a JSON result.
  fallbackOutput?: string;
}

interface McpTarget {
  file: string;
  format: 'json' | 'toml';
  // Only the documented fields: some tools have no `type` field for stdio servers.
  withType: boolean;
  global?: boolean;
  // Cursor expands this variable in `command` and `args`, so the entry does not depend on where the tool starts.
  projectVariable?: string;
}

interface AgentTool {
  name: string;
  id: string;
  // A tool other than Claude Code is configured when one of these paths exists or `--tools` names it.
  detect?: string[];
  hook?: HookTarget;
  scripts?: ScriptHook[];
  mcp?: McpTarget;
}

// The sources for each location and format are listed in docs/ai-agents.mdx.
const agentTools: AgentTool[] = [
  {
    name: 'Claude Code',
    id: 'claude',
    hook: {
      file: '.claude/settings.json',
      event: 'PostToolUse',
      matcher: 'Edit|Write|MultiEdit',
      handler: { type: 'command', command: hookCommand('claude'), timeout: 30 },
    },
    // GitHub Copilot (CLI, VS Code and cloud agent) reads this workspace-root file too, resolving relative paths from
    // the folder that holds it. `.vscode/mcp.json` is VS Code's deprecated format, so it is not written.
    mcp: { file: '.mcp.json', format: 'json', withType: true },
  },
  {
    name: 'GitHub Copilot',
    id: 'copilot',
    detect: ['.github/copilot-instructions.md', '.github/hooks', '.github/copilot'],
    // Copilot CLI, the VS Code agent and the cloud agent read every `.github/hooks/*.json`. The cloud agent runs only
    // `bash`, and the same launcher string is valid in bash and PowerShell. Its MCP server is the shared `.mcp.json`.
    hook: {
      file: '.github/hooks/loadwise.json',
      event: 'postToolUse',
      matcher: 'edit|create',
      shape: 'flat',
      handler: {
        type: 'command',
        matcher: 'edit|create',
        bash: hookCommand('copilot'),
        powershell: hookCommand('copilot'),
        timeoutSec: 30,
      },
    },
  },
  {
    name: 'Gemini CLI',
    id: 'gemini',
    detect: ['.gemini'],
    // Gemini runs hooks in the project directory; its timeout is in milliseconds.
    hook: {
      file: '.gemini/settings.json',
      event: 'AfterTool',
      matcher: 'write_file|replace',
      handler: { name: serverName, type: 'command', command: hookCommand('gemini'), timeout: 30_000 },
    },
    mcp: { file: '.gemini/settings.json', format: 'json', withType: false },
  },
  {
    name: 'Codex',
    id: 'codex',
    detect: ['.codex'],
    // Codex runs hooks in the session directory and matches apply_patch edits as Edit or Write.
    hook: {
      file: '.codex/hooks.json',
      event: 'PostToolUse',
      matcher: 'Edit|Write',
      handler: { type: 'command', command: hookCommand('codex'), timeout: 30 },
    },
    mcp: { file: '.codex/config.toml', format: 'toml', withType: false },
  },
  {
    name: 'Cursor',
    id: 'cursor',
    detect: ['.cursor'],
    // Only postToolUse can return `additional_context`; project hooks run from the project root.
    hook: {
      file: '.cursor/hooks.json',
      event: 'postToolUse',
      matcher: 'Write',
      shape: 'flat',
      handler: { command: hookCommand('cursor'), matcher: 'Write', timeout: 30 },
    },
    mcp: { file: '.cursor/mcp.json', format: 'json', withType: true, projectVariable: '${workspaceFolder}' },
  },
  {
    name: 'Devin (Windsurf)',
    id: 'devin',
    detect: ['.devin', '.windsurf'],
    // The whole file is a hooks object in Claude Code's format.
    hook: {
      file: '.devin/hooks.v1.json',
      event: 'PostToolUse',
      matcher: 'write|edit|apply_patch',
      shape: 'root',
      handler: { type: 'command', command: hookCommand('devin') },
    },
    mcp: { file: '.devin/mcp_config.json', format: 'json', withType: false },
  },
  {
    name: 'Cline',
    id: 'cline',
    detect: ['.clinerules', '.cline'],
    // The CLI and SDK read `.cline/hooks`; the VS Code extension reads `.clinerules/hooks` and only on macOS and Linux.
    scripts: [
      { file: '.cline/hooks/PostToolUse.sh', toolMode: 'cline-cli' },
      { file: '.clinerules/hooks/PostToolUse', toolMode: 'cline', fallbackOutput: '{"cancel":false}' },
    ],
    // Cline reads MCP servers only from this one user-level file, for every project.
    mcp: { file: '.cline/data/settings/cline_mcp_settings.json', format: 'json', withType: false, global: true },
  },
];

const toolIds = agentTools.map((tool) => tool.id);

// Machine-specific: for `--print-config` and for files outside the project.
function mcpServerConfig(directory: string): JsonObject {
  return {
    type: 'stdio',
    command: process.execPath,
    args: [packagePath(installedCliScript), 'agent', 'mcp', directory],
  };
}

// Project files are committed and shared, so they name node and a path relative to the project folder. The server
// starts in the project folder, and `agent mcp` without a directory uses it.
function portableServerConfig(root: string, target: McpTarget): JsonObject {
  const installed = findInstalledPackage(root) ?? path.join(root, 'node_modules/loadwise');
  const relative = path.relative(root, path.join(installed, installedCliScript)).split(path.sep).join('/');
  const script = target.projectVariable ? `${target.projectVariable}/${relative}` : relative;
  const args = [script, 'agent', 'mcp'];
  return { type: 'stdio', command: 'node', args: target.projectVariable ? [...args, target.projectVariable] : args };
}

function serverEntry(root: string, target: McpTarget): JsonObject {
  const { type, ...launch } = target.global ? mcpServerConfig(root) : portableServerConfig(root, target);
  return target.withType ? { type, ...launch } : launch;
}

// The nearest node_modules/loadwise at or above the project, as for a hoisted workspace install.
function findInstalledPackage(root: string): string | undefined {
  let directory = path.resolve(root);
  for (;;) {
    const installed = path.join(directory, 'node_modules/loadwise');
    if (fs.existsSync(path.join(installed, 'agent/hooks/check-edited-file.mjs'))) return installed;
    const parent = path.dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function targetFile(root: string, target: { file: string; global?: boolean }): string {
  // Cline documents CLINE_MCP_SETTINGS_PATH as an override for its settings file.
  if (target.global) return process.env.CLINE_MCP_SETTINGS_PATH ?? path.join(os.homedir(), target.file);
  const filename = path.join(root, target.file);
  const rel = path.relative(realTarget(root), realTarget(filename));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel))
    throw new Error(`Refusing to write ${target.file} outside project root: ${filename}`);
  return filename;
}

function readJsonObject(filename: string): JsonObject | undefined {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(filename, 'utf8'));
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function readText(filename: string): string | undefined {
  return fs.existsSync(filename) ? fs.readFileSync(filename, 'utf8') : undefined;
}

function writeOrRemove(filename: string, text: string): void {
  if (text.trim() === '' || text.trim() === '{}') {
    unlinkWithRetry(filename);
    return;
  }
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  writeFileAtomic(filename, text);
}

function detectIndent(text: string): string {
  return /^([ \t]+)"/m.exec(text)?.[1] ?? '  ';
}

// Applies `edit` to the parsed file and writes it back only when the content changed. A file that is not a JSON
// object is reported and left alone. Returns the file name when it was written or removed.
function updateJsonFile(
  filename: string,
  action: IntegrationAction,
  edit: (value: JsonObject) => void,
): string | undefined {
  const text = readText(filename);
  if (text === undefined && action === 'off') return undefined;
  const value = text === undefined ? {} : readJsonObject(filename);
  if (!value) {
    console.warn(`Skipped ${filename}: it is not a valid JSON object. Fix it and rerun npx loadwise agent init.`);
    return undefined;
  }
  const before = JSON.stringify(value);
  edit(value);
  if (JSON.stringify(value) === before) return undefined;
  writeOrRemove(filename, JSON.stringify(value, null, text === undefined ? 2 : detectIndent(text)) + '\n');
  return filename;
}

function childObject(parent: JsonObject, key: string): JsonObject {
  const existing = parent[key];
  if (isObject(existing)) return existing;
  const created: JsonObject = {};
  parent[key] = created;
  return created;
}

function dropIfEmpty(parent: JsonObject, key: string): void {
  const value = parent[key];
  if ((isObject(value) && Object.keys(value).length === 0) || (Array.isArray(value) && value.length === 0))
    delete parent[key];
}

function isOurHook(hook: unknown): boolean {
  return (
    isObject(hook) &&
    [hook.command, hook.bash].some((command) => typeof command === 'string' && command.includes(hookScript))
  );
}

function withoutOurFlatHook(settings: JsonObject, event: string): void {
  const hooks = settings.hooks;
  if (!isObject(hooks) || !Array.isArray(hooks[event])) return;
  hooks[event] = hooks[event].filter((hook: unknown) => !isOurHook(hook));
  dropIfEmpty(hooks, event);
  dropIfEmpty(settings, 'hooks');
  // `version` alone is not worth keeping in a file Loadwise created.
  if (Object.keys(settings).join() === 'version') delete settings.version;
}

function withOurFlatHook(settings: JsonObject, target: HookTarget): void {
  settings.version ??= 1;
  const hooks = childObject(settings, 'hooks');
  const groups = hooks[target.event];
  const existing: unknown[] = Array.isArray(groups) ? groups : [];
  const ours = existing.filter(isOurHook);
  if (ours.length === 1 && JSON.stringify(ours[0]) === JSON.stringify(target.handler)) return;
  hooks[target.event] = [...existing.filter((hook: unknown) => !isOurHook(hook)), target.handler];
}

function withoutOurHook(settings: JsonObject, event: string): void {
  const hooks = settings.hooks;
  if (!isObject(hooks) || !Array.isArray(hooks[event])) return;
  hooks[event] = hooks[event].flatMap((group: unknown) => {
    if (!isObject(group) || !Array.isArray(group.hooks) || !group.hooks.some(isOurHook)) return [group];
    // Ours is written in a group of its own; keep anything a user added beside it.
    const remaining = group.hooks.filter((hook: unknown) => !isOurHook(hook));
    return remaining.length ? [{ ...group, hooks: remaining }] : [];
  });
  dropIfEmpty(hooks, event);
  dropIfEmpty(settings, 'hooks');
}

// Every supported format nests handlers as `hooks.<event>[{ matcher, hooks: [handler] }]`.
function withOurHook(settings: JsonObject, target: HookTarget): void {
  const ourGroup = { matcher: target.matcher, hooks: [target.handler] };
  const existingGroups = isObject(settings.hooks) ? settings.hooks[target.event] : undefined;
  const ourGroups = Array.isArray(existingGroups)
    ? existingGroups.filter(
        (group: unknown) => isObject(group) && Array.isArray(group.hooks) && group.hooks.some(isOurHook),
      )
    : [];
  if (ourGroups.length === 1 && JSON.stringify(ourGroups[0]) === JSON.stringify(ourGroup)) return;
  withoutOurHook(settings, target.event);
  const hooks = childObject(settings, 'hooks');
  const groups = hooks[target.event];
  hooks[target.event] = [...(Array.isArray(groups) ? groups : []), ourGroup];
}

// JSON string escapes are valid in TOML basic strings.
function tomlValue(value: unknown): string {
  return Array.isArray(value) ? `[${value.map((item) => JSON.stringify(item)).join(', ')}]` : JSON.stringify(value);
}

function tomlBlock(entry: JsonObject): string {
  const lines = Object.entries(entry).map(([key, value]) => `${key} = ${tomlValue(value)}`);
  return [`[mcp_servers.${serverName}]`, ...lines].join('\n') + '\n';
}

interface TextRange {
  start: number;
  end: number;
}

// The delimiter of a multi-line string still open at the end of `line`, given the one open at its start.
function openMultilineString(line: string, openDelimiter: string | undefined): string | undefined {
  let delimiter = openDelimiter;
  let index = 0;
  while (index < line.length) {
    if (delimiter) {
      if (delimiter === '"""' && line[index] === '\\') index += 2;
      else if (line.startsWith(delimiter, index)) {
        delimiter = undefined;
        index += 3;
      } else index += 1;
      continue;
    }
    const character = line[index];
    if (character === '#') break;
    if (line.startsWith('"""', index) || line.startsWith("'''", index)) {
      delimiter = line.slice(index, index + 3);
      index += 3;
    } else if (character === '"' || character === "'") {
      index += 1;
      while (index < line.length && line[index] !== character)
        index += character === '"' && line[index] === '\\' ? 2 : 1;
      index += 1;
    } else index += 1;
  }
  return delimiter;
}

interface TomlLine {
  text: string;
  start: number;
  end: number;
  // False for a line that begins inside a multi-line string, which is never a table header or a key.
  startsOutsideString: boolean;
}

function tomlLines(text: string): TomlLine[] {
  const lines: TomlLine[] = [];
  let openDelimiter: string | undefined;
  for (let start = 0; start < text.length;) {
    const newline = text.indexOf('\n', start);
    const end = newline < 0 ? text.length : newline + 1;
    const lineText = text.slice(start, end);
    lines.push({ text: lineText, start, end, startsOutsideString: openDelimiter === undefined });
    openDelimiter = openMultilineString(lineText, openDelimiter);
    start = end;
  }
  return lines;
}

// The `[mcp_servers.loadwise]` table runs from its header to the next table header, ignoring bracket lines that are
// part of a multi-line string.
function ownTomlTable(lines: TomlLine[]): TextRange | undefined {
  const header = new RegExp(`^\\[mcp_servers\\.${serverName}\\][ \\t]*\\r?\\n?$`);
  const headerIndex = lines.findIndex((line) => line.startsOutsideString && header.test(line.text));
  if (headerIndex < 0) return undefined;
  const next = lines.slice(headerIndex + 1).find((line) => line.startsOutsideString && /^[ \t]*\[/.test(line.text));
  return { start: lines[headerIndex].start, end: next ? next.start : lines[lines.length - 1].end };
}

function withTomlTable(text: string, table: TextRange | undefined, block: string): string {
  if (!table) return text.replace(/\n*$/, text.trim() ? '\n\n' : '') + block;
  const rest = text.slice(table.end);
  // Removal also drops the blank line that separated the table from the one before it.
  const before = block ? text.slice(0, table.start) : text.slice(0, table.start).replace(/\n\n+$/, '\n');
  return before + block + (block && rest ? '\n' : '') + rest;
}

// Codex keeps MCP servers in TOML. Loadwise owns one `[mcp_servers.loadwise]` table and edits only that table's text.
function updateTomlFile(filename: string, action: IntegrationAction, entry: JsonObject): string | undefined {
  const text = readText(filename) ?? '';
  const lines = tomlLines(text);
  const table = ownTomlTable(lines);
  const outside = lines
    .filter((line) => line.startsOutsideString && !(table && line.start >= table.start && line.start < table.end))
    .map((line) => line.text)
    .join('');
  if (new RegExp(`\\b${serverName}\\b`).test(outside)) {
    console.warn(`Skipped ${filename}: it defines ${serverName} in a form agent init does not edit.`);
    return undefined;
  }
  const block = action === 'on' ? tomlBlock(entry) : '';
  const current = table ? text.slice(table.start, table.end) : '';
  if (current.trimEnd() === block.trimEnd()) return undefined;
  writeOrRemove(filename, withTomlTable(text, table, block));
  return filename;
}

// The removed Claude Code plugin ran the same hook; adding the project hook too would check every edit twice.
function legacyPluginEnabled(root: string): boolean {
  const settingsFiles = [
    path.join(root, '.claude/settings.json'),
    path.join(root, '.claude/settings.local.json'),
    path.join(os.homedir(), '.claude/settings.json'),
  ];
  return settingsFiles.some((filename) => {
    const enabled = readJsonObject(filename)?.enabledPlugins;
    return isObject(enabled) && enabled[legacyPluginId] === true;
  });
}

function removeLegacyClaudeCommand(root: string, written: string[]): void {
  const filename = targetFile(root, { file: legacyCommandFile });
  const existing = readText(filename);
  if (existing === undefined) return;
  if (!existing.includes(legacyCommandMarker) && !existing.includes(legacyCommandDescription)) {
    console.warn(`Left ${filename} in place: it is not a command that loadwise installed.`);
    return;
  }
  unlinkWithRetry(filename);
  written.push(`Removed ${filename}`);
}

function scriptContent(script: ScriptHook): string {
  const launch = hookCommand(script.toolMode);
  const lines = [
    '#!/bin/sh',
    `${scriptMarker} (managed by npx loadwise agent init)`,
    '# Runs from the project root; the launcher finds the installed hook script and stays silent without one.',
    'cd "$(dirname "$0")/../.." 2>/dev/null',
  ];
  if (script.fallbackOutput === undefined) return [...lines, `exec ${launch}`, ''].join('\n');
  return [
    ...lines,
    `output=$(${launch})`,
    `if [ -n "$output" ]; then printf '%s\n' "$output"; else printf '%s\n' '${script.fallbackOutput}'; fi`,
    '',
  ].join('\n');
}

function setUpScriptHook(
  root: string,
  tool: AgentTool,
  script: ScriptHook,
  action: IntegrationAction,
  written: string[],
): void {
  const filename = targetFile(root, script);
  const existing = readText(filename);
  if (existing === undefined && action === 'off') return;
  if (existing !== undefined && !existing.includes(scriptMarker)) {
    console.warn(`Left ${filename} in place: it is not a hook that loadwise installed.`);
    return;
  }
  if (action === 'off') {
    unlinkWithRetry(filename);
    written.push(`Removed the loadwise hook ${filename}`);
    return;
  }
  const content = scriptContent(script);
  if (existing === content) return;
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  writeFileAtomic(filename, content);
  fs.chmodSync(filename, 0o755);
  written.push(`Wrote ${filename}: ${tool.name} PostToolUse hook script`);
}

function setUpHook(root: string, tool: AgentTool, action: IntegrationAction, written: string[]): void {
  for (const script of tool.scripts ?? []) setUpScriptHook(root, tool, script, action, written);
  if (tool.id === 'claude' && action === 'off') removeLegacyClaudeCommand(root, written);
  const target = tool.hook;
  if (!target) return;
  if (tool.id === 'claude' && action === 'on' && legacyPluginEnabled(root)) {
    console.warn(
      `The ${legacyPluginId} Claude Code plugin is still enabled and runs the same hook. Run /plugin uninstall loadwise in Claude Code, then rerun npx loadwise agent init.`,
    );
    return;
  }
  const filename = updateJsonFile(targetFile(root, target), action, (file) => {
    const settings = target.shape === 'root' ? { hooks: file } : file;
    if (target.shape === 'flat') {
      if (action === 'on') withOurFlatHook(settings, target);
      else withoutOurFlatHook(settings, target.event);
    } else if (action === 'on') withOurHook(settings, target);
    else withoutOurHook(settings, target.event);
  });
  if (filename)
    written.push(
      action === 'on'
        ? `Wrote ${filename}: ${tool.name} ${target.event} hook (matcher ${target.matcher}) running ${String(target.handler.command ?? target.handler.bash)}`
        : `Removed the loadwise hook from ${filename}`,
    );
}

function setUpMcp(root: string, tool: AgentTool, action: IntegrationAction, written: string[]): void {
  const target = tool.mcp;
  if (!target) return;
  const filename = targetFile(root, target);
  const entry = serverEntry(root, target);
  const changed =
    target.format === 'toml'
      ? updateTomlFile(filename, action, entry)
      : updateJsonFile(filename, action, (value) => {
          if (action === 'on') {
            childObject(value, 'mcpServers')[serverName] = entry;
            return;
          }
          const servers = value.mcpServers;
          if (!isObject(servers)) return;
          delete servers[serverName];
          dropIfEmpty(value, 'mcpServers');
        });
  if (!changed) return;
  written.push(
    action === 'on'
      ? `Wrote ${changed}: ${tool.name} MCP server ${serverName} = ${JSON.stringify(entry)}`
      : `Removed MCP server ${serverName} from ${changed}`,
  );
}

interface IntegrationOptions {
  hooks?: IntegrationAction;
  mcp?: IntegrationAction;
  // Tools to configure even without their project folder.
  tools?: string[];
  // Also write configuration that only exists outside the project.
  global?: boolean;
}

function isDetected(root: string, tool: AgentTool, options: IntegrationOptions): boolean {
  if (!tool.detect || options.tools?.includes(tool.id)) return true;
  return tool.detect.some((relative) => fs.existsSync(path.join(root, relative)));
}

function isSelected(
  root: string,
  tool: AgentTool,
  options: IntegrationOptions,
  action: IntegrationAction,
  part: 'hook' | 'mcp',
): boolean {
  // A file in the user's home folder is only touched by removal when `--global` asks for it.
  if (part === 'mcp' && tool.mcp?.global)
    return options.global === true || (action === 'on' && isDetected(root, tool, options));
  // Removal cleans every project file Loadwise may have written, whether or not the folder is still in use.
  return action === 'off' || isDetected(root, tool, options);
}

function coverageSummary(root: string, options: IntegrationOptions): string[] {
  const covered: string[] = [];
  const skipped: string[] = [];
  for (const tool of agentTools) {
    const hookOn = Boolean(tool.hook ?? tool.scripts) && options.hooks === 'on' && isDetected(root, tool, options);
    const mcpOn = Boolean(tool.mcp) && options.mcp === 'on' && isSelected(root, tool, options, 'on', 'mcp');
    if (!isDetected(root, tool, options) && !mcpOn) {
      skipped.push(`${tool.name} (--tools ${tool.id})`);
      continue;
    }
    const parts = [hookOn && 'hook', mcpOn && 'MCP'];
    const enabled = parts.filter((part): part is string => typeof part === 'string');
    if (enabled.length) covered.push(`${tool.name} (${enabled.join(', ')})`);
  }
  const lines: string[] = [];
  if (covered.length) lines.push('Configured: ' + covered.join(', ') + '.');
  if (skipped.length) lines.push('Not detected, add with: ' + skipped.join(', ') + '.');
  return lines;
}

// Returns one line per file it wrote or removed, then which tools were covered. A missing action skips that part.
function setUpIntegrations(root: string, options: IntegrationOptions): string[] {
  const unknown = options.tools?.filter((id) => !toolIds.includes(id) || id === 'claude');
  if (unknown?.length) throw new Error('--tools accepts copilot, gemini, codex, cursor, devin and cline.');
  // Only setting up needs the install; removal works without it.
  if ((options.hooks === 'on' || options.mcp === 'on') && !findInstalledPackage(root)) {
    console.warn(installHint);
    return setUpIntegrations(root, {
      ...options,
      hooks: options.hooks === 'on' ? undefined : options.hooks,
      mcp: options.mcp === 'on' ? undefined : options.mcp,
    });
  }
  const written: string[] = [];
  for (const tool of agentTools) {
    if (options.hooks && isSelected(root, tool, options, options.hooks, 'hook'))
      setUpHook(root, tool, options.hooks, written);
    if (options.mcp && isSelected(root, tool, options, options.mcp, 'mcp')) setUpMcp(root, tool, options.mcp, written);
  }
  if (options.hooks === 'on' || options.mcp === 'on') written.push(...coverageSummary(root, options));
  return written;
}

export { mcpServerConfig, setUpIntegrations };
export type { IntegrationAction };

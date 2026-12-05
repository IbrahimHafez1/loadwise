// Helpers shared by the GitLab CI, Azure Pipelines, CircleCI and Bitbucket Pipelines checks: a
// YAML parse that reads only the tree, script line positions, shell quoting analysis for variables
// that reach eval or inline code, and image tag checks.
import { isMap, isScalar, isSeq, LineCounter, parseAllDocuments, Scalar } from 'yaml';
import type { YAMLMap } from 'yaml';
import type { FileFinding } from '../types/file-finding.js';

// Parse errors that still leave a usable document tree.
const tolerableErrors = new Set(['DUPLICATE_KEY', 'KEY_OVER_1024_CHARS', 'TAG_RESOLVE_FAILED']);

type Report = (ruleId: string, offset: number, message: string) => void;

interface CiDocuments {
  roots: YAMLMap[];
  report: Report;
  findings: FileFinding[];
}

// Every mapping document of the file; a GitLab `spec:` header is a separate document.
function parseCiDocuments(text: string): CiDocuments | undefined {
  const lineCounter = new LineCounter();
  // Read only the parse tree; aliases and custom tags such as `!reference` are not expanded.
  const documents = parseAllDocuments(text, { lineCounter, prettyErrors: false });
  if (!Array.isArray(documents)) return undefined;
  if (documents.some((document) => document.errors.some(({ code }) => !tolerableErrors.has(code)))) return undefined;
  const roots = documents.flatMap((document) => (isMap(document.contents) ? [document.contents] : []));
  const findings: FileFinding[] = [];
  function report(ruleId: string, offset: number, message: string) {
    const { line, col } = lineCounter.linePos(offset);
    findings.push({ ruleId, line, column: col, message });
  }
  return { roots, report, findings };
}

function sortFindings(findings: FileFinding[]): FileFinding[] {
  return findings.sort((first, second) => first.line - second.line || (first.column ?? 0) - (second.column ?? 0));
}

function isStringScalar(node: unknown): node is Scalar<string> {
  return isScalar(node) && typeof node.value === 'string';
}

function stringNode(node: unknown): Scalar<string> | undefined {
  return isStringScalar(node) && node.range ? node : undefined;
}

function mapNode(node: unknown): YAMLMap | undefined {
  return isMap(node) ? node : undefined;
}

// The values of a mapping, such as the jobs under `jobs:`.
function mapValues(node: unknown): unknown[] {
  return isMap(node) ? node.items.map(({ value }) => value) : [];
}

// A script is one string or a list of strings; GitLab also allows one level of nested lists.
function scriptStrings(node: unknown): Scalar<string>[] {
  const single = stringNode(node);
  if (single) return [single];
  if (!isSeq(node)) return [];
  return node.items.flatMap((item) => (isSeq(item) ? item.items : [item])).flatMap((item) => stringNode(item) ?? []);
}

// Every mapping that is a list item, such as a step, without recursion so a deeply nested file
// cannot overflow the stack.
function listItemMaps(root: unknown): YAMLMap[] {
  const maps: YAMLMap[] = [];
  const pending: [unknown, boolean][] = [[root, false]];
  for (let entry = pending.pop(); entry; entry = pending.pop()) {
    const [node, isListItem] = entry;
    if (isMap(node)) {
      if (isListItem) maps.push(node);
      for (const { value } of node.items) pending.push([value, false]);
    } else if (isSeq(node)) for (const item of node.items) pending.push([item, true]);
  }
  return maps;
}

interface ScriptLine {
  line: string;
  // Source offset of the line's first character, or of the scalar when the line cannot be placed.
  offset: number;
  placed: boolean;
}

// A literal block keeps its lines verbatim in the source, so each one is found right after the last.
// Other scalar styles can fold or escape lines; their findings point at the scalar.
function scriptLines(node: Scalar<string>, text: string): ScriptLine[] {
  const [start, end] = node.range ?? [0, 0];
  const lines = node.value.split('\n');
  if (node.type !== Scalar.BLOCK_LITERAL && lines.length > 1)
    return lines.map((line) => ({ line, offset: start, placed: false }));
  const source = text.slice(start, end);
  let cursor = 0;
  return lines.map((line) => {
    const found = line ? source.indexOf(line, cursor) : -1;
    if (found < 0) return { line, offset: start, placed: false };
    cursor = found + line.length;
    return { line, offset: start + found, placed: true };
  });
}

const unquoted = 0;
const singleQuoted = 1;
const doubleQuoted = 2;
// Escaped characters and the text of a command substitution, which neither the shell nor eval
// re-reads as part of the outer command.
const masked = 3;

function quoteStates(line: string): Uint8Array {
  const states = new Uint8Array(line.length);
  let state = unquoted;
  let substitutionEnd: string | undefined;
  for (let index = 0; index < line.length; index++) {
    const character = line[index];
    if (substitutionEnd) {
      states[index] = masked;
      if (character === substitutionEnd) substitutionEnd = undefined;
    } else if (state === singleQuoted) {
      states[index] = singleQuoted;
      if (character === "'") state = unquoted;
    } else if (character === '\\') {
      states[index] = masked;
      if (index + 1 < line.length) states[++index] = masked;
    } else if (character === '`' || (character === '$' && line[index + 1] === '(')) {
      states[index] = masked;
      substitutionEnd = character === '`' ? '`' : ')';
    } else if (state === doubleQuoted) {
      states[index] = doubleQuoted;
      if (character === '"') state = unquoted;
    } else if (character === "'" || character === '"') {
      state = character === "'" ? singleQuoted : doubleQuoted;
      states[index] = state;
    }
  }
  return states;
}

// `eval` re-parses all its arguments; `sh -c`, `python -c`, `node -e` and similar parse only the
// next argument as code, while later arguments are data.
const codeSink = new RegExp(
  [
    String.raw`(?<![\w.-])(?:(eval)(?=\s)`,
    String.raw`((?:ba|da|k|z|a)?sh\s+-[abd-z]*c[a-z]*|python[\d.]*\s+-c|node(?:js)?\s+(?:-e|--eval|-p|--print)|ruby\s+-e|perl\s+-[a-df-z]*e|php\s+-r|(?:pwsh|powershell)(?:\.exe)?\s+-(?:command|c))(?=\s))`,
  ].join('|'),
  'gi',
);
const commandPosition = /(?:[;&|({]|\b(?:then|do|else|exec|sudo|time|command|builtin))\s*$/;
const commandEnd = new Set([';', '&', '|', ')']);
const wordEnd = new Set([' ', '\t', ';', '&', '|', '<', '>', '(', ')']);
const lookBehind = 32;

function isUnquoted(states: Uint8Array, index: number): boolean {
  return states[index] === unquoted;
}

// `eval` must start a command; inside an echo or a string it is just a word.
function startsCommand(line: string, index: number, firstWord: number): boolean {
  return index === firstWord || commandPosition.test(line.slice(Math.max(firstWord, index - lookBehind), index));
}

function endOfCommand(line: string, states: Uint8Array, from: number): number {
  for (let index = from; index < line.length; index++) {
    if (!isUnquoted(states, index)) continue;
    if (commandEnd.has(line[index]) || (line[index] === '#' && /\s/.test(line[index - 1]))) return index;
  }
  return line.length;
}

function nextWord(line: string, states: Uint8Array, from: number): [number, number] {
  let start = from;
  while (start < line.length && /\s/.test(line[start])) start++;
  let end = start;
  while (end < line.length && !(isUnquoted(states, end) && wordEnd.has(line[end]))) end++;
  return [start, end];
}

interface ShellInjection {
  index: number;
  variable: string;
  sink: string;
}

// Untrusted variables the shell expands into text that eval or an interpreter then parses as code.
// A reference in single quotes or escaped with a backslash stays literal and is not reported.
function shellInjections(line: string, untrustedVariable: RegExp): ShellInjection[] {
  const states = quoteStates(line);
  const firstWord = line.length - line.trimStart().length;
  const injections: ShellInjection[] = [];
  const sinks = new RegExp(codeSink.source, codeSink.flags);
  for (let match = sinks.exec(line); match; match = sinks.exec(line)) {
    if (!isUnquoted(states, match.index) || (match[1] && !startsCommand(line, match.index, firstWord))) continue;
    const afterSink = match.index + match[0].length;
    const [start, end] = match[1]
      ? [afterSink, endOfCommand(line, states, afterSink)]
      : nextWord(line, states, afterSink);
    for (const variable of line.slice(start, end).matchAll(untrustedVariable)) {
      const index = start + variable.index;
      if (states[index] === unquoted || states[index] === doubleQuoted)
        injections.push({ index, variable: variable[1], sink: match[0].replaceAll(/\s+/g, ' ') });
    }
    // Later sinks inside the same command are already covered, which keeps the scan linear.
    sinks.lastIndex = Math.max(sinks.lastIndex, end);
  }
  return injections;
}

function shellInjectionMessage({ variable, sink }: ShellInjection): string {
  return `\`$${variable}\` holds text the commit or branch author controls, and \`${sink}\` parses it as code, so the author can inject commands. Pass it as a separate argument or read it from the environment inside the script.`;
}

// Reports each untrusted variable that a script line hands to eval or inline code.
function reportShellInjections(
  scripts: Scalar<string>[],
  text: string,
  untrustedVariable: RegExp,
  ruleId: string,
  report: Report,
): void {
  for (const script of scripts) {
    for (const { line, offset, placed } of scriptLines(script, text)) {
      for (const injection of shellInjections(line, untrustedVariable))
        report(ruleId, placed ? offset + injection.index : offset, shellInjectionMessage(injection));
    }
  }
}

// "has no tag" or "uses the :latest tag" for a mutable image reference; undefined when it is
// pinned, built from a variable or names a digest.
function mutableImageProblem(image: string): string | undefined {
  if (!image || image.includes('$') || image.includes('@')) return undefined;
  const tag = image.slice(image.lastIndexOf('/') + 1).split(':')[1];
  if (tag && tag.toLowerCase() !== 'latest') return undefined;
  return tag ? 'uses the :latest tag' : 'has no tag';
}

// An `image:` value is a string or a map with `name:`.
function imageNode(node: unknown): Scalar<string> | undefined {
  return stringNode(node) ?? (isMap(node) ? stringNode(node.get('name', true)) : undefined);
}

function reportMutableImage(node: unknown, ruleId: string, platform: string, report: Report): void {
  const image = imageNode(node);
  const problem = image && mutableImageProblem(image.value.trim());
  if (!image?.range || !problem) return;
  report(
    ruleId,
    image.range[0],
    `${platform} image "${image.value.trim()}" ${problem}, so the job can run different code with this pipeline's secrets on a later run. Pin a version tag, or a digest for reproducible builds.`,
  );
}

export {
  listItemMaps,
  mapNode,
  mapValues,
  parseCiDocuments,
  reportMutableImage,
  reportShellInjections,
  scriptStrings,
  shellInjections,
  sortFindings,
  stringNode,
};
export type { Report };

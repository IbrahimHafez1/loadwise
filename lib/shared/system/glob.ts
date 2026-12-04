// One glob dialect for every loadwise pattern (config ignore and overrides, workspace package lists, entry-point
// paths named by tool configs): `*` matches within a folder, `**` any depth, `?` one character and `{a,b}`
// alternatives. Tool configs such as mocha also expand `[abc]`, `[a-z]` and `[!abc]` classes, so their callers
// opt in; loadwise's own config keeps brackets literal for folder names such as Next.js `[id]`.
import { normalizeSlashes } from './posix-path.js';

const MAX_BRACE_DEPTH = 8;

type GlobOptions = { characterClasses?: boolean };

type CharacterClass = { end: number; source: string };

// A class never matches a slash. Empty, slash-holding or invalid classes such as `[!]` or `[z-a]` stay literal.
function characterClassAt(pattern: string, start: number, options: GlobOptions): CharacterClass | undefined {
  if (!options.characterClasses || pattern[start] !== '[') return;
  const end = pattern.indexOf(']', start + 1);
  if (end <= start + 1) return;
  const body = pattern.slice(start + 1, end);
  const negated = body.startsWith('!') || body.startsWith('^');
  const members = negated ? body.slice(1) : body;
  if (!members || members.includes('/')) return;
  // A leading hyphen stays literal rather than starting a range from the added slash.
  const memberSource = members.replaceAll(/[\\[^]/g, '\\$&').replace(/^-/, String.raw`\-`);
  const classSource = negated ? `[^/${memberSource}]` : `(?!/)[${memberSource}]`;
  try {
    new RegExp(classSource);
  } catch {
    return;
  }
  return { end, source: classSource };
}

// Maps each opening brace that has a closing brace to whether it is a real alternation group. Braces nested
// deeper than MAX_BRACE_DEPTH stay paired but literal, so their commas and closers never alter an outer group.
// Braces inside a character class are class members, not groups.
function pairBraces(pattern: string, options: GlobOptions = {}): Map<number, boolean> {
  const closeOfOpen = new Map<number, number>();
  const openIndexes: number[] = [];
  for (let index = 0; index < pattern.length; index++) {
    const characterClass = characterClassAt(pattern, index, options);
    if (characterClass) index = characterClass.end;
    else if (pattern[index] === '{') openIndexes.push(index);
    else if (pattern[index] === '}' && openIndexes.length) closeOfOpen.set(openIndexes.pop() ?? index, index);
  }
  // Unmatched openings stay literal and must not count toward the nesting depth of real pairs.
  const pairs = new Map<number, boolean>();
  const pairedCloses: number[] = [];
  for (let index = 0; index < pattern.length; index++) {
    if (closeOfOpen.has(index)) {
      pairs.set(index, pairedCloses.length < MAX_BRACE_DEPTH);
      pairedCloses.push(closeOfOpen.get(index) ?? index);
    } else if (pairedCloses.at(-1) === index) pairedCloses.pop();
  }
  return pairs;
}

function globSource(rawPattern: string, options: GlobOptions = {}) {
  const pattern = rawPattern.replaceAll(/(?:\*\*\/)+/g, '**/').replaceAll(/\*{3,}/g, '**');
  let source = '';
  const bracePairs = pairBraces(pattern, options);
  const openBraceIsGroup: boolean[] = [];
  for (let index = 0; index < pattern.length; index++) {
    const character = pattern[index];
    const characterClass = characterClassAt(pattern, index, options);
    if (characterClass) {
      source += characterClass.source;
      index = characterClass.end;
    } else if (character === '*' && pattern[index + 1] === '*') {
      const slashFollows = pattern[index + 2] === '/';
      source += slashFollows ? '(?:.*/)?' : '.*';
      index += slashFollows ? 2 : 1;
    } else if (character === '*') source += '[^/]*';
    else if (character === '?') source += '[^/]';
    else if (character === '{' && bracePairs.has(index)) {
      const isGroup = bracePairs.get(index) === true;
      openBraceIsGroup.push(isGroup);
      source += isGroup ? '(?:' : String.raw`\{`;
    } else if (character === ',' && openBraceIsGroup.at(-1)) source += '|';
    else if (character === '}' && openBraceIsGroup.length) {
      source += openBraceIsGroup.pop() ? ')' : String.raw`\}`;
    } else source += character.replaceAll(/[.+^$[\]\\(){}|]/g, '\\$&');
  }
  return source;
}

function globExpression(pattern: string, options: GlobOptions = {}) {
  return new RegExp(`^${globSource(pattern, options)}$`);
}

function normalizeGlob(pattern: string) {
  return normalizeSlashes(pattern).replace(/^\.\//, '').replace(/\/$/, '');
}

function globOrDescendant(pattern: string) {
  return new RegExp(`^(?:${globSource(pattern)})(?:/|$)`);
}

// A pattern also matches everything below a folder it names, so "generated" and "generated/**"
// agree.
function createGlobMatcher(patterns: readonly string[]) {
  if (!patterns.length) return () => false;
  const expressions = patterns.map((pattern) => globOrDescendant(normalizeGlob(pattern)));
  return function matches(relativeFile: string) {
    for (const expression of expressions) {
      if (expression.test(relativeFile)) return true;
    }
    return false;
  };
}

type IgnorePattern = string | { include: string };

function anchoredSegments(pattern: string): RegExp[] {
  const segments: RegExp[] = [];
  for (const segment of pattern.split('/')) {
    // Double stars and brace alternatives spanning a slash can consume multiple segments.
    if (segment.includes('**') || pairBraces(segment).size < [...segment.matchAll(/\{/g)].length) break;
    segments.push(globExpression(segment));
  }
  return segments;
}

// Config ignores apply the last matching rule. Prune an excluded directory only when none of the
// later exceptions can reach it. Anchored segments rule out unrelated subtrees.
function createIgnoreMatcher(patterns: readonly IgnorePattern[]): (relativeFile: string, subtree?: boolean) => boolean {
  if (patterns.every((pattern): pattern is string => typeof pattern === 'string')) return createGlobMatcher(patterns);
  const rules = patterns
    .map((pattern) => {
      const include = typeof pattern !== 'string';
      const normalized = normalizeGlob(include ? pattern.include : pattern);
      return {
        pattern: globOrDescendant(normalized),
        includeSegments: include ? anchoredSegments(normalized) : undefined,
      };
    })
    .reverse();
  return (relativeFile, subtree = false) => {
    const segments = subtree && relativeFile ? relativeFile.split('/') : [];
    let reachableException = false;
    for (const { pattern, includeSegments } of rules) {
      if (pattern.test(relativeFile)) return includeSegments === undefined && !reachableException;
      if (
        subtree &&
        includeSegments &&
        segments.every((segment, index) => includeSegments[index]?.test(segment) !== false)
      ) {
        reachableException = true;
      }
    }
    return false;
  };
}

export { createGlobMatcher, createIgnoreMatcher, globExpression };
export type { IgnorePattern };

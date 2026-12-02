// One glob dialect for every loadwise pattern (config ignore and overrides, workspace package lists): `*` matches
// within a folder, `**` any depth, `?` one character and `{a,b}` alternatives.
const MAX_BRACE_DEPTH = 8;

// Maps each opening brace that has a closing brace to whether it is a real alternation group. Braces nested
// deeper than MAX_BRACE_DEPTH stay paired but literal, so their commas and closers never alter an outer group.
function pairBraces(pattern: string): Map<number, boolean> {
  const closeOfOpen = new Map<number, number>();
  const openIndexes: number[] = [];
  for (let index = 0; index < pattern.length; index++) {
    if (pattern[index] === '{') openIndexes.push(index);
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

function globSource(rawPattern: string) {
  const pattern = rawPattern.replaceAll(/(?:\*\*\/)+/g, '**/').replaceAll(/\*{3,}/g, '**');
  let source = '';
  const bracePairs = pairBraces(pattern);
  const openBraceIsGroup: boolean[] = [];
  for (let index = 0; index < pattern.length; index++) {
    const character = pattern[index];
    if (character === '*' && pattern[index + 1] === '*') {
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

function globExpression(pattern: string) {
  return new RegExp(`^${globSource(pattern)}$`);
}

// A pattern also matches everything below a folder it names, so "generated" and "generated/**"
// agree.
function createGlobMatcher(patterns: readonly string[]) {
  if (!patterns.length) return () => false;
  const expressions = patterns.map((pattern: string) => {
    const normalized = pattern.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/$/, '');
    return new RegExp(`^(?:${globSource(normalized)})(?:/|$)`);
  });
  return function matches(relativeFile: string) {
    for (const expression of expressions) {
      if (expression.test(relativeFile)) return true;
    }
    return false;
  };
}

export { createGlobMatcher, globExpression };

// The paths running code can take: what each one holds, and where a jump carries it.
import { ts } from '../performance/engine/compiler.js';
import { unwrapExpression } from '../shared/analysis/ast-semantics.js';
import { isLoop } from './react-state-setter.js';
import type { CaseValue } from './switch-fallthrough.js';
import type { IterationStatement, Node } from 'typescript';

// What a path has changed so far, and which values of the running `switch` can be on it.
interface Path {
  facts: Set<object>;
  entries: ReadonlySet<CaseValue>;
}

type JumpKind = 'break' | 'continue' | 'return' | 'throw';

// `return` and `throw` have no target statement.
interface Jump {
  kind: JumpKind;
  target: Node | undefined;
}

// The paths that have jumped and not yet arrived, joined for each place they are going.
type Exits = Record<JumpKind, Map<Node | undefined, Path>>;

function noExits(): Exits {
  return { break: new Map(), continue: new Map(), return: new Map(), throw: new Map() };
}

// Sets of entry values are shared rather than copied while they agree, as a `switch` can accumulate many.
function joinPaths(paths: Path[]): Path {
  const facts = new Set(paths.flatMap((path) => [...path.facts]));
  const [first, ...others] = new Set(paths.map((path) => path.entries));
  const entries = first && others.length === 0 ? first : new Set(paths.flatMap((path) => [...path.entries]));
  return { facts, entries };
}

function addExit(exits: Exits, { kind, target }: Jump, path: Path) {
  const waiting = exits[kind].get(target);
  exits[kind].set(target, waiting ? joinPaths([waiting, path]) : path);
}

function takeExit(exits: Exits, { kind, target }: Jump): Path | undefined {
  const path = exits[kind].get(target);
  exits[kind].delete(target);
  return path;
}

function exitPaths(exits: Exits): Path[] {
  return Object.values(exits).flatMap((paths) => [...paths.values()]);
}

function forwardExits(from: Exits, to: Exits, carried: (path: Path) => Path) {
  for (const kind of ['break', 'continue', 'return', 'throw'] as const)
    for (const [target, path] of from[kind]) addExit(to, { kind, target }, carried(path));
}

function jumpOf(node: Node): Jump | undefined {
  if (ts.isReturnStatement(node)) return { kind: 'return', target: undefined };
  if (ts.isThrowStatement(node)) return { kind: 'throw', target: undefined };
  const isBreak = ts.isBreakStatement(node);
  if (!isBreak && !ts.isContinueStatement(node)) return;
  const label = node.label?.text;
  let target = ts.findAncestor(node.parent, (ancestor) => {
    if (label !== undefined) return ts.isLabeledStatement(ancestor) && ancestor.label.text === label;
    return isLoop(ancestor) || (isBreak && ts.isSwitchStatement(ancestor));
  });
  // `continue label` starts the next pass of the loop that the label names.
  while (!isBreak && target && ts.isLabeledStatement(target)) target = target.statement;
  return { kind: isBreak ? 'break' : 'continue', target };
}

// A `for...of` over a literal list of at most one element has no later pass. Any other loop may have one.
function mayRepeat(loop: IterationStatement): boolean {
  if (!ts.isForOfStatement(loop)) return true;
  const list = unwrapExpression(loop.expression);
  return !ts.isArrayLiteralExpression(list) || list.elements.length > 1 || list.elements.some(ts.isSpreadElement);
}

export { addExit, exitPaths, forwardExits, joinPaths, jumpOf, mayRepeat, noExits, takeExit };
export type { Exits, Path };

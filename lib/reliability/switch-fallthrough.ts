// Which `case` entries can run on into the next one or reach the end of the `switch`.
import { ts } from '../performance/engine/compiler.js';
import { unwrapExpression } from '../shared/analysis/ast-semantics.js';
import { isLoop, isStableBinding } from './react-state-setter.js';
import { walkNodes } from './walk.js';
import type { CaseBlock, CaseOrDefaultClause, Expression, IfStatement, Node } from 'typescript';
import type { CheckerAdapter, SymbolAdapter } from '../shared/types.js';

// The value of a literal `case` label; `undefined` for `default` and anything computed.
type CaseValue = string | number | undefined;

// A switched binding. Its value inside a `case` is its label only while nothing reassigns it.
interface Subject {
  symbol: object;
  isStable: boolean;
  checker: CheckerAdapter;
}

function literalValue(expression: Node): CaseValue {
  const node = unwrapExpression(expression);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) {
    const operand = literalValue(node.operand);
    return typeof operand === 'number' ? -operand : undefined;
  }
}

// An imported `const` is a live view of a binding that nothing can write.
function isImportedConst(symbol: SymbolAdapter, checker: CheckerAdapter): boolean {
  if (!(symbol.flags & ts.SymbolFlags.Alias)) return false;
  const declaration = checker.getAliasedSymbol(symbol).valueDeclaration;
  if (!declaration || !ts.isVariableDeclaration(declaration)) return false;
  return (declaration.parent.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const;
}

function switchSubject(caseBlock: CaseBlock, checker: CheckerAdapter): Subject | undefined {
  const expression = unwrapExpression(caseBlock.parent.expression);
  if (!ts.isIdentifier(expression)) return;
  const symbol = checker.getSymbolAtLocation(expression);
  if (!symbol) return;
  const isStable = isStableBinding(expression, checker) || isImportedConst(symbol, checker);
  return { symbol, checker, isStable };
}

function isSubject(node: Node, { symbol, checker }: Subject): boolean {
  return ts.isIdentifier(node) && checker.getSymbolAtLocation(node) === symbol;
}

function readsSubject(condition: Expression, subject: Subject): boolean {
  let isRead = false;
  walkNodes(condition, (node: Node) => {
    isRead ||= isSubject(node, subject);
  });
  return isRead;
}

// What `condition` says for each value of the subject. Only a comparison with a literal of the same type is decided;
// anything else is unknown. The condition is read once, however many values enter it.
function decisionOf(condition: Expression, subject: Subject): (value: CaseValue) => boolean | undefined {
  const unknown = () => undefined;
  const node = unwrapExpression(condition);
  if (!subject.isStable || !ts.isBinaryExpression(node)) return unknown;
  const operands = [node.left, node.right].map((operand) => unwrapExpression(operand));
  const isSubjectOperand = operands.map((operand) => isSubject(operand, subject));
  if (!isSubjectOperand.includes(true)) return unknown;
  const literals = operands.map((operand) => literalValue(operand));
  const operator = node.operatorToken.kind;
  return (value) => {
    const [left, right] = literals.map((literal, side) => (isSubjectOperand[side] ? value : literal));
    if (left === undefined || right === undefined || typeof left !== typeof right) return;
    return compare(operator, left, right);
  };
}

function compare(operator: number, left: string | number, right: string | number): boolean | undefined {
  switch (operator) {
    case ts.SyntaxKind.EqualsEqualsToken:
    case ts.SyntaxKind.EqualsEqualsEqualsToken:
      return left === right;
    case ts.SyntaxKind.ExclamationEqualsToken:
    case ts.SyntaxKind.ExclamationEqualsEqualsToken:
      return left !== right;
    case ts.SyntaxKind.LessThanToken:
      return left < right;
    case ts.SyntaxKind.LessThanEqualsToken:
      return left <= right;
    case ts.SyntaxKind.GreaterThanToken:
      return left > right;
    case ts.SyntaxKind.GreaterThanEqualsToken:
      return left >= right;
    default:
      // Any other operator leaves the comparison unknown.
      return;
  }
}

// A `case` ending this way never runs on into the next one.
function endsInJump(statements: readonly Node[], isJump: (node: Node) => boolean = isAnyJump): boolean {
  const last = statements[statements.length - 1];
  if (!last) return false;
  if (ts.isBlock(last)) return endsInJump(last.statements, isJump);
  return isJump(last);
}

function isLoopOrSwitchJump(node: Node): boolean {
  return ts.isBreakStatement(node) || ts.isContinueStatement(node);
}

function isFunctionExit(node: Node): boolean {
  return ts.isReturnStatement(node) || ts.isThrowStatement(node);
}

function isAnyJump(node: Node): boolean {
  return isLoopOrSwitchJump(node) || isFunctionExit(node);
}

function containsJump(node: Node, isJump: (node: Node) => boolean): boolean {
  if (ts.isFunctionLike(node)) return false;
  return isJump(node) || Boolean(ts.forEachChild(node, (child) => containsJump(child, isJump) || undefined));
}

// Whether a `case` can hand control to the code after its `switch` or to the next pass of a loop around it.
function mayJumpToCaller(node: Node, clause: Node = node): boolean {
  if (ts.isBreakStatement(node) || ts.isContinueStatement(node)) {
    // A labeled jump goes to its label; a plain one to the nearest loop, or for `break` the nearest `switch`.
    const target = ts.findAncestor(node.parent, (ancestor) => {
      if (node.label) return ts.isLabeledStatement(ancestor) && ancestor.label.text === node.label.text;
      return isLoop(ancestor) || (ts.isBreakStatement(node) && ts.isSwitchStatement(ancestor));
    });
    return !target || target.pos < clause.pos || target.end > clause.end;
  }
  if (ts.isFunctionLike(node)) return false;
  return ts.forEachChild(node, (child) => mayJumpToCaller(child, clause) || undefined) ?? false;
}

// Whether what a `case` holds can be seen after the `switch`. A `return` or `throw` takes it away from there unless
// more of the function runs first, and a clause that runs on hands it to the next one.
function reachesSwitchExit(clause: CaseOrDefaultClause, isLast: boolean, canLeave: boolean): boolean {
  if (mayJumpToCaller(clause)) return true;
  if (!canLeave && containsJump(clause, isFunctionExit)) return true;
  return isLast && !endsInJump(clause.statements);
}

// The entering values that get past an `if`. A condition that does not read the switched binding may go either way.
// One that does must be shown to let the value run on.
function valuesPassing(statement: IfStatement, values: Set<CaseValue>, subject: Subject | undefined) {
  const thenJumps = endsInJump([statement.thenStatement]);
  const elseJumps = Boolean(statement.elseStatement && endsInJump([statement.elseStatement]));
  if (thenJumps && elseJumps) return new Set<CaseValue>();
  if ((!thenJumps && !elseJumps) || !subject || !readsSubject(statement.expression, subject)) return values;
  // Running on needs the condition to pick the branch that does not jump.
  const decide = decisionOf(statement.expression, subject);
  return new Set([...values].filter((value) => decide(value) === elseJumps));
}

// Each guard narrows what the next one sees, so two guards can together stop every value.
function survivingValues(statements: readonly Node[], values: Set<CaseValue>, subject: Subject | undefined) {
  let surviving = values;
  for (const statement of statements) {
    if (surviving.size === 0) break;
    if (ts.isBlock(statement)) surviving = survivingValues(statement.statements, surviving, subject);
    else if (ts.isIfStatement(statement)) surviving = valuesPassing(statement, surviving, subject);
  }
  return surviving;
}

// Whether `return` and `throw` in this `switch` leave `root` without running more of it first.
function leavesOutright(caseBlock: CaseBlock, root: Node): boolean {
  return !ts.findAncestor(caseBlock, (node) => {
    if (node === root) return 'quit';
    return ts.isFunctionLike(node) || (ts.isTryStatement(node) && Boolean(node.finallyBlock));
  });
}

// What runs on from one `case` into the next: the values that entered, and for each fact which of them carry it.
interface Fallthrough {
  values: Set<CaseValue>;
  holders: Map<object, Set<CaseValue>>;
}

function noFallthrough(): Fallthrough {
  return { values: new Set(), holders: new Map() };
}

// A value matching this label starts here, holding what had happened by the time it matched.
function enterClause({ values, holders }: Fallthrough, label: CaseValue, held: Set<object>) {
  values.add(label);
  for (const fact of held) {
    const holding = holders.get(fact);
    if (holding) holding.add(label);
    else holders.set(fact, new Set([label]));
  }
}

function removeStopped(holding: Set<CaseValue>, surviving: Set<CaseValue>) {
  for (const value of holding) if (!surviving.has(value)) holding.delete(value);
}

// `facts` are held at the end of the clause and `written` are those its own statements produced for every value.
function leaveClause(
  { values, holders }: Fallthrough,
  clause: CaseOrDefaultClause,
  subject: Subject | undefined,
  facts: Set<object>,
  written: Set<object>,
): Fallthrough {
  const surviving = survivingValues(clause.statements, values, subject);
  if (endsInJump(clause.statements) || surviving.size === 0) return noFallthrough();
  const next: Fallthrough = { values: surviving, holders: new Map() };
  for (const fact of facts) {
    const holding = (!written.has(fact) && holders.get(fact)) || new Set(values);
    if (surviving !== values) removeStopped(holding, surviving);
    if (holding.size > 0) next.holders.set(fact, holding);
  }
  return next;
}

export { enterClause, leaveClause, leavesOutright, literalValue, noFallthrough, reachesSwitchExit, switchSubject };

// Metamorphic checks for rule fixtures: meaning-preserving rewrites of a rule's positive and
// negative fixtures must keep the positive finding counts and the negatives quiet. A rule opts in
// with one `testRuleVariants` call that lists the transforms it applies and why it excludes the
// others.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import type {
  CompilerHost,
  CompilerOptions,
  Expression,
  Identifier,
  Node,
  Program,
  SourceFile,
  Statement,
  TypeChecker,
} from 'typescript';
import { packagePath } from '../../lib/shared/package-root.js';
import type {
  RuleVariantSpec,
  TransformId,
  VariantFinding,
  VariantOutcome,
  VariantRunner,
} from '../types/rule-variants.js';

interface Edit {
  start: number;
  end: number;
  text: string;
}

interface TransformOptions {
  shadow?: string;
  commonJsDefaultModules?: readonly string[];
}

interface TransformInput extends TransformOptions {
  source: string;
  fileName: string;
}

interface Transform {
  title: string;
  apply(input: TransformInput): string;
}

interface BindingView {
  sourceFile: SourceFile;
  checker: TypeChecker;
  program: Program;
}

interface VariantProject {
  files: Readonly<Record<string, string>>;
  main: string;
  options?: CompilerOptions;
  /** Directory the files live in; rules that read package.json look there on disk. */
  root?: string;
}

const transformIds: readonly TransformId[] = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

// Each shadow is a real runtime binding: a `declare const` would still read the global at runtime.
const shadowDeclarations: Readonly<Record<string, string>> = {
  process:
    'const process = { env: Object.create(null), exitCode: 0, on() {}, once() {}, prependOnceListener() {}, exit() {} };',
  undefined: 'const undefined = [];',
  window: 'const window = {};',
  location: "const location = { hash: '#top', search: '', pathname: '/', href: '/' };",
  document: "const document = { cookie: '', referrer: '', write() {} };",
  localStorage: 'const localStorage = { setItem() {}, getItem() {} };',
};

function applyEdits(source: string, edits: readonly Edit[]): string {
  const sorted = [...edits].sort((left, right) => left.start - right.start || left.end - right.end);
  let output = '';
  let cursor = 0;
  for (const edit of sorted) {
    assert.ok(edit.start >= cursor, `overlapping transform edits at ${edit.start}`);
    output += source.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return output + source.slice(cursor);
}

function parse({ source, fileName }: TransformInput): SourceFile {
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
}

function forEachDescendant(node: Node, visit: (node: Node) => void): void {
  ts.forEachChild(node, (child) => {
    visit(child);
    forEachDescendant(child, visit);
  });
}

function hasAncestor(node: Node, predicate: (node: Node) => boolean): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) if (predicate(parent)) return true;
  return false;
}

const bindingOptions: CompilerOptions = {
  noLib: true,
  noResolve: true,
  allowJs: true,
  jsx: ts.JsxEmit.Preserve,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  types: [],
};

// A program over one file with no lib and no module resolution: enough to resolve local bindings.
function bindingView(source: string, fileName = 'main.ts'): BindingView {
  const filePath = path.resolve(packagePath('test/performance/virtual-project'), fileName);
  const isTarget = (name: string) => path.resolve(name) === filePath;
  // A minimal host: `ts.createCompilerHost` costs more than the whole single-file program.
  const host: CompilerHost = {
    getSourceFile: (name, version) => (isTarget(name) ? ts.createSourceFile(name, source, version, true) : undefined),
    getDefaultLibFileName: () => 'lib.d.ts',
    writeFile: () => {},
    getCurrentDirectory: () => path.dirname(filePath),
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: isTarget,
    readFile: (name) => (isTarget(name) ? source : undefined),
  };
  const program = ts.createProgram([filePath], bindingOptions, host);
  const sourceFile = program.getSourceFile(filePath);
  assert.ok(sourceFile);
  return { sourceFile, checker: program.getTypeChecker(), program };
}

const syntaxErrorCache = new Map<string, number>();

function syntaxErrorCount(source: string, fileName: string): number {
  const key = `${fileName}\0${source}`;
  const cached = syntaxErrorCache.get(key);
  if (cached !== undefined) return cached;
  const { program, sourceFile } = bindingView(source, fileName);
  const count = program.getSyntacticDiagnostics(sourceFile).length;
  syntaxErrorCache.set(key, count);
  return count;
}

// T1: `a.b(x)` becomes `((a).b)(x)`; a parenthesized member call keeps its `this`.
function parenthesizeCalls(input: TransformInput): string {
  const sourceFile = parse(input);
  const opens = new Map<number, number>();
  const closes = new Map<number, number>();
  const bump = (counts: Map<number, number>, position: number) => counts.set(position, (counts.get(position) ?? 0) + 1);
  const wrap = (node: Expression) => {
    if (ts.isParenthesizedExpression(node) || node.kind === ts.SyntaxKind.SuperKeyword) return;
    if (node.kind === ts.SyntaxKind.ImportKeyword) return;
    bump(opens, node.getStart(sourceFile));
    bump(closes, node.end);
  };
  forEachDescendant(sourceFile, (node) => {
    const isCall = ts.isCallExpression(node) && !ts.isOptionalChain(node);
    if (!isCall && !ts.isNewExpression(node)) return;
    // Decorator syntax allows no call on a parenthesized expression.
    if (ts.isDecorator(node.parent)) return;
    const callee = node.expression;
    // `(require)('m')` is no longer a CommonJS import to bundlers; T7 covers require.
    if (ts.isIdentifier(callee) && callee.text === 'require') return;
    wrap(callee);
    if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) wrap(callee.expression);
  });
  const positions = [...new Set([...opens.keys(), ...closes.keys()])].sort((left, right) => left - right);
  const edits = positions.map((position) => ({
    start: position,
    end: position,
    text: ')'.repeat(closes.get(position) ?? 0) + '('.repeat(opens.get(position) ?? 0),
  }));
  return applyEdits(input.source, edits);
}

function identifierNames(sourceFile: SourceFile): Set<string> {
  const names = new Set<string>();
  forEachDescendant(sourceFile, (node) => {
    if (ts.isIdentifier(node)) names.add(node.text);
  });
  return names;
}

function reserveAlias(occupied: Set<string>, base: string): string {
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}${suffix}`;
    if (occupied.has(candidate)) continue;
    occupied.add(candidate);
    return candidate;
  }
}

function sameSymbol(identifier: Identifier, target: ts.Symbol, checker: TypeChecker): boolean {
  const parent = identifier.parent;
  if (ts.isShorthandPropertyAssignment(parent) && parent.name === identifier)
    return checker.getShorthandAssignmentValueSymbol(parent) === target;
  if (ts.isExportSpecifier(parent) && (parent.propertyName ?? parent.name) === identifier)
    return checker.getExportSpecifierLocalTargetSymbol(parent) === target;
  return checker.getSymbolAtLocation(identifier) === target;
}

function renameEdit(identifier: Identifier, alias: string): Edit {
  const parent = identifier.parent;
  const start = identifier.getStart();
  if (ts.isShorthandPropertyAssignment(parent) && parent.name === identifier)
    return { start, end: identifier.end, text: `${identifier.text}: ${alias}` };
  if (ts.isExportSpecifier(parent) && !parent.propertyName)
    return { start, end: identifier.end, text: `${alias} as ${identifier.text}` };
  return { start, end: identifier.end, text: alias };
}

// T2: `import { x } from 'm'` becomes `import { x as x2 } from 'm'`, and every use of the binding
// is renamed.
function aliasNamedImports(input: TransformInput): string {
  const { sourceFile, checker } = bindingView(input.source, input.fileName);
  const occupied = identifierNames(sourceFile);
  const edits: Edit[] = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const specifier of bindings.elements) {
      if (specifier.propertyName) continue;
      const target = checker.getSymbolAtLocation(specifier.name);
      if (!target) continue;
      const alias = reserveAlias(occupied, specifier.name.text);
      edits.push({
        start: specifier.name.getStart(),
        end: specifier.name.end,
        text: `${specifier.name.text} as ${alias}`,
      });
      forEachDescendant(sourceFile, (node) => {
        if (!ts.isIdentifier(node) || node === specifier.name || node.text !== specifier.name.text) return;
        if (sameSymbol(node, target, checker)) edits.push(renameEdit(node, alias));
      });
    }
  }
  return applyEdits(input.source, edits);
}

// T3: `{ key: v, short, method() {} }` becomes `{ 'key': v, 'short': short, 'method'() {} }`.
function quoteObjectKeys(input: TransformInput): string {
  const sourceFile = parse(input);
  const edits: Edit[] = [];
  forEachDescendant(sourceFile, (node) => {
    if (!ts.isObjectLiteralExpression(node)) return;
    for (const property of node.properties) {
      const name = property.name;
      // `__proto__: v` sets the prototype and the shorthand `{ __proto__ }` does not.
      if (!name || !ts.isIdentifier(name) || name.text === '__proto__') continue;
      const quoted = `'${name.text}'`;
      const text = ts.isShorthandPropertyAssignment(property) ? `${quoted}: ${name.text}` : quoted;
      edits.push({ start: name.getStart(sourceFile), end: name.end, text });
    }
  });
  return applyEdits(input.source, edits);
}

function allowsBracketAccess(node: ts.PropertyAccessExpression): boolean {
  if (ts.isPrivateIdentifier(node.name)) return false;
  let chainTop: Expression = node;
  while (ts.isPropertyAccessExpression(chainTop.parent) && chainTop.parent.expression === chainTop)
    chainTop = chainTop.parent;
  const parent = chainTop.parent;
  if (ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent) || ts.isJsxClosingElement(parent))
    return parent.tagName !== chainTop;
  return !hasAncestor(node, (ancestor) => ts.isHeritageClause(ancestor) || ts.isDecorator(ancestor));
}

// T4: `a.b` becomes `a['b']`, and `a?.b` becomes `a?.['b']`.
function bracketMemberAccess(input: TransformInput): string {
  const sourceFile = parse(input);
  const edits: Edit[] = [];
  forEachDescendant(sourceFile, (node) => {
    if (!ts.isPropertyAccessExpression(node) || !allowsBracketAccess(node)) return;
    const optional = node.questionDotToken ? '?.' : '';
    edits.push({ start: node.expression.end, end: node.name.end, text: `${optional}['${node.name.text}']` });
  });
  return applyEdits(input.source, edits);
}

function declaredNames(statement: Statement): string[] {
  if (!ts.isVariableStatement(statement)) return [];
  const names: string[] = [];
  const collect = (name: ts.BindingName) => {
    if (ts.isIdentifier(name)) names.push(name.text);
    else for (const element of name.elements) if (!ts.isOmittedExpression(element)) collect(element.name);
  };
  for (const declaration of statement.declarationList.declarations) collect(declaration.name);
  return names;
}

function isDirective(statement: Statement): boolean {
  return ts.isExpressionStatement(statement) && ts.isStringLiteral(statement.expression);
}

function allowsInsertionAfter(statement: Statement): boolean {
  if (ts.isImportDeclaration(statement) || ts.isImportEqualsDeclaration(statement)) return false;
  // A statement between overload signatures and their implementation breaks the overload set.
  return !(ts.isFunctionDeclaration(statement) && !statement.body);
}

// T5: after each statement, an uncalled arrow that would end the process, throw, or add an error
// listener to every variable declared so far in the block. It never runs, so it must not change
// any finding.
function addUncalledSuppressors(input: TransformInput): string {
  const sourceFile = parse(input);
  const edits: Edit[] = [];
  const occupiedNames = identifierNames(sourceFile);
  let counter = 0;
  const visitBlock = (statements: ts.NodeArray<Statement>) => {
    const names: string[] = [];
    let inPrologue = true;
    for (const statement of statements) {
      if (inPrologue && isDirective(statement)) continue;
      inPrologue = false;
      names.push(...declaredNames(statement));
      if (!allowsInsertionAfter(statement)) continue;
      let name: string;
      do {
        counter += 1;
        name = `loadwiseUnused${counter}`;
      } while (occupiedNames.has(name));
      const listeners = names.map((name) => `${name}.on('error', () => {}); `).join('');
      const separator = input.source[statement.end - 1] === ';' ? ' ' : '\n';
      const text = `${separator}const ${name} = () => { ${listeners}process.exit(1); throw new Error('x'); };`;
      edits.push({ start: statement.end, end: statement.end, text });
    }
  };
  visitBlock(sourceFile.statements);
  forEachDescendant(sourceFile, (node) => {
    if (ts.isBlock(node)) visitBlock(node.statements);
  });
  return applyEdits(input.source, edits);
}

function isPrologue(statement: Statement): boolean {
  return ts.isImportDeclaration(statement) || ts.isImportEqualsDeclaration(statement) || isDirective(statement);
}

function isMemberName(node: Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node;
  if (ts.isQualifiedName(parent)) return parent.right === node;
  if (ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent))
    return parent.name === node;
  return ts.isBindingElement(parent) && parent.propertyName === node;
}

// An identifier that reads `name` with no declaration in the file, so it resolves to the global.
function readsGlobal(source: string, fileName: string, name: string): boolean {
  const { sourceFile, checker } = bindingView(source, fileName);
  let found = false;
  forEachDescendant(sourceFile, (node) => {
    if (found || !ts.isIdentifier(node) || node.text !== name || isMemberName(node)) return;
    found = !checker.getSymbolAtLocation(node)?.declarations?.length;
  });
  return found;
}

// T6 for one global: the shadow goes after the directives and imports, and a file with no import
// or export becomes a module so the shadow cannot clash with the global declaration.
function shadowGlobal(input: TransformInput, name: string): string {
  const declaration = shadowDeclarations[name];
  assert.ok(declaration, `no T6 shadow for ${name}; add it to the shadow table`);
  if (!readsGlobal(input.source, input.fileName, name)) return input.source;
  const sourceFile = parse(input);
  const statements = sourceFile.statements;
  const firstBody = statements.findIndex((statement) => !isPrologue(statement));
  const prologueEnd = firstBody === -1 ? statements.length : firstBody;
  const position = prologueEnd === 0 ? 0 : statements[prologueEnd - 1].end;
  const text = position === 0 ? `${declaration}\n` : `\n${declaration}`;
  const shadowed = applyEdits(input.source, [{ start: position, end: position, text }]);
  return ts.isExternalModule(sourceFile) ? shadowed : `${shadowed}\nexport {};`;
}

function requireStatements(
  declaration: ts.ImportDeclaration,
  commonJsDefaultModules: readonly string[],
): string | undefined {
  if (!ts.isStringLiteral(declaration.moduleSpecifier)) return undefined;
  const module = declaration.moduleSpecifier.getText();
  const clause = declaration.importClause;
  if (!clause) return `require(${module});`;
  if (clause.isTypeOnly) return undefined;
  const bindings = clause.namedBindings;
  const hasNamedDefault =
    bindings &&
    ts.isNamedImports(bindings) &&
    bindings.elements.some((element) => !element.isTypeOnly && element.propertyName?.text === 'default');
  // Only a declared CommonJS interop default is known to equal the whole require result.
  if ((clause.name || hasNamedDefault) && !commonJsDefaultModules.includes(declaration.moduleSpecifier.text))
    return undefined;
  const lines: string[] = [];
  if (clause.name) lines.push(`const ${clause.name.text} = require(${module});`);
  if (bindings && ts.isNamespaceImport(bindings)) lines.push(`const ${bindings.name.text} = require(${module});`);
  if (bindings && ts.isNamedImports(bindings)) {
    const values = bindings.elements.filter((element) => !element.isTypeOnly);
    const types = bindings.elements.filter((element) => element.isTypeOnly);
    if (types.length > 0)
      lines.unshift(`import { ${types.map((element) => element.getText()).join(', ')} } from ${module};`);
    const defaults = values.filter((element) => element.propertyName?.text === 'default');
    for (const element of defaults) lines.push(`const ${element.name.text} = require(${module});`);
    const named = values
      .filter((element) => !defaults.includes(element))
      .map((element) =>
        element.propertyName ? `${element.propertyName.getText()}: ${element.name.text}` : element.name.text,
      );
    if (named.length > 0) lines.push(`const { ${named.join(', ')} } = require(${module});`);
  }
  return lines.join('\n');
}

// T7: ESM imports become `require` calls with the same local names. A file left with no import or
// export stays a module so its top-level names keep module scope.
function importsToRequire(input: TransformInput): string {
  const sourceFile = parse(input);
  const edits: Edit[] = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const text = requireStatements(statement, input.commonJsDefaultModules ?? []);
    if (text !== undefined) edits.push({ start: statement.getStart(sourceFile), end: statement.end, text });
  }
  if (edits.length === 0) return input.source;
  const converted = applyEdits(input.source, edits);
  return ts.isExternalModule(parse({ source: converted, fileName: input.fileName }))
    ? converted
    : `${converted}\nexport {};`;
}

const transforms: Readonly<Record<TransformId, Transform>> = {
  T1: { title: 'parenthesized callees and receivers', apply: parenthesizeCalls },
  T2: { title: 'aliased named imports', apply: aliasNamedImports },
  T3: { title: 'quoted object-literal keys', apply: quoteObjectKeys },
  T4: { title: 'bracket member access', apply: bracketMemberAccess },
  T5: { title: 'uncalled nested suppressor', apply: addUncalledSuppressors },
  T6: { title: 'local shadow of a global', apply: (input) => input.source },
  T7: { title: 'CommonJS require', apply: importsToRequire },
};

function transformTitle(id: TransformId): string {
  return transforms[id].title;
}

// The transformed source, or undefined when the transform changes nothing in it.
function applyTransform(
  id: TransformId,
  source: string,
  fileName = 'main.ts',
  options: TransformOptions = {},
): string | undefined {
  const input = { source, fileName, ...options };
  const output = id === 'T6' ? shadowGlobal(input, options.shadow ?? '') : transforms[id].apply(input);
  return output === source ? undefined : output;
}

function countOf(run: VariantRunner, rule: string, source: string): { count: number; findings: VariantFinding[] } {
  const findings = run(source).filter((finding) => finding.ruleId === rule);
  return { count: findings.length, findings };
}

function describeFindings(findings: readonly VariantFinding[]): string {
  return findings.length === 0 ? 'none' : findings.map((finding) => `line ${finding.line ?? '?'}`).join(', ');
}

function validateSpec(spec: RuleVariantSpec): void {
  for (const id of transformIds) {
    const applied = spec.transforms.includes(id);
    const reason = spec.excluded[id];
    assert.ok(
      applied !== (reason !== undefined),
      `${spec.rule}: ${id} must be either applied or excluded with a reason`,
    );
    if (reason !== undefined) assert.ok(reason.trim().length > 0, `${spec.rule}: ${id} needs an exclusion reason`);
  }
  if (spec.transforms.includes('T6'))
    assert.ok(spec.shadows && spec.shadows.length > 0, `${spec.rule}: T6 needs the globals to shadow`);
}

interface Fixture {
  kind: 'positive' | 'negative';
  index: number;
  source: string;
  expected: number;
}

interface Variant {
  label: string;
  transform: TransformId;
  fixture: Fixture;
  shadow?: string;
}

function variantsOf(spec: RuleVariantSpec, fixtures: readonly Fixture[]): Variant[] {
  const variants: Variant[] = [];
  for (const transform of spec.transforms) {
    for (const fixture of fixtures) {
      if (transform === 'T5' && fixture.kind === 'negative') continue;
      const label = `${transform} ${fixture.kind} ${fixture.index}`;
      if (transform !== 'T6') variants.push({ label, transform, fixture });
      else
        for (const shadow of spec.shadows ?? [])
          variants.push({ label: `T6[${shadow}] ${fixture.kind} ${fixture.index}`, transform, fixture, shadow });
    }
  }
  return variants;
}

function report(
  spec: RuleVariantSpec,
  variant: Variant,
  transformed: string,
  expected: number,
  findings: VariantFinding[],
) {
  const shadow = variant.shadow ? ` of ${variant.shadow}` : '';
  return [
    `${spec.rule} ${variant.label}: expected ${expected} finding(s), got ${findings.length} (${describeFindings(findings)}).`,
    '--- original',
    variant.fixture.source,
    `--- ${variant.transform} (${transformTitle(variant.transform)}${shadow})`,
    transformed,
  ].join('\n');
}

function runVariant(spec: RuleVariantSpec, variant: Variant, fileName: string): VariantOutcome {
  const { label, transform, fixture } = variant;
  const transformed = applyTransform(transform, fixture.source, fileName, {
    shadow: variant.shadow,
    commonJsDefaultModules: spec.commonJsDefaultModules,
  });
  const retainedCount = spec.retainedFindings?.[label];
  if (retainedCount !== undefined)
    assert.ok(
      transformed !== undefined &&
        Number.isInteger(retainedCount) &&
        retainedCount > 0 &&
        retainedCount <= fixture.expected,
      `${spec.rule} ${label}: retained finding count needs an applicable variant and a positive integer within the baseline count`,
    );
  if (transformed === undefined)
    return {
      label,
      transform,
      status: 'not-applicable',
      detail: `${transformTitle(transform)} changes nothing in this fixture`,
    };
  if (syntaxErrorCount(transformed, fileName) > syntaxErrorCount(fixture.source, fileName))
    return {
      label,
      transform,
      status: 'fail',
      detail: `harness bug: ${transform} produced invalid syntax\n${transformed}`,
    };
  const expected = transform === 'T6' ? (retainedCount ?? 0) : fixture.expected;
  const { count, findings } = countOf(spec.run, spec.rule, transformed);
  const status = count === expected ? 'pass' : 'count-mismatch';
  return {
    label,
    transform,
    status,
    detail: status === 'pass' ? '' : report(spec, variant, transformed, expected, findings),
  };
}

/** Runs every baseline and variant of `spec` and returns their outcomes; registers no tests. */
function runRuleVariants(spec: RuleVariantSpec): VariantOutcome[] {
  validateSpec(spec);
  const fileName = spec.fileName ?? 'main.ts';
  const outcomes: VariantOutcome[] = [];
  const fixtures: Fixture[] = [];
  const kinds = [
    ['positive', spec.positives],
    ['negative', spec.negatives],
  ] as const;
  for (const [kind, sources] of kinds) {
    sources.forEach((source, index) => {
      const { count, findings } = countOf(spec.run, spec.rule, source);
      const label = `baseline ${kind} ${index}`;
      const ok = kind === 'positive' ? count > 0 : count === 0;
      const detail = ok
        ? ''
        : `${spec.rule} ${label}: the untransformed fixture has ${count} finding(s) (${describeFindings(findings)}).\n${source}`;
      outcomes.push({ label, transform: 'baseline', status: ok ? 'pass' : 'count-mismatch', detail });
      if (ok) fixtures.push({ kind, index, source, expected: count });
    });
  }
  const variants = variantsOf(spec, fixtures);
  for (const label of Object.keys(spec.retainedFindings ?? {}))
    assert.ok(
      variants.some(
        (variant) => variant.label === label && variant.transform === 'T6' && variant.fixture.kind === 'positive',
      ),
      `${spec.rule} ${label}: retained finding count needs an existing positive T6 variant`,
    );
  const variantOutcomes = variants.map((variant) => runVariant(spec, variant, fileName));
  for (const transform of spec.transforms) {
    const own = variantOutcomes.filter((outcome) => outcome.transform === transform);
    if (own.some((outcome) => outcome.status !== 'not-applicable')) continue;
    outcomes.push({
      label: `${transform} coverage`,
      transform,
      status: 'fail',
      detail: `${spec.rule}: ${transform} (${transformTitle(transform)}) changes no fixture. Add a fixture it changes, or exclude it with a reason.`,
    });
  }
  return [...outcomes, ...variantOutcomes].map((outcome) => {
    const gap = spec.todo?.[outcome.label];
    if (outcome.status !== 'not-applicable' || gap === undefined) return outcome;
    return {
      ...outcome,
      status: 'fail',
      detail: `known gap is no longer applicable: ${outcome.detail} (${gap})`,
    };
  });
}

/**
 * Registers one test per rule with a subtest per baseline and variant. A variant listed in
 * `spec.todo` accepts finding-count mismatches. A passing test emits a diagnostic asking for the
 * entry to be removed, so a rule fix does not have to land together with the harness.
 */
function testRuleVariants(spec: RuleVariantSpec): void {
  test(`${spec.rule} keeps its findings under meaning-preserving rewrites`, async (t) => {
    const outcomes = runRuleVariants(spec);
    const todo = spec.todo ?? {};
    const labels = new Set(outcomes.map((outcome) => outcome.label));
    const unknown = Object.keys(todo).filter((label) => !labels.has(label));
    await t.test('todo entries name existing variants', () => assert.deepEqual(unknown, []));
    for (const outcome of outcomes) {
      const gap = todo[outcome.label];
      if (outcome.status === 'not-applicable') {
        await t.test(outcome.label, { skip: `not applicable: ${outcome.detail}` }, () => {});
      } else if (outcome.status === 'count-mismatch' && gap !== undefined) {
        await t.test(outcome.label, { todo: gap }, () => assert.fail(outcome.detail));
      } else {
        await t.test(outcome.label, (subtest) => {
          if (outcome.status === 'pass' && gap !== undefined)
            subtest.diagnostic(`now passes: remove its todo entry (${gap})`);
          assert.equal(outcome.status, 'pass', outcome.detail);
        });
      }
    }
  });
}

const libraryCache = new Map<string, SourceFile>();

function cachedLibraryHost(
  options: CompilerOptions,
  overlay: ReadonlyMap<string, string>,
  directories: ReadonlySet<string>,
): CompilerHost {
  const host = ts.createCompilerHost(options, true);
  const original = { ...host };
  const libraries = path.resolve(path.dirname(ts.getDefaultLibFilePath(options)));
  const isLibrary = (name: string) => path.resolve(name).startsWith(libraries + path.sep);
  host.readFile = (name) => overlay.get(path.resolve(name)) ?? (isLibrary(name) ? original.readFile(name) : undefined);
  host.fileExists = (name) => overlay.has(path.resolve(name)) || (isLibrary(name) && original.fileExists(name));
  host.directoryExists = (name) => directories.has(path.resolve(name)) || path.resolve(name) === libraries;
  host.realpath = (name) => name;
  host.getSourceFile = (name, version, ...rest) => {
    const text = overlay.get(path.resolve(name));
    if (text !== undefined) return ts.createSourceFile(name, text, version, true);
    if (!isLibrary(name)) return undefined;
    // Lib files never change, so programs share them as the language service does.
    const key = `${JSON.stringify(version)}:${path.resolve(name)}`;
    const cached = libraryCache.get(key) ?? original.getSourceFile(name, version, ...rest);
    if (cached) libraryCache.set(key, cached);
    return cached;
  };
  return host;
}

/**
 * Builds a program from in-memory files with the defaults of `withProgram`, sharing the parsed
 * lib files across calls so a table of variants stays fast.
 */
function withVariantProgram<Result>(
  project: VariantProject,
  callback: (program: Program, sourceFile: SourceFile) => Result,
): Result {
  const root = project.root ?? packagePath('test/performance/virtual-project');
  const options: CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    allowJs: true,
    skipLibCheck: true,
    types: [],
    lib: ['lib.es2022.d.ts'],
    ...project.options,
  };
  const overlay = new Map(Object.entries(project.files).map(([name, text]) => [path.resolve(root, name), text]));
  const directories = new Set<string>();
  for (const file of overlay.keys())
    for (let directory = path.dirname(file); directory !== path.dirname(directory); directory = path.dirname(directory))
      directories.add(directory);
  const roots = [...overlay.keys()].filter(
    (name) => !name.includes(`${path.sep}node_modules${path.sep}`) && /\.[cm]?[jt]sx?$/.test(name),
  );
  const program = ts.createProgram(roots, options, cachedLibraryHost(options, overlay, directories));
  const sourceFile = program.getSourceFile(path.resolve(root, project.main));
  assert.ok(sourceFile, `no source file ${project.main}`);
  return callback(program, sourceFile);
}

export { applyTransform, bindingView, runRuleVariants, testRuleVariants, transformIds, withVariantProgram };

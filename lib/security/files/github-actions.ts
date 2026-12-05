// GitHub Actions checks for workflow files (.github/workflows/*.yml) and composite action metadata
// (action.yml): untrusted event text expanded into scripts, pull_request_target or workflow_run
// workflows that check out the pull request's code, and third-party actions on a mutable ref.
import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml';
import type { Document, Scalar, YAMLMap } from 'yaml';
import type { FileFinding } from '../types/file-finding.js';
import { normalizeSlashes } from '../../shared/system/posix-path.js';

const workflowPath = /(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i;
const actionMetadataName = /(?:^|\/)action\.ya?ml$/i;
// Event fields that whoever opens the issue, pull request, comment or commit fully controls
// (GitHub Security Lab's list of untrusted input). Expressions are case-insensitive.
const untrustedContext = new RegExp(
  [
    String.raw`github\.event\.(?:issue|pull_request|discussion)\.(?:title|body)`,
    String.raw`github\.event\.(?:comment|review|review_comment)\.body`,
    String.raw`github\.event\.pages\[[^\]]*\]\.page_name`,
    String.raw`github\.event\.commits\[[^\]]*\]\.(?:message|(?:author|committer)\.(?:email|name))`,
    String.raw`github\.event\.head_commit\.(?:message|(?:author|committer)\.(?:email|name))`,
    String.raw`github\.event\.pull_request\.head\.(?:ref|label|repo\.(?:default_branch|description))`,
    String.raw`github\.event\.workflow_run\.(?:head_branch|display_title|head_repository\.(?:default_branch|description)|head_commit\.(?:message|(?:author|committer)\.(?:email|name)))`,
    String.raw`github\.head_ref`,
    // Serializing an object that holds those fields expands them too.
    String.raw`tojson\(\s*github(?:\.event(?:\.(?:issue|pull_request(?:\.head(?:\.repo)?)?|discussion|comment|review|review_comment|pages|commits(?:\[[^\]]*\])?|head_commit|workflow_run(?:\.(?:head_repository|head_commit))?))?)?\s*\)`,
  ]
    // A longer property name such as `github.head_ref_name` is a different, empty context.
    .map((field) => String.raw`(?:${field})(?![\w-])`)
    .join('|'),
  'gi',
);
// Stops at the next `${{`, so an unterminated expression cannot make the scan quadratic. A `}}`
// inside a string literal (`contains(x, '}}')`) does not end the expression. An escaped quote
// (`'it''s'`) reads as two adjacent literals, which keeps the pattern unambiguous.
const expression = /\$\{\{((?:'(?:[^'$]|\$(?!\{\{))*'|[^}$']|\}(?!\})|\$(?!\{\{))*)\}\}/g;
const quotedProperty = /\[\s*'([A-Za-z_][\w-]*)'\s*\]/g;
const stringLiteral = /'(?:[^']|'')*'/g;
const environmentReference = /\benv\.([A-Za-z_][\w-]*)/gi;
const propertyTail = /^(?:\.[\w-]+|\.\*|\[[^\]]*\])*/;
const comparisonAfter = /^\s*(?:==|!=|<=|>=|<|>)/;
const comparisonBefore = /(?:==|!=|<=|>=|<|>)\s*$/;
const booleanFunction = /(?:contains|startswith|endswith)\s*$/i;
// Operators and function names sit right before their operand; a bounded look-back keeps each check constant-time.
const lookBehind = 32;
// How far around a field the operand checks read, so many fields in one huge expression stay linear.
const operandReach = 1024;
const pullRequestCode = new RegExp(
  [
    String.raw`github\.event\.pull_request\.(?:head\.(?:sha|ref|repo\.(?:full_name|owner\.login)|user\.login)|merge_commit_sha)`,
    String.raw`github\.head_ref`,
    String.raw`refs\/pull\/`,
    String.raw`pull\/\$\{\{\s*github\.event\.(?:pull_request\.)?number\s*\}\}`,
    String.raw`(?<![\w/])pull\/\d+\/(?:head|merge)\b`,
    String.raw`github\.event\.workflow_run\.(?:head_(?:sha|branch)|head_repository\.full_name)`,
  ].join('|'),
  'i',
);
const privilegedTriggers = ['pull_request_target', 'workflow_run'];
// `if:` tests that limit a job or step to same-repository pull requests or to runs not started by
// a pull request, where the checked-out code was pushed by someone with write access.
const trustedCodeGuard = new RegExp(
  [
    String.raw`github\.event\.(?:pull_request\.head\.repo|workflow_run\.head_repository)\.full_name\s*==\s*github\.repository\b`,
    String.raw`github\.repository\s*==\s*github\.event\.(?:pull_request\.head\.repo|workflow_run\.head_repository)\.full_name\b`,
    String.raw`github\.event\.pull_request\.head\.repo\.fork\s*==\s*false\b`,
    // Not when compared again: `!fork == false` means the run is a fork.
    String.raw`!\s*github\.event\.pull_request\.head\.repo\.fork\b(?!\s*[=!<>])`,
    String.raw`github\.event\.workflow_run\.event\s*==\s*'push'`,
    String.raw`github\.event_name\s*==\s*'(?!pull_request_target'|workflow_run')[\w-]+'`,
  ].join('|'),
  'gi',
);
const negatedGroup = /!\s*\(/;
const negationBefore = /!\s*$/;
const trustedCodeReason =
  'An if: condition limits this checkout to same-repository or non-pull-request runs, whose code comes from someone with write access.';
const firstPartyOwners = new Set(['actions', 'github']);
const commitSha = /^[0-9a-f]{40}$/i;
// A release tag such as v4, v4.2 or 0.11.0; any other ref is treated as a branch.
const versionTag = /^v?\d+(?:\.\d+)*$/i;
const imageDigest = /@sha256:[0-9a-f]{64}$/i;
const firstPartyReason =
  'GitHub-owned action on a release tag: only GitHub can move the tag. Pin the SHA to rule out a retagged release.';
// The SLSA generator verifies its own tag and fails when called by SHA, so it is pinned by tag by design.
const tagPinnedWorkflow = /^slsa-framework\/slsa-github-generator\/\.github\/workflows\//i;
const tagPinnedReason = 'The SLSA generator must be called by its release tag to verify its own provenance.';
// Parse errors that still leave a usable document tree.
const tolerableErrors = new Set(['DUPLICATE_KEY', 'KEY_OVER_1024_CHARS', 'TAG_RESOLVE_FAILED']);

function isWorkflowFile(file: string): boolean {
  return workflowPath.test(normalizeSlashes(file));
}

function isGithubActionsFile(file: string): boolean {
  return isWorkflowFile(file) || actionMetadataName.test(normalizeSlashes(file));
}

function triggersOf(on: unknown): string[] {
  if (isScalar(on) && typeof on.value === 'string') return [on.value];
  if (isSeq(on)) return on.items.flatMap((item) => (isScalar(item) ? [String(item.value)] : []));
  if (isMap(on)) return on.items.flatMap(({ key }) => (isScalar(key) ? [String(key.value)] : []));
  return [];
}

function isStringScalar(node: unknown): node is Scalar<string> {
  return isScalar(node) && typeof node.value === 'string';
}

function stringNode(node: unknown): Scalar<string> | undefined {
  return isStringScalar(node) && node.range ? node : undefined;
}

// Action input names are case-insensitive (`Script`, `REF`).
function inputNode(inputs: YAMLMap, name: string, document: Document): StringAt | undefined {
  const item = inputs.items.find(({ key }) => isScalar(key) && String(key.value).toLowerCase() === name);
  return stringAt(item?.value, document);
}

// A step's `with:` map, also when it is an alias (`with: *inputs`), which is where its inputs are
// then reported.
function stepInputs(step: YAMLMap, document: Document): { inputs: YAMLMap; aliasAt?: number } | undefined {
  const node = step.get('with', true);
  if (!isAlias(node)) return isMap(node) ? { inputs: node } : undefined;
  const inputs = node.resolve(document);
  return isMap(inputs) && node.range ? { inputs, aliasAt: node.range[0] } : undefined;
}

// Environment variable names (lower-cased) set from untrusted event text, mapped to that text.
type TaintedEnvironment = Map<string, string>;

interface StepGroup {
  steps: YAMLMap[];
  environment: TaintedEnvironment;
  codeEnvironment: CodeEnvironment;
  condition?: string;
}

// Environment variable names (lower-cased) set to the pull request's ref, SHA or repository.
type CodeEnvironment = ReadonlySet<string>;

function pointsAtPullRequestCode(text: string, codeEnvironment: CodeEnvironment): boolean {
  const normalized = text.replaceAll(quotedProperty, '.$1');
  if (pullRequestCode.test(normalized)) return true;
  return [...normalized.matchAll(expression)].some(([, body]) =>
    [...body.matchAll(environmentReference)].some(([, name]) => codeEnvironment.has(name.toLowerCase())),
  );
}

function codeEnvironmentOf(node: unknown, inherited: CodeEnvironment): CodeEnvironment {
  if (!isMap(node)) return inherited;
  const names = new Set(inherited);
  for (const { key, value } of node.items) {
    if (!isScalar(key)) continue;
    const name = String(key.value).toLowerCase();
    if (isStringScalar(value) && pointsAtPullRequestCode(value.value, inherited)) names.add(name);
    else names.delete(name);
  }
  return names;
}

// A narrower `env:` shadows the variables it redefines with a clean value.
function environmentOf(node: unknown, inherited: TaintedEnvironment): TaintedEnvironment {
  if (!isMap(node)) return inherited;
  const environment = new Map(inherited);
  for (const { key, value } of node.items) {
    if (!isScalar(key)) continue;
    const name = String(key.value).toLowerCase();
    const source = isStringScalar(value) ? untrustedSourceIn(value.value, inherited) : undefined;
    if (source) environment.set(name, source);
    else environment.delete(name);
  }
  return environment;
}

function stepsOf(node: unknown): YAMLMap[] {
  return isSeq(node) ? node.items.filter(isMap) : [];
}

// Steps of every job in a workflow, or of a composite action's `runs`, with the env they inherit.
function stepGroups(root: YAMLMap): StepGroup[] {
  const workflowEnvironment = environmentOf(root.get('env', true), new Map());
  const workflowCodeEnvironment = codeEnvironmentOf(root.get('env', true), new Set());
  const groups: StepGroup[] = [];
  const jobs = root.get('jobs', true);
  for (const { value } of isMap(jobs) ? jobs.items : []) {
    if (!isMap(value)) continue;
    groups.push({
      steps: stepsOf(value.get('steps', true)),
      environment: environmentOf(value.get('env', true), workflowEnvironment),
      codeEnvironment: codeEnvironmentOf(value.get('env', true), workflowCodeEnvironment),
      condition: conditionOf(value),
    });
  }
  const runs = root.get('runs', true);
  if (isMap(runs))
    groups.push({ steps: stepsOf(runs.get('steps', true)), environment: new Map(), codeEnvironment: new Set() });
  return groups;
}

function conditionOf(node: YAMLMap): string | undefined {
  const condition = node.get('if', true);
  return isScalar(condition) ? String(condition.value) : undefined;
}

// A guard only holds when nothing is ORed with it, no `!` inverts it, and it is not text inside a
// quoted string.
function isTrustedCodeGuard(condition: string | undefined): boolean {
  if (condition === undefined || condition.includes('||') || negatedGroup.test(condition)) return false;
  const quoted = quotedPositions(condition);
  const wrapped = wrappedPositions(condition, quoted);
  return [...condition.matchAll(trustedCodeGuard)].some(({ index, 0: guard }) => {
    const after = index + guard.length;
    return (
      !negationBefore.test(condition.slice(Math.max(0, index - lookBehind), index)) &&
      !quoted[index] &&
      !comparisonAfter.test(condition.slice(after, after + operandReach)) &&
      !wrapped[index]
    );
  });
}

// Positions strictly inside a string literal.
function quotedPositions(condition: string): boolean[] {
  const quoted = Array.from({ length: condition.length }, () => false);
  for (const { index, 0: literal } of condition.matchAll(stringLiteral))
    quoted.fill(true, index + 1, index + literal.length - 1);
  return quoted;
}

// Positions inside parentheses that a function call (`contains(...)`) or a later comparison
// (`(guard) == false`) consumes: a guard there no longer decides the condition itself. The
// parentheses are matched once, so deep nesting stays linear, and parentheses inside a string
// literal are text.
function wrappedPositions(condition: string, quoted: readonly boolean[]): boolean[] {
  const parenthesis = (position: number) => (quoted[position] ? undefined : condition[position]);
  const closeOf = new Map<number, number>();
  const opens: number[] = [];
  for (let position = 0; position < condition.length; position++) {
    if (parenthesis(position) === '(') opens.push(position);
    const open = parenthesis(position) === ')' ? opens.pop() : undefined;
    if (open !== undefined) closeOf.set(open, position);
  }
  const wrapped: boolean[] = [];
  const consumes: boolean[] = [];
  let consumingDepth = 0;
  for (let position = 0; position < condition.length; position++) {
    wrapped.push(consumingDepth > 0);
    if (parenthesis(position) === '(') {
      const close = closeOf.get(position);
      const consumed =
        /\w\s*$/.test(condition.slice(Math.max(0, position - lookBehind), position)) ||
        close === undefined ||
        comparisonAfter.test(condition.slice(close + 1, close + 1 + operandReach));
      consumes.push(consumed);
      if (consumed) consumingDepth++;
    } else if (parenthesis(position) === ')' && consumes.length && consumes.pop()) consumingDepth--;
  }
  return wrapped;
}

// Job-level `uses:` calls a reusable workflow; it is pinned the same way as a step action.
function jobUses(root: YAMLMap): unknown[] {
  const jobs = root.get('jobs', true);
  return isMap(jobs) ? jobs.items.map(({ value }) => (isMap(value) ? value.get('uses', true) : undefined)) : [];
}

function actionName(uses: string): string {
  return uses.split('@')[0].toLowerCase();
}

// A string value, and where to report it: an alias (`run: *script`, `uses: *action`) is reported at
// the alias, not at its anchor, which may sit in a value that is not checked, such as an `env:` entry.
interface StringAt {
  scalar: Scalar<string>;
  aliasAt?: number;
}

function stringAt(node: unknown, document: Document): StringAt | undefined {
  if (!isAlias(node)) {
    const scalar = stringNode(node);
    return scalar && { scalar };
  }
  const scalar = stringNode(node.resolve(document));
  return scalar && node.range ? { scalar, aliasAt: node.range[0] } : undefined;
}

function offsetOf({ scalar, aliasAt }: StringAt): number {
  return aliasAt ?? scalar.range?.[0] ?? 0;
}

function scriptNodes(step: YAMLMap, document: Document): StringAt[] {
  const run = stringAt(step.get('run', true), document);
  if (run) return [run];
  const uses = stringAt(step.get('uses', true), document);
  const withInputs = stepInputs(step, document);
  if (!uses || actionName(uses.scalar.value) !== 'actions/github-script' || !withInputs) return [];
  const script = inputNode(withInputs.inputs, 'script', document);
  if (!script) return [];
  return [{ ...script, aliasAt: script.aliasAt ?? withInputs.aliasAt }];
}

type Report = (ruleId: string, offset: number, message: string, contextualReason?: string) => void;

// Blanks string literal contents so quoted text is neither read as a context nor as an operator.
function maskStringLiterals(body: string): string {
  return body.replaceAll(stringLiteral, (literal) => `'${' '.repeat(literal.length - 2)}'`);
}

// `contains(x, 'a')` and `x == 'a'` expand to true or false, not to the text of x.
function isBooleanOperand(body: string, start: number, end: number): boolean {
  const rest = body.slice(end, end + operandReach).replace(propertyTail, '');
  if (comparisonAfter.test(rest) || comparisonBefore.test(body.slice(Math.max(0, start - lookBehind), start)))
    return true;
  let depth = 0;
  for (let index = start - 1; index >= Math.max(0, start - operandReach); index--) {
    if (body[index] === ')') depth++;
    else if (body[index] === '(' && depth) depth--;
    else if (body[index] === '(' && booleanFunction.test(body.slice(Math.max(0, index - lookBehind), index)))
      return true;
  }
  return false;
}

interface UntrustedText {
  field: string;
  source?: string;
}

function untrustedFieldIn(body: string, environment: TaintedEnvironment): UntrustedText | undefined {
  const masked = maskStringLiterals(body.replaceAll(quotedProperty, '.$1'));
  for (const match of masked.matchAll(untrustedContext)) {
    if (!isBooleanOperand(masked, match.index, match.index + match[0].length)) return { field: match[0] };
  }
  for (const match of masked.matchAll(environmentReference)) {
    const source = environment.get(match[1].toLowerCase());
    if (source && !isBooleanOperand(masked, match.index, match.index + match[0].length))
      return { field: match[0], source };
  }
  return undefined;
}

// The untrusted event text the first expression in `text` expands, if any.
function untrustedSourceIn(text: string, environment: TaintedEnvironment): string | undefined {
  for (const match of text.matchAll(expression)) {
    const found = untrustedFieldIn(match[1], environment);
    if (found) return found.source ?? found.field;
  }
  return undefined;
}

function reportScriptInjections(
  step: YAMLMap,
  environment: TaintedEnvironment,
  source: { text: string; document: Document },
  report: Report,
): void {
  for (const { scalar, aliasAt } of scriptNodes(step, source.document)) {
    // Expressions sit on one source line, so the raw scalar text keeps their positions.
    if (!scalar.range) continue;
    const [start, end] = scalar.range;
    for (const match of source.text.slice(start, end).matchAll(expression)) {
      const found = untrustedFieldIn(match[1], environment);
      if (!found) continue;
      const origin = found.source ? ` (set from \`${found.source}\`)` : '';
      report(
        'github-actions-script-injection',
        aliasAt ?? start + match.index,
        `\`\${{ ${found.field} }}\`${origin} is expanded into the script before it runs, so its author can inject commands. Pass it through \`env:\` and read the variable instead.`,
      );
    }
  }
  reportEvaluatedVariables(step, environment, source.text, report);
}

// `eval echo "$TITLE"` or `bash -c "$TITLE"` parses a variable's value as shell code, so passing
// event text through `env:` does not help when the script evaluates it. Both count only as a
// command (`echo eval "$TITLE"` prints), with every `eval` operand and the `sh -c` script read.
const shellWord = String.raw`(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s;&|'"])+`;
// The command start is matched, not looked behind at, so a long run of blanks stays linear.
const evaluatedCommand = new RegExp(
  String.raw`((?:^|[;&|(\x60{!]|\b(?:then|do|else|if|while|until)\b)[ \t]*)(?:eval(?:[ \t]+--)?((?:[ \t]+${shellWord})+)|(?:[\w./-]*\/)?(?:ba|z|da|a)?sh[ \t]+-c[ \t]+(${shellWord}))`,
  'gm',
);
// The start of a command whose quoted arguments are code rather than data.
const evaluatorCommand =
  /^[ \t]*(?:(?:then|do|else|if|while|until|!)[ \t]+)*(?:eval\b|(?:[\w./-]*\/)?(?:ba|z|da|a)?sh[ \t]+-c\b)/;
const commandSeparator = /[;&|\n(\x60]/g;
const variableReference = /\$\{?([A-Za-z_]\w*)/g;
const quotedPart = /"(?:[^"\\]|\\.)*"|'[^']*'/g;
// Quoted strings, comments, and runs of other text, so the script can be read as the shell does.
const shellToken = /'[^']*'|"(?:[^"\\]|\\.)*"|#[^\n]*|[^'"#]+|[\s\S]/g;

// The script with its comments and quoted data blanked, keeping offsets: only the quoted arguments
// of an `eval` or `sh -c` command are code. `echo 'x; eval "$TITLE"'` only prints.
function executedShellText(script: string): string {
  const kept: string[] = [];
  // The first characters of the current command, enough to tell whether it is an evaluator.
  let commandHead = '';
  let previous = '';
  for (const [token] of script.matchAll(shellToken)) {
    const isComment = token.startsWith('#') && (!previous || /\s/.test(previous));
    const isQuoted = token.length > 1 && /^['"]/.test(token);
    const part =
      isComment || (isQuoted && !evaluatorCommand.test(commandHead)) ? token.replaceAll(/[^\n]/g, ' ') : token;
    kept.push(part);
    previous = part.at(-1) ?? previous;
    const separators = isQuoted ? [] : [...part.matchAll(commandSeparator)];
    const command = separators.length ? part.slice((separators.at(-1)?.index ?? 0) + 1) : commandHead + part;
    commandHead = command.slice(0, lookBehind);
  }
  return kept.join('');
}

// Variables the shell expands into the evaluated code: all of them in unquoted or double-quoted
// text, and in single quotes only a leading one, which then runs as the command itself.
function evaluatedVariables(operands: string): string[] {
  const code = operands.trimStart();
  const leading = /^'\$\{?([A-Za-z_]\w*)/.exec(code)?.[1];
  const expanded = code.replaceAll(quotedPart, (part) => (part.startsWith("'") ? '' : part));
  return [...(leading ? [leading] : []), ...Array.from(expanded.matchAll(variableReference), ([, name]) => name)];
}

function reportEvaluatedVariables(step: YAMLMap, environment: TaintedEnvironment, text: string, report: Report): void {
  const run = stringNode(step.get('run', true));
  if (!run?.range) return;
  const [start, end] = run.range;
  for (const match of executedShellText(text.slice(start, end)).matchAll(evaluatedCommand)) {
    const [, commandStart, operands, shellScript] = match;
    for (const name of evaluatedVariables(operands ?? shellScript)) {
      const source = environment.get(name.toLowerCase());
      if (!source) continue;
      report(
        'github-actions-script-injection',
        start + match.index + commandStart.length,
        `\`$${name}\` is set from \`${source}\` and the script evaluates it as shell code, so its author can inject commands. Use the variable as data instead of passing it to eval or sh -c.`,
      );
      break;
    }
  }
}

// A privileged trigger runs with secrets and a write token, so checking out the pull request's own ref runs its code.
interface CheckoutContext {
  privilegedTrigger: string;
  jobCondition: string | undefined;
  codeEnvironment: CodeEnvironment;
  document: Document;
}

function reportPullRequestCheckout(
  step: YAMLMap,
  { privilegedTrigger, jobCondition, codeEnvironment, document }: CheckoutContext,
  report: Report,
): void {
  const uses = stringAt(step.get('uses', true), document);
  const withInputs = stepInputs(step, document);
  if (!uses || actionName(uses.scalar.value) !== 'actions/checkout' || !withInputs) return;
  const offsets = ['ref', 'repository'].flatMap((key) => {
    const value = inputNode(withInputs.inputs, key, document);
    if (!value || !pointsAtPullRequestCode(value.scalar.value, codeEnvironment)) return [];
    return [withInputs.aliasAt ?? offsetOf(value)];
  });
  if (!offsets.length) return;
  report(
    'github-actions-pull-request-target-checkout',
    Math.min(...offsets),
    `A ${privilegedTrigger} workflow checks out the pull request's code, which then runs with this repository's secrets and write token. Check out the base ref, or move the build to a pull_request workflow.`,
    [jobCondition, conditionOf(step)].some(isTrustedCodeGuard) ? trustedCodeReason : undefined,
  );
}

// Whoever controls a tag or branch can point it at new code that runs with the workflow's token and secrets.
function reportUnpinnedUse(uses: string, offset: number, report: Report): void {
  if (uses.startsWith('./') || uses.includes('${{')) return;
  if (uses.startsWith('docker://')) {
    if (imageDigest.test(uses)) return;
    report(
      'github-actions-unpinned-action',
      offset,
      `Docker image "${uses}" runs from a mutable tag, so whoever controls the image can change the code it runs. Pin it to an image digest (@sha256:...).`,
    );
    return;
  }
  const separator = uses.indexOf('@');
  if (separator < 0) return;
  const name = uses.slice(0, separator);
  const ref = uses.slice(separator + 1);
  if (commitSha.test(ref)) return;
  const owner = name.split('/')[0].toLowerCase();
  const onTag = versionTag.test(ref);
  const kind = firstPartyOwners.has(owner) ? 'GitHub-owned action' : 'Third-party action';
  report(
    'github-actions-unpinned-action',
    offset,
    `${kind} "${uses}" runs from the mutable ${onTag ? 'tag' : 'branch'} "${ref}", so whoever controls ${owner} can change the code it runs. Pin it to a full commit SHA and keep the version in a comment.`,
    onTag ? tagReason(name, owner) : undefined,
  );
}

// Release tags that are an accepted risk; a branch is always a normal finding.
function tagReason(name: string, owner: string): string | undefined {
  if (firstPartyOwners.has(owner)) return firstPartyReason;
  if (tagPinnedWorkflow.test(name)) return tagPinnedReason;
  return undefined;
}

function checkGithubActions(file: string, text: string): FileFinding[] {
  if (!isGithubActionsFile(file)) return [];
  const lineCounter = new LineCounter();
  // Read only the parse tree; custom tags are not expanded, and aliases are resolved only for
  // `on:`, scripts, `uses:` and action inputs.
  const document = parseDocument(text, { lineCounter, prettyErrors: false });
  if (document.errors.some(({ code }) => !tolerableErrors.has(code)) || !isMap(document.contents)) return [];
  const root = document.contents;
  const findings: FileFinding[] = [];
  function report(ruleId: string, offset: number, message: string, contextualReason?: string) {
    const { line, col } = lineCounter.linePos(offset);
    findings.push({ ruleId, line, column: col, message, ...(contextualReason && { contextualReason }) });
  }
  const on = root.get('on', true);
  const triggers = triggersOf(isAlias(on) ? on.resolve(document) : on);
  const privilegedTrigger = triggers.find((trigger) => privilegedTriggers.includes(trigger));
  const groups = stepGroups(root);
  for (const { steps, environment, codeEnvironment, condition } of groups) {
    for (const step of steps) {
      reportScriptInjections(step, environmentOf(step.get('env', true), environment), { text, document }, report);
      if (!privilegedTrigger) continue;
      const stepCodeEnvironment = codeEnvironmentOf(step.get('env', true), codeEnvironment);
      reportPullRequestCheckout(
        step,
        { privilegedTrigger, jobCondition: condition, codeEnvironment: stepCodeEnvironment, document },
        report,
      );
    }
  }
  const steps = groups.flatMap((group) => group.steps);
  for (const node of [...steps.map((step) => step.get('uses', true)), ...jobUses(root)]) {
    const uses = stringAt(node, document);
    if (uses) reportUnpinnedUse(uses.scalar.value.trim(), offsetOf(uses), report);
  }
  return findings.sort((first, second) => first.line - second.line || (first.column ?? 0) - (second.column ?? 0));
}

export { checkGithubActions, isGithubActionsFile };

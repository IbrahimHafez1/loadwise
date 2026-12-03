// loadwise.config.json: one file for the checker selection, ignored paths, per-rule levels and each pillar's policy.
// Every checker calls loadSettings once and filters its findings through the result, so a new pillar gets the
// whole configuration by making that one call.
import fs from 'node:fs';
import { strayConsoleMethods } from './reporting/stray-console-methods.js';
import path from 'node:path';
import { relativeToBase } from './project-root.js';
import { configuredRuleIds, pillarNames, registeredRuleIds } from './reporting/pillar-rules.js';
import { createGlobMatcher, createIgnoreMatcher } from './system/glob.js';
import { errorCode } from './system/error-code.js';
import { isRecord } from './system/is-record.js';
import { jsoncSyntaxError, maskJsonComments } from './system/jsonc-config.js';
import type { Finding } from './types.js';
import type {
  ConfigOverride,
  LoadedConfig,
  LoadwiseConfig,
  LoadwiseSettings,
  RuleOptions,
  RuleSetting,
} from './types/settings.js';
import { rejectDuplicateKeys } from '../performance/query-loops/query-policy.js';

const configFileName = 'loadwise.config.json';
const topLevelKeys = [
  '$schema',
  'checkers',
  'ignore',
  'rules',
  'overrides',
  'performance',
  'maintainability',
  'security',
];
const overrideKeys = ['files', 'rules'];
const levels = ['off', 'warn', 'error'];

type RuleOptionType = 'integer' | 'number' | 'boolean' | 'string' | 'string-array';

interface RuleOptionSpec {
  type: RuleOptionType;
  min?: number;
  max?: number;
  values?: readonly string[];
}

type RuleOptionsSchema = Record<string, RuleOptionSpec>;

const ruleOptionSchemas: Record<string, RuleOptionsSchema> = {
  'stray-console': { allowedMethods: { type: 'string-array', values: strayConsoleMethods } },
  'deep-control-flow': { maxDepth: { type: 'integer', min: 1 } },
  'high-branch-complexity': { maxComplexity: { type: 'integer', min: 1 } },
  'duplicate-implementation': { minNodes: { type: 'integer', min: 1, max: 8192 } },
  'long-parameter-list': { maxParams: { type: 'integer', min: 1 } },
  'large-module': { maxLines: { type: 'integer', min: 1 } },
  'large-class': { maxMethods: { type: 'integer', min: 1 }, maxLines: { type: 'integer', min: 1 } },
  'bcrypt-low-cost': { minCost: { type: 'integer', min: 1, max: 31 } },
  'orm-deep-offset': { maxOffset: { type: 'integer', min: 1 } },
  'upload-without-size-limit': { maxBytes: { type: 'integer', min: 1 } },
  'pool-without-connection-timeout': { connectionTimeoutMillis: { type: 'integer', min: 1, max: 2 ** 31 - 1 } },
  'llm-call-without-max-tokens': { maxOutputTokens: { type: 'integer', min: 1, max: Number.MAX_SAFE_INTEGER } },
};

function readConfigFile(filename: string): string {
  try {
    return fs.readFileSync(filename, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') throw new Error('Cannot find config file ' + filename);
    throw error;
  }
}

function parseConfigFile(filename: string, source: string): LoadedConfig {
  const text = source.replace(/^\uFEFF/, '');
  const jsonc = path.extname(filename).toLowerCase() === '.jsonc';
  const contents = jsonc ? maskJsonComments(filename, text) : text;
  let config: unknown;
  try {
    config = JSON.parse(contents);
    // A repeated key silently drops its first value, which would hide a policy scope or a rule
    // level.
    rejectDuplicateKeys(contents, 'config key');
  } catch (error) {
    if (error instanceof TypeError) throw new Error(`Invalid ${filename}: ${error.message}`);
    if (error instanceof SyntaxError) {
      if (jsonc) throw jsoncSyntaxError(filename, contents, error);
      throw new Error('Invalid JSON in ' + filename);
    }
    throw error;
  }
  validateConfig(config, filename);
  return { filename, directory: path.dirname(filename), config };
}

function stringList(value: unknown, label: string, problems: string[]): value is string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || !entry)) {
    problems.push(`${label} must be an array of non-empty strings.`);
    return false;
  }
  return true;
}

function isIgnorePattern(value: unknown): boolean {
  if (typeof value === 'string') return value.length > 0;
  return (
    isRecord(value) && Object.keys(value).length === 1 && typeof value.include === 'string' && value.include.length > 0
  );
}

function isLevel(value: unknown): boolean {
  return levels.some((level) => level === value);
}

function matchesOptionType(value: unknown, type: RuleOptionType): boolean {
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'string-array') return Array.isArray(value) && value.every((item) => typeof item === 'string');
  return typeof value === type;
}

function normalizeAllowedOptionValues(
  options: Record<string, unknown>,
  option: string,
  allowed: readonly string[] | undefined,
  label: string,
  problems: string[],
): void {
  const value = options[option];
  if (!allowed || !Array.isArray(value)) return;
  if (value.some((item) => !allowed.includes(item))) {
    problems.push(`option "${option}" for ${label} can contain only: ${allowed.join(', ')}.`);
    return;
  }
  options[option] = [...new Set(value)];
}

function checkRuleOptions(ruleId: string, options: unknown, label: string, problems: string[]): void {
  if (!isRecord(options)) {
    problems.push(`${label}.${ruleId}.options must be an object.`);
    return;
  }
  const schema = Object.hasOwn(ruleOptionSchemas, ruleId) ? ruleOptionSchemas[ruleId] : undefined;
  if (!schema) {
    const keys = Object.keys(options);
    if (!keys.length) {
      problems.push(`rule "${ruleId}" in ${label} does not accept options.`);
      return;
    }
    for (const option of keys) {
      problems.push(`unknown option "${option}" for rule "${ruleId}" in ${label}.`);
    }
    return;
  }
  for (const [option, value] of Object.entries(options)) {
    const spec = Object.hasOwn(schema, option) ? schema[option] : undefined;
    if (!spec) {
      problems.push(`unknown option "${option}" for rule "${ruleId}" in ${label}.`);
      continue;
    }
    if (!matchesOptionType(value, spec.type)) {
      const expected = spec.type === 'string-array' ? 'an array of strings' : `a ${spec.type}`;
      problems.push(`option "${option}" for rule "${ruleId}" in ${label} must be ${expected}.`);
      continue;
    }
    if (typeof value === 'number') {
      if (spec.min !== undefined && value < spec.min) {
        problems.push(`option "${option}" for rule "${ruleId}" in ${label} must be >= ${spec.min}.`);
      }
      if (spec.max !== undefined && value > spec.max) {
        problems.push(`option "${option}" for rule "${ruleId}" in ${label} must be <= ${spec.max}.`);
      }
    }
    normalizeAllowedOptionValues(options, option, spec.values, `rule "${ruleId}" in ${label}`, problems);
  }
}

function checkRuleLevels(rules: unknown, label: string, knownRules: ReadonlySet<string>, problems: string[]): void {
  if (!isRecord(rules)) {
    problems.push(`${label} must be an object of rule ids.`);
    return;
  }
  for (const [ruleId, setting] of Object.entries(rules)) {
    if (!knownRules.has(ruleId)) problems.push(`unknown rule id "${ruleId}" in ${label}.`);
    const level = isRecord(setting) ? setting.level : setting;
    if (!isLevel(level)) problems.push(`${label}.${ruleId} needs a level of ${levels.join(', ')}.`);
    if (!isRecord(setting)) continue;
    for (const option of Object.keys(setting).filter((key) => key !== 'level' && key !== 'options')) {
      problems.push(`unknown option "${option}" for rule "${ruleId}" in ${label}.`);
    }
    if (Object.hasOwn(setting, 'options')) {
      checkRuleOptions(ruleId, setting.options, label, problems);
    }
  }
}

function checkOverrides(overrides: unknown, knownRules: ReadonlySet<string>, problems: string[]): void {
  if (!Array.isArray(overrides)) {
    problems.push('overrides must be an array.');
    return;
  }
  overrides.forEach((override: unknown, index: number) => {
    const label = `overrides[${index}]`;
    if (!isRecord(override)) {
      problems.push(`${label} must be an object.`);
      return;
    }
    for (const key of Object.keys(override).filter((name) => !overrideKeys.includes(name))) {
      problems.push(`unknown key "${key}" in ${label}. Allowed keys: ${overrideKeys.join(', ')}.`);
    }
    if (!Array.isArray(override.files) || !override.files.length)
      problems.push(`${label}.files must be a non-empty array.`);
    else stringList(override.files, `${label}.files`, problems);
    checkRuleLevels(override.rules, `${label}.rules`, knownRules, problems);
  });
}

const trustedBindingKeys = ['module', 'export', 'use'];
const moduleSpecifier = /^[\w@./:#-]+$/;
const exportName = /^[A-Za-z_$][\w$]*$/;
const trustedBindingUses = ['auth-route-middleware', 'redirect-target-predicate'];

function validateSecurityPolicy(security: unknown, problems: string[]): void {
  if (!isRecord(security)) {
    problems.push('security must be an object.');
    return;
  }
  for (const key of Object.keys(security)) {
    if (key !== 'trustedBindings') problems.push(`unknown key "${key}" in security.`);
  }
  if (!Object.hasOwn(security, 'trustedBindings')) return;
  const bindings = security.trustedBindings;
  if (!Array.isArray(bindings)) {
    problems.push('security.trustedBindings must be an array.');
    return;
  }
  const seen = new Set<string>();
  for (const [index, binding] of bindings.entries()) {
    const label = `security.trustedBindings[${index}]`;
    if (!isRecord(binding) || Object.keys(binding).some((key) => !trustedBindingKeys.includes(key))) {
      problems.push(`${label} must be an object with module, export and use.`);
      continue;
    }
    const { module, export: exported, use } = binding;
    if (typeof module !== 'string' || !moduleSpecifier.test(module))
      problems.push(`${label}.module must be an exact module specifier.`);
    if (typeof exported !== 'string' || !exportName.test(exported))
      problems.push(`${label}.export must be an exact export name.`);
    if (!trustedBindingUses.some((known) => known === use))
      problems.push(`${label}.use must be one of ${trustedBindingUses.join(', ')}.`);
    const identity = JSON.stringify([module, exported, use]);
    if (seen.has(identity)) problems.push(`${label} is a duplicate binding.`);
    seen.add(identity);
  }
}

function validateConfig(config: unknown, filename: string): asserts config is LoadwiseConfig {
  const problems: string[] = [];
  if (!isRecord(config)) throw new Error(`Invalid ${filename}: expected a JSON object.`);
  const knownRules = configuredRuleIds();
  for (const key of Object.keys(config).filter((name) => !topLevelKeys.includes(name))) {
    problems.push(`unknown key "${key}". Allowed keys: ${topLevelKeys.join(', ')}.`);
  }
  if (Object.hasOwn(config, '$schema') && typeof config.$schema !== 'string')
    problems.push('$schema must be a string.');
  validateConfiguredCheckers(config, problems);
  if (Object.hasOwn(config, 'ignore') && (!Array.isArray(config.ignore) || !config.ignore.every(isIgnorePattern))) {
    problems.push('ignore must be an array of non-empty strings or objects with one non-empty include glob.');
  }
  if (Object.hasOwn(config, 'rules')) checkRuleLevels(config.rules, 'rules', knownRules, problems);
  if (Object.hasOwn(config, 'overrides')) checkOverrides(config.overrides, knownRules, problems);
  for (const section of ['performance', 'maintainability']) {
    if (Object.hasOwn(config, section) && !isRecord(config[section])) problems.push(`${section} must be an object.`);
  }
  if (Object.hasOwn(config, 'security')) validateSecurityPolicy(config.security, problems);
  if (problems.length)
    throw new Error(`Invalid ${filename}:\n${problems.map((problem) => '  - ' + problem).join('\n')}`);
}

function validateConfiguredCheckers(config: Record<string, unknown>, problems: string[]): void {
  if (Object.hasOwn(config, 'checkers')) {
    const { checkers } = config;
    if (stringList(checkers, 'checkers', problems) && !checkers.length) {
      problems.push('checkers needs at least one name.');
    }
    const names: unknown[] = Array.isArray(checkers) ? checkers : [];
    for (const name of names) {
      if (!pillarNames.some((known) => known === name))
        problems.push(`unknown checker "${name}"; use ${pillarNames.join(', ')}.`);
    }
  }
}

// The explicit file wins; otherwise the config sits in the project folder. Returns undefined when
// there is none.
function loadConfig({ directory, explicit }: { directory: string; explicit?: string }): LoadedConfig | undefined {
  const filename = explicit === undefined ? path.join(directory, configFileName) : path.resolve(explicit);
  if (explicit === undefined && !fs.statSync(filename, { throwIfNoEntry: false })?.isFile()) return undefined;
  return parseConfigFile(filename, readConfigFile(filename));
}

function levelOf(setting: RuleSetting | undefined): string | undefined {
  return typeof setting === 'object' ? setting.level : setting;
}

function optionsOf(setting: RuleSetting | undefined): RuleOptions | undefined {
  return typeof setting === 'object' ? setting.options : undefined;
}

// What a checker needs from the config: its policy section, plus the filters that apply to its
// findings.
function createSettings(loaded: LoadedConfig | undefined, cliIgnore: readonly string[]): LoadwiseSettings {
  const config: LoadwiseConfig = loaded?.config ?? {};
  const isIgnored = createIgnoreMatcher(config.ignore ?? []);
  const cliOff = new Set(cliIgnore);
  const overrides = (config.overrides ?? []).map(({ files, rules }: ConfigOverride) => ({
    matches: createGlobMatcher(files),
    rules,
  }));
  const optionOverrides = new Map<string, { matches: ReturnType<typeof createGlobMatcher>; options: RuleOptions }[]>();
  for (const { matches, rules } of overrides) {
    for (const [ruleId, setting] of Object.entries(rules)) {
      const options = optionsOf(setting);
      if (!options) continue;
      const entries = optionOverrides.get(ruleId) ?? [];
      entries.push({ matches, options });
      optionOverrides.set(ruleId, entries);
    }
  }

  function levelFor(ruleId: string, relativeFile: string): string | undefined {
    if (cliOff.has(ruleId)) return 'off';
    let level = levelOf(config.rules?.[ruleId]);
    for (const override of overrides) {
      if (override.matches(relativeFile) && Object.hasOwn(override.rules, ruleId))
        level = levelOf(override.rules[ruleId]);
    }
    return level;
  }

  function ruleOptions(ruleId: string, relativeFile = ''): RuleOptions | undefined {
    let merged: RuleOptions | undefined;
    const baseOptions = optionsOf(config.rules?.[ruleId]);
    if (baseOptions) merged = { ...baseOptions };
    if (!relativeFile) return merged;
    for (const { matches, options } of optionOverrides.get(ruleId) ?? []) {
      if (matches(relativeFile)) merged = { ...merged, ...options };
    }
    return merged;
  }

  function isIgnoredIn(fileBase: string, file: string, subtree?: boolean): boolean {
    // The config directory and the scanned file can reach the same place through different
    // spellings (a symlinked temp root such as macOS /var), so compare their real locations.
    return isIgnored(relativeToBase(loaded?.directory ?? fileBase, path.resolve(fileBase, file)), subtree);
  }

  return {
    filename: loaded?.filename,
    directory: loaded?.directory,
    // Lets a checker leave ignored files out of its scan; undefined when the config ignores
    // nothing.
    isIgnored: config.ignore?.length ? isIgnoredIn : undefined,
    performance: config.performance,
    maintainability: config.maintainability,
    security: config.security,
    checkers: config.checkers,
    ruleOptions,
    mayEnableRule(ruleId: string): boolean {
      if (cliOff.has(ruleId)) return false;
      return (
        levelOf(config.rules?.[ruleId]) !== 'off' ||
        overrides.some(({ rules }) => Object.hasOwn(rules, ruleId) && levelOf(rules[ruleId]) !== 'off')
      );
    },
    isRuleEnabled(ruleId: string, fileBaseOrFilename: string, file?: string): boolean {
      const relativeFile =
        file !== undefined
          ? relativeToBase(loaded?.directory ?? fileBaseOrFilename, path.resolve(fileBaseOrFilename, file))
          : loaded && overrides.some(({ rules }) => Object.hasOwn(rules, ruleId))
            ? relativeToBase(loaded.directory, fileBaseOrFilename)
            : '';
      return levelFor(ruleId, relativeFile) !== 'off';
    },
    isRuleOffEverywhere(ruleId: string): boolean {
      return (
        cliOff.has(ruleId) ||
        (levelOf(config.rules?.[ruleId]) === 'off' &&
          !overrides.some(({ rules }) => Object.hasOwn(rules, ruleId) && levelOf(rules[ruleId]) !== 'off'))
      );
    },
    // Drops ignored paths and "off" rules and tags the rest with their "warn" or "error" level.
    // fileBase is the folder the findings' file paths are relative to.
    apply(findings: Finding[], fileBase: string): Finding[] {
      const base = loaded?.directory ?? fileBase;
      return findings.filter((finding: Finding) => {
        const relativeFile = relativeToBase(base, path.resolve(fileBase, finding.file ?? ''));
        if (isIgnored(relativeFile)) return false;
        const level = levelFor(finding.ruleId, relativeFile);
        if (level === 'off') return false;
        if (level) finding.level = level;
        return true;
      });
    },
    // "warn" never counts, "error" always counts, and the rest count when isContract allows them.
    exitCount(findings: Finding[], isContract: (finding: Finding) => boolean = () => true): number {
      return findings.filter(
        (finding: Finding) => finding.level !== 'warn' && (finding.level === 'error' || isContract(finding)),
      ).length;
    },
    warningNote(findings: Finding[]): string {
      const count = findings.filter((finding: Finding) => finding.level === 'warn').length;
      return count ? `${count} finding(s) are warnings and do not affect the exit code.` : '';
    },
  };
}

// The one hook every checker calls. ignore holds rule ids from the command line, which beat the
// config.
function loadSettings({
  directory,
  explicit,
  ignore = [],
}: {
  directory: string;
  explicit?: string;
  ignore?: readonly string[];
}): LoadwiseSettings {
  const loaded = loadConfig({ directory, explicit });
  const known = ignore.length ? registeredRuleIds() : undefined;
  const unknown = known ? ignore.filter((ruleId) => !known.has(ruleId)) : [];
  if (unknown.length) throw new Error('Unknown rule id: ' + unknown.join(', '));
  return createSettings(loaded, ignore);
}

export { loadConfig, loadSettings, ruleOptionSchemas };
export { configFileName, parseConfigFile };

// Fails when the Mintlify docs site in docs/ drifts from the rule pages or holds a page Mintlify cannot parse.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  SITE_CONFIG,
  SITE_DIR,
  SITE_RULES_TAB,
  readPages,
  renderSiteConfig,
  renderSitePages,
  siteGuideFiles,
} from '../../scripts/rule-docs.js';

const root = path.join(import.meta.dirname, '..', '..');
const siteDir = path.join(root, SITE_DIR);
const configPath = path.join(root, SITE_CONFIG);
const configText = fs.readFileSync(configPath, 'utf8').replaceAll('\r\n', '\n');
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8').replaceAll('\r\n', '\n');
const rulePages = readPages(root).map(({ page }) => page);
const ruleIds = new Set(rulePages.map((page) => page.id));
const guideFiles = siteGuideFiles(root);
const readSitePage = (name: string): string =>
  fs.readFileSync(path.join(siteDir, name), 'utf8').replaceAll('\r\n', '\n');

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Every page path in a navigation subtree, in order.
function navigationPages(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(navigationPages);
  if (!isRecord(node)) return [];
  return [node.pages, node.groups, node.tabs].flatMap(navigationPages);
}

const config: unknown = JSON.parse(configText);
const navigation = isRecord(config) ? config.navigation : undefined;
const tabs: unknown[] = isRecord(navigation) && Array.isArray(navigation.tabs) ? navigation.tabs : [];
const rulesTab = tabs.find((tab) => isRecord(tab) && tab.tab === SITE_RULES_TAB);
const allNavigationPages = navigationPages(navigation);

const pageExists = (page: string): boolean =>
  ['.mdx', '.md'].some((extension) => fs.existsSync(path.join(siteDir, `${page}${extension}`)));

test('every page in the docs site navigation exists', () => {
  assert.ok(allNavigationPages.length > 0, `could not read the navigation of ${SITE_CONFIG}`);
  assert.deepEqual(
    allNavigationPages.filter((page) => !pageExists(page)),
    [],
  );
});

test('the Rules tab lists every rule page exactly once and nothing else', () => {
  const listed = navigationPages(rulesTab);
  const expected = [...ruleIds].map((ruleId) => `rules/${ruleId}`);
  assert.deepEqual(
    expected.filter((page) => !listed.includes(page)),
    [],
    'rule pages missing from the Rules tab',
  );
  assert.deepEqual(
    listed.filter((page) => !expected.includes(page)),
    [],
    'Rules tab entries without a rule page',
  );
  assert.equal(new Set(listed).size, listed.length, 'a rule page is listed twice');
});

test('every guide page is in the navigation', () => {
  const listed = new Set(allNavigationPages);
  assert.deepEqual(
    guideFiles.filter((name) => !listed.has(name.replace(/\.mdx$/, ''))),
    [],
  );
});

test('every site-relative link in a guide page points at a page', () => {
  const broken = guideFiles.flatMap((name) =>
    [...readSitePage(name).matchAll(/\]\(\/([a-z0-9/-]*)(?:#[a-z0-9-]*)?\)/g)]
      .map((match) => match[1])
      .filter((target) => !pageExists(target === '' ? 'index' : target))
      .map((target) => `${name}: /${target}`),
  );
  assert.deepEqual(broken, []);
});

test('the Rules tab and the guide page rule lists are generated from the rule pages', async () => {
  const generatedConfig = await renderSiteConfig(configPath, configText, readme, rulePages);
  assert.equal(generatedConfig, configText, `${SITE_CONFIG} is stale. Run: npm run docs:rules`);
  const stalePages = [...(await renderSitePages(root, rulePages))]
    .filter(([name, text]) => readSitePage(name) !== text)
    .map(([name]) => name);
  assert.deepEqual(stalePages, [], 'guide page rule lists are stale. Run: npm run docs:rules');
});

const FRONTMATTER_PATTERN = /^---\n([\s\S]*?)\n---\n/;

// Text outside fenced code, inline code and MDX comments, with escaped characters removed.
const prose = (text: string): string =>
  text
    .replace(FRONTMATTER_PATTERN, '')
    .replaceAll(/^```[\s\S]*?^```/gm, '')
    .replaceAll(/`[^`\n]*`/g, '')
    .replaceAll(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replaceAll(/\\[<{}]/g, '');

test('every site page has frontmatter with a title and a description and closes its code fences', () => {
  const pageFiles = [...guideFiles, ...rulePages.map((page) => `rules/${page.id}.md`)];
  const problems = pageFiles.flatMap((name) => {
    const text = readSitePage(name);
    const frontmatter = FRONTMATTER_PATTERN.exec(text)?.[1] ?? '';
    const wrong = ['title', 'description']
      .filter((key) => !new RegExp(`^${key}: \\S`, 'm').test(frontmatter))
      .map((key) => `${name}: no ${key}`);
    const fences = text.split('\n').filter((line) => line.startsWith('```')).length;
    if (fences % 2 !== 0) wrong.push(`${name}: unclosed code fence`);
    return wrong;
  });
  assert.deepEqual(problems, []);
});

// MDX parses < and { as JSX and expressions, so README anchors, HTML comments and bare markup break the build.
test('guide pages have no HTML comments, anchors or bare < and { outside code', () => {
  const problems = guideFiles.flatMap((name) => {
    const text = prose(readSitePage(name));
    const wrong: string[] = [];
    if (text.includes('<!--')) wrong.push(`${name}: HTML comment`);
    if (text.includes('<a id')) wrong.push(`${name}: anchor`);
    if (/[<{]/.test(text)) wrong.push(`${name}: bare < or {`);
    return wrong;
  });
  assert.deepEqual(problems, []);
});

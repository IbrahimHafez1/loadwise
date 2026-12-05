// Detection gaps closed by the frontend detection-quality pass: each test pairs the newly caught shape with the
// look-alike that must stay quiet.
import assert from 'node:assert/strict';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { tempProject } from '../../shared/temp-project.js';

const analyze =
  process.env.PERF_CHECK_TEST_NATIVE === '1'
    ? (await import('../../../lib/performance/engine/native.js')).analyzeNative
    : (await import('../../../lib/performance/projects.js')).analyzeSources;

const config = JSON.stringify({
  compilerOptions: { target: 'ES2022', lib: ['ES2022', 'DOM', 'DOM.Iterable'], jsx: 'preserve', types: [] },
  include: ['**/*.ts', '**/*.tsx'],
});
const reactStub = {
  'node_modules/react/package.json': '{"name":"react","types":"index.d.ts"}',
  'node_modules/react/index.d.ts':
    'export declare function memo<T>(component: T, compare?: (prev: any, next: any) => boolean): T;',
};
const vueStub = {
  'node_modules/vue/package.json': '{"name":"vue","types":"index.d.ts"}',
  'node_modules/vue/index.d.ts': 'export declare function defineComponent<T>(options: T): T;',
};

function linesOf(context: TestContext, ruleId: string, files: Record<string, string>): string[] {
  const root = tempProject(context, { 'tsconfig.json': config, ...files });
  const output = analyze({ project: path.join(root, 'tsconfig.json'), files: [] });
  assert.ok('findings' in output);
  return output.findings
    .filter((finding) => finding.ruleId === ruleId)
    .map(({ file, line }) => `${path.relative(root, file ?? '').replaceAll('\\', '/')}:${line}`)
    .sort();
}

test('next-server-fetch-waterfall follows body reads, read-only options and templates built from outside values', (context) => {
  const page = (statements: string) => `const API = 'https://api.example.test';
export default async function Page({ params }: { params: { id: string } }) {
${statements}
  return null;
}`;
  const found = linesOf(context, 'next-server-fetch-waterfall', {
    'package.json': '{"dependencies":{"next":"*"}}',
    'app/read-body/page.tsx':
      page(`  const first = await fetch(\`\${API}/a/\${params.id}\`, { next: { revalidate: 60 } });
  const firstBody = await first.json();
  const second = await (await fetch(\`\${API}/b\`)).json();`),
    'app/then/page.tsx': page(`  const first = await fetch('https://api.example.test/a', { cache: 'no-store' });
  const second = await fetch(\`\${API}/b\`).then((response) => response.json());`),
    'app/dependent/page.tsx': page(`  const first = await (await fetch(\`\${API}/a\`)).json();
  const second = await fetch(\`\${API}/b/\${first.id}\`);`),
    'app/dependent-header/page.tsx': page(`  const first = await fetch(\`\${API}/token\`);
  const { token } = await first.json();
  const second = await fetch(\`\${API}/b\`, { headers: { authorization: token } });`),
    'app/gated/page.tsx': page(`  const first = await (await fetch(\`\${API}/a\`)).json();
  if (!first) return null;
  const second = await fetch(\`\${API}/b\`);`),
    'app/write/page.tsx': page(`  const first = await fetch(\`\${API}/a\`);
  const second = await fetch(\`\${API}/b\`, { method: 'POST', body: '{}' });`),
    'app/same-url/page.tsx': page(`  const first = await fetch('https://api.example.test/items');
  const second = await fetch(\`https://api.example.test/\${'items'}\`);`),
    'app/captured/page.tsx': `let authorization = '';
export default async function Page() {
  const auth = await fetch('https://auth.example/token').then(async (response) => {
    authorization = await response.text();
  });
  const data = await fetch('https://api.example/data', { headers: { Authorization: authorization } });
  return [auth, data];
}`,
    'app/stored/page.tsx': `const tokens = new Map<string, string>();
export default async function Page() {
  const auth = await fetch('https://auth.example/token').then(async (response) => tokens.set('auth', await response.text()));
  const data = await fetch('https://api.example/data', { headers: { Authorization: tokens.get('auth') ?? '' } });
  return [auth, data];
}`,
    'app/relative/page.tsx': page(`  const first = await fetch(\`\${params.id}/a\`);
  const second = await fetch(\`\${params.id}/b\`);`),
    'app/blob/page.tsx': page(`  const first = await fetch(\`\${API}/a\`);
  const image = await first.blob();
  const second = await fetch(\`\${API}/b\`);`),
  });
  assert.deepEqual(found, ['app/blob/page.tsx:5', 'app/read-body/page.tsx:5', 'app/then/page.tsx:4']);
});

test('next-server-fetch-waterfall finds App Router pages of a package nested in a monorepo', (context) => {
  const found = linesOf(context, 'next-server-fetch-waterfall', {
    'package.json': '{"private":true,"workspaces":["apps/*"]}',
    'apps/web/package.json': '{"name":"web","dependencies":{"next":"*"}}',
    'apps/web/app/page.tsx': `export default async function Page() {
  const first = await fetch('https://api.example.test/a');
  const second = await fetch('https://api.example.test/b');
  return [first, second];
}`,
    'apps/web/lib/app/page.tsx': `export default async function NotAPage() {
  const first = await fetch('https://api.example.test/a');
  const second = await fetch('https://api.example.test/b');
  return [first, second];
}`,
  });
  assert.deepEqual(found, ['apps/web/app/page.tsx:3']);
});

test('react-index-as-key reports keys derived only from the index', (context) => {
  const found = linesOf(context, 'react-index-as-key', {
    ...reactStub,
    'list.tsx': `export function List({ rows }: { rows: { id: string }[] }) {
  return [
    rows.map((row, i) => <li key={\`row-\${i}\`} />),
    rows.map((row, i) => <li key={'row-' + i} />),
    rows.map((row, i) => <li key={String(i)} />),
    rows.map((row, i) => <li key={i.toString()} />),
    rows.map((row, i) => <li key={\`\${row.id}-\${i}\`} />),
    rows.map((row, i) => <li key={row.id + i} />),
  ];
}
export function ShadowedString({ rows }: { rows: { id: string }[] }) {
  const String = (position: number) => rows[position].id;
  return rows.map((row, i) => <li key={String(i)} />);
}`,
  });
  assert.deepEqual(found, ['list.tsx:3', 'list.tsx:4', 'list.tsx:5', 'list.tsx:6']);
});

test('react-inline-object-in-jsx-prop also reports inline arrays and functions passed to memo components', (context) => {
  const found = linesOf(context, 'react-inline-object-in-jsx-prop', {
    ...reactStub,
    'view.tsx': `import { memo } from 'react';
const Row = memo((props: { tags?: string[]; onOpen?: () => void; label?: string }) => null);
const Plain = (props: { tags?: string[]; onOpen?: () => void }) => null;
const TAGS = ['a'];
export function View({ open }: { open: () => void }) {
  return [
    <Row tags={['a', 'b']} />,
    <Row onOpen={() => open()} />,
    <Row onOpen={function () { open(); }} />,
    <Row tags={TAGS} onOpen={open} label={\`x\`} />,
    <Plain tags={['a']} onOpen={() => open()} />,
    <ById onOpen={() => open()} />,
    <Shallow onOpen={() => open()} />,
  ];
}
const ById = memo((props: { id?: string; onOpen?: () => void }) => null, (prev, next) => prev.id === next.id);
const Shallow = memo((props: { onOpen?: () => void }) => null, undefined);
export const element = <Row onOpen={() => {}} />;`,
  });
  assert.deepEqual(found, ['view.tsx:13', 'view.tsx:7', 'view.tsx:8', 'view.tsx:9']);
});

test('dom-layout-thrashing reports forEach callbacks over arrays and NodeLists once', (context) => {
  const found = linesOf(context, 'dom-layout-thrashing', {
    'grid.ts': `export function grid(root: HTMLElement, cards: HTMLElement[], sizes: Map<string, HTMLElement>) {
  root.querySelectorAll<HTMLElement>('.card').forEach((card) => {
    card.style.height = card.offsetWidth + 'px';
  });
  cards.forEach((card) => {
    for (const child of Array.from(card.children) as HTMLElement[]) {
      child.style.width = child.clientWidth + 'px';
    }
  });
  const heights = cards.map((card) => card.offsetHeight);
  cards.forEach((card, index) => {
    card.style.minHeight = heights[index] + 'px';
  });
  sizes.forEach((card) => {
    card.style.height = card.offsetWidth + 'px';
  });
  cards.forEach((card) => () => {
    card.style.width = card.offsetWidth + 'px';
  });
  cards.forEach(async (card) => {
    const width = card.offsetWidth;
    await Promise.resolve();
    card.style.width = width + 'px';
  });
}`,
  });
  assert.deepEqual(found, ['grid.ts:3', 'grid.ts:7']);
});

test('dom-listener-without-cleanup accepts a shorthand signal option', (context) => {
  const found = linesOf(context, 'dom-listener-without-cleanup', {
    'keys.ts': `export function keys(signal: AbortSignal, close: () => void) {
  document.addEventListener('keydown', () => close(), { signal });
  document.addEventListener('keyup', () => close(), { passive: true });
}`,
  });
  assert.deepEqual(found, ['keys.ts:3']);
});

test('vue-watch-missing-cleanup reports an Options API mounted hook without an unmount hook', (context) => {
  const found = linesOf(context, 'vue-watch-missing-cleanup', {
    ...vueStub,
    'board.ts': `import { defineComponent } from 'vue';
export const Leaky = defineComponent({
  mounted() {
    setInterval(() => undefined, 1000);
  },
});
export const Released = defineComponent({
  data() { return { timer: 0 }; },
  mounted() {
    this.timer = setInterval(() => undefined, 1000);
  },
  beforeUnmount() {
    clearInterval(this.timer);
  },
});
export const EmptyTeardown = defineComponent({
  mounted: () => window.addEventListener('resize', () => undefined),
  unmounted() {},
});
export const Quiet = defineComponent({
  mounted() {
    setTimeout(() => undefined, 10);
  },
});
export const NotVue = { mounted() { setInterval(() => undefined, 1000); } };
export const SelfReleased = defineComponent({
  mounted() {
    const timer = setInterval(() => undefined, 1000);
    clearInterval(timer);
  },
});`,
  });
  assert.deepEqual(found, ['board.ts:17', 'board.ts:3']);
});

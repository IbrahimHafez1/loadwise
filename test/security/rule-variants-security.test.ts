// Variant rows for browser-facing security rules. Fixtures are inert source text that is only parsed
// and type-checked: names, values and URLs are fictitious, and nothing here is executed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import ts from 'typescript';
import type { CompilerOptions } from 'typescript';
import { createAnalyzer } from '../../lib/security/analyze.js';
import { checks as exposureChecks } from '../../lib/security/exposure/index.js';
import * as frontend from '../../lib/security/exposure/frontend-security.js';
import { rendersJavaScriptUrls } from '../../lib/security/exposure/react-version.js';
import { createFileContext } from '../../lib/security/file-context.js';
import { testRuleVariants, withVariantProgram } from '../shared/rule-variants.js';
import { createTempDirectory, removeTempDirectory } from '../shared/temp-project.js';
import type { RuleVariantSpec, VariantRunner } from '../types/rule-variants.js';

const exposureAnalyzer = createAnalyzer([{ checks: exposureChecks }]);
const frontendAnalyzer = createAnalyzer([
  {
    checks: {
      BinaryExpression: [frontend.checkAssignment],
      CallExpression: [frontend.checkCall],
      JsxAttribute: [frontend.checkJsxAttribute],
      PropertyAssignment: [frontend.checkProperty],
    },
  },
]);

const domOptions: CompilerOptions = { lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], jsx: ts.JsxEmit.Preserve };

// jsx-javascript-url only reports for renderers that keep URLs as written, which it reads from the
// package.json on disk.
const urlProject = createTempDirectory('loadwise-variants-');
after(() => removeTempDirectory(urlProject));
fs.writeFileSync(path.join(urlProject, 'package.json'), JSON.stringify({ dependencies: { react: '^18.2.0' } }));

interface SecurityRunnerOptions {
  fileName?: string;
  files?: Record<string, string>;
  root?: string;
}

function securityRunner(
  analyzer: typeof exposureAnalyzer,
  { fileName = 'main.ts', files = {}, root }: SecurityRunnerOptions = {},
): VariantRunner {
  return (source) =>
    withVariantProgram(
      { root, files: { ...files, [fileName]: source }, main: fileName, options: domOptions },
      (program, sourceFile) => {
        // Rules skip or soften test sources, which would let a negative control pass unread.
        assert.equal(createFileContext(sourceFile).isTestSource, false, sourceFile.fileName);
        return analyzer(program, sourceFile);
      },
    );
}

const reactTypes = {
  'node_modules/@types/react/index.d.ts':
    'declare global { namespace JSX { interface IntrinsicElements { [name: string]: any } } }\nexport {};',
};
const domPurifyTypes = {
  'node_modules/dompurify/index.d.ts':
    'declare const DOMPurify: { sanitize(html: string): string }; export default DOMPurify;',
};
const reactHeader = "import * as React from 'react';\n";
const purifyImport = "import DOMPurify from 'dompurify';\n";

const noImports = 'the fixtures import nothing, so there is no import to alias or convert';
const noCalls = 'the fixtures make no call';
const noObjectKeys = 'the rule reads no object-literal key';
const noGlobal = 'the rule detects no global binding';
const negativesOnlyT5 = 'the harness applies this transform to positives only, and this row has negative controls only';
const noShadowedRead = 'the fixtures read no global from the shadow table';

const cookieHandler = (body: string) => `declare const base: object;\nexport function respond(res: any) { ${body} }`;

const detectionRows: RuleVariantSpec[] = [
  {
    rule: 'client-env-secret-exposed',
    run: securityRunner(exposureAnalyzer),
    positives: [
      'export const key = process.env.NEXT_PUBLIC_DEMO_SECRET_KEY;',
      'export const password = process.env.REACT_APP_DEMO_PASSWORD;',
      'export const key = import.meta.env.VITE_DEMO_PRIVATE_KEY;',
      "import { PUBLIC_DEMO_SECRET } from '$env/static/public';\nexport const key = PUBLIC_DEMO_SECRET;",
      "import { env } from '$env/dynamic/public';\nexport const key = env.PUBLIC_DEMO_PASSWORD;",
    ],
    negatives: [
      'export const key = process.env.NEXT_PUBLIC_DEMO_PUBLISHABLE_KEY;',
      'export const key = process.env.DEMO_SECRET_KEY;',
      "import { DEMO_SECRET_KEY } from '$env/static/private';\nexport const key = DEMO_SECRET_KEY;",
      'const config = { env: { NEXT_PUBLIC_DEMO_SECRET_KEY: 1 } };\nexport const key = config.env.NEXT_PUBLIC_DEMO_SECRET_KEY;',
    ],
    transforms: ['T2', 'T5', 'T6'],
    shadows: ['process'],
    excluded: {
      T1: noCalls,
      T3: noObjectKeys,
      T4: 'build tools inline environment reads by their written form, so the rewrite does not preserve meaning',
      T7: "SvelteKit's `$env/*` modules are ESM-only virtual modules that `require` cannot load",
    },
  },
  {
    rule: 'frontend-storage-secret-token',
    run: securityRunner(frontendAnalyzer),
    positives: [
      "localStorage.setItem('token', 'placeholder');",
      "window.localStorage.setItem('refresh_token', 'placeholder');",
      "const KEY = 'accessToken';\nlocalStorage.setItem(KEY, 'placeholder');",
    ],
    negatives: [
      "localStorage.setItem('theme', 'placeholder');",
      "localStorage.setItem('csrfToken', 'placeholder');",
      "declare const cache: { setItem(key: string, value: string): void };\ncache.setItem('token', 'placeholder');",
    ],
    transforms: ['T1', 'T4', 'T5', 'T6'],
    shadows: ['localStorage', 'window'],
    excluded: { T2: noImports, T3: noObjectKeys, T7: noImports },
  },
  {
    rule: 'postmessage-missing-origin-check',
    run: securityRunner(frontendAnalyzer),
    positives: [
      "window.addEventListener('message', ({ data }) => {});",
      "window.parent.postMessage('ready', '*');",
      "window.postMessage('ready', { targetOrigin: '*' });",
    ],
    negatives: [
      "window.addEventListener('message', (event) => {});",
      "window.addEventListener('message', ({ data, origin }) => {});",
      "window.parent.postMessage('ready', 'https://example.com');",
      "self.addEventListener('message', ({ data }) => {});",
    ],
    transforms: ['T1', 'T3', 'T4', 'T5', 'T6'],
    shadows: ['window'],
    excluded: { T2: noImports, T7: noImports },
  },
  {
    rule: 'cookie-missing-security-flags',
    commonJsDefaultModules: ['express-session'],
    run: securityRunner(exposureAnalyzer),
    positives: [
      cookieHandler("res.cookie('session', 'fictitious-value');"),
      cookieHandler("res.cookie('auth', 'fictitious-value', { httpOnly: false });"),
      cookieHandler("res.status(200).cookie('jwt', 'fictitious-value', { secure: true });"),
      "import session from 'express-session';\ndeclare const app: any;\napp.use(session({ cookie: { secure: false, sameSite: 'lax' } }));",
      "import { serialize } from 'cookie';\nserialize('session', 'fictitious-value', { path: '/' });",
    ],
    negatives: [
      cookieHandler("res.cookie('session', 'fictitious-value', { httpOnly: true, secure: true, sameSite: 'lax' });"),
      cookieHandler("res.cookie('theme', 'dark');"),
      cookieHandler("res.cookie('session', 'fictitious-value', { ...base });"),
      "import session from 'express-session';\ndeclare const app: any;\napp.use(session({ cookie: { httpOnly: true, secure: true, sameSite: 'lax' } }));",
    ],
    transforms: ['T1', 'T2', 'T3', 'T5', 'T7'],
    excluded: {
      T4: 'the rule matches cookie methods in dot-access form only, so this rewrite is outside the syntax it covers',
      T6: noGlobal,
    },
  },
  {
    rule: 'next-image-any-remote-host',
    run: securityRunner(exposureAnalyzer),
    positives: [
      "export default { images: { remotePatterns: [{ protocol: 'https', hostname: '**' }] } };",
      "const nextConfig = { reactStrictMode: true, images: { remotePatterns: [{ hostname: '**' }, { hostname: 'cdn.example.com' }] } };\nexport default nextConfig;",
    ],
    negatives: [
      "export default { images: { remotePatterns: [{ hostname: '**.example.com' }] } };",
      "export const routes = [{ hostname: '**' }];",
      "export default { remotePatterns: [{ hostname: '**' }] };",
    ],
    transforms: ['T3', 'T5'],
    excluded: { T1: noCalls, T2: noImports, T4: 'the fixtures have no member access', T6: noGlobal, T7: noImports },
  },
];

// Negative controls only, by design: safe literals, sanitized static markup and lookalike objects.
// Their variants check for false positives, not detection, which each rule's own tests cover.
const safeControlRows: RuleVariantSpec[] = [
  {
    rule: 'jsx-javascript-url',
    fileName: 'view.tsx',
    run: securityRunner(exposureAnalyzer, { fileName: 'view.tsx', root: urlProject }),
    positives: [],
    negatives: [
      "export const View = () => <a href={'/docs'}>Docs</a>;",
      "export const View = () => <form action={'https://example.com/search'} />;",
      "export const View = () => <a href={'/docs/' + encodeURIComponent('getting started')}>Docs</a>;",
      "const links = { docs: 'https://example.com/docs' };\nexport const View = () => <a href={links.docs}>Docs</a>;",
      "const Card = (props: { href: string }) => <span>{props.href}</span>;\nexport const View = () => <Card href={'/docs'} />;",
    ],
    transforms: ['T1', 'T3', 'T4'],
    excluded: { T2: noImports, T5: negativesOnlyT5, T6: noShadowedRead, T7: noImports },
  },
  {
    rule: 'dom-xss-sink',
    commonJsDefaultModules: ['dompurify'],
    run: securityRunner(frontendAnalyzer, { files: domPurifyTypes }),
    positives: [],
    negatives: [
      "declare const el: HTMLElement;\nel.innerHTML = '<b>static</b>';",
      "declare const el: HTMLElement;\nel.insertAdjacentHTML('beforeend', '<p>static</p>');",
      `${purifyImport}declare const el: HTMLElement;\nel.innerHTML = DOMPurify.sanitize('<b>static</b>');`,
      "const model = { innerHTML: '' };\nmodel.innerHTML = '<b>static</b>';",
    ],
    transforms: ['T1', 'T3', 'T4', 'T7'],
    excluded: { T2: 'the fixtures import only a default binding', T5: negativesOnlyT5, T6: noShadowedRead },
  },
  {
    rule: 'react-dangerously-set-inner-html',
    fileName: 'view.tsx',
    run: securityRunner(frontendAnalyzer, { fileName: 'view.tsx', files: { ...reactTypes, ...domPurifyTypes } }),
    positives: [],
    negatives: [
      `${reactHeader}export const View = () => <div dangerouslySetInnerHTML={{ __html: '<b>static</b>' }} />;`,
      `${reactHeader}${purifyImport}export const View = () => <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize('<b>static</b>') }} />;`,
      `${reactHeader}export const View = () => <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ name: 'Sample' }) }} />;`,
      `${reactHeader}const model = { dangerouslySetInnerHTML: { __html: '<b>static</b>' } };\nexport const markup = model.dangerouslySetInnerHTML.__html;`,
    ],
    transforms: ['T1', 'T3', 'T4'],
    excluded: {
      T2: 'the fixtures import only default and namespace bindings',
      T5: negativesOnlyT5,
      T6: noShadowedRead,
      T7: 'the rule recognizes a React file by its imports, so a converted fixture would not exercise it',
    },
  },
];

// Without a renderer that keeps URLs as written, the URL rule's negative controls prove nothing.
test('the URL controls run in a project their rule reads', () => {
  assert.equal(rendersJavaScriptUrls(path.join(urlProject, 'view.tsx')), true);
});

for (const spec of [...detectionRows, ...safeControlRows]) testRuleVariants(spec);

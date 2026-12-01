import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { analyzeFile } from '../../lib/accessibility/analyze.js';
import { checkTemplateFile } from '../../lib/accessibility/template-file.js';
import { withProgram } from '../performance/helpers.js';

test('HTML language notes recognize fixture evidence independently of a tooling-like folder', () => {
  const page = '<html><head><title>Sample</title></head><body>Text</body></html>';
  const sheet =
    '<html><head><title>SheetJS Table Export</title></head><body><table><tr><td data-t="n">1</td></tr></table></body></html>';
  for (const [name, text, contextual] of [
    ['test/utils/fixtures/admin-build/index.html', page, true],
    ['nodes/SpreadsheetFile/test/spreadsheet.html', sheet, true],
    ['tools/site/index.html', page, false],
    ['tests/browser/site.html', page, false],
    ['public/spreadsheet.html', sheet, false],
  ] as const) {
    const [finding] = checkTemplateFile(name, text);
    assert.equal(finding.ruleId, 'a11y-html-missing-lang');
    assert.deepEqual([finding.line, finding.column], [1, 1]);
    assert.equal(!!finding.contextualReason, contextual, name);
  }
});

test('frame head use is contextual and a separate viewport in the application document stays actionable', () => {
  const source = [
    "import Frame, {PageLayout} from './iframe';",
    'const embedded = <meta name="viewport" content="maximum-scale=1" />;',
    'export const widget = <Frame head={embedded} />;',
    'const shared = <meta name="viewport" content="maximum-scale=1" />;',
    'export const sharedWidget = <Frame head={shared} />;',
    'export const normalHead = <head>{shared}</head>;',
    'export const page = <html lang="en"><head><meta name="viewport" content="maximum-scale=1" /></head></html>;',
    'export const layout = <PageLayout head={<meta name="viewport" content="maximum-scale=1" />} />;',
  ].join('\n');
  withProgram(
    '',
    {
      'Page.tsx': source,
      'iframe.tsx':
        "import {createPortal} from 'react-dom'; export function PageLayout({head}:any){return <head>{head}</head>} export default function Frame({head}:any){return <iframe>{createPortal(head, ref.contentDocument.head)}</iframe>}",
    },
    (program) => {
      const file = program.getSourceFiles?.().find((entry) => path.basename(entry.fileName) === 'Page.tsx');
      assert.ok(file);
      const findings = analyzeFile(program, file).filter(({ ruleId }) => ruleId === 'a11y-viewport-zoom-disabled');
      assert.deepEqual(
        findings.map(({ line, contextualReason }) => [line, !!contextualReason]),
        [
          [2, true],
          [4, false],
          [7, false],
          [8, false],
        ],
      );
      assert.match(findings[0].message, /maximum-scale=1.*embedded document/);
    },
    { jsx: ts.JsxEmit.Preserve },
  );
});

test('frame context follows the rendered component, destination document and returned head', () => {
  const viewport = '<meta name="viewport" content="maximum-scale=1" />';
  const source = [
    "import Frame from 'react-frame-component';",
    "import HostPortal from './host';",
    "import Layout from './layout';",
    'function frameHead() {',
    `  host.push(<head>${viewport}</head>);`,
    `  return <>${viewport}</>;`,
    '}',
    'export const embedded = <Frame head={frameHead()} />;',
    `export const ordinaryPortal = <HostPortal head={<>${viewport}</>} />;`,
    `export const ordinaryLayout = <Layout head={<>${viewport}</>} />;`,
  ].join('\n');
  withProgram(
    '',
    {
      'Page.tsx': source,
      'host.tsx':
        "import {createPortal} from 'react-dom'; export default function HostPortal({head}) {return <><iframe />{createPortal(head,document.head)}</>}",
      'layout.tsx':
        "import {createPortal} from 'react-dom'; export function Embedded({head}) {return <iframe>{createPortal(head, ref.contentDocument.head)}</iframe>} export default function Layout({head}) {return <head>{head}</head>}",
    },
    (program) => {
      const file = program.getSourceFiles?.().find((entry) => path.basename(entry.fileName) === 'Page.tsx');
      assert.ok(file);
      const findings = analyzeFile(program, file).filter(({ ruleId }) => ruleId === 'a11y-viewport-zoom-disabled');
      assert.deepEqual(
        findings.map(({ line, column, contextualReason }) => [line, column, !!contextualReason]),
        [
          [5, 19, false],
          [6, 12, true],
          [9, 51, false],
          [10, 47, false],
        ],
      );
    },
    { jsx: ts.JsxEmit.Preserve },
  );
});

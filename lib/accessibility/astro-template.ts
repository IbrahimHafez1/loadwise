import { createRequire } from 'node:module';
import type { parse as parseAstro } from '@astrojs/compiler/sync';
import type { Node, Point } from '@astrojs/compiler/types';
import { intrinsicTagPattern } from './markup.js';
import type { MarkupAttribute, MarkupDocument, MarkupElement } from './markup.js';

const require = createRequire(import.meta.url);
const maximumMarkupDepth = 500;
const errorSeverity = 1;
const contentDirectives = new Set(['set:html', 'set:text']);

function astroDocument(file: string, text: string): MarkupDocument | undefined {
  const { parse }: { parse: typeof parseAstro } = require('@astrojs/compiler/sync');
  const { ast, diagnostics } = parse(text, { position: true });
  if (diagnostics.some(({ severity }) => severity === errorSeverity)) return;
  const lineStarts = [0, ...Array.from(text.matchAll(/\n/g), (match) => match.index + 1)];

  // The parser can add implicit HTML nodes. Use only locations that correspond to an actual token in the file.
  function location(point: Point | undefined, token: string): { line: number; column: number } | undefined {
    if (!point || point.line < 1 || point.column < 1) return;
    const start = lineStarts[point.line - 1];
    if (start === undefined || !text.startsWith(token, start + point.column - 1)) return;
    return { line: point.line, column: point.column };
  }

  function staticElements(nodes: readonly Node[], depth: number): MarkupElement[] {
    if (depth > maximumMarkupDepth) return [];
    const elements: MarkupElement[] = [];
    for (const node of nodes) {
      if (node.type !== 'fragment' && (node.type !== 'element' || !intrinsicTagPattern.test(node.name))) continue;
      if (node.attributes.some(({ name }) => contentDirectives.has(name.toLowerCase()))) continue;
      if (node.type === 'fragment') {
        for (const child of staticElements(node.children, depth + 1)) elements.push(child);
        continue;
      }
      const elementLocation = location(node.position?.start, '<' + node.name);
      if (!elementLocation) continue;
      const attributes: MarkupAttribute[] = [];
      let hasSpreadAttributes = false;
      for (const attribute of node.attributes) {
        if (attribute.kind === 'spread') {
          hasSpreadAttributes = true;
          continue;
        }
        const at = location(attribute.position?.start, attribute.name);
        if (!at) {
          hasSpreadAttributes = true;
          continue;
        }
        attributes.push({
          name: attribute.name.toLowerCase(),
          value:
            attribute.kind === 'quoted' || attribute.kind === 'empty'
              ? { kind: 'static', text: attribute.value }
              : { kind: 'dynamic' },
          ...at,
        });
      }
      const tagName = node.name;
      const staticText =
        tagName === 'a' && node.children.every((child) => child.type === 'text')
          ? node.children.map((child) => (child.type === 'text' ? child.value : '')).join('')
          : undefined;
      elements.push({
        tagName,
        isIntrinsic: true,
        attributes,
        hasSpreadAttributes,
        ...(staticText === undefined ? {} : { staticText }),
        children: staticElements(node.children, depth + 1),
        ...elementLocation,
      });
    }
    return elements;
  }

  return { file, text, roots: staticElements(ast.children, 0) };
}

export { astroDocument };

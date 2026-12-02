import ts from 'typescript';

const unknownVueBinding = '*';
const syntaxEntities: Readonly<Record<string, string>> = {
  amp: '&',
  apos: "'",
  bsol: '\\',
  dollar: '$',
  grave: '`',
  gt: '>',
  lbrace: '{',
  lcub: '{',
  lt: '<',
  nbsp: '\u00a0',
  NewLine: '\n',
  quot: '"',
  rbrace: '}',
  rcub: '}',
  Tab: '\t',
};
const legacyEntities: ReadonlySet<string> = new Set(['amp', 'gt', 'lt', 'nbsp', 'quot']);

function bindingNames(pattern: string | undefined): string[] {
  if (!pattern?.trim()) return [];
  const script = ts.createSourceFile('bindings.ts', `const [${pattern}] = [];`, ts.ScriptTarget.Latest);
  const [declaration] = script.statements;
  if (!declaration || !ts.isVariableStatement(declaration)) return [];
  const binding = declaration.declarationList.declarations[0]?.name;
  const names: string[] = [];
  function collect(name: ts.BindingName): void {
    if (ts.isIdentifier(name)) names.push(name.text);
    else for (const element of name.elements) if (ts.isBindingElement(element)) collect(element.name);
  }
  if (binding) collect(binding);
  return names;
}

function vueScopeNames(attribute: string, value: string | undefined): string[] {
  const isLoop = attribute === 'v-for';
  const isSlot = attribute === 'v-slot' || attribute.startsWith('v-slot:') || attribute.startsWith('#');
  if ((!isLoop && !isSlot) || !value) return [];
  const expression = decodeVueExpression(value);
  if (expression === undefined) return [unknownVueBinding];
  if (isLoop) {
    const parameters = expression
      .split(/\s+(?:in|of)\s+/, 1)[0]
      .trim()
      .replace(/^\(([\s\S]*)\)$/, '$1');
    return bindingNames(parameters);
  }
  return bindingNames(expression);
}

function svelteScopeNames(block: string, expression: string): string[] {
  if (block === 'each') {
    const pattern = /\bas\s+([\s\S]+)$/.exec(expression)?.[1].replace(/\s+\([\s\S]*\)\s*$/, '');
    return bindingNames(pattern);
  }
  if (block === 'snippet') return bindingNames(/^[\w$]+\(([\s\S]*)\)$/.exec(expression.trim())?.[1]);
  if (block === 'await') return bindingNames(/\s(?:then|catch)\s+([\s\S]+)$/.exec(expression)?.[1]);
  if (block === 'then' || block === 'catch') return bindingNames(expression);
  return [];
}

function decodeCodePoint(body: string): string {
  const code = /^[xX]/.test(body) ? Number.parseInt(body.slice(1), 16) : Number(body);
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\ufffd';
  return String.fromCodePoint(code);
}

// An unrecognized named reference makes the security proof inconclusive. Decode only one pass, as HTML does.
function decodeVueExpression(value: string): string | undefined {
  let complete = true;
  const decoded = value.replaceAll(
    /&(?:#([xX][0-9a-fA-F]+|\d+);?|([A-Za-z][A-Za-z0-9]*)(;?))/g,
    (reference: string, body: string | undefined, name: string | undefined, semicolon: string, offset: number) => {
      if (body) return decodeCodePoint(body);
      if (!name) return reference;
      const canonical = /^(?:AMP|GT|LT|QUOT)$/.test(name) ? name.toLowerCase() : name;
      const replacement = Object.hasOwn(syntaxEntities, canonical) ? syntaxEntities[canonical] : undefined;
      if (!semicolon && (!legacyEntities.has(canonical) || value[offset + reference.length] === '=')) return reference;
      if (replacement !== undefined) return replacement;
      complete = false;
      return reference;
    },
  );
  return complete ? decoded : undefined;
}

export { bindingNames, decodeVueExpression, svelteScopeNames, unknownVueBinding, vueScopeNames };

import fs from 'node:fs';

/** The file's UTF-8 text, or an empty string when it cannot be read. */
function readTextOrEmpty(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** The npm package an import specifier names: `@scope/name` or `name`, without any subpath. */
function packageNameOf(specifier: string): string {
  const [first, second] = specifier.split('/');
  return first.startsWith('@') ? `${first}/${second}` : first;
}

/** The text with every regular-expression metacharacter escaped, so it matches literally. */
function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A camelCase name in snake_case: only lower-to-upper boundaries gain an underscore. */
function snakeCase(name: string): string {
  return name.replaceAll(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

/** A SQL identifier wrapped in `quote`, doubling any `quote` inside it. */
function quoteIdentifier(identifier: string, quote: string): string {
  return quote + identifier.replaceAll(quote, quote + quote) + quote;
}

/** A dotted SQL table name with each part quoted. */
function quoteTable(tableName: string, quote: string): string {
  return tableName
    .split('.')
    .map((part) => quoteIdentifier(part, quote))
    .join('.');
}

/** The index of the newline that ends a SQL `--` comment starting at `index`, or the text length. */
function skipLineComment(text: string, index: number): number {
  const newline = text.indexOf('\n', index);
  return newline === -1 ? text.length : newline;
}

export { escapeRegExp, packageNameOf, quoteIdentifier, quoteTable, readTextOrEmpty, skipLineComment, snakeCase };

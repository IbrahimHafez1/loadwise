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

export { packageNameOf, readTextOrEmpty };

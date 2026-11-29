import path from 'node:path';

// A config's `files` entry that does not exist leaves the program without it, as a missing package
// base leaves its settings out; `noted` keeps the note to one per missing file. Both engines load
// this, so it imports no compiler.
function existingRootFiles(
  config: string,
  fileNames: readonly string[],
  fileExists: (filename: string) => boolean,
  noted: Set<string>,
): string[] {
  return fileNames.filter((filename) => {
    if (fileExists(filename)) return true;
    if (!noted.has(filename)) {
      noted.add(filename);
      console.error(
        `Note: ${filename}, listed in the "files" of ${path.resolve(config)}, does not exist; checked the project without it.`,
      );
    }
    return false;
  });
}

export { existingRootFiles };

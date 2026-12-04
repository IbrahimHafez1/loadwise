// Two ways to get forward slashes, kept apart on purpose. An OS path such as `path.relative` output only
// uses the platform separator, and on POSIX a backslash is a legal filename character, so `toPosixPath`
// splits on `path.sep` and leaves POSIX paths untouched. Compiler file names, globs and user input may mix
// both separators on any platform, so `normalizeSlashes` converts every backslash.
import path from 'node:path';

type PathFlavor = Pick<typeof path, 'relative' | 'sep'>;

/** An OS path with the platform separator replaced by `/`; a no-op on POSIX. */
function toPosixPath(filePath: string, pathFlavor: Pick<PathFlavor, 'sep'> = path): string {
  return filePath.split(pathFlavor.sep).join('/');
}

/** `path.relative(from, to)` with `/` separators. */
function relativePosix(from: string, to: string, pathFlavor: PathFlavor = path): string {
  return toPosixPath(pathFlavor.relative(from, to), pathFlavor);
}

/** A path relative to the working directory with `/` separators, as findings report files; `''` for the directory itself. */
function relativeToWorkingDirectory(filename: string): string {
  return relativePosix(process.cwd(), filename);
}

/** Text with every backslash replaced by `/`, whatever the platform. */
function normalizeSlashes(text: string): string {
  return text.replaceAll('\\', '/');
}

export { normalizeSlashes, relativePosix, relativeToWorkingDirectory, toPosixPath };

export function cleanupBenchmarkFixture(
  directory: string,
  cleanup: () => void,
  warn: (message: string) => void = console.warn,
): void {
  try {
    cleanup();
  } catch (error) {
    warn(`Could not clean benchmark fixture ${directory}\n${error instanceof Error ? error.message : String(error)}`);
  }
}

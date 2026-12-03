export function schedule(save: () => Promise<void>, reportError: (error: unknown) => void) {
  return setTimeout(async () => {
    try {
      await save();
    } catch (error) {
      reportError(error);
    }
  }, 100);
}

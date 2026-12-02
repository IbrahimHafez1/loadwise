export function schedule(save: () => Promise<void>) {
  return setTimeout(async () => {
    await save();
  }, 100);
}

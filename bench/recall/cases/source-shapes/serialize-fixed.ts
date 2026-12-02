export function broadcast(payload: object, listeners: Array<(message: string) => void>) {
  const message = JSON.stringify(payload);
  for (const notify of listeners) {
    notify(message);
  }
}

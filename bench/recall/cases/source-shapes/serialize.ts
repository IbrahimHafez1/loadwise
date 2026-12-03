export function broadcast(payload: object, listeners: Array<(message: string) => void>) {
  for (const notify of listeners) {
    notify(JSON.stringify(payload));
  }
}

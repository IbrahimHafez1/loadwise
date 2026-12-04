// A project class that shares pg's name but is not a database client.
export class Pool {
  async query(text: string, values: unknown[]) {
    return { text, values };
  }
}

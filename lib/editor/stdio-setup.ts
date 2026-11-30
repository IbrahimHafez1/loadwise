import { ensureEditorServer } from './setup-server.js';

/** Emit only the launch details so a client configuration tool can consume stdout. */
export async function printStdioSetup(): Promise<void> {
  const { command, args } = await ensureEditorServer();
  console.log(JSON.stringify({ command, args }, null, 2));
}

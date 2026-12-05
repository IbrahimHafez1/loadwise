import { defaultChannels } from './channel.js';

export async function notifyAll(to: string, body: string): Promise<void> {
  for (const channel of defaultChannels) await channel.send(to, body);
}

export function loadSmsChannel(): unknown {
  // expect: unused-export
  // Required lazily so the SMS SDK only loads when a tenant enables it.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./email-channel.js'); // clean: dependency-cycle
}

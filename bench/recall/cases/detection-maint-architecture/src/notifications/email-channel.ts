import { Channel } from './channel.js';

export class EmailChannel extends Channel {
  async send(to: string, body: string): Promise<void> {
    await fetch('https://mail.internal/send', { method: 'POST', body: JSON.stringify({ to, body }) });
  }
}

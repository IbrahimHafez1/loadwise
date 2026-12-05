import { EmailChannel } from './email-channel.js'; // expect: dependency-cycle

export abstract class Channel {
  abstract send(to: string, body: string): Promise<void>;
}

export const defaultChannels: Channel[] = [new EmailChannel()];

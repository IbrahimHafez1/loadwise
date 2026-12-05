// Order status helpers over a closed union. Positives miss a member with no default; negatives cover all, default, or assert never.
export type OrderStatus = 'pending' | 'paid' | 'shipped' | 'refunded';

export enum Channel {
  Web = 'web',
  Mobile = 'mobile',
  Pos = 'pos',
}

export function statusLabel(status: OrderStatus): string {
  switch (
    status // expect: switch-not-exhaustive
  ) {
    case 'pending':
      return 'Waiting for payment';
    case 'paid':
      return 'Paid';
    case 'shipped':
      return 'On its way';
  }
}

export function channelFee(channel: Channel): number {
  let fee: number;
  switch (
    channel // expect: switch-not-exhaustive
  ) {
    case Channel.Web:
      fee = 30;
      break;
    case Channel.Mobile:
      fee = 25;
      break;
  }
  return fee;
}

export function statusColor(status: OrderStatus): string {
  switch (
    status // clean: switch-not-exhaustive
  ) {
    case 'pending':
      return 'grey';
    case 'paid':
      return 'green';
    case 'shipped':
      return 'blue';
    case 'refunded':
      return 'red';
  }
}

export function canCancel(status: OrderStatus): boolean {
  switch (
    status // clean: switch-not-exhaustive
  ) {
    case 'pending':
    case 'paid':
      return true;
    default:
      return false;
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value ${String(value)}`);
}

export function channelName(channel: Channel): string {
  switch (
    channel // clean: switch-not-exhaustive
  ) {
    case Channel.Web:
      return 'Web';
    case Channel.Mobile:
      return 'Mobile';
    case Channel.Pos:
      return 'Point of sale';
    default:
      return assertNever(channel);
  }
}

export function parseStatus(raw: string): OrderStatus | undefined {
  switch (
    raw // clean: switch-not-exhaustive
  ) {
    case 'pending':
    case 'paid':
      return raw;
  }
  return undefined;
}

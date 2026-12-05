// Shared helpers for the modern-syntax cases, plus var and arguments positives and look-alikes.
export interface User {
  profile: string;
}

export interface Order {
  total: number;
}

export async function fetchUser(id: string): Promise<User> {
  return { profile: id };
}

export async function fetchOrder(id: string): Promise<Order> {
  return { total: id.length };
}

export function report(value: unknown): void {
  process.stdout.write(String(value));
}

export var cacheSize = 10; // expect: var-declaration

export function sumAll() {
  let total = 0;
  for (var index = 0; index < arguments.length; index++) total += arguments[index]; // expect: var-declaration, expect: arguments-object
  return total;
}

export function joinAll() {
  return Array.prototype.join.call(arguments, ','); // expect: arguments-object
}

export function joinRest(...values: string[]) {
  const labels = { arguments: values.length }; // clean: arguments-object
  return values.join(',') + labels.arguments; // clean: arguments-object
}

export function readCall(call: { arguments: string[] }) {
  const { arguments: args } = call; // clean: arguments-object
  for (let index = 0; index < args.length; index++) report(args[index]); // clean: var-declaration
  return args;
}

declare global {
  var loadwiseCache: Map<string, string> | undefined; // clean: var-declaration
}

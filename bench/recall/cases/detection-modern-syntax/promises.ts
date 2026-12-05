// Promise style. Positives mix .then chains into async code or wrap a promise in new Promise;
// negatives are fallbacks, fire-and-forget calls, combinators and wrappers that do real work.
import { fetchOrder, fetchUser, report } from './store.js';

export async function loadUser(id: string) {
  const user = await fetchUser(id).then((found) => found.profile); // expect: then-chain-in-async
  return user;
}

export async function loadOrder(id: string) {
  return fetchOrder(id) // expect: then-chain-in-async
    .then((order) => order.total)
    .catch(report);
}

export const loadTotal = async (id: string) => fetchOrder(id).then((order) => order.total); // expect: then-chain-in-async

export async function loadOrDefault(id: string) {
  return await fetchUser(id).catch(() => undefined); // clean: then-chain-in-async
}

export async function warmCache(id: string) {
  fetchUser(id).then((user) => report(user)); // clean: then-chain-in-async
  await Promise.all([fetchUser(id).then(report), fetchOrder(id).then(report)]); // clean: then-chain-in-async
}

export function loadSync(id: string) {
  return fetchUser(id).then((user) => user.profile); // clean: then-chain-in-async
}

export function wrapUser(id: string) {
  return new Promise((resolve, reject) => fetchUser(id).then(resolve, reject)); // expect: redundant-promise-wrapper
}

export function wrapOrder(id: string) {
  return new Promise((resolve, reject) => {
    // expect: redundant-promise-wrapper
    fetchOrder(id).then(resolve).catch(reject);
  });
}

export function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms)); // clean: redundant-promise-wrapper
}

export function doubled(id: string) {
  return new Promise((resolve, reject) => fetchOrder(id).then((order) => resolve(order.total * 2), reject)); // clean: redundant-promise-wrapper
}

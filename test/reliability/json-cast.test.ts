import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeFile } from '../../lib/reliability/analyze.js';
import { withProgram } from '../performance/helpers.js';

const nativeFixture =
  process.env.PERF_CHECK_TEST_NATIVE === '1' ? await import('../performance/native-fixture.js') : undefined;

function casts(source: string): { line?: number; level: string }[] {
  const findings = nativeFixture
    ? nativeFixture.withNativeFixture('main.ts', { 'main.ts': source }, analyzeFile)
    : withProgram(source, {}, analyzeFile);
  return findings
    .filter(({ ruleId }) => ruleId === 'unchecked-json-cast')
    .map(({ line, contextualReason }) => ({ line, level: contextualReason ? 'contextual' : 'default' }));
}

test('unchecked-json-cast reports request bodies as default and other JSON as contextual', () => {
  const source = `
    interface Order { id: string }
    export function create(req: { body: unknown }) { return req.body as Order; }
    export async function post(request: Request) { return (await request.json()) as Order; }
    export function lambda(event: { body: string }) { return JSON.parse(event.body) as Order; }
    export function read(text: string) { return JSON.parse(text) as Order[]; }
    export async function fetchOrder(response: Response) { return (await response.json()) as Order; }
    export function load(response: Response) { return response.json() as Promise<Order>; }
    export async function generic<T>(response: Response) { return (await response.json()) as T; }
    export async function local() { const req = await fetch('/orders'); return (await req.json()) as Order; }
  `;
  assert.deepEqual(casts(source), [
    { line: 3, level: 'default' },
    { line: 4, level: 'default' },
    { line: 5, level: 'default' },
    { line: 6, level: 'contextual' },
    { line: 7, level: 'contextual' },
    { line: 8, level: 'contextual' },
    { line: 9, level: 'contextual' },
    { line: 10, level: 'contextual' },
  ]);
});

test('unchecked-json-cast leaves validated values and unclaimed targets alone', () => {
  const source = `
    interface Order { id: string }
    declare const OrderSchema: { parse(value: unknown): Order };
    declare function isOrder(value: unknown): value is Order;
    export function create(req: { body: unknown }) { const order = req.body as Order; return OrderSchema.parse(order); }
    export function guarded(text: string) { const order = JSON.parse(text) as Order; return isOrder(order) ? order : undefined; }
    export function raw(text: string) { return JSON.parse(text) as unknown; }
    export function record(text: string) { return JSON.parse(text) as Record<string, unknown>; }
    export function label(text: string) { return JSON.parse(text) as string; }
    export function count(text: string) { return parseInt(text) as number; }
    export function binary(req: { body: unknown }) { if (typeof req.body === 'string') return req.body as string | Uint8Array; }
    export function clone(order: Order) { return JSON.parse(JSON.stringify(order)) as Order; }
    export function partial(text: string) { return JSON.parse(text) as Partial<Order>; }
    export function loose(event: { body: unknown }) { return event.body as { id?: unknown } | null; }
  `;
  assert.deepEqual(casts(source), []);
});

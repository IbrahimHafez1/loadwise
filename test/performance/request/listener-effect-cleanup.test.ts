import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lint } from '../helpers.js';

test('listener leak detects retained DOM elements and mismatched cleanup in effects', () => {
  const source = `declare function useEffect(effect: () => (() => void)): void;
    export function bind(items: string[], container: HTMLElement, onClick: () => void) {
      useEffect(() => {
        for (const item of items) {
          const button = document.createElement('button');
          container.append(button);
          button.addEventListener('click', () => console.log(item));
        }
        container.addEventListener('click', onClick);
        container.addEventListener('keydown', onClick);
        container.addEventListener('keyup', () => onClick());
        return () => {
          container.removeEventListener("keydown", onClick);
          container.removeEventListener('keyup', () => onClick());
        };
      });
    }`;
  assert.deepEqual(
    lint(source)
      .filter((finding) => finding.ruleId === 'node-event-listener-leak')
      .map((finding) => finding.line),
    [7, 9, 11],
  );
});

test('listener leak recognizes request-local file streams with a matching teardown', () => {
  const source = `import { createReadStream as openFile } from 'node:fs';
    const shared = openFile('shared');
    const retained: unknown[] = [];
    declare const handle: () => void;
    export function own(req: { once(event: string, callback: () => void): void }, res: unknown, names: string[]) {
      const local = openFile('file');
      req.once('close', () => local.destroy());
      local.on('error', handle);
      shared.on('error', handle);
      for (const name of names) local.on(name, handle);
    }
    export function abort(req: { once(event: string, callback: () => void): void }, res: unknown) {
      const local = openFile('file');
      req.once('aborted', () => { local.destroy(); });
      local.addListener('error', handle);
    }
    export function escape(req: { once(event: string, callback: () => void): void }, res: unknown) {
      const local = openFile('file');
      req.once('close', () => local.destroy());
      retained.push(local);
      local.on('error', handle);
    }
    export function mismatch(req: { once(event: string, callback: () => void): void }, res: unknown) {
      const local = openFile('file');
      req.once('close', () => shared.destroy());
      local.on('error', handle);
    }
    export function conditional(req: { once(event: string, callback: () => void): void }, res: unknown, enabled: boolean) {
      const local = openFile('file');
      if (enabled) req.once('close', () => local.destroy());
      local.on('error', handle);
    }
    export function finish(req: unknown, res: { once(event: string, callback: () => void): void }) {
      const local = openFile('file');
      res.once('close', () => local.destroy());
      local.on('error', handle);
    }`;
  assert.deepEqual(
    lint(source)
      .filter((finding) => finding.ruleId === 'node-event-listener-leak')
      .map(({ line }) => line),
    [9, 10, 21, 26, 31],
  );
});

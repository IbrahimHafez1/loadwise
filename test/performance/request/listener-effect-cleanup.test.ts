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

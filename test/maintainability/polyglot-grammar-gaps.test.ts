import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDirectory } from '../shared/temp-project.js';
import { analyzePolyglot } from '../../lib/maintainability/polyglot.js';
import { relatedFilesOf } from '../types/polyglot-report.js';
import * as postinstall from '@ast-grep/cli/postinstall.js';

let nativeAvailable = false;
try {
  nativeAvailable = Boolean(postinstall.resolveBinaryPath());
} catch (error) {
  if (!(error instanceof Error && 'code' in error && error.code === 'MODULE_NOT_FOUND')) throw error;
}
const nativeOnly = { skip: !nativeAvailable && 'Optional parser is unavailable' };

async function scan(context: TestContext, sources: Record<string, string>) {
  const root = tempDirectory(context, 'maintainability-grammar-gaps-');
  for (const [name, source] of Object.entries(sources)) fs.writeFileSync(path.join(root, name), source);
  return analyzePolyglot({ root, files: Object.keys(sources) });
}

const deepGo = (name: string) => `package main

func ${name}(items []int, limit int) *int {
	for _, item := range items {
		if item > 0 {
			for limit > 0 {
				if item > limit {
					total := item + limit
					return new(total * 2)
				}
				limit--
			}
		}
	}
	return new(int)
}
`;

test('Go 1.26 new(expr) calls parse and keep their findings', nativeOnly, async (context) => {
  const { findings, unparsable } = await scan(context, {
    'deep.go': deepGo('Deep'),
    'values.go': `package main

import "time"

type Params struct{ Env *string; At *time.Time; On *bool }

func values() Params {
	buffer := new([]byte)
	_ = buffer
	return Params{Env: new("dev"), At: new(time.Now().UTC()), On: new(isOn())}
}

// Error recovery folds the second call into the first one's ERROR node, so it needs a second retry.
func paths() { move("app", new("/"), new("parent")) }
`,
  });
  assert.deepEqual(unparsable, []);
  assert.deepEqual(
    findings.map(({ file, line, ruleId }) => [file, line, ruleId]),
    [['deep.go', 7, 'deep-control-flow']],
  );
});

test('duplicate Go bodies compare their original new(expr) text', nativeOnly, async (context) => {
  const { findings, unparsable } = await scan(context, {
    'first.go': deepGo('First'),
    'second.go': deepGo('Second'),
    // The retry renames `new` to `ne_` internally; a body that really says `ne_` is different code.
    'renamed.go': deepGo('Renamed').replace('new(total', 'ne_(total'),
  });
  assert.deepEqual(unparsable, []);
  const duplicates = findings.filter(({ ruleId }) => ruleId === 'duplicate-implementation');
  assert.equal(duplicates.length, 1);
  assert.deepEqual([duplicates[0].file, ...relatedFilesOf(duplicates[0])], ['first.go', 'second.go']);
});

test('a Go composite-literal new argument stays unparsable rather than misread', nativeOnly, async (context) => {
  const { unparsable } = await scan(context, {
    'literal.go': 'package main\n\nfunc names() *[]string { return new([]string{"a"}) }\n',
  });
  assert.deepEqual(
    unparsable.map(({ file }) => file),
    ['literal.go'],
  );
});

test(
  'Kotlin annotated function types parse in parameters, properties and type arguments',
  nativeOnly,
  async (context) => {
    const { findings, unparsable } = await scan(context, {
      'Screen.kt': `fun Screen(content: @Composable () -> Unit) {}
fun Row(content: @Composable RowScope.() -> Unit = {}) {}
val slot: @Composable (Int) -> Unit = {}
fun Slots(items: List<@Composable () -> Unit>, fallback: (@Composable () -> Unit)?) {}
@Suppress("unused") fun Deep(values: List<Int>, render: @Composable (Int) -> Unit) {
    for (value in values) {
        if (value > 0) {
            while (value > 1) {
                if (value > 2) {
                    render(value)
                }
            }
        }
    }
}
`,
    });
    assert.deepEqual(unparsable, []);
    assert.deepEqual(
      findings.map(({ file, line, ruleId }) => [file, line, ruleId]),
      [['Screen.kt', 9, 'deep-control-flow']],
    );
  },
);

test('C __typeof__ of an address parses in typedefs and function bodies', nativeOnly, async (context) => {
  const { unparsable, languageCounts } = await scan(context, {
    'bridge.h': `typedef __typeof__(&native_core_thumbhash) NativeCoreThumbhashFn;
typedef typeof(&other) OtherFn;
int read_flag(int value) { __typeof__(&value) pointer = &value; return *pointer & 1; }
`,
  });
  assert.deepEqual(languageCounts, { C: 1 });
  assert.deepEqual(unparsable, []);
});

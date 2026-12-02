import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { checkSecurityPolyglot } from '../../lib/security/polyglot.js';
import { main as securityMain, usage as securityUsage } from '../../lib/security/cli.js';
import type { FileMap } from '../types/project-files.js';
import { resolveBinaryPath } from '@ast-grep/cli/postinstall.js';
import { packagePath } from '../../lib/shared/package-root.js';
import { tempProject } from '../shared/temp-project.js';

let nativeAvailable = false;
try {
  nativeAvailable = Boolean(resolveBinaryPath());
} catch (error) {
  if (!(error instanceof Error && 'code' in error && error.code === 'MODULE_NOT_FOUND')) throw error;
}
const nativeOnly = { skip: nativeAvailable ? false : 'optional ast-grep native binary is absent' };

function fixture(context: TestContext, files: FileMap): string {
  return tempProject(context, files, { isolate: false, prefix: 'loadwise sec polyglot ' });
}

const securityRuleRoot = packagePath('polyglot/security');
const expectedRulesByLanguage: Record<string, readonly string[]> = {
  'python.yml': ['python-insecure-deserialization', 'python-unsafe-yaml-load', 'python-subprocess-shell-true'],
  'go.yml': ['go-exec-command-shell', 'go-sql-sprintf-injection'],
  'java.yml': ['java-runtime-exec', 'java-sql-string-concat'],
  'csharp.yml': ['csharp-process-start', 'csharp-ef-from-sql-raw'],
  'rust.yml': ['rust-command-shell', 'rust-unsafe-raw-pointer-deref'],
};

test('security polyglot sgconfig.yml and rule YAML files exist with expected rule IDs', () => {
  const sgconfig = fs.readFileSync(path.join(securityRuleRoot, 'sgconfig.yml'), 'utf8');
  assert.match(sgconfig, /ruleDirs:\s*\n\s*-\s*rules/);
  for (const [file, ruleIds] of Object.entries(expectedRulesByLanguage)) {
    const content = fs.readFileSync(path.join(securityRuleRoot, 'rules', file), 'utf8');
    for (const id of ruleIds) {
      assert.ok(content.includes(`id: ${id}`), `Expected ${id} in ${file}`);
    }
  }
});

test('loadwise sec polyglot validates arguments and prints usage on --help', async () => {
  assert.match(securityUsage, /loadwise sec polyglot/);
  const code = await securityMain(['polyglot', '--help']);
  assert.equal(code, 0);
  await assert.rejects(securityMain(['polyglot']), /Pass at least one/);
});

test('security polyglot scans Python, Go, Java, C# and Rust security patterns', nativeOnly, async (context) => {
  const directory = fixture(context, {
    'app.py': `import pickle, yaml, subprocess, os
data = pickle.loads(raw)
cfg = yaml.load(doc)
safe_cfg = yaml.load(doc, Loader=yaml.SafeLoader)
subprocess.run(cmd, shell=True)
subprocess.run(["ls", "-la"], shell=False)
`,
    'cmd.go': `package demo
import (
  "database/sql"
  "fmt"
  "os/exec"
)
func run(db *sql.DB, user string) {
  exec.Command("sh", "-c", user)
  exec.Command("ls", "-la")
  db.Query(fmt.Sprintf("SELECT * FROM users WHERE name = '%s'", user))
  db.Query("SELECT * FROM users WHERE name = $1", user)
}
`,
    'Exec.java': `import java.sql.Statement;
class Exec {
  void run(Statement stmt, String user) throws Exception {
    Runtime.getRuntime().exec(user);
    stmt.executeQuery("SELECT * FROM users WHERE name = '" + user + "'");
    stmt.executeQuery("SELECT * FROM users");
  }
}
`,
    'Proc.cs': `using System.Diagnostics;
class Proc {
  void Run(string arg, dynamic ctx, string name) {
    Process.Start(arg);
    ctx.Users.FromSqlRaw($"SELECT * FROM Users WHERE Name = {name}");
    ctx.Users.FromSqlRaw("SELECT * FROM Users");
  }
}
`,
    'unsafe_ops.rs': `use std::process::Command;
fn run(ptr: *const i32) -> i32 {
  let _ = Command::new("sh");
  let _ = Command::new("ls");
  unsafe { *ptr }
}
`,
  });

  const result = await checkSecurityPolyglot([directory]);
  assert.equal(result.scannedFiles, 5);
  const foundIds = result.findings.map((finding) => finding.ruleId).sort();
  assert.deepEqual(foundIds, [
    'csharp-ef-from-sql-raw',
    'csharp-process-start',
    'go-exec-command-shell',
    'go-sql-sprintf-injection',
    'java-runtime-exec',
    'java-sql-string-concat',
    'python-insecure-deserialization',
    'python-subprocess-shell-true',
    'python-unsafe-yaml-load',
    'rust-command-shell',
    'rust-unsafe-raw-pointer-deref',
  ]);
});

test(
  'regression: Python rules catch unsafe yaml multi-document loaders and allow safe variants',
  nativeOnly,
  async (context) => {
    const directory = fixture(context, {
      'loaders.py': [
        'import yaml',
        'yaml.load_all(stream)',
        'yaml.unsafe_load_all(stream)',
        'yaml.load_all(stream, Loader=yaml.FullLoader)',
        'yaml.safe_load_all(stream)',
        'yaml.load_all(stream, Loader=yaml.SafeLoader)',
        'yaml.load_all(stream, yaml.SafeLoader)',
        'yaml.load_all(stream, yaml.Loader)',
        'yaml.load_all(stream, yaml.CSafeLoader)',
        'from yaml import CSafeLoader, Loader',
        'yaml.load_all(stream, CSafeLoader)',
        'yaml.load_all(stream, Loader)',
        'yaml.load(stream, yaml.CSafeLoader if use_safe else yaml.UnsafeLoader)',
        'yaml.load_all(stream, (yaml.SafeLoader))',
        'yaml.load_all(stream, (yaml.Loader))',
      ].join('\n'),
    });
    const result = await checkSecurityPolyglot([directory]);
    assert.deepEqual(
      result.findings.map(({ line, ruleId }) => [line, ruleId]),
      [
        [2, 'python-unsafe-yaml-load'],
        [3, 'python-unsafe-yaml-load'],
        [4, 'python-unsafe-yaml-load'],
        [8, 'python-unsafe-yaml-load'],
        [12, 'python-unsafe-yaml-load'],
        [13, 'python-unsafe-yaml-load'],
        [15, 'python-unsafe-yaml-load'],
      ],
    );
  },
);

test('loadwise sec polyglot CLI dispatches and outputs JSON findings', nativeOnly, (context) => {
  const directory = fixture(context, {
    'vuln.py': `import pickle
pickle.loads(payload)
`,
  });
  const bin = path.resolve(import.meta.dirname, '../../bin/loadwise.js');
  const child = spawnSync(process.execPath, [bin, 'sec', 'polyglot', directory, '--json'], {
    encoding: 'utf8',
  });
  assert.equal(child.status, 1);
  const parsed = JSON.parse(child.stdout);
  assert.equal(parsed.scannedFiles, 1);
  assert.equal(parsed.findings.length, 1);
  assert.equal(parsed.findings[0].ruleId, 'python-insecure-deserialization');
});

test(
  'regression: go-sql-sprintf-injection inspects only the SQL text argument across standard and context methods',
  nativeOnly,
  async (context) => {
    const directory = fixture(context, {
      'queries.go': `package demo
import (
  "context"
  "database/sql"
  "fmt"
)
func run(ctx context.Context, db *sql.DB, user string) {
  db.Query(fmt.Sprintf("SELECT * FROM users WHERE name = '%s'", user))
  db.Query("SELECT " + fmt.Sprintf("%s", user))
  db.QueryContext(ctx, fmt.Sprintf("SELECT * FROM users WHERE name = '%s'", user), user)
  db.ExecContext(ctx, fmt.Sprintf("DELETE FROM users WHERE name = '%s'", user))
  db.Query("SELECT * FROM users WHERE name = $1", fmt.Sprintf("prefix-%s", user))
  db.QueryContext(ctx, "SELECT * FROM users WHERE name = $1", fmt.Sprintf("prefix-%s", user))
  db.Exec("UPDATE users SET note = $1 WHERE id = $2", fmt.Sprintf("u:%s", user), 1)
}
`,
    });

    const result = await checkSecurityPolyglot([directory]);
    assert.deepEqual(
      result.findings.map((finding) => ({ ruleId: finding.ruleId, line: finding.line })),
      [
        { ruleId: 'go-sql-sprintf-injection', line: 8 },
        { ruleId: 'go-sql-sprintf-injection', line: 9 },
        { ruleId: 'go-sql-sprintf-injection', line: 10 },
        { ruleId: 'go-sql-sprintf-injection', line: 11 },
      ],
    );
  },
);

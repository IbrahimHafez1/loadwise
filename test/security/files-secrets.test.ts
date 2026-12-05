import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parseSecReport } from './helpers.js';
import { checkSecrets } from '../../lib/security/files/secrets.js';
import { checkCompose } from '../../lib/security/files/compose.js';
import type { TestContext } from 'node:test';
import type { Finding } from '../../lib/shared/types.js';
import type { LocatedFinding } from '../types/security.js';
import { tempProject } from '../shared/temp-project.js';

const bin = path.resolve(import.meta.dirname, '../../bin/loadwise.js');
// Built at run time so this file holds no token-shaped literal.
const randomBody = (length: number) => 'q7Zr3KvX9mBw2LdT5nYc8HfJ4sGa1PeU6oIyN0'.repeat(2).slice(0, length);
const awsKey = 'AKIA' + 'Q7ZR3KVX9MBW2LDT'.slice(0, 16);
const githubToken = 'ghp_' + randomBody(36);
const stripeKey = 'sk_live_' + randomBody(26);
const realPassword = 'k3Jf9xQ2mZ7vB5nL';

function findingMatching(findings: Finding[], pattern: RegExp): Finding {
  const found = findings.find((finding) => pattern.test(finding.message));
  assert.ok(found, `no finding matches ${pattern}`);
  return found;
}

function ruleIds(findings: Finding[]) {
  return findings.map((finding: Finding) => finding.ruleId);
}

test('a tracked .env value for a secret-looking key is reported with a redacted prefix', () => {
  const findings = checkSecrets('.env', `NODE_ENV=production\nJWT_SECRET=${realPassword}\nPORT=3000\n`);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].line, 2);
  assert.match(findings[0].message, /"JWT_SECRET" \(starts "k3Jf…"\)/);
  assert.ok(!JSON.stringify(findings).includes(realPassword));
});

test('placeholders, references, settings and public variables are not reported', () => {
  const lines = [
    'JWT_SECRET=changeme',
    'API_KEY=your-api-key-here',
    'DB_PASSWORD=${DB_PASSWORD}',
    'TOKEN=<token>',
    'SESSION_SECRET=dummy-session-secret',
    'AUTH_TOKEN=test-token-value',
    'JWT_SECRET_EXPIRY=' + realPassword,
    'NEXT_PUBLIC_MAPS_API_KEY=' + realPassword,
    'PASSWORD=short',
    'PRIVATE_KEY=/run/secrets/key',
  ];
  assert.deepEqual(checkSecrets('.env', lines.join('\n')), []);
});

test('quoted values and export prefixes are read', () => {
  const findings = checkSecrets('.env.production', `export STRIPE_SECRET="${realPassword}" # live\n`);
  assert.equal(findings.length, 1);
  assert.match(findings[0].message, /"STRIPE_SECRET"/);
});

test('database URLs with credentials are reported; local default credentials are contextual', () => {
  const remote = checkSecrets('.env', `DATABASE_URL=postgres://app:${realPassword}@db.internal:5432/app`);
  assert.equal(remote.length, 1);
  assert.equal(remote[0].contextualReason, undefined);
  assert.ok(!remote[0].message.includes(realPassword));
  const local = checkSecrets('.env', 'DATABASE_URL=postgres://postgres:postgres@localhost:5432/app');
  assert.equal(local.length, 1);
  assert.match(local[0].contextualReason ?? '', /local service/);
  assert.deepEqual(checkSecrets('.env', 'DATABASE_URL=postgres://user:${DB_PASSWORD}@db:5432/app'), []);
});

test('env templates leave short examples alone and still report provider tokens', () => {
  assert.deepEqual(
    checkSecrets('.env.example', `JWT_SECRET=${realPassword}\nDATABASE_URL=postgres://a:${realPassword}@h/d`),
    [],
  );
  assert.deepEqual(ruleIds(checkSecrets('.env.sample', `AWS_KEY=${awsKey}`)), ['committed-secret']);
});

test('env templates report strong named secrets and credentialed URLs without exposing values', () => {
  const randomSecret = randomBody(36);
  const embeddedPassword = randomBody(42).slice(3);
  const hexSecret = createHash('sha256').update('local-fixture-signing-key!').digest('hex');
  const text = [
    'export AUTH_SECRET="' + randomSecret + '" # synthetic test secret',
    'DATABASE_URL=postgres://fixture:' + embeddedPassword + '@db.invalid/app',
    'SIGNING_SECRET=' + hexSecret,
    'JWT_SECRET=your-secret-value-for-this-example',
    'BUILD_TOKEN=' + 'Ab9'.repeat(12),
    'TEST_PASSWORD=short-fixture-password',
    'DATABASE_URL=postgres://postgres:postgres@localhost/app',
    'PUBLIC_MAPS_API_KEY=' + randomSecret,
    'AUTH_SECRET=' + '0123456789abcdef'.repeat(2),
    'JWT_SECRET=abcdefghijklmnopqrstuvwxyz',
  ].join('\n');
  const findings = checkSecrets('.env.example', text);
  assert.deepEqual(
    findings.map(({ line }) => line),
    [1, 2, 3],
  );
  assert.match(findings[0].message, /AUTH_SECRET/);
  assert.match(findings[1].message, /embeds credentials/);
  assert.match(findings[2].message, /SIGNING_SECRET/);
  for (const credential of [randomSecret, embeddedPassword, hexSecret])
    assert.ok(!JSON.stringify(findings).includes(credential));
});

test('only default credentials on a local host get the local-service exception', () => {
  const findingsFor = (credentials: string, host: string) =>
    checkSecrets('.env', `DATABASE_URL=postgres://${credentials}@${host}/app`);
  for (const [credentials, host] of [
    ['postgres:postgres', 'db.internal'],
    ['postgres:postgres', '[2001:db8::1]'],
    [`app:${realPassword}`, 'localhost'],
  ]) {
    const findings = findingsFor(credentials, host);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].contextualReason, undefined);
  }
  assert.match(findingsFor('postgres:postgres', '[::1]')[0].contextualReason ?? '', /local service/);
  assert.deepEqual(findingsFor('app:changeme', 'localhost'), []);
});

test('a high-entropy lowercase template secret also counts in a localhost URL', () => {
  const password = 'qwertyuiopasdfghjklzxcvbnm';
  const findings = checkSecrets(
    '.env.example',
    ['SIGNING_SECRET=' + password, 'DATABASE_URL=postgres://' + password + ':' + password + '@localhost/app'].join(
      '\n',
    ),
  );
  assert.equal(findings.length, 2);
  assert.ok(findings.every(({ contextualReason }) => contextualReason === undefined));
});

test('a test env file is contextual', () => {
  const [finding] = checkSecrets('.env.test', `JWT_SECRET=${realPassword}`);
  assert.equal(finding.contextualReason, 'Test environment file.');
});

test('high-confidence token formats are reported anywhere, never with the full value', () => {
  const text = [awsKey, githubToken, stripeKey].map((token, index) => `const key${index} = '${token}';`).join('\n');
  const findings = checkSecrets('src/config.ts', text);
  assert.equal(findings.length, 3);
  for (const token of [awsKey, githubToken, stripeKey]) assert.ok(!JSON.stringify(findings).includes(token));
  assert.match(findings[0].message, /AWS access key id \(AKIA…\)/);
  // `--changed-since` also scans untracked files, so the message does not claim the file is committed.
  assert.ok(findings.every(({ message }) => message.endsWith('is stored in a project file.')));
});

test('only a matching Firebase Web client configuration makes its Google API key contextual', () => {
  const key = 'AIza' + randomBody(35);
  const secondaryKey = 'AIza' + randomBody(35).slice(1) + '9';
  const config = {
    apiKey: key,
    authDomain: 'fixture-app.firebaseapp.com',
    projectId: 'fixture-app',
    appId: '1:12345:web:abcd',
  };
  const line = (value: object) => "VITE_APP_FIREBASE_CONFIG='" + JSON.stringify(value) + "'";
  const [firebase, secondary] = checkSecrets('.env.production', line({ ...config, secondaryKey }));
  assert.match(firebase.contextualReason ?? '', /Firebase Web/);
  assert.equal(secondary.contextualReason, undefined);
  assert.ok(!JSON.stringify([firebase, secondary]).includes(key));
  const duplicates = checkSecrets('.env.production', line({ ...config, otherKey: key }));
  assert.deepEqual(
    duplicates.map(({ contextualReason }) => contextualReason),
    [undefined, undefined],
  );
  assert.equal(
    checkSecrets('.env.production', line({ ...config, authDomain: 'other.firebaseapp.com' }))[0].contextualReason,
    undefined,
  );
  assert.equal(checkSecrets('.env.production', 'GOOGLE_API_KEY=' + key)[0].contextualReason, undefined);
  assert.equal(checkSecrets('server/config.json', JSON.stringify(config))[0].contextualReason, undefined);
});

test('sample tokens and private key headers without a body are not reported', () => {
  const text = [
    "const docs = 'AKIAIOSFODNN7EXAMPLE';",
    "const dummy = 'sk_live_" + 'x'.repeat(26) + "';",
    "const header = '-----BEGIN PRIVATE KEY-----';",
    'const regex = /-----BEGIN (RSA )?PRIVATE KEY-----/;',
  ].join('\n');
  assert.deepEqual(checkSecrets('src/keys.ts', text), []);
});

test('a private key block is reported without printing it', () => {
  const body = randomBody(60);
  const findings = checkSecrets(
    'deploy/key.txt',
    `-----BEGIN RSA PRIVATE KEY-----\n${body}\n-----END RSA PRIVATE KEY-----`,
  );
  assert.equal(findings.length, 1);
  assert.ok(!JSON.stringify(findings).includes(body));
});

test('compose environment secrets are reported with a redacted prefix', () => {
  const text = [
    'services:',
    '  api:',
    '    image: api',
    '    environment:',
    `      - JWT_SECRET=${realPassword}`,
    '      - DB_PASSWORD=${DB_PASSWORD}',
    '      - NODE_ENV=production',
    '  worker:',
    '    environment:',
    `      API_KEY: ${realPassword}`,
    '      LOG_LEVEL: debug',
    '    labels:',
    `      SECRET_LABEL: ${realPassword}`,
  ].join('\n');
  const findings = checkCompose(text);
  assert.deepEqual(
    findings.map((finding) => finding.line),
    [5, 10],
  );
  assert.ok(!JSON.stringify(findings).includes(realPassword));

  const flowText = [
    'services:',
    '  app:',
    '    image: app',
    `    environment: { API_TOKEN: "${realPassword}", LOG_LEVEL: "info" }`,
    '  passthrough:',
    '    image: app',
    '    environment: { API_TOKEN }',
  ].join('\n');
  const flowFindings = checkCompose(flowText);
  assert.deepEqual(
    flowFindings.map((finding) => [finding.ruleId, finding.line]),
    [['compose-hardcoded-secret', 4]],
  );
  assert.ok(!JSON.stringify(flowFindings).includes(realPassword));

  const flowAt = (entries: string) =>
    checkCompose(['services:', '  app:', '    image: app', `    environment: ${entries}`].join('\n'));
  assert.equal(flowAt('{ API_TOKEN: null } # keep unset }').length, 0);
  assert.equal(flowAt(`{ NAME: O'Reilly, NOTE: 'hello, API_TOKEN: ${realPassword}' }`).length, 0);
  assert.equal(flowAt('{ API_TOKEN: "\\x24API_TOKEN_FILE" }').length, 0);
  assert.equal(flowAt(`{ NAME: service # note, API_TOKEN: ${realPassword} }`).length, 0);
  assert.equal(flowAt('{ API_TOKEN: &ref $API_TOKEN }').length, 0);
  assert.equal(flowAt(`{ API_TOKEN: &ref ${realPassword} }`).length, 1);
  assert.equal(
    flowAt(`{ API_TOKEN: "\\x${realPassword.charCodeAt(0).toString(16)}${realPassword.slice(1)}" }`).length,
    1,
  );

  const blockScalarText = [
    'services:',
    '  app:',
    '    image: app',
    '    labels:',
    '      help: |',
    '        environment: { API_TOKEN: documentation-only }',
    `    environment: { API_TOKEN: "${realPassword}" }`,
  ].join('\n');
  assert.deepEqual(
    checkCompose(blockScalarText).map((finding) => finding.line),
    [7],
  );
});

function git(root: string, ...args: string[]) {
  const run = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(run.status, 0, run.stderr);
}

interface ScannedProject {
  files: Record<string, string>;
  track?: readonly string[] | false;
  ignore?: string;
}

function scanProject(context: TestContext, { files, track = [], ignore = '' }: ScannedProject) {
  files = {
    'tsconfig.json': '{"compilerOptions":{"types":[]},"include":["*.ts"]}',
    'a.ts': 'export const a = 1;\n',
    ...files,
  };
  const root = tempProject(context, files, { isolate: false, prefix: 'loadwise-secrets-' });
  if (ignore) fs.writeFileSync(path.join(root, '.gitignore'), ignore);
  if (track) {
    git(root, 'init', '-q');
    git(root, 'add', '-f', ...track);
  }
  const run = spawnSync(process.execPath, [bin, 'sec', '--json'], { cwd: root, encoding: 'utf8', windowsHide: true });
  return { run, report: parseSecReport(run.stdout) };
}

test('in a git repository only tracked env files are read; the output never holds the value', (context) => {
  const { run, report } = scanProject(context, {
    files: {
      '.env': `JWT_SECRET=${realPassword}\n`,
      '.env.production': `API_KEY=${realPassword}\n`,
      '.env.example': 'AUTH_SECRET=' + randomBody(36),
    },
    track: ['.env.production', '.env.example', 'a.ts', 'tsconfig.json'],
    ignore: '.env\n',
  });
  const secrets = report.findings.filter((finding: LocatedFinding) => finding.ruleId === 'committed-secret');
  assert.deepEqual(
    secrets.map((finding: LocatedFinding) => finding.file),
    ['.env.example', '.env.production'],
  );
  for (const output of [run.stdout, run.stderr]) {
    assert.ok(!output.includes(realPassword) && !output.includes(randomBody(36)));
  }
});

test('tracked provider tokens agree with the source scanner and are redacted', (context) => {
  // Deterministic nonfunctional fixtures, deliberately stored outside any env key.
  const base57Fixture = 'A2c4D6e8F3g5H7j9K2m4N6p8Q3r5S7t9U2v4W6x8Y3z5B7d9';
  const posthog = 'phs_' + base57Fixture;
  const pypi =
    'pypi-AgEIcHlwaS5vcmc' + Buffer.from('synthetic PyPI signature for scanner tests only!').toString('base64url');
  const { run, report } = scanProject(context, {
    files: {
      'notes.txt': [
        posthog,
        pypi,
        'phc_' + base57Fixture,
        'phs_' + 'A'.repeat(48),
        `Update your publishing setup with ${pypi}`,
        `phc_${base57Fixture} is paired with ${posthog}`,
        'phx_' + 'changeme'.repeat(6),
        'phs_' + 'redacted'.repeat(6),
        'phx_' + 'abcdef'.repeat(8),
      ].join('\n'),
    },
    track: ['notes.txt', 'a.ts', 'tsconfig.json'],
  });
  const findings = report.findings.filter(({ ruleId }) => ruleId === 'committed-secret');
  assert.deepEqual(
    findings.map(({ line }) => line),
    [1, 2, 5, 6],
  );
  for (const output of [run.stdout, run.stderr]) {
    assert.ok(!output.includes(posthog) && !output.includes(pypi));
  }
});

test('outside git, .env files are skipped entirely but other files still scan', (context) => {
  const { run, report } = scanProject(context, {
    files: { '.env': `JWT_SECRET=${realPassword}\n`, 'notes.txt': `key ${githubToken}\n` },
    track: false,
  });
  assert.deepEqual(
    report.findings.map((finding: LocatedFinding) => finding.file),
    ['notes.txt'],
  );
  assert.ok(!run.stdout.includes(githubToken));
});

test('default development passwords in compose are contextual', () => {
  const findings = checkCompose('services:\n  db:\n    environment:\n      POSTGRES_PASSWORD: postgres\n');
  assert.equal(findings.length, 1);
  assert.match(findings[0].contextualReason ?? '', /local service/);
});

test('a secret-manager reference is not a committed value', () => {
  assert.deepEqual(
    checkSecrets('deployment/.env', 'export CLOUDFLARE_API_TOKEN="op://vault/item/field"\nDB_SECRET=vault://kv/app'),
    [],
  );
});

test('a key file named as a test fixture is contextual, a plain key file is not', () => {
  const key = `-----BEGIN PRIVATE KEY-----\n${'QUJD'.repeat(20)}\n-----END PRIVATE KEY-----`;
  assert.equal(checkSecrets('packages/e2e/test-keys.ts', key)[0].contextualReason, 'Test environment file.');
  assert.equal(checkSecrets('lib/insecurity.ts', key)[0].contextualReason, undefined);
  assert.equal(checkSecrets('artifacts/cert/server.key', key).length, 1);
});

test('a private key excerpt ending in an ellipsis is documentation, a complete body is reported', () => {
  const body = 'QUJD'.repeat(20);
  assert.deepEqual(checkSecrets('page.mdx', `KEY="-----BEGIN RSA PRIVATE KEY-----\n${body}...`), []);
  assert.equal(checkSecrets('page.mdx', `KEY="-----BEGIN RSA PRIVATE KEY-----\n${body}\n-----END`).length, 1);
});

test('an env file declaring a local or test NODE_ENV is contextual; a production one is not', () => {
  const entry = `AUTH_SECRET=${realPassword}`;
  const local = checkSecrets('apps/api/src/.env.agent', `NODE_ENV=local\n${entry}`);
  assert.equal(local[0].contextualReason, 'Local development environment file.');
  assert.equal(checkSecrets('.env', `NODE_ENV=production\n${entry}`)[0].contextualReason, undefined);
});

test('a word-only token body is a sample, a random body is reported', () => {
  assert.deepEqual(checkSecrets('scenario.ts', "const text = 'token: xoxp-test-slack-token'"), []);
  assert.equal(checkSecrets('scenario.ts', `const text = 'xoxp-${randomBody(12)}-${randomBody(12)}'`).length, 1);
});

test('provider-format tokens stay at default level in test files and dev env files; generic values and keys are contextual', () => {
  const key = `-----BEGIN PRIVATE KEY-----
${'QUJD'.repeat(20)}
-----END PRIVATE KEY-----`;
  const testSource = checkSecrets(
    'src/auth.test.ts',
    `const id = '${awsKey}'
${key}`,
  );
  assert.equal(findingMatching(testSource, /AWS/).contextualReason, undefined);
  assert.equal(findingMatching(testSource, /private key/).contextualReason, 'Test environment file.');
  const devEnv = checkSecrets(
    '.env',
    `NODE_ENV=development
STRIPE_KEY=${stripeKey}
AUTH_SECRET=${realPassword}`,
  );
  assert.equal(findingMatching(devEnv, /Stripe/).contextualReason, undefined);
  assert.match(findingMatching(devEnv, /AUTH_SECRET/).contextualReason ?? '', /development/);
});

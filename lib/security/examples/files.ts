// Rule id -> [code, note] for the project-file rules. These show env, Dockerfile and compose text,
// not TypeScript.
import type { RuleExamples } from '../types/rule-example.js';

// Keep sorted by rule id; test/shared/registry-order.test.ts checks it.
const examples: RuleExamples = {
  'committed-secret': [
    '# .gitignore\n.env\n# keep .env.example with placeholders only',
    'Remove the file from git, rotate the exposed credential and load the real value from the environment or a secret manager.',
  ],
  'compose-hardcoded-secret': [
    'environment:\n  - JWT_SECRET=${JWT_SECRET}',
    'Substitute the value from the shell or an env file that is not committed, or use a compose secret.',
  ],
  'dockerfile-add-remote-url': [
    'RUN curl -fsSL -o app.tgz https://example.com/app.tgz \\\n && echo "<sha256>  app.tgz" | sha256sum -c -',
    'Download with curl and verify a checksum, or COPY a file you vendored.',
  ],
  'dockerfile-npm-install': [
    'COPY package.json package-lock.json ./\nRUN npm ci',
    'npm ci installs exactly the lockfile versions and fails when package.json and the lockfile disagree.',
  ],
  'dockerfile-runs-as-root': [
    'RUN adduser --system app\nUSER app',
    'Create or reuse a non-root account in the final stage and switch to it with USER.',
  ],
  'dockerfile-secret-in-build': [
    'RUN --mount=type=secret,id=npm_token \\\n  NPM_TOKEN=$(cat /run/secrets/npm_token) npm ci',
    'Use a build secret mount instead of ARG, ENV or COPY, so the value never reaches an image layer.',
  ],
  'dockerfile-unpinned-base-image': [
    'FROM node:22.11-alpine',
    'Pin a version tag, or an image digest for fully reproducible builds.',
  ],
  'github-actions-pull-request-target-checkout': [
    'on: pull_request\nsteps:\n  - uses: actions/checkout@<sha>',
    'Build untrusted pull request code in a pull_request workflow, which gets a read-only token and no secrets.',
  ],
  'github-actions-script-injection': [
    'env:\n  TITLE: ${{ github.event.issue.title }}\nrun: echo "$TITLE"',
    'Pass event text through env: so the shell reads it as data instead of expanding it into the script.',
  ],
  'github-actions-unpinned-action': [
    '- uses: owner/action@0123456789abcdef0123456789abcdef01234567 # v2.1.0',
    'Pin the full commit SHA and keep the release in a comment so Dependabot or Renovate can update it.',
  ],
  'kubernetes-privileged-container': [
    'securityContext:\n  privileged: false',
    'Review the capabilities the workload actually needs before changing its security context.',
  ],
  'template-raw-html-binding': [
    '<div>{{ preview }}</div>',
    'Use escaped interpolation for text, with {{ preview }} in Vue or {preview} in Svelte. Review the source and sanitization when rich content is required.',
  ],
};

export default examples;

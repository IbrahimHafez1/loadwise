import assert from 'node:assert/strict';
import test from 'node:test';
import { checkCircleci, isCircleciFile } from '../../lib/security/files/circleci.js';

const config = '.circleci/config.yml';

function rules(text: string, file = config) {
  return checkCircleci(file, text).map(({ ruleId, line }) => `${ruleId}:${line}`);
}

test('CircleCI config paths are recognised by name', () => {
  for (const file of ['.circleci/config.yml', 'app\\.circleci\\config.yaml']) assert.ok(isCircleciFile(file), file);
  for (const file of ['circleci/config.yml', '.circleci/continue.yml', 'config.yml'])
    assert.ok(!isCircleciFile(file), file);
  assert.deepEqual(rules('jobs:\n  a:\n    steps:\n      - run: echo << pipeline.git.branch >>', 'ci.yml'), []);
});

test('pipeline values pasted into run commands, and branch names given to eval, are reported', () => {
  const text = [
    'version: 2.1',
    'jobs:',
    '  build:',
    '    docker:',
    '      - image: cimg/node:22.11',
    '    steps:',
    '      - checkout',
    '      - run: echo "<< pipeline.git.branch >>"',
    '      - run:',
    '          name: Tag',
    '          command: |',
    '            echo start',
    '            git tag "<<pipeline.trigger_parameters.gitlab.commit_title>>"',
    '      - when:',
    '          condition: true',
    '          steps:',
    '            - run: bash -c "deploy $CIRCLE_BRANCH"',
    'commands:',
    '  notify:',
    '    steps:',
    '      - run: eval "notify ${CIRCLE_BRANCH}"',
  ].join('\n');
  assert.deepEqual(rules(text), [
    'circleci-script-injection:8',
    'circleci-script-injection:13',
    'circleci-script-injection:17',
    'circleci-script-injection:21',
  ]);
  assert.match(checkCircleci(config, text)[0].message, /pipeline\.git\.branch/);
});

test('environment values, trusted pipeline values and parameters pass', () => {
  const text = [
    'version: 2.1',
    'jobs:',
    '  build:',
    '    docker:',
    '      - image: cimg/base:2024.01',
    '    steps:',
    '      - run:',
    '          name: Build << pipeline.git.branch >>',
    '          environment:',
    '            BRANCH: << pipeline.git.branch >>',
    '          command: echo "$BRANCH $CIRCLE_BRANCH << pipeline.git.revision >> << pipeline.number >>"',
    '      - run: ./build.sh "<< parameters.target >>"',
    '      - run: git checkout "$CIRCLE_BRANCH"',
  ].join('\n');
  assert.deepEqual(rules(text), []);
});

test('orbs on @volatile or a dev version are reported, except CircleCI orbs', () => {
  const text = [
    'version: 2.1',
    'orbs:',
    '  slack: example/slack@volatile',
    '  tools: example/tools@dev:alpha',
    '  node: circleci/node@volatile',
    '  aws: example/aws@4.1.0',
    '  major: example/major@4',
    '  inline:',
    '    jobs: {}',
  ].join('\n');
  assert.deepEqual(rules(text), ['circleci-unpinned-orb:3', 'circleci-unpinned-orb:4']);
});

test('Docker executor images without a tag or on :latest are reported', () => {
  const text = [
    'version: 2.1',
    'executors:',
    '  default:',
    '    docker:',
    '      - image: node:latest',
    'jobs:',
    '  build:',
    '    docker:',
    '      - image: cimg/node',
    '      - image: postgres:16.2',
    '      - image: ${{ x }}',
    '      - image: cimg/node@sha256:0000000000000000000000000000000000000000000000000000000000000000',
    '    steps: [checkout]',
  ].join('\n');
  assert.deepEqual(rules(text), ['circleci-unpinned-image:5', 'circleci-unpinned-image:9']);
});

test('a large adversarial command finishes quickly', () => {
  const started = performance.now();
  const text = `jobs:\n  a:\n    steps:\n      - run: ${'<< pipeline.git'.repeat(50_000)} ${'eval '.repeat(50_000)}`;
  checkCircleci(config, text);
  assert.ok(performance.now() - started < 1000, `took ${performance.now() - started} ms`);
});

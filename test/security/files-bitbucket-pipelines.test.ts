import assert from 'node:assert/strict';
import test from 'node:test';
import { checkBitbucketPipelines, isBitbucketPipelinesFile } from '../../lib/security/files/bitbucket-pipelines.js';

const pipeline = 'bitbucket-pipelines.yml';

function rules(text: string, file = pipeline) {
  return checkBitbucketPipelines(file, text).map(({ ruleId, line }) => `${ruleId}:${line}`);
}

test('Bitbucket Pipelines paths are recognised by name', () => {
  for (const file of ['bitbucket-pipelines.yml', 'repo\\bitbucket-pipelines.yml'])
    assert.ok(isBitbucketPipelinesFile(file), file);
  for (const file of ['bitbucket.yml', 'pipelines.yml']) assert.ok(!isBitbucketPipelinesFile(file), file);
  assert.deepEqual(
    rules('pipelines:\n  default:\n    - step:\n        script:\n          - eval "$BITBUCKET_BRANCH"', 'ci.yml'),
    [],
  );
});

test('branch names given to eval or inline code in any step are reported', () => {
  const text = [
    'image: node:22.11',
    'definitions:',
    '  steps:',
    '    - step: &deploy',
    '        name: Deploy',
    '        script:',
    '          - eval "deploy $BITBUCKET_BRANCH"',
    'pipelines:',
    '  branches:',
    "    '**':",
    '      - step:',
    '          script:',
    '            - python3 -c "print(\'${BITBUCKET_BRANCH}\')"',
    '  pull-requests:',
    "    '**':",
    '      - parallel:',
    '          - step:',
    '              after-script:',
    '                - sh -c "notify $BITBUCKET_BRANCH"',
    '      - step: *deploy',
  ].join('\n');
  assert.deepEqual(rules(text), [
    'bitbucket-pipelines-script-injection:7',
    'bitbucket-pipelines-script-injection:13',
    'bitbucket-pipelines-script-injection:19',
  ]);
});

test('branch names read as shell data, and pipes, pass', () => {
  const text = [
    'pipelines:',
    '  default:',
    '    - step:',
    '        script:',
    '          - echo "$BITBUCKET_BRANCH"',
    '          - ./deploy.sh $BITBUCKET_BRANCH',
    '          - eval "$(ssh-agent -s)"; git push origin "$BITBUCKET_BRANCH"',
    '          - pipe: atlassian/slack-notify:2.1.0',
    '            variables:',
    '              MESSAGE: eval "$BITBUCKET_BRANCH"',
  ].join('\n');
  assert.deepEqual(rules(text), []);
});

test('build and step images without a tag or on :latest are reported', () => {
  const text = [
    'image: atlassian/default-image',
    'pipelines:',
    '  default:',
    '    - step:',
    '        image: { name: "node:latest", username: $USER }',
    '        script: [make]',
    '    - step:',
    '        image: node:22.11-alpine',
    '        script: [make]',
  ].join('\n');
  assert.deepEqual(rules(text), ['bitbucket-pipelines-unpinned-image:1', 'bitbucket-pipelines-unpinned-image:5']);
});

// The CI/CD configuration checks beyond GitHub Actions: GitLab CI, Azure Pipelines, CircleCI and
// Bitbucket Pipelines. Each check reads only the files its platform loads by name.
import type { FileFinding } from '../types/file-finding.js';
import { checkAzurePipelines, isAzurePipelinesFile } from './azure-pipelines.js';
import { checkBitbucketPipelines, isBitbucketPipelinesFile } from './bitbucket-pipelines.js';
import { checkCircleci, isCircleciFile } from './circleci.js';
import { checkGitlabCi, isGitlabCiFile } from './gitlab-ci.js';

function isCiPlatformFile(file: string): boolean {
  return isGitlabCiFile(file) || isAzurePipelinesFile(file) || isCircleciFile(file) || isBitbucketPipelinesFile(file);
}

function checkCiPlatforms(file: string, text: string): FileFinding[] {
  return [
    ...checkGitlabCi(file, text),
    ...checkAzurePipelines(file, text),
    ...checkCircleci(file, text),
    ...checkBitbucketPipelines(file, text),
  ];
}

export { checkCiPlatforms, isCiPlatformFile };

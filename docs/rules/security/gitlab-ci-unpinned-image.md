---
id: gitlab-ci-unpinned-image
title: gitlab-ci-unpinned-image
description: "A GitLab CI job image has no version tag or uses :latest."
checker: security
group: "Rules"
impact: low
fixable: manual
---

## What it flags

An `image:` (a string or `name:`) at the top level, under `default:` or in a job of `.gitlab-ci.yml` that has no tag or uses `:latest`. An image with no tag resolves to `:latest`, and both move to new content whenever the publisher pushes, so a later pipeline can run different code with the same secrets and deploy credentials. A version tag still moves for patch releases; a digest (`@sha256:...`) is fully reproducible. Not flagged: images with any other tag, a digest, or a variable (`$CI_REGISTRY_IMAGE`). `services:` images are not checked.

```yaml
image: node:22.11-alpine
```

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "gitlab-ci-unpinned-image": "off" }
}
```

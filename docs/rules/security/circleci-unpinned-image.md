---
id: circleci-unpinned-image
title: circleci-unpinned-image
description: "A CircleCI Docker executor image has no version tag or uses :latest."
checker: security
group: "Rules"
impact: low
fixable: manual
---

## What it flags

An `image:` in the `docker:` list of a job or executor in `.circleci/config.yml` that has no tag or uses `:latest`. An image with no tag resolves to `:latest`, and both move to new content whenever the publisher pushes, so a later pipeline can run different code with the same secrets and deploy credentials. A version tag still moves for patch releases; a digest (`@sha256:...`) is fully reproducible. Not flagged: images with any other tag, a digest, or a variable (`$CI_REGISTRY_IMAGE`).

```yaml
docker:
  - image: cimg/node:22.11
```

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "circleci-unpinned-image": "off" }
}
```

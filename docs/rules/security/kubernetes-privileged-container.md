---
id: kubernetes-privileged-container
title: kubernetes-privileged-container
description: "A Kubernetes workload explicitly requests a privileged container."
checker: security
group: "Rules"
impact: high
fixable: manual
---

## What it flags

Reads Kubernetes YAML as a document tree and reviews explicit boolean `privileged: true` values in regular, init, and ephemeral containers. Recognizes Pods and the built-in apps and batch workload kinds at their supported v1 API versions. Review legitimate infrastructure and node administration uses against the deployment policy. [Pod Security Standards](https://kubernetes.io/docs/concepts/security/pod-security-standards/)

Render supported deployment manifests before scanning when the source uses unresolved Helm templates. Findings are contextual and carry no automatic edit.

If a recognized workload needs rendering, the security scan reports the skipped file and exits with code 2. It withholds the security baseline and bulk `sec --fix` edits. Explicit `sec --fix --only <id>` edits can still apply, and the JSON fix receipt lists the skipped files. A multi-checker `check --write-baseline` updates each checker section independently, so complete checkers can still update their sections.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` or pass `--ignore kubernetes-privileged-container` to skip its YAML checks. File overrides can re-enable a rule disabled in the configuration. Files remain eligible for other security checks.

```json
{ "rules": { "kubernetes-privileged-container": "off" } }
```

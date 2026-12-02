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

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{ "rules": { "kubernetes-privileged-container": "off" } }
```

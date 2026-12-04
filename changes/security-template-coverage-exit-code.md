---
section: Fixed
---

- `loadwise sec` and `loadwise check` no longer exit with code 2, withhold the security baseline or block bulk `sec --fix` because of Helm or other templated Kubernetes YAML. Only recognized workloads (Pods and the built-in apps and batch kinds) are reviewed by `kubernetes-privileged-container`; when one needs rendering or cannot be parsed, the scan prints a stderr coverage note and keeps the exit code. Services, ConfigMaps and other resources are left alone.
- A Vue component whose `<template lang="pug">` (or another unsupported preprocessor) contains no `v-html` is no longer reported as a skipped file, so it no longer forces exit code 2. A preprocessed template that does contain `v-html` is still reported as skipped coverage by `template-raw-html-binding`.

---
id: unused-dependency
title: unused-dependency
description: "An installed runtime dependency has no references in a private project."
checker: maintainability
group: "What gets checked"
impact: low
fixable: manual
related: [unused-export]
---

## What it flags

An installed package declared in the root `package.json` under `dependencies` when the project has no visible references to it. Loadwise uses the declaration as the finding location. Source references, including type-only imports, and mentions in scripts, configuration, styles and workflows count as evidence of use. An ordinary nested tooling manifest also counts as usage evidence.

Loadwise checks complete scans of a private project with no declared package workspaces. It leaves development dependencies, optional dependencies, known peer requirements, type packages and packages that supply a command-line executable alone. It also skips this rule when a partial scan, unreadable input or unknown package loader makes it unsafe to infer that a dependency is unused. A missing installation keeps that package out of the finding list.

## What to change

Check deployment scripts, plug-ins and runtime integrations for usages outside the repository. If the dependency is unnecessary, remove it with the project's package manager, review the lockfile and run the project tests. Loadwise does not uninstall dependencies or edit their declarations.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "unused-dependency": "off" }
}
```

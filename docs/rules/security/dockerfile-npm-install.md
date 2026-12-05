---
id: dockerfile-npm-install
title: dockerfile-npm-install
description: "A Dockerfile runs `npm install` after copying the lockfile, so the image can resolve versions the lockfile does not pin."
checker: security
group: "Rules"
impact: low
fixable: manual
---

## What it flags

A `RUN npm install` or `RUN npm i` (shell form, exec form, or a line of a `RUN <<EOF` heredoc), with only flags and an optional shell comment after it, npm options allowed before the subcommand (`npm --prefix /app install`), and optionally after `NAME=value` assignments, in a stage that has already copied `package-lock.json` or `npm-shrinkwrap.json` by name (or builds `FROM` an earlier stage that did), or that bind-mounts the lockfile into the same `RUN`. The `package*.json` glob counts only when a `package-lock.json` sits beside the Dockerfile (the glob does not match `npm-shrinkwrap.json`). When `package.json` and the lockfile disagree, `npm install` resolves other versions and rewrites the lockfile instead of failing. `npm ci` installs exactly the locked tree and is usually faster in a clean image.

Not flagged: `npm ci`, installing named packages (`npm install -g pnpm`), `npm install --no-package-lock`, `--package-lock=false` or `--package-lock-only`, a stage that copied only `package.json`, the `package*.json` glob with no lockfile beside the Dockerfile, and `COPY . .` (the rule cannot tell whether the build context has a lockfile). Yarn and pnpm installs are not checked.

```dockerfile
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
```

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "dockerfile-npm-install": "off" }
}
```

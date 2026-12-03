# Loadwise

[![npm](https://img.shields.io/npm/v/loadwise)](https://www.npmjs.com/package/loadwise) [![check](https://github.com/IbrahimHafez1/loadwise/actions/workflows/check.yml/badge.svg)](https://github.com/IbrahimHafez1/loadwise/actions/workflows/check.yml) [![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/IbrahimHafez1/loadwise/badge)](https://scorecard.dev/viewer/?uri=github.com/IbrahimHafez1/loadwise) [![license](https://img.shields.io/npm/l/loadwise?cacheSeconds=3600)](LICENSE)

**[npm package](https://www.npmjs.com/package/loadwise)** · **[Documentation](https://loadwise.mintlify.app/)** · **[Accuracy Scorecard](https://github.com/IbrahimHafez1/loadwise/blob/main/bench/corpus/scorecard.md)** · **[Sponsor](https://github.com/sponsors/IbrahimHafez1)**

[Quick Start](#install--quick-start) · [Commands](#commands) · [GitHub Action](#github-action) · [AI Agents & Editor](#use-with-ai-coding-agents) · [Rule Reference](#full-rule--checker-reference) · [Sponsors](#sponsors)

![Loadwise finds repeated array lookups, previews a Set-based edit with loadwise fix, applies it with --apply, and checks the project again](https://raw.githubusercontent.com/IbrahimHafez1/loadwise/a18e6e8fd6adbe89ace3f2f0a638471e85d189a7/docs/assets/cli-workflow.gif)

You already run `tsc`, ESLint, and CI. None of them stop a pull request that starts a PostgreSQL transaction on a connection pool and accidentally sends `BEGIN`, `UPDATE`, and `COMMIT` to different connections:

```ts
// transfer.ts — passes tsc and ESLint cleanly
import type { Pool } from 'pg';

export async function transfer(pool: Pool, fromId: string, toId: string, amount: number) {
  await pool.query('BEGIN');
  await pool.query('UPDATE accounts SET balance = balance - $1 WHERE id = $2', [amount, fromId]);
  await pool.query('UPDATE accounts SET balance = balance + $1 WHERE id = $2', [amount, toId]);
  await pool.query('COMMIT');
}
```

With **Node.js 22.13.0 or later**, run `npx loadwise check` locally—no config file, no API key, no network upload by default (opt-in crash reporting stays off unless you run `npx loadwise --report-crashes check`, set `LOADWISE_CRASH_REPORTS=1`, or configure a valid `LOADWISE_SENTRY_DSN`), and your source files stay untouched. This excerpt focuses on the reliability checker.

```text
$ npx loadwise check --only rel
Scope: . (all files)
Checkers: rel

== Reliability ==
[pg-transaction-on-pool] critical (2 findings)
  Why: Each pool.query() can run on a different connection, so BEGIN and COMMIT do not share one
       transaction. Use `const client = await pool.connect()`, run every statement on `client`, and
       call `client.release()` in finally.
  transfer.ts:5:14 #245ca194d514
```

Both findings point to the same review-marked fix. Preview the edit for the first finding and apply it after reviewing the diff.

```sh
npx loadwise fix --only rel --id 245ca194d514 --dry-run
npx loadwise fix --only rel --id 245ca194d514
```

The full rescan reports zero findings.

```text
$ npx loadwise check
Scope: . (all files)
Checkers: perf, rel, maint, sec, a11y

== Performance ==
1 file checked, 0 findings.

== Reliability ==
1 file checked, 0 findings.

== Maintainability ==
1 source file, 0 findings, 0 contract findings.

== Security ==
1 file checked, 0 findings.
```

_Loadwise skips accessibility on projects without frontend sources._

## Five Checkers in One CLI

Loadwise checks TypeScript and JavaScript projects—deepest on backend and database code, plus React, Next.js, Vue, and Angular frontends:

- **Performance** (`loadwise perf`): N+1 queries, ORM/SQL query integrity, blocking sync calls, quadratic collection loops, React/Vue/Angular render & cleanup issues, schema-aware indexes, OpenTelemetry traces, and optional read-only DB inspection.
- **Reliability** (`loadwise rel`): transaction-client escapes (`pg`, Prisma, TypeORM), unreleased checkouts, unhandled rejections and swallowed errors, missing HTTP/pool timeouts, idempotency keys, migration lock risks, and breaking OpenAPI changes.
- **Maintainability** (`loadwise maint`): deep nesting, branch complexity, duplicate implementations, dependency cycles, and declared architecture boundaries.
- **Security** (`loadwise sec`): request-to-sink injection, auth/crypto flaws, exposed secrets (including client bundles), unsafe HTML/URLs, Docker/Compose checks, row-scope verification, and optional `--online` advisories.
- **Accessibility** (`loadwise a11y`): missing alt text, unlabelled controls, non-interactive click handlers, invalid ARIA, and missing page language in JSX, HTML, Vue, Svelte, and Angular templates.

See the **[corpus rule scorecard](https://github.com/IbrahimHafez1/loadwise/blob/main/bench/corpus/scorecard.md)** for measured precision and recall across 17 pinned open-source repositories, and **[docs/rules](https://github.com/IbrahimHafez1/loadwise/tree/main/docs/rules)** for per-rule documentation.

A [Playwright case study](docs/case-studies/playwright-launch-server.mdx) follows a Loadwise finding through reproducible CLI behavior and upstream verification.

> **Pre-1.0.** Loadwise is under active development. Rule IDs, CLI flags, the JSON report, and config schema can change in a minor release (see [CHANGELOG.md](https://github.com/IbrahimHafez1/loadwise/blob/main/CHANGELOG.md)). False-positive reports are the most useful feedback: [open one](https://github.com/IbrahimHafez1/loadwise/issues/new?template=false-positive.yml).

## Install & Quick Start

Use Node.js 22.13.0 or later. Install Loadwise in the project with `npm install --save-dev loadwise`, or use `npx` for a one-off run.

```sh
npx loadwise check                            # scan the project
npx loadwise explain array-repeated-membership # understand a rule
npx loadwise explain --list --checker perf    # browse rule IDs
npx loadwise fix                              # preview automatic edits
```

See the [companion lint setup](docs/quickstart.mdx#use-loadwise-alongside-a-linter) for a reproducible overlap check and a CI example.

Run `npx loadwise fix --apply` to apply the automatic edits. To work on local changes only, use `npx loadwise check --uncommitted` and `npx loadwise fix --uncommitted`. Use `npx loadwise --version` to see the installed version.

Use `npx loadwise fix --patch > preview.diff` to export edits without changing project files. Add `--record-reversal` to an applied fix to keep a private receipt, then use `npx loadwise fix --reverse <run-id>` to preview undoing that run.

Use `npx loadwise fix --polyglot-preview <sha256> --id <finding-id>` to review a supported Python debugger edit without writing files. Save the ID from a maintainability scan and the SHA-256 of the original file.

After your first scan, [share a useful finding or a false positive](https://github.com/IbrahimHafez1/loadwise/issues/203). One rule ID and a sentence about what you fixed or why the code was safe are enough. If Loadwise helped, [give it a star on GitHub](https://github.com/IbrahimHafez1/loadwise). To contribute code or docs, [pick a good first issue](https://github.com/IbrahimHafez1/loadwise/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22).

**With an AI coding agent**, say **“Run Loadwise”** in your project chat. The agent runs the installed CLI directly, verifies findings against callers and tests, and asks before making edits. [Active-agent workflow and optional MCP setup](#using-loadwise-with-an-active-coding-agent)

### Try a finding and a fix

From a project with `loadwise` installed, copy the bundled example to a disposable file and scan it:

```sh
node -e "require('node:fs').copyFileSync(require.resolve('loadwise/examples/slow.ts'), 'loadwise-demo.ts', require('node:fs').constants.COPYFILE_EXCL)"
npx loadwise perf loadwise-demo.ts
npx loadwise explain array-repeated-membership
npx loadwise perf loadwise-demo.ts --fix --only FINDING_ID
npx loadwise perf loadwise-demo.ts
```

Replace `FINDING_ID` with the `#id` printed by the first scan, then remove `loadwise-demo.ts` when finished. In your own application, install dependencies and generate any ORM client (`npx prisma generate`) first, then check stderr coverage notes for any skipped inputs. Start with `--min-impact high` to triage large reports.

The [packaged examples guide](examples/README.md) includes an offline exercise and clean control for each checker, plus a Python scan.

### Read-only Node.js scan

```js
import { scan } from 'loadwise';

const result = await scan({ directory: './app', checkers: ['performance'] });
if (result.status === 'invalid-input') throw new Error(result.notes);
for (const finding of result.report?.performance?.findings ?? []) {
  console.log(finding.ruleId, finding.file, finding.line);
}
if (result.status === 'incomplete') console.error(result.notes);
```

`scan()` runs the installed `loadwise check --json` in the selected directory, which defaults to the caller's working directory. Its options include `checkers`, `config` (relative to that directory), `workspace`, and one Git scope (`staged`, `uncommitted`, or `changedSince`). Findings and `_coverage` use the CLI report format.

Use `status` to check coverage. A complete scan can return findings. An incomplete scan preserves the CLI exit code, any available report, and diagnostic notes. For example, a selected source checker that lacks a project configuration can return no report with exit code 0. A checker explicitly marked `not-applicable` counts as complete. Invalid scan arguments or configuration return `invalid-input` with notes. This first API covers read-only checks.

## Commands

Generate shell completion with `loadwise completion bash` or `loadwise completion powershell`. Save and source the script for the current session to complete commands, options, checker names and project paths. See the [shell completion examples](https://loadwise.mintlify.app/commands#shell-completion).

| Task                                  | Commands                                                                                                                                                                                                                            |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scan a project or branch              | `loadwise check [directory]`, `loadwise check --uncommitted`, `loadwise check --changed-since origin/main`, `loadwise check --staged`                                                                                               |
| Understand a finding                  | `loadwise explain <rule-id>`                                                                                                                                                                                                        |
| Preview or apply edits                | `loadwise fix` previews automatic fixes. `loadwise fix --apply` writes them. `loadwise fix --id <finding-id>` writes one selected fix.                                                                                              |
| Focus on one checker                  | `loadwise check --only perf`. Choose from `perf`, `rel`, `maint`, `sec`, and `a11y`. Each also has a direct command for specialized options.                                                                                        |
| Review migrations or API changes      | `loadwise rel migrations`, `loadwise rel contracts`                                                                                                                                                                                 |
| Investigate slow database operations  | `loadwise perf db` for database inspection, `loadwise perf plan <file>` for an execution plan, `loadwise perf traces <file>` for an OTLP trace                                                                                      |
| Check dependencies or other languages | `loadwise sec deps --online`, or `polyglot` under `loadwise perf`, `loadwise rel`, or `loadwise sec`                                                                                                                                |
| Inspect module dependencies           | `loadwise maint --graph <file>`                                                                                                                                                                                                     |
| Install editor diagnostics            | `loadwise editor setup` detects the editor or lets you select one. Use `--editor stdio` for a custom language client.                                                                                                               |
| Connect a coding agent                | `loadwise agent mcp --print-config`, `loadwise agent init`. Use `agent init --mode ask` or `--mode auto` to configure edit permissions. See `loadwise agent --help` for review prompts, pending reports, history, and verification. |
| Report a false positive               | `loadwise report-fp --rule <rule-id>`                                                                                                                                                                                               |

Run `loadwise check --help` for scan options and `loadwise fix --help` for edit options. Bare `loadwise` runs the configured checks in the current directory. Use `--skip maint` to run every checker except maintainability. Both `--only` and `--skip` on `check` accept short and full checker names, such as `--only perf,security`.

`check` accepts these flags and passes them to every selected checker:

- `--json` prints one object with a key per selected checker, `{ "performance": report, "reliability": report, "maintainability": report, "security": report, "accessibility": report }`. A checker with no usable report has `null`. The optional `_coverage` object marks checks that failed or produced partial results as `incomplete` with their exit code. It marks accessibility as `not-applicable` with reason `no-frontend-sources` when there are no frontend sources. A bare `null` still counts as unavailable in `agent verify`.
- `--format text|json|sarif|github|gitlab|junit|checkstyle|markdown|html` picks the combined report format. The checker commands accept `text`, `json`, `sarif`, and `github`. `--json` is an alias for `--format json`. Exit codes do not depend on the format.
- `--include-contextual` also shows lower-priority findings (one-off blocking calls in CLI startup, test and seed sources and similar), each with its reason. JSON counts the hidden ones in `contextualFindingCount`; in the expanded view they appear in `findings` with a `contextualReason`.
- `--uncommitted` checks all local changes since `HEAD`, including staged and unstaged lines and untracked files. It requires an initial commit. Choose one change filter per run. `--staged` or `--changed-since <git-ref>` reports only findings on changed lines (see [Changed lines](#changed-lines)).
- `--fail-on contract|all` sets the exit threshold. By default, performance, reliability, security and accessibility fail on displayed findings, and a full maintainability scan fails on contract violations. Changed-line maintainability scans fail on any displayed finding. Configured rule levels can change these defaults.
- `--min-impact <low|medium|high|critical>` reports only findings at that level or above (see [Impact levels](#impact-levels)).
- `--config <file>`, `--ignore <rule-id>` and `--workspace <name|path>` are described under [Configuration](#configuration); `--online` adds the [dependency checks](#dependency-checks).
- `--write-baseline [file]` records the current findings and `--baseline [file]` reports only findings not recorded. The default file is `loadwise-baseline.json` in the checked directory, with one section per checker; the checker commands take the same flags and read or write only their own section. Entries match on rule, file and flagged code, with a count per entry so N recorded copies allow N findings. Refreshed JavaScript and TypeScript baselines also match after spacing changes and removal of optional statement-ending semicolons. Text output ends with `N baseline findings hidden.` and `--json` adds `baselineHidden`. A full comparison reports unmatched entries in `baselineStale`; a partial one, such as a changed-line or single-file scan, reports `null`. Refresh the baseline using its original scope and settings. Not combinable with `--fix`, and `--write-baseline` not with `--staged` or `--changed-since`. `loadwise rel migrations` keeps its own baseline.

SARIF includes ordered trace locations, related locations and known source ranges. Optional locations that cannot be resolved are omitted. Trace steps omit the source snippets shown in local reports. Review exports before sharing them because related-location messages and replacement suggestions can contain source details. Rule descriptors carry default alert levels and registered Loadwise impact. Rules with reviewed weakness mappings carry CWE tags. Rule impact is a Loadwise label, while precision and numerical security scores require separate evidence. [SARIF 2.1.0](https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html) · [CWE-79](https://cwe.mitre.org/data/definitions/79.html) · [CWE-89](https://cwe.mitre.org/data/definitions/89.html) · [CWE-918](https://cwe.mitre.org/data/definitions/918.html)

SARIF replacement suggestions require an automatic, nonconflicting single-line change in a regular, in-project UTF-8 file of at most 1 MiB. All runs in the report verify original lines against a shared snapshot per target and record its SHA-256 hash. A consumer should check that the current file matches this hash before applying a replacement. Fix verification allows up to 256 distinct project and target path resolutions and 8 MiB of source reads per report. Missing paths count toward that limit. If verification exceeds either budget or cannot resolve a path for another reason, the report keeps every finding and leaves out replacement suggestions. GitHub Code Scanning documents support for code flows and can link related locations referenced in an alert message. Use a fix-capable SARIF viewer to inspect replacements. [GitHub's SARIF support](https://docs.github.com/en/code-security/reference/code-scanning/sarif-files/sarif-support)

**Exit codes:** **0** passed, **1** a checker met its exit threshold, **2** invalid input or configuration in any checker, a checker that produced no result, or a scan that skipped a file. A JavaScript or TypeScript file that does not parse, or whose analysis fails, is skipped while every other file is still reported; it is named on stderr and in a `skippedFiles` array of `{ file, reason }` in `--json` output (also with `--fix` and `--write-baseline`). `check` keeps that checker's findings, marks its SARIF run as not successful and emits a GitHub warning for each skipped file. A file that exists but cannot be read (the schema snapshot, `package.json`, a review directive) prints a note on stderr; an absent file stays silent.

**Projects and workspaces.** The source checkers use the directory's `tsconfig.json` or `jsconfig.json`. Without one, `check` looks for workspace packages (`package.json` `workspaces`, `pnpm-workspace.yaml` or `lerna.json`) and checks each one's config in one report, grouped per package. A package with a `package.json` and no config has its JavaScript and TypeScript sources inferred from the project inventory and checked with ES2022 and NodeNext defaults; a package whose TypeScript sits under a sub-folder's own `tsconfig.json` still needs a config at its root. When performance and reliability are selected together, they share a type-check unless a baseline is being written. A complete text scan with automatic fixes prints a scoped `loadwise fix` preview command when the fix command supports the scan filters. For specialized filters, review the individual findings and their checker-specific fix commands.

**Cache.** `loadwise check` reuses the previous result for an unchanged Git project from the `loadwise` folder of the OS cache directory. Any edit to a tracked or untracked (not ignored) file, a package install that rewrites `node_modules`, a different flag or a new Loadwise version runs a fresh scan; `LOADWISE_NO_CACHE=1` always scans afresh. Fixes, `--staged`, `--changed-since`, `--online` and `--write-baseline` runs are never cached.

Set `LOADWISE_SCAN_CACHE_DEBUG=1` to see per-checker hits, misses, bypasses and the cache directory on stderr. See the [cache settings](docs/commands.mdx) for retention and isolated roots.

**Memory.** On large projects the checkers run with a larger Node memory limit, 60% of the machine's memory, at least 4096 MB and at most 16384 MB (never below Node's own default). A `--max-old-space-size` you set in `NODE_OPTIONS` is never overridden. Direct `loadwise perf`, `loadwise sec` and `loadwise maint` runs re-launch once to apply the limit. If a checker still runs out of memory, `check` names it and the limit it had, tells you to raise it with `NODE_OPTIONS=--max-old-space-size=<megabytes>`, and exits 2. The native engine (`--engine native`) uses much less memory on most projects.

### Fixes

```bash
npx loadwise fix                                  # preview automatic edits
npx loadwise fix --apply                          # apply automatic edits
npx loadwise fix --all                            # generated edits eligible for bulk application
npx loadwise fix --all performance security       # only the named checkers
npx loadwise fix --all --dry-run                  # preview all edits eligible for bulk application
```

A preview prints the diff and a matching apply command when automatic edits are available. The existing `--yes` spelling also applies automatic fixes. Add `--dry-run` to preview an explicit write mode such as `--all` or `--id`.

Use the same directory, project configuration, workspace, and changed-line selection when going from a scan to a fix:

```sh
npx loadwise check ./apps/store --only perf --changed-since origin/main
npx loadwise fix ./apps/store --only perf --changed-since origin/main
npx loadwise fix ./apps/store --only perf --changed-since origin/main --id FINDING_ID
```

`--config <file>` selects the project configuration. Repeat `--workspace <name-or-path>` to select packages. Use `--uncommitted`, `--staged`, or `--changed-since <ref>` to limit edits to changed lines. A generated edit that needs lines outside that scope is skipped as a whole. With `--staged`, a file that also contains unstaged edits is deferred because its working-tree line numbers can differ from the index. Fixes edit the working tree and leave staging to you. Prefix a directory that shares a checker name with `./`, as in `loadwise fix ./perf --dry-run`.

On combined commands, `--only` selects checkers. On `fix`, `--id` selects individual findings and `--rule` filters by rule. Repeat `--id` or pass comma-separated IDs to select several. Selecting a review-marked edit by ID authorizes that edit. Preview it with `--dry-run`. If any requested ID is missing, ambiguous, or cannot be applied, the selection exits with code 2 before writing edits. The direct checker spelling, such as `loadwise perf --fix --only <id>`, also works.

Checker names (`performance`, `reliability`, `maintainability`, `security`, `accessibility`) are separated by spaces; with none, Loadwise uses the project's configured checkers. `fix` lists manual changes and findings that need individual review by location and ID; a fix that touches lines reserved for review also needs individual review. Loadwise checks the remaining edits together before writing, and performance and security share a type-check when both are selected. It exits 2 if a selected checker fails or is skipped, source lines have changed, or automatic fixes conflict, and 0 on success even when manual findings remain. Manual findings have no generated edit; with `--all`, inspect the diff and run your tests, especially for schema changes and edits that alter behavior. `fix --json` includes `dryRun`, `changedFiles`, proposed or applied edits in `applied`, outstanding manual and review findings, refused fixes in `notApplied`, and follow-up instructions. In a preview, `changedFiles` counts files the edits would change.

Bare `loadwise fix` and `--dry-run` show the generated edits before project formatting. Each applied JavaScript or TypeScript fix adds a `// Loadwise <rule-id>: <why>` comment above the fixed statement. By default Loadwise uses project-local Prettier with its configuration and `.prettierignore`. To allow a trusted project's local Biome installation, set `LOADWISE_ALLOW_BIOME=1` in the environment of the fix command. This permits Biome to run with your account permissions while Loadwise prepares edits, including the probe that determines whether a file is excluded. A later refusal can still leave the edits unapplied. Loadwise looks for Biome and its config between the file and the formatting root, prefers Prettier when both tools are installed in the same package, and keeps the unformatted fix if Biome would change unrelated lines. Use `--no-format` to skip all project formatters, including probes. `--no-comments` and `--no-format` disable comments and formatting for both `fix` and per-checker `--fix`. `fix` also takes repeatable `--rule <rule-id>` filtering and `--no-verify-types` (skip the post-edit TypeScript check).

Maintainability `--fix` limits edits to the checked project. Performance, reliability, security, and accessibility `--fix` use the containing Git repositories of the checked projects or explicitly named source files, so fixes can include shared files such as a schema at a monorepo root. Outside a Git repository, they use the project root. Per-checker fixes refuse hard-linked files and symbolic links that are dangling or resolve outside those limits. Existing files keep their permissions when replaced.

Some transformations always need individual review: making a locally used constant private can affect consumers outside the scan; sharing a private helper between sibling TypeScript modules changes the files included in the build; narrowing a whole-table Drizzle update to rows with differing values can affect locking, triggers and affected-row counts; an upload size limit (the 10 MiB example can reject valid uploads, so check existing gateway or Multer limits); and the Mongoose `.lean()` rewrite, because a lean result skips schema defaults, getters and virtuals. For private TypeScript applications that control their consumers, `npx loadwise fix --all --recipe verified-private-types` also makes locally used type declarations private, after checking the edits with the bundled TypeScript compiler; omit it when other repositories import your types.

A local CommonJS recipe encodes your own policy for a manual finding, run alongside the built-in fixes with `npx loadwise fix --all reliability --recipe ./loadwise-fixes.cjs`:

```js
module.exports = {
  'rel/swallowed-error'({ finding, source }) {
    if (finding.file !== 'scripts/refresh-cache.ts') return null;
    const before = source.split(/\r?\n/)[finding.line - 1];
    if (before?.trim() !== '} catch {}') return null;
    return [{
      line: finding.line,
      before,
      after: before.replace('catch {}', "catch (error) { throw new Error('Cache refresh failed', { cause: error }); }"),
    }];
  },
};
```

Keys are `perf`, `rel`, `maint`, `sec` or `a11y` followed by `/` and the rule ID. A handler receives the finding and the source file text and returns exact, whole-line replacements in that file, or `null` to leave the site manual. Recipes run only where there is no built-in fix, and their edits are validated together before writing. Explicitly supplied recipe files execute as local JavaScript during both preview and apply. Use only trusted recipes and keep handlers free of side effects.

### Per-checker fixes and dismissals

The source-check commands (`perf`, `rel`, `maint`, `sec` and `a11y` on a project or files, not subcommands such as `perf traces`, `rel migrations` or `sec deps`) take `--fix` (asks **y**es, **n**o, **a**ll remaining or **q**uit for each fix; needs a terminal), `--fix --yes` (applies eligible fixes without asking) and `--fix --only <id>[,<id>...]` (applies exactly those fixes, no prompt or terminal needed). With `--json`, `--only` prints `{ applied, alreadyApplied, failed }`: an id whose change an earlier id already made, such as a shared `Set`, is in `alreadyApplied`; an unknown id, a finding without a fix or a stale fix is in `failed` and the exit code is 2. `--fix` cannot be combined with `--watch` or `--graph`, or with `--json` except with `--only`, and `--yes` is valid only with `--fix`. A fix applies only where the original lines still exist and never overwrites an existing file. With `--json`, a fix is `fix = { changes: [{ file, line, before, after, create? }], note? }`, where `create` holds a whole new file such as a migration; findings also carry `fixable`. The id hashes the rule, the file and the flagged line's text, so it survives edits above the finding. If identical findings occur in differently named JavaScript or TypeScript declarations, the ids also hash those names. Remaining collisions receive numbered suffixes.

To keep an intentional site, put a comment on its own line immediately before the diagnostic line (line 1 for a whole-file finding such as `large-module`), naming one exact rule and a reason. The comment makes every eligible finding of that rule on the diagnostic line contextual, including findings introduced by later edits to that line. Use `--include-contextual` to see those findings. Declared contracts (CI contract rules, `file-placement`, `folder-boundary`, `data-access-boundary`, `query-mutates-state`, configured row scopes) and Prisma transaction-client escapes and read-modify-write findings cannot be lowered this way.

```ts
// loadwise-reviewed pg-query-in-loop -- Each iteration measures a separate query-plan sample.
await client.query(statement);
```

### Changed lines

```sh
npx loadwise perf --staged                       # lines added or modified in the git index
npx loadwise perf --changed-since origin/main    # lines changed in the working tree since a ref
npx loadwise maint --staged .
```

These report only findings on changed lines, each with its id, the exact `--fix --only <id>` command when an automatic fix exists, and the `loadwise-reviewed` comment that dismisses it. `--json` keeps the usual shape, filtered, and the exit code is 1 when findings remain. With no changed supported source files the command exits 0 before TypeScript loads. Only the changed files are analysed as roots while imports still resolve through the project; untracked files count as fully changed with `--changed-since`, and a file with unstaged edits can report lines that differ from the staged version. `schema.prisma` findings are not part of this mode. The direct `perf`, `rel`, `sec` and `a11y` source commands accept these Git filters when scanning a project. Use the unified fix command to keep the same filter when applying an edit, for example `loadwise fix --staged --only perf --id FINDING_ID`. Maintainability also supports `loadwise maint --staged --fix --only FINDING_ID` and the equivalent `--changed-since` form.

For maintainability, a JS/TS function-level finding (`high-branch-complexity`, `deep-control-flow`) is kept when a changed line falls anywhere inside its function, and `--fail-on` defaults to `all`. When at least 600 files changed, the full scan runs and is filtered to the changed lines; otherwise `duplicate-implementation` is skipped and `dependency-cycle` only sees cycles made of the changed files' imports.

## Configuration

One optional file, `loadwise.config.json`, sets the defaults for every checker. `loadwise check` looks for it in the checked directory and each checker command (`loadwise perf`, `rel`, `maint`, `sec` or `a11y`) in the project folder; `--config <file>` on `check` (`--loadwise-config <file>` on the checker commands) names another one. Add `$schema` for editor completion and validation.

Select a `.jsonc` file explicitly to use `//` line comments or `/* … */` block comments. Keep the rest of the file in strict JSON syntax. Syntax errors identify the file and include the line and column when available.

```json
{
  "$schema": "./node_modules/loadwise/schema/loadwise.config.schema.json",
  "checkers": ["perf", "rel", "maint"],
  "ignore": ["generated/**", "scripts/**"],
  "rules": {
    "duplicate-implementation": "warn",
    "array-repeated-find": "off",
    "pg-query-in-loop": { "level": "error" }
  },
  "overrides": [{ "files": ["src/legacy/**"], "rules": { "high-branch-complexity": "off" } }],
  "performance": {
    "parallelReads": [{ "from": "@app/reads", "exports": ["fetchUser", "fetchPosts"] }]
  },
  "maintainability": {
    "exclude": ["vendor"],
    "placement": [{ "suffix": ".controller.ts", "under": ["src/controllers"] }]
  }
}
```

- `checkers` is the default selection for `loadwise check`; `--only` and `--skip` override it.
- `ignore` excludes paths from scanning, reporting and project-wide checks such as duplicate detection. Globs are relative to the config file. `*` matches within a folder, `**` any depth, `?` one character and `{a,b}` alternatives. A folder pattern also covers its descendants. The last matching entry wins, so `["generated", { "include": "generated/reviewed" }]` keeps the reviewed subtree. A leading `!` in a string pattern matches a literal `!`. Git and built-in exclusions still apply.
- `rules` sets each rule to `"off"` (its findings are dropped), `"warn"` (reported, but never changes the exit code) or `"error"` (reported findings always count, even under `--fail-on contract`). A hidden contextual finding is not reported, so it never counts. The object form `{ "level": "warn", "options": { ... } }` sets thresholds for rules that take them, such as `maxDepth` or `maxComplexity`; the [config schema](schema/loadwise.config.schema.json) lists each rule's options, and an unknown option exits with code 2.
- `overrides` apply `rules` to the files matching `files`; a later override wins over an earlier one and over `rules`.
- `performance` holds the query policy (see [Project-defined access policy](#project-defined-access-policy)), and `maintainability` holds the maintainability policy (see [Project rules](#project-rules)). `--policy file.json` and `--config file.json` name a policy file for one run and beat the config sections.
- `--ignore <rule-id>` (repeatable, on `check` and every checker) adds a rule to `"off"` for one run and beats the config.
- `--workspace <name|path>` (repeatable) limits every checker to some workspace packages.

An unknown key or rule id, a wrong level or a malformed section exits with code 2 and lists each problem. Rule ids come from the registered checkers, so a rule id that no checker has yet is rejected. The config applies to source checks and the `polyglot` commands. `rel contracts` reads `loadwise.config.json` in the current directory, or the file named by `--loadwise-config <file>`, and applies `ignore` and the rule levels in `rules` and `overrides`. An ignored file can still supply inherited properties when an included NestJS DTO extends a class from that file. In that case, any finding points to the included DTO. `rel migrations`, `perf db`, `perf traces` and `perf plan` do not read the config.

## Impact levels

Every finding carries an impact level, shown after the rule in text output, where the most severe finding comes first within each file. JSON findings carry it as `impactLevel` (`impact` is the before/after estimate). `--min-impact <low|medium|high|critical>` reports only findings at that level or above, and the filtered ones do not count toward the exit code; an unknown level exits 2. The rule tables list each rule's default level, and dependency findings use the advisory severity.

- `critical`: data loss or corruption, an outage or a lock risk in production.
- `high`: a per-request scaling problem such as an N+1 or query in a loop, a deep offset, a missing foreign-key or filter index, an HTTP call without a timeout, or a dependency cycle with load-time effects.
- `medium`: a measurable but local cost, or significant maintainability debt.
- `low`: a micro-optimization or a readability issue.

## GitHub Action

The repository root is a composite action that runs `loadwise check`, prints annotations on the pull request and uploads SARIF to code scanning.

```yaml
name: loadwise
on: pull_request
permissions:
  contents: read
  security-events: write
jobs:
  loadwise:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: IbrahimHafez1/loadwise@v0
        with:
          changed-only: true
          fail-on: contract
```

| Input          | Default         | Meaning                                                                                               |
| -------------- | --------------- | ----------------------------------------------------------------------------------------------------- |
| `checkers`     | all             | Passed to `--only`, for example `perf,rel,a11y`.                                                      |
| `path`         | `.`             | Directory to check.                                                                                   |
| `changed-only` | `false`         | Compare changed lines against the event base or `base-sha`.                                           |
| `base-sha`     | Event base      | Full commit SHA to use for a changed-only run.                                                        |
| `fail-on`      | checker default | Passed to `--fail-on` (`contract` or `all`).                                                          |
| `upload-sarif` | `true`          | Uploads the SARIF report with `github/codeql-action/upload-sarif@v4`; needs `security-events: write`. |
| `annotations`  | `true`          | Prints findings as workflow annotations.                                                              |

The action installs its locked runtime dependencies in a runner temporary directory and runs the source at the selected action ref. SARIF and workflow annotations share one scan. The checker exit code is applied after the SARIF upload step.

## Use with AI coding agents

Ask your coding agent to run Loadwise. On its first check or fix, the CLI gives a recognized agent the review workflow on stderr: a check lets the agent inspect every scoped finding, earlier edit, caller and test, and a fix request also lets it apply or adapt justified changes. The agent can read the full workflow with `loadwise agent instructions`. The first run works in a fresh checkout and leaves project instruction files and Git hooks alone.

Loadwise recognizes agent shell markers from Codex, Claude Code, Cursor, Gemini CLI and GitHub Copilot, as well as tools that identify themselves with `AI_AGENT`. An integration that supplies no marker can set `LOADWISE_AGENT=1` in its tool subprocess. Set `LOADWISE_AGENT=0` on a command to disable detection. Commands typed in plain Git Bash or an ordinary IDE terminal run normally. A shell opened inside an agent can inherit its markers.

For persistent project instructions, or to have a future agent review fixes you run manually in a terminal, run `npx loadwise agent init`. It updates the managed section of `AGENTS.md`, imports it from `CLAUDE.md` and enables history for manual CLI fixes too.

Agent-run CLI fixes save their actual edited hunks locally from the first fix. For earlier fixes and saved review decisions, run `loadwise agent history` from the checked project, optionally with a checker name such as `maintainability`. History stays under the user's local state directory and can include excerpts of project source. For unrecorded edits, including edits made on another machine, use an earlier report or a known diff.

Agents check that every finding has a disposition with the original scan, the relevant history and the rescan. The outcomes file is an object with an `outcomes` array whose entries supply `checker`, `id`, `status` (`fixed`, `verified`, `intentional`, `false-positive` or `deferred`) and specific `evidence`. For a narrower request, provide only the authorized findings in those reports; put report files in a local scratch directory.

```sh
npx loadwise agent verify --outcomes outcomes.json before.json history.json after.json
npx loadwise agent verify --save --outcomes outcomes.json before.json history.json after.json
```

The first command checks coverage. `--save` also retains successful review decisions for the next session in a recognized agent session or an explicitly initialized checkout. A missing decision or skipped checker is reported as incomplete; a reasoned deferral counts as reviewed and stays visible as deferred. Code review and relevant tests establish whether a change works. For a standalone JSON scan, pass its checker, for example `--checker maint`: `perf` for performance and database reports, `rel` for reliability, migration and contract reports, `maint`, `sec` or `a11y`, one checker per invocation. Combined scans and history keep their original checker selection.

Use the handoff command printed by the fix run to preserve its scope. For a project-wide maintainability fix, save the manual findings with `npx loadwise fix --handoff maintainability > loadwise-manual.md`.

### Using Loadwise with an active coding agent

Ask the agent you are already working with to check the project with Loadwise. A shell-capable agent can run `npx loadwise check --json` and review the findings directly in the conversation. Ask it to verify findings against your code, suggest improvements, or implement the changes you choose. A check is read-only. A request to apply fixes can use `npx loadwise fix --yes --json` and review the actual edits and remaining findings in the same chat.

To copy a ready-made prompt into any AI coding tool (Claude Code, Cursor, Codex, Copilot, Windsurf, or Gemini CLI), run `npx loadwise agent prompt`:

```sh
npx loadwise agent prompt --pr --checkers perf,rel --report-fp
```

- `--pr` scopes the prompt's scan to `--changed-since origin/main` (or pass `--changed-since <git-ref>` directly).
- `--checkers <list>` picks the checkers to emphasize (default `perf,rel`).
- `--report-fp` appends an opt-in step so the agent asks before running `npx loadwise report-fp --rule <rule-id> --command "<cmd>" --expected "<text>" --note "<generic reason>" [--open]`. `report-fp` never sends telemetry automatically and redacts paths, emails, credentialed URLs, `KEY=value` secret env vars, and common API/JWT tokens—GitHub receives the pre-filled text when `--open` loads the form. Omit `--open` to inspect the link locally before opening it.

For an agent that uses Model Context Protocol (MCP), install Loadwise in the project, run `npx loadwise agent mcp --print-config`, and register the printed command and arguments as a local stdio server named `loadwise`. The agent can call `loadwise_check` to run a fresh offline scan and read larger reports in pages with `loadwise_read_report`. Loadwise does not start a chat or send findings to another session.

Pass one of `uncommitted: true`, `staged: true`, or `changedSince: "origin/main"` to limit `loadwise_check` to changed lines. Set `workspace` to an array of package names or paths within the configured project to select workspace packages.

If you ran a terminal command yourself and want to share it later, use `npx loadwise check --review` or `npx loadwise fix --yes --review`. Paste the printed handoff into the chat you choose, or attach the report. `loadwise agent pending` and the MCP tool `loadwise_list_reports` list saved reports for that project.
Pass a saved report path from `loadwise agent pending` directly to `loadwise agent verify --outcomes outcomes.json <report-path>`.

### Claude Code plugin

`agent init` gives Claude Code instructions; the plugin makes the check automatic. Install it from inside Claude Code:

```
/plugin marketplace add IbrahimHafez1/loadwise
/plugin install loadwise@loadwise
```

After every `Edit`, `Write` or `MultiEdit` on a `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts` or `.cts` file, or a `.html`, `.htm`, `.vue` or `.svelte` file, a hook runs the project's locally installed `loadwise` on that file (`perf`, `rel` and `sec` on the file, `maint` on the uncommitted changes, keeping that file's findings, and `a11y` on `.tsx`, `.jsx`, `.html`, `.htm`, `.vue` and `.svelte` files) with a 20 second limit. Findings go back to Claude with their ids and `--fix --only <id>` commands; a clean file prints nothing. The hook never downloads anything: without a local install, outside a project, on other file types, on a timeout or on any error it exits silently. The plugin also adds a `/loadwise [args]` command for read-only checks and a `/loadwise fix [checker names]` workflow for agent-reviewed remediation. Use `/loadwise fix --dry-run` for a preview or `/loadwise fix --apply` for automatic edits. Add `--uncommitted` to focus either operation on local changes. To turn the hook off, run `/plugin disable loadwise` (or `/plugin uninstall loadwise`).

### Git pre-commit hook

```sh
npx loadwise agent init --hook block   # a commit with new findings fails
npx loadwise agent init --hook warn    # findings are printed, the commit goes through (also plain --hook)
npx loadwise agent init --hook off     # removes only this block
```

The hook runs `loadwise check --staged` from the project folder, so every tool that commits through git sees findings from the selected checkers on the staged lines. It writes a marked block into the hooks folder (honouring `core.hooksPath`) or into `.husky/pre-commit` when `.husky/` exists, appends to a hook you already have, and rerunning it replaces only its own block, including blocks written by earlier releases. With lefthook it edits nothing and prints the command to add. `git commit --no-verify` skips the hook.

## Editor (language server)

From your editor’s terminal, run:

```sh
npx loadwise@latest editor setup
```

Editor setup requires Loadwise 0.7.0 or later. If bare `npx loadwise editor setup` says `check accepts at most one directory`, npm selected an older project dependency. The `@latest` command uses the latest published CLI for setup and leaves the project pin intact. Use the bare command to select a compatible project-pinned version.

Setup installs the extension for VS Code, VSCodium, Cursor, Windsurf or Antigravity IDE, or prepares the language client for your editor. Use `--editor <name>` to choose explicitly. JetBrains, Zed, Sublime Text and some terminal editors have a plugin or configuration step. For another stdio client, `--editor stdio` prints its exact launch command. [Editor setup and verification](docs/editor.mdx)

If Loadwise is already on the editor's PATH, a custom client can launch `loadwise lsp --stdio` directly.

**What you see.** Each finding is a diagnostic with its checker as the source (`loadwise perf`, `loadwise maint`, `loadwise sec`) and its rule as the code, linked to the rule's page, with related locations such as the other imports of a dependency cycle. Rule levels from `loadwise.config.json` decide the severity: by default declared contract violations are errors and other findings warnings. Live-database findings appear on the first line of `package.json`. Hovers show the recommendation, the finding and the before and after code. Code actions are **Apply fix: <rule>**, **Dismiss this finding**, **Dismiss <rule> in this file** and **Apply all Loadwise fixes in this file**, and code lenses put **Apply fix**, **Dismiss** and **Apply all** above fixable lines. Multi-file fixes apply all-or-nothing, never overwrite an existing file and refuse code that changed since the scan, including unsaved editor text. `source.fixAll.loadwise` applies every eligible fix in the file as one undoable edit and leaves fixes that need individual review for **Apply fix**. A dismissed finding stays hidden until its flagged line changes; dismissals are saved in `.loadwise/dismissed.json` at the workspace folder root, which you can commit to share them.

**What gets scanned.** Each workspace folder is scanned on start and after every change to a source file, `schema.prisma`, a SQL migration, `package.json`, `tsconfig*.json`, `jsconfig*.json`, `loadwise.config.json` or `.loadwise/dismissed.json`, whether from the editor, git or another tool; a completed source scan in the project terminal refreshes it too. Performance, reliability and accessibility come from an incremental `loadwise perf --watch` process; maintainability and security rerun on each change, and the polyglot rules run when the folder has Python, Go, Java, C# or Rust files. The default project is a root `tsconfig.json` or `jsconfig.json`; in a monorepo, open packages as workspace folders or set `project`. Scan counts and errors go to the editor's language server log.

| Command                     | Action                                                     |
| --------------------------- | ---------------------------------------------------------- |
| `loadwise.scan`             | Rescan every workspace folder now                          |
| `loadwise.applyFix`         | Apply one fix (from a code action or code lens)            |
| `loadwise.applyAllFixes`    | Apply every eligible fix in a file (its URI as argument)   |
| `loadwise.dismiss`          | Dismiss a finding or a rule in a file                      |
| `loadwise.showDismissed`    | List dismissed findings, with Restore and Restore all      |
| `loadwise.restoreDismissed` | Restore the given dismissal, or every one without argument |

Settings go in the client's `initializationOptions` or its `loadwise` configuration section (per workspace folder when the editor supports it):

| Setting    | Default     | Effect                                                                        |
| ---------- | ----------- | ----------------------------------------------------------------------------- |
| `enabled`  | `true`      | Show diagnostics for the folder                                               |
| `project`  | `""`        | TypeScript or JavaScript project config, relative to the folder               |
| `cli`      | `""`        | Absolute path to another `dist/bin/loadwise.js`, such as a development build  |
| `severity` | `"default"` | `error`, `warning`, `information` or `hint` shows every finding at that level |
| `codeLens` | `true`      | Show the Apply fix and Dismiss code lenses                                    |

## Full Rule & Checker Reference

<details>
<summary><strong>Expand all 5 checker references (Performance, Reliability, Maintainability, Security, Accessibility)</strong></summary>

# Performance checker

`loadwise perf` finds repeated backend work and avoidable React, Vue and Angular rendering work in source code, OpenTelemetry traces and executed database plans. Findings for loops and repeated spans carry an **Impact:** line that says which side is measured and which is estimated (`~`); a millisecond figure is never printed without a measurement behind it.

Sample text finding with its fix diff:

```text
examples/slow.ts:7:48 [array-repeated-find #9ab891a8b8f7] medium: Each item can rescan the lookup array with find(), so cost grows with items times rows. Build `const byKey = new Map()` once (first match wins) and call `byKey.get(key)`; keep the original key-equality semantics.
  Fix (examples/slow.ts:7):
    - const names = visible.map(order => customers.find(customer => customer.id === order.customerId)?.name ?? 'Unknown');
    + const customersById = new Map(customers.map((customer) => [customer.id, customer] as const).reverse());
    + const names = visible.map(order => customersById.get(order.customerId)?.name ?? 'Unknown');
```

| Input                                   | Command after `npx loadwise perf`                                  | Needs a database                  |
| --------------------------------------- | ------------------------------------------------------------------ | --------------------------------- |
| JavaScript or TypeScript                | `-p tsconfig.json`, `--watch -p tsconfig.json` or `src/handler.ts` | No                                |
| Schema-aware index checks               | `--schema snapshot.json`                                           | No (snapshot)                     |
| Python, Go, Java, C#, Rust              | `polyglot src`                                                     | No                                |
| OTLP/JSON from any application language | `traces request.otlp.json --threshold 5`                           | No                                |
| Executed PostgreSQL or MongoDB plan     | `plan explain.json`                                                | No                                |
| Live database inspection                | `db`                                                               | Yes, read-only unless `--measure` |

## Source checks

Run in the directory containing `tsconfig.json` or `jsconfig.json`, pass `-p path/to/config.json`, or give explicit JS/TS files (checked with ES2022 and NodeNext defaults). A project check follows project references. JavaScript files that the found config leaves out because `allowJs` is off are still checked with the standalone defaults and named in a note; a config passed with `-p` is checked exactly as it lists its files. Install the application's driver declarations and generate its Prisma client first: unresolved types, wrappers and deferred callbacks can hide findings. Test, seed and operator-tooling sources (`scripts`, `seeds`, `prisma/seed.ts`, `*.seed.ts`, deployment, migrations) make per-item query, index, serial-await, Redis `KEYS`, pure-JavaScript hashing, Prisma dependent-write and Drizzle whole-table-write findings contextual. `prisma-count-for-existence` findings may carry `idField`, the model's single primary-key field that the fix selects.

Engines: one-shot checks use Microsoft's Go-based [TypeScript 7](https://github.com/microsoft/typescript-go) compiler on Node.js 22.13+ with the optional native package for your platform (same findings; 1.7–2.2 times faster on the 3,200-file benchmark in [PERFORMANCE.md](PERFORMANCE.md), and the gain depends on the project) and fall back to TypeScript 6.0.3 with a stderr note when TypeScript 7 rejects the configuration (for example `baseUrl` or `moduleResolution: "node10"`). `--engine native` (alias `--native`) requires TypeScript 7 and reports incompatible configuration as exit 2; `--engine js` always uses TypeScript 6.0.3. `perf --json` names the engine in `engine` (`"js"` or `"native"`). `--watch` uses TypeScript 6.0.3 on a single project; with `--watch --json` each completed scan writes one JSON line.

If your npm registry omits the optional native TypeScript packages, install with those dependencies omitted and scan with the JavaScript compiler:

```sh
npm install --save-dev --omit=optional loadwise
npx loadwise perf --engine js --json
```

Automatic engine selection also falls back to JavaScript when the optional binary is absent. The report sets `engine` to `"js"`. Explicit native mode (`--engine native` or `--native`) requires the matching TypeScript binary and exits 2 if it is missing.

`--omit=optional` also removes `@ast-grep/cli`. JavaScript and TypeScript source checks still run, but polyglot checks skip Python, Go, Java, C#, and Rust until the optional scanner is installed.

<!-- loadwise:rules:start checker=performance group=source-checks -->

| Rule                                                                                                                                                      | Impact   | What it flags                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| <a id="angular-default-change-detection"></a>[`angular-default-change-detection`](docs/rules/performance/angular-default-change-detection.md)             | low      | An Angular component uses default change detection instead of OnPush, so its subtree is re-checked on every event.                       |
| <a id="angular-ngfor-missing-trackby"></a>[`angular-ngfor-missing-trackby`](docs/rules/performance/angular-ngfor-missing-trackby.md)                      | low      | An *ngFor has no trackBy, so a list replaced with new objects recreates the DOM of every item.                                           |
| <a id="angular-subscribe-without-cleanup"></a>[`angular-subscribe-without-cleanup`](docs/rules/performance/angular-subscribe-without-cleanup.md)          | medium   | An RxJS subscription in a component has no completing operator or ngOnDestroy unsubscribe and keeps running after destruction.           |
| <a id="array-repeated-find"></a>[`array-repeated-find`](docs/rules/performance/array-repeated-find.md)                                                    | medium   | An array is searched with find or findIndex repeatedly where a Map lookup would do.                                                      |
| <a id="array-repeated-membership"></a>[`array-repeated-membership`](docs/rules/performance/array-repeated-membership.md)                                  | medium   | An array is tested with includes or indexOf repeatedly where a Set would do.                                                             |
| <a id="array-shift-in-fifo-drain"></a>[`array-shift-in-fifo-drain`](docs/rules/performance/array-shift-in-fifo-drain.md)                                  | low      | A FIFO drain repeatedly removes the first array element.                                                                                 |
| <a id="dom-layout-thrashing"></a>[`dom-layout-thrashing`](docs/rules/performance/dom-layout-thrashing.md)                                                 | medium   | A loop reads layout metrics and mutates DOM styles or classes, forcing a reflow on each iteration.                                       |
| <a id="dom-listener-without-cleanup"></a>[`dom-listener-without-cleanup`](docs/rules/performance/dom-listener-without-cleanup.md)                         | low      | A window or document listener uses an inline function with no AbortSignal or once, so it can never be removed.                           |
| <a id="dom-unthrottled-scroll-resize"></a>[`dom-unthrottled-scroll-resize`](docs/rules/performance/dom-unthrottled-scroll-resize.md)                      | low      | A scroll, resize, mousemove, wheel or touch listener runs unthrottled work (or is non-passive) on the main thread.                       |
| <a id="express-missing-compression"></a>[`express-missing-compression`](docs/rules/performance/express-missing-compression.md)                            | low      | An Express server registers no response compression middleware.                                                                          |
| <a id="external-call-in-transaction"></a>[`external-call-in-transaction`](docs/rules/performance/external-call-in-transaction.md)                         | high     | An external call is awaited inside a database transaction, holding its connection and locks.                                             |
| <a id="filter-for-existence"></a>[`filter-for-existence`](docs/rules/performance/filter-for-existence.md)                                                 | low      | filter(...).length is used only to test whether any element matches.                                                                     |
| <a id="frontend-barrel-heavy-import"></a>[`frontend-barrel-heavy-import`](docs/rules/performance/frontend-barrel-heavy-import.md)                         | low      | A client module imports the whole of lodash or moment instead of subpaths or a lighter library.                                          |
| <a id="graphql-n-plus-one-resolver"></a>[`graphql-n-plus-one-resolver`](docs/rules/performance/graphql-n-plus-one-resolver.md)                            | high     | A GraphQL field resolver executes a database or HTTP query per parent item without DataLoader batching.                                  |
| <a id="heavy-media-in-request-handler"></a>[`heavy-media-in-request-handler`](docs/rules/performance/heavy-media-in-request-handler.md)                   | medium   | Heavy image (sharp) or PDF rendering runs directly inside an HTTP request handler.                                                       |
| <a id="js-fixed-regexp-in-loop"></a>[`js-fixed-regexp-in-loop`](docs/rules/performance/js-fixed-regexp-in-loop.md)                                        | low      | A stateless RegExp is repeatedly constructed from fixed arguments.                                                                       |
| <a id="json-roundtrip-clone"></a>[`json-roundtrip-clone`](docs/rules/performance/json-roundtrip-clone.md)                                                 | low      | A value is deep-cloned with JSON.parse(JSON.stringify(...)) on a request path.                                                           |
| <a id="json-stringify-in-loop"></a>[`json-stringify-in-loop`](docs/rules/performance/json-stringify-in-loop.md)                                           | medium   | JSON.stringify runs inside a loop instead of serializing once or streaming.                                                              |
| <a id="list-count-per-request"></a>[`list-count-per-request`](docs/rules/performance/list-count-per-request.md)                                           | medium   | A list endpoint runs a full count query on every request.                                                                                |
| <a id="list-query-overfetch"></a>[`list-query-overfetch`](docs/rules/performance/list-query-overfetch.md)                                                 | medium   | A list query loads large columns or nested relations without a narrow projection.                                                        |
| <a id="llm-call-without-max-tokens"></a>[`llm-call-without-max-tokens`](docs/rules/performance/llm-call-without-max-tokens.md)                            | medium   | An OpenAI chat or responses call sets no output token limit.                                                                             |
| <a id="loop-copy-accumulator"></a>[`loop-copy-accumulator`](docs/rules/performance/loop-copy-accumulator.md)                                              | medium   | A loop copies its growing result on every iteration.                                                                                     |
| <a id="mongoose-hydrate-for-to-object"></a>[`mongoose-hydrate-for-to-object`](docs/rules/performance/mongoose-hydrate-for-to-object.md)                   | medium   | A Mongoose query hydrates full Documents only to convert them immediately via .toObject() or .toJSON().                                  |
| <a id="mongoose-missing-lean"></a>[`mongoose-missing-lean`](docs/rules/performance/mongoose-missing-lean.md)                                              | medium   | A Mongoose read query is returned or serialized without .lean(), paying full Document hydration overhead.                                |
| <a id="node-event-listener-leak"></a>[`node-event-listener-leak`](docs/rules/performance/node-event-listener-leak.md)                                     | high     | An event listener is registered inside a repeated or per-request context without matching cleanup.                                       |
| <a id="node-sync-compression-in-async"></a>[`node-sync-compression-in-async`](docs/rules/performance/node-sync-compression-in-async.md)                   | medium   | A synchronous zlib call blocks the event loop inside an async function.                                                                  |
| <a id="node-sync-crypto-in-async"></a>[`node-sync-crypto-in-async`](docs/rules/performance/node-sync-crypto-in-async.md)                                  | high     | A synchronous crypto call blocks the event loop inside an async function.                                                                |
| <a id="node-sync-fs-in-async"></a>[`node-sync-fs-in-async`](docs/rules/performance/node-sync-fs-in-async.md)                                              | medium   | A synchronous fs call blocks the event loop inside an async function.                                                                    |
| <a id="node-sync-process-in-async"></a>[`node-sync-process-in-async`](docs/rules/performance/node-sync-process-in-async.md)                               | high     | A synchronous child_process call blocks the event loop inside an async function.                                                         |
| <a id="notification-send-in-loop"></a>[`notification-send-in-loop`](docs/rules/performance/notification-send-in-loop.md)                                  | high     | A push, email or Firebase message is sent once per loop iteration instead of in one batch.                                               |
| <a id="orm-cartesian-include"></a>[`orm-cartesian-include`](docs/rules/performance/orm-cartesian-include.md)                                              | high     | One query joins two or more one-to-many relations, so the returned rows multiply.                                                        |
| <a id="orm-deep-offset"></a>[`orm-deep-offset`](docs/rules/performance/orm-deep-offset.md)                                                                | high     | A list query pages with a large or unbounded offset, so the database reads and discards every skipped row.                               |
| <a id="password-hash-pure-js"></a>[`password-hash-pure-js`](docs/rules/performance/password-hash-pure-js.md)                                              | medium   | bcryptjs hashes passwords in pure JavaScript on the main thread.                                                                         |
| <a id="password-hash-sync-in-async"></a>[`password-hash-sync-in-async`](docs/rules/performance/password-hash-sync-in-async.md)                            | high     | A synchronous bcrypt call blocks the event loop inside an async function.                                                                |
| <a id="pg-count-materialization"></a>[`pg-count-materialization`](docs/rules/performance/pg-count-materialization.md)                                     | medium   | A pg query loads rows only to count them.                                                                                                |
| <a id="pg-filter-materialization"></a>[`pg-filter-materialization`](docs/rules/performance/pg-filter-materialization.md)                                  | medium   | A pg query loads an unbounded result that JavaScript then filters by equality.                                                           |
| <a id="pg-first-materialization"></a>[`pg-first-materialization`](docs/rules/performance/pg-first-materialization.md)                                     | medium   | A pg query loads an unbounded result to read only its first row.                                                                         |
| <a id="pg-query-in-loop"></a>[`pg-query-in-loop`](docs/rules/performance/pg-query-in-loop.md)                                                             | high     | A pg query runs once per loop iteration.                                                                                                 |
| <a id="pg-top-k-materialization"></a>[`pg-top-k-materialization`](docs/rules/performance/pg-top-k-materialization.md)                                     | medium   | A pg query loads an unbounded result that JavaScript sorts to keep the top rows.                                                         |
| <a id="pg-unreleased-checkout"></a>[`pg-unreleased-checkout`](docs/rules/performance/pg-unreleased-checkout.md)                                           | critical | A chained pool checkout loses the client, so it is never released.                                                                       |
| <a id="pool-created-per-request-or-item"></a>[`pool-created-per-request-or-item`](docs/rules/performance/pool-created-per-request-or-item.md)             | critical | A database, Redis, S3, OpenAI, Anthropic or Stripe client or pool is created on a per-request or per-item path.                          |
| <a id="prisma-count-materialization"></a>[`prisma-count-materialization`](docs/rules/performance/prisma-count-materialization.md)                         | medium   | A Prisma query loads rows only to count them.                                                                                            |
| <a id="prisma-filter-materialization"></a>[`prisma-filter-materialization`](docs/rules/performance/prisma-filter-materialization.md)                      | medium   | A Prisma query loads an unbounded result that JavaScript then filters by equality.                                                       |
| <a id="prisma-first-materialization"></a>[`prisma-first-materialization`](docs/rules/performance/prisma-first-materialization.md)                         | medium   | A Prisma query loads an unbounded result to read only its first row.                                                                     |
| <a id="prisma-query-in-loop"></a>[`prisma-query-in-loop`](docs/rules/performance/prisma-query-in-loop.md)                                                 | high     | A Prisma query runs once per loop iteration.                                                                                             |
| <a id="prisma-top-k-materialization"></a>[`prisma-top-k-materialization`](docs/rules/performance/prisma-top-k-materialization.md)                         | medium   | A Prisma query loads an unbounded result that JavaScript sorts to keep the top rows.                                                     |
| <a id="queue-add-in-loop"></a>[`queue-add-in-loop`](docs/rules/performance/queue-add-in-loop.md)                                                          | high     | A job queue add runs once per item instead of one addBulk.                                                                               |
| <a id="react-component-defined-in-component"></a>[`react-component-defined-in-component`](docs/rules/performance/react-component-defined-in-component.md) | medium   | A component is declared inside another component and rendered as an element, so it remounts on every render and loses its state and DOM. |
| <a id="react-context-value-recreated"></a>[`react-context-value-recreated`](docs/rules/performance/react-context-value-recreated.md)                      | low      | An inline object or array literal in Context.Provider value creates a new reference on every render.                                     |
| <a id="react-fetch-in-effect-no-abort"></a>[`react-fetch-in-effect-no-abort`](docs/rules/performance/react-fetch-in-effect-no-abort.md)                   | low      | A fetch in an effect has no AbortController or cleanup, so dependency changes can race and apply stale results.                          |
| <a id="react-index-as-key"></a>[`react-index-as-key`](docs/rules/performance/react-index-as-key.md)                                                       | low      | A list item uses the map index as its React key, which breaks reconciliation when items are inserted or reordered.                       |
| <a id="react-inline-object-in-jsx-prop"></a>[`react-inline-object-in-jsx-prop`](docs/rules/performance/react-inline-object-in-jsx-prop.md)                | low      | An inline object literal is passed to a memo() component, creating a new reference each render and defeating the memo.                   |
| <a id="react-missing-cleanup"></a>[`react-missing-cleanup`](docs/rules/performance/react-missing-cleanup.md)                                              | medium   | An effect starts a global listener, interval, socket or endless subscription and returns no cleanup, so it leaks on every remount.       |
| <a id="rebuild-lookup-in-loop"></a>[`rebuild-lookup-in-loop`](docs/rules/performance/rebuild-lookup-in-loop.md)                                           | high     | A Set or Map is rebuilt from the same data on every loop iteration.                                                                      |
| <a id="redis-command-in-loop"></a>[`redis-command-in-loop`](docs/rules/performance/redis-command-in-loop.md)                                              | high     | A per-key Redis command runs once per loop iteration.                                                                                    |
| <a id="redis-keys-command"></a>[`redis-keys-command`](docs/rules/performance/redis-keys-command.md)                                                       | high     | A Redis KEYS call blocks the server while it scans the keyspace.                                                                         |
| <a id="reduce-copy-accumulator"></a>[`reduce-copy-accumulator`](docs/rules/performance/reduce-copy-accumulator.md)                                        | medium   | A reduce callback copies its growing accumulator on every step.                                                                          |
| <a id="sequential-http-in-loop"></a>[`sequential-http-in-loop`](docs/rules/performance/sequential-http-in-loop.md)                                        | high     | Independent HTTP requests are awaited one at a time inside a loop.                                                                       |
| <a id="serial-awaits-in-literal"></a>[`serial-awaits-in-literal`](docs/rules/performance/serial-awaits-in-literal.md)                                     | medium   | An array or object literal awaits two or more independent values one after another.                                                      |
| <a id="service-query-in-loop"></a>[`service-query-in-loop`](docs/rules/performance/service-query-in-loop.md)                                              | high     | A loop calls a project function that runs several database operations per item.                                                          |
| <a id="session-memory-store"></a>[`session-memory-store`](docs/rules/performance/session-memory-store.md)                                                 | high     | An express-session middleware has no store, so sessions live in process memory.                                                          |
| <a id="sql-select-star-in-query"></a>[`sql-select-star-in-query`](docs/rules/performance/sql-select-star-in-query.md)                                     | low      | A raw SQL query selects every column with SELECT * instead of the columns it needs.                                                      |
| <a id="unbounded-list-query"></a>[`unbounded-list-query`](docs/rules/performance/unbounded-list-query.md)                                                 | high     | A request handler returns query results without an apparent row limit.                                                                   |
| <a id="unbounded-module-cache"></a>[`unbounded-module-cache`](docs/rules/performance/unbounded-module-cache.md)                                           | medium   | A long-lived cache accepts dynamic keys without an apparent bound or eviction.                                                           |
| <a id="vue-v-for-missing-key"></a>[`vue-v-for-missing-key`](docs/rules/performance/vue-v-for-missing-key.md)                                              | low      | A list rendered with h() or v-for has no key, so Vue cannot reliably reuse matching nodes.                                               |
| <a id="vue-watch-missing-cleanup"></a>[`vue-watch-missing-cleanup`](docs/rules/performance/vue-watch-missing-cleanup.md)                                  | medium   | onMounted registers a global listener, timer or observer with no unmount cleanup.                                                        |
| <a id="whole-payload-in-memory"></a>[`whole-payload-in-memory`](docs/rules/performance/whole-payload-in-memory.md)                                        | medium   | An operation loads an entire file, stream, or response into memory.                                                                      |

<!-- loadwise:rules:end -->

## ORM and query integrity checks

Covered libraries: Prisma, Drizzle ORM (PostgreSQL, MySQL and SQLite core APIs), TypeORM, Sequelize, Mongoose, Knex, Kysely and node-postgres. Building an array of lazy Prisma queries alone is quiet, and same-tick `findUnique` calls that Prisma batches itself are left to runtime traces.

<!-- loadwise:rules:start checker=performance group=orm-and-query-integrity-checks -->

| Rule                                                                                                                                             | Impact | What it flags                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | ---------------------------------------------------------------------------------------- |
| <a id="drizzle-query-in-loop"></a>[`drizzle-query-in-loop`](docs/rules/performance/drizzle-query-in-loop.md)                                     | high   | A Drizzle statement executes once per loop iteration.                                    |
| <a id="guard-query-per-request"></a>[`guard-query-per-request`](docs/rules/performance/guard-query-per-request.md)                               | medium | A guard or per-request hook runs a database query before every handler.                  |
| <a id="orm-count-materialization"></a>[`orm-count-materialization`](docs/rules/performance/orm-count-materialization.md)                         | medium | A TypeORM, Sequelize, Mongoose, Knex or Kysely query loads rows only to count them.      |
| <a id="orm-query-in-loop"></a>[`orm-query-in-loop`](docs/rules/performance/orm-query-in-loop.md)                                                 | high   | A TypeORM, Sequelize, Mongoose, Knex or Kysely operation runs once per loop iteration.   |
| <a id="prisma-distinct-in-memory"></a>[`prisma-distinct-in-memory`](docs/rules/performance/prisma-distinct-in-memory.md)                         | medium | Prisma findMany with distinct reads every matching row and de-duplicates in memory.      |
| <a id="prisma-relation-count-in-list"></a>[`prisma-relation-count-in-list`](docs/rules/performance/prisma-relation-count-in-list.md)             | medium | A paged Prisma findMany selects a relation _count computed over the whole related table. |
| <a id="typeorm-existence-materialization"></a>[`typeorm-existence-materialization`](docs/rules/performance/typeorm-existence-materialization.md) | medium | A TypeORM entity is loaded only to check whether it exists.                              |
| <a id="typeorm-load-then-save"></a>[`typeorm-load-then-save`](docs/rules/performance/typeorm-load-then-save.md)                                  | high   | A TypeORM entity is loaded only to change a few fields and save it back.                 |
| <a id="typeorm-transaction-in-loop"></a>[`typeorm-transaction-in-loop`](docs/rules/performance/typeorm-transaction-in-loop.md)                   | high   | A loop calls a helper that starts one TypeORM transaction per item.                      |
| <a id="typeorm-wide-projection"></a>[`typeorm-wide-projection`](docs/rules/performance/typeorm-wide-projection.md)                               | low    | A TypeORM DTO projection loads wide columns it never uses.                               |

<!-- loadwise:rules:end -->

### Project-defined access policy

Put the policy in the `performance` section of `loadwise.config.json` beside the selected project config (in the working directory for explicit source files), or pass `--policy path/to/file.json`. A policy can use just the sections the project needs: `parallelReads` (groups of exports that may start together, used by `known-reads-awaited-serially`), `fireAndForget` (helper names that `floating-promise` accepts without an await), and `prismaScopes`, `drizzleScopes` and `kyselyScopes` (see [Project-defined row scopes](#project-defined-row-scopes)). Duplicate JSON keys within the same object produce a configuration error. [Example policy](examples/query-policy.json)

### Async work and sorting

<!-- loadwise:rules:start checker=performance group=async-work-and-sorting -->

| Rule                                                                                                                                       | Impact | What it flags                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------ | -------------------------------------------------------------------------------------------- |
| <a id="await-before-early-exit"></a>[`await-before-early-exit`](docs/rules/performance/await-before-early-exit.md)                         | medium | An awaited read runs before a guard that returns or throws without using its result.         |
| <a id="count-then-page-serial"></a>[`count-then-page-serial`](docs/rules/performance/count-then-page-serial.md)                            | low    | A count and a page query with the same filter run one after the other.                       |
| <a id="drizzle-last-insert-id"></a>[`drizzle-last-insert-id`](docs/rules/performance/drizzle-last-insert-id.md)                            | medium | A MySQL insert is followed by an extra query for its generated ID.                           |
| <a id="known-reads-awaited-serially"></a>[`known-reads-awaited-serially`](docs/rules/performance/known-reads-awaited-serially.md)          | medium | Two independent reads from a configured parallelReads group are awaited one after the other. |
| <a id="next-server-fetch-waterfall"></a>[`next-server-fetch-waterfall`](docs/rules/performance/next-server-fetch-waterfall.md)             | medium | A Next.js Server Component page awaits independent GET requests in sequence.                 |
| <a id="numeric-array-default-sort"></a>[`numeric-array-default-sort`](docs/rules/performance/numeric-array-default-sort.md)                | medium | An array of numbers is sorted without a comparator.                                          |
| <a id="numeric-sort-for-extreme"></a>[`numeric-sort-for-extreme`](docs/rules/performance/numeric-sort-for-extreme.md)                      | low    | A numeric sort is used only to read the smallest or largest value.                           |
| <a id="prisma-count-for-existence"></a>[`prisma-count-for-existence`](docs/rules/performance/prisma-count-for-existence.md)                | medium | A Prisma query counts all matches only to check whether any row exists.                      |
| <a id="promise-combinator-serial-await"></a>[`promise-combinator-serial-await`](docs/rules/performance/promise-combinator-serial-await.md) | medium | Promise.all receives calls that were already awaited one by one.                             |
| <a id="repeated-workbook-decode"></a>[`repeated-workbook-decode`](docs/rules/performance/repeated-workbook-decode.md)                      | medium | A workflow decodes the same input with ExcelJS more than once.                               |
| <a id="typeorm-unused-count"></a>[`typeorm-unused-count`](docs/rules/performance/typeorm-unused-count.md)                                  | medium | A TypeORM count-and-list query discards its total in immediate tuple destructuring.          |

<!-- loadwise:rules:end -->

## Schema-aware index checks

The source checker reads the project's ORM schema (Prisma, Drizzle, TypeORM, Sequelize, Mongoose) and compares declared indexes with the queries it finds. Each suggested index carries one explicit name, used both in the ORM snippet and in the `CREATE INDEX CONCURRENTLY` statement, so building it by hand and then generating a migration does not create a duplicate. Pass `--schema snapshot.json` (written by `perf db --schema-snapshot`) to refine findings with real table sizes and the measured round trip, which also feeds the Impact line of `*-query-in-loop` findings.

<!-- loadwise:rules:start checker=performance group=schema-aware-index-checks -->

| Rule                                                                                                                     | Impact | What it flags                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------ | ------ | ---------------------------------------------------------------------------------------------------------------- |
| <a id="index-missing-filter"></a>[`index-missing-filter`](docs/rules/performance/index-missing-filter.md)                | high   | A query filters on a column that no index leads with.                                                            |
| <a id="index-missing-foreign-key"></a>[`index-missing-foreign-key`](docs/rules/performance/index-missing-foreign-key.md) | high   | A foreign key column in the schema has no index.                                                                 |
| <a id="index-missing-order"></a>[`index-missing-order`](docs/rules/performance/index-missing-order.md)                   | medium | A query orders by columns that no index serves in that order.                                                    |
| <a id="index-redundant-prefix"></a>[`index-redundant-prefix`](docs/rules/performance/index-redundant-prefix.md)          | low    | An index repeats the leading columns of a longer index on the same table, adding write cost for no read benefit. |
| <a id="index-unusable-expression"></a>[`index-unusable-expression`](docs/rules/performance/index-unusable-expression.md) | high   | A function or expression on an indexed column keeps the index from being used.                                   |
| <a id="index-unusable-pattern"></a>[`index-unusable-pattern`](docs/rules/performance/index-unusable-pattern.md)          | high   | A predicate such as a leading-wildcard LIKE cannot use an ordinary index.                                        |

<!-- loadwise:rules:end -->

## Polyglot source checks

`npx loadwise perf polyglot src` accepts directories or individual `.py`, `.go`, `.java`, `.cs`, `.rs`, `.rb` and `.php` files and needs the optional [ast-grep](https://ast-grep.github.io/) native binary. `npx loadwise rel polyglot src` runs its reliability patterns for Python, Go, Java, C#, Rust and Kotlin (`.kt` and `.kts`). Language-specific aliases and wrappers can fall outside a pattern.

<!-- loadwise:rules:start checker=performance group=polyglot-source-checks -->

| Rule                                                                                                                                          | Impact | What it flags                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------- |
| <a id="csharp-ef-count-materialized"></a>[`csharp-ef-count-materialized`](docs/rules/performance/csharp-ef-count-materialized.md)             | medium | An EF Core DbSet is materialized solely to count its rows.                             |
| <a id="csharp-ef-query-in-loop"></a>[`csharp-ef-query-in-loop`](docs/rules/performance/csharp-ef-query-in-loop.md)                            | medium | An EF Core DbSet query executes for each loop key.                                     |
| <a id="csharp-fixed-regex-in-loop"></a>[`csharp-fixed-regex-in-loop`](docs/rules/performance/csharp-fixed-regex-in-loop.md)                   | medium | A C# Regex with a fixed pattern is constructed inside a loop.                          |
| <a id="csharp-string-concat-in-loop"></a>[`csharp-string-concat-in-loop`](docs/rules/performance/csharp-string-concat-in-loop.md)             | medium | String concatenation in a C# loop allocates repeatedly; use StringBuilder.             |
| <a id="go-fixed-regexp-in-loop"></a>[`go-fixed-regexp-in-loop`](docs/rules/performance/go-fixed-regexp-in-loop.md)                            | medium | A Go regexp with a fixed pattern is compiled inside a loop.                            |
| <a id="go-sql-query-in-loop"></a>[`go-sql-query-in-loop`](docs/rules/performance/go-sql-query-in-loop.md)                                     | high   | A Go database query executes inside a loop instead of batching.                        |
| <a id="go-string-concat-in-loop"></a>[`go-string-concat-in-loop`](docs/rules/performance/go-string-concat-in-loop.md)                         | medium | String concatenation in a Go loop allocates repeatedly; use strings.Builder.           |
| <a id="java-fixed-regex-in-loop"></a>[`java-fixed-regex-in-loop`](docs/rules/performance/java-fixed-regex-in-loop.md)                         | medium | A Java Pattern with a fixed pattern is compiled inside a loop.                         |
| <a id="java-jdbc-query-in-loop"></a>[`java-jdbc-query-in-loop`](docs/rules/performance/java-jdbc-query-in-loop.md)                            | high   | A JDBC query executes inside a Java loop instead of batching.                          |
| <a id="java-string-concat-in-loop"></a>[`java-string-concat-in-loop`](docs/rules/performance/java-string-concat-in-loop.md)                   | medium | String concatenation in a Java loop allocates repeatedly; use StringBuilder.           |
| <a id="php-eloquent-query-in-loop"></a>[`php-eloquent-query-in-loop`](docs/rules/performance/php-eloquent-query-in-loop.md)                   | medium | An Eloquent key lookup runs for each PHP foreach item.                                 |
| <a id="python-blocking-sleep-in-async"></a>[`python-blocking-sleep-in-async`](docs/rules/performance/python-blocking-sleep-in-async.md)       | high   | A blocking time.sleep call runs inside a Python async def function.                    |
| <a id="python-copy-growing-list"></a>[`python-copy-growing-list`](docs/rules/performance/python-copy-growing-list.md)                         | medium | A Python loop rebuilds a growing list with items = items + [value].                    |
| <a id="python-fixed-regex-in-loop"></a>[`python-fixed-regex-in-loop`](docs/rules/performance/python-fixed-regex-in-loop.md)                   | low    | A Python loop repeatedly looks up a fixed pattern in the re.compile cache.             |
| <a id="python-n-plus-one-orm-loop"></a>[`python-n-plus-one-orm-loop`](docs/rules/performance/python-n-plus-one-orm-loop.md)                   | high   | An ORM query executes inside a Python loop instead of using eager loading or batching. |
| <a id="python-sync-requests-in-async"></a>[`python-sync-requests-in-async`](docs/rules/performance/python-sync-requests-in-async.md)          | high   | A blocking requests HTTP call runs inside a Python async def function.                 |
| <a id="python-unbounded-comprehension"></a>[`python-unbounded-comprehension`](docs/rules/performance/python-unbounded-comprehension.md)       | medium | A Python list comprehension materializes an unbounded collection in memory.            |
| <a id="ruby-active-record-query-in-loop"></a>[`ruby-active-record-query-in-loop`](docs/rules/performance/ruby-active-record-query-in-loop.md) | medium | A Ruby loop performs one Active Record lookup per item.                                |
| <a id="rust-clone-in-loop"></a>[`rust-clone-in-loop`](docs/rules/performance/rust-clone-in-loop.md)                                           | low    | Cloning values inside a Rust loop adds avoidable heap allocations.                     |
| <a id="rust-fixed-regex-in-loop"></a>[`rust-fixed-regex-in-loop`](docs/rules/performance/rust-fixed-regex-in-loop.md)                         | medium | A Rust Regex with a fixed pattern is compiled inside a loop.                           |
| <a id="rust-format-in-loop"></a>[`rust-format-in-loop`](docs/rules/performance/rust-format-in-loop.md)                                        | low    | Calling format! inside a Rust loop allocates a new String on every iteration.          |

<!-- loadwise:rules:end -->

## Trace checks in other languages and databases

`npx loadwise perf traces <file>` reads one local OTLP, Jaeger, or Zipkin v2 JSON export. For OpenTelemetry Collector output with multiple JSON lines, pass the export object for the request. `--threshold` sets how many similar sibling calls form a finding. Try `npx loadwise perf traces node_modules/loadwise/examples/repeated-db.otlp.json`. Reports contain span IDs and counts and omit raw SQL, parameters and keys. Check `scannedSpans` and `eligibleDbSpans` when interpreting a clean result.

<!-- loadwise:rules:start checker=performance group=trace-checks-in-other-languages-and-databases -->

| Rule                                                                                                   | Impact | What it flags                                                       |
| ------------------------------------------------------------------------------------------------------ | ------ | ------------------------------------------------------------------- |
| <a id="duplicate-key-read"></a>[`duplicate-key-read`](docs/rules/performance/duplicate-key-read.md)    | medium | A trace repeats the same key or row read under one parent span.     |
| <a id="redis-keys-scan"></a>[`redis-keys-scan`](docs/rules/performance/redis-keys-scan.md)             | high   | A trace shows a Redis KEYS command scanning the keyspace.           |
| <a id="redis-repeated-read"></a>[`redis-repeated-read`](docs/rules/performance/redis-repeated-read.md) | medium | A trace shows repeated sibling Redis GET or HGET calls.             |
| <a id="repeated-db-span"></a>[`repeated-db-span`](docs/rules/performance/repeated-db-span.md)          | high   | A trace shows many similar sibling database calls under one parent. |

<!-- loadwise:rules:end -->

## Executed query plans

`npx loadwise perf plan <file>` reads a JSON file from PostgreSQL `EXPLAIN (ANALYZE, FORMAT JSON)` or MongoDB `explain("executionStats")`, for example `node_modules/loadwise/examples/postgres-plan.json`, and reports the stage path and observed counts (MongoDB: classic stages and selected slot-based scan, filter and skip shapes). Planner estimates alone, and layouts where a scan cannot be attributed, exit 2. PostgreSQL's `ANALYZE` option executes the statement when you collect the plan.

<!-- loadwise:rules:start checker=performance group=executed-query-plans -->

| Rule                                                                                                         | Impact | What it flags                                                        |
| ------------------------------------------------------------------------------------------------------------ | ------ | -------------------------------------------------------------------- |
| <a id="mongo-collection-scan"></a>[`mongo-collection-scan`](docs/rules/performance/mongo-collection-scan.md) | high   | A MongoDB plan scans many documents for each one it returns.         |
| <a id="mongo-deep-skip"></a>[`mongo-deep-skip`](docs/rules/performance/mongo-deep-skip.md)                   | high   | A MongoDB query skips past many documents to return a page.          |
| <a id="mongo-disk-sort"></a>[`mongo-disk-sort`](docs/rules/performance/mongo-disk-sort.md)                   | medium | A MongoDB sort spilled to disk.                                      |
| <a id="pg-deep-offset"></a>[`pg-deep-offset`](docs/rules/performance/pg-deep-offset.md)                      | high   | A PostgreSQL plan walks past many rows with OFFSET to return a page. |
| <a id="pg-disk-sort"></a>[`pg-disk-sort`](docs/rules/performance/pg-disk-sort.md)                            | medium | A PostgreSQL sort spilled to disk.                                   |
| <a id="pg-sequential-scan"></a>[`pg-sequential-scan`](docs/rules/performance/pg-sequential-scan.md)          | high   | A PostgreSQL plan scans many rows for each one it returns.           |

<!-- loadwise:rules:end -->

## Database inspection (optional)

`npx loadwise perf db` is the only command that connects to a database. Point it at a staging or read replica database, never a primary you cannot afford to touch. It uses the project's own `pg`, `mysql2` or `mongodb` package.

The connection comes from the environment, never a flag: `DATABASE_URL` (or the variable named by `--url-env`), else `DB_HOST`, `DB_PORT`, `DB_USER` or `DB_USERNAME`, `DB_PASSWORD` and `DB_NAME` or `DB_DATABASE`. `--env-file FILE` reads those variables from a file without loading them into the process environment. `--engine postgres|mysql|mongo` is needed with `DB_HOST` variables when `DB_PORT` is not the engine default.

```sh
npx loadwise perf db --env-file .env.staging --schema-snapshot snapshot.json
npx loadwise perf db --queries queries.sql --analyze
npx loadwise perf --schema snapshot.json
```

| Flag                                         | Effect                                                                                                          |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `--schema-snapshot FILE`                     | Write a schema snapshot (indexes, table sizes, measured round trip) for `--schema`.                             |
| `--top N`                                    | Explain the N slowest statements (default 20).                                                                  |
| `--queries FILE`                             | Explain these concrete SELECT statements.                                                                       |
| `--analyze`                                  | Run `EXPLAIN ANALYZE` on the `--queries` SELECTs inside rolled-back read-only transactions.                     |
| `--measure --i-understand-this-locks-tables` | PostgreSQL staging only. Time each suggested index for `--queries` by building it in a rolled-back transaction. |
| `--runs N`                                   | `EXPLAIN ANALYZE` runs per side for `--measure` (default 5).                                                    |

`--include-contextual`, `--ignore RULE` and `--json` work as in the other commands.

For a local SQLite file, use `loadwise perf db --engine sqlite --sqlite-file app.sqlite --queries queries.sql`. Loadwise opens the file read-only with Node's SQLite module and returns `EXPLAIN QUERY PLAN` details for SELECT statements. It skips other statements, leaves the SELECTs unevaluated, and uses no project driver.

<!-- loadwise:rules:start checker=performance group=database-inspection-optional -->

| Rule                                                                                                                                    | Impact | What it flags                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------- |
| <a id="db-duplicate-index"></a>[`db-duplicate-index`](docs/rules/performance/db-duplicate-index.md)                                     | low    | A database index is covered by another index on the same table.              |
| <a id="db-missing-index"></a>[`db-missing-index`](docs/rules/performance/db-missing-index.md)                                           | high   | A query plan scans a table that a suggested index would let it seek.         |
| <a id="db-seq-scan-heavy-table"></a>[`db-seq-scan-heavy-table`](docs/rules/performance/db-seq-scan-heavy-table.md)                      | high   | A large table is read by many sequential scans on the live database.         |
| <a id="db-slow-query-plan"></a>[`db-slow-query-plan`](docs/rules/performance/db-slow-query-plan.md)                                     | high   | A plan uses full scans or large MySQL filesorts or temporary tables.         |
| <a id="db-sqlite-large-scan"></a>[`db-sqlite-large-scan`](docs/rules/performance/db-sqlite-large-scan.md)                               | medium | A filtered SQLite query plans an unindexed scan of a large table.            |
| <a id="db-unindexed-foreign-key"></a>[`db-unindexed-foreign-key`](docs/rules/performance/db-unindexed-foreign-key.md)                   | high   | A foreign key on the live database has no index that leads with its columns. |
| <a id="db-unused-index"></a>[`db-unused-index`](docs/rules/performance/db-unused-index.md)                                              | low    | A database index has not been scanned since statistics were last reset.      |
| <a id="mongo-collection-scan-observed"></a>[`mongo-collection-scan-observed`](docs/rules/performance/mongo-collection-scan-observed.md) | high   | Profiled MongoDB operations scanned a whole collection.                      |

<!-- loadwise:rules:end -->

**Safety.** Sessions and transactions are read-only, with a 5 s statement timeout on PostgreSQL, and only SELECT, INSERT, UPDATE and DELETE can be explained. `EXPLAIN ANALYZE` runs only for a plain SELECT (a `WITH` that modifies data is refused). MongoDB uses a command allowlist. Error text replaces the connection URL, host, user, password and resolved IP addresses with `[redacted]`. Usage counters come from the node that answered, so an index unused here may still be used on a replica.

**`--measure` blocks writes** to the table while each index builds. It refuses a connection variable or database name matching `/prod/i`, a replica, an unknown table size and any table over 5,000,000 estimated rows, and it needs the long confirmation flag. With the HypoPG extension, suggested indexes are also checked hypothetically. Output labels every figure as _measured_ (timed on your database) or _estimated_ (planner statistics, a model or HypoPG).

# Reliability checker

`loadwise rel` finds code that fails at runtime or under concurrency: unhandled rejections, swallowed errors, races, missing timeouts and idempotency, transactions that escape their client, unsafe migrations and breaking API changes. It shares the source check of `loadwise perf`, so project discovery, policy, config, engines, baselines and fix flags are the same, and `loadwise check` type-checks the project once for both. Run it with `npx loadwise rel -p tsconfig.json`; `npx loadwise rel --help` lists every flag. `loadwise rel --fail-on contract` enforces only `pg-transaction-on-pool`.

## Source rules

Some rules moved here from the performance and maintainability checkers and kept their ids, so existing `// loadwise-reviewed` comments, `--ignore` flags and config `rules` entries keep working. `csharp-async-void` and the `python-`, `go-`, `java-`, `csharp-` and `rust-` rules come from `loadwise rel polyglot`, which needs the optional ast-grep executable.

<!-- loadwise:rules:start checker=reliability group=source-rules -->

| Rule                                                                                                                                                      | Impact   | What it flags                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| <a id="assignment-in-condition"></a>[`assignment-in-condition`](docs/rules/reliability/assignment-in-condition.md)                                        | high     | A condition assigns with = where a comparison was probably meant.                                                                           |
| <a id="async-array-predicate"></a>[`async-array-predicate`](docs/rules/reliability/async-array-predicate.md)                                              | high     | A native synchronous array predicate definitely returns a promise.                                                                          |
| <a id="async-callback-unhandled-rejection"></a>[`async-callback-unhandled-rejection`](docs/rules/reliability/async-callback-unhandled-rejection.md)       | high     | An async callback given to an event emitter, timer or scheduler has no error handling, so a rejection is unhandled.                         |
| <a id="async-promise-executor"></a>[`async-promise-executor`](docs/rules/reliability/async-promise-executor.md)                                           | high     | The built-in Promise constructor is given an async executor.                                                                                |
| <a id="async-route-unhandled-rejection"></a>[`async-route-unhandled-rejection`](docs/rules/reliability/async-route-unhandled-rejection.md)                | high     | An Express 4 async route handler has no error handling, so a rejection never reaches the error middleware.                                  |
| <a id="browser-not-closed"></a>[`browser-not-closed`](docs/rules/reliability/browser-not-closed.md)                                                       | high     | A Playwright or Puppeteer browser is not closed in a finally block, so an error leaves the process running.                                 |
| <a id="check-then-update-race"></a>[`check-then-update-race`](docs/rules/reliability/check-then-update-race.md)                                           | high     | A Mongoose or Sequelize document's numeric field is read, changed in JavaScript and saved without a transaction, losing concurrent updates. |
| <a id="child-process-without-error-listener"></a>[`child-process-without-error-listener`](docs/rules/reliability/child-process-without-error-listener.md) | high     | A spawned child process has no 'error' listener, so a failed spawn crashes the parent process.                                              |
| <a id="crlf-unsafe-line-split"></a>[`crlf-unsafe-line-split`](docs/rules/reliability/crlf-unsafe-line-split.md)                                           | medium   | Splitting file text on a bare newline leaves carriage returns on CRLF lines and can change exact comparisons.                               |
| <a id="csharp-async-void"></a>[`csharp-async-void`](docs/rules/reliability/csharp-async-void.md)                                                          | high     | An async void method cannot be awaited and can crash the process on unhandled exceptions.                                                   |
| <a id="csharp-disposable-without-using"></a>[`csharp-disposable-without-using`](docs/rules/reliability/csharp-disposable-without-using.md)                | medium   | A C# stream, connection or other IDisposable is created without using, so an exception leaks it.                                            |
| <a id="csharp-sync-task-wait-in-async"></a>[`csharp-sync-task-wait-in-async`](docs/rules/reliability/csharp-sync-task-wait-in-async.md)                   | medium   | A C# async method uses Result or Wait() on a recognized Task parameter.                                                                     |
| <a id="db-pool-client-not-released"></a>[`db-pool-client-not-released`](docs/rules/reliability/db-pool-client-not-released.md)                            | high     | A locally checked-out database connection can leave its scope without being released.                                                       |
| <a id="discarded-error-result"></a>[`discarded-error-result`](docs/rules/reliability/discarded-error-result.md)                                           | high     | A call discards a typed Either or Result that can carry a failure as a value.                                                               |
| <a id="discarded-file-write-count"></a>[`discarded-file-write-count`](docs/rules/reliability/discarded-file-write-count.md)                               | high     | A chunk-writing loop discards the byte count returned by a low-level Node write.                                                            |
| <a id="drizzle-unfiltered-write"></a>[`drizzle-unfiltered-write`](docs/rules/reliability/drizzle-unfiltered-write.md)                                     | critical | A Drizzle update or delete executes without an effective where clause.                                                                      |
| <a id="drizzle-write-preflight"></a>[`drizzle-write-preflight`](docs/rules/reliability/drizzle-write-preflight.md)                                        | medium   | A separate existence check before a Drizzle write can race with another request.                                                            |
| <a id="error-logged-without-stack"></a>[`error-logged-without-stack`](docs/rules/reliability/error-logged-without-stack.md)                               | low      | A catch block logs only error.message and carries on, so the stack trace is lost.                                                           |
| <a id="error-rethrown-without-cause"></a>[`error-rethrown-without-cause`](docs/rules/reliability/error-rethrown-without-cause.md)                         | low      | A catch block throws a new error without the caught one, so the original message and stack are lost.                                        |
| <a id="file-handle-not-closed"></a>[`file-handle-not-closed`](docs/rules/reliability/file-handle-not-closed.md)                                           | high     | A FileHandle from fs/promises open() is not closed on every path, leaking a file descriptor.                                                |
| <a id="find-then-create-race"></a>[`find-then-create-race`](docs/rules/reliability/find-then-create-race.md)                                              | high     | A lookup by key is followed by an insert with that key, with no unique constraint to stop duplicates.                                       |
| <a id="floating-promise"></a>[`floating-promise`](docs/rules/reliability/floating-promise.md)                                                             | high     | A promise-returning call is neither awaited, returned nor handled, so its failure goes unseen.                                              |
| <a id="go-defer-before-error-check"></a>[`go-defer-before-error-check`](docs/rules/reliability/go-defer-before-error-check.md)                            | high     | A Go defer closes a resource before its error is checked, so a failed open dereferences nil.                                                |
| <a id="go-error-discarded"></a>[`go-error-discarded`](docs/rules/reliability/go-error-discarded.md)                                                       | high     | A Go error result is assigned to the blank identifier and never checked.                                                                    |
| <a id="go-http-call-without-deadline"></a>[`go-http-call-without-deadline`](docs/rules/reliability/go-http-call-without-deadline.md)                      | low      | A Go HTTP handler calls net/http without a local request timeout or deadline.                                                               |
| <a id="go-http-response-body-not-closed"></a>[`go-http-response-body-not-closed`](docs/rules/reliability/go-http-response-body-not-closed.md)             | medium   | A Go function reads the contents of a locally owned HTTP response without closing its body.                                                 |
| <a id="go-sql-rows-leaked"></a>[`go-sql-rows-leaked`](docs/rules/reliability/go-sql-rows-leaked.md)                                                       | high     | A Go database/sql Rows iterator exits successfully before exhaustion without closing.                                                       |
| <a id="go-sql-rows-unchecked-err"></a>[`go-sql-rows-unchecked-err`](docs/rules/reliability/go-sql-rows-unchecked-err.md)                                  | high     | A Go database/sql Rows loop returns success without checking an iteration error.                                                            |
| <a id="http-call-without-timeout"></a>[`http-call-without-timeout`](docs/rules/reliability/http-call-without-timeout.md)                                  | high     | A fetch or axios call has no timeout or abort signal.                                                                                       |
| <a id="interval-not-cleared"></a>[`interval-not-cleared`](docs/rules/reliability/interval-not-cleared.md)                                                 | medium   | A setInterval handle is discarded or never cleared, so the timer outlives its owner.                                                        |
| <a id="invalid-typeof-comparison"></a>[`invalid-typeof-comparison`](docs/rules/reliability/invalid-typeof-comparison.md)                                  | high     | A typeof result is compared to a string typeof never returns, so the check never matches.                                                   |
| <a id="java-resource-without-try"></a>[`java-resource-without-try`](docs/rules/reliability/java-resource-without-try.md)                                  | high     | A Java stream, reader or connection is opened outside try-with-resources, so an exception leaks it.                                         |
| <a id="java-shared-date-format"></a>[`java-shared-date-format`](docs/rules/reliability/java-shared-date-format.md)                                        | medium   | A shared Java SimpleDateFormat is used without visible synchronization.                                                                     |
| <a id="json-parse-unguarded"></a>[`json-parse-unguarded`](docs/rules/reliability/json-parse-unguarded.md)                                                 | medium   | JSON.parse runs on outside input with no try/catch, so malformed input throws where it is not handled.                                      |
| <a id="kotlin-run-blocking-in-suspend"></a>[`kotlin-run-blocking-in-suspend`](docs/rules/reliability/kotlin-run-blocking-in-suspend.md)                   | low      | A direct coroutine runBlocking call blocks the thread of a suspend function.                                                                |
| <a id="loop-index-past-length"></a>[`loop-index-past-length`](docs/rules/reliability/loop-index-past-length.md)                                           | high     | A loop runs its index up to and including length, so the last pass reads past the end.                                                      |
| <a id="lossy-same-file-text-rewrite"></a>[`lossy-same-file-text-rewrite`](docs/rules/reliability/lossy-same-file-text-rewrite.md)                         | high     | A caller-selected file is decoded permissively as UTF-8 and overwritten after a text edit.                                                  |
| <a id="mongoose-aggregate-uncast-id"></a>[`mongoose-aggregate-uncast-id`](docs/rules/reliability/mongoose-aggregate-uncast-id.md)                         | high     | A Mongoose aggregate $match compares _id to an uncast string instead of an ObjectId.                                                        |
| <a id="nan-comparison"></a>[`nan-comparison`](docs/rules/reliability/nan-comparison.md)                                                                   | high     | A value is compared to NaN with an equality operator, which is never true.                                                                  |
| <a id="next-server-env-in-client"></a>[`next-server-env-in-client`](docs/rules/reliability/next-server-env-in-client.md)                                  | high     | A 'use client' file reads a process.env variable without the NEXT_PUBLIC_ prefix, so it is unavailable in the browser by default.           |
| <a id="parse-failure-resets-file"></a>[`parse-failure-resets-file`](docs/rules/reliability/parse-failure-resets-file.md)                                  | high     | A write after a read or parse failure can replace unreadable contents at the same path.                                                     |
| <a id="payment-missing-idempotency-key"></a>[`payment-missing-idempotency-key`](docs/rules/reliability/payment-missing-idempotency-key.md)                | high     | A Stripe call that moves money has no idempotency key, so a retry can charge or pay out twice.                                              |
| <a id="pg-advisory-lock-session"></a>[`pg-advisory-lock-session`](docs/rules/reliability/pg-advisory-lock-session.md)                                     | high     | A PostgreSQL session can return to the pool while it holds an advisory lock.                                                                |
| <a id="pg-listen-session"></a>[`pg-listen-session`](docs/rules/reliability/pg-listen-session.md)                                                          | high     | A PostgreSQL listener connection can return to the pool while it is still subscribed.                                                       |
| <a id="pg-transaction-on-pool"></a>[`pg-transaction-on-pool`](docs/rules/reliability/pg-transaction-on-pool.md)                                           | critical | A transaction statement is sent to a pool, so its statements can run on different connections.                                              |
| <a id="pool-without-connection-timeout"></a>[`pool-without-connection-timeout`](docs/rules/reliability/pool-without-connection-timeout.md)                | medium   | A pg Pool or Client sets no connectionTimeoutMillis, so its default of 0 waits for a connection forever.                                    |
| <a id="prisma-dependent-writes"></a>[`prisma-dependent-writes`](docs/rules/reliability/prisma-dependent-writes.md)                                        | high     | Adjacent Prisma creates pass a value from the first record into the next write.                                                             |
| <a id="prisma-read-modify-write"></a>[`prisma-read-modify-write`](docs/rules/reliability/prisma-read-modify-write.md)                                     | critical | A Prisma read feeds a numeric update of the same row, losing concurrent updates.                                                            |
| <a id="prisma-transaction-client-escape"></a>[`prisma-transaction-client-escape`](docs/rules/reliability/prisma-transaction-client-escape.md)             | critical | A Prisma call inside an interactive transaction uses the outer client instead of the transaction client.                                    |
| <a id="promise-return-escapes-catch"></a>[`promise-return-escapes-catch`](docs/rules/reliability/promise-return-escapes-catch.md)                         | high     | Returning a promise directly from a protected try block can bypass its catch on rejection.                                                  |
| <a id="python-bare-except"></a>[`python-bare-except`](docs/rules/reliability/python-bare-except.md)                                                       | medium   | A bare except also catches SystemExit and KeyboardInterrupt, hiding shutdowns and bugs.                                                     |
| <a id="python-file-not-closed"></a>[`python-file-not-closed`](docs/rules/reliability/python-file-not-closed.md)                                           | medium   | A Python function returns the contents of a locally opened file without closing its handle.                                                 |
| <a id="python-mutated-mutable-default"></a>[`python-mutated-mutable-default`](docs/rules/reliability/python-mutated-mutable-default.md)                   | medium   | A function directly mutates an object shared as a default argument between calls.                                                           |
| <a id="python-requests-without-timeout"></a>[`python-requests-without-timeout`](docs/rules/reliability/python-requests-without-timeout.md)                | low      | A direct Python requests call has no visible timeout or streaming policy.                                                                   |
| <a id="python-swallowed-exception"></a>[`python-swallowed-exception`](docs/rules/reliability/python-swallowed-exception.md)                               | medium   | A Python except block only passes, so the failure is dropped silently.                                                                      |
| <a id="query-runner-not-released"></a>[`query-runner-not-released`](docs/rules/reliability/query-runner-not-released.md)                                  | critical | A TypeORM QueryRunner is not released in a finally block, so an error leaks its pooled connection.                                          |
| <a id="react-async-effect-callback"></a>[`react-async-effect-callback`](docs/rules/reliability/react-async-effect-callback.md)                            | medium   | An async function is passed to useEffect, so its promise is treated as the cleanup function and its errors go unhandled.                    |
| <a id="react-effect-sets-state-every-render"></a>[`react-effect-sets-state-every-render`](docs/rules/reliability/react-effect-sets-state-every-render.md) | high     | An effect with no dependency array sets state to a new value on every run, so the component re-renders forever.                             |
| <a id="react-list-missing-key"></a>[`react-list-missing-key`](docs/rules/reliability/react-list-missing-key.md)                                           | medium   | An element or fragment returned from .map() has no key prop, so React cannot track items when the list changes.                             |
| <a id="react-state-mutated-in-place"></a>[`react-state-mutated-in-place`](docs/rules/reliability/react-state-mutated-in-place.md)                         | high     | A useState value is mutated in place and passed to its own setter, so React sees the same reference and skips the re-render.                |
| <a id="redis-incr-then-expire"></a>[`redis-incr-then-expire`](docs/rules/reliability/redis-incr-then-expire.md)                                           | medium   | A Redis counter increment and its expire on the same key are two round trips and not atomic.                                                |
| <a id="request-number-unvalidated"></a>[`request-number-unvalidated`](docs/rules/reliability/request-number-unvalidated.md)                               | medium   | A number parsed from request input reaches a query or calculation with no NaN or range check.                                               |
| <a id="retry-without-backoff"></a>[`retry-without-backoff`](docs/rules/reliability/retry-without-backoff.md)                                              | medium   | A retry loop calls the network again with no delay between attempts.                                                                        |
| <a id="return-in-finally"></a>[`return-in-finally`](docs/rules/reliability/return-in-finally.md)                                                          | high     | Returning from finally can replace a pending return value or suppress a thrown error.                                                       |
| <a id="return-newline"></a>[`return-newline`](docs/rules/reliability/return-newline.md)                                                                   | high     | A line break after return ends the statement before the apparent return value.                                                              |
| <a id="rust-blocking-std-in-async"></a>[`rust-blocking-std-in-async`](docs/rules/reliability/rust-blocking-std-in-async.md)                               | medium   | An async Rust function directly executes a synchronous standard-library call.                                                               |
| <a id="rust-mutex-guard-across-await"></a>[`rust-mutex-guard-across-await`](docs/rules/reliability/rust-mutex-guard-across-await.md)                      | medium   | A standard Rust MutexGuard remains live across an await.                                                                                    |
| <a id="rust-unwrap-in-production"></a>[`rust-unwrap-in-production`](docs/rules/reliability/rust-unwrap-in-production.md)                                  | medium   | Rust code outside tests calls unwrap(), turning an Err or None into a panic.                                                                |
| <a id="same-file-stream-truncation"></a>[`same-file-stream-truncation`](docs/rules/reliability/same-file-stream-truncation.md)                            | high     | Connected Node read and write streams use the same file with truncating flags.                                                              |
| <a id="sql-insert-truncated-at-semicolon"></a>[`sql-insert-truncated-at-semicolon`](docs/rules/reliability/sql-insert-truncated-at-semicolon.md)          | high     | A SQL dump parser ends INSERT values at a semicolon inside quoted text.                                                                     |
| <a id="stream-pipe-unhandled-error"></a>[`stream-pipe-unhandled-error`](docs/rules/reliability/stream-pipe-unhandled-error.md)                            | high     | A stream is piped with .pipe() and no error handling, so a stream error can crash the process or leak the file.                             |
| <a id="swallowed-error"></a>[`swallowed-error`](docs/rules/reliability/swallowed-error.md)                                                                | medium   | A catch block drops the error and the code after the try carries on as if it succeeded.                                                     |
| <a id="switch-not-exhaustive"></a>[`switch-not-exhaustive`](docs/rules/reliability/switch-not-exhaustive.md)                                              | medium   | A switch over a union or enum has no default and misses members, so the missing value leaves the result undefined.                          |
| <a id="test-cleanup-after-await"></a>[`test-cleanup-after-await`](docs/rules/reliability/test-cleanup-after-await.md)                                     | medium   | A test waits before cleaning up a local resource, so a rejection can leave it running.                                                      |
| <a id="throw-non-error"></a>[`throw-non-error`](docs/rules/reliability/throw-non-error.md)                                                                | medium   | A string, number or object literal is thrown instead of an Error, so there is no stack trace.                                               |
| <a id="typeorm-transaction-client-escape"></a>[`typeorm-transaction-client-escape`](docs/rules/reliability/typeorm-transaction-client-escape.md)          | critical | A write inside a TypeORM transaction goes through a repository not bound to it.                                                             |
| <a id="unbounded-promise-all"></a>[`unbounded-promise-all`](docs/rules/reliability/unbounded-promise-all.md)                                              | high     | Promise.all runs over an unbounded collection without a concurrency limit, risking memory spikes or downstream saturation.                  |
| <a id="uncaught-exception-continues"></a>[`uncaught-exception-continues`](docs/rules/reliability/uncaught-exception-continues.md)                         | high     | An uncaughtException handler neither exits nor rethrows, so the process keeps running in an undefined state.                                |
| <a id="unguarded-boundary-access"></a>[`unguarded-boundary-access`](docs/rules/reliability/unguarded-boundary-access.md)                                  | medium   | A nested property is read from outside input or a lookup that can be missing, so absent data throws a TypeError.                            |
| <a id="unreachable-code"></a>[`unreachable-code`](docs/rules/reliability/unreachable-code.md)                                                             | medium   | Statements follow a return, throw, break or continue in the same block and never run.                                                       |
| <a id="upload-without-size-limit"></a>[`upload-without-size-limit`](docs/rules/reliability/upload-without-size-limit.md)                                  | high     | A multer or Nest upload interceptor has no file size limit.                                                                                 |
| <a id="webhook-missing-idempotency-check"></a>[`webhook-missing-idempotency-check`](docs/rules/reliability/webhook-missing-idempotency-check.md)          | medium   | A webhook route inserts rows without visible atomic deduplication by event ID.                                                              |

<!-- loadwise:rules:end -->

## Migration safety

`npx loadwise rel migrations` reads Prisma, Drizzle, TypeORM, Knex and Sequelize migrations (SQL or code) and flags potentially unsafe schema changes. It reads files only. `--dialect postgres|mysql|sqlite|sqlserver` selects the rule set, `--json` gives structured output, and `--ignore RULE` skips a rule. The older `loadwise perf migrations` and `loadwise perf contracts` still work and print a note pointing to `rel`.

SQLite checks detect drops and renames on existing tables. A rebuild avoids the drop finding when it disables foreign keys before an explicit transaction, uses an unfiltered `INSERT … SELECT *` with an implicit destination column order, swaps the replacement into place, and runs a schema-wide `foreign_key_check` immediately before committing and re-enabling enforcement. Confirm the check results, column mapping, constraints and indexes separately. SQLite-specific syntax outside the supported subset is identified as `migration-unparsed`. Hosted Turso and libSQL are not inferred as SQLite.

SQLite migration contents must resolve inside the project root by default. Pass an external file or directory explicitly to check it. Dialect discovery can still inspect configured directories and provider metadata before applying this content boundary.

Prisma and Drizzle migrations with a known provider use their own dialect. For generic migrations in a project with multiple plausible dialects, pass `--dialect` explicitly.

For SQL Server, use `--dialect sqlserver`. Loadwise checks literal T-SQL and TypeORM query strings for a supported subset of offline rowstore index builds on existing tables. SQL Server migration files resolve inside the selected roots. Pass an external migration file or directory explicitly to check it. Unsupported statements are skipped without a rewrite.

<!-- loadwise:rules:start checker=reliability group=migration-safety -->

| Rule                                                                                                                                                         | Impact   | What it flags                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- | -------------------------------------------------------------------------------------- |
| <a id="migration-breaking-drop"></a>[`migration-breaking-drop`](docs/rules/reliability/migration-breaking-drop.md)                                           | critical | A migration drops a column or table that running code may still use.                   |
| <a id="migration-breaking-rename"></a>[`migration-breaking-rename`](docs/rules/reliability/migration-breaking-rename.md)                                     | high     | A migration renames a column or table that running code may still use.                 |
| <a id="migration-column-type-rewrite"></a>[`migration-column-type-rewrite`](docs/rules/reliability/migration-column-type-rewrite.md)                         | critical | A migration changes a column type in a way that rewrites the table.                    |
| <a id="migration-concurrent-in-transaction"></a>[`migration-concurrent-in-transaction`](docs/rules/reliability/migration-concurrent-in-transaction.md)       | high     | A CONCURRENTLY index statement runs inside a transaction, where PostgreSQL rejects it. |
| <a id="migration-constraint-not-valid"></a>[`migration-constraint-not-valid`](docs/rules/reliability/migration-constraint-not-valid.md)                      | high     | A constraint is added and validated in one step instead of NOT VALID first.            |
| <a id="migration-constraint-without-index"></a>[`migration-constraint-without-index`](docs/rules/reliability/migration-constraint-without-index.md)          | high     | A unique or primary key constraint builds its index while blocking writes.             |
| <a id="migration-index-not-concurrent"></a>[`migration-index-not-concurrent`](docs/rules/reliability/migration-index-not-concurrent.md)                      | critical | A PostgreSQL index is built without CONCURRENTLY, blocking writes to the table.        |
| <a id="migration-missing-lock-timeout"></a>[`migration-missing-lock-timeout`](docs/rules/reliability/migration-missing-lock-timeout.md)                      | high     | A migration statement takes a lock with no lock_timeout set.                           |
| <a id="migration-mysql-lock-unspecified"></a>[`migration-mysql-lock-unspecified`](docs/rules/reliability/migration-mysql-lock-unspecified.md)                | high     | A MySQL ALTER does not state its LOCK level.                                           |
| <a id="migration-mysql-table-copy"></a>[`migration-mysql-table-copy`](docs/rules/reliability/migration-mysql-table-copy.md)                                  | critical | A MySQL ALTER copies the whole table.                                                  |
| <a id="migration-not-null-without-default"></a>[`migration-not-null-without-default`](docs/rules/reliability/migration-not-null-without-default.md)          | high     | A NOT NULL column is added without a default, which fails once rows exist.             |
| <a id="migration-set-not-null-scan"></a>[`migration-set-not-null-scan`](docs/rules/reliability/migration-set-not-null-scan.md)                               | high     | SET NOT NULL scans the whole table while holding a lock.                               |
| <a id="migration-sqlserver-offline-index"></a>[`migration-sqlserver-offline-index`](docs/rules/reliability/migration-sqlserver-offline-index.md)             | high     | A SQL Server rowstore index may be built offline on an existing table.                 |
| <a id="migration-table-access-exclusive-lock"></a>[`migration-table-access-exclusive-lock`](docs/rules/reliability/migration-table-access-exclusive-lock.md) | high     | LOCK TABLE takes an ACCESS EXCLUSIVE lock on an existing PostgreSQL table.             |
| <a id="migration-table-rewrite-command"></a>[`migration-table-rewrite-command`](docs/rules/reliability/migration-table-rewrite-command.md)                   | critical | A migration runs VACUUM FULL, CLUSTER or REINDEX, which rewrites or locks the table.   |
| <a id="migration-unparsed"></a>[`migration-unparsed`](docs/rules/reliability/migration-unparsed.md)                                                          | low      | A migration statement could not be parsed and needs a manual review.                   |
| <a id="migration-volatile-default"></a>[`migration-volatile-default`](docs/rules/reliability/migration-volatile-default.md)                                  | high     | A column is added with a volatile default, which rewrites the table.                   |

<!-- loadwise:rules:end -->

Only new migrations fail the run; older ones are contextual (counted, listed with `--include-contextual`, never exit 1). In CI, `--changed-since origin/main` enforces only migrations the branch adds or changes (plus untracked files) and needs a full-history checkout (`fetch-depth: 0`). For a project with existing migrations, accept them once:

```sh
npx loadwise rel migrations --write-baseline   # writes loadwise.migrations-baseline.json; commit it
npx loadwise rel migrations                    # new migrations fail; baselined ones do not
```

`--baseline FILE` reads or writes another path. Exit codes: 0 passed, 1 findings in enforced migrations, 2 invalid input.

## API contract safety

For Protobuf, Loadwise compares removed RPCs and field numbers reused with a proven incompatible wire type. Imports are read from the directory of the importing file or the checked project root for each revision. Malformed affected sources and unavailable required imports mark the comparison incomplete. Repeated fields, RPC signatures, and broader source compatibility are outside this comparison.

For tRPC, Loadwise compares named exported routers built with literal `router` calls, `mergeRouters`, and resolvable local bindings. It checks removed procedures, procedure kinds, and proven narrowing for supported Zod primitive, literal, object, and string-minimum inputs. Dynamic router members, wildcard re-exports, and unsupported validators are reported as unknown. Malformed affected sources and unreadable required local modules mark the comparison incomplete.

`npx loadwise rel contracts [--changed-since REF] [--json]` compares the working tree with the merge base of `REF` (default `HEAD`) and flags changes that break API clients; `loadwise check --changed-since REF` includes the same findings in the reliability report. Both respect workspace selection, ignored paths and rules, configured rule levels and minimum impact, and need a full-history checkout so the ref resolves. It compares OpenAPI and Swagger JSON (`openapi.json`, `swagger.json`; YAML is skipped with a note), GraphQL SDL (`*.graphql`, `*.gql`; query documents are skipped) and NestJS classes used as `@Body()` types or controller return types (also `@ApiResponse({ type })`) in `*.controller.ts`, read through relative imports. Only property names, `?`, `@IsOptional()` and the written type text are compared, and properties inherited from a base class in a relative import count as the class's own. A removed request property is flagged only when the project builds a `ValidationPipe` with `forbidNonWhitelisted: true`. Removals point at the line in the old version; a new version next to the old one (`/v2/users` beside `/v1/users`) is not flagged.

<!-- loadwise:rules:start checker=reliability group=api-contract-safety -->

| Rule                                                                                                            | Impact   | What it flags                                                                                          |
| --------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------ |
| <a id="api-enum-value-removed"></a>[`api-enum-value-removed`](docs/rules/reliability/api-enum-value-removed.md) | high     | An enum value or string-literal option that clients could send was removed.                            |
| <a id="api-removed-field"></a>[`api-removed-field`](docs/rules/reliability/api-removed-field.md)                | high     | A response field, GraphQL type, field, argument or union member, or returned DTO property was removed. |
| <a id="api-removed-operation"></a>[`api-removed-operation`](docs/rules/reliability/api-removed-operation.md)    | critical | An OpenAPI operation or a GraphQL Query, Mutation or Subscription field was removed.                   |
| <a id="api-required-input"></a>[`api-required-input`](docs/rules/reliability/api-required-input.md)             | high     | A request field, parameter or GraphQL argument is new and required, or became required.                |
| <a id="api-type-changed"></a>[`api-type-changed`](docs/rules/reliability/api-type-changed.md)                   | high     | A field or parameter changed type, or a GraphQL type changed nullability in a breaking direction.      |

<!-- loadwise:rules:end -->

# Maintainability checker

`loadwise maint` finds code that would benefit from a design review and enforces the architectural decisions a team has already made. Run it on a project folder with `npx loadwise maint .`, or `npx loadwise maint . --json`. The default `--fail-on contract` exits 1 only for a declared folder, data-access or query contract violation; design advisories stay visible and exit 0 on their own. A non-JavaScript file a native parser cannot read and missing required parser binaries exit 2. Contextual findings include documented independent test oracles, before/after source snapshots with a live counterpart, marked generated code, certain flat data mappings and literal message lists, and a Nest module cycle whose internal eager edges are all explicit `forwardRef` callbacks (not available for graph input).

## What gets checked

<!-- loadwise:rules:start checker=maintainability group=what-gets-checked -->

| Rule                                                                                                                                     | Impact | What it flags                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------- |
| <a id="data-access-boundary"></a>[`data-access-boundary`](docs/rules/maintainability/data-access-boundary.md)                            | medium | A file outside the approved paths imports a configured database driver or ORM.                  |
| <a id="deep-control-flow"></a>[`deep-control-flow`](docs/rules/maintainability/deep-control-flow.md)                                     | low    | Control structures are nested four levels deep.                                                 |
| <a id="dependency-cycle"></a>[`dependency-cycle`](docs/rules/maintainability/dependency-cycle.md)                                        | high   | An eager chain of internal imports leads back to the module it started from.                    |
| <a id="deprecated-node-api"></a>[`deprecated-node-api`](docs/rules/maintainability/deprecated-node-api.md)                               | medium | A deprecated Node.js API is used: new Buffer(), url.parse() or fs.exists().                     |
| <a id="double-type-assertion"></a>[`double-type-assertion`](docs/rules/maintainability/double-type-assertion.md)                         | low    | A value is cast through unknown or any to a second type, bypassing the type checker.            |
| <a id="duplicate-implementation"></a>[`duplicate-implementation`](docs/rules/maintainability/duplicate-implementation.md)                | medium | Substantial functions share the same implementation.                                            |
| <a id="file-placement"></a>[`file-placement`](docs/rules/maintainability/file-placement.md)                                              | low    | A file with a configured suffix sits outside its allowed folders.                               |
| <a id="focused-test-committed"></a>[`focused-test-committed`](docs/rules/maintainability/focused-test-committed.md)                      | medium | A committed .only, only: true, fit or fdescribe can make the test runner skip other tests.      |
| <a id="folder-boundary"></a>[`folder-boundary`](docs/rules/maintainability/folder-boundary.md)                                           | medium | An import crosses a folder boundary the team declared.                                          |
| <a id="high-branch-complexity"></a>[`high-branch-complexity`](docs/rules/maintainability/high-branch-complexity.md)                      | medium | A function reaches a branch complexity score of 15.                                             |
| <a id="large-class"></a>[`large-class`](docs/rules/maintainability/large-class.md)                                                       | low    | A class has more than 30 methods, accessors, constructors or function-valued fields.            |
| <a id="large-module"></a>[`large-module`](docs/rules/maintainability/large-module.md)                                                    | low    | A file has more than 600 lines of code.                                                         |
| <a id="long-parameter-list"></a>[`long-parameter-list`](docs/rules/maintainability/long-parameter-list.md)                               | low    | A function takes more than 5 positional parameters.                                             |
| <a id="python-interactive-debugger"></a>[`python-interactive-debugger`](docs/rules/maintainability/python-interactive-debugger.md)       | medium | A Python call enters an interactive debugger in production source.                              |
| <a id="query-mutates-state"></a>[`query-mutates-state`](docs/rules/maintainability/query-mutates-state.md)                               | medium | A method marked @maintainabilityQuery writes through this.                                      |
| <a id="stray-console"></a>[`stray-console`](docs/rules/maintainability/stray-console.md)                                                 | low    | A console call in production code bypasses the logger, so its output has no level or structure. |
| <a id="ts-suppression-without-reason"></a>[`ts-suppression-without-reason`](docs/rules/maintainability/ts-suppression-without-reason.md) | low    | A @ts-ignore, @ts-expect-error or @ts-nocheck directive has no explanation.                     |
| <a id="tsconfig-strict-disabled"></a>[`tsconfig-strict-disabled`](docs/rules/maintainability/tsconfig-strict-disabled.md)                | medium | A tsconfig turns off strict type checking.                                                      |
| <a id="unreferenced-file"></a>[`unreferenced-file`](docs/rules/maintainability/unreferenced-file.md)                                     | low    | A source file that nothing imports and that is not an entry point.                              |
| <a id="unused-export"></a>[`unused-export`](docs/rules/maintainability/unused-export.md)                                                 | low    | An export that no scanned file imports.                                                         |
| <a id="unused-import"></a>[`unused-import`](docs/rules/maintainability/unused-import.md)                                                 | low    | An imported name is never used in the file.                                                     |
| <a id="unused-local-function"></a>[`unused-local-function`](docs/rules/maintainability/unused-local-function.md)                         | low    | A private function declaration has no references.                                               |
| <a id="unused-local-variable"></a>[`unused-local-variable`](docs/rules/maintainability/unused-local-variable.md)                         | low    | A local variable is assigned but never read.                                                    |

<!-- loadwise:rules:end -->

JS and TS use the TypeScript parser; the optional ast-grep executable supplies parsers for Python, Go, Java, C#, Rust, PHP, Ruby, Kotlin, C and C++ (a `.h` file uses the C grammar). Direct import extraction is provided for JS/TS: it resolves project-local modules and TypeScript paths and ignores type-only imports. Discovery uses tracked and nonignored untracked Git files where available and a directory walk elsewhere, skipping dependency directories and minified files; `build`, `dist`, `coverage`, `target` and `vendor` are skipped only at the scanned root or beside a project manifest such as `package.json`.

## Project rules

Save team decisions in the `maintainability` section of `loadwise.config.json` at the project root, or pass `--config path/to/policy.json`.

```json
{
  "boundaries": [{ "from": "src/domain", "disallow": ["src/http"] }],
  "placement": [{ "suffix": "_adapter.py", "under": ["adapters", "integrations"] }],
  "dataAccess": { "modules": ["pg", "@prisma/client", "./src/generated"], "allowIn": ["src/data"] },
  "limits": { "largeModuleLines": 600, "largeClassMembers": 30, "longParameterCount": 5 },
  "exclude": ["third_party/legacy"]
}
```

`limits` sets the thresholds of `large-module`, `large-class` and `long-parameter-list` (positive integers; the values shown are the defaults). `dataAccess` restricts runtime imports of named packages, their subpaths, module aliases (`#models`, `@/db`) or project-local entry points (starting with `./`, matched by resolved file) to the paths in `allowIn`; both lists are required and nonempty, type-only imports are not reported, and findings are contract violations. Paths are project-relative, directory boundaries match complete segments, and the longest matching filename suffix wins.

## A module graph in any language

```json
{
  "files": ["src/domain/order.ex", "src/http/handler.ex"],
  "edges": [
    { "from": "src/domain/order.ex", "to": "src/http/handler.ex", "line": 3, "column": 1 }
  ]
}
```

```sh
npx loadwise maint . --graph modules.json --config policy.json
```

List each project-relative module once. Edges use one-based source coordinates; set `"kind": "deferred"` for an edge that loads lazily. Graph mode operates entirely on the supplied inventory and edges, for a graph from a compiler, build system or dependency extractor.

# Security checker

`loadwise sec` reports code paths where input or missing scope can expose data. Findings are review prompts with a location, a rule ID, an impact level, a generic fix example and, where it is safe, a source-based fix.

```sh
npx loadwise sec                      # tsconfig.json or jsconfig.json in the current folder
npx loadwise sec -p tsconfig.json --json
npx loadwise sec src/orders.ts        # explicit files
npx loadwise sec --staged             # only findings on staged lines
npx loadwise sec deps --online        # known-vulnerable packages in the lockfile
npx loadwise sec polyglot src/        # ast-grep rules for Python, Go, Java, C#, Rust
npx loadwise sec dockerfile Dockerfile # only inspect the named Dockerfile
```

Run `loadwise sec deps --help`, `loadwise sec polyglot --help`, or `loadwise sec dockerfile --help` for the options specific to those checks.

It accepts the source-check flags of `loadwise perf`, including `--format`, `--min-impact`, `--baseline`, `--write-baseline`, `--loadwise-config`, `--workspace`, `--policy`, `--json`, `--include-contextual`, `--ignore`, `--fail-on`, `--fix` with `--yes` or `--only` and `--no-comments` or `--no-format`, `--staged` and `--changed-since`. `--engine auto` (the default) and `--engine js` both run TypeScript 6. `--engine native` (alias `--native`) runs TypeScript 7. The two engines can differ in coverage, so rerun with `--engine js` when comparing findings or investigating an unexpected result. Rules that need a package's types stay silent until it is installed. Test, fixture, mock, example and story files are contextual (`Test or example source.`). `--fail-on contract` enforces no security rule by default. `--fix --yes` leaves ValidationPipe whitelisting for individual review because it can strip undecorated DTO properties.

## Rules

<!-- loadwise:rules:start checker=security group=rules -->

| Rule                                                                                                                                                            | Impact   | What it flags                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| <a id="angular-bypass-security-trust"></a>[`angular-bypass-security-trust`](docs/rules/security/angular-bypass-security-trust.md)                               | high     | DomSanitizer.bypassSecurityTrust* is called on a dynamic value, which turns off Angular's built-in sanitization.                         |
| <a id="auth-route-without-rate-limit"></a>[`auth-route-without-rate-limit`](docs/rules/security/auth-route-without-rate-limit.md)                               | medium   | A login, signup or password-reset route has no rate limiter.                                                                             |
| <a id="bcrypt-low-cost"></a>[`bcrypt-low-cost`](docs/rules/security/bcrypt-low-cost.md)                                                                         | medium   | A bcrypt password hash uses a work factor below the recommended minimum.                                                                 |
| <a id="client-env-secret-exposed"></a>[`client-env-secret-exposed`](docs/rules/security/client-env-secret-exposed.md)                                           | critical | A secret-named env variable is read under a browser prefix (NEXT_PUBLIC_, VITE_, REACT_APP_...), so the build ships it to every visitor. |
| <a id="code-injection"></a>[`code-injection`](docs/rules/security/code-injection.md)                                                                            | critical | Request-controlled input becomes source code evaluated by the application.                                                               |
| <a id="command-injection"></a>[`command-injection`](docs/rules/security/command-injection.md)                                                                   | critical | Request-controlled input reaches a shell command string.                                                                                 |
| <a id="committed-secret"></a>[`committed-secret`](docs/rules/security/committed-secret.md)                                                                      | critical | A tracked file contains a value that appears to be a credential.                                                                         |
| <a id="compose-hardcoded-secret"></a>[`compose-hardcoded-secret`](docs/rules/security/compose-hardcoded-secret.md)                                              | high     | A Docker Compose service supplies a secret as a literal environment value.                                                               |
| <a id="cookie-missing-security-flags"></a>[`cookie-missing-security-flags`](docs/rules/security/cookie-missing-security-flags.md)                               | high     | A sensitive cookie is set without the expected security attributes.                                                                      |
| <a id="cors-credentials-any-origin"></a>[`cors-credentials-any-origin`](docs/rules/security/cors-credentials-any-origin.md)                                     | high     | A credentialed CORS response allows arbitrary origins.                                                                                   |
| <a id="cors-origin-regex-unanchored"></a>[`cors-origin-regex-unanchored`](docs/rules/security/cors-origin-regex-unanchored.md)                                  | medium   | A CORS origin regex also accepts look-alike hosts.                                                                                       |
| <a id="database-error-in-response"></a>[`database-error-in-response`](docs/rules/security/database-error-in-response.md)                                        | medium   | An HTTP response includes a raw database error message.                                                                                  |
| <a id="discarded-signature-verification-result"></a>[`discarded-signature-verification-result`](docs/rules/security/discarded-signature-verification-result.md) | high     | A standalone call discards the result of Node.js synchronous signature verification.                                                     |
| <a id="dockerfile-add-remote-url"></a>[`dockerfile-add-remote-url`](docs/rules/security/dockerfile-add-remote-url.md)                                           | medium   | A Dockerfile ADD instruction retrieves a resource from a remote URL.                                                                     |
| <a id="dockerfile-runs-as-root"></a>[`dockerfile-runs-as-root`](docs/rules/security/dockerfile-runs-as-root.md)                                                 | medium   | The final image selects root or inherits an unverified base-image user.                                                                  |
| <a id="dockerfile-secret-in-build"></a>[`dockerfile-secret-in-build`](docs/rules/security/dockerfile-secret-in-build.md)                                        | high     | A Dockerfile exposes a secret through a build argument or environment variable.                                                          |
| <a id="dockerfile-unpinned-base-image"></a>[`dockerfile-unpinned-base-image`](docs/rules/security/dockerfile-unpinned-base-image.md)                            | low      | A Dockerfile uses a base image reference that can change between builds.                                                                 |
| <a id="dom-xss-sink"></a>[`dom-xss-sink`](docs/rules/security/dom-xss-sink.md)                                                                                  | high     | Untrusted or dynamic HTML reaches innerHTML, outerHTML, insertAdjacentHTML, document.write or createContextualFragment (DOM XSS).        |
| <a id="drizzle-scope-unverified"></a>[`drizzle-scope-unverified`](docs/rules/security/drizzle-scope-unverified.md)                                              | high     | A Drizzle operation lacks the row scope required by the declared policy.                                                                 |
| <a id="drizzle-sql-raw-dynamic"></a>[`drizzle-sql-raw-dynamic`](docs/rules/security/drizzle-sql-raw-dynamic.md)                                                 | critical | A dynamic SQL fragment reaches Drizzle without parameter binding.                                                                        |
| <a id="error-stack-in-response"></a>[`error-stack-in-response`](docs/rules/security/error-stack-in-response.md)                                                 | medium   | An HTTP response includes an internal error stack.                                                                                       |
| <a id="escape-replace-incomplete"></a>[`escape-replace-incomplete`](docs/rules/security/escape-replace-incomplete.md)                                           | medium   | A hand-written string escape replaces only the first match, or escapes a delimiter without escaping backslashes first.                   |
| <a id="express-cookie-auth-missing-csrf"></a>[`express-cookie-auth-missing-csrf`](docs/rules/security/express-cookie-auth-missing-csrf.md)                      | high     | Cookie-based session or auth is paired with state-changing routes without CSRF protection or `sameSite: "strict"`.                       |
| <a id="express-missing-helmet"></a>[`express-missing-helmet`](docs/rules/security/express-missing-helmet.md)                                                    | low      | The Express or NestJS server starts without helmet security headers middleware (contextual: a proxy may set them).                       |
| <a id="frontend-storage-secret-token"></a>[`frontend-storage-secret-token`](docs/rules/security/frontend-storage-secret-token.md)                               | medium   | A token, JWT, password or API key is stored in localStorage or sessionStorage, readable by any script on the page.                       |
| <a id="graphql-batching-unbounded"></a>[`graphql-batching-unbounded`](docs/rules/security/graphql-batching-unbounded.md)                                        | medium   | GraphQL query batching is enabled without a batch size, query depth, or cost/complexity limit.                                           |
| <a id="graphql-introspection-enabled"></a>[`graphql-introspection-enabled`](docs/rules/security/graphql-introspection-enabled.md)                               | medium   | A GraphQL server explicitly enables schema introspection.                                                                                |
| <a id="graphql-query-depth-unbounded"></a>[`graphql-query-depth-unbounded`](docs/rules/security/graphql-query-depth-unbounded.md)                               | medium   | A GraphQL server accepts queries of any depth.                                                                                           |
| <a id="hardcoded-secret"></a>[`hardcoded-secret`](docs/rules/security/hardcoded-secret.md)                                                                      | critical | The source supplies a literal credential or cryptographic secret.                                                                        |
| <a id="insecure-cipher"></a>[`insecure-cipher`](docs/rules/security/insecure-cipher.md)                                                                         | medium   | A cryptographic operation selects an insecure cipher or mode.                                                                            |
| <a id="insecure-random-for-secret"></a>[`insecure-random-for-secret`](docs/rules/security/insecure-random-for-secret.md)                                        | high     | A sensitive token or secret uses a non-cryptographic random source.                                                                      |
| <a id="js-yaml-unsafe-schema"></a>[`js-yaml-unsafe-schema`](docs/rules/security/js-yaml-unsafe-schema.md)                                                       | high     | A resolved js-yaml loader enables JavaScript-specific YAML constructors.                                                                 |
| <a id="jsx-javascript-url"></a>[`jsx-javascript-url`](docs/rules/security/jsx-javascript-url.md)                                                                | high     | In React 18 and older or Preact, a URL search parameter or location hash starts a JSX href, action or iframe src (javascript: XSS).      |
| <a id="jwt-decode-for-auth"></a>[`jwt-decode-for-auth`](docs/rules/security/jwt-decode-for-auth.md)                                                             | high     | Authentication uses decoded JWT claims without verifying the token signature.                                                            |
| <a id="jwt-none-algorithm"></a>[`jwt-none-algorithm`](docs/rules/security/jwt-none-algorithm.md)                                                                | critical | JWT signing or verification allows an unsigned token.                                                                                    |
| <a id="jwt-sign-without-expiry"></a>[`jwt-sign-without-expiry`](docs/rules/security/jwt-sign-without-expiry.md)                                                 | medium   | A signed JWT has no explicit expiration.                                                                                                 |
| <a id="jwt-verify-without-algorithms"></a>[`jwt-verify-without-algorithms`](docs/rules/security/jwt-verify-without-algorithms.md)                               | high     | JWT verification does not restrict the accepted signing algorithms.                                                                      |
| <a id="jwt-weak-secret-literal"></a>[`jwt-weak-secret-literal`](docs/rules/security/jwt-weak-secret-literal.md)                                                 | high     | JWT signing or verification uses a short (< 32 chars) or weak literal secret susceptible to brute-force forgery.                         |
| <a id="knex-raw-dynamic-text"></a>[`knex-raw-dynamic-text`](docs/rules/security/knex-raw-dynamic-text.md)                                                       | critical | A dynamic SQL fragment reaches Knex without parameter binding.                                                                           |
| <a id="kubernetes-privileged-container"></a>[`kubernetes-privileged-container`](docs/rules/security/kubernetes-privileged-container.md)                         | high     | A Kubernetes workload explicitly requests a privileged container.                                                                        |
| <a id="kysely-scope-unverified"></a>[`kysely-scope-unverified`](docs/rules/security/kysely-scope-unverified.md)                                                 | high     | A Kysely read lacks the row scope required by the declared policy.                                                                       |
| <a id="ldap-filter-injection"></a>[`ldap-filter-injection`](docs/rules/security/ldap-filter-injection.md)                                                       | high     | Request data reaches an LDAP search filter without RFC 4515 filter escaping or a filter builder.                                         |
| <a id="mass-assignment"></a>[`mass-assignment`](docs/rules/security/mass-assignment.md)                                                                         | high     | An unfiltered request body reaches a persistence operation.                                                                              |
| <a id="mysql-dynamic-query-text"></a>[`mysql-dynamic-query-text`](docs/rules/security/mysql-dynamic-query-text.md)                                              | critical | Dynamic SQL text reaches a MySQL client without parameter binding.                                                                       |
| <a id="nest-validation-without-whitelist"></a>[`nest-validation-without-whitelist`](docs/rules/security/nest-validation-without-whitelist.md)                   | medium   | A NestJS ValidationPipe permits properties outside the validated DTO.                                                                    |
| <a id="next-image-any-remote-host"></a>[`next-image-any-remote-host`](docs/rules/security/next-image-any-remote-host.md)                                        | medium   | A Next.js images.remotePatterns entry sets hostname '**', so the image optimizer fetches and serves any host (open proxy).               |
| <a id="nosql-operator-injection"></a>[`nosql-operator-injection`](docs/rules/security/nosql-operator-injection.md)                                              | high     | Request data can introduce query operators into a NoSQL filter.                                                                          |
| <a id="open-redirect"></a>[`open-redirect`](docs/rules/security/open-redirect.md)                                                                               | medium   | An HTTP redirect destination is controlled by request data.                                                                              |
| <a id="password-hash-in-response"></a>[`password-hash-in-response`](docs/rules/security/password-hash-in-response.md)                                           | high     | A response returns a user record that still holds its password hash.                                                                     |
| <a id="path-traversal"></a>[`path-traversal`](docs/rules/security/path-traversal.md)                                                                            | high     | Request data controls a filesystem path without a recognized containment check.                                                          |
| <a id="pg-dynamic-query-text"></a>[`pg-dynamic-query-text`](docs/rules/security/pg-dynamic-query-text.md)                                                       | medium   | Dynamic SQL text reaches the PostgreSQL client without parameter binding.                                                                |
| <a id="plaintext-password-storage"></a>[`plaintext-password-storage`](docs/rules/security/plaintext-password-storage.md)                                        | critical | A password is stored or written without being hashed.                                                                                    |
| <a id="postmessage-missing-origin-check"></a>[`postmessage-missing-origin-check`](docs/rules/security/postmessage-missing-origin-check.md)                      | medium   | postMessage targets '*', or a window message listener reads event.data without checking origin or source.                                |
| <a id="prisma-raw-unsafe-dynamic"></a>[`prisma-raw-unsafe-dynamic`](docs/rules/security/prisma-raw-unsafe-dynamic.md)                                           | critical | Dynamic SQL text reaches an unsafe Prisma raw-query method.                                                                              |
| <a id="prisma-scope-unverified"></a>[`prisma-scope-unverified`](docs/rules/security/prisma-scope-unverified.md)                                                 | high     | A Prisma operation lacks the row scope required by the declared policy.                                                                  |
| <a id="prototype-pollution"></a>[`prototype-pollution`](docs/rules/security/prototype-pollution.md)                                                             | high     | Request data can supply keys to a write or merge that can modify an object prototype.                                                    |
| <a id="raw-content-disposition-filename"></a>[`raw-content-disposition-filename`](docs/rules/security/raw-content-disposition-filename.md)                      | medium   | Request data is interpolated into a raw Content-Disposition filename parameter.                                                          |
| <a id="react-dangerously-set-inner-html"></a>[`react-dangerously-set-inner-html`](docs/rules/security/react-dangerously-set-inner-html.md)                      | high     | dangerouslySetInnerHTML receives HTML that is not a constant or sanitized.                                                               |
| <a id="reflected-xss-response"></a>[`reflected-xss-response`](docs/rules/security/reflected-xss-response.md)                                                    | low      | An HTML response reflects request data without recognized escaping.                                                                      |
| <a id="regex-catastrophic-backtracking"></a>[`regex-catastrophic-backtracking`](docs/rules/security/regex-catastrophic-backtracking.md)                         | high     | A regular expression that can backtrack exponentially or in polynomial time runs on request input.                                       |
| <a id="regex-from-input"></a>[`regex-from-input`](docs/rules/security/regex-from-input.md)                                                                      | medium   | Request input supplies a regular expression pattern without recognized escaping.                                                         |
| <a id="request-selected-executable"></a>[`request-selected-executable`](docs/rules/security/request-selected-executable.md)                                     | high     | Request input selects the program at a resolved process-launch API.                                                                      |
| <a id="secret-compared-non-constant-time"></a>[`secret-compared-non-constant-time`](docs/rules/security/secret-compared-non-constant-time.md)                   | medium   | A secret is compared with an operation that can vary in timing with its contents.                                                        |
| <a id="secret-in-log"></a>[`secret-in-log`](docs/rules/security/secret-in-log.md)                                                                               | high     | A log statement can expose a credential, token, or other secret.                                                                         |
| <a id="secret-in-url-query"></a>[`secret-in-url-query`](docs/rules/security/secret-in-url-query.md)                                                             | medium   | A password, token or API key is passed in a URL query string.                                                                            |
| <a id="sequelize-dynamic-query-text"></a>[`sequelize-dynamic-query-text`](docs/rules/security/sequelize-dynamic-query-text.md)                                  | critical | Dynamic SQL text reaches Sequelize without parameter binding.                                                                            |
| <a id="server-action-missing-auth"></a>[`server-action-missing-auth`](docs/rules/security/server-action-missing-auth.md)                                        | high     | An exported Next.js Server Action performs work without verifying authentication or session state.                                       |
| <a id="ssrf-redirect-bypass"></a>[`ssrf-redirect-bypass`](docs/rules/security/ssrf-redirect-bypass.md)                                                          | high     | An outbound HTTP request with a dynamic URL does not disable redirects, allowing SSRF allowlist bypasses.                                |
| <a id="ssrf-request-url"></a>[`ssrf-request-url`](docs/rules/security/ssrf-request-url.md)                                                                      | high     | Request data controls the destination of a server-side network request.                                                                  |
| <a id="storage-object-public-acl"></a>[`storage-object-public-acl`](docs/rules/security/storage-object-public-acl.md)                                           | high     | A storage upload makes the object publicly readable.                                                                                     |
| <a id="template-autoescape-disabled"></a>[`template-autoescape-disabled`](docs/rules/security/template-autoescape-disabled.md)                                  | medium   | A template engine is configured to render values without HTML escaping.                                                                  |
| <a id="template-injection"></a>[`template-injection`](docs/rules/security/template-injection.md)                                                                | critical | Request data is interpreted as template source rather than a template value.                                                             |
| <a id="template-raw-html-binding"></a>[`template-raw-html-binding`](docs/rules/security/template-raw-html-binding.md)                                           | medium   | A Vue or Svelte template inserts a dynamic value as raw HTML.                                                                            |
| <a id="tls-verification-disabled"></a>[`tls-verification-disabled`](docs/rules/security/tls-verification-disabled.md)                                           | high     | A TLS client skips certificate or server hostname verification.                                                                          |
| <a id="typeorm-dynamic-query-text"></a>[`typeorm-dynamic-query-text`](docs/rules/security/typeorm-dynamic-query-text.md)                                        | critical | A dynamic SQL fragment reaches TypeORM without parameter binding.                                                                        |
| <a id="upload-client-filename"></a>[`upload-client-filename`](docs/rules/security/upload-client-filename.md)                                                    | medium   | A file upload is stored under the original name supplied by the client.                                                                  |
| <a id="vm-sandbox-escape"></a>[`vm-sandbox-escape`](docs/rules/security/vm-sandbox-escape.md)                                                                   | critical | Node `vm` or `vm2` executes dynamic code or an untrusted context, risking sandbox escape and host RCE.                                   |
| <a id="vue-v-html-unsanitized"></a>[`vue-v-html-unsanitized`](docs/rules/security/vue-v-html-unsanitized.md)                                                    | high     | A Vue render function binds unsanitized dynamic HTML to innerHTML.                                                                       |
| <a id="weak-password-hash"></a>[`weak-password-hash`](docs/rules/security/weak-password-hash.md)                                                                | high     | A password is hashed with an algorithm unsuitable for password storage.                                                                  |
| <a id="webhook-body-without-verification"></a>[`webhook-body-without-verification`](docs/rules/security/webhook-body-without-verification.md)                   | high     | A Stripe webhook writes request-body data before visible signature verification.                                                         |
| <a id="xml-external-entities"></a>[`xml-external-entities`](docs/rules/security/xml-external-entities.md)                                                       | medium   | An XML parser allows processing of external entities.                                                                                    |
| <a id="zip-slip-extraction"></a>[`zip-slip-extraction`](docs/rules/security/zip-slip-extraction.md)                                                             | high     | An archive entry controls an extraction path without a recognized containment check.                                                     |

<!-- loadwise:rules:end -->

`committed-secret`, `compose-hardcoded-secret` and the `dockerfile-` rules read project files rather than TypeScript: `loadwise sec -p <tsconfig>` scans the project folder (not explicit source files) with `git ls-files`, so ignored files are skipped; outside a git repository it walks the folder and never opens `.env*` files. `.env.example`, `.env.sample` and `.env.template` are checked for token formats only, and placeholder values (`changeme`, `example`, `your-...`, `${...}`, test or dummy values) and default credentials for a local service are not reported or are contextual. Rules that moved from the performance checker kept their ids, and `loadwise perf --ignore` still accepts them.

## Polyglot source checks

`npx loadwise sec polyglot src/` accepts directories or individual `.py`, `.go`, `.java`, `.cs` and `.rs` files and needs the optional ast-grep binary. These are syntactic patterns without taint tracking: confirm that untrusted input can reach the call. They are not `--ignore` rule ids of the TypeScript source checks.

<!-- loadwise:rules:start checker=security group=polyglot-source-checks -->

| Rule                                                                                                                                                                                 | Impact | What it flags                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | ---------------------------------------------------------------------------------------------------- |
| <a id="csharp-binaryformatter-request-deserialization"></a>[`csharp-binaryformatter-request-deserialization`](docs/rules/security/csharp-binaryformatter-request-deserialization.md) | high   | Legacy BinaryFormatter.Deserialize consumes an ASP.NET Core request stream.                          |
| <a id="csharp-ef-from-sql-raw"></a>[`csharp-ef-from-sql-raw`](docs/rules/security/csharp-ef-from-sql-raw.md)                                                                         | high   | FromSqlRaw or ExecuteSqlRaw receives a concatenated or interpolated string, risking SQL injection.   |
| <a id="csharp-process-start"></a>[`csharp-process-start`](docs/rules/security/csharp-process-start.md)                                                                               | medium | Process.Start launches an external process and risks command injection with untrusted arguments.     |
| <a id="go-exec-command-shell"></a>[`go-exec-command-shell`](docs/rules/security/go-exec-command-shell.md)                                                                            | high   | exec.Command invokes a shell, which risks command injection.                                         |
| <a id="go-sql-sprintf-injection"></a>[`go-sql-sprintf-injection`](docs/rules/security/go-sql-sprintf-injection.md)                                                                   | high   | SQL text formatted with fmt.Sprintf risks SQL injection.                                             |
| <a id="go-tls-insecure-skip-verify"></a>[`go-tls-insecure-skip-verify`](docs/rules/security/go-tls-insecure-skip-verify.md)                                                          | high   | Setting InsecureSkipVerify: true on tls.Config disables TLS certificate verification.                |
| <a id="java-des-cipher"></a>[`java-des-cipher`](docs/rules/security/java-des-cipher.md)                                                                                              | medium | A JCA Cipher factory explicitly selects DES.                                                         |
| <a id="java-objectinputstream-request-deserialization"></a>[`java-objectinputstream-request-deserialization`](docs/rules/security/java-objectinputstream-request-deserialization.md) | high   | Java ObjectInputStream.readObject consumes a servlet request body.                                   |
| <a id="java-runtime-exec"></a>[`java-runtime-exec`](docs/rules/security/java-runtime-exec.md)                                                                                        | medium | Runtime.getRuntime().exec runs an OS command and risks command injection with untrusted arguments.   |
| <a id="java-sql-string-concat"></a>[`java-sql-string-concat`](docs/rules/security/java-sql-string-concat.md)                                                                         | high   | A SQL query built by string concatenation risks SQL injection.                                       |
| <a id="python-insecure-deserialization"></a>[`python-insecure-deserialization`](docs/rules/security/python-insecure-deserialization.md)                                              | high   | pickle or marshal deserialization of untrusted data can execute arbitrary code.                      |
| <a id="python-requests-tls-verify-disabled"></a>[`python-requests-tls-verify-disabled`](docs/rules/security/python-requests-tls-verify-disabled.md)                                  | high   | Calling Python requests with verify=False disables TLS certificate verification.                     |
| <a id="python-sqlite-unbound-value"></a>[`python-sqlite-unbound-value`](docs/rules/security/python-sqlite-unbound-value.md)                                                          | medium | A Python sqlite3 query inserts a value into SQL text instead of binding it.                          |
| <a id="python-subprocess-shell-true"></a>[`python-subprocess-shell-true`](docs/rules/security/python-subprocess-shell-true.md)                                                       | high   | subprocess with shell=True or os.system passes input through a shell, risking command injection.     |
| <a id="python-unsafe-yaml-load"></a>[`python-unsafe-yaml-load`](docs/rules/security/python-unsafe-yaml-load.md)                                                                      | high   | yaml.load or yaml.load_all without SafeLoader can construct arbitrary Python objects.                |
| <a id="rust-command-shell"></a>[`rust-command-shell`](docs/rules/security/rust-command-shell.md)                                                                                     | high   | Command::new("sh") or Command::new("bash") spawns a shell and risks command injection.               |
| <a id="rust-reqwest-danger-accept-invalid-certs"></a>[`rust-reqwest-danger-accept-invalid-certs`](docs/rules/security/rust-reqwest-danger-accept-invalid-certs.md)                   | high   | Calling danger_accept_invalid_certs(true) on a reqwest client disables TLS certificate verification. |
| <a id="rust-unsafe-raw-pointer-deref"></a>[`rust-unsafe-raw-pointer-deref`](docs/rules/security/rust-unsafe-raw-pointer-deref.md)                                                    | medium | A raw pointer dereference in an unsafe block bypasses Rust memory safety guarantees.                 |

<!-- loadwise:rules:end -->

## Dependency checks

`loadwise sec deps --online [directory]` reads `npm-shrinkwrap.json` in preference to `package-lock.json` (npm lockfile version 2 or 3), `pnpm-lock.yaml` or `yarn.lock` (version 1 or Berry) from the directory or the nearest parent that has one, and asks the [OSV database](https://osv.dev) (which includes the GitHub Advisory Database) about every pinned package version. It sends package names, ecosystems and versions. Answers are cached for 24 hours in the `loadwise` folder of the OS cache directory. It takes `--format text|json` (or `--json`), `--include-contextual`, `--ignore` and `--fail-on`. A network failure exits 2 rather than passing. The network is opt-in: `loadwise sec --online` and `loadwise check --online` add these findings to their security report, and without `--online` they print one note that dependency checks were skipped.

The dependency check also accepts `Cargo.lock` versions 3 and 4 and includes the ecosystem in OSV queries. The Cargo adapter queries exact crates.io package identities and reports skipped local, patched, Git, private-registry and unresolved entries. Cargo production reachability is unknown. Python requirements and Go checksum files do not establish a supported dependency inventory.

Deno `deno.lock` (version 5) and Bun `bun.lock` (text versions 1–3) contribute exact npm package identities. The scan reports skipped JSR, URL and other unsupported identities, and labels the production reachability of reported Deno and Bun packages as unknown. Deno pins without a tarball and Bun entries with an empty registry are skipped when registry settings make their provenance uncertain. JSON reports include the selected lockfile and the skipped identity count under `dependencyCoverage`. The scanner uses Cargo, Deno, or Bun only when the directory and its parents have no npm, pnpm, or Yarn lockfile. If no identities could be checked in a nonempty inventory, the scan exits 2 and retains its findings. A baseline refresh also exits 2 and preserves the Security section if any identities were skipped. Combined baseline refreshes update each requested checker section independently. Fresh npm answers from the older cache can still serve npm scans against the default OSV origin. New answers are written to a separate ecosystem-aware cache. For legacy Bun binary locks, use `bun install --save-text-lockfile --frozen-lockfile --lockfile-only` to produce a text lock.

Set `LOADWISE_OSV_URL` in the process environment to send opt-in lookups to a trusted HTTPS mirror instead of `https://api.osv.dev`. Use an origin with no URL path or credentials. Each origin gets a separate cache, and lookup requests never follow redirects. Set `LOADWISE_OSV_CACHE_TTL_SECONDS` to a whole number from 0 to 86400 to shorten the cache lifetime. A value of 0 disables the cache. Each initial request has a 30-second timeout. All retries share 30 seconds of elapsed time across the lookup, including backoff and reading retried responses. Successful initial requests do not spend that allowance. Expired cache entries cannot satisfy a failed lookup.

For npm advisories, reports include a complete resolved path to each reachable transitive occurrence. CI jobs that retain full reports should allow for their output size. If advisories affect every level of a deep dependency chain, doubling its depth can roughly quadruple the path data.

<!-- loadwise:rules:start checker=security group=dependency-checks -->

| Rule                                                                                                                                 | Impact | What it flags                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------ | ------------------------------------------------------------------------------ |
| <a id="dependency-known-vulnerability"></a>[`dependency-known-vulnerability`](docs/rules/security/dependency-known-vulnerability.md) | medium | A resolved dependency version is listed in a published vulnerability advisory. |

<!-- loadwise:rules:end -->

## Project-defined row scopes

Row-scope checks read `prismaScopes`, `drizzleScopes` and `kyselyScopes` from the `performance` section of `loadwise.config.json` (see [Project-defined access policy](#project-defined-access-policy)) and start only when the project names the model or table, its scoped property and the trusted helper that supplies an authorized scalar; column names such as `tenantId` mean nothing on their own. `prismaScopes` maps each generated model to its protected field and a named export of the project's authorization module, so `db.invoice.findMany({ where: { organizationId: requireOrganization() } })` is scoped; proof requires strict null checks, which the CLI enables for explicit source files with a policy. `drizzleScopes` names an exported table, its schema module, its scoped property (the ORM property, not the column name) and the trusted helper. A later `.where()` replaces the earlier condition, and every OR alternative must keep the scope. If a physical column is named `AND`, `OR` or `NOT`, configure the Prisma property that maps to it; quoted Drizzle properties such as `"org-id"` work with bracket access. Shapes the scanner cannot establish are reported as `prisma-scope-unverified`, `drizzle-scope-unverified` or `kysely-scope-unverified`. Kysely checks package-owned executed selects for an equality predicate using the configured authorization helper. These checks assume the helper authenticates the caller; middleware, injected clients, raw SQL and database row-level policies need separate verification. The import boundary for database modules is the maintainability `dataAccess` setting.

# Accessibility checker

`loadwise a11y` finds markup that people using screen readers, keyboards or zoom cannot use. It reads JSX and inline Angular templates from the TypeScript program, and `.html`, `.htm`, `.vue` and `.svelte` files from the project folders, leaving out ignored folders, build output, minified and vendored files and the config's `ignore` paths. It shares the source check of `loadwise perf`. A project with no frontend sources (no JSX, HTML, Vue or Svelte files and no frontend package in any `package.json`) is skipped by `loadwise check` with a note; `loadwise a11y` on it reports 0 findings.

```sh
npx loadwise a11y -p tsconfig.json    # JSX, Angular templates and the project's markup files
npx loadwise a11y src/index.html      # explicit markup files
npx loadwise a11y --fix --only <id>   # apply one generated fix
```

## Rules

<!-- loadwise:rules:start checker=accessibility group=rules -->

| Rule                                                                                                                                         | Impact | What it flags                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| <a id="a11y-aria-hidden-focus"></a>[`a11y-aria-hidden-focus`](docs/rules/accessibility/a11y-aria-hidden-focus.md)                            | high   | A control in the Tab order is hidden from assistive technology by aria-hidden.                                               |
| <a id="a11y-aria-role-missing-checked"></a>[`a11y-aria-role-missing-checked`](docs/rules/accessibility/a11y-aria-role-missing-checked.md)    | high   | A custom checkbox or switch does not expose its checked state.                                                               |
| <a id="a11y-button-missing-type"></a>[`a11y-button-missing-type`](docs/rules/accessibility/a11y-button-missing-type.md)                      | medium | A button associated with a form has a click handler but no explicit type, so clicking it can also submit the form.           |
| <a id="a11y-clickable-non-interactive"></a>[`a11y-clickable-non-interactive`](docs/rules/accessibility/a11y-clickable-non-interactive.md)    | high   | A click handler sits on a non-interactive element without a role and keyboard support, so keyboard users cannot activate it. |
| <a id="a11y-competing-autofocus"></a>[`a11y-competing-autofocus`](docs/rules/accessibility/a11y-competing-autofocus.md)                      | low    | More than one visible control requests autofocus in the same static document scope.                                          |
| <a id="a11y-data-table-missing-headers"></a>[`a11y-data-table-missing-headers`](docs/rules/accessibility/a11y-data-table-missing-headers.md) | medium | A named rectangular data table has no header cells.                                                                          |
| <a id="a11y-heading-level-skipped"></a>[`a11y-heading-level-skipped`](docs/rules/accessibility/a11y-heading-level-skipped.md)                | low    | A heading jumps more than one level down, which leaves a gap in the page outline.                                            |
| <a id="a11y-html-missing-lang"></a>[`a11y-html-missing-lang`](docs/rules/accessibility/a11y-html-missing-lang.md)                            | medium | The html element has no lang attribute, so screen readers guess the pronunciation.                                           |
| <a id="a11y-iframe-missing-title"></a>[`a11y-iframe-missing-title`](docs/rules/accessibility/a11y-iframe-missing-title.md)                   | medium | An iframe has no title, so screen readers cannot say what it contains.                                                       |
| <a id="a11y-img-missing-alt"></a>[`a11y-img-missing-alt`](docs/rules/accessibility/a11y-img-missing-alt.md)                                  | high   | An image has no alt text, so screen readers announce its file name or nothing.                                               |
| <a id="a11y-input-missing-autocomplete"></a>[`a11y-input-missing-autocomplete`](docs/rules/accessibility/a11y-input-missing-autocomplete.md) | low    | An input for personal data has no autocomplete, so browsers cannot fill it in for people who find typing hard.               |
| <a id="a11y-invalid-aria"></a>[`a11y-invalid-aria`](docs/rules/accessibility/a11y-invalid-aria.md)                                           | high   | An ARIA attribute or role is misspelled or invalid, so assistive technology ignores it.                                      |
| <a id="a11y-invalid-id-reference"></a>[`a11y-invalid-id-reference`](docs/rules/accessibility/a11y-invalid-id-reference.md)                   | high   | A complete static HTML document contains an ambiguous or missing ID reference.                                               |
| <a id="a11y-link-text-not-descriptive"></a>[`a11y-link-text-not-descriptive`](docs/rules/accessibility/a11y-link-text-not-descriptive.md)    | medium | A link says only "click here" or "read more", so it means nothing out of context.                                            |
| <a id="a11y-media-autoplay"></a>[`a11y-media-autoplay`](docs/rules/accessibility/a11y-media-autoplay.md)                                     | medium | A video or audio element plays on its own with sound, so it talks over screen readers.                                       |
| <a id="a11y-missing-form-label"></a>[`a11y-missing-form-label`](docs/rules/accessibility/a11y-missing-form-label.md)                         | high   | A form control has no label, so screen readers announce it without its purpose.                                              |
| <a id="a11y-placeholder-link-action"></a>[`a11y-placeholder-link-action`](docs/rules/accessibility/a11y-placeholder-link-action.md)          | medium | An anchor with an activation handler has no usable navigation destination.                                                   |
| <a id="a11y-positive-tabindex"></a>[`a11y-positive-tabindex`](docs/rules/accessibility/a11y-positive-tabindex.md)                            | medium | A positive tabindex reorders keyboard focus away from the visual order.                                                      |
| <a id="a11y-svg-image-missing-name"></a>[`a11y-svg-image-missing-name`](docs/rules/accessibility/a11y-svg-image-missing-name.md)             | high   | A visible SVG exposed as an image has no accessible name.                                                                    |
| <a id="a11y-video-captions-review"></a>[`a11y-video-captions-review`](docs/rules/accessibility/a11y-video-captions-review.md)                | low    | A native video with controls has no visible evidence of captions.                                                            |
| <a id="a11y-viewport-zoom-disabled"></a>[`a11y-viewport-zoom-disabled`](docs/rules/accessibility/a11y-viewport-zoom-disabled.md)             | high   | The viewport meta tag disables zoom, so people with low vision cannot enlarge the page.                                      |

<!-- loadwise:rules:end -->

</details>

# Verification and development

[PERFORMANCE.md](https://github.com/IbrahimHafez1/loadwise/blob/main/PERFORMANCE.md) has the scan-time and memory measurements, and the [corpus rule scorecard](https://github.com/IbrahimHafez1/loadwise/blob/main/bench/corpus/scorecard.md) the measured precision and recall per rule. To develop Loadwise itself, see [CONTRIBUTING.md](https://github.com/IbrahimHafez1/loadwise/blob/main/CONTRIBUTING.md).

# Sponsors

Error monitoring, uptime checks, and scheduled-job monitoring for Loadwise are sponsored by **[Sentry](https://sentry.io)** through the Sentry Open Source Program.

# License

Licensed under the [Apache License 2.0](LICENSE). Copyright © 2026 Ibrahim Hafez.

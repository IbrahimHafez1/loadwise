# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.7.0] - 2026-11-30

### Added

- Add opt-in crash reporting for unexpected Loadwise errors with sanitized diagnostics. Expected input errors still explain what to correct and exit with the same status.
- Add terminal styling, an agent review prompt, and a command that builds a pre-filled false-positive report.
- Show active finding counts and scan coverage for all five checkers in the corpus scorecard.
- `loadwise editor setup` installs the bundled extension for VS Code-compatible editors or prepares the language client for Neovim, Vim, Helix, Emacs, JetBrains IDEs, Sublime Text and Zed. Other configurable LSP clients can use the executable and arguments from `loadwise editor setup --editor stdio`.
- Associate opt-in CLI crash reports with the published npm release and its Git commits. Matching release builds upload source maps for Loadwise stack frames.
- Report scheduled OpenSSF Scorecard workflow starts and outcomes to Sentry cron monitoring.
- Detect unused private function declarations and remove standalone declarations when safe. Removing the last runtime binding in a mixed import now requires review.

### Changed

- Loadwise now requires Node.js 22.13.0 or later for the CLI and its bundled checkers.
- The CLI groups everyday checks, fixes, and rule explanations in help. Unified fixes accept a project directory, project configuration, workspace selection, changed-line filters, and individual finding IDs. Bare `loadwise fix` previews automatic edits and prints a matching apply command. Use `--apply` to write automatic edits and `--uncommitted` on checks or fixes to select local changes since HEAD.

- Human-readable checks show the active scope and separate finding locations from their explanations. Fix previews show line-numbered diffs, and summaries group proposed edits, applied edits, and findings that need review. The README demo follows a check, preview, apply, and rescan.

### Fixed

- Combined fixes preserve type-only imports and aliases. Imports with attributes or incompatible bindings remain separate when merging would change their meaning.
- Unified fixes recheck a file’s contents before each write or rollback retry so a concurrent save is preserved.
- Keep the PostgreSQL checkout-to-pool fix from returning a client to the pool when the query may depend on session state, including advisory locks and notification subscriptions.
- Unified fix previews show generated edits without loading the project’s Prettier. Applying fixes still honors the project’s formatting configuration.
- React fetch cleanup suggestions now require review of cancellation handling and preserve existing variable bindings. Generated option edits place arguments and properties outside adjacent comments.
- CLI and editor fixes refuse files containing invalid UTF-8 bytes and identify the affected file. Valid UTF-8 files retain their byte order mark and Unicode text.
- Recognize Fastify request lifecycle hooks and aliased or namespaced NestJS route decorators in per-request checks. This lets existing diagnostics catch work such as loading an unbounded list on a request path.
- Combined JSON reports identify accessibility checks that do not apply to a project without frontend sources. Agent verification accepts that skip and reports incomplete coverage when a checker fails or skips files.
- The native performance checker handles omitted elements in array destructuring when analyzing JSON serialization in callbacks.
- The numeric sort-to-reduction fix requires review because sparse arrays and NaN values can change the result.
- Detect Angular RxJS subscriptions that can outlive component destruction when a flattening operator follows teardown. Keep Vue mount warnings visible when an unmount callback is empty.
- The performance checker recognizes a fresh Node.js socket allocated for each loop iteration and deliberate bulk registrations in a listener registry, clearing false `node-event-listener-leak` warnings for these patterns.
- Detect server-only environment reads in Next.js client files when the access uses optional chaining, whitespace or a static bracket key.

### Security

- Update the VSIX packager's development dependency on minimatch to address GHSA-g3hv-75wg-m249.

## [0.6.2] - 2026-11-30

### Added

- Accessibility rules `a11y-link-text-not-descriptive` (a link that only says "click here" or "read more"), `a11y-media-autoplay` (`<video>` or `<audio>` with `autoplay`, and neither `muted` nor `controls`), `a11y-input-missing-autocomplete` (email, phone, name, address and card inputs) and `a11y-heading-level-skipped` (an `h2` followed by an `h4` in one component or file; the first heading in a file is never a skip). All report-only.
- Reliability rule `crlf-unsafe-line-split` flags file text split on a literal `'\n'` whose lines are then compared exactly (`===` against a string, `endsWith`, an end-anchored regex with a literal suffix, `lines.indexOf` or `lines.includes`), because terminated lines keep the `\r` of a CRLF line ending and can change the result of the comparison. It reports at the contextual level only, since LF-only files compare as intended. No fix: split on `/\r?\n/` or normalize the line endings first.
- Security rule `escape-replace-incomplete` flags hand-written string escapes that leave input unescaped: a `replace` with a one-character string or non-global regex pattern that escapes only the first match, and a backslash escape of a delimiter (`replaceAll('|', '\\|')`) with no earlier backslash escape. The rule resolves the built-in string methods and reports findings for manual review.
- A Mintlify docs site in `docs/` with the guides from the README and a page for every rule, kept in sync by `npm run docs:rules`.
- Reliability rule `parse-failure-resets-file` flags a file that is read and parsed (`JSON.parse`, a YAML, JSON5 or TOML parser, or fs-extra `readJson`) inside a `try` whose `catch` swallows every error and falls back to a default, when the same path is written afterwards, because a file that fails to parse is then overwritten with the default and its contents are lost. A catch that checks for `ENOENT` or `SyntaxError`, rethrows, or moves the broken file aside is not reported, nor are cache and temporary files. It reports at the contextual level only, since resetting state the program can rebuild is often intended. No fix: fall back only when the file is missing, or skip the write when parsing failed.
- `test-cleanup-after-await` flags tests that can leave local child processes, servers, workers, watchers, or intervals running when an awaited operation rejects before cleanup.

### Changed

- The build writes compiled JavaScript to `dist/` instead of next to each source file. The `loadwise` command, the GitHub Action and the published package files work as before.
- Scans with overlapping TypeScript projects reuse caller-name text matches when ranking findings.
- `loadwise check --changed-since` runs API contract checks alongside the shared source scan and combines both sets of reliability findings in the same order.
- Clarify npm setup and document how to launch the optional Loadwise language server from editors with a custom stdio client.
- The README, the npm package homepage, the Claude Code plugin homepage and `loadwise --help` link to the documentation at https://loadwise.mintlify.app/. The README and the npm package funding metadata link to GitHub Sponsors at https://github.com/sponsors/IbrahimHafez1.
- Contributors can run `npm run pack:smoke`, which packs the package, installs the tarball into a fresh project and runs the installed CLI (all five checkers, the polyglot rules) and the plugin hook. CI runs it on Ubuntu and Windows when packaging inputs change and on every push to main, and the release workflow runs it before staging a publish.
- The npm package and Claude Code plugin versions are prepared as 0.6.2.
- Prisma fallback analysis reuses workspace package discovery within each source scan on both compiler engines.
- `loadwise fix` makes each new file it creates appear complete in one step on filesystems that support hard links, and still copies it into place where they are unavailable. Neither way replaces a file that already exists.
- Checkers started together reuse the repository input fingerprint. Changes to a Git-ignored `tsconfig.json`, `jsconfig.json`, `pnpm-workspace.yaml` or `lerna.json` invalidate cached reports. A repository whose Git listing includes a gitlink (submodule) or embedded repository directory is scanned without the cache.
- Configless workspace discovery shares one Git listing per repository, retaining package exclusions, ignore rules and linked worktree boundaries. An initialized submodule or embedded repository (a folder with its own `.git`) is listed from its own repository, not from the enclosing one. A nested `tsconfig.json` or `jsconfig.json` still counts when Git ignores it. A folder that Git records with different casing or Unicode normalization is listed on its own.

### Fixed

- The async callback rule leaves fixes with trailing work for manual review, so users can choose how to handle success-only work and cleanup when an await fails.
- `jwt-verify-without-algorithms` recognizes callback overloads and reports literal options that leave algorithms unset.
- `insecure-random-for-secret` follows static bracket access and local const bindings of the built-in `Math.random` while ignoring shadowed `Math` bindings.
- `http-call-without-timeout` follows Axios default timeouts more accurately, so these no longer report a limited request: helper writes to replaced `axios.defaults`, calls to empty helpers before setup, `Object.assign` through a defaults alias, hoisted handlers declared above the setup, constant handlers declared after a load-time call and uncalled functions in multi-variable declarations.
- Refreshed source baselines match JavaScript and TypeScript findings after spacing changes or removal of optional statement-ending semicolons. Literal content and statement boundaries still distinguish findings. Existing baselines keep matching their exact source text. Refresh with the original scope and settings before reformatting to record the new fingerprints.
- The `unguarded-boundary-access` fix is no longer offered when the input supplies the key or target of a write, such as `this._prefs[parsed.params[0]] = parsed.params[1]` or `delete store[req.body.params[0]]`. Optional chaining there turned the crash into a write under the key `"undefined"`.
- The fix adds optional chaining to every read of the same value in the statement in one change, so `use(req.body.params[0], req.body.params[1])` is fixed in one run and a second run changes nothing.
- Corrected the configuration documentation for `rel contracts`, which reads `loadwise.config.json` or the file named by `--loadwise-config <file>` and applies `ignore` and the rule levels in `rules` and `overrides`. Included NestJS DTOs can still inherit properties from ignored files.
- `database-error-in-response` reports generic Express error middleware only when the package or workspace declares a recognized database driver or ORM. Responses that expose errors identified as database errors still report.
- Combined scans report each uninstalled TypeScript base configuration once, even when multiple checkers encounter it.
- The `deprecated-node-api` fix for `url.parse()` now replaces the whole callee, including an inline `require('url')`. The reviewable rewrite requires an unshadowed global `URL`, a single simple HTTP(S) literal, and a read of `href`, `protocol`, `host`, `hostname` or `pathname` that keeps its value after normalization. For example, reading `host` on a URL with an explicit default port stays report-only because `new URL()` drops that port.
- Generated `duplicate-implementation` helpers follow clear camelCase filenames in the surrounding folder and preserve matching license notices from the source files.
- Finding IDs distinguish identical flagged lines in differently named JavaScript or TypeScript declarations. If a third declaration contains the same flagged line, the existing copies keep their IDs. Copies with the same declaration path still use numbered suffixes. Existing reports may carry older IDs for duplicates, so rescan before targeting those findings with `--fix --only`. Existing baseline entries still match the same source text.
- Branch and nesting fixes that leave a finding open still offer their code edits and omit the generated source comment. Removing an entire unused import leaves the next statement free of an unrelated fix comment.
- `node-event-listener-leak` no longer reports a listener registered in a `for...of` loop or an arrow-function array callback (such as `forEach`) over a fixed list of string or number literals, either inline or a file-local `const` that is only iterated. `function` callbacks, arrow callbacks that can receive the list itself, and lists that are exported, mutated, passed elsewhere or shared as script globals are still reported. So are these loops inside a request handler (unless they register on a request-scoped emitter such as `req`) or another repeated context.
- `floating-promise` no longer offers an `await` fix inside an async callback given to `.on`, `.once`, `.addListener`, `.addEventListener`, `.prependListener` or `.prependOnceListener`. The emitter ignores the callback's promise, so awaiting there still left the rejection unhandled; these findings are now left for a manual `.catch(handler)`.
- Detect focused tests through wrapped runners and bracket access, and detect effective `only: true` options on recognized runners.
- `http-call-without-timeout` no longer reports an ambient `fetch` called with a number, bigint or boolean, and `switch-not-exhaustive` counts a parameter default of an immediately invoked function when no argument can reach its parameter.
- `http-call-without-timeout` recognizes Axios default-import aliases and static bracket methods. Options such as `timeout: 0` and `signal: undefined` no longer satisfy the rule. When an existing limit can be safely replaced, the fix updates its value in place.
- `http-call-without-timeout` reads a single non-URL argument of a direct Axios call as its config, so the fix no longer appends an argument that Axios ignores. Writes to a shared options object are now read from the syntax tree, including compound, destructured, aliased, `Reflect` and later-in-loop writes, including writes by a helper imported from another project file. The fix is withheld under `satisfies` or a local `AbortSignal` and marks a body supplied through a spread for review. A self-referencing const URL no longer overflows the scan.
- Accessibility rules `a11y-img-missing-alt` and `a11y-iframe-missing-title` report JSX text attributes whose values are omitted at render time. An empty iframe title needs an alternate accessible name.
- Native scans retain reliability findings in files that register mutable uncaught-exception listeners and report Angular loops from external component templates.
- Classify query-only redirects guarded by a configured origin as contextual when the scanner can trace the guard and formatter to the same input. Keep those findings available with `--include-contextual`.
- The language server now picks up `package.json` changes when classifying a file's runtime (browser, server or CLI package), because it restarts its `perf --watch` process when a manifest changes. A standalone `loadwise perf --watch` process re-reads a changed manifest on its next refresh, such as after a source, config or policy edit; a manifest edit alone may not trigger one. Previously a dependency or `bin` change kept the old classification until the process restarted. The cached package profile now records the manifest's modification time and size and is re-read when they change; each manifest is checked once per synchronous analysis pass.
- `react-component-defined-in-component` recognizes React wrapper aliases and resolves returned JSX locals by binding. It ignores nested components referenced only from unused helpers and still detects components rendered by called helpers and callbacks.
- `angular-ngfor-missing-trackby` recognizes static computed template keys and distinguishes an actual `trackBy` binding from local names and quoted text.
- Performance rule `pool-created-per-request-or-item` resolves the driver through its binding instead of the import's spelling: a parenthesized constructor (`new (Pool)()`), a bracket member (`pg['Pool']`), a `const` alias (`const P = Pool`, `const { Pool } = pg`), `import pg = require('pg')` and CommonJS `require` bindings in scripts (`const { Pool } = require('pg')`, `const Stripe = require('stripe')`) are now reported in loops and request handlers, and a route registered with a bracket call (`router['get'](...)`) counts as a request handler. A reassignable alias or a dynamic member is still not taken for the driver.
- Performance rule `llm-call-without-max-tokens` reads the call through parentheses and bracket members (`client['chat']['completions']['create'](...)`), reads a static computed key (`['model']`) and an object literal spread in place instead of staying quiet, and reports a cap that a later spread clears (`...{ max_output_tokens: undefined }`). A local variable named `undefined` no longer counts as an unset cap.
- Performance rule `upload-without-size-limit` resolves multer and the Nest file interceptors through their imports, so aliases (`import { FileInterceptor as Upload }`), namespace members, parenthesized callees and CommonJS `require` bindings are checked. The last write of `limits` and `fileSize` decides, so a spread written before an explicit `limits` no longer hides the finding while one written after it still does, and static computed keys are read. A `limits` or `fileSize` set to `undefined`, `null`, `false` or `''` now counts as missing; `fileSize: 0` is still a limit.
- `json-stringify-in-loop` no longer reports a per-item string saved to a `const` only to be pushed or written, or serialization in a `for...of` iterable. `unbounded-promise-all` no longer reports a declared readonly tuple property of up to eight fixed elements that is mapped or passed to `Promise.all`, directly or through `const` aliases and destructuring. The tuple's length does not cover values read out of it. It covers `flatMap` output only when the callback returns an array literal of up to eight items without spreads.
- `unbounded-promise-all` follows request-derived collections through common array operations while preserving known size bounds. `json-stringify-in-loop` distinguishes repeated serialization from one-time loop setup and recognizes per-item output.
- The Claude Code plugin ships a JavaScript hook that runs directly from a Git marketplace checkout or the npm package. The hook supports both the new and previous CLI locations when looking up the project's installed Loadwise.
- `pg-query-in-loop` recognizes statically named bracket calls on PostgreSQL clients and keeps reporting loop queries when an unrelated bracket call handles ordered input.
- `react-state-mutated-in-place` keeps an alias when all conditional branches give it the same state value and a later awaited mutation can still prove the alias has not been rebound.
- The `regex-from-input` fix is marked for review, so `fix --yes` and `--fix --yes` no longer apply it unattended. Escaping the input turns a search that accepts a pattern on purpose (a wildcard or an alternation) into a literal match, and the fix note and inserted comment now say so.
- Reliability rule `child-process-without-error-listener` no longer accepts an `error` listener that is only added later or never, for example inside a function that is not called, a `spawn` event handler or a `setTimeout` callback. Listeners added in the same tick still count: immediately invoked functions, Promise executors, array iteration callbacks, `Array.from` mappers, local helpers called there or passed to one of these, and constructors and methods run there. A method counts when the call resolves to it, or names it on `this` or on its own object or class. A helper chain too deep to trace is not reported.
- Reliability rule `child-process-without-error-listener` finds `child_process` calls through `require('child_process').spawn(...)`, bracket members such as `cp['spawn']`, and `const` aliases such as `const run = cp.spawn` or `const { spawn } = cp`; a local function named `require` is not taken for Node's. Bracket uses of the child (`child['kill']()`, `spawn(...)['unref']()`) and parenthesized event names (`child.on(('close'), ...)`) are read like their plain forms, and a parenthesized or bracket `exec` callback counts as a callback.
- `react-state-mutated-in-place` sees state through type assertions and non-null assertions (`(items as number[]).push(x)`, `items!.push(x)`, `setItems(items!)`) and reads bracket calls with a literal method name, such as `items['push'](x)`. `next-server-env-in-client` recognizes a server guard wrapped the same way, such as `(typeof window as string) === 'undefined'`.

  It also follows reassigned aliases, and keeps the receiver a mutating call had before its computed keys and arguments ran. To avoid false reports, it counts a mutating array method name only for the built-in method of an array, tuple or typed array (or an untyped value), not a custom method with the same name. It also skips `??=` on an array `length` (or on a literal property that an object-literal `useState` value starts with, when the component only sets that same state back) and replaced state variables. It no longer trusts an alias or state variable after code that may not have assigned it (one arm of `if` or `?:`, a loop, `case`, `try`, callback or the right side of `&&`, `||` or `??`), even where it was reported before. It counts a mutation inside a callback toward a later setter call only for built-in synchronous callback methods such as `forEach`, `Array.from` and `String.replace` (including undeclared ones on untyped values), passed as the argument the method calls (not, say, a `thisArg`), `startTransition`, `flushSync`, `unstable_batchedUpdates`, and work the code awaits through `.then`/`.catch`/`.finally`, `Promise.all`/`allSettled` (inline, or on a `const` list in the very next statement), a promise an inline callback returns to `.then`, or an async IIFE; other callbacks (including unawaited `async` ones, generators, library helpers and array method callbacks on a literal `[]`) are no longer counted. Awaited work reaches the caller only after the wait, apart from what an `async` mapping or invocation does in straight-line statements before its first `await`; a rejection handler does not rely on success, and a deferred setter call is skipped when its state variable may be reassigned first. A name overwritten by destructuring, a loop head or a compound assignment, or a `let`/`var` alias that another function assigns, is no longer treated as the state value, and a mutation in one `case` no longer reaches another that it cannot fall through to. It and `react-effect-sets-state-every-render` also skip a redeclared `var` state setter, and a `let` or `var` setter that is reassigned, unless every reassignment is `||=` or `??=` (which keep a function) or a later statement in a block that is running the call.

- Reliability rule `error-rethrown-without-cause` no longer reports a local class or parameter that reuses a built-in error name (`class Error`, a `TypeError` parameter) or a local `window` holding `Error`, reports `new globalThis['Error'](...)`, accepts a quoted or computed `cause` key (`{ 'cause': previous }`), and no longer treats a callback parameter, nested catch or object key that reuses the caught error's name as a use of the caught error.
- Reliability rule `error-logged-without-stack` reports a catch block whose callbacks reuse the caught error's name for another value, reads `err['message']` as a message-only log, counts `process['exit'](1)`, `(process).exit(1)`, `process?.exit(1)` and an imported `process` module as ending the program, and no longer counts `exit()` on a local variable named `process`.
- Reliability rule `pool-without-connection-timeout` reads the option's value instead of its spelling: `connectionTimeoutMillis` set to `void 0`, `null` or `false` is reported like `0`, a local variable named `undefined` no longer counts as unset, an object literal spread in place (`...{ connectionTimeoutMillis: 0 }`) is searched instead of assumed to set the timeout, a parenthesized computed key is read, and a dynamic computed key (`[key]: value`) written after the option, or with no option at all, may set it, so it is no longer reported.
- Reliability rule `uncaught-exception-continues` finds the listener on `process` imported or required under another name (`import proc from 'node:process'`, `const proc = require('process')`), on bracket calls such as `process['on']('uncaughtException', ...)` and with a parenthesized event name. Handlers that end with `process['exit'](1)`, `process['exitCode'] = 1` or `(process.exitCode) = 1` are no longer reported, while `process.exitCode = void 0` now clears the exit status like `undefined`. A throw inside `promise['then'](...)` or `new (Promise)(...)` no longer counts as leaving the handler, and a local `undefined` or `Promise` is no longer taken for the global.
- The `react-async-effect-callback` and `react-effect-sets-state-every-render` rules recognize React effects called through immutable aliases, destructured CommonJS imports, and static bracket access, including aliases of members on a default React import. They also recognize effect callbacks wrapped in TypeScript syntax, and the render-loop rule recognizes wrapped setter values. Neither rule judges a script-global callback variable declared in another file, which any file can reassign.
- When a unified fix run fails and rolls back, a restored file keeps its permission bits even under a narrower process umask.
- `--fix` on `perf`, `rel`, `sec` and `a11y` writes files the way `maint --fix` and `loadwise fix` do: each write replaces the file atomically, a byte order mark is kept, and a path or link that leads out of the project's repository (or of an explicitly named file's project) is refused for that fix instead of written through. `maint --fix` now also writes atomically and refuses links that lead out of the project.
- File identity checks compare exact file ids, so two different files with large NTFS ids are no longer treated as one: `agent init` could skip adding `@AGENTS.md` to `CLAUDE.md`, and the checks that a pending report or review-history record did not change while opening could miss a swap.
- Combined checks include standalone reliability findings across the scanned directory. Workspace selectors restrict the sweep to the selected configured packages, and an explicit config keeps it near the sources that config covers.
- A workspace root with a `main`, `exports` or `bin` entry has its own JavaScript and TypeScript checked alongside its packages. Configless source discovery leaves nested-config folders to their own compiler settings and blocks fixes when that leaves the selected scan incomplete.
- The compiler engines report missing config root files and continue with the existing sources. Flow syntax skips keep their per-file details in JSON and share one note in the terminal. Other parse errors keep their own file and diagnostic, including in files with an `@flow` pragma.
- `angular-bypass-security-trust` reads bracket calls with a literal method name like dot calls: `this.sanitizer['bypassSecurityTrustHtml'](value)`.
- `frontend-storage-secret-token` and `postmessage-missing-origin-check` read bracket calls with a literal method name like dot calls: `localStorage['setItem'](...)`, `window['postMessage'](...)` and `window['addEventListener']('message', ...)`. A message handler that reads `event['data']` is checked, and one that reads `event['origin']` or `event['source']` counts as checking the sender.
- Detect static bracket access to DOM HTML sinks and trace browser input through static bracket properties and standard library calls.
- Resolve the `process` binding in `client-env-secret-exposed` and recognize static bracket reads in the browser URL sources, router readers, and string methods used by `jsx-javascript-url`. A bracket-access URL protocol comparison guards only the true branch of a direct HTTP or HTTPS equality check.
- Security scans reuse clean taint lookups during cyclic object writes, including when dependencies resolve without finding a source. Discovering a value invalidates provisional lookups so scans can still trace request data through cycles.
- `http-call-without-timeout` reads asserted options, static computed keys, and literal spreads. It recognizes ambient `fetch` declarations and looks for an effective Axios default timeout assignment.
- `switch-not-exhaustive` recognizes wrapped assignment targets and reads or writes in immediately invoked functions. The native engine now classifies plain statements the same way as the bundled engine.
- Source rules use the same classification for tests, fixtures, helpers, and end-to-end tests. This includes conventional spec directories, integration tests, Cypress files, and TypeScript declaration tests.
- Per-file rules judge a file within its owning project, so a directory above the project named `test` cannot suppress a production finding.
- Declared workspaces under `quality/testing` or `quality/environments` retain their helper role when the package is nested more deeply. Production packages outside those workspace paths keep their findings in the default report.
- Workspace declaration edits refresh test context under existing project roots. Playwright configuration and setup filenames count as test helpers.
- Reliability rule `stream-pipe-unhandled-error` skips test sources and fixtures identified by the shared path classifier.
- Reliability checks recognize assignment in ternary conditions, reversed or bracketed loop bounds, invalid `typeof` switch cases, and bracket access to `Number.NaN`. Locally shadowed `NaN` and `Number` bindings are excluded. `floating-promise` recognizes untyped asynchronous `forEach` calls as diagnostic-only when array behavior is uncertain.
- Skip copied bundles and compiled or vendored folders when checking for swallowed errors.
- Recognize a declared undefined result after a function-tail catch in swallowed-error.
- Reliability rule `switch-not-exhaustive` follows immediately invoked functions more closely: a read that an earlier return can skip no longer counts, an async one counts what it runs before suspending (and all of it when awaited), and one that assigns the variable on every `if` path counts as assigning it.
- Rules that follow executed code, such as the Axios default timeout check, no longer treat what an unawaited async immediately invoked function does after `await` as having happened before the next statement.
- `switch-not-exhaustive` no longer treats the arguments of an optional call as always evaluated, and reports a read that runs before the later assignment that used to hide it.
- Code in an `else` branch of an unawaited async immediately invoked function is no longer skipped because the `then` branch awaits.
- Reliability rule `throw-non-error` distinguishes the global `undefined` from a local binding of the same name when checking `throw undefined`.
- Improve TLS option analysis for ordered object spreads and caller-controlled settings, and recognize global code evaluators by their bindings.
- Security rule `tls-verification-disabled` no longer reports a setting in a spread object literal that the enclosing object replaces with a known boolean or no value (a computed key only with true or no value), such as `{ ...{ rejectUnauthorized: false }, rejectUnauthorized: true }`.
- Unified fixes preserve UTF-8 byte order marks and retry an overlapping edit only when it still applies where it was or its original code can be located after the earlier edits. Type checks account for changes staged in earlier passes.
- The `unused-local-variable` fix now needs review before it removes a declaration with a type annotation and a non-literal initializer, such as `const check: Expected = value;` in a type test. The annotation can be a compile-time assignability check, so `fix --yes` no longer deletes it silently. Annotated literals and declarations without an annotation are removed as before.
- `vm-sandbox-escape` recognizes VM module aliases and static bracket access, avoids findings on precompiled `Script` instance calls and calls immediately following a direct replacement of a mutable VM member in the same block, and marks dynamic code whose source cannot be traced for contextual review.

### Security

- `angular-ngfor-missing-trackby` reads a component's `templateUrl` only when the file stays inside the component's Git repository, or inside its project for a standalone scan outside Git. The boundary also applies after resolving symlinks and junctions.
- Text reports, combined check diagnostics, API contract warnings, `--fix` diffs and `fix --handoff` display terminal control characters from scanned files as placeholders (U+FFFD). Newlines, tabs and line-ending carriage returns are preserved. Findings and fix details retain their original text in JSON, SARIF and saved reports.

## [0.6.1] - 2026-11-28

### Changed

- The npm description, keywords and README now cover the React, Next.js, Vue and Angular rules alongside the backend and database checks. The README is shorter: each checker has a summary, its commands and its rule index, with details on each rule's page under `docs/rules/`. No checker behaviour changed.

## [0.6.0] - 2026-11-28

### Added

- **Language server** (`loadwise lsp --stdio`) for any editor with a Language Server Protocol client, such as Neovim, Helix, Zed, Sublime Text, Emacs and VS Code or VSCodium through a generic client; the README has setup snippets. It does everything the VS Code extension did: diagnostics linked to the rule documentation, hovers with the recommendation and the before and after code, **Apply fix**, **Dismiss** and `source.fixAll.loadwise` code actions, code lenses, rescans after saves and watched-file changes through the incremental `perf --watch` process, multi-root workspaces, and the `enabled`, `project`, `cli`, `severity` and `codeLens` settings.
- **Security findings in the editor**: the language server also runs `loadwise sec` (and `sec polyglot` when the folder has Python, Go, Java, C# or Rust), alongside performance, reliability, maintainability and accessibility.
- Dismissed findings are saved in `.loadwise/dismissed.json` at the workspace folder root, so they can be shared through version control; `loadwise.showDismissed` and `loadwise.restoreDismissed` bring them back.
- `react-component-defined-in-component` flags a component declared inside another component and rendered as an element. It is a new component type on every render, so React remounts its subtree and loses its state and DOM.
- `angular-ngfor-missing-trackby` flags an `*ngFor` with no `trackBy` in an inline `template` or a `templateUrl` HTML file, since a list replaced with new objects recreates every item's DOM. `@for` blocks already require `track` and are not checked.
- Reliability rules: `child-process-without-error-listener` (a spawned child process with no `error` listener crashes the parent when the spawn fails), `error-rethrown-without-cause`, `throw-non-error` and `error-logged-without-stack`.
- Performance rule `llm-call-without-max-tokens` reports OpenAI chat completions and responses calls that set no output token limit.
- `pool-created-per-request-or-item` now also covers `S3Client`, `OpenAI`, `Anthropic` and `Stripe` clients created per request or loop item.
- Reliability rules for React and Next.js bugs that break an app at runtime: `react-effect-sets-state-every-render`, `react-async-effect-callback`, `react-state-mutated-in-place`, `react-list-missing-key` and `next-server-env-in-client`. None has an automatic fix.
- Security rule `client-env-secret-exposed`: a secret-named environment variable read with a browser-exposed prefix (`NEXT_PUBLIC_`, `REACT_APP_`, `EXPO_PUBLIC_` with dot access, `import.meta.env.VITE_`, or `PUBLIC_` in Astro projects, SvelteKit `$env/static/public` and `$env/dynamic/public`) is inlined into the client bundle. Publishable, anon and public keys, site keys, DSNs and client ids stay clean. No fix: renaming the variable needs a human.
- Security rule `jsx-javascript-url`: a URL search parameter (`URLSearchParams`, `useSearchParams` from `next/navigation` or React Router, `useRouter().query` from `next/router`), location hash, form field or `postMessage` payload that starts a JSX `href`, `action`, `formAction` or iframe `src` lets a `javascript:` URL run script. It targets React 18 and older and Preact, read from the nearest `package.json` that declares them; React 19 sanitizes these URLs itself, and an unreadable version keeps the rule silent.
- Security rule `next-image-any-remote-host`: `hostname: '**'` in Next.js `images.remotePatterns` turns the image optimizer into an open proxy.
- `switch-not-exhaustive` reports a `switch` over a union of literals or an enum that misses members and has no `default`, when the function then returns nothing or a variable declared without a value is read afterwards.
- `pool-without-connection-timeout` reports a `pg` `Pool` or `Client` created without `connectionTimeoutMillis`, whose default waits for a connection forever.
- `uncaught-exception-continues` reports a `process.on('uncaughtException')` handler that neither exits, rethrows, sets `process.exitCode` nor starts a shutdown.
- Maintainability rules: `focused-test-committed` (`.only`, `fit` and `fdescribe` in test files), `ts-suppression-without-reason` (`@ts-ignore`, `@ts-expect-error` and `@ts-nocheck` with no explanation), `double-type-assertion` (`as unknown as T` and `as any as T`) and `tsconfig-strict-disabled` (`"strict": false`, or `strictNullChecks` or `noImplicitAny` turned off without `strict`).
- `regex-catastrophic-backtracking` now finds polynomial backtracking between a repeat at the edge of a group or loop and a neighbouring repeat over the same characters, such as the trailing `\s*` of `(?:\w+\(\)\s*)+` followed by `\s*$`, or `^\s*` followed by an optional `(?:\w*\s*=>)?`.
- `regex-catastrophic-backtracking` no longer treats a fixed-length cut such as `text.slice(0, 254)` as safe for a pattern that backtracks exponentially; the cut still silences polynomial patterns, where a short input keeps the work small.
- `regex-catastrophic-backtracking` now finds a loop whose body can match one character overlapping the next repeat, such as `^(?:a\s*)+\w+$`, and a failing end inside a group, such as `^a*(?:a+$)`. A repeat under `{0}` no longer counts, and `substring(start, 254)` with a non-literal start no longer counts as a length cap.

### Changed

- Pull requests now add a changelog fragment under `changes/` instead of editing `CHANGELOG.md`; `npm run changelog` folds the fragments into `[Unreleased]` at release time.
- Rule documentation moved from the README tables to one page per rule under `docs/rules/`. `README.md` keeps a generated rule index (`npm run docs:rules`) whose rows link to the pages and keep the `README.md#rule-id` anchors.
- The `mongoose-hydrate-for-to-object` fix, which appends `.lean()`, now requires review: `--yes` no longer applies it without asking, because a lean result skips schema defaults, getters and virtuals.
- SARIF `helpUri` and the language server's rule links now open the rule's own page under `docs/rules/` instead of a README anchor. Links in older SARIF reports still land on the matching row of the README rule index.
- Rule registries (rule ids, impact levels, descriptions, fix examples and the config schema enum) are sorted by rule id, and a test keeps them sorted, so pull requests that add a rule no longer conflict on the end of the same lists.

### Removed

- **Breaking:** `loadwise perf editor init` and `loadwise perf editor watch`, with the generated `.vscode/tasks.json` watcher task and its problem matcher. Anyone using `perf editor` should delete that task and run `loadwise lsp` from their editor instead; `loadwise perf editor` now exits with a message saying so.
- The unpublished VS Code extension under `editor/` and its VSIX packager; the language server replaces it. Its shared modules moved to `lib/editor/`.

### Fixed

- A monorepo package without a `tsconfig.json` or `jsconfig.json` is now checked by the performance, reliability and security checkers with the standalone defaults (ES2022, NodeNext), instead of being skipped with a note. A monorepo made only of such packages is checked too, `--workspace` can select them, and `loadwise fix` no longer refuses to run because of them.
- A package without a config that mixes JavaScript and TypeScript is now checked the same way, instead of skipping the performance, reliability and security checkers. A package whose TypeScript sits under a sub-folder's own `tsconfig.json` is still skipped with a note.
- The injection checks now see request data that reaches a sink through a spread argument, an aliased `eval` or `Function`, shell options held in a variable or spread, a filter or pipeline built in a local variable, a request object spread into a nested filter, `where(path, value)`, a nonliteral `$or` branch, a `string | RegExp` value, bracket notation (`['$regex']`, `text['search']`) and `||=`, `??=` or `&&=`.
- SQL checks no longer treat a project's own `map` or `fill` method, an array changed after its declaration, or a `this['field']` write as fixed text.
- Taint now follows a request object passed to a helper, fields after an object spread, later reassignments of a mutable object, renamed imports, the array argument of a `map` callback, `+=` on a URL and adjacent literal URL pieces; a shadowed `Number`, `parseInt` or `ParseIntPipe` and a negated character class no longer count as sanitizers, and an allowlist check must test the guarded value itself.
- A ReDoS check no longer flags fixed alternatives such as `(?:ab|ac)+`, and a huge literal `slice` end no longer counts as a length cap.
- The performance and security checks no longer skip a project's JavaScript when its `tsconfig.json` does not set `allowJs`. Loadwise now checks those files with the standalone defaults (ES2022, NodeNext) instead of only naming them in a note, so a JavaScript-heavy project no longer reports 0 findings. A `jsconfig.json` beside the `tsconfig.json`, or `"allowJs": true`, still checks them with the project's own settings.
- Injection checks now follow fields written after an object literal (`options.shell = true`, `filter.$where = ...`, `record.name = ...`), `pipeline.push(...)` stages, chained `eval` and options aliases, deeply spread shell options, a local `$or` branch, a spread in a `where` condition and a compound assignment used as the sink argument. A later `shell: false` spread, an argument that a literal spread places after the evaluated one, a reordered constant array and a computed write beside a `#private` field no longer produce findings.
- The pre-commit hook no longer fails with "The command line is too long" on Windows when a commit stages hundreds of files; it now formats and lints them in batches.

## [0.5.1] - 2026-11-27

### Changed

- The GitHub Action's display name is now `Loadwise Check`, for its GitHub Marketplace listing. Workflows keep using `IbrahimHafez1/loadwise@v0`.

### Fixed

- `a11y-clickable-non-interactive` no longer slows to seconds on a template event handler with a long run of whitespace; the patterns that accept propagation-only and empty handlers now run in linear time.
- Stopping `loadwise perf --watch` (or any checker re-spawned with a larger heap) with SIGTERM, SIGINT or SIGHUP now also stops the re-spawned process instead of leaving it running.
- `loadwise --fix` now points to `loadwise fix --yes` and `loadwise fix --all` instead of printing a raw argument-parser error.
- `loadwise fix` in a folder without a `tsconfig.json` or `jsconfig.json` now says so and asks to run it from the project folder or add one, instead of "The Performance scan did not complete".

## [0.5.0] - 2026-11-27

Initial public open-source release of `loadwise` under the Apache-2.0 license.

### Added

- **Five checkers** (`loadwise check`, `loadwise perf`, `loadwise rel`, `loadwise maint`, `loadwise sec`, `loadwise a11y`) covering JS/TS source, SQL migrations, OpenAPI contracts, PostgreSQL/MongoDB query plans, OTLP traces, Dockerfiles, Compose files, and dependency advisories.
- **Native TypeScript 7 (`tsgo`) & TypeScript 6 compiler support** via `lib/performance/engine/compiler.ts`, plus `libpg-query` SQL parsing and `@ast-grep/cli` polyglot checks (`loadwise perf polyglot`, `loadwise sec polyglot`).
- **Execution-context classifier & Taint 2.0** for sharper signal across request handlers, background jobs, CLI tools, and tests, alongside 12 new JS/TS rules and per-rule `options` in `loadwise.config.json`.
- **Autofix v2** (`loadwise fix`) with 24+ new autofixers, import coalescing, Layer-2 TypeScript typecheck verification (`--verify-types`), convergence loop, `--dry-run`, and `--rule` filtering.
- **Tooling & CI integrations:** SARIF 2.1.0 and GitHub workflow annotations (`action.yml`), VS Code task watcher (`loadwise perf editor init`), local MCP server (`loadwise agent mcp`), and Claude Code plugin.
- **Reliability checker** (`loadwise rel`, `rel` in `--only`, `--skip` and `"checkers"`): code that fails at runtime or under concurrency. `loadwise check` type-checks the project once for performance, reliability and security, and prints a `reliability` report between performance and maintainability (also in `--json`, SARIF and GitHub annotations).
- **Accessibility checker** (`loadwise a11y`, `a11y` in `--only`, `--skip` and `"checkers"`): reads JSX from the shared TypeScript pass and HTML files, Vue and Svelte components and Angular templates beside it. Rules: `a11y-img-missing-alt`, `a11y-button-missing-type` (fix marked for review), `a11y-clickable-non-interactive`, `a11y-invalid-aria`, `a11y-missing-form-label`, `a11y-html-missing-lang`, `a11y-iframe-missing-title`, `a11y-positive-tabindex` and `a11y-viewport-zoom-disabled`. `check` skips it with a note in projects without frontend sources.
- Reliability rules: `unguarded-boundary-access` (fix adds optional chaining, marked for review), `assignment-in-condition`, `nan-comparison` and `invalid-typeof-comparison` (both only in JavaScript the compiler does not check), `unreachable-code` (only when `allowUnreachableCode` is not `false`), `loop-index-past-length`, and the resource leaks `file-handle-not-closed`, `query-runner-not-released`, `browser-not-closed` (try/finally fixes marked for review) and `interval-not-cleared`.
- Reliability polyglot rules (`loadwise rel polyglot`): `python-bare-except`, `python-swallowed-exception`, `go-error-discarded`, `go-defer-before-error-check`, `java-resource-without-try`, `csharp-disposable-without-using` and `rust-unwrap-in-production`.
- Maintainability rules: `unused-import` and `unused-local-variable` (skipped when `noUnusedLocals` is on, since the compiler reports them; names starting with `_` are ignored), `stray-console` (server code only; converts to an existing logger, marked for review) and `deprecated-node-api` (`new Buffer()`, `url.parse()`, `fs.exists()`).

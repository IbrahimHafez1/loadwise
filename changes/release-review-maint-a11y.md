---
section: Fixed
---

- `a11y-button-missing-name` no longer reports a button whose text a directive or library attribute can render: PrimeNG `label`, ngx-translate `translate`, custom Vue directives such as `v-t`, Svelte actions, Thymeleaf `th:text`, AngularJS `ng-bind`, Knockout `data-bind`, `data-i18n*` and `data-l10n-id`.
- Jinja child templates that use `{% extends %}`, and `{% trans %}` blocks, are read instead of being skipped, so they no longer make `loadwise a11y` or `loadwise check` exit 2 or block `--fix` and `--write-baseline`.
- `a11y-html-invalid-lang` no longer reports build-time placeholders such as `%lang%`, `%VITE_APP_LANG%` and `__LANG__`, or template expressions such as `${locale}`.
- A bare JSX `aria-hidden` counts as `aria-hidden="true"`, so `a11y-svg-image-missing-name` stays quiet on a hidden SVG and `a11y-aria-hidden-focus` sees the hidden subtree.
- `a11y-placeholder-link-action` treats UI-Router `uiSref`/`ui-sref` and ng-bootstrap `ngbNavLink` as link destinations.
- The polyglot `long-parameter-list` check skips test files and decorated Python functions, and does not count annotated Java parameters, C# parameters with attributes, FastAPI `Depends(...)` parameters or Python keyword-only parameters.
- The `tsconfig-strict-disabled` preview, which typechecks the project twice, is built only when a fix is requested with `loadwise maint --fix` or `loadwise fix`, not on every scan. A `tsconfig.json` deleted after the scan now gives no preview instead of an error.
- Unused names from one single-line `export { … }` list share one edit when several of them are selected, so `loadwise maint --fix --only` and `loadwise fix --id` apply them together instead of failing all but the first. Selecting one name still removes only that name. Interactive `loadwise maint --fix` keeps one edit per name, so declining a name's prompt keeps it in the list.
- `a11y-svg-image-missing-name` accepts a nonblank `title` attribute as a name, as axe-core does.
- A tool-config glob such as `src/app/[locale]/**/*.spec.ts` also matches a real `[locale]` folder, so its files are entry points.
- `focused-test-committed` no longer builds a type checker for `.only` on an unknown receiver in a file that never names vitest or mocha.

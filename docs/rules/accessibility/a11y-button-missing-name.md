---
id: a11y-button-missing-name
title: a11y-button-missing-name
description: "A native button has no accessible name."
checker: accessibility
group: "Rules"
impact: high
fixable: manual
---

## What it flags

A native button has no direct text and all its literal child elements are hidden. A button with an explicit name or a potentially naming component remains quiet.

A button also stays quiet when a directive or library attribute can render its text at runtime: PrimeNG `label`, ngx-translate `translate` or `[translate]` with a key, custom Vue directives such as `v-t`, Svelte actions, Thymeleaf `th:text` and `th:utext`, AngularJS `ng-bind`, Knockout `data-bind`, `data-i18n*` and `data-l10n-id`. The native `translate="yes"` and `translate="no"` supply no text.

The rule skips buttons hidden by inline styles, in statically inert subtrees or initially closed dialogs and popovers, and outside the first summary of collapsed details. In JSX, it also skips a button template passed to a Base UI style `render` prop, because the component fills it with its own children and label: `render={<button />}`, `{ render: <button /> }` in an object such as story args, or a local function called as `render={owner()}` that returns the button. The prop is recognized by the name `render` and the function by its name in the same file. Astro buttons are outside this check because the Astro parser does not establish whether they have direct text, including text supplied by `set:text`.

## How to review or fix

Give the button visible text or an accessible label that describes what it does.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "a11y-button-missing-name": "off" }
}
```

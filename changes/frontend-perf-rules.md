---
section: Added
---

- `frontend-render-blocking-script` reports a JSX `<script src>` inside `<head>`, `next/head` or the `next/document` `Head` that has no `async`, `defer` or `type="module"`, which blocks parsing and first paint on every page load. Scripts with a computed `async` or `defer`, such as `async={isProd}`, are left alone.
- `react-unthrottled-input-fetch` reports an `onChange` or `onInput` handler on a text field that calls `fetch()` itself, sending one request per keystroke.
- `angular-template-method-call` reports a component method or getter that loops over a collection and is bound in the component's template, so the loop reruns on every change detection pass. It ignores object-literal keys such as `{ active: isOn }` in a binding and marks findings contextual only under `ChangeDetectionStrategy.OnPush`.
- `vue-v-if-with-v-for` reports a `v-if` that reads the loop variable on the same element as `v-for` in a `.vue` template.
- `next-server-fetch-waterfall` also checks App Router layouts and Pages Router `getServerSideProps` and `getStaticProps`.

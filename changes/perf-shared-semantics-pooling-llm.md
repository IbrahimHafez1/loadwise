---
section: Fixed
---

- Performance rule `pool-created-per-request-or-item` resolves the driver through its binding instead of the import's spelling: a parenthesized constructor (`new (Pool)()`), a bracket member (`pg['Pool']`), a `const` alias (`const P = Pool`, `const { Pool } = pg`), `import pg = require('pg')` and CommonJS `require` bindings in scripts (`const { Pool } = require('pg')`, `const Stripe = require('stripe')`) are now reported in loops and request handlers, and a route registered with a bracket call (`router['get'](...)`) counts as a request handler. A reassignable alias or a dynamic member is still not taken for the driver.
- Performance rule `llm-call-without-max-tokens` reads the call through parentheses and bracket members (`client['chat']['completions']['create'](...)`), reads a static computed key (`['model']`) and an object literal spread in place instead of staying quiet, and reports a cap that a later spread clears (`...{ max_output_tokens: undefined }`). A local variable named `undefined` no longer counts as an unset cap.

---
section: Fixed
---

Security taint rules now treat Koa middleware exported from route modules, such as `export const show = async (ctx) => { ... }`, as request handlers when the body uses the context the way only Koa does (`ctx.request`, `ctx.body =`, `ctx.status =`, `ctx.redirect()`, `ctx.throw()`), so `ctx.request.body`, `ctx.params`, `ctx.query`, `ctx.cookies.get()` and `ctx.get()` reach command, SQL, path, SSRF and redirect sinks. `ctx.request.rawBody` and `ctx.request.search` are also request data.

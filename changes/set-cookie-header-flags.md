---
section: Changed
---

`cookie-missing-security-flags` also checks hand-built `Set-Cookie` headers (`res.setHeader`, `res.set`, `res.header`, `res.append`, `ctx.set`, `res.writeHead`) whose cookie name and attributes are literal text, and `cookie.stringifySetCookie({ name, value, ... })`, with the same rules as `res.cookie`: a missing `HttpOnly` is reported by default, a missing `Secure` or `SameSite` is contextual.

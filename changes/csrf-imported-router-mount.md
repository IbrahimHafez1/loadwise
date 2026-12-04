---
section: Fixed
---

- Report proven cookie credential use on Express routers when a parent application installs cookie middleware before mounting the router.
- Follow a router returned by a locally imported provider factory when its parent mount and cookie middleware cover every possible provider path.
- Keep those routes contextual when project middleware, such as `app.use(requireSameOrigin)`, is mounted on the app or router before them, since it may be a hand-written CSRF check.

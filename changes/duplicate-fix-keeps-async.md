---
section: Fixed
---

The duplicate-implementation fix keeps `async` on the shared function it creates from identical private async methods, so a body that awaits no longer fails the type-check guard.

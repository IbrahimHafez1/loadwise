---
section: Fixed
---

`node-event-listener-leak` no longer reports `this.on(...)` or `this.addListener(...)` inside a class that has no base class and defines that method itself, because the call goes to the class's own registry rather than an event emitter. Classes that extend an emitter or inherit the method are still reported.

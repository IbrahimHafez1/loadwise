---
section: Fixed
---

Taint tracing of a class field set in the constructor now survives a `this.method = this.method.bind(this)` rebinding, which previously counted as passing `this` to a call and left the field untraced.

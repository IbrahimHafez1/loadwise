---
section: Fixed
---

The `react-async-effect-callback` and `react-effect-sets-state-every-render` rules recognize React effects called through immutable aliases, destructured CommonJS imports, and static bracket access, including aliases of members on a default React import. They also recognize effect callbacks wrapped in TypeScript syntax, and the render-loop rule recognizes wrapped setter values.

---
section: Fixed
---

`react-state-mutated-in-place` sees state through type assertions and non-null assertions (`(items as number[]).push(x)`, `items!.push(x)`, `setItems(items!)`) and reads bracket calls with a literal method name, such as `items['push'](x)`. `next-server-env-in-client` recognizes a server guard wrapped the same way, such as `(typeof window as string) === 'undefined'`.

It also keeps the receiver a mutating call had before its computed keys and arguments ran, and no longer applies an alias assigned in a `break` or `continue` branch to later code. To avoid false reports, it now skips array method names on non-array values, `??=` on an array `length`, replaced state variables, mutations inside callbacks not known to run immediately, `for` increments before the first pass of the body, and an alias set on only one branch when it is used under a later condition. It and `react-effect-sets-state-every-render` also skip a `let` or `var` state setter that is reassigned or redeclared.

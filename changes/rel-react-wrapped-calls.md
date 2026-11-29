---
section: Fixed
---

`react-state-mutated-in-place` sees state through type assertions and non-null assertions (`(items as number[]).push(x)`, `items!.push(x)`, `setItems(items!)`) and reads bracket calls with a literal method name, such as `items['push'](x)`. `next-server-env-in-client` recognizes a server guard wrapped the same way, such as `(typeof window as string) === 'undefined'`.

It also keeps the receiver a mutating call had before its arguments ran, and no longer applies an alias assigned in a `break` or `continue` branch to later code.

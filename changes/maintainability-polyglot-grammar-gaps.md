---
section: Fixed
---

Maintainability scans no longer skip as unparsable Go files that pass an expression to `new` (Go 1.26 `new(expr)`, such as `new("dev")` or `new(time.Now())`), Kotlin files with annotated function types such as `@Composable () -> Unit`, or C files and headers with GNU `__typeof__(&name)`. The bundled parsers do not accept these yet. Loadwise now retries the file with a same-length stand-in for each construct and reports on the original text. A type-only argument such as `new([]byte)` is left as it is, so a composite literal such as `new([]string{"a"})` still marks its file as unparsable.

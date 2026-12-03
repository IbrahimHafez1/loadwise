---
section: Fixed
---

`path-traversal` follows a same-file helper that returns `null` for any path outside the base directory. A file call whose path comes from that helper is no longer reported when every non-nullish return is contained and the caller checks the result first. A helper with an unguarded return, or a caller that uses the result without the check, is still reported. The containment match also accepts a separator-terminated prefix held in a const (`base.endsWith(sep) ? base : \`${base}${sep}\``).

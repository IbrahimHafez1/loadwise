---
section: Fixed
---

Keep following an already escaped backslash through a map callback that returns its element with only backslash-keeping edits (a `slice(0, k) + slice(k)` split, trimming, or replacements that cannot match a backslash) and past conditional rewrites of the same kind, so a serializer that escapes backslashes first no longer receives an `escape-replace-incomplete` finding for its later delimiter pass.

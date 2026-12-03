---
section: Fixed
---

Stop reporting `escape-replace-incomplete` for a quote replacement returned from an inline or constant JSON.stringify replacer (arrow or function, including conditional returns), since the final JSON encoder escapes backslashes. A replacer that is also called directly or exported still reports.

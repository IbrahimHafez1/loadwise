---
section: Fixed
---

- Reliability rule `switch-not-exhaustive` follows immediately invoked functions more closely: a read that an earlier return can skip no longer counts, an async one counts what it runs before suspending (and all of it when awaited), and one that assigns the variable on every `if` path counts as assigning it.
- Rules that follow executed code, such as the Axios default timeout check, no longer treat what an unawaited async immediately invoked function does after `await` as having happened before the next statement.

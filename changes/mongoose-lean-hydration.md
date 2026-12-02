---
section: Fixed
---

Avoid recommending `.lean()` on returned or serialized Mongoose documents when instance methods (such as `validate()` or custom methods) or schema virtuals are used.

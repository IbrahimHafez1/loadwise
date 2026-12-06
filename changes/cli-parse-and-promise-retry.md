---
section: Fixed
---

- File reads in exported CLI helpers now flag malformed JSON as a caller-contract review.
- Child process rule descriptions distinguish an unhandled spawn/fork error from an exec/execFile caller missing the error or waiting indefinitely for exit.

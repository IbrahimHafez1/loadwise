---
section: Fixed
---

Require `autoClose: true` (or returning the stream) before treating `FileHandle.readableWebStream()` as a handoff in `file-handle-not-closed`, and respect `autoClose: false` on `createReadStream`/`createWriteStream`.

---
section: Fixed
---

Honor `upload-without-size-limit.maxBytes` from configuration when generating the `MAX_UPLOAD_FILE_SIZE_BYTES` constant in `uploadLimitFix`, falling back to `10 * 1024 * 1024` when omitted.

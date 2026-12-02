---
section: Fixed
---

Record `.vue` files whose `<template>` uses an unsupported preprocessor (such as `lang="pug"`) as skipped coverage in `scanMarkupFiles` instead of counting them as analyzed, while keeping script-only SFCs unskipped.

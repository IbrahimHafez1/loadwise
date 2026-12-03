# Apple Silicon timing in full CI

Keep the standalone ARM64 VSIX job. In four comparable successful main runs, it finished before the last test job. A replay that appended its work to either Mac shard saved no time and added up to 50 seconds. Separate jobs also let a maintainer retry a test shard without repackaging successful targets.

The measured workflow runs a regular suite shard and a native-engine shard on each of two Apple Silicon runners. The ARM64 VSIX uses a third runner. [Main workflow](https://github.com/IbrahimHafez1/loadwise/blob/05fb49d4bbf0ca0a6c337ab09bca0a2a27c22210/.github/workflows/check.yml) · [Editor package workflow](https://github.com/IbrahimHafez1/loadwise/blob/05fb49d4bbf0ca0a6c337ab09bca0a2a27c22210/.github/workflows/editor-package.yml) · [Investigation #189](https://github.com/IbrahimHafez1/loadwise/issues/189)

| Successful main run                                                               | Dispatch to `CI passed` | Longest ARM wait | Last job before gate | Replay change on shard 1 / shard 2 |
| --------------------------------------------------------------------------------- | ----------------------: | ---------------: | -------------------- | ---------------------------------: |
| [46868640351](https://github.com/IbrahimHafez1/loadwise/actions/runs/46868640351) |                  16m45s |               6s | macOS shard 1        |                          +50s / 0s |
| [46878311192](https://github.com/IbrahimHafez1/loadwise/actions/runs/46878311192) |                  19m31s |           10m08s | macOS shard 2        |                          0s / +39s |
| [46896392108](https://github.com/IbrahimHafez1/loadwise/actions/runs/46896392108) |                1h05m05s |           14m08s | Ubuntu shard 2       |                            0s / 0s |
| [46771043514](https://github.com/IbrahimHafez1/loadwise/actions/runs/46771043514) |                1h58m40s |           24m01s | Ubuntu shard 2       |                            0s / 0s |

Full wall time was 42m18s at the median and 1h58m40s in the slowest run. Median ARM64 VSIX timing was 10m11s from dispatch to eligibility, 12m08s from eligibility to runner start, and 59s on the runner. Job eligibility is the later of job creation and lint completion when lint is a dependency. Queue time uses the Actions job start timestamp only when the API records a runner or a started step.

The December 2, 2026 snapshot covered the latest 12 completed main runs, the latest 12 successful main runs, and three issue references. The 12 latest completions were cancelled before any jobs appeared. Of the successful runs, six used the earlier parallel-main policy, two succeeded on retry, and the four above succeeded on their first attempt under serialized main. Only one of these four had all ARM queues below two minutes, and all four predate the latest package-smoke scoping change.

Five Mac test shards were cancelled after roughly 15 minutes without a runner. These failed-job retries kept all six successful VSIX jobs:

| Retry                                                                                                   | Shard 1 queue / execution | Shard 2 queue / execution | Original dispatch to gate |
| ------------------------------------------------------------------------------------------------------- | ------------------------: | ------------------------: | ------------------------: |
| [Release PR 46512513030](https://github.com/IbrahimHafez1/loadwise/actions/runs/46512513030/attempts/2) |               4s / 19m53s |               7s / 16m20s |                    35m48s |
| [Main 46864455628](https://github.com/IbrahimHafez1/loadwise/actions/runs/46864455628/attempts/2)       |                3s / 4m54s |               4s / 13m50s |                    30m05s |
| [Main 46747322580](https://github.com/IbrahimHafez1/loadwise/actions/runs/46747322580/attempts/2)       |            5m04s / 10m00s |  Inherited from attempt 1 |                    37m44s |

In the current layout, **Re-run failed jobs** retries the failed test shard or the failed package job and reevaluates the gate. Run 46896392108 verified both regular and native Mac shards, the ARM64 VSIX smoke and upload, and the presence of all six downloadable artifacts. [Run artifacts](https://github.com/IbrahimHafez1/loadwise/actions/runs/46896392108#artifacts)

The replay uses attempt-specific Actions job records. It replaces the standalone ARM64 completion with the selected shard's completion plus the observed package time from editor dependency install through upload and job teardown. All other timestamps stay fixed. The replay cannot measure how removing a runner request would change scheduling. Any future comparison should use the same source commit across several low-demand and busy runs, verify both Mac suites and all six VSIX assets, and test independent suite and packaging failures with the existing CI gate and release workflow preserved.

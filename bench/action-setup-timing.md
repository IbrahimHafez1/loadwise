# GitHub Action setup timing

The **composite action setup timing** workflow is [manual](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow). Once it is on the default branch, a maintainer can select the ref in the Actions tab. The run queues two jobs one at a time. Both check out the run's exact commit and scan the same small TypeScript fixture with the public composite Action.

Use both successful jobs. In each **Measure public composite action** log, record:

- `Loadwise runtime setup took …s.` This includes file staging, the locked production dependency install and the TypeScript compile from a source checkout.
- `Loadwise scan took …s.` This covers the scan through the Action runner. Checkout, Node provisioning, queue time and runtime cleanup are outside both counters.

Record the run link, commit, job order, runner image and Node version with the two timing pairs. These are separate fresh hosted jobs with no cache shared by the workflow. They establish cold setup variation and a scan baseline. A warm-cache comparison needs a separate measured change.

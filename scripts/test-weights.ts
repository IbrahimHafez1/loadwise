// Relative cost of the slowest suites, keyed by path under dist/test without `.test.js`. `--ci-shard` spreads these
// across shards first (longest first, onto the lightest shard); every other suite is hashed, which evens out well
// because those suites are small. Weights are the summed test durations in seconds from one full local run, so only
// the ratios matter. Refresh the list when a suite becomes slow enough to unbalance the shards; a missing or stale
// entry only costs balance, never coverage.
export const slowSuiteWeights: Readonly<Record<string, number>> = {
  'shared/check': 332,
  'shared/analysis/scan-cache': 277,
  'editor/language-server': 274,
  'performance/contracts-cli': 252,
  'shared/fix': 244,
  'performance/cli': 232,
  'shared/completion': 208,
  'shared/github-action': 189,
  'performance/engine/native': 178,
  'shared/config': 178,
  'shared/fix-verification-performance': 174,
  'shared/fix/fix-history': 162,
  'shared/fix-scope': 149,
  'security/cli': 143,
  'security/native-parity': 142,
  'performance/tooling-fs-context': 139,
  'shared/check-watch': 138,
  'performance/engine/native-removed-options': 135,
  'shared/fix-selection': 127,
  'shared/workspaces': 122,
  'accessibility/cli': 120,
  'performance/agent-mode': 115,
  'shared/check-online': 115,
  'maintainability/cli/site-fix': 110,
  'performance/polyglot': 102,
  'security/files-scope': 100,
  'reliability/cli': 100,
  'shared/reporting/baseline': 96,
  'shared/corpus-coverage-c5': 92,
  'performance/frontend/review-previews': 92,
};

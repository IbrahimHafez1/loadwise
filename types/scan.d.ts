export type ScanChecker =
  | 'performance'
  | 'reliability'
  | 'maintainability'
  | 'security'
  | 'accessibility'
  | 'perf'
  | 'rel'
  | 'maint'
  | 'sec'
  | 'a11y';

export interface ScanOptions {
  directory?: string;
  checkers?: readonly ScanChecker[];
  config?: string;
  workspace?: readonly string[];
  staged?: boolean;
  uncommitted?: boolean;
  changedSince?: string;
}

export interface ScanFinding {
  ruleId: string;
  message: string;
  id?: string;
  file?: string;
  line?: number;
  column?: number;
  [detail: string]: unknown;
}

export interface CheckerResult {
  findings: ScanFinding[];
  skippedFiles?: readonly { file: string; reason: string }[] | number;
  [detail: string]: unknown;
}

export interface ScanReport {
  performance?: CheckerResult | null;
  reliability?: CheckerResult | null;
  maintainability?: CheckerResult | null;
  security?: CheckerResult | null;
  accessibility?: CheckerResult | null;
  _coverage?: Record<string, { status: 'not-applicable'; reason: string } | { status: 'incomplete'; exitCode: number }>;
}

export type ScanResult =
  | { status: 'complete'; exitCode: 0 | 1; report: ScanReport; notes: string }
  | { status: 'incomplete'; exitCode: 0 | 1 | 2; report: ScanReport | null; notes: string }
  | { status: 'invalid-input'; exitCode: 2; notes: string };

export function scan(options?: ScanOptions): Promise<ScanResult>;

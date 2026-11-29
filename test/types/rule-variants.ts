export type TransformId = 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'T6' | 'T7';

export interface VariantFinding {
  ruleId: string;
  line?: number;
}

/** Runs the rule on one source text and returns its findings; the harness keeps those of `rule`. */
export type VariantRunner = (source: string) => readonly VariantFinding[];

export interface RuleVariantSpec {
  rule: string;
  run: VariantRunner;
  /** Decides how fixtures parse (`.tsx` for JSX); the runner chooses where the source is saved. */
  fileName?: string;
  positives: readonly string[];
  negatives: readonly string[];
  transforms: readonly TransformId[];
  /** Every transform not applied, with the reason it does not preserve this rule's meaning. */
  excluded: Readonly<Partial<Record<TransformId, string>>>;
  /** Globals T6 shadows, from the harness shadow table. */
  shadows?: readonly string[];
  /** Expected findings that survive a T6 positive variant, keyed by its label. Defaults to zero. */
  retainedFindings?: Readonly<Partial<Record<string, number>>>;
  /** Dependencies whose ESM default is their CommonJS require result when T7 runs. */
  commonJsDefaultModules?: readonly string[];
  /** Known finding-count gaps by variant label (for example `T2 positive 1`), naming the gap and its tracker. */
  todo?: Readonly<Record<string, string>>;
}

export type VariantStatus = 'pass' | 'count-mismatch' | 'fail' | 'not-applicable';

export interface VariantOutcome {
  label: string;
  transform: TransformId | 'baseline';
  status: VariantStatus;
  /** The failure report: expected and actual counts, the original and the transformed source. */
  detail: string;
}

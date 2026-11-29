import type { CheckerAdapter } from '../../shared/types.js';
import type { CallExpression, Expression, FunctionLikeDeclaration, Identifier, Node, SourceFile } from 'typescript';

export interface Scan {
  readonly sourceFile: SourceFile;
  readonly checker: CheckerAdapter;
  readonly ids: Map<Node, number>;
  readonly references: Map<Node, Identifier[]>;
  readonly callSites: Map<Node, CallExpression[]>;
  readonly wrappers: Map<Node, number[]>;
}

export interface Write {
  readonly call: CallExpression;
  readonly path: Expression;
  readonly keys: ReadonlySet<string>;
}

export interface Site {
  readonly report: Node;
  readonly path: Expression;
  readonly owner: FunctionLikeDeclaration | undefined;
  // Writes here run only when the read succeeded.
  readonly region: Node;
  // Writes here run only when it failed.
  readonly fallback: Node;
  readonly guards: ReadonlyMap<Node, boolean>;
  readonly asyncFallback: boolean;
  // The default goes on to the code after `region` in `owner`.
  readonly continues: boolean;
  // `owner` hands the default to its callers.
  readonly returnsDefault: boolean;
  // The default is kept outside `owner`, where any function of the module can write it.
  readonly moduleState: boolean;
  readonly names: readonly string[];
}

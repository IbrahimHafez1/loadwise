import type { CheckerAdapter } from '../../shared/types.js';
import type { CallExpression, Expression, Identifier, Node, SourceFile } from 'typescript';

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

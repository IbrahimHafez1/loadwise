export interface CompletionScope {
  options: readonly string[];
  paths: readonly string[];
  subcommands: readonly string[];
  operands: '' | 'directory' | 'file';
  checkerOptions: readonly string[];
  positionalCheckers: boolean;
}

export interface CompletionModel {
  commands: readonly string[];
  scopes: Readonly<Record<string, CompletionScope>>;
  checkers: readonly string[];
  crashFlag: string;
}

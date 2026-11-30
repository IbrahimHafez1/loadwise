import { parseStatements } from '../sql/pg-parser.js';
import type { PgStatementNode } from '../types/pg-statements.js';

interface SessionEffects {
  advisoryLocks: Map<string, number>;
  subscriptions: Set<string>;
  pendingSubscriptions?: Set<string>;
}

export const sessionSqlCandidate = /\b(?:listen|unlisten|discard|pg_(?:try_)?advisory_)/i;
const transactionCandidate = /\b(?:begin|start\s+transaction|commit|rollback|abort|end)\b/i;
const advisoryAcquire = new Set([
  'pg_advisory_lock',
  'pg_advisory_lock_shared',
  'pg_try_advisory_lock',
  'pg_try_advisory_lock_shared',
]);
const advisoryRelease = new Set(['pg_advisory_unlock', 'pg_advisory_unlock_shared']);

export function newSessionEffects(): SessionEffects {
  return { advisoryLocks: new Map(), subscriptions: new Set() };
}

function knownLockKey(args: PgStatementNode[]): string | undefined {
  const numbers = args.map(({ A_Const: constant }) => {
    if (constant?.ival) return String(constant.ival.ival ?? 0);
    const bigInteger = constant?.fval?.fval;
    return bigInteger && /^-?\d+$/.test(bigInteger) ? bigInteger : undefined;
  });
  if (numbers.length && numbers.every((number) => number !== undefined)) return numbers.join(',');
}

function decrementLock(locks: Map<string, number>, exactKey: string, kind: string): void {
  // An opaque unlock key can match a held key of the same lock mode. Different literal keys
  // cannot.
  let key: string | undefined;
  if (locks.has(exactKey)) key = exactKey;
  else if (locks.has(kind)) key = kind;
  else if (exactKey === kind) key = [...locks.keys()].find((held) => held.startsWith(kind));
  if (key === undefined) return;
  const count = locks.get(key) ?? 0;
  if (count > 1) locks.set(key, count - 1);
  else locks.delete(key);
}

function applyAdvisoryEffect(node: PgStatementNode, effects: SessionEffects): void {
  const value: PgStatementNode | undefined = node.ResTarget?.val;
  const call = value?.FuncCall;
  const names: PgStatementNode[] = call?.funcname ?? [];
  if (names.length > 2 || (names.length === 2 && names[0].String?.sval !== 'pg_catalog')) return;
  const name = names.at(-1)?.String?.sval;
  if (!name) return;
  const kind = name.endsWith('_shared') ? 'shared:' : 'exclusive:';
  const key = kind + (knownLockKey(call?.args ?? []) ?? '');
  const locks = effects.advisoryLocks;
  if (advisoryAcquire.has(name)) locks.set(key, (locks.get(key) ?? 0) + 1);
  else if (advisoryRelease.has(name)) decrementLock(locks, key, kind);
  else if (name === 'pg_advisory_unlock_all') locks.clear();
}

function applySubscriptionEffect(node: PgStatementNode, effects: SessionEffects): void {
  const transaction = node.TransactionStmt;
  if (transaction?.kind === 'TRANS_STMT_BEGIN' || transaction?.kind === 'TRANS_STMT_START')
    effects.pendingSubscriptions ??= new Set(effects.subscriptions);
  if (transaction?.kind === 'TRANS_STMT_COMMIT' || transaction?.kind === 'TRANS_STMT_ROLLBACK') {
    if (transaction.kind === 'TRANS_STMT_COMMIT' && effects.pendingSubscriptions)
      effects.subscriptions = effects.pendingSubscriptions;
    effects.pendingSubscriptions = transaction.chain ? new Set(effects.subscriptions) : undefined;
  }
  const subscriptions = effects.pendingSubscriptions ?? effects.subscriptions;
  const added = node.ListenStmt?.conditionname;
  if (added) subscriptions.add(added);
  if (node.UnlistenStmt) {
    const removed = node.UnlistenStmt.conditionname;
    if (removed) subscriptions.delete(removed);
    else subscriptions.clear();
  }
}

function applyNode(node: PgStatementNode, effects: SessionEffects): void {
  applySubscriptionEffect(node, effects);
  if (node.DiscardStmt?.target === 'DISCARD_ALL' && !effects.pendingSubscriptions) {
    effects.subscriptions.clear();
    effects.advisoryLocks.clear();
  }
  for (const target of node.SelectStmt?.targetList ?? []) applyAdvisoryEffect(target, effects);
}

// The main scanner initializes the parser before scanning source files. Callers that skip that
// preparation cannot establish a session effect for SQL that needs parsing.
export function recordSessionEffects(text: string, effects: SessionEffects): boolean {
  if (!sessionSqlCandidate.test(text) && !transactionCandidate.test(text)) return true;
  try {
    const statements = parseStatements(text);
    if (statements.some(({ error }) => error !== undefined)) return false;
    for (const { node } of statements) if (node) applyNode(node, effects);
    return true;
  } catch {
    return false;
  }
}

import { parseStatements } from '../sql/pg-parser.js';
import type { TransactionStmt } from '@pgsql/types';
import type { PgStatementNode } from '../types/pg-statements.js';

interface SessionEffects {
  advisoryLocks: Map<string, number>;
  subscriptions: Set<string>;
  pendingSubscriptions?: Set<string>;
  savepoints: { name: string; subscriptions: Set<string> }[];
}

export const sessionSqlCandidate = /\b(?:listen|unlisten|discard|pg_(?:try_)?advisory_)/i;
const transactionCandidate = /\b(?:begin|start\s+transaction|commit|rollback|abort|end|savepoint|release)\b/i;
const advisoryAcquire = new Set([
  'pg_advisory_lock',
  'pg_advisory_lock_shared',
  'pg_try_advisory_lock',
  'pg_try_advisory_lock_shared',
]);
const advisoryRelease = new Set(['pg_advisory_unlock', 'pg_advisory_unlock_shared']);

export function newSessionEffects(): SessionEffects {
  return { advisoryLocks: new Map(), subscriptions: new Set(), savepoints: [] };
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
  const candidates = [...locks.keys()].filter(
    (held) => held === exactKey || held === kind || (exactKey === kind && held.startsWith(kind)),
  );
  // An ambiguous unlock can discharge any matching entry. Keep the remaining count while
  // deferring which specific key remains, so a later literal unlock can still match it.
  if (candidates.length > 1) {
    let remaining = -1;
    for (const candidate of candidates) {
      remaining += locks.get(candidate) ?? 0;
      locks.delete(candidate);
    }
    if (remaining > 0) locks.set(kind, remaining);
    return;
  }
  const [key] = candidates;
  if (key === undefined) return;
  const count = locks.get(key) ?? 0;
  if (count > 1) locks.set(key, count - 1);
  else locks.delete(key);
}

function applyAdvisoryEffect(node: PgStatementNode, effects: SessionEffects): void {
  let value: PgStatementNode | undefined = node.ResTarget?.val;
  while (value?.TypeCast) value = value.TypeCast.arg;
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

function updateSubscriptionSavepoints(transaction: TransactionStmt, effects: SessionEffects): void {
  const name = transaction.savepoint_name;
  if (!name || !effects.pendingSubscriptions) return;
  if (transaction.kind === 'TRANS_STMT_SAVEPOINT') {
    effects.savepoints.push({ name, subscriptions: new Set(effects.pendingSubscriptions) });
    return;
  }
  const position = effects.savepoints.findLastIndex((savepoint) => savepoint.name === name);
  if (position < 0) return;
  if (transaction.kind === 'TRANS_STMT_ROLLBACK_TO') {
    effects.pendingSubscriptions = new Set(effects.savepoints[position].subscriptions);
    effects.savepoints.length = position + 1;
  } else if (transaction.kind === 'TRANS_STMT_RELEASE') effects.savepoints.length = position;
}

function applySubscriptionEffect(node: PgStatementNode, effects: SessionEffects): void {
  const transaction = node.TransactionStmt;
  if (transaction?.kind === 'TRANS_STMT_BEGIN' || transaction?.kind === 'TRANS_STMT_START')
    effects.pendingSubscriptions ??= new Set(effects.subscriptions);
  if (transaction?.kind === 'TRANS_STMT_COMMIT' || transaction?.kind === 'TRANS_STMT_ROLLBACK') {
    if (transaction.kind === 'TRANS_STMT_COMMIT' && effects.pendingSubscriptions)
      effects.subscriptions = effects.pendingSubscriptions;
    effects.pendingSubscriptions = transaction.chain ? new Set(effects.subscriptions) : undefined;
    effects.savepoints.length = 0;
  }
  if (transaction) updateSubscriptionSavepoints(transaction, effects);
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
  const selection = node.SelectStmt;
  const filter: PgStatementNode | undefined = selection?.whereClause;
  const limit: PgStatementNode | undefined = selection?.limitCount;
  const condition = filter?.A_Const;
  if (condition?.isnull || (condition?.boolval && !condition.boolval.boolval)) return;
  if (limit?.A_Const?.ival && !limit.A_Const.ival.ival) return;
  for (const target of selection?.targetList ?? []) applyAdvisoryEffect(target, effects);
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

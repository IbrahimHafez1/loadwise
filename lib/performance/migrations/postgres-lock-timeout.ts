import type { MigrationOperation } from '../types/migration-operations.js';

type TimeoutValue = NonNullable<MigrationOperation['lockTimeout']>['value'];

interface TimeoutSettings {
  session: TimeoutValue;
  local?: TimeoutValue;
}

interface TimeoutTransaction {
  initial: TimeoutSettings;
  savepoints: { name: string; settings: TimeoutSettings }[];
}

function applyTimeoutSetting(settings: TimeoutSettings, operation: MigrationOperation): TimeoutSettings {
  const setting = operation.lockTimeout;
  if (!setting) return settings;
  if (setting.scope === 'local') return operation.inTransaction ? { ...settings, local: setting.value } : settings;
  if (setting.scope === 'session') return { session: setting.value };
  // Both interpretations must agree before a setting with unknown scope establishes protection.
  const session = settings.session === setting.value ? settings.session : 'unknown';
  return operation.inTransaction ? { session, local: setting.value } : { session };
}

function applySavepoint(
  transaction: TimeoutTransaction,
  settings: TimeoutSettings,
  operation: MigrationOperation,
): TimeoutSettings {
  const { savepointAction, savepointName } = operation;
  if (!savepointName || !savepointAction) return settings;
  if (savepointAction === 'create') {
    transaction.savepoints.push({ name: savepointName, settings });
    return settings;
  }
  const position = transaction.savepoints.findLastIndex(({ name }) => name === savepointName);
  if (position < 0) return settings;
  const saved = transaction.savepoints[position].settings;
  transaction.savepoints.splice(savepointAction === 'release' ? position : position + 1);
  return savepointAction === 'rollback' ? saved : settings;
}

export function* operationsWithoutLockTimeout(operations: MigrationOperation[]): Generator<MigrationOperation> {
  let settings: TimeoutSettings = { session: 'unknown' };
  let transaction: TimeoutTransaction | undefined;
  let activeCallback: number | undefined;
  for (const operation of operations) {
    const connection = operation.transactionConnectionScope ?? operation.transactionScope;
    if (connection !== activeCallback) {
      // A separate callback may check out a different connection.
      settings = { session: 'unknown' };
      transaction = undefined;
      activeCallback = connection;
    }
    if (operation.kind === 'transaction-end' || !operation.inTransaction) {
      settings = operation.transactionRollback && transaction ? transaction.initial : { session: settings.session };
      transaction = undefined;
    }
    if (operation.inTransaction) transaction ??= { initial: settings, savepoints: [] };
    if (transaction) settings = applySavepoint(transaction, settings, operation);
    settings = applyTimeoutSetting(settings, operation);
    if ((settings.local ?? settings.session) !== 'enabled') yield operation;
  }
}

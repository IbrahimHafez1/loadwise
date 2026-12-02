export const sqlServerIdentifier = String.raw`(?:\[(?:[^\]]|\]\])+\]|"(?:""|[^"])+"|[a-z_][a-z0-9_$]*)`;
const identifierTokens = new RegExp(sqlServerIdentifier, 'gi');
const transactionName = String.raw`(?:${sqlServerIdentifier}|@[a-z_][a-z0-9_$]*)`;
const useDatabase = new RegExp(`^USE\\s+(${sqlServerIdentifier})$`, 'i');
const beginTransaction = new RegExp(
  `^BEGIN\\s+(?:DISTRIBUTED\\s+)?TRAN(?:SACTION)?(?:\\s+(${transactionName})(?:\\s+WITH\\s+MARK(?:\\s+'(?:[^']|'')*')?)?)?$`,
  'i',
);
const saveTransaction = new RegExp(`^SAVE\\s+TRAN(?:SACTION)?\\s+(${transactionName})$`, 'i');
const rollbackTransaction = new RegExp(`^ROLLBACK(?:\\s+TRAN(?:SACTION)?(?:\\s+(${transactionName}))?)?$`, 'i');
const commitTransaction = new RegExp(
  `^COMMIT(?:\\s+TRAN(?:SACTION)?(?:\\s+${transactionName})?)?(?:\\s+WITH\\s*\\(\\s*DELAYED_DURABILITY\\s*=\\s*(?:ON|OFF)\\s*\\))?$`,
  'i',
);

export type SqlServerControl =
  | { action: 'use'; name: string }
  | { action: 'begin' | 'save' | 'rollback'; name?: string }
  | { action: 'commit' | 'unknown-rollback' | 'unknown-use' };

export function sqlServerNames(text: string): string[] {
  return [...text.matchAll(identifierTokens)].map(([name]) => {
    if (name.startsWith('[')) return name.slice(1, -1).replaceAll(']]', ']');
    if (name.startsWith('"')) return name.slice(1, -1).replaceAll('""', '"');
    return name;
  });
}

function literalName(name: string | undefined): string | undefined {
  return name && !name.startsWith('@') ? sqlServerNames(name)[0] : undefined;
}

export function sqlServerControl(code: string): SqlServerControl | undefined {
  const database = useDatabase.exec(code)?.[1];
  if (database) return { action: 'use', name: sqlServerNames(database)[0] };
  const begin = beginTransaction.exec(code);
  if (begin) return { action: 'begin', name: literalName(begin[1]) };
  const save = saveTransaction.exec(code);
  if (save) return { action: 'save', name: literalName(save[1]) };
  const rollback = rollbackTransaction.exec(code);
  if (rollback)
    return rollback[1]?.startsWith('@')
      ? { action: 'unknown-rollback' }
      : { action: 'rollback', name: literalName(rollback[1]) };
  if (commitTransaction.test(code)) return { action: 'commit' };
}

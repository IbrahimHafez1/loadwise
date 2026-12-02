const regularIdentifier = String.raw`[\p{L}_][\p{L}\p{Nd}_@$#]*`;
export const sqlServerIdentifier = String.raw`(?:\[(?:[^\]]|\]\])+\]|"(?:""|[^"])+"|${regularIdentifier})`;
const identifierTokens = new RegExp(sqlServerIdentifier, 'giu');
const transactionName = `(?:${sqlServerIdentifier}|@${regularIdentifier})`;
const useDatabase = new RegExp(`^USE\\s+(${sqlServerIdentifier})$`, 'iu');
const beginTransaction = new RegExp(
  `^BEGIN\\s+(?:DISTRIBUTED\\s+)?TRAN(?:SACTION)?(?:\\s+(${transactionName})(?:\\s+WITH\\s+MARK(?:\\s+'(?:[^']|'')*')?)?)?$`,
  'iu',
);
const saveTransaction = new RegExp(`^SAVE\\s+TRAN(?:SACTION)?\\s+(${transactionName})$`, 'iu');
const rollbackTransaction = new RegExp(`^ROLLBACK(?:\\s+TRAN(?:SACTION)?(?:\\s+(${transactionName}))?)?$`, 'iu');
const commitTransaction = new RegExp(
  `^COMMIT(?:\\s+TRAN(?:SACTION)?(?:\\s+${transactionName})?)?(?:\\s+WITH\\s*\\(\\s*DELAYED_DURABILITY\\s*=\\s*(?:ON|OFF)\\s*\\))?$`,
  'iu',
);

export type SqlServerControl =
  | { action: 'use'; name: string }
  | { action: 'begin' | 'save' | 'rollback'; name?: string }
  | { action: 'commit' | 'unknown-rollback' | 'unknown-use' | 'branch-begin' | 'branch-end' };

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
  if (/^BEGIN\s+(?:TRY|CATCH)$/i.test(code)) return { action: 'branch-begin' };
  if (/^END\s+(?:TRY|CATCH)$/i.test(code)) return { action: 'branch-end' };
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

export function normalizeEmail(raw: string): string {
  // expect: duplicate-implementation
  const trimmed = raw.trim().toLowerCase();
  const [local, domain] = trimmed.split('@');
  if (!local || !domain) throw new Error(`Invalid address: ${raw}`);
  const withoutTag = local.split('+')[0];
  return `${withoutTag.replaceAll('.', '')}@${domain}`;
}

// Same shape, different operations: not a copy.
export function normalizeUsername(raw: string): string {
  // clean: duplicate-implementation
  const trimmed = raw.trim().toLowerCase();
  const [local, domain] = trimmed.split(':');
  if (!local || !domain) throw new Error(`Invalid username: ${raw}`);
  const withoutTag = local.split('-')[0];
  return `${withoutTag.replaceAll('_', '')}:${domain}`;
}

export const legacyNormalizeEmail = function (raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  const [local, domain] = trimmed.split('@');
  if (!local || !domain) throw new Error(`Invalid address: ${raw}`);
  const withoutTag = local.split('+')[0];
  return `${withoutTag.replaceAll('.', '')}@${domain}`;
};

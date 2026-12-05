export interface User {
  id: string;
  email: string;
}

export function createUser( // expect: long-parameter-list
  id: string,
  email: string,
  name: string,
  role: string,
  locale: string,
  timezone: string,
): User & Record<string, string> {
  return { id, email, name, role, locale, timezone };
}

// Five parameters is the limit, not over it.
export function createAuditEntry(actor: string, action: string, target: string, at: Date, note = ''): string {
  // clean: long-parameter-list
  return `${at.toISOString()} ${actor} ${action} ${target} ${note}`.trim();
}

// One options object instead of a positional list.
export function createInvite({
  email,
  role,
  invitedBy,
  expiresAt,
  message,
  locale,
}: {
  email: string;
  role: string;
  invitedBy: string;
  expiresAt: Date;
  message: string;
  locale: string;
}): string {
  // clean-next: long-parameter-list
  return [email, role, invitedBy, expiresAt.toISOString(), message, locale].join('|');
}

export class UserImporter {
  importOne(id: string, email: string, name: string, role: string, locale: string, team: string): User {
    // expect: long-parameter-list
    return { id: `${team}-${id}`, email: `${name} <${email}> ${role} ${locale}` };
  }
}

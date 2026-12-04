import crypto from 'node:crypto';

const idLength = 12;

// The short hash behind a stable finding id. Changing it renames every saved finding id.
function hashParts(parts: readonly string[]): string {
  return crypto.createHash('sha1').update(parts.join('\0')).digest('hex').slice(0, idLength);
}

export { hashParts };

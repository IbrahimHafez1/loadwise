// compose-hardcoded-secret: secret-looking keys under `environment:` that carry a literal value.
import { isDefaultPassword, isSecretKey, isPlaceholderValue, redactedPrefix } from './secret-values.js';
import type { FileFinding } from '../types/file-finding.js';

const localCredentialsReason = 'Default credentials for a local service.';
const localServiceReason = 'Credentials of a local datastore container.';
const composeName = /^(?:docker-)?compose(?:[.-].+)?\.ya?ml$|\.compose\.ya?ml$/i;
// Stock datastore and object-store images are started with throwaway credentials next to the code
// that uses them.
const datastoreImage =
  /^\s*image:\s*["']?(?:[\w.-]+\/)*[\w.-]*(?:postgres|mysql|mariadb|mongo|redis|oracle|mssql|sqlserver|cockroach|minio|rustfs|localstack|rabbitmq|clickhouse|elasticsearch|opensearch)/i;
const environmentHeader = /^(\s*)environment:\s*(?:#.*)?$/;
const sequenceLine = /^\s*-(?:\s|$)/;
// A list item that opens a literal or folded block scalar; its deeper lines are text, not entries.
const blockScalarItem = /^\s*-\s+[|>](?:[1-9][+-]?|[+-][1-9]?)?\s*(?:#.*)?$/;
const listEntry = /^\s*-\s*["']?([A-Za-z_][\w.]*)=(.*?)["']?\s*$/;
const mapEntry = /^\s*["']?([A-Za-z_][\w.]*)["']?\s*:\s*(.+?)\s*$/;
// A list item or mapping value that opens a quoted scalar; the scalar may continue on later lines.
const quotedScalarStart = /^\s*(?:-\s+)?(?:["']?[A-Za-z_][\w.]*["']?\s*:\s+)?(["'])/;

function isComposeFile(file: string) {
  return composeName.test(file.split('/').at(-1) ?? '');
}

function indentOf(line: string) {
  return line.length - line.trimStart().length;
}

// The quote still open after scanning text, honouring backslash escapes in double quotes and '' in single.
function openQuoteAfter(text: string, openQuote: string | undefined) {
  let open = openQuote;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (!open) continue;
    if (open === '"' && char === '\\') index++;
    else if (char === open && open === "'" && text[index + 1] === "'") index++;
    else if (char === open) open = undefined;
  }
  return open;
}

function entryOf(line: string) {
  const match = listEntry.exec(line) ?? mapEntry.exec(line);
  if (!match) return undefined;
  return { key: match[1], value: match[2].replace(/\s+#.*$/, '').replace(/^(["'])(.*)\1$/, '$2') };
}

// True when the service that owns the environment block at headerIndex runs a stock datastore
// image.
function runsDatastoreImage(lines: readonly string[], headerIndex: number, headerIndent: number) {
  const isServiceBoundary = (line: string) => line.trim() && indentOf(line) < headerIndent;
  const isSiblingImage = (line: string) => indentOf(line) === headerIndent && datastoreImage.test(line);
  for (let index = headerIndex - 1; index >= 0 && !isServiceBoundary(lines[index]); index--) {
    if (isSiblingImage(lines[index])) return true;
  }
  for (let index = headerIndex + 1; index < lines.length && !isServiceBoundary(lines[index]); index++) {
    if (isSiblingImage(lines[index])) return true;
  }
  return false;
}

const localDevComposeFile =
  /(?:^|\/)(?:e2e|tests?|__tests__|fixtures?|examples?|sandbox|local|dev)\/|[._-](?:dev|development|test|local)\.ya?ml$/i;

function contextualReasonFor(value: string, datastoreService: boolean, file?: string) {
  if (datastoreService) return localServiceReason;
  if (file && localDevComposeFile.test(file.replaceAll('\\', '/'))) return localCredentialsReason;
  return isDefaultPassword(value) ? localCredentialsReason : undefined;
}

function checkCompose(text: string, file?: string): FileFinding[] {
  const findings: FileFinding[] = [];
  const lines = text.split(/\r?\n/);
  let environmentIndent: number | undefined;
  let datastoreService = false;
  let blockScalarIndent: number | undefined;
  let openQuote: string | undefined;
  lines.forEach((line, index) => {
    if (openQuote) {
      openQuote = openQuoteAfter(line, openQuote);
      return;
    }
    if (!line.trim() || line.trim().startsWith('#')) return;
    const indent = indentOf(line);
    if (
      environmentIndent !== undefined &&
      (indent < environmentIndent || (indent === environmentIndent && !sequenceLine.test(line)))
    ) {
      environmentIndent = undefined;
    }
    if (blockScalarIndent !== undefined) {
      if (indent > blockScalarIndent) return;
      blockScalarIndent = undefined;
    }
    if (blockScalarItem.test(line)) blockScalarIndent = indent;
    const quotedStart = quotedScalarStart.exec(line);
    if (quotedStart) openQuote = openQuoteAfter(line.slice(quotedStart[0].length), quotedStart[1]);
    const header = environmentHeader.exec(line);
    if (header) {
      environmentIndent = header[1].length;
      datastoreService = runsDatastoreImage(lines, index, environmentIndent);
    }
    if (environmentIndent === undefined || header) return;
    const entry = entryOf(line);
    if (!entry || !isSecretKey(entry.key) || isPlaceholderValue(entry.value, entry.key)) return;
    const contextualReason = contextualReasonFor(entry.value, datastoreService, file);
    findings.push({
      ruleId: 'compose-hardcoded-secret',
      line: index + 1,
      column: indent + 1,
      ...(contextualReason && { contextualReason }),
      message: `Compose environment sets "${entry.key}" to a literal value (starts "${redactedPrefix(entry.value)}"). Read it from an env file or a secret instead.`,
    });
  });
  return findings;
}

export { checkCompose, isComposeFile };

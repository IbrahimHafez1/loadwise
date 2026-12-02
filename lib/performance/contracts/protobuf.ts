import path from 'node:path';
import { createPositionIndex } from '../sql/locations.js';
import type { ContractFinding, ContractSide } from '../types/contract-findings.js';

type Token = { value: string; offset: number };
type Field = { type: string; offset: number };
type Message = { name: string; fields: Map<number, Field> };
type Rpc = { name: string; offset: number };
type ProtoImport = { filename: string; required: boolean };
type Module = { imports: ProtoImport[]; messages: Message[]; enums: string[]; operations: Rpc[] };
type Snapshot = { root: Module; messages: Set<string>; enums: Set<string>; unavailable: Set<string> };
type ReadProto = (side: ContractSide, file: string) => string | null;
type HasProto = (side: ContractSide, file: string) => boolean;

const identifier = /^[a-z_][a-z0-9_]*$/i;
const rpcType = String.raw`(?:stream )?(?:\. )?[a-zA-Z_]\w*(?: \. [a-zA-Z_]\w*)*`;
const rpcPattern = new RegExp(String.raw`^rpc [a-zA-Z_]\w* \( ${rpcType} \) returns \( ${rpcType} \)$`);
const tokens = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[a-z_][a-z0-9_]*|\d+|[^\s]/gi;
const fieldPattern = /^(\.?[a-z_]\w*(?:\.[a-z_]\w*)*) ([a-z_]\w*) = (\d+)$/i;
const scalarWireType = new Map([
  ['double', '64-bit'],
  ['fixed64', '64-bit'],
  ['sfixed64', '64-bit'],
  ['float', '32-bit'],
  ['fixed32', '32-bit'],
  ['sfixed32', '32-bit'],
  ['int32', 'varint'],
  ['int64', 'varint'],
  ['uint32', 'varint'],
  ['uint64', 'varint'],
  ['sint32', 'varint'],
  ['sint64', 'varint'],
  ['bool', 'varint'],
  ['string', 'length-delimited'],
  ['bytes', 'length-delimited'],
]);

function serviceMember(statement: readonly Token[], prefix: string, operations: Rpc[]) {
  if (!statement.length || statement[0].value === 'option') return;
  const header = statement.map(({ value }) => value).join(' ');
  if (!rpcPattern.test(header)) throw new Error('Invalid Protobuf service member.');
  operations.push({ name: prefix + '.' + statement[1].value, offset: statement[0].offset });
}

function protobufModule(text: string): Module {
  const source: Token[] = [...text.matchAll(tokens)]
    .filter(([value]) => !value.startsWith('//') && !value.startsWith('/*'))
    .map((match) => ({ value: match[0], offset: match.index }));
  const imports: ProtoImport[] = [];
  const messages: Message[] = [];
  const enums: string[] = [];
  const operations: Rpc[] = [];
  let packageName = '';
  let cursor = 0;
  function block(kind: string, prefix: string, message?: Message) {
    let statement: Token[] = [];
    while (cursor < source.length) {
      const token = source[cursor++];
      if (token.value === '}') {
        if (kind === 'file') throw new Error('Unexpected closing brace in Protobuf source.');
        if (kind !== 'unknown' && statement.length) throw new Error('Incomplete statement in Protobuf source.');
        return;
      }
      if (token.value === '{') {
        const [keyword, name] = statement.map(({ value }) => value);
        if (kind === 'file' && !['message', 'enum', 'service', 'extend', 'option'].includes(keyword))
          throw new Error('Unknown top-level Protobuf declaration.');
        const fullName = prefix ? prefix + '.' + name : packageName ? packageName + '.' + name : name;
        if (name && identifier.test(name) && ['file', 'message'].includes(kind) && keyword === 'message') {
          const child = { name: fullName, fields: new Map<number, Field>() };
          messages.push(child);
          block('message', fullName, child);
        } else if (name && identifier.test(name) && ['file', 'message'].includes(kind) && keyword === 'enum') {
          enums.push(fullName);
          block('unknown', fullName);
        } else if (kind === 'file' && keyword === 'service' && name && identifier.test(name)) {
          block('service', fullName);
        } else {
          if (kind === 'service') serviceMember(statement, prefix, operations);
          block(
            kind === 'message' && keyword === 'oneof' ? 'message' : 'unknown',
            prefix,
            keyword === 'oneof' ? message : undefined,
          );
        }
        statement = [];
        continue;
      }
      if (token.value !== ';') {
        statement.push(token);
        continue;
      }
      const [keyword, name] = statement.map(({ value }) => value);
      if (kind === 'file' && keyword && !['syntax', 'edition', 'package', 'import', 'option'].includes(keyword))
        throw new Error('Unknown top-level Protobuf statement.');
      if (kind === 'file' && keyword === 'package')
        packageName = statement
          .slice(1)
          .map(({ value }) => value)
          .join('');
      if (kind === 'file' && keyword === 'import') {
        const filename = statement.at(-1)?.value;
        if (filename && /^["'][\w./-]+["']$/.test(filename))
          imports.push({ filename: filename.slice(1, -1), required: name !== 'weak' });
        else throw new Error('Invalid import in Protobuf source.');
      }
      if (kind === 'service') serviceMember(statement, prefix, operations);
      if (message) {
        const options = statement.findIndex(({ value }) => value === '[');
        const start = keyword === 'optional' || keyword === 'required' ? 1 : 0;
        const parts = statement.slice(start, options < 0 ? undefined : options);
        const field = fieldPattern.exec(
          parts
            .map(({ value }) => value)
            .join(' ')
            .replaceAll(/\s*\.\s*/g, '.'),
        );
        if (field) message.fields.set(Number(field[3]), { type: field[1], offset: statement[0].offset });
      }
      statement = [];
    }
    if (kind !== 'file') throw new Error('Unclosed block in Protobuf source.');
    if (statement.length) throw new Error('Incomplete statement in Protobuf source.');
  }
  block('file', '');
  return { imports, messages, enums, operations };
}

function snapshot(side: ContractSide, file: string, text: string, read: ReadProto, exists?: HasProto): Snapshot {
  const root = protobufModule(text);
  const messages = new Set(root.messages.map(({ name }) => name));
  const enums = new Set(root.enums);
  const unavailable = new Set<string>();
  const seen = new Set([file]);
  function visit(from: string, module: Module): void {
    for (const { filename, required } of module.imports) {
      const candidates = [
        ...new Set([path.posix.normalize(path.posix.join(path.posix.dirname(from), filename)), filename]),
      ];
      let resolved = false;
      for (const candidate of candidates) {
        if (path.posix.isAbsolute(candidate) || candidate === '..' || candidate.startsWith('../')) continue;
        if (seen.has(candidate)) {
          resolved = true;
          break;
        }
        const imported = read(side, candidate);
        if (imported === null) {
          if (!exists?.(side, candidate)) continue;
          // A failed read of a preferred file must not substitute a differently scoped declaration.
          unavailable.add(candidate);
          resolved = true;
          break;
        }
        seen.add(candidate);
        try {
          const child = protobufModule(imported);
          child.messages.forEach(({ name }) => messages.add(name));
          child.enums.forEach((name) => enums.add(name));
          visit(candidate, child);
          resolved = true;
        } catch {
          unavailable.add(candidate);
          resolved = true;
        }
        break;
      }
      if (!resolved && required) unavailable.add(filename);
    }
  }
  visit(file, root);
  return { root, messages, enums, unavailable };
}

function wireType(snapshot: Snapshot, scope: string, type: string): string | undefined {
  const scalar = scalarWireType.get(type);
  if (scalar) return scalar;
  const prefixes = scope.split('.');
  const names = [type.replace(/^\./, '')];
  if (!type.startsWith('.')) {
    for (let depth = 1; depth <= prefixes.length; depth++)
      names.unshift(prefixes.slice(0, depth).join('.') + '.' + type);
  }
  for (const name of names) {
    if (snapshot.messages.has(name)) return 'length-delimited';
    if (snapshot.enums.has(name)) return 'varint';
  }
}

export function protobufRpcNames(text: string): string[] {
  return protobufModule(text).operations.map(({ name }) => name);
}

export function compareProtobuf(
  oldText: string,
  newText: string,
  file: string,
  read: ReadProto,
  movedRpcs?: ReadonlySet<string>,
  exists?: HasProto,
) {
  const before = snapshot('old', file, oldText, read, exists);
  const after = snapshot('new', file, newText, read, exists);
  const nextMessages = new Map(after.root.messages.map((message) => [message.name, message]));
  const nextRpcs = new Set(after.root.operations.map(({ name }) => name));
  const oldLocations = createPositionIndex(oldText);
  const newLocations = createPositionIndex(newText);
  const findings: ContractFinding[] = [];
  for (const rpc of before.root.operations) {
    if (nextRpcs.has(rpc.name) || movedRpcs?.has(rpc.name)) continue;
    findings.push({
      ...oldLocations.fromCharOffset(rpc.offset),
      ruleId: 'api-removed-operation',
      side: 'old',
      message: `Protobuf RPC ${rpc.name} was removed.`,
    });
  }
  for (const { name, fields } of before.root.messages) {
    const next = nextMessages.get(name);
    if (!next) continue;
    for (const [number, field] of fields) {
      const replacement = next.fields.get(number);
      if (!replacement) continue;
      const oldType = wireType(before, name, field.type);
      const newType = wireType(after, name, replacement.type);
      if (!oldType || !newType || oldType === newType) continue;
      findings.push({
        ...newLocations.fromCharOffset(replacement.offset),
        ruleId: 'api-type-changed',
        side: 'new',
        message: `Protobuf field ${name} #${number} changed from ${field.type} (${oldType}) to ${replacement.type} (${newType}).`,
      });
    }
  }
  return { findings, unavailable: [...new Set([...before.unavailable, ...after.unavailable])] };
}

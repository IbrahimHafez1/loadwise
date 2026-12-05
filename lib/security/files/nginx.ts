// Web server configuration checks for Nginx (nginx.conf, *.conf under nginx/ or conf.d/) and Apache
// (httpd.conf, apache2.conf, .htaccess). Directive names of the two servers do not overlap, so
// every candidate file is read with both grammars.
import { checkConfiguredHeaders } from './http-headers.js';
import type { ConfiguredHeader } from './http-headers.js';
import type { FileFinding } from '../types/file-finding.js';
import { normalizeSlashes } from '../../shared/system/posix-path.js';

const directoryListingRule = 'web-server-directory-listing';
const versionRule = 'web-server-version-exposed';
const legacyTlsRule = 'web-server-legacy-tls';
const proxyHostRule = 'nginx-proxy-pass-request-host';

const configName = /(?:^|\/)(?:(?:nginx|httpd|apache2?)(?:\.[\w-]+)*\.conf(?:\.template)?|\.htaccess)$/i;
const configFolderFile =
  /(?:^|\/)(?:nginx|conf\.d|sites-(?:available|enabled)|apache2?|httpd)\/(?:[^/]+\/)*[^/]+\.conf(?:\.template)?$/i;
const legacyProtocols = new Set(['sslv2', 'sslv3', 'tlsv1', 'tlsv1.1']);
// Nginx variables that hold request text: headers, query arguments, cookies, and the Host value
// ($hostname, the machine's own name, is not one of them).
const requestVariable = /^\$\{?(host|http_\w+|arg_\w+|cookie_\w+)(?!\w)\}?/i;
const proxyTarget = /^(?:(?:[a-z]+|\$\{?scheme\}?):\/\/)?/i;
const regexCapture = /^\$\{?([1-9])\}?(?=$|[/:$?])/;
const literalServerName = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const exposingServerTokens = new Set(['full', 'os', 'min', 'minor', 'minimal']);
// Real configurations nest a few levels; deeper braces are not tracked as blocks.
const maxBlockDepth = 64;
// Nginx separates words with ASCII whitespace only; the line break is handled on its own.
const asciiSpace = new Set([' ', '\t', '\r', '\f', '\v']);
const apacheDirectives = new Set(['options', 'servertokens', 'sslprotocol', 'header']);
const apacheHeaderActions = new Set(['set', 'add', 'append', 'merge']);

function isWebServerConfig(file: string): boolean {
  const normalized = normalizeSlashes(file);
  return configName.test(normalized) || configFolderFile.test(normalized);
}

interface Directive {
  name: string;
  args: string[];
  line: number;
  column: number;
  parent?: Directive;
  children: Directive[];
  // Nearest enclosing blocks, copied from the parent when the directive is created so no check
  // walks up a deeply nested file.
  server?: Directive;
  location?: Directive;
  // Inside an `if` block that tests $http_origin.
  originChecked: boolean;
}

function childOf(block: Directive, name: string, args: string[], line: number, column: number): Directive {
  return {
    name,
    args,
    line,
    column,
    parent: block,
    children: [],
    server: block.name === 'server' ? block : block.server,
    location: block.name === 'location' ? block : block.location,
    originChecked:
      block.originChecked || (block.name === 'if' && block.args.some((arg) => /\$http_origin\b/i.test(arg))),
  };
}

// Reads Nginx words, directives and blocks in one pass; quotes, `#` comments and `${var}` are
// honoured, and an unbalanced `}` is ignored.
class NginxReader {
  readonly root: Directive = { name: '', args: [], line: 0, column: 0, children: [], originChecked: false };
  private block = this.root;
  private depth = 0;
  // Braces past maxBlockDepth, read as plain statement ends so they cost no block objects.
  private flattenedBlocks = 0;
  private words: string[] = [];
  private start: { line: number; column: number } | undefined;
  private word = '';
  private inWord = false;
  private line = 1;
  private lineStart = 0;

  constructor(private readonly text: string) {}

  read(): Directive {
    for (let index = 0; index < this.text.length; index++) index = this.readAt(index);
    return this.root;
  }

  // Handles the character at index and returns the index of the last character it consumed.
  private readAt(index: number): number {
    const char = this.text[index];
    if (char === '\n') {
      this.endWord();
      this.newLine(index);
    } else if (char === '"' || char === "'") return this.readQuoted(index, char);
    else if (char === '#' && !this.inWord) return this.lineEnd(index);
    else if (char === ';') this.endStatement(false);
    else if (char === '{' && !(this.inWord && this.word.endsWith('$'))) this.endStatement(true);
    else if (char === '}') this.closeBlock();
    else if (asciiSpace.has(char)) this.endWord();
    else return this.readWordCharacter(index, char);
    return index;
  }

  private newLine(index: number) {
    this.line++;
    this.lineStart = index + 1;
  }

  private lineEnd(index: number): number {
    const end = this.text.indexOf('\n', index);
    return end === -1 ? this.text.length - 1 : end - 1;
  }

  private readQuoted(index: number, quote: string): number {
    this.beginWord(index);
    let cursor = index + 1;
    for (; cursor < this.text.length && this.text[cursor] !== quote; cursor++) {
      if (this.text[cursor] === '\\' && cursor + 1 < this.text.length) cursor++;
      if (this.text[cursor] === '\n') this.newLine(cursor);
      this.word += this.text[cursor];
    }
    return cursor;
  }

  private readWordCharacter(index: number, char: string): number {
    this.beginWord(index);
    this.word += char;
    if (char !== '{') return index;
    // `${name}` stays one word.
    let cursor = index + 1;
    while (cursor < this.text.length && this.text[cursor] !== '}' && this.text[cursor] !== '\n') cursor++;
    this.word += this.text.slice(index + 1, cursor);
    if (this.text[cursor] === '}') this.word += '}';
    return cursor;
  }

  private endWord() {
    if (this.inWord) this.words.push(this.word);
    this.word = '';
    this.inWord = false;
  }

  private beginWord(index: number) {
    if (!this.words.length && !this.inWord) this.start = { line: this.line, column: index - this.lineStart + 1 };
    this.inWord = true;
  }

  private endStatement(requestsBlock: boolean) {
    this.endWord();
    const opensBlock = requestsBlock && this.depth < maxBlockDepth;
    if (requestsBlock && !opensBlock) this.flattenedBlocks++;
    if (opensBlock) this.depth++;
    const [name, ...args] = this.words;
    if (name !== undefined && this.start) {
      const directive = childOf(this.block, name, args, this.start.line, this.start.column);
      this.block.children.push(directive);
      if (opensBlock) this.block = directive;
    } else if (opensBlock) {
      const anonymous = childOf(this.block, '', [], this.line, 1);
      this.block.children.push(anonymous);
      this.block = anonymous;
    }
    this.words = [];
    this.start = undefined;
  }

  private closeBlock() {
    this.endStatement(false);
    if (this.flattenedBlocks) {
      this.flattenedBlocks--;
      return;
    }
    if (this.block === this.root) return;
    this.depth--;
    this.block = this.block.parent ?? this.root;
  }
}

function parseNginx(text: string): Directive {
  return new NginxReader(text).read();
}

function directivesOf(root: Directive): Directive[] {
  const all: Directive[] = [];
  const pending = [...root.children].reverse();
  for (let directive = pending.pop(); directive; directive = pending.pop()) {
    all.push(directive);
    for (let index = directive.children.length - 1; index >= 0; index--) pending.push(directive.children[index]);
  }
  return all;
}

// Only a server block that can receive arbitrary Host values (the default server, or one with a
// wildcard, regex or catch-all name) lets the client choose $host.
function hostReason(directive: Directive): string | undefined {
  const { server } = directive;
  if (!server) return undefined;
  const names = server.children.filter(({ name }) => name === 'server_name').flatMap(({ args }) => args);
  const isDefault = server.children.some(
    ({ name, args }) => name === 'listen' && args.some((arg) => arg === 'default_server' || arg === 'default'),
  );
  if (isDefault || !names.length || !names.every((name) => literalServerName.test(name))) return undefined;
  return 'The server block matches only its listed server_name values unless it is the default server for its port.';
}

// A numbered capture of a regex location holds part of the request path, which the client chooses.
function pathCapture(directive: Directive, host: string): string | undefined {
  const capture = regexCapture.exec(host)?.[1];
  const { location } = directive;
  return capture && /^~\*?$/.test(location?.args[0] ?? '') ? capture : undefined;
}

function checkProxyPass(directive: Directive): FileFinding | undefined {
  const target = directive.args[0] ?? '';
  const host = target.slice(proxyTarget.exec(target)?.[0].length ?? 0);
  const variable = requestVariable.exec(host)?.[1] ?? pathCapture(directive, host);
  if (!variable) return undefined;
  const fromHost = /^(?:host|http_host)$/i.test(variable);
  const contextualReason = fromHost ? hostReason(directive) : undefined;
  return {
    ruleId: proxyHostRule,
    line: directive.line,
    column: directive.column,
    ...(contextualReason && { contextualReason }),
    message: `proxy_pass takes its upstream host from $${variable}, which the client sends, so Nginx can be made to forward requests to any host, including internal services. Proxy to a fixed upstream or a map of allowed hosts.`,
  };
}

function nginxHeaderFindings(directives: readonly Directive[], hasOriginMap: boolean): FileFinding[] {
  const byBlock = new Map<Directive | undefined, ConfiguredHeader[]>();
  const validatedOrigin = new Set<Directive | undefined>();
  for (const directive of directives) {
    if (directive.name !== 'add_header' || directive.args.length < 2) continue;
    const headers = byBlock.get(directive.parent) ?? [];
    headers.push({ name: directive.args[0], value: directive.args[1], line: directive.line, column: directive.column });
    byBlock.set(directive.parent, headers);
    if (directive.originChecked) validatedOrigin.add(directive.parent);
  }
  return [...byBlock].flatMap(([block, headers]) =>
    checkConfiguredHeaders(
      headers,
      (value) => !hasOriginMap && !validatedOrigin.has(block) && /^\$\{?http_origin\}?$/i.test(value),
    ),
  );
}

function checkNginx(text: string): FileFinding[] {
  const directives = directivesOf(parseNginx(text));
  const findings: FileFinding[] = [];
  const hasOriginMap = directives.some(
    ({ name, args }) => name === 'map' && args.some((arg) => /\$http_origin\b/i.test(arg)),
  );
  for (const directive of directives) {
    const { name, args, line, column } = directive;
    const value = args[0]?.toLowerCase();
    if (name === 'autoindex' && value === 'on') {
      findings.push({
        ruleId: directoryListingRule,
        line,
        column,
        message:
          'autoindex on lists every file in the served folder, including backups and files nobody linked to. Turn it off unless the folder is meant to be browsed.',
      });
    } else if (name === 'server_tokens' && value === 'on') {
      findings.push({
        ruleId: versionRule,
        line,
        column,
        message:
          'server_tokens on adds the Nginx version to the Server header and error pages, which helps match the server to known vulnerabilities. Use server_tokens off.',
      });
    } else if (name === 'ssl_protocols') {
      const legacy = args.filter((protocol) => legacyProtocols.has(protocol.toLowerCase()));
      if (legacy.length) findings.push(legacyTlsFinding(legacy, line, column));
    } else if (name === 'proxy_pass') {
      const finding = checkProxyPass(directive);
      if (finding) findings.push(finding);
    }
  }
  findings.push(...nginxHeaderFindings(directives, hasOriginMap));
  return findings;
}

function legacyTlsFinding(protocols: readonly string[], line: number, column: number): FileFinding {
  return {
    ruleId: legacyTlsRule,
    line,
    column,
    message: `The TLS configuration enables ${protocols.join(', ')}, which are deprecated (RFC 8996) and open to downgrade attacks. Allow only TLSv1.2 and TLSv1.3.`,
  };
}

// Apache's `all` always includes TLSv1 and TLSv1.1 (SSLv3 depends on the OpenSSL build), so those
// two count unless a later `-TLSv1` or `-TLSv1.1` removes them.
function apacheLegacyProtocols(args: readonly string[]): string[] {
  const enabled = new Map<string, string>();
  for (const arg of args) {
    const protocol = arg.replace(/^[+-]/, '').toLowerCase();
    if (arg.startsWith('-')) {
      if (protocol === 'all') enabled.clear();
      else enabled.delete(protocol);
    } else if (protocol === 'all') {
      enabled.set('tlsv1', 'TLSv1').set('tlsv1.1', 'TLSv1.1');
    } else if (legacyProtocols.has(protocol)) {
      enabled.set(protocol, arg.replace(/^\+/, ''));
    }
  }
  return [...enabled.values()];
}

// Splits one Apache directive line into words, keeping quoted text together.
function apacheWords(line: string): string[] {
  const words: string[] = [];
  const word = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  for (const match of line.matchAll(word)) words.push(match[1] ?? match[2] ?? match[3]);
  return words;
}

function checkApacheDirective(
  words: readonly string[],
  line: number,
  column: number,
  headers: ConfiguredHeader[],
): FileFinding | undefined {
  const [name = '', ...args] = words;
  const directive = name.toLowerCase();
  if (
    directive === 'options' &&
    args.some((arg) => /^\+?(?:indexes|all)$/i.test(arg)) &&
    !args.some((arg) => /^-indexes$/i.test(arg))
  ) {
    return {
      ruleId: directoryListingRule,
      line,
      column,
      message:
        'Options enables Indexes, so Apache lists every file in a folder without an index page. Use Options -Indexes unless the folder is meant to be browsed.',
    };
  }
  if (directive === 'servertokens' && exposingServerTokens.has(args[0]?.toLowerCase() ?? '')) {
    return {
      ruleId: versionRule,
      line,
      column,
      message: `ServerTokens ${args[0]} adds the Apache version to the Server header, which helps match the server to known vulnerabilities. Use ServerTokens Prod.`,
    };
  }
  if (directive === 'sslprotocol') {
    const legacy = apacheLegacyProtocols(args);
    return legacy.length ? legacyTlsFinding(legacy, line, column) : undefined;
  }
  if (directive === 'header') {
    const rest = /^(?:always|onsuccess)$/i.test(args[0] ?? '') ? args.slice(1) : args;
    if (apacheHeaderActions.has(rest[0]?.toLowerCase() ?? '') && rest.length >= 3)
      headers.push({ name: rest[1], value: rest[2], line, column });
  }
  return undefined;
}

function checkApache(text: string): FileFinding[] {
  const findings: FileFinding[] = [];
  const sections: ConfiguredHeader[][] = [[]];
  const finished: ConfiguredHeader[][] = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const column = line.length - line.trimStart().length + 1;
    if (trimmed.startsWith('</')) {
      if (sections.length > 1) finished.push(sections.pop() ?? []);
      continue;
    }
    if (trimmed.startsWith('<')) {
      sections.push([]);
      continue;
    }
    // Only the directives this check reads are split into words.
    if (!apacheDirectives.has(/^\S+/.exec(trimmed)?.[0].toLowerCase() ?? '')) continue;
    const finding = checkApacheDirective(apacheWords(trimmed), index + 1, column, sections[sections.length - 1]);
    if (finding) findings.push(finding);
  }
  for (const headers of [...finished, ...sections]) findings.push(...checkConfiguredHeaders(headers));
  return findings;
}

function checkWebServerConfig(text: string): FileFinding[] {
  return [...checkNginx(text), ...checkApache(text)].sort((first, second) => first.line - second.line);
}

export { checkWebServerConfig, isWebServerConfig };

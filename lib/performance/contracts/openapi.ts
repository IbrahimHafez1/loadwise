// Breaking changes between two versions of an OpenAPI 3 or Swagger 2 JSON document.
import path from 'node:path';
import { ts } from '../engine/compiler.js';
import type { Node } from 'typescript';
import type { ContractFinding, ContractSide } from '../types/contract-findings.js';
import type { SourcePosition } from '../types/source-position.js';

type HttpMethod = 'get' | 'put' | 'post' | 'delete' | 'options' | 'head' | 'patch';

/**
 * Any part of an OpenAPI 3 or Swagger 2 document that is read: a schema, parameter, response or
 * request body.
 */
interface OpenApiNode {
  $ref?: string;
  type?: string | string[];
  items?: OpenApiNode;
  properties?: Record<string, OpenApiNode>;
  allOf?: OpenApiNode[];
  /** A list of property names on a schema, a flag on a parameter or request body. */
  required?: string[] | boolean;
  readOnly?: boolean;
  enum?: unknown[];
  in?: string;
  name?: string;
  schema?: OpenApiNode;
  content?: Record<string, OpenApiNode>;
  responses?: Record<string, OpenApiNode>;
  requestBody?: OpenApiNode;
  parameters?: OpenApiNode[];
}

type PathItem = OpenApiNode & Partial<Record<HttpMethod, OpenApiNode>>;

interface OpenApiDocument {
  openapi?: string;
  paths?: Record<string, PathItem>;
  webhooks?: Record<string, PathItem>;
}

interface ResolvedNode {
  schema: OpenApiNode | undefined;
  segments: string[];
}

interface FlattenState {
  fields?: Map<string, FlatField>;
  prefix?: string;
  depth?: number;
  seen?: Set<OpenApiNode>;
  parentReadOnly?: boolean;
}

interface SchemaSource {
  document: OpenApiSources;
  rawSchema: OpenApiNode | undefined;
  segments: string[];
}

/** One field of a flattened object schema, keyed by its dotted path. */
interface FlatField {
  type: SchemaType;
  required: boolean;
  readOnly: boolean;
  enumValues: unknown[] | undefined;
  segments: string[];
}

interface ResponsePart {
  status: string;
  schema: OpenApiNode;
  segments: string[];
}

interface BodyPart {
  schema?: OpenApiNode;
  segments: string[];
  required: boolean;
  requiredSegments: string[];
  /** The body could not be resolved, so nothing is known about it. */
  unknown: boolean;
}

interface ParameterPart {
  label: string;
  required: boolean;
  type: SchemaType;
  enumValues: unknown[] | undefined;
  segments: string[];
}

interface OperationPart {
  document: OpenApiSources;
  responses: ResponsePart[];
  body: BodyPart | undefined;
  parameters: Map<string, ParameterPart>;
}

type Locator = (segments: readonly string[]) => SourcePosition;

type OpenApiReport = (ruleId: string, side: ContractSide, segments: readonly string[], message: string) => void;

interface OpenApiReferenceOptions {
  entryFile: string;
  readDocument: (side: ContractSide, file: string) => string | null;
  onUnresolved: (side: ContractSide, fromFile: string, reference: string) => void;
}

interface OpenApiSource {
  value: OpenApiDocument;
  locate: Locator;
}

interface OpenApiSources {
  entryFile: string;
  entry: OpenApiSource;
  read: (file: string) => OpenApiSource | undefined;
  unresolved: (file: string, reference: string) => void;
}

interface ComparisonContext {
  report: OpenApiReport;
  label: string;
}

const httpMethods: readonly HttpMethod[] = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch'];
const maxSchemaDepth = 8;
const jsonSchemaTypes = new Set(['array', 'boolean', 'integer', 'null', 'number', 'object', 'string']);

type SchemaType = string | SchemaType[] | { items: SchemaType };

function lineStarts(text: string) {
  const starts = [0];
  for (let index = 0; index < text.length; index++) {
    if (text.charCodeAt(index) === 10) starts.push(index + 1);
  }
  return starts;
}

// Binary search over the line starts, so locating every finding does not rescan the document.
function lineIndex(starts: readonly number[], position: number): SourcePosition {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (starts[middle] <= position) low = middle;
    else high = middle - 1;
  }
  return { line: low + 1, column: position - starts[low] + 1 };
}

// Maps a path of keys in the document to a line and column, falling back to the deepest key that
// exists.
function createLocator(text: string) {
  const sourceFile = ts.parseJsonText('document.json', text);
  const root = sourceFile.statements[0]?.expression;
  const starts = lineStarts(text);
  return function locate(segments: readonly string[]): SourcePosition {
    let node: Node | undefined = root;
    for (const segment of segments) {
      const child = childNode(node, segment);
      if (!child) break;
      node = child;
    }
    return lineIndex(starts, node ? node.getStart(sourceFile) : 0);
  };
}

function childNode(node: Node | undefined, segment: string): Node | undefined {
  if (node && ts.isObjectLiteralExpression(node)) {
    for (const property of node.properties) {
      if (!ts.isPropertyAssignment(property)) continue;
      const name = property.name;
      if ((ts.isStringLiteral(name) || ts.isIdentifier(name)) && name.text === segment) return property.initializer;
    }
    return undefined;
  }
  if (node && ts.isArrayLiteralExpression(node)) return node.elements[Number(segment)];
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isOpenApiNode(value: unknown): value is OpenApiNode {
  return isRecord(value);
}

function createSources(text: string, side: ContractSide, options: OpenApiReferenceOptions | undefined): OpenApiSources {
  const parse = (source: string): OpenApiSource => {
    const value: OpenApiDocument = JSON.parse(source);
    let locate: Locator | undefined;
    return { value, locate: (segments) => (locate ??= createLocator(source))(segments) };
  };
  const entry = parse(text);
  const entryFile = options?.entryFile ?? '';
  const sources = new Map<string, OpenApiSource | undefined>([[entryFile, entry]]);
  return {
    entryFile,
    entry,
    read(file) {
      if (!sources.has(file)) {
        try {
          const source = options?.readDocument(side, file);
          sources.set(file, source == null ? undefined : parse(source));
        } catch {
          sources.set(file, undefined);
        }
      }
      return sources.get(file);
    },
    unresolved: (fromFile, reference) => options?.onUnresolved(side, fromFile, reference),
  };
}

function localReferencePath(fromFile: string, resource: string): string | undefined {
  // Decode each component without introducing new separators or Windows path syntax.
  const parts = resource.split('/').map((part) => decodeURIComponent(part));
  if (resource.startsWith('/') || parts.some((part) => /[/:\\?\0]/.test(part))) return undefined;
  const file = path.posix.join(path.posix.dirname(fromFile), ...parts);
  if (file !== '..' && !file.startsWith('../')) return file;
}

function resolveReference(document: OpenApiSources, fromFile: string, reference: string) {
  const fragmentStart = reference.indexOf('#');
  const resource = fragmentStart < 0 ? reference : reference.slice(0, fragmentStart);
  const fragment = fragmentStart < 0 ? '' : reference.slice(fragmentStart + 1);
  let file: string | undefined;
  let pointer: string;
  try {
    file = resource ? localReferencePath(fromFile, resource) : fromFile;
    pointer = decodeURIComponent(fragment);
  } catch {
    return undefined;
  }
  if (file === undefined || (pointer && !pointer.startsWith('/'))) return undefined;
  const segments = pointer
    ? pointer
        .slice(1)
        .split('/')
        .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'))
    : [];
  let value: unknown = document.read(file)?.value;
  for (const segment of segments) {
    value = isRecord(value) && Object.hasOwn(value, segment) ? value[segment] : undefined;
  }
  return isOpenApiNode(value) ? { value, segments: [file, ...segments] } : undefined;
}

function resolveSchema(document: OpenApiSources, schema: OpenApiNode | undefined, segments: string[]): ResolvedNode {
  if (typeof schema?.$ref !== 'string') return { schema, segments };
  const seen = new Set<OpenApiNode>();
  while (typeof schema?.$ref === 'string') {
    const target = resolveReference(document, segments[0], schema.$ref);
    if (!target || seen.has(schema)) {
      document.unresolved(segments[0], schema.$ref);
      return { schema: undefined, segments };
    }
    seen.add(schema);
    schema = target.value;
    segments = target.segments;
  }
  return { schema, segments };
}

function schemaType(
  document: OpenApiSources,
  rawSchema: OpenApiNode | undefined,
  segments: string[],
  seen = new Set<OpenApiNode>(),
): SchemaType {
  const { schema, segments: schemaSegments } = resolveSchema(document, rawSchema, segments);
  if (!schema || seen.has(schema)) return 'any';
  seen.add(schema);
  try {
    const arrayType = () => ({ items: schemaType(document, schema.items, [...schemaSegments, 'items'], seen) });
    if (schema.type === 'array') return arrayType();
    if (Array.isArray(schema.type)) {
      const kinds = [...new Set(schema.type)].sort();
      if (!kinds.length || kinds.some((kind) => !jsonSchemaTypes.has(kind))) return 'any';
      return kinds.map((kind) => (kind === 'array' ? arrayType() : kind));
    }
    if (typeof schema.type === 'string') return schema.type;
    return schema.properties ? 'object' : 'any';
  } finally {
    seen.delete(schema);
  }
}

interface SchemaPart {
  schema: OpenApiNode;
  segments: string[];
}

function compositeParts(
  document: OpenApiSources,
  schema: OpenApiNode | undefined,
  segments: string[],
  seen: Set<OpenApiNode>,
) {
  const parts: SchemaPart[] = [];
  const collect = (rawSchema: OpenApiNode | undefined, rawSegments: string[]): void => {
    const resolved = resolveSchema(document, rawSchema, rawSegments);
    if (!resolved.schema || seen.has(resolved.schema)) return;
    seen.add(resolved.schema);
    parts.push({ schema: resolved.schema, segments: resolved.segments });
    (resolved.schema.allOf ?? []).forEach((member, index) =>
      collect(member, [...resolved.segments, 'allOf', String(index)]),
    );
  };
  collect(schema, segments);
  return parts;
}

// Flattens an object schema to `field.path` -> { type, required, enumValues, segments }. oneOf and
// anyOf are not walked.
function flattenSchema(
  { document, rawSchema, segments }: SchemaSource,
  {
    fields = new Map<string, FlatField>(),
    prefix = '',
    depth = 0,
    seen = new Set<OpenApiNode>(),
    parentReadOnly = false,
  }: FlattenState = {},
): Map<string, FlatField> {
  if (depth > maxSchemaDepth) return fields;
  const { schema, segments: schemaSegments } = resolveSchema(document, rawSchema, segments);
  if (!schema || seen.has(schema)) return fields;
  const typeSet = Array.isArray(schema.type) ? schema.type : undefined;
  if (schema.type === 'array' || typeSet?.includes('array')) {
    const arrayAncestors = new Set(seen);
    arrayAncestors.add(schema);
    flattenSchema(
      { document, rawSchema: schema.items, segments: [...schemaSegments, 'items'] },
      { fields, prefix: `${prefix}[]`, depth: depth + 1, seen: arrayAncestors, parentReadOnly },
    );
    if (!typeSet?.includes('object')) return fields;
  }
  const visited = new Set(seen);
  const parts = compositeParts(document, schema, schemaSegments, visited);
  const required = new Set(parts.flatMap((part) => (Array.isArray(part.schema.required) ? part.schema.required : [])));
  // allOf composes definitions, so any read-only member makes the property response-only whatever the order.
  const readOnlyNames = new Set(
    parts.flatMap((part) =>
      Object.entries(part.schema.properties ?? {})
        .filter(
          ([name, property]) =>
            resolveSchema(document, property, [...part.segments, 'properties', name]).schema?.readOnly === true,
        )
        .map(([name]) => name),
    ),
  );
  for (const part of parts) {
    for (const [name, property] of Object.entries(part.schema.properties ?? {})) {
      const propertySegments = [...part.segments, 'properties', name];
      const resolved = resolveSchema(document, property, propertySegments);
      const fieldPath = prefix ? `${prefix}.${name}` : name;
      const readOnly = parentReadOnly || readOnlyNames.has(name);
      fields.set(fieldPath, {
        type: schemaType(document, resolved.schema, resolved.segments),
        required: required.has(name),
        readOnly,
        enumValues: resolved.schema?.enum,
        segments: resolved.segments[0] === propertySegments[0] ? propertySegments : resolved.segments,
      });
      flattenSchema(
        { document, rawSchema: property, segments: propertySegments },
        { fields, prefix: fieldPath, depth: depth + 1, seen: visited, parentReadOnly: readOnly },
      );
    }
  }
  return fields;
}

function pickContent(content: Record<string, OpenApiNode> | undefined) {
  if (!content || typeof content !== 'object') return undefined;
  const mime = Object.keys(content).find((name) => name.includes('json')) ?? Object.keys(content)[0];
  return mime ? { schema: content[mime]?.schema, key: ['content', mime, 'schema'] } : undefined;
}

function successResponses(document: OpenApiSources, operation: OpenApiNode, operationSegments: string[]) {
  const responses: ResponsePart[] = [];
  for (const [status, rawResponse] of Object.entries(operation.responses ?? {})) {
    if (!status.startsWith('2')) continue;
    const response = resolveSchema(document, rawResponse, [...operationSegments, 'responses', status]);
    const content = pickContent(response.schema?.content);
    const schema = content?.schema ?? response.schema?.schema;
    const key = content ? content.key : ['schema'];
    if (schema) responses.push({ status, schema, segments: [...response.segments, ...key] });
  }
  return responses;
}

function requestBodySchema(
  document: OpenApiSources,
  pathItem: PathItem,
  operation: OpenApiNode,
  pathSegments: string[],
  operationSegments: string[],
): BodyPart | undefined {
  if (operation.requestBody) {
    const body = resolveSchema(document, operation.requestBody, [...operationSegments, 'requestBody']);
    if (!body.schema) return { unknown: true, segments: [], required: false, requiredSegments: [] };
    const content = pickContent(body.schema.content);
    return {
      schema: content?.schema,
      segments: [...body.segments, ...(content?.key ?? [])],
      required: body.schema.required === true,
      requiredSegments: [...body.segments, 'required'],
      unknown: false,
    };
  }
  // Swagger 2 operations can inherit the body parameter from their path item.
  const owners: [{ parameters?: OpenApiNode[] }, string[]][] = [
    [operation, operationSegments],
    [pathItem, pathSegments],
  ];
  for (const [owner, segments] of owners) {
    for (const [index, parameter] of (owner.parameters ?? []).entries()) {
      const body = resolveSchema(document, parameter, [...segments, 'parameters', String(index)]);
      if (!body.schema) return { unknown: true, segments: [], required: false, requiredSegments: [] };
      if (body.schema.in === 'body')
        return {
          schema: body.schema.schema,
          segments: [...body.segments, 'schema'],
          required: body.schema.required === true,
          requiredSegments: [...body.segments, 'required'],
          unknown: false,
        };
    }
  }
}

function parameterMap(
  document: OpenApiSources,
  pathItem: PathItem,
  operation: OpenApiNode,
  pathSegments: string[],
  operationSegments: string[],
) {
  const parameters = new Map<string, ParameterPart>();
  const owners: [{ parameters?: OpenApiNode[] }, string[]][] = [
    [pathItem, pathSegments],
    [operation, operationSegments],
  ];
  for (const [owner, ownerSegments] of owners) {
    (owner.parameters ?? []).forEach((rawParameter, index) => {
      const segments = [...ownerSegments, 'parameters', String(index)];
      const resolved = resolveSchema(document, rawParameter, segments);
      const parameter = resolved.schema;
      if (!parameter || parameter.in === 'body') return;
      const schema = parameter.schema
        ? resolveSchema(document, parameter.schema, [...resolved.segments, 'schema'])
        : resolved;
      parameters.set(`${parameter.in}:${parameter.name}`, {
        label: `${parameter.in} parameter "${parameter.name}"`,
        required: parameter.required === true || parameter.in === 'path',
        type: schemaType(document, schema.schema, schema.segments),
        enumValues: schema.schema?.enum ?? parameter.enum,
        segments: resolved.segments,
      });
    });
  }
  return parameters;
}

function removedValues(oldValues: unknown, newValues: unknown) {
  if (!Array.isArray(oldValues) || !Array.isArray(newValues)) return [];
  return oldValues.filter((value) => !newValues.includes(value));
}

// Every integer is a number, so `number` accepts all `integer` values (also as array items).
function acceptsAll(widerType: SchemaType, narrowerType: SchemaType): boolean {
  if (Array.isArray(narrowerType)) return narrowerType.every((member) => acceptsAll(widerType, member));
  if (Array.isArray(widerType)) return widerType.some((member) => acceptsAll(member, narrowerType));
  if (widerType === narrowerType || (widerType === 'number' && narrowerType === 'integer')) return true;
  return (
    typeof widerType === 'object' && typeof narrowerType === 'object' && acceptsAll(widerType.items, narrowerType.items)
  );
}

function displayType(type: SchemaType): string {
  if (Array.isArray(type)) return type.map(displayType).join(' | ');
  return typeof type === 'string' ? type : `array<${displayType(type.items)}>`;
}

// Widening a request type and narrowing a response type keep old clients working.
function requestTypeBreaks(oldType: SchemaType, newType: SchemaType) {
  return oldType !== 'any' && newType !== 'any' && !acceptsAll(newType, oldType);
}

function responseTypeBreaks(oldType: SchemaType, newType: SchemaType) {
  return requestTypeBreaks(newType, oldType);
}

function compareBodyType(
  { report, label }: ComparisonContext,
  bodyLabel: string,
  typeBreaks: (oldType: SchemaType, newType: SchemaType) => boolean,
  oldBody: SchemaSource,
  newBody: SchemaSource,
) {
  const oldType = schemaType(oldBody.document, oldBody.rawSchema, oldBody.segments);
  const newRoot = resolveSchema(newBody.document, newBody.rawSchema, newBody.segments);
  const newType = schemaType(newBody.document, newRoot.schema, newRoot.segments);
  if (typeBreaks(oldType, newType)) {
    report(
      'api-type-changed',
      'new',
      newRoot.segments,
      `${bodyLabel} of ${label} changed type from ${displayType(oldType)} to ${displayType(newType)}.`,
    );
  }
}

function compareResponses(context: ComparisonContext, oldPart: OperationPart, newPart: OperationPart) {
  const { report, label } = context;
  for (const oldResponse of oldPart.responses) {
    const newResponse = newPart.responses.find((response) => response.status === oldResponse.status);
    if (!newResponse) continue;
    const oldBody = {
      document: oldPart.document,
      rawSchema: oldResponse.schema,
      segments: oldResponse.segments,
    };
    const newBody = {
      document: newPart.document,
      rawSchema: newResponse.schema,
      segments: newResponse.segments,
    };
    compareBodyType(context, `Response body (${oldResponse.status})`, responseTypeBreaks, oldBody, newBody);
    const oldFields = flattenSchema(oldBody);
    const newFields = flattenSchema(newBody);
    for (const [fieldPath, oldField] of oldFields) {
      const newField = newFields.get(fieldPath);
      if (!newField) {
        report(
          'api-removed-field',
          'old',
          oldField.segments,
          `Response field "${fieldPath}" of ${label} (${oldResponse.status}) was removed. Clients that read it get undefined or fail to parse the response.`,
        );
      } else if (responseTypeBreaks(oldField.type, newField.type)) {
        report(
          'api-type-changed',
          'new',
          newField.segments,
          `Response field "${fieldPath}" of ${label} changed type from ${displayType(oldField.type)} to ${displayType(newField.type)}. Clients that parse it as ${displayType(oldField.type)} break.`,
        );
      }
    }
  }
}

function compareRequestBody(context: ComparisonContext, oldPart: OperationPart, newPart: OperationPart) {
  const { report, label } = context;
  if (newPart.body?.required && !oldPart.body?.required && !oldPart.body?.unknown) {
    report(
      'api-required-input',
      'new',
      newPart.body.requiredSegments,
      `The request body of ${label} is now required. Clients that omit it are rejected.`,
    );
  }
  if (!oldPart.body?.schema || !newPart.body?.schema) return;
  const oldBody = {
    document: oldPart.document,
    rawSchema: oldPart.body.schema,
    segments: oldPart.body.segments,
  };
  const newBody = {
    document: newPart.document,
    rawSchema: newPart.body.schema,
    segments: newPart.body.segments,
  };
  compareBodyType(context, 'Request body', requestTypeBreaks, oldBody, newBody);
  const oldFields = flattenSchema(oldBody);
  const newFields = flattenSchema(newBody);
  for (const [fieldPath, newField] of newFields) {
    const oldField = oldFields.get(fieldPath);
    const parentPath = fieldPath.replace(/\.?[^.]+$/, '');
    if (!oldField && parentPath && !oldFields.has(parentPath)) continue;
    // A descendant of an optional read-only object only inherits writability; the object itself decides whether it is sent.
    if (oldField?.readOnly && oldFields.get(parentPath)?.readOnly) continue;
    if (newField.required && !newField.readOnly && !(oldField?.required && !oldField.readOnly)) {
      report(
        'api-required-input',
        'new',
        newField.segments,
        `Request field "${fieldPath}" of ${label} is now required. Clients that do not send it get a 400 response.`,
      );
    } else if (oldField && requestTypeBreaks(oldField.type, newField.type)) {
      report(
        'api-type-changed',
        'new',
        newField.segments,
        `Request field "${fieldPath}" of ${label} changed type from ${displayType(oldField.type)} to ${displayType(newField.type)}. Clients that send ${displayType(oldField.type)} are rejected.`,
      );
    }
    const removed = removedValues(oldField?.enumValues, newField.enumValues);
    if (removed.length) {
      report(
        'api-enum-value-removed',
        'new',
        newField.segments,
        `Request field "${fieldPath}" of ${label} no longer accepts ${removed.map((value) => JSON.stringify(value)).join(', ')}. Clients that send it are rejected.`,
      );
    }
  }
}

function compareParameters({ report, label }: ComparisonContext, oldPart: OperationPart, newPart: OperationPart) {
  for (const [key, newParameter] of newPart.parameters) {
    const oldParameter = oldPart.parameters.get(key);
    if (newParameter.required && !oldParameter?.required) {
      report(
        'api-required-input',
        'new',
        newParameter.segments,
        `The ${newParameter.label} of ${label} is now required. Clients that omit it get a 400 response.`,
      );
    } else if (oldParameter && requestTypeBreaks(oldParameter.type, newParameter.type)) {
      report(
        'api-type-changed',
        'new',
        newParameter.segments,
        `The ${newParameter.label} of ${label} changed type from ${displayType(oldParameter.type)} to ${displayType(newParameter.type)}. Clients that send ${displayType(oldParameter.type)} are rejected.`,
      );
    }
    const removed = removedValues(oldParameter?.enumValues, newParameter.enumValues);
    if (removed.length) {
      report(
        'api-enum-value-removed',
        'new',
        newParameter.segments,
        `The ${newParameter.label} of ${label} no longer accepts ${removed.map((value) => JSON.stringify(value)).join(', ')}. Clients that send it are rejected.`,
      );
    }
  }
}

function compareOperation(context: ComparisonContext, oldPart: OperationPart, newPart: OperationPart) {
  compareResponses(context, oldPart, newPart);
  compareRequestBody(context, oldPart, newPart);
  compareParameters(context, oldPart, newPart);
}

function operationParts(
  document: OpenApiSources,
  pathItem: PathItem,
  operation: OpenApiNode,
  pathSegments: string[],
  operationSegments: string[],
): OperationPart {
  return {
    document,
    responses: successResponses(document, operation, operationSegments),
    body: requestBodySchema(document, pathItem, operation, pathSegments, operationSegments),
    parameters: parameterMap(document, pathItem, operation, pathSegments, operationSegments),
  };
}

// Returns findings { ruleId, side: 'old' | 'new', line, column, message }; `side` says which text
// the line is in.
function compareOpenApi(oldText: string, newText: string, options?: OpenApiReferenceOptions): ContractFinding[] {
  const oldDocument = createSources(oldText, 'old', options);
  const newDocument = createSources(newText, 'new', options);
  const sources = { old: oldDocument, new: newDocument };
  const findings: ContractFinding[] = [];
  const report: OpenApiReport = (ruleId, side, [file, ...segments], message) => {
    const position = sources[side].read(file)?.locate(segments);
    if (position) findings.push({ ruleId, side, ...position, message, ...(options ? { file } : {}) });
  };
  for (const [pathName, rawOldItem] of Object.entries(oldDocument.entry.value.paths ?? {})) {
    const pathSegments = [oldDocument.entryFile, 'paths', pathName];
    const oldPath = resolveSchema(oldDocument, rawOldItem, pathSegments);
    const oldItem: PathItem | undefined = oldPath.schema;
    if (!oldItem) continue;
    const rawNewItem = newDocument.entry.value.paths?.[pathName];
    const newPath = resolveSchema(newDocument, rawNewItem, pathSegments);
    const newItem: PathItem | undefined = newPath.schema;
    if (rawNewItem && !newItem) continue;
    for (const method of httpMethods) {
      const oldOperation = oldItem[method];
      if (!oldOperation) continue;
      const label = `${method.toUpperCase()} ${pathName}`;
      const operationSegments = [...oldPath.segments, method];
      const newOperation = newItem?.[method];
      if (!newItem || !newOperation) {
        report(
          'api-removed-operation',
          'old',
          operationSegments,
          `Operation ${label} was removed. Clients that call it get 404 or 405.`,
        );
        continue;
      }
      compareOperation(
        { report, label },
        operationParts(oldDocument, oldItem, oldOperation, oldPath.segments, operationSegments),
        operationParts(newDocument, newItem, newOperation, newPath.segments, [...newPath.segments, method]),
      );
    }
  }
  if (oldDocument.entry.value.openapi?.startsWith('3.1.')) {
    const newWebhooks = newDocument.entry.value.openapi?.startsWith('3.1.')
      ? newDocument.entry.value.webhooks
      : undefined;
    for (const [name, rawOldItem] of Object.entries(oldDocument.entry.value.webhooks ?? {})) {
      const oldPath = resolveSchema(oldDocument, rawOldItem, [oldDocument.entryFile, 'webhooks', name]);
      const oldItem: PathItem | undefined = oldPath.schema;
      if (!oldItem) continue;
      const rawNewItem = newWebhooks?.[name];
      const newPath = resolveSchema(newDocument, rawNewItem, [newDocument.entryFile, 'webhooks', name]);
      const newItem: PathItem | undefined = newPath.schema;
      if (rawNewItem && !newItem) continue;
      for (const method of httpMethods) {
        if (!oldItem[method] || newItem?.[method]) continue;
        report(
          'api-removed-operation',
          'old',
          [...oldPath.segments, method],
          `Webhook ${method.toUpperCase()} ${name} was removed. Clients that rely on it stop receiving events.`,
        );
      }
    }
  }
  return findings;
}

export { compareOpenApi };

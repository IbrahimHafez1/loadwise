// Breaking changes between two versions of an OpenAPI 3 or Swagger 2 JSON document.
import {
  createOpenApiReporter,
  createSources,
  forbiddenSchema,
  httpMethods,
  resolveNode,
  resolvePathItem,
  resolveSchema,
  unknownSchema,
  unrestrictedSchema,
} from './openapi-sources.js';
import type {
  OpenApiNode,
  OpenApiReferenceOptions,
  OpenApiReport,
  OpenApiSchema,
  OpenApiSources,
  PathItem,
} from './openapi-sources.js';
import type { ContractFinding } from '../types/contract-findings.js';

// A null segment is traversal into array items. Strings always denote literal property names.
type FieldPath = readonly (string | null)[];

interface FlattenState {
  flattened?: FlattenedFields;
  prefix?: FieldPath;
  depth?: number;
  seen?: Set<OpenApiNode>;
  parentReadOnly?: boolean;
  branches?: string[];
}

interface FlattenedFields {
  fields: Map<string, FlatField>;
  excludedBranches: Set<string>;
  itemObjects: Set<string>;
}

interface SchemaSource {
  document: OpenApiSources;
  rawSchema: OpenApiSchema | undefined;
  segments: string[];
}

/** One field of a flattened object schema, keyed by its structured path. */
interface FlatField {
  label: string;
  parentKey?: string;
  type: SchemaType;
  required: boolean;
  readOnly: boolean;
  enumValues: unknown[] | undefined;
  segments: string[];
  branches: string[];
}

interface ResponsePart {
  status: string;
  schema: OpenApiSchema;
  segments: string[];
}

interface BodyPart {
  schema?: OpenApiSchema;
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
  typeSegments: string[];
  enumSegments: string[];
}

interface OperationPart {
  document: OpenApiSources;
  responses: ResponsePart[];
  body: BodyPart | undefined;
  parameters: Map<string, ParameterPart>;
}

interface ComparisonContext {
  report: OpenApiReport;
  label: string;
}

const maxSchemaDepth = 8;
const jsonSchemaTypes = new Set(['array', 'boolean', 'integer', 'null', 'number', 'object', 'string']);
const opaqueSchemaKeywords = ['allOf', 'anyOf', 'oneOf', 'not', 'if', 'const', 'enum', '$dynamicRef'];

type SchemaType = string | SchemaType[] | { items: SchemaType };

function jsonValueKind(value: unknown) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number' && Number.isInteger(value)) return 'integer';
  return typeof value;
}

function explicitSchemaKinds(document: OpenApiSources, schema: OpenApiNode) {
  if (schema.type === undefined) return undefined;
  const kinds = new Set(Array.isArray(schema.type) ? schema.type : [schema.type]);
  if (typeof schema.type === 'string' && schema.nullable && document.entry.value.openapi?.startsWith('3.0.')) {
    kinds.add('null');
  }
  if (!kinds.size || (Array.isArray(schema.type) && [...kinds].some((kind) => !jsonSchemaTypes.has(kind)))) {
    return ['any'];
  }
  if (!Array.isArray(schema.enum)) return [...kinds].sort();
  const matching = schema.enum
    .map(jsonValueKind)
    .filter((kind) => kinds.has(kind) || (kind === 'integer' && kinds.has('number')));
  return [...new Set(matching)].sort();
}

function schemaType(
  document: OpenApiSources,
  rawSchema: OpenApiSchema | undefined,
  segments: string[],
  seen = new Set<OpenApiNode>(),
): SchemaType {
  const { schema, segments: schemaSegments } = resolveSchema(document, rawSchema, segments);
  if (!schema || schema === unknownSchema || seen.has(schema)) return 'any';
  if (schema === unrestrictedSchema) return 'unrestricted';
  if (schema === forbiddenSchema) return 'never';
  seen.add(schema);
  try {
    const arrayType = () => {
      if (Object.hasOwn(schema, 'prefixItems')) return { items: 'any' };
      if (schema.items === undefined && document.jsonSchema31) return { items: 'unrestricted' };
      return { items: schemaType(document, schema.items, [...schemaSegments, 'items'], seen) };
    };
    const kinds = explicitSchemaKinds(document, schema);
    if (kinds) {
      if (!kinds.length) return 'never';
      const types = kinds.map((kind) => (kind === 'array' ? arrayType() : kind));
      return types.length === 1 ? types[0] : types;
    }
    if (document.jsonSchema31) {
      return opaqueSchemaKeywords.some((keyword) => Object.hasOwn(schema, keyword)) ? 'any' : 'unrestricted';
    }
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
  const collect = (rawSchema: OpenApiSchema | undefined, rawSegments: string[]): void => {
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

function displayFieldPath(path: FieldPath): string {
  let label = '';
  for (const segment of path) {
    if (segment === null) label += '[]';
    else if (!segment || /[.[\]]/.test(segment)) label += `[${JSON.stringify(segment)}]`;
    else label += label ? `.${segment}` : segment;
  }
  return label;
}

// Flattens object and array fields without conflating an item's path with a literal property name.
// oneOf and anyOf are not walked.
function flattenSchema(
  { document, rawSchema, segments }: SchemaSource,
  {
    flattened = { fields: new Map(), excludedBranches: new Set(), itemObjects: new Set() },
    prefix = [],
    depth = 0,
    seen = new Set<OpenApiNode>(),
    parentReadOnly = false,
    branches = [],
  }: FlattenState = {},
): FlattenedFields {
  if (depth > maxSchemaDepth) return flattened;
  const { schema, segments: schemaSegments } = resolveSchema(document, rawSchema, segments);
  if (!schema || seen.has(schema)) return flattened;
  const typeSet =
    schema === forbiddenSchema || schema === unknownSchema
      ? []
      : typeof schema.type === 'string'
        ? [schema.type]
        : schema.type;
  const prefixKey = JSON.stringify(prefix);
  const arrayBranch = `array:${prefixKey}`;
  const objectBranch = `object:${prefixKey}`;
  if (typeSet && !typeSet.includes('array')) flattened.excludedBranches.add(arrayBranch);
  if (typeSet && !typeSet.includes('object')) flattened.excludedBranches.add(objectBranch);
  if (typeSet?.includes('array')) {
    const arrayAncestors = new Set(seen);
    arrayAncestors.add(schema);
    flattenSchema(
      { document, rawSchema: schema.items, segments: [...schemaSegments, 'items'] },
      {
        flattened,
        prefix: [...prefix, null],
        depth: depth + 1,
        seen: arrayAncestors,
        parentReadOnly,
        branches: [...branches, arrayBranch],
      },
    );
  }
  if (typeSet && !typeSet.includes('object')) return flattened;
  if (prefix.at(-1) === null) flattened.itemObjects.add(prefixKey);
  const objectBranches = [...branches, objectBranch];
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
      const fieldPath = [...prefix, name];
      const readOnly = parentReadOnly || readOnlyNames.has(name);
      flattened.fields.set(JSON.stringify(fieldPath), {
        label: displayFieldPath(fieldPath),
        parentKey: prefix.length ? prefixKey : undefined,
        type: schemaType(document, resolved.schema, resolved.segments),
        required: required.has(name),
        readOnly,
        enumValues: resolved.schema?.enum,
        segments: resolved.segments[0] === propertySegments[0] ? propertySegments : resolved.segments,
        branches: objectBranches,
      });
      flattenSchema(
        { document, rawSchema: property, segments: propertySegments },
        {
          flattened,
          prefix: fieldPath,
          depth: depth + 1,
          seen: visited,
          parentReadOnly: readOnly,
          branches: objectBranches,
        },
      );
    }
  }
  return flattened;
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
    const response = resolveNode(document, rawResponse, [...operationSegments, 'responses', status]);
    const content = pickContent(response.schema?.content);
    const schema = content?.schema ?? response.schema?.schema;
    const key = content ? content.key : ['schema'];
    if (schema !== undefined) responses.push({ status, schema, segments: [...response.segments, ...key] });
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
    const body = resolveNode(document, operation.requestBody, [...operationSegments, 'requestBody']);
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
      const body = resolveNode(document, parameter, [...segments, 'parameters', String(index)]);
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
      const resolved = resolveNode(document, rawParameter, segments);
      const parameter = resolved.schema;
      if (!parameter || parameter.in === 'body') return;
      const schema =
        parameter.schema !== undefined
          ? resolveSchema(document, parameter.schema, [...resolved.segments, 'schema'])
          : resolved;
      parameters.set(`${parameter.in}:${parameter.name}`, {
        label: `${parameter.in} parameter "${parameter.name}"`,
        required: parameter.required === true || parameter.in === 'path',
        type: schemaType(document, schema.schema, schema.segments),
        enumValues: schema.schema?.enum ?? parameter.enum,
        segments: resolved.segments,
        typeSegments: [...schema.segments, 'type'],
        enumSegments: [...(schema.schema?.enum === undefined ? resolved.segments : schema.segments), 'enum'],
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
  if (widerType === 'unrestricted' || narrowerType === 'never' || widerType === 'any' || narrowerType === 'any') {
    return true;
  }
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
    const { fields: oldFields } = flattenSchema(oldBody);
    const { fields: newFields, excludedBranches } = flattenSchema(newBody);
    for (const [fieldKey, oldField] of oldFields) {
      if (oldField.branches.some((branch) => excludedBranches.has(branch))) continue;
      const newField = newFields.get(fieldKey);
      if (!newField) {
        report(
          'api-removed-field',
          'old',
          oldField.segments,
          `Response field "${oldField.label}" of ${label} (${oldResponse.status}) was removed. Clients that read it get undefined or fail to parse the response.`,
        );
      } else if (responseTypeBreaks(oldField.type, newField.type)) {
        report(
          'api-type-changed',
          'new',
          newField.segments,
          `Response field "${newField.label}" of ${label} changed type from ${displayType(oldField.type)} to ${displayType(newField.type)}. Clients that parse it as ${displayType(oldField.type)} break.`,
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
  if (oldPart.body?.schema === undefined || newPart.body?.schema === undefined) return;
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
  const { fields: oldFields, excludedBranches, itemObjects } = flattenSchema(oldBody);
  const { fields: newFields } = flattenSchema(newBody);
  for (const [fieldKey, newField] of newFields) {
    if (newField.branches.some((branch) => excludedBranches.has(branch))) continue;
    const oldField = oldFields.get(fieldKey);
    const oldParent = newField.parentKey === undefined ? undefined : oldFields.get(newField.parentKey);
    if (!oldField && newField.parentKey !== undefined && !oldParent && !itemObjects.has(newField.parentKey)) continue;
    // A descendant of an optional read-only object only inherits writability; the object itself decides whether it is sent.
    if (oldField?.readOnly && oldParent?.readOnly) continue;
    if (newField.required && !newField.readOnly && !(oldField?.required && !oldField.readOnly)) {
      report(
        'api-required-input',
        'new',
        newField.segments,
        `Request field "${newField.label}" of ${label} is now required. Clients that do not send it get a 400 response.`,
      );
    } else if (oldField && requestTypeBreaks(oldField.type, newField.type)) {
      report(
        'api-type-changed',
        'new',
        newField.segments,
        `Request field "${newField.label}" of ${label} changed type from ${displayType(oldField.type)} to ${displayType(newField.type)}. Clients that send ${displayType(oldField.type)} are rejected.`,
      );
    }
    const removed = removedValues(oldField?.enumValues, newField.enumValues);
    if (removed.length) {
      report(
        'api-enum-value-removed',
        'new',
        newField.segments,
        `Request field "${newField.label}" of ${label} no longer accepts ${removed.map((value) => JSON.stringify(value)).join(', ')}. Clients that send it are rejected.`,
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
        newParameter.typeSegments,
        `The ${newParameter.label} of ${label} changed type from ${displayType(oldParameter.type)} to ${displayType(newParameter.type)}. Clients that send ${displayType(oldParameter.type)} are rejected.`,
      );
    }
    const removed = removedValues(oldParameter?.enumValues, newParameter.enumValues);
    if (removed.length) {
      report(
        'api-enum-value-removed',
        'new',
        newParameter.enumSegments,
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

function comparePaths(oldDocument: OpenApiSources, newDocument: OpenApiSources, report: OpenApiReport) {
  for (const [pathName, rawOldItem] of Object.entries(oldDocument.entry.value.paths ?? {})) {
    const pathSegments = [oldDocument.entryFile, 'paths', pathName];
    const oldPath = resolvePathItem(oldDocument, rawOldItem, pathSegments);
    if (!oldPath) continue;
    const rawNewItem = newDocument.entry.value.paths?.[pathName];
    const newPath = resolvePathItem(newDocument, rawNewItem, pathSegments);
    if (rawNewItem && !newPath) continue;
    for (const method of httpMethods) {
      const oldOperation = oldPath.item[method];
      if (!oldOperation) continue;
      const label = `${method.toUpperCase()} ${pathName}`;
      const operationSegments = [...oldPath.segmentsFor(method), method];
      const newOperation = newPath?.item[method];
      if (!newPath || !newOperation) {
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
        operationParts(oldDocument, oldPath.item, oldOperation, oldPath.segmentsFor('parameters'), operationSegments),
        operationParts(newDocument, newPath.item, newOperation, newPath.segmentsFor('parameters'), [
          ...newPath.segmentsFor(method),
          method,
        ]),
      );
    }
  }
}

function compareWebhooks(oldDocument: OpenApiSources, newDocument: OpenApiSources, report: OpenApiReport) {
  if (!oldDocument.jsonSchema31) return;
  const newWebhooks = newDocument.jsonSchema31 ? newDocument.entry.value.webhooks : undefined;
  for (const [name, rawOldItem] of Object.entries(oldDocument.entry.value.webhooks ?? {})) {
    const oldPath = resolvePathItem(oldDocument, rawOldItem, [oldDocument.entryFile, 'webhooks', name]);
    if (!oldPath) continue;
    const rawNewItem = newWebhooks?.[name];
    const newPath = resolvePathItem(newDocument, rawNewItem, [newDocument.entryFile, 'webhooks', name]);
    if (rawNewItem && !newPath) continue;
    for (const method of httpMethods) {
      if (!oldPath.item[method] || newPath?.item[method]) continue;
      report(
        'api-removed-operation',
        'old',
        [...oldPath.segmentsFor(method), method],
        `Webhook ${method.toUpperCase()} ${name} was removed. Clients that rely on it stop receiving events.`,
      );
    }
  }
}

function compareOpenApi(oldText: string, newText: string, options?: OpenApiReferenceOptions): ContractFinding[] {
  const oldDocument = createSources(oldText, 'old', options);
  const newDocument = createSources(newText, 'new', options);
  const { report, locateFindings } = createOpenApiReporter({ old: oldDocument, new: newDocument }, options);
  comparePaths(oldDocument, newDocument, report);
  compareWebhooks(oldDocument, newDocument, report);
  return locateFindings();
}

export { compareOpenApi };

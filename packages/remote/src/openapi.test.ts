import type { OpenApiOperation, OpenApiOperationHint } from "./types/openapi.js";
import { describe, expect, it } from "vitest";
import { canonicalFromCli, canonicalFromObject, hasFileInput } from "@cofold/commands";
import { commandsFrom } from "./manifest.js";
import { manifestFromOpenApi } from "./openapi.js";

it("maps form bodies, required fields, query inputs, and stable path names", () => {
  const manifest = manifestFromOpenApi({ openapi: '3.1.0', paths: { '/clients/list': { post: {
    requestBody: { content: { 'application/x-www-form-urlencoded': { schema: { type: 'object', properties: {
      limit: { type: 'integer', minimum: 1 }, search: { type: 'string' },
    }, required: ['limit'] } } } },
  } } } });
  expect(manifest.commands[0]?.pattern).toEqual(['clients', 'list']);
  expect(manifest.commands[0]?.http.contentType).toBe('application/x-www-form-urlencoded');
  expect(manifest.commands[0]?.options?.[0]?.required).toBe(true);
});
it("reports unsupported operations instead of silently dropping their bodies", () => {
  const issues: unknown[] = [];
  const manifest = manifestFromOpenApi({ paths: { '/upload': { post: { requestBody: { content: { 'text/plain': {} } } } } } },
    { onUnsupported: (issue) => issues.push(issue) });
  expect(manifest.commands).toHaveLength(0);
  expect(issues).toHaveLength(1);
  expect(() => manifestFromOpenApi({ paths: { '/upload': { post: { requestBody: { content: { 'text/plain': {} } } } } } })).toThrow('text/plain');
});

describe("a multipart body", () => {
  type Content = NonNullable<NonNullable<OpenApiOperation["requestBody"]>["content"]>;
  const upload = (content: Content, hint?: OpenApiOperationHint) =>
    manifestFromOpenApi({ paths: { '/logo/upload': { post: { requestBody: { content }, ...(hint ? { 'x-cli': hint } : {}) } } } });
  const logo = { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, title: { type: 'string' } }, required: ['file'] } };
  const form = { schema: { type: 'object', properties: { title: { type: 'string' } } } };

  it("imports a file property as a path option, and lists it in the binding's files", () => {
    const command = upload({ 'multipart/form-data': logo }).commands[0]!;
    expect(command.http.contentType).toBe('multipart/form-data');
    expect(command.http.files).toEqual({ file: 'application/octet-stream' });
    expect(command.options?.[0]).toMatchObject({ name: '--file', value: 'PATH', required: true, schema: { type: 'string', format: 'file' } });
    expect(command.options?.[1]?.schema).toEqual({ type: 'string' });
    expect(hasFileInput(commandsFrom({ cofold: 1, program: { name: 't', version: '0' }, commands: [command] })[0]!)).toBe(true);
  });

  it("wins over a URL-encoded form that the same operation declares", () => {
    const command = upload({ 'application/x-www-form-urlencoded': form, 'multipart/form-data': logo }).commands[0]!;
    expect(command.http.contentType).toBe('multipart/form-data');
  });

  it("gives way to a hint that chooses the form", () => {
    const command = upload({ 'application/x-www-form-urlencoded': form, 'multipart/form-data': logo },
      { contentType: 'application/x-www-form-urlencoded' }).commands[0]!;
    expect(command.http.contentType).toBe('application/x-www-form-urlencoded');
    expect(command.http.files).toBeUndefined();
    expect(command.options?.map((option) => option.name)).toEqual(['--title']);
  });

  it("reports a hint that chooses a type the operation does not declare", () => {
    const issues: { reason: string }[] = [];
    manifestFromOpenApi({ paths: { '/logo/upload': { post: { requestBody: { content: { 'multipart/form-data': logo } } } } } },
      { hints: { 'post.logo.upload': { contentType: 'application/json' } }, onUnsupported: (issue) => issues.push(issue) });
    expect(issues.map((issue) => issue.reason)).toEqual(['The hint chooses application/json, which the operation does not declare']);
  });

  it("still refuses a binary value outside a multipart body", () => {
    const binary = { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } };
    expect(() => upload({ 'application/json': binary })).toThrow('Binary input requires a file upload transport');
    const nested = { schema: { type: 'object', properties: { meta: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } } } };
    expect(() => upload({ 'multipart/form-data': nested })).toThrow('Binary input requires a file upload transport');
  });

  it("takes a part type from the encoding, then contentMediaType, then the default", () => {
    const command = upload({ 'multipart/form-data': {
      schema: { type: 'object', properties: {
        encoded: { type: 'string', format: 'binary', contentMediaType: 'image/gif' },
        wildcard: { type: 'string', contentMediaType: 'image/png' },
        described: { type: 'string', contentMediaType: 'application/pdf' },
        plain: { type: 'string', format: 'binary' },
        many: { type: 'array', items: { type: 'string', contentMediaType: 'text/csv' } },
      } },
      encoding: { encoded: { contentType: 'image/jpeg, image/gif' }, wildcard: { contentType: 'image/*' } },
    } }).commands[0]!;
    expect(command.http.files).toEqual({
      encoded: 'image/jpeg', wildcard: 'image/png', described: 'application/pdf', plain: 'application/octet-stream', many: 'text/csv',
    });
    expect(command.options?.find((option) => option.name === '--many')?.schema).toEqual({ type: 'array', items: { type: 'string', format: 'file' } });
  });
});

it("preserves input defaults and structured values across CLI and object surfaces", async () => {
  const manifest = manifestFromOpenApi({ paths: { '/settings': { post: { requestBody: { content: {
    'application/json': { schema: { type: 'object', properties: {
      count: { type: 'integer', default: 3 }, enabled: { type: 'boolean' },
      tags: { type: 'array', items: { type: 'string' } },
    } } },
  } } } } } } as Parameters<typeof manifestFromOpenApi>[0]);
  const command = commandsFrom(manifest)[0]!;
  expect(await canonicalFromObject(command, { tags: ['one', 'two'] })).toEqual({ count: 3, tags: ['one', 'two'] });
  expect(await canonicalFromCli(command, { slots: {}, options: { '--tags': '["one"]', '--enabled': 'false' } }))
    .toEqual({ count: 3, tags: ['one'], enabled: false });
});


it("keeps Portuguese tags out of command words without changing the HTTP request", () => {
  const cases = [
    ['/shop_api/order_note/create', 'shopApiOrderNoteCreate', 'Observações do Pedido', ['shop-api', 'order-note', 'create']],
    ['/shop_api/payment/list_combo', 'shopApiPaymentListCombo', 'Pagamentos', ['shop-api', 'payment', 'list-combo']],
    ['/shop_api/order/list_info', 'shopApiOrderListInfo', 'Pedidos', ['shop-api', 'order', 'list-info']],
  ] as const;
  for (const [path, operationId, tag, pattern] of cases) {
    const manifest = manifestFromOpenApi({ paths: { [path]: { post: { operationId, tags: [tag] } } } });
    expect(manifest.commands[0]?.pattern).toEqual(pattern);
    expect(manifest.commands[0]?.group).toBe(tag);
    expect(manifest.commands[0]?.id).toBe(operationId);
    expect(manifest.commands[0]?.http.path).toBe(path);
    const withoutId = manifestFromOpenApi({ paths: { [path]: { post: { tags: ['Different heading'] } } } });
    expect(withoutId.commands[0]?.pattern).toEqual(pattern);
  }
});
it("honours an explicit path hint even when a specification later adds operationId", () => {
  const manifest = manifestFromOpenApi({ paths: { '/clients/list': { post: { operationId: 'listClients' } } } },
    { hints: { 'post.clients.list': { pattern: ['client', 'list'] } } });
  expect(manifest.commands[0]?.pattern).toEqual(['client', 'list']);
});


it("requires explicit names when multiple HTTP methods share a path", () => {
  const document = { paths: { '/clients': { get: { operationId: 'listClients' }, post: { operationId: 'createClient' } } } };
  expect(() => manifestFromOpenApi(document)).toThrow('Ambiguous CLI pattern');
  const issues: unknown[] = [];
  expect(manifestFromOpenApi(document, { onUnsupported: (issue) => issues.push(issue) }).commands).toHaveLength(0);
  expect(issues).toHaveLength(2);
  const manifest = manifestFromOpenApi(document, { hints: {
    listClients: { pattern: ['clients', 'list'] }, createClient: { pattern: ['clients', 'create'] },
  } });
  expect(manifest.commands.map((command) => [command.pattern.join(' '), command.http.method]))
    .toEqual([['clients list', 'GET'], ['clients create', 'POST']]);
});

it("reads an operation's effect and resource from x-cli, and lets a hint override them", () => {
  const document = { paths: { '/pets/{petId}': { delete: {
    operationId: 'deletePet',
    parameters: [{ name: 'petId', in: 'path', required: true }],
    'x-cli': { effect: 'remove', resource: { kind: 'pet', key: 'petId' } },
  } } } } as Parameters<typeof manifestFromOpenApi>[0];
  expect(manifestFromOpenApi(document).commands[0]).toMatchObject({ effect: 'remove', resource: { kind: 'pet', key: 'petId' } });
  expect(manifestFromOpenApi(document, { hints: { deletePet: { effect: 'change' } } }).commands[0]?.effect).toBe('change');
});

it("refuses an effect it does not know, and derives none from the method", () => {
  const unknown = { paths: { '/pets/{petId}': { delete: {
    operationId: 'deletePet', parameters: [{ name: 'petId', in: 'path', required: true }],
    'x-cli': { effect: 'destroy' },
  } } } } as unknown as Parameters<typeof manifestFromOpenApi>[0];
  const issues: { id: string; reason: string }[] = [];
  expect(manifestFromOpenApi(unknown, { onUnsupported: (issue) => issues.push(issue) }).commands).toHaveLength(0);
  expect(issues[0]).toMatchObject({ id: 'deletePet', reason: expect.stringContaining('destroy') });
  expect(() => manifestFromOpenApi(unknown)).toThrow('destroy');

  const plain = manifestFromOpenApi({ paths: { '/pets/{petId}': { delete: { parameters: [{ name: 'petId', in: 'path', required: true }] } } } });
  expect(plain.commands[0]).not.toHaveProperty('effect');
});

// Changes in batch through Business Central's $batch (src/businesscentral/batches.ts, src/batch.ts).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { businesscentralToolCatalog, createBusinesscentralGateway } from '../src/gateway.js';

const BASE = 'https://api.businesscentral.dynamics.com/v2.0/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/Production/api/v2.0';
const COMPANY = '11111111-2222-4333-8444-555555555555';
const JOURNAL = '66666666-7777-4888-9999-aaaaaaaaaaaa';
const TOKEN = `eyJ0eXAiOiJKV1Qi.${'Bt5Nc'.repeat(8)}.sig-${'Xr3Mv'.repeat(6)}`;
const item = (n: number) => `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`;

const originalEnv = { ...process.env };
beforeEach(() => {
  for (const name of Object.keys(process.env)) if (name.startsWith('BC_')) delete process.env[name];
});
afterEach(() => {
  process.env = { ...originalEnv };
});

type BatchBody = { requests: Array<{ id: string; method: string; url: string; headers: Record<string, string>; body: Record<string, unknown> }> };
type Seen = { method: string; url: string; body: BatchBody; headers: Record<string, string> };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A $batch endpoint: `answer` gives each request's status and body; the responses come back in reverse order. */
function host(answer: (request: BatchBody['requests'][number]) => { status: number; body?: unknown } | undefined, whole?: () => Response) {
  const seen: Seen[] = [];
  const gw = createBusinesscentralGateway({
    apiKey: TOKEN,
    baseUrl: BASE,
    policy: { enableWrites: true },
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as BatchBody;
      seen.push({ method: init?.method ?? 'GET', url: String(input), body, headers: (init?.headers ?? {}) as Record<string, string> });
      if (whole) return whole();
      const responses = body.requests
        .map(request => {
          const a = answer(request);
          return a ? { id: request.id, status: a.status, body: a.body ?? null } : undefined;
        })
        .filter(Boolean)
        .reverse();
      return json({ responses });
    }) as typeof fetch,
  });
  return { gw, seen };
}

describe('the catalog', () => {
  it('lists the batch tools with the fields a host logs per row', () => {
    const batches = Object.fromEntries(businesscentralToolCatalog.filter(e => e.batch).map(e => [e.name, e.batch]));
    expect(Object.keys(batches).sort()).toEqual(
      ['create_customers', 'create_items', 'create_vendors', 'register_customer_payments', 'update_customers', 'update_items', 'update_vendors'],
    );
    expect(batches.update_items).toEqual({ itemsField: 'items', maxItems: 200, itemLogFields: ['itemId', 'unitPrice', 'unitCost'] });
    for (const entry of businesscentralToolCatalog.filter(e => e.batch)) {
      expect(entry.riskLevel).toBe('write');
      expect(entry.upstream[0]).toEqual({ access: 'write', method: 'POST', path: '/$batch' });
    }
  });
});

describe('update_items', () => {
  it('sends every row as one request of a $batch and matches the answers by id', async () => {
    const { gw, seen } = host(request => ({ status: 200, body: { id: request.url, unitPrice: request.body.unitPrice } }));
    const result = await gw.callTool('update_items', { companyId: COMPANY, items: [{ itemId: item(1), unitPrice: 10 }, { itemId: item(2), unitPrice: 20 }] });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.method).toBe('POST');
    expect(seen[0]!.url).toBe(`${BASE}/$batch`);
    expect(seen[0]!.body.requests).toEqual([
      { id: '0', method: 'PATCH', url: `companies(${COMPANY})/items(${item(1)})`, headers: { 'Content-Type': 'application/json', 'If-Match': '*' }, body: { unitPrice: 10 } },
      { id: '1', method: 'PATCH', url: `companies(${COMPANY})/items(${item(2)})`, headers: { 'Content-Type': 'application/json', 'If-Match': '*' }, body: { unitPrice: 20 } },
    ]);
    const data = result.structuredContent as { ok: number; items: Array<{ index: number; status: string; result: { unitPrice: number } }> };
    expect(data.ok).toBe(2);
    expect(data.items.map(i => i.result.unitPrice)).toEqual([10, 20]);
    expect(result.content[0]?.text).toMatch(/^All 2 rows were carried out\./);
  });

  it('sends 200 rows in four $batch requests of 50, asking to continue on error', async () => {
    const { gw, seen } = host(() => ({ status: 200 }));
    const items = Array.from({ length: 200 }, (_, n) => ({ itemId: item(n), unitPrice: n }));
    const result = await gw.callTool('update_items', { companyId: COMPANY, items });
    expect(result.isError).toBeUndefined();
    expect(seen.map(s => s.body.requests.length)).toEqual([50, 50, 50, 50]);
    expect(seen[1]!.body.requests[0]!.id).toBe('50');
    expect(seen.every(s => s.headers.Prefer === 'odata.continue-on-error')).toBe(true);
  });

  it('refuses more than 200 rows, a row without a change and two rows for the same item, before anything is sent', async () => {
    const { gw, seen } = host(() => ({ status: 200 }));
    const tooMany = await gw.callTool('update_items', { companyId: COMPANY, items: Array.from({ length: 201 }, (_, n) => ({ itemId: item(n), unitPrice: 1 })) });
    expect(tooMany.isError).toBe(true);
    const nothing = await gw.callTool('update_items', { companyId: COMPANY, items: [{ itemId: item(1), unitPrice: 1 }, { itemId: item(2) }] });
    expect(nothing.isError).toBe(true);
    expect(nothing.content[0]?.text).toContain('items[1]: nothing to change');
    const twice = await gw.callTool('update_items', { companyId: COMPANY, items: [{ itemId: item(1), unitPrice: 1 }, { itemId: item(1).toUpperCase(), unitPrice: 2 }] });
    expect(twice.isError).toBe(true);
    expect(twice.content[0]?.text).toContain('items[1]: the same itemId as items[0]');
    const badId = await gw.callTool('update_items', { companyId: COMPANY, items: [{ itemId: 'not-a-guid', unitPrice: 1 }] });
    expect(badId.isError).toBe(true);
    expect(seen).toHaveLength(0);
  });

  it('gives each row its own outcome: ok, failed (4xx), unknown (5xx or no answer)', async () => {
    const { gw } = host(request => {
      if (request.id === '1') return { status: 404, body: { error: { code: 'BadRequest_NotFound', message: 'The record was not found.' } } };
      if (request.id === '2') return { status: 503 };
      if (request.id === '3') return undefined;
      return { status: 200 };
    });
    const result = await gw.callTool('update_items', { companyId: COMPANY, items: [1, 2, 3, 4].map(n => ({ itemId: item(n), unitPrice: n })) });
    expect(result.isError).toBeUndefined();
    const data = result.structuredContent as { items: Array<{ status: string; reason?: string; httpStatus?: number }> };
    expect(data.items.map(i => i.status)).toEqual(['ok', 'failed', 'unknown', 'unknown']);
    expect(data.items[1]).toMatchObject({ httpStatus: 404, reason: 'Business Central refused the row with HTTP 404 (BadRequest_NotFound)' });
    // Business Central's own message is not passed on.
    expect(JSON.stringify(result)).not.toContain('The record was not found');
    const text = result.content[0]?.text ?? '';
    expect(text).toContain('1 of 4 rows were carried out.');
    expect(text).not.toContain('changed nothing');
  });

  it('is an error only when every row was refused', async () => {
    const { gw } = host(() => ({ status: 400, body: { error: { code: 'BadRequest' } } }));
    const result = await gw.callTool('update_items', { companyId: COMPANY, items: [{ itemId: item(1), unitPrice: 1 }] });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('changed nothing');
    expect(result.structuredContent).toMatchObject({ ok: 0, failed: 1, unknown: 0 });
  });

  it('is failed when Business Central refuses the whole $batch with a 4xx, unknown with a 5xx', async () => {
    const refused = host(() => undefined, () => json({ error: { code: 'BadRequest' } }, 400));
    const a = await refused.gw.callTool('update_items', { companyId: COMPANY, items: [{ itemId: item(1), unitPrice: 1 }] });
    expect(a.structuredContent).toMatchObject({ failed: 1, unknown: 0 });
    const broken = host(() => undefined, () => json({}, 500));
    const b = await broken.gw.callTool('update_items', { companyId: COMPANY, items: [{ itemId: item(1), unitPrice: 1 }] });
    expect(b.isError).toBeUndefined();
    expect(b.structuredContent).toMatchObject({ failed: 0, unknown: 1 });
  });

  it('sends no second $batch after a 401', async () => {
    const { gw, seen } = host(() => undefined, () => json({}, 401));
    const items = Array.from({ length: 150 }, (_, n) => ({ itemId: item(n), unitPrice: 1 }));
    const result = await gw.callTool('update_items', { companyId: COMPANY, items });
    expect(seen).toHaveLength(1);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ failed: 150 });
  });
});

describe('register_customer_payments', () => {
  it('posts each payment to its journal, and refuses a row without a customer before anything is sent', async () => {
    const { gw, seen } = host(() => ({ status: 201, body: { id: 'p' } }));
    const refused = await gw.callTool('register_customer_payments', {
      companyId: COMPANY,
      items: [
        { journalId: JOURNAL, customerNumber: '10000', amount: 100, postingDate: '2026-12-01' },
        { journalId: JOURNAL, amount: 50, postingDate: '2026-12-01' },
      ],
    });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toContain('items[1]');
    expect(seen).toHaveLength(0);

    const result = await gw.callTool('register_customer_payments', {
      companyId: COMPANY,
      items: [
        { journalId: JOURNAL, customerNumber: '10000', amount: 100, postingDate: '2026-12-01', appliesToInvoiceNumber: '103001' },
        { journalId: JOURNAL, customerNumber: '20000', amount: 50.5, postingDate: '2026-12-01' },
      ],
    });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(seen[0]!.body.requests.map(r => [r.method, r.url, r.body])).toEqual([
      ['POST', `companies(${COMPANY})/customerPaymentJournals(${JOURNAL})/customerPayments`, { customerNumber: '10000', amount: 100, postingDate: '2026-12-01', appliesToInvoiceNumber: '103001' }],
      ['POST', `companies(${COMPANY})/customerPaymentJournals(${JOURNAL})/customerPayments`, { customerNumber: '20000', amount: 50.5, postingDate: '2026-12-01' }],
    ]);
    expect(seen[0]!.body.requests[0]!.headers).toEqual({ 'Content-Type': 'application/json' });
  });
});

describe('writes off', () => {
  it('refuses a batch and sends nothing', async () => {
    const seen: unknown[] = [];
    const gw = createBusinesscentralGateway({
      apiKey: TOKEN,
      baseUrl: BASE,
      policy: { enableWrites: false },
      fetchImpl: (async () => {
        seen.push(1);
        return json({});
      }) as typeof fetch,
    });
    const result = await gw.callTool('update_items', { companyId: COMPANY, items: [{ itemId: item(1), unitPrice: 1 }] });
    expect(result.isError).toBe(true);
    expect(seen).toHaveLength(0);
  });
});

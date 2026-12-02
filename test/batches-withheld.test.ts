// A batch result withheld by the key check never reads as if nothing happened, over MCP and through the gateway. The
// check itself is replaced here so that it finds a key in every batch answer; the real check has its own tests.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/key-admission.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/key-admission.js')>();
  const isBatch = (value: unknown): boolean => {
    if (typeof value !== 'object' || value === null) return false;
    const { structuredContent, content } = value as { structuredContent?: { total?: unknown }; content?: Array<{ text?: unknown }> };
    if (typeof structuredContent?.total === 'number') return true;
    return Array.isArray(content) && content.some(c => typeof c.text === 'string' && c.text.includes('"total":'));
  };
  return { ...actual, leaksSecret: (value: unknown, guard: unknown) => isBatch(value) || actual.leaksSecret(value, guard as never) };
});

const { BASE, connect, gateway, texts } = await import('./helpers.js');

const COMPANY = '11111111-2222-4333-8444-555555555555';
const ITEM = '00000001-1111-4111-8111-111111111111';
const input = { companyId: COMPANY, items: [{ itemId: ITEM, unitPrice: 1 }] };
const routes = { [`POST ${BASE}/$batch`]: { body: { responses: [{ id: '0', status: 200, body: { id: ITEM } }] } } };

const originalEnv = { ...process.env };
beforeEach(() => {
  process.env.BC_ENABLE_WRITES = 'true';
});
afterEach(() => {
  process.env = { ...originalEnv };
});

describe('a withheld batch', () => {
  it('says over MCP that its rows may have been carried out', async () => {
    const { mcpClient, fetchImpl } = await connect(routes);
    const result = await mcpClient.callTool({ name: 'businesscentral_update_items', arguments: input });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.isError).toBe(true);
    expect(texts(result)[0]).toContain('rows may have been carried out');
  });

  it('says so through the gateway too', async () => {
    const { gw } = gateway(routes);
    const result = await gw.callTool('update_items', input);
    expect(result.isError).toBe(true);
    expect(texts(result)[0]).toContain('rows may have been carried out');
    expect(result.structuredContent).toBeUndefined();
  });
});

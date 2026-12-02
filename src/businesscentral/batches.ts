import { rowWrite, runBatch, type BatchOutcome, type BatchRowAnswer } from '../batch.js';
import { formatUnknownError, nestedFailuresAsStatus } from '../errors.js';
import type { UpstreamClient } from './client.js';
import { guid } from './items.js';
import { redactInScope } from './policy.js';

/**
 * Changes in batch through Business Central's OData `$batch` (src/batch.ts): many independent rows in one request,
 * `POST /$batch` with `{ requests: [{ id, method, url, headers, body }] }`, answered `{ responses: [{ id, status, body }] }`.
 * The requests have no atomicity group and the batch asks to continue on error, so each row succeeds or fails on its
 * own and is answered with its own status; a row without an answer is unknown. A call of up to 200 rows goes in chunks
 * (BC_BATCH_CHUNK).
 */

/**
 * Requests in one `$batch`. Business Central takes up to 100, but a `$batch` of 100 creates can run past the client's
 * timeout, and then every row in it is unknown: 50 keeps that risk small for two requests per full call.
 */
export const BC_BATCH_CHUNK = 50;

/**
 * Asks Business Central to go on after a request of the batch fails (OData `continue-on-error`), so one refused row
 * does not leave the rest unanswered. Should it stop anyway, the rows it did not answer are unknown, never failed.
 */
const BATCH_HEADERS: Readonly<Record<string, string>> = Object.freeze({ Prefer: 'odata.continue-on-error' });

/** One row as a request in a `$batch`: a method and a path under the API's root, built from checked GUIDs only. */
export interface BatchRequest {
  method: 'POST' | 'PATCH';
  path: string;
  body: Record<string, unknown>;
}

const NO_ROW_OUTCOME = "Business Central's answer did not give this row's outcome; it may have been carried out.";
/** Business Central's error code (e.g. BadRequest_NotFound): letters, digits, dots and underscores only. */
const ERROR_CODE = /^[A-Za-z][A-Za-z0-9_.]{0,79}$/;

const describeError = (error: unknown): string => redactInScope(formatUnknownError(error));

/** The path of a record in a company, from checked GUIDs. Without a leading slash: relative to the `$batch` root. */
export function companyPath(companyId: string, rest: string): string {
  return `companies(${guid(companyId, 'companyId')})/${rest}`;
}

/** One row's response from `$batch`, as an outcome. Anything outside the documented form is unknown. */
function rowAnswer(value: unknown): BatchRowAnswer {
  if (typeof value !== 'object' || value === null) return { status: 'unknown', reason: NO_ROW_OUTCOME };
  const { status, body } = value as { status?: unknown; body?: unknown };
  if (typeof status !== 'number' || !Number.isInteger(status)) return { status: 'unknown', reason: NO_ROW_OUTCOME };
  if (status >= 200 && status < 300) return { status: 'ok', result: nestedFailuresAsStatus(body ?? null) };
  const code = (body as { error?: { code?: unknown } } | null | undefined)?.error?.code;
  const named = typeof code === 'string' && ERROR_CODE.test(code) ? ` (${code})` : '';
  // Each request of the batch is the row's write itself: a 4xx other than 408 is Business Central refusing it.
  if (status >= 400 && status < 500 && status !== 408) {
    return { status: 'failed', reason: `Business Central refused the row with HTTP ${status}${named}`, httpStatus: status };
  }
  return { status: 'unknown', reason: `Business Central answered the row with HTTP ${status}${named}; it may have been carried out`, httpStatus: status };
}

/**
 * Sends the rows through `$batch`, BC_BATCH_CHUNK per request, and gives one outcome per row. `toRequest` builds a row's request
 * from checked input (GUIDs through `guid`), and throws for a row that cannot be made: every row is built, and so
 * checked, before anything is sent.
 */
export async function sendBatch<I>(
  client: UpstreamClient,
  items: readonly I[],
  toRequest: (item: I) => BatchRequest,
  check?: (item: I, index: number) => string | undefined,
): Promise<BatchOutcome> {
  const requests: BatchRequest[] = [];
  const built = (item: I, index: number): string | undefined => {
    const own = check?.(item, index);
    if (own) return own;
    try {
      requests[index] = toRequest(item);
      return undefined;
    } catch (error) {
      return describeError(error);
    }
  };
  return runBatch(items, {
    check: built,
    sendAll: async (_rows, first) => {
      const chunk = requests.slice(first, first + _rows.length);
      const answer = (await rowWrite(
        client.post('/$batch', {
          requests: chunk.map((request, offset) => ({
            id: String(first + offset),
            method: request.method,
            url: request.path,
            headers: { 'Content-Type': 'application/json', ...(request.method === 'PATCH' ? { 'If-Match': '*' } : {}) },
            body: request.body,
          })),
        }, undefined, BATCH_HEADERS),
      )) as { responses?: unknown } | null;
      const responses = Array.isArray(answer?.responses) ? answer.responses : [];
      // Matched by id, never by position: Business Central may answer the requests in another order.
      const byId = new Map<string, unknown>();
      for (const response of responses) {
        const id = (response as { id?: unknown } | null)?.id;
        if (typeof id === 'string' && !byId.has(id)) byId.set(id, response);
      }
      return chunk.map((_, offset) => rowAnswer(byId.get(String(first + offset))));
    },
    chunkSize: BC_BATCH_CHUNK,
    describeError,
  });
}

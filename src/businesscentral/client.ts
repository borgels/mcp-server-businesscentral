import { ConfigError, readEnvBoolean, readEnvInteger, readEnvString, type Env } from '../config-env.js';
import { BusinesscentralHttpError, describeUrl, parseRetryAfterMs, requestIdFrom, SecretRedactor, UpstreamRedirectError } from '../errors.js';
import { USER_AGENT } from '../version.js';

export interface BusinesscentralClientOptions {
  /** API key. When omitted, read from BC_API_KEY in `credentialEnv`. */
  apiKey?: string;
  /** API base URL. When omitted, read from BC_BASE_URL in `credentialEnv`. */
  baseUrl?: string;
  /**
   * User name for an installation reached over the internet at an IT provider or the company itself (NAV or Business
   * Central on-premises with NavUserPassword). When given, the key is sent as Basic `username:apiKey` (the web service
   * access key or the password), and the base URL may be any https address that is not local (see assertSafeBaseUrl).
   * When omitted, read from BC_USERNAME in `credentialEnv`; when neither is set, the key is a bearer token for
   * Business Central online, sent to Microsoft's API host only.
   */
  username?: string;
  /**
   * Where omitted credentials (apiKey, baseUrl) are read from. Defaults to
   * process.env for the standalone server. The gateway passes `{}`, so an
   * embedded instance only ever uses the credentials it was given.
   */
  credentialEnv?: Env;
  fetchImpl?: typeof fetch;
  /** Per-attempt timeout covering headers and body (default 30 s, env BC_TIMEOUT_MS). */
  timeoutMs?: number;
  /** Maximum number of concurrent upstream requests from this client (default 4, env BC_MAX_CONCURRENCY). */
  maxConcurrency?: number;
  /** Largest successful response body read, in bytes (default 10 MB, env BC_MAX_RESPONSE_BYTES). */
  maxResponseBytes?: number;
  /** Total attempts for idempotent GETs on 429/502/503/504 and transient network errors (default 3). */
  maxAttempts?: number;
  /** Base delay of the exponential backoff between retries (default 500 ms). */
  retryBaseDelayMs?: number;
  /**
   * Total time one call may spend waiting between retries (default 10 s). A
   * Retry-After that does not fit in the remaining budget is not waited for;
   * the response is returned to the caller instead.
   */
  retryBudgetMs?: number;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
}

export type QueryValue = string | number | boolean | null | undefined;

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/** Header that carries the API key. Change it to match the upstream API; error text redaction follows it. */
export const API_KEY_HEADER = 'Authorization';

/**
 * The host the API key (a bearer token) may be sent to: exactly this host, over
 * https on the default port. No subdomain, no loopback, no override.
 */
export const UPSTREAM_HOST_SUFFIXES: readonly string[] = ['api.businesscentral.dynamics.com'];

/** Business Central's API host. By default the key (a bearer token) goes to this exact host and no other. */
export const UPSTREAM_HOSTS: readonly string[] = UPSTREAM_HOST_SUFFIXES;

export const DEFAULT_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const MAX_RESPONSE_BYTES_LIMIT = 100 * 1024 * 1024;

const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
/** Largest delay accepted by Node timers. */
const MAX_TIMER_MS = 2_147_483_647;
/** Error codes (on `error.cause`) of connection-level failures worth retrying. */
/** System error codes a network error may name: a fixed list, so no other text from a cause is ever shown. */
const SHOWN_NETWORK_CODES: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

/**
 * The client as handed to tool handlers. Read-only tools get a view whose
 * non-GET methods throw (see readOnlyClient), so the write gate does not
 * depend on tool annotations alone.
 */
export interface UpstreamClient {
  get<T>(path: string, query?: Record<string, QueryValue>): Promise<T>;
  /** POST with a JSON body. `headers` are fixed headers of ours (the `$batch` preference), never caller text. */
  post<T>(path: string, body?: unknown, query?: Record<string, QueryValue>, headers?: Readonly<Record<string, string>>): Promise<T>;
  /** PATCH with a JSON body. `etag` goes in If-Match ('*' when absent: Business Central requires the header). */
  patch<T>(path: string, body?: unknown, etag?: string): Promise<T>;
  /** PATCH with a binary body (application/octet-stream), e.g. a document attachment's content. */
  patchBinary<T>(path: string, bytes: Uint8Array, etag?: string): Promise<T>;
  /** DELETE with If-Match: the etag of the record as just read. */
  delete<T>(path: string, etag: string): Promise<T>;
  /** GET below the web services root (`…/ODataV4`) instead of the API root: the company's published web services. */
  getWebService<T>(path: string, query?: Record<string, QueryValue>): Promise<T>;
  /** The web services root's `$metadata` (CSDL XML, which NAV answers in no other form), as text. */
  getWebServiceMetadata(): Promise<string>;
  /** POST below the web services root: a new record through a published standard page (src/businesscentral/nav.ts). */
  postWebService<T>(path: string, body: unknown): Promise<T>;
  /** PATCH below the web services root, with If-Match: the etag of the record as just read. */
  patchWebService<T>(path: string, body: unknown, etag: string): Promise<T>;
  /** DELETE below the web services root, with If-Match: the etag of the record as just read. */
  deleteWebService<T>(path: string, etag: string): Promise<T>;
}

/**
 * A view of the client that only allows GET. A read-only tool that needs a
 * POST (e.g. a search endpoint that takes a body) should get an explicit,
 * named method here rather than the full client.
 */
export function readOnlyClient(client: UpstreamClient, toolName: string): UpstreamClient {
  const refuse = (method: string) => async () => {
    throw new Error(`Read-only tool ${toolName} attempted an upstream ${method}; refused.`);
  };
  return {
    get: (path, query) => client.get(path, query),
    getWebService: (path, query) => client.getWebService(path, query),
    getWebServiceMetadata: () => client.getWebServiceMetadata(),
    post: refuse('POST'),
    postWebService: refuse('POST'),
    patchWebService: refuse('PATCH'),
    deleteWebService: refuse('DELETE'),
    patch: refuse('PATCH'),
    patchBinary: refuse('PATCH'),
    delete: refuse('DELETE'),
  };
}

/**
 * Client for the upstream API. Authenticates with a single API key header.
 *
 * Redirects are never followed, so the key cannot be forwarded to another
 * origin. Idempotent GETs are retried with backoff on throttling, gateway
 * errors and transient network failures; other methods are never retried.
 * A missing API key or base URL only fails when a request is made, so the
 * tool list can be read without credentials.
 *
 * Each client owns a SecretRedactor holding its own key and key header;
 * errors raised by the client, and the audit and tool results of calls
 * made through it, are redacted with it.
 */
export class BusinesscentralClient implements UpstreamClient {
  readonly redactor: SecretRedactor;
  private readonly apiKey?: string;
  private readonly username?: string;
  readonly baseUrl?: string;
  /** The API root (`…/api/v2.0`) the entity tools use, and the web services root (`…/ODataV4`) when it can be told. */
  private readonly apiRoot?: string;
  private readonly webServiceRoot?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly maxAttempts: number;
  private readonly retryBaseDelayMs: number;
  private readonly retryBudgetMs: number;
  private readonly semaphore: Semaphore;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: BusinesscentralClientOptions = {}) {
    const credentialEnv = options.credentialEnv ?? process.env;
    this.apiKey = options.apiKey ?? readEnvString('BC_API_KEY', credentialEnv);
    const username = options.username ?? readEnvString('BC_USERNAME', credentialEnv);
    if (username !== undefined) {
      this.username = checkedUsername(username);
    }
    this.redactor = new SecretRedactor().addHeader(API_KEY_HEADER).addSecret(this.apiKey);
    if (this.username !== undefined && this.apiKey !== undefined) {
      // The Basic value carries the key in base64: it is masked like the key itself.
      this.redactor.addSecret(basicCredential(this.username, this.apiKey));
    }
    const baseUrl = options.baseUrl ?? readEnvString('BC_BASE_URL', credentialEnv);
    if (baseUrl !== undefined) {
      this.baseUrl = trimTrailingSlash(baseUrl);
      assertSafeBaseUrl(this.baseUrl, this.username !== undefined);
      const roots = serviceRoots(this.baseUrl);
      this.apiRoot = roots.api;
      this.webServiceRoot = roots.webServices;
    }
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = intOption('timeoutMs', options.timeoutMs, 'BC_TIMEOUT_MS', 30_000, 1, MAX_TIMER_MS);
    this.maxResponseBytes = intOption(
      'maxResponseBytes',
      options.maxResponseBytes,
      'BC_MAX_RESPONSE_BYTES',
      DEFAULT_MAX_RESPONSE_BYTES,
      1,
      MAX_RESPONSE_BYTES_LIMIT,
    );
    this.semaphore = new Semaphore(
      intOption('maxConcurrency', options.maxConcurrency, 'BC_MAX_CONCURRENCY', 4, 1, 64),
    );
    this.maxAttempts = intOption('maxAttempts', options.maxAttempts, undefined, 3, 1, 10);
    this.retryBaseDelayMs = intOption('retryBaseDelayMs', options.retryBaseDelayMs, undefined, 500, 0, 60_000);
    this.retryBudgetMs = intOption('retryBudgetMs', options.retryBudgetMs, undefined, 10_000, 0, 600_000);
    this.sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  }

  async get<T>(path: string, query?: Record<string, QueryValue>): Promise<T> {
    return this.request<T>('GET', this.buildUrl(path, query));
  }

  async post<T>(path: string, body?: unknown, query?: Record<string, QueryValue>, headers?: Readonly<Record<string, string>>): Promise<T> {
    return this.request<T>('POST', this.buildUrl(path, query), body, headers ? { ...headers } : {});
  }

  async patch<T>(path: string, body?: unknown, etag?: string): Promise<T> {
    return this.request<T>('PATCH', this.buildUrl(path), body, { 'If-Match': ifMatch(etag) });
  }

  async patchBinary<T>(path: string, bytes: Uint8Array, etag?: string): Promise<T> {
    return this.request<T>('PATCH', this.buildUrl(path), undefined, { 'If-Match': ifMatch(etag) }, bytes);
  }

  async delete<T>(path: string, etag: string): Promise<T> {
    return this.request<T>('DELETE', this.buildUrl(path), undefined, { 'If-Match': ifMatch(etag) });
  }

  async getWebService<T>(path: string, query?: Record<string, QueryValue>): Promise<T> {
    if (this.baseUrl !== undefined && this.webServiceRoot === undefined) {
      throw new Error('The web service tools need BC_BASE_URL to end in /api/v2.0 or /ODataV4.');
    }
    return this.request<T>('GET', this.buildUrl(path, query, this.webServiceRoot));
  }

  async getWebServiceMetadata(): Promise<string> {
    return this.request<string>('GET', this.buildUrl('/$metadata', undefined, this.checkedWebServiceRoot()), undefined, { Accept: 'application/xml' }, undefined, 'xml');
  }

  async postWebService<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('POST', this.buildUrl(path, undefined, this.checkedWebServiceRoot()), body);
  }

  async patchWebService<T>(path: string, body: unknown, etag: string): Promise<T> {
    return this.request<T>('PATCH', this.buildUrl(path, undefined, this.checkedWebServiceRoot()), body, { 'If-Match': recordVersion(etag) });
  }

  async deleteWebService<T>(path: string, etag: string): Promise<T> {
    return this.request<T>('DELETE', this.buildUrl(path, undefined, this.checkedWebServiceRoot()), undefined, { 'If-Match': recordVersion(etag) });
  }

  /** The web services root, or a refusal when the base URL gives none. */
  private checkedWebServiceRoot(): string | undefined {
    if (this.baseUrl !== undefined && this.webServiceRoot === undefined) {
      throw new Error('The web service tools need BC_BASE_URL to end in /api/v2.0 or /ODataV4.');
    }
    return this.webServiceRoot;
  }

  buildUrl(path: string, query?: Record<string, QueryValue>, root: string | undefined = this.apiRoot): string {
    if (!this.baseUrl || !root) {
      throw new Error('Missing BC_BASE_URL. Set it in the MCP server environment.');
    }
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const url = new URL(`${root}${normalizedPath}`);

    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === null || value === '') {
        continue;
      }
      url.searchParams.set(key, String(value));
    }

    return url.toString();
  }

  private headers(): Record<string, string> {
    if (!this.apiKey) {
      throw new Error('Missing BC_API_KEY. Set it in the MCP server environment.');
    }
    return {
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
      // With a user name: NavUserPassword at an installation reached over the internet, the key being the web service
      // access key or the password. Without: a bearer access token for the tenant (Microsoft Entra, client credentials).
      [API_KEY_HEADER]: this.username !== undefined ? `Basic ${basicCredential(this.username, this.apiKey)}` : `Bearer ${this.apiKey}`,
    };
  }

  private async request<T>(
    method: HttpMethod,
    url: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
    bytes?: Uint8Array,
    expect: 'json' | 'xml' = 'json',
  ): Promise<T> {
    const headers = { ...this.headers(), ...extraHeaders };
    const init: RequestInit = { method, headers };
    if (bytes !== undefined) {
      headers['Content-Type'] = 'application/octet-stream';
      init.body = bytes;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    return this.execute(method, url, init, async response => {
      if (isRedirect(response.status)) {
        await discardBody(response);
        throw new UpstreamRedirectError(this.redactor.redact(redirectRefusedMessage(response, method, url)), {
          status: response.status,
          requestId: requestIdFrom(response.headers),
        });
      }

      if (!response.ok) {
        // The body is the vendor's text: it is never read into an error, a result or an audit record.
        await discardBody(response);
        throw new BusinesscentralHttpError({
          status: response.status,
          url: describeUrl(url),
          retryAfter: response.headers.get('retry-after') ?? undefined,
          requestId: requestIdFrom(response.headers),
        });
      }

      // A change may answer 204 No Content (a bound action such as Microsoft.NAV.post, a DELETE, an attachment's
      // content): that is success with no data.
      if (method !== 'GET' && (response.status === 204 || response.headers.get('content-length') === '0')) {
        await discardBody(response);
        return null as T;
      }
      if (expect === 'xml') return (await readXmlBody(response, this.maxResponseBytes)) as T;
      return (await readResponseBody(response, this.maxResponseBytes)) as T;
    });
  }

  /**
   * Run one logical request: limit concurrency, apply the timeout, and retry
   * idempotent GETs on retryable statuses and transient network errors
   * within the retry budget. `handle` runs while the concurrency slot is
   * held, so body reads count against it.
   */
  private async execute<R>(
    method: HttpMethod,
    url: string,
    init: RequestInit,
    handle: (response: Response) => Promise<R>,
  ): Promise<R> {
    const maxAttempts = method === 'GET' ? this.maxAttempts : 1;
    let slept = 0;

    for (let attempt = 1; ; attempt += 1) {
      const canRetry = attempt < maxAttempts;
      let delayMs: number | undefined;
      const release = await this.semaphore.acquire();
      try {
        const signal = AbortSignal.timeout(this.timeoutMs);
        let response: Response | undefined;
        try {
          response = await this.fetchImpl(url, { ...init, redirect: 'manual', signal });
        } catch (error) {
          delayMs = canRetry && isTransientNetworkError(error) ? this.retryDelay(attempt, undefined, slept) : undefined;
          if (delayMs === undefined) {
            throw this.transportError(method, url, error);
          }
        }

        if (response) {
          if (canRetry && RETRYABLE_STATUS.has(response.status)) {
            delayMs = this.retryDelay(attempt, parseRetryAfterMs(response.headers.get('retry-after')), slept);
          }
          if (delayMs === undefined) {
            try {
              return await handle(response);
            } catch (error) {
              // Failures while reading the body surface as raw fetch errors.
              if (isTimeoutError(error)) {
                throw this.transportError(method, url, error);
              }
              if (!isTransientNetworkError(error)) {
                throw error;
              }
              delayMs = canRetry ? this.retryDelay(attempt, undefined, slept) : undefined;
              if (delayMs === undefined) {
                throw this.transportError(method, url, error);
              }
            }
          }
          await discardBody(response);
        }
      } finally {
        release();
      }
      // Wait outside the concurrency slot.
      const wait = delayMs ?? 0;
      slept += wait;
      await this.sleep(wait);
    }
  }

  /**
   * Delay before the next attempt: exponential backoff with jitter, or the
   * server's Retry-After if longer. Undefined when the wait would exceed the
   * remaining retry budget (the caller then gives up).
   */
  private retryDelay(attempt: number, retryAfterMs: number | undefined, slept: number): number | undefined {
    const backoff = this.retryBaseDelayMs * 2 ** (attempt - 1) + Math.random() * this.retryBaseDelayMs;
    const delay = Math.max(backoff, retryAfterMs ?? 0);
    return slept + delay > this.retryBudgetMs ? undefined : delay;
  }

  // Our own words with the method only: the address is configuration and is not quoted.
  private transportError(method: HttpMethod, _url: string, error: unknown): Error {
    if (isTimeoutError(error)) {
      return new Error(this.redactor.redact(`Businesscentral API request timed out after ${this.timeoutMs} ms (${method}).`));
    }
    // Only a system error code (ECONNREFUSED, ENOTFOUND, ...) from the cause, never its message.
    const code = (error instanceof Error ? (error.cause as { code?: unknown } | undefined)?.code : undefined) ?? undefined;
    const shown = typeof code === 'string' && SHOWN_NETWORK_CODES.has(code) ? ` (${code})` : '';
    return new Error(this.redactor.redact(`Network error calling the Businesscentral API (${method})${shown}.`), { cause: error });
  }
}

/** Option value if given (validated), else the environment variable (if any), else the default. */
function intOption(
  optionName: string,
  value: number | undefined,
  envName: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value !== undefined) {
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      // The value is not quoted: an option may hold a secret put there by mistake.
      throw new ConfigError(`${optionName} must be an integer between ${min} and ${max}.`);
    }
    return value;
  }
  return envName ? readEnvInteger(envName, fallback, { min, max }) : fallback;
}

class Semaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async acquire(): Promise<() => void> {
    if (this.active >= this.limit) {
      await new Promise<void>(resolve => this.waiters.push(resolve));
    } else {
      this.active += 1;
    }
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      const next = this.waiters.shift();
      if (next) {
        next(); // hand the slot over directly
      } else {
        this.active -= 1;
      }
    };
  }
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}

/** The redirect's Location is the vendor's text and is never quoted; only the status and our own request. */
function redirectRefusedMessage(response: Response, method: HttpMethod, _url: string): string {
  return (
    `Businesscentral API responded with a redirect (HTTP ${response.status}) for ${method}; ` +
    'redirects are not followed. Check BC_BASE_URL.'
  );
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

/** fetch reports connection failures as TypeError with a coded cause; only those are retried. */
function isTransientNetworkError(error: unknown): boolean {
  if (!(error instanceof TypeError)) {
    return false;
  }
  return causeCodes(error.cause).some(code => TRANSIENT_NETWORK_CODES.has(code));
}

function causeCodes(cause: unknown, depth = 0): string[] {
  if (typeof cause !== 'object' || cause === null || depth > 3) {
    return [];
  }
  const codes: string[] = [];
  const { code, errors, cause: inner } = cause as { code?: unknown; errors?: unknown; cause?: unknown };
  if (typeof code === 'string') {
    codes.push(code);
  }
  if (Array.isArray(errors)) {
    for (const entry of errors) {
      codes.push(...causeCodes(entry, depth + 1));
    }
  }
  codes.push(...causeCodes(inner, depth + 1));
  return codes;
}

/** Read at most `limit` bytes of the body; cancels the rest and reports whether it was longer. */
async function readUpTo(response: Response, limit: number): Promise<{ bytes: Uint8Array; exceeded: boolean }> {
  if (!response.body) {
    return { bytes: new Uint8Array(0), exceeded: false };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let exceeded = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (total + value.byteLength > limit) {
      chunks.push(value.subarray(0, limit - total));
      total = limit;
      exceeded = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, exceeded };
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // ignore
  }
}

/** The body's text, read up to maxBytes; a larger response is an error, not a truncated result. */
async function readBodyText(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discardBody(response);
    throw new Error(`Businesscentral API response of ${declared} bytes exceeds the ${maxBytes} byte limit (BC_MAX_RESPONSE_BYTES).`);
  }
  let read: { bytes: Uint8Array; exceeded: boolean };
  try {
    read = await readUpTo(response, maxBytes);
  } catch (error) {
    // A timeout or a dropped connection goes on to execute(), which reports it as a transport error. Anything else
    // thrown while reading the body is replaced by a fixed text: its message is not ours.
    if (isTimeoutError(error) || isTransientNetworkError(error)) {
      throw error;
    }
    throw new Error('The Businesscentral API response could not be read.');
  }
  if (read.exceeded) {
    throw new Error(`Businesscentral API response exceeds the ${maxBytes} byte limit (BC_MAX_RESPONSE_BYTES).`);
  }
  return new TextDecoder().decode(read.bytes);
}

/**
 * A `$metadata` document: XML, as NAV and Business Central answer it. Anything else is refused with a fixed text. The
 * text is parsed by src/businesscentral/nav-metadata.ts and never passed on.
 */
async function readXmlBody(response: Response, maxBytes: number): Promise<string> {
  const text = await readBodyText(response, maxBytes);
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase().trim();
  if (!/^(?:application|text)\/xml\b/.test(contentType) || !text.includes('<')) {
    throw new Error('The Business Central web services answered with something other than their metadata.');
  }
  return text;
}

/** Successful bodies are read up to maxBytes; a larger response is an error, not a truncated result. */
async function readResponseBody(response: Response, maxBytes: number): Promise<unknown> {
  const text = await readBodyText(response, maxBytes);
  if (!text.trim()) {
    throw new Error('The Business Central API answered with an empty body.');
  }
  // Business Central's API answers JSON objects. Anything else (an HTML page from a proxy, a cut body, a bare value)
  // is refused with a fixed text: it is not data, and its text is not ours to pass on.
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (!/^application\/(?:[a-z.+-]+\+)?json\b/.test(contentType.trim())) {
    throw new Error('The Business Central API answered with something other than JSON.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new Error('The Business Central API answered with JSON that could not be read.');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('The Business Central API answered with JSON of an unexpected form.');
  }
  return parsed;
}

/** An If-Match value for a change through a published page: always the etag as read, never a wildcard. */
function recordVersion(etag: string): string {
  if (etag.trim() === '' || etag.trim() === '*') {
    throw new Error('Business Central gave no record version to change.');
  }
  return ifMatch(etag.trim());
}

/** An If-Match value: Business Central's weak etag as read, or '*'. Anything else (a line break, a control) is refused. */
export function ifMatch(etag: string | undefined): string {
  if (etag === undefined || etag === '') return '*';
  if (etag.length > 500 || !/^[ -~]+$/.test(etag)) {
    throw new Error('Business Central gave a record version that cannot be sent back.');
  }
  return etag;
}

function trimTrailingSlash(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') {
    end -= 1;
  }
  return value.slice(0, end);
}

/**
 * The user name for Basic: printable ASCII without a colon (it separates the name from the key), 1 to 100 characters.
 * A NAV user name may hold a backslash (a domain before the name) and spaces. The name is not quoted in the refusal.
 */
function checkedUsername(value: string): string {
  const name = value.trim();
  if (name.length === 0 || name.length > 100 || !/^[ -~]+$/.test(name) || name.includes(':')) {
    throw new ConfigError('The user name (BC_USERNAME, or username in the gateway) must be 1 to 100 printable characters without a colon.');
  }
  return name;
}

/** The Basic credential: base64 of `username:key`. */
export function basicCredential(username: string, key: string): string {
  return Buffer.from(`${username}:${key}`, 'utf8').toString('base64');
}

/**
 * The two roots below one installation: the API root (`…/api/v2.0`) the entity tools use, and the web services root
 * (`…/ODataV4`) for the company's published pages and queries. A base URL ending in either gives the other; one
 * ending in neither is the API root as given (as before), with no web services root.
 */
export function serviceRoots(baseUrl: string): { api: string; webServices?: string } {
  const api = /\/api\/v2\.0$/i;
  const odata = /\/ODataV4$/i;
  if (api.test(baseUrl)) return { api: baseUrl, webServices: baseUrl.replace(api, '/ODataV4') };
  if (odata.test(baseUrl)) return { api: baseUrl.replace(odata, '/api/v2.0'), webServices: baseUrl };
  return { api: baseUrl };
}

/**
 * Whether a host is local: a name for this machine or a local network, or an IP literal in a loopback, private,
 * link-local, shared, unspecified or multicast range. An installation reached over the internet is never one of them.
 * A public name that resolves to a local address is the embedding host's to refuse: it controls the network the
 * server runs in.
 */
export function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return true;
  }
  // A bare name only resolves on a local network.
  if (!host.includes('.') && !host.includes(':')) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && Number(v4[3]) === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (host.includes(':')) {
    // IPv6: loopback, unspecified, unique local (fc00::/7), link-local (fe80::/10), multicast, and IPv4-mapped or
    // IPv4-compatible forms (which can carry a local IPv4 address).
    // Everything starting with "::" (unspecified, loopback, IPv4-compatible and IPv4-mapped), unique local (fc00::/7),
    // link-local and the old site-local (fe80::/10, fec0::/10), multicast, 6to4 (2002::/16) and NAT64 (64:ff9b::/96),
    // which can carry a local IPv4 address.
    return host.startsWith('::') || /^f[cd]/.test(host) || /^fe[89a-f]/.test(host) || host.startsWith('ff') || host.startsWith('2002:') || host.startsWith('64:ff9b:');
  }
  return false;
}

function assertSafeBaseUrl(baseUrl: string, hosted: boolean): void {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new ConfigError('BC_BASE_URL is not a valid URL.');
  }

  if (parsed.username || parsed.password || baseUrl.includes('?') || baseUrl.includes('#')) {
    throw new ConfigError('BC_BASE_URL must not contain credentials, a query string or a fragment.');
  }

  const host = parsed.hostname.toLowerCase();
  if (hosted) {
    // An installation at an IT provider: any https address and port reached over the internet, never a local one.
    if (parsed.protocol === 'https:' && !isLocalHost(host)) {
      return;
    }
    throw new ConfigError(
      'Refusing to send the key to that address: with a user name, BC_BASE_URL (baseUrl in the gateway) must be an https address that is not local.',
    );
  }

  // https to the exact API host, on the default port. No loopback, no subdomain, no override: on every surface.
  if (parsed.protocol === 'https:' && parsed.port === '' && UPSTREAM_HOSTS.includes(host)) {
    return;
  }
  // The host is not quoted: it is a configuration value.
  throw new ConfigError(`Refusing to send the API key to that address: BC_BASE_URL must be https://${UPSTREAM_HOSTS.join(' or https://')}.`);
}

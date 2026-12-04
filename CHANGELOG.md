# Changelog

## 0.7.0

- Changes in NAV 2013-2018 and Business Central before version 17 (#34), where
  API v2.0 is missing, through Microsoft's standard pages published as web
  services (OData v4): `nav_create_customer` / `nav_update_customer` (page 21),
  `nav_create_vendor` / `nav_update_vendor` (26), `nav_create_item` /
  `nav_update_item` (30), `nav_create_contact` / `nav_update_contact` (5050),
  `nav_create_sales_quote`, `_order`, `_invoice`, `_credit_memo` with lines
  (41-44), `nav_update_sales_document` and `nav_delete_sales_draft`,
  `nav_create_purchase_invoice` and `nav_delete_purchase_invoice_draft` (51),
  `nav_add_journal_lines` (39 or 255), `nav_add_sales_lines` and
  `nav_add_purchase_lines` (lines on an existing open document), and the read
  `nav_list_pages`.
- Reads through the same standard pages: `nav_list_customers`,
  `nav_list_vendors`, `nav_list_items`, `nav_list_contacts`,
  `nav_list_sales_documents`, `nav_get_sales_document` (with lines),
  `nav_list_purchase_invoices` and `nav_get_purchase_invoice` (with lines).
  Each has a fixed list of fields without bank or payment fields: only those
  are asked for (`$select`) and passed on. `where` (eq, ne, gt, ge, lt, le,
  startswith), `fields`, `orderBy` and `descending` name fields of the list
  only; a condition's value becomes a literal by the field's type in
  `$metadata`. Paged with `top`, `skip` and `skipToken`.
- A page is told by its object id, never by its service name: from the page
  Web Services (810) when it is published (a copy under another id is
  refused), otherwise by its key and fields in `$metadata`, and a document page
  also by the document type of a record it shows. The Payment Journal (256) is
  never used.
- Each tool writes a fixed list of fields, mapped to the page's names; a field
  the published page lacks is refused before anything is sent. No bank or
  payment field is ever written (a last check refuses any body with one). No
  posting, nothing moves money. Every change of an existing record carries the
  etag just read (If-Match); only a document in status Open is deleted (an
  order with a shipped or invoiced line is refused).
- `nav_add_journal_lines` reads the template's type through the General
  Journal Templates (101, told by object id like the other pages) before
  anything is written, and adds lines only to a General or Cash Receipts
  template: a Payments journal, which is exported to the bank, is refused, and
  so is a template whose type cannot be read. A payment or refund on a vendor
  or bank line is refused before anything is read.
- A printed or sent document is never deleted. A sales document is deleted only
  when its page shows `No_Printed` and the value is 0; without the field nothing
  is deleted. An open purchase invoice is deleted unless its page shows
  `No_Printed` above 0.
- The company's own published web services stay reads only.
- The client reads `$metadata` as XML and has POST, PATCH and DELETE below the
  web services root; the read-only view refuses them.

## 0.6.0

- An installation at an IT provider reached over the internet (NAV or Business
  Central on-premises with NavUserPassword, #30): with `BC_USERNAME` (or
  `username` in the gateway) the key is sent as Basic `username:key`, the key
  being the web service access key or the password. The base URL may then be
  any https address and port that is not local (no `localhost`, bare names,
  `.local`, `.internal`, `.home.arpa`, or loopback, private, link-local,
  shared, benchmarking, multicast, IPv4-compatible, 6to4 or NAT64 IP
  literals). Without a user name nothing changes: a bearer token, to
  Microsoft's API host only. The Basic value is masked like the key.
- The base URL may end in `/api/v2.0` (as before) or `/ODataV4`; the other root
  is derived from it. The entity tools need API v2.0 (Business Central 17 and
  later).
- The company's published web services, in all three set-ups:
  `list_web_services` (the companies and the readable services, by name only)
  and `read_web_service` (records from one service in one company, with
  `filter`, `select`, `top`, `skip` and `skipToken`; `broad`). Reads only:
  changes through a published page are not offered, since a page can change
  what the change tools never touch.

## 0.5.0

- Changes in batch (`src/batch.ts`, from the server template): new tools
  `update_items`, `create_items`, `create_customers`, `update_customers`,
  `create_vendors`, `update_vendors` and `register_customer_payments` take
  `companyId` and `items`, 1 to 200 rows. Every row is checked before anything
  is sent. The rows go through Business Central's `$batch`, 50 per request (with `Prefer: odata.continue-on-error`),
  each on its own. The answer has one outcome per row: `ok`, `failed` (refused
  with a 4xx, with the status and Business Central's error code) or `unknown`
  (may have been carried out). Only a batch in which every row failed is an
  error.
- Gateway catalog and tool definitions: `batch: { itemsField, maxItems,
  itemLogFields }` on a batch tool. `MAX_BATCH_ITEMS` and the outcome types are
  exported from `./gateway`. A withheld batch result says that its rows may
  have been carried out.

## 0.4.3

- A line dimension goes to the documented path again
  (`{lines}({lineId})/dimensionSetLines`), for document and journal lines.
- When Business Central refuses the create with 400 or 409 because the line
  already carries the dimension (a default dimension of the item, customer or
  vendor), the line's own dimension is read and patched with its etag (#23).
  Without one to update, the failure is reported as before.

## 0.4.2

- A dimension on a sales or purchase document line is posted under its
  document (`{documents}({documentId})/{lines}({lineId})/dimensionSetLines`).
  On the top-level lines entity Business Central answered 400 (#21). Journal
  lines keep `journalLines({lineId})/dimensionSetLines`, which Business Central
  takes. Both seen against a real sandbox.

## 0.4.1

- `get_customer` expands `customerFinancialDetail`, the customer's navigation
  property in API v2.0 (singular). With `customerFinancialDetails` Business
  Central answered 400 (#19).

## 0.4.0

- Change tools for everyday sales and bookkeeping work, on only with writes
  enabled (#17, #8): create and update customers, vendors and items (no bank
  fields); sales quotes, orders and invoices and purchase invoices as drafts
  with lines and line dimensions; post and send a sales invoice; post a
  purchase invoice; delete a sales or purchase draft (status read as Draft
  right before, deleted with that read's etag); add lines to a general journal
  and post it; register a customer payment in a payment journal (not posted,
  moves no money); attach a file to a document or journal. All are `write` in
  the gateway catalog, none `destructive`.
- Reads that support them: sales quotes and orders, a purchase invoice with
  lines, journals and journal lines, dimensions with values, customer payment
  journals and their payments.
- The client sends If-Match on PATCH and DELETE, can send a binary body, and
  takes 204 No Content as success for a change. The read-only client view
  refuses every method but GET.

## 0.3.1

- Licensor and copyright holder corrected to Borgels Services ApS in `LICENSE`,
  `NOTICE` and `CONTRIBUTING.md`. The license is unchanged (FSL-1.1-ALv2).

## 0.3.0

- License changed from Apache-2.0 to the Functional Source License, Version 1.1,
  ALv2 Future License (FSL-1.1-ALv2). You may read, run, modify and use the code
  internally and contribute changes; offering it as a competing commercial
  product or service is not allowed. Each version becomes Apache-2.0 two years
  after its release. Versions released before 0.3.0 remain under Apache-2.0
  (see `NOTICE`).

## 0.2.1

- A redirect the client refuses is an `UpstreamRedirectError` with the
  status and request id, so its gateway error result carries `failure`
  like an HTTP error. The message is unchanged; the Location is never
  read into it.

## 0.2.0

- Gateway error results carry failure metadata: when the upstream API
  answered with an HTTP error, the result has `failure: { httpStatus,
  requestId? }`, so a host can count failures by status without reading
  their text. `requestId` is the vendor's own id from a response header
  (`REQUEST_ID_HEADERS`, the vendor's documented header first), kept only
  when it is a hex id of 8 to 64 characters (one run of hex digits,
  or groups of four or more joined by single hyphens, as in a UUID) and does not hold the
  shape of a personal number. It is checked again after redaction, so an id
  that shared a piece with the key is dropped. Never the body, the vendor's
  error code or message. The shared helpers are in `src/errors.ts`
  (`vendorRequestId`, `requestIdFrom`, `failureMetadata`).
- Business Central (a Microsoft API) answers with a `request-id` header; it is read first.

## 0.1.1 (Business Central)

- The token is sent to `https://api.businesscentral.dynamics.com` exactly,
  on every surface. No loopback, subdomain, other port or other host, and no
  override: `BC_ALLOW_CUSTOM_BASE_URL` and the `allowCustomBaseUrl` option are
  gone.
- The stdio and HTTP surfaces redact results like the gateway: the data is
  redacted before it is serialised, and a result or error that still holds a
  piece of the token is withheld.
- Answers must be non-empty JSON objects. An empty body, another content
  type, unreadable JSON and a root that is not an object are refused with
  fixed texts.
- Server-driven paging, `list_companies` included: a list's
  `@odata.nextLink` becomes `nextSkipToken`, and `skipToken` fetches the next
  page. The link itself is not passed on, and a next page that cannot be
  given as a skip token is an error, never a silently shorter list.
- The HTTP transport logs only its own paths and an error's name, never a
  stack.
- Audit fields: `companyId`, `customerId` and `invoiceId` in clear text;
  `filter` and `skipToken` hashed.
- README: authentication through Microsoft Entra (permission, admin consent,
  Business Central's permission set) and the token provider hook; the
  gateway example uses real tools.

## 0.1.0 (Business Central)

- First version from the template: ten read tools for the Business Central
  API v2.0 (companies, customers, vendors, items, sales and purchase
  invoices, accounts, general ledger entries).

The entries below are the template's history (borgels/mcp-server-template),
from before this server was made from it.


## 0.1.1

- Gateway results: the data is now in the text block too. A successful
  `callTool` result has one text block with the summary, a blank line and
  then `structuredContent` as compact JSON (`summary\n\n{...}`), as the MCP
  specification recommends for tools that return structured content. Before,
  the text held only the summary, so a client that reads only the text (as
  Claude does) got no data. The JSON is built from the final, redacted copy,
  so it is exactly `structuredContent`, and the sink check covers it. Error
  results and `structuredContent` are unchanged.
- Errors leave in final form: every error a gateway throws is a fresh
  error with no `cause`, a `stack` of just `name: message` (no frames,
  paths or function names), and name, message and stack masked against the
  secret; the sink check runs on the finished object, its non-enumerable
  fields included.
- Every element of a failure list (`failures`, `failure`, `errors`,
  `error`, `warnings`), at any depth and whatever its fields, becomes
  `{ status?, message }` with our own text; a failure context such as
  `metadata` or `amount` holds through wrappers such as `data`.
- Network, timeout and redirect errors name the method only, not the
  configured address.
- The sink check: every output of a gateway (the tool list, results, audit records and stderr lines, construction errors) is checked in its
  final form, and one that holds a piece of 6 characters of the key is
  replaced by a fixed fallback (`src/fallbacks.ts`): a withheld result, a
  fixed audit record or line, or the fixed refusal. A key that shares a
  piece with a fallback or with the tool list is refused at creation.
- Key admission: printable ASCII (0x21-0x7E) of at least 16 characters,
  checked before anything is built from the key; the corpus of our own
  string literals stays as a cheap first filter.
- A text in a failure list of a successful answer (`failures`, `errors`,
  `warnings` and the like) is replaced by our own text, like a failure
  object.
- Key admission: a gateway refuses a key shorter than 16 characters or one
  that shares a 6-character piece with any string literal in `src/`
  (`src/fixed-corpus.generated.ts`, generated by `scripts/fixed-corpus.mjs`
  and checked by a test). The refusal never repeats the key.
- Every string leaving a gateway passes the instance's redactor as the last
  step: results (a second pass after the depth placeholder), construction
  errors, and whole stderr lines with their prefix.
- A nested failure is any object with a status of 400 or more, an `error`,
  or `errors`, `message`, `detail` or `description` in a failure context
  (`failures`, `errors`, `metadata`, ...); it keeps only its status.

- The threat model's guarantees apply to the gateway (`./gateway`); the
  standalone MCP server keeps best-effort redaction. The MCP server now runs
  each call in a scope with its redactor, and every audit record (finish and
  policy refusals included) and every audit failure written to stderr is
  redacted with the same redactor, through the shared `redactDeep`.
- The redaction marker is `‹redacted›` (non-ASCII brackets). A gateway
  refuses a key that contains it or shares a 6-character piece with it.
- `nestedFailuresAsStatus` keeps only the status and our own text in a
  failure object (no message, code or detail); `create_item` uses it too.
- A network error names a system error code only from a fixed list. Errors
  about the base URL or the listen address no longer quote the scheme or the
  address.

- Threat model in the README and NEW-SERVER.md: what is guaranteed about the
  key (never persisted or shared; no vendor text in errors; results only to
  the key's tenant) and the residual risk (a vendor echoing the key back in
  data, transformed).
- `redactDeep` also checks the string form of numbers, booleans and bigints
  and replaces a match with the string `"[REDACTED]"`; it serialises a
  `toJSON` value (a Date) before redacting it. The gateway redacts a result
  first and copies it as JSON afterwards, so a deep result cannot exhaust
  the stack.
- `nestedFailuresAsStatus`: failures reported inside a successful body
  (`metadata.error`, `failures[].error`) become status-only text; used by
  `get_item`.
- An error thrown while reading a successful body becomes a fixed text.
  Errors about options no longer quote the value or the base URL's host.

- `./gateway`: every result is redacted with the instance's key, text and
  structured data, object keys included. `redactDeep` replaces values nested
  deeper than 64 levels instead of passing them on unredacted.
- `nestedFailureText(error)` for failures kept inside an otherwise returned
  result (the HTTP status or a fixed text), used by `get_item` with the new
  `includeHistory`.
- No upstream text in errors: `BusinesscentralHttpError` keeps only the status, our
  hint and a parsed Retry-After (the body is discarded unread; `payload` and
  `errorCode` are gone), a redirect error does not quote the `Location`, a
  network error names only a system error code, and audit records carry no
  vendor code. Breaking for code that read `payload` or `errorCode`.
- The redactor also removes the JSON-escaped form of a key and any piece of
  it of 6 characters or more. Configuration errors no longer quote the
  rejected value.

- `./gateway`: `createBusinesscentralGateway` takes `policy` (`enableWrites`,
  `disabledTools`, `audit` sink). An instance with a host policy reads no
  policy or audit variable from the environment (`BC_ENABLE_WRITES`,
  `BC_DISABLED_TOOLS`, `BC_AUDIT_LOG`,
  `BC_ALLOW_CUSTOM_BASE_URL`), so tenants in one process can have
  different settings. Without `policy` nothing changes.
- `./gateway`: every gateway call runs in a call scope of its own (policy or
  environment, sink, redactor), so a call made from inside another
  instance's call (from its audit sink or its fetch) never inherits that
  instance's policy, sink or redactor.
- `createBusinesscentralGateway` refuses an `apiKey` shorter than 8 characters,
  the shortest secret the redactor protects.
- Audit records are redacted as a whole with the instance's redactor before
  they reach the sink or the log file: tool name, input field names, caller,
  request id and reason, refusals included. Text is redacted before it is
  cut short, so no part of a key survives a cut.
- `businesscentralToolCatalog` entries carry `broad`, the mark for a tool that can
  read more than its name says. A tool declares it in the tool table
  (`broad: true`); it defaults to false. Hosts that grant tools per role read
  it from the catalog instead of setting it by hand.
- `./gateway`: `createBusinesscentralGateway` requires `apiKey` and `baseUrl` and no
  longer falls back to `BC_API_KEY` and `BC_BASE_URL`; a missing
  value throws when the gateway is created. The stdio and HTTP transports
  still read the environment. Behaviour change for embedders.
- Secret redaction is per client instance (`SecretRedactor`) instead of a
  process-wide registry, so gateways for different tenants in one process
  never share or retain each other's keys.
- `./gateway` exports `businesscentralToolCatalog`, a frozen, typed catalog of every
  tool with its schema, risk level and the upstream requests it may make,
  generated from the shared tool table, and the `BusinesscentralGateway` type.

## 0.1.0

- Initial version: `businesscentral_get_item` (read) and `businesscentral_create_item`
  (write, disabled unless `BC_ENABLE_WRITES=true`), stdio and
  streamable HTTP transports, `./gateway` export, JSONL audit log.

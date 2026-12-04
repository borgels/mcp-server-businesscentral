# mcp-server-businesscentral

A [Model Context Protocol](https://modelcontextprotocol.io) server for the Dynamics 365 Business Central API. It lets an MCP client (Claude or any other MCP-capable assistant) read data from the Dynamics 365 Business Central API v2.0 and, when writes are turned on, do everyday sales and bookkeeping work: customers, vendors and items, quotes, orders and invoices as drafts, posting, journals, customer payments, dimensions and attachments. On NAV 2013-2018 and Business Central before version 17 it changes customers, vendors, items, contacts, sales and purchase documents and journal lines through the standard pages.

> This is an independent, unofficial project. It is not developed, endorsed or supported by Microsoft.

- Reads by default. The change tools run only with `BC_ENABLE_WRITES=true` (or `policy.enableWrites` in the gateway). None of them touches the chart of accounts, bank accounts, users, permission sets or settings, none moves money, and the only delete is of a document whose status was read as Draft (Open in NAV) right before.
- One set of upstream credentials per server instance; the server does no per-user authorization itself (see [Security model](#security-model)).
- Two transports: stdio for local clients, stateless streamable HTTP for containers and gateways.
- Embeddable: the `./gateway` export exposes the same tools, validation, policy and audit to a host application.

## Tools

| Tool | Purpose |
|---|---|
| `businesscentral_list_companies` | The companies in the environment. |
| `businesscentral_list_customers` | Customers, paged, with an OData filter. |
| `businesscentral_get_customer` | One customer with its financial details. |
| `businesscentral_list_vendors` | Vendors (no bank accounts). |
| `businesscentral_list_items` | Items with price, cost and inventory. |
| `businesscentral_list_sales_invoices` | Sales invoices. |
| `businesscentral_get_sales_invoice` | One sales invoice with its lines. |
| `businesscentral_list_purchase_invoices` | Purchase invoices. |
| `businesscentral_list_accounts` | The chart of accounts. |
| `businesscentral_list_general_ledger_entries` | Posted general ledger entries. |
| `businesscentral_list_sales_quotes` / `get_sales_quote` | Sales quotes; one with its lines. |
| `businesscentral_list_sales_orders` / `get_sales_order` | Sales orders; one with its lines. |
| `businesscentral_get_purchase_invoice` | One purchase invoice with its lines. |
| `businesscentral_list_journals` / `list_journal_lines` | General journal batches and their unposted lines. |
| `businesscentral_list_dimensions` | Dimensions with their values. |
| `businesscentral_list_customer_payment_journals` / `list_customer_payments` | Customer payment journals and their unposted payments. |
| `businesscentral_list_web_services` | The companies and the published web services (pages and queries) that can be read, by name only. |
| `businesscentral_read_web_service` | Records from one published web service in one company, e.g. one the company published itself. Broad: the input chooses what is read. |

Changes (writes on only):

| Tool | Purpose |
|---|---|
| `businesscentral_create_customer` / `update_customer` | A customer, without bank details. |
| `businesscentral_create_vendor` / `update_vendor` | A vendor, without bank accounts. |
| `businesscentral_create_item` / `update_item` | An item. |
| `businesscentral_create_sales_quote` / `create_sales_order` / `create_sales_invoice` | A draft with its lines and line dimensions. A failed line is reported with what was created. |
| `businesscentral_delete_sales_draft` | Delete a quote, order or invoice in status Draft (read right before, deleted with that read's etag). |
| `businesscentral_post_sales_invoice` | Post a draft sales invoice (`Microsoft.NAV.post`). |
| `businesscentral_send_sales_invoice` | E-mail a posted invoice (`Microsoft.NAV.send`); a draft is refused. |
| `businesscentral_create_purchase_invoice` / `post_purchase_invoice` / `delete_purchase_invoice_draft` | A draft purchase invoice (cost per line as `unitCost`), posting it, deleting a draft. Nothing is paid. |
| `businesscentral_add_journal_lines` / `post_journal` | Lines in a general journal batch, and posting the batch. |
| `businesscentral_register_customer_payment` | A payment line in a customer payment journal, applied to an invoice. Not posted; moves no money. |
| `businesscentral_update_items`, `businesscentral_create_items` | Many items in one call (e.g. new unit prices), through `$batch`. |
| `businesscentral_create_customers`, `businesscentral_update_customers` | Many customers in one call, through `$batch`. No bank details. |
| `businesscentral_create_vendors`, `businesscentral_update_vendors` | Many vendors in one call, through `$batch`. No bank accounts. |
| `businesscentral_register_customer_payments` | Many customer payments in one call, through `$batch`. Not posted; moves no money. |
| `businesscentral_attach_document` | Attach a file (base64, at most 5 MB) to a sales document, a purchase invoice or a journal. |

Refusals start with `Refused:` (`Refused: only a draft can be deleted.`, `Refused: only a posted invoice can be sent.`, `Refused: give either an id or a number for the customer.`, `Refused: nothing to change.`, `Refused: the file content is not valid base64 or is too large.`).

`BC_API_KEY` is a bearer access token for the tenant from Microsoft Entra (client credentials, `https://api.businesscentral.dynamics.com/.default`), and `BC_BASE_URL` is `https://api.businesscentral.dynamics.com/v2.0/<tenant id>/<environment>/api/v2.0`. The app must be set up in Business Central on the page Microsoft Entra Applications, with a permission set: D365 READ for reads only, D365 BUS FULL ACCESS for the changes. Microsoft does not allow SUPER for an app.

### NAV or Business Central at an IT provider

An installation that runs at an IT provider (or at the company itself) and publishes its web services on an https address reached over the internet can be connected directly, with NavUserPassword:

- `BC_USERNAME`: the user in NAV or Business Central.
- `BC_API_KEY`: that user's web service access key (or password; at least 16 characters).
- `BC_BASE_URL`: the API root, `https://<host>:<port>/<instance>/api/v2.0`, or the web services root, `https://<host>:<port>/<instance>/ODataV4`. The other root is derived from it.

The key is sent as Basic. The address must be https and not local: `localhost`, bare names, `.local`, `.internal` and loopback, private, link-local, shared and multicast IP literals are refused. A public name that resolves to a local address is for the embedding host to refuse, since it controls the network the server runs in. The entity tools need API v2.0 (Business Central 17 and later); older NAV versions are changed through the standard pages (see below) and read through their published web services. An installation that cannot be reached from outside is not covered by this server alone.

### Published web services

`list_web_services` reads the service document and the companies under the web services root, and `read_web_service` reads one entity set (a published page or query) in one company. Service names must be plain names (letters, digits and underscores); the company name is quoted and encoded. They are reads only: a published page can change things the change tools never touch (bank details, setup), and that cannot be told from its name, so no change goes through them. Even a read runs the page's own code (its triggers on opening and reading a record), and a published page can read what the entity tools deliberately leave out, such as vendor bank accounts; that is why `read_web_service` is broad. Multi-tenant on-premises installations (`?tenant=`) are not supported.

### Changes in older NAV through the standard pages

NAV 2013-2018 and Business Central before version 17 have no API v2.0, so the entity tools answer not found there. The `nav_*` tools change such an installation through Microsoft's standard pages, published as web services (OData v4) by the IT provider under any service name:

| Tool | Standard page |
|---|---|
| `businesscentral_nav_list_pages` | Read: which of the pages below are published in a company, and which are missing. |
| `businesscentral_nav_create_customer` / `nav_update_customer` | Customer Card (21). No bank details. |
| `businesscentral_nav_create_vendor` / `nav_update_vendor` | Vendor Card (26). No bank accounts, payment method or creditor number. |
| `businesscentral_nav_create_item` / `nav_update_item` | Item Card (30). |
| `businesscentral_nav_create_contact` / `nav_update_contact` | Contact Card (5050). |
| `businesscentral_nav_create_sales_quote` / `_order` / `_invoice` / `_credit_memo` | Sales Quote (41), Sales Order (42), Sales Invoice (43), Sales Credit Memo (44), with their lines part. Status Open; nothing is posted, released or sent. |
| `businesscentral_nav_update_sales_document` | Header fields (dates, references) of an open sales document. |
| `businesscentral_nav_delete_sales_draft` | Delete an open sales document; an order with a shipped or invoiced line is refused. |
| `businesscentral_nav_create_purchase_invoice` / `nav_delete_purchase_invoice_draft` | Purchase Invoice (51), with its lines. Nothing is posted or paid. |
| `businesscentral_nav_add_sales_lines` / `nav_add_purchase_lines` | Lines on an existing sales document or purchase invoice in status Open, read right before, numbered after its last line. |
| `businesscentral_nav_list_customers` / `_vendors` / `_items` / `_contacts` | Read the card pages above: a fixed list of fields per page (no bank or payment fields), with `where`, `fields`, `orderBy`, `descending`, `top`, `skip` and `skipToken`. |
| `businesscentral_nav_list_sales_documents` / `nav_get_sales_document` | Read open sales documents of one type; one with its lines. |
| `businesscentral_nav_list_purchase_invoices` / `nav_get_purchase_invoice` | Read open purchase invoices; one with its lines. |
| `businesscentral_nav_add_journal_lines` | General Journal (39) or Cash Receipt Journal (255): lines in a batch named by template and batch code, numbered after the batch's last line. Only a General or Cash Receipts template, read first through the General Journal Templates (101); no payment or refund on a vendor or bank line. Nothing is posted. |

- **Told by object id, never by name.** When the page Web Services (810) is published too, its rows give each service's object type and id, and only a service published from the right page id is used; a copy under another id (50021) is refused. Without it, a service is told by its key and fields in `$metadata`, never by having one of the payment journal's fields, and a document page also by the document type of a record it shows (so a document page that shows no document yet needs page 810). The IT provider gets one sentence naming the page to publish.
- **Fixed fields.** Each tool maps its own input fields to the page's field names; a field the published page lacks (a field added in a later version) is refused before anything is sent. Bank and payment fields (bank account, IBAN, SWIFT, preferred bank account, payment method, creditor number, payment reference, the recipient's bank account, pay-to) are not in any list, and a last check refuses any body that has one.
- **Never:** the chart of accounts, users, permissions or setup; posting (the standard pages have no posting action over OData in these versions: a person posts in NAV); moving money (the Payment Journal, 256, is not used, and no line goes into a Payments template); deleting anything but a document in status Open, read right before, with that read's etag (and never one that was printed or sent: a sales document only when its page shows `No_Printed` and the value is 0, so without that field nothing is deleted; a purchase invoice never with `No_Printed` above 0). Posted documents are on other pages and cannot be reached.
- **Versions.** Every update and delete carries the etag just read (If-Match). Option values are sent as plain strings, or as enum members when `$metadata` describes the option as an enum.
- **Answers.** A change answers the record's number and the tool's own fields, never the rest of the page (a card page shows bank fields too).

The company's own published pages stay reads only (`read_web_service`).

## Quick start

Requires Node.js 22 or later and an API key for the Dynamics 365 Business Central API.

```bash
npx mcp-server-businesscentral
```

Or build from source:

```bash
git clone https://github.com/borgels/mcp-server-businesscentral.git
cd mcp-server-businesscentral
npm ci
npm run build
```

Claude Code:

```bash
claude mcp add businesscentral \
  --env BC_API_KEY=<key> --env BC_BASE_URL=<base url> \
  -- npx -y mcp-server-businesscentral
```

Claude Desktop (`claude_desktop_config.json`), or any client that launches stdio servers:

```json
{
  "mcpServers": {
    "businesscentral": {
      "command": "npx",
      "args": ["-y", "mcp-server-businesscentral"],
      "env": {
        "BC_API_KEY": "<key>",
        "BC_BASE_URL": "<base url>"
      }
    }
  }
}
```

### Docker and HTTP

Images are published to `ghcr.io/borgels/mcp-server-businesscentral`: `latest` and the commit SHA from `main`, and `vX.Y.Z` for release tags. The container serves streamable HTTP at `/mcp` on port 3000, plus an unauthenticated `GET /healthz`.

```bash
TOKEN=$(openssl rand -hex 32); echo "$TOKEN"
docker run -d --name businesscentral-mcp -p 127.0.0.1:3000:3000 \
  -e BC_API_KEY=<key> \
  -e BC_BASE_URL=<base url> \
  -e MCP_HTTP_TOKEN="$TOKEN" \
  ghcr.io/borgels/mcp-server-businesscentral:latest

claude mcp add --transport http businesscentral http://127.0.0.1:3000/mcp \
  --header "Authorization: Bearer $TOKEN"
```

To keep an audit log in the container, mount a writable directory and point `BC_AUDIT_LOG` into it (e.g. `-v businesscentral-audit:/audit -e BC_AUDIT_LOG=/audit/audit.jsonl`); the image runs as the `node` user and `/app` is not writable.

Clients send `Authorization: Bearer <MCP_HTTP_TOKEN>`. The server will not start on a non-loopback address without a token of at least 32 characters. It does not terminate TLS; run it behind a reverse proxy or gateway that does.

## Configuration

Configuration is read from the environment (see `.env.example`). Invalid numbers, booleans, URLs and unknown tool names stop the server at startup. Booleans accept `true`/`false`, `1`/`0`, `yes`/`no` and `on`/`off`.

### Upstream API

| Variable | Default | Description |
|---|---|---|
| `BC_API_KEY` | – | **Required.** A bearer access token for Business Central from Microsoft Entra (see Authentication). |
| `BC_BASE_URL` | – | **Required.** `https://api.businesscentral.dynamics.com/v2.0/<tenant id>/<environment>/api/v2.0`. Without `BC_USERNAME`, any other host, port, scheme or subdomain is refused; there is no override. With `BC_USERNAME`, any https address that is not local (see [NAV or Business Central at an IT provider](#nav-or-business-central-at-an-it-provider)). |
| `BC_USERNAME` | – | User name for NavUserPassword at an installation at an IT provider. Set, `BC_API_KEY` is the web service access key or password and is sent as Basic. |
| `BC_TIMEOUT_MS` | `30000` | Timeout per request attempt. |
| `BC_MAX_CONCURRENCY` | `4` | Maximum concurrent upstream requests. |
| `BC_MAX_RESPONSE_BYTES` | `10485760` | Largest response body read (at most 100 MB). |

### Access control

| Variable | Default | Description |
|---|---|---|
| `BC_ENABLE_WRITES` | `false` | Allow the change tools. Off, they are refused before anything is sent. |
| `BC_DISABLED_TOOLS` | – | Comma-separated tool names to disable, with or without the `businesscentral_` prefix. |
| `BC_AUDIT_LOG` | – | Path of a JSONL audit log: one record per tool call start, finish and error, with ids in clear text, free text hashed, duration, status and the caller passed by an embedding host. Write tools refuse to run if the log cannot be written. |

### HTTP transport

| Variable | Default | Description |
|---|---|---|
| `MCP_HTTP_TOKEN` | – | Bearer token, at least 32 printable ASCII characters (also on loopback). Required unless bound to loopback. |
| `MCP_HTTP_HOST` or `HOST` | `127.0.0.1` (`0.0.0.0` in the image) | Bind address; `MCP_HTTP_HOST` takes precedence. |
| `PORT` | `3000` | Listen port. |
| `MCP_ALLOWED_ORIGINS` | localhost origins | Comma-separated browser origins allowed to call the server. |
| `MCP_ALLOW_ANY_ORIGIN` | `false` | Allow any origin; requires a token. |
| `MCP_ALLOWED_HOSTS` | loopback names on a loopback bind | Comma-separated accepted `Host` header names. |
| `MCP_MAX_BODY_BYTES` | `10485760` | Maximum request body. |
| `MCP_AUTH_FAILURE_LIMIT`, `MCP_AUTH_FAILURE_WINDOW_MS` | `20`, `60000` | Failed-authentication limit per client address; `0` disables it. |
| `MCP_HTTP_ALLOW_UNAUTHENTICATED` | `false` | Permit a non-loopback bind without a token. Only for isolated networks. |

## Embedding (`./gateway`)

A host application can run the tools in-process instead of over MCP:

```ts
import { createBusinesscentralGateway, businesscentralToolCatalog } from 'mcp-server-businesscentral/gateway';

// One instance per call, with an access token the host has just fetched for the tenant.
const gateway = createBusinesscentralGateway({
  apiKey: await tokens.accessToken(tenantId),
  baseUrl: `https://api.businesscentral.dynamics.com/v2.0/${tenantId}/Production/api/v2.0`,
  policy: {},
});
const companies = await gateway.callTool('list_companies', {}, { caller: 'user-42' });
const customers = await gateway.callTool('list_customers', { companyId, top: 50 }, { caller: 'user-42' });
```

## Authentication (Microsoft Entra)

Business Central's API takes a bearer access token from Microsoft Entra. This server does not fetch one: the key it is given (`apiKey`, or `BC_API_KEY`) *is* the access token, and the host is the token provider.

- **The app.** Register a multitenant app in Microsoft Entra with the application permission **Dynamics 365 Business Central, `API.ReadWrite.All`** and a certificate. An administrator in the customer's tenant gives admin consent (`https://login.microsoftonline.com/organizations/v2.0/adminconsent?client_id=...&scope=https://api.businesscentral.dynamics.com/.default&redirect_uri=...`). In Business Central, an administrator who may manage permissions adds the app on the page **Microsoft Entra Applications** with state Enabled and a permission set: **D365 READ** for reads, **D365 BUS FULL ACCESS** for the changes (an app cannot be given SUPER). That set, not the Entra permission's name, decides what the app can do. See Microsoft's [service-to-service guide](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/automation-apis-using-s2s-authentication).
- **The token provider hook (gateway).** The host fetches an access token for the tenant with client credentials and its certificate (`https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token`, scope `https://api.businesscentral.dynamics.com/.default`), caches it until shortly before it ends, and creates a gateway instance per call with the current token. Renewal is the host's: an instance never outlives the token it was given.
- **Standalone server.** `BC_API_KEY` is a token fetched the same way. It lasts about an hour, and the process does not renew it: the standalone server is for trying the tools, not for running unattended.

- **Explicit credentials.** `apiKey` and `baseUrl` are required; a missing value throws when the gateway is created. A gateway never reads `BC_API_KEY` or `BC_BASE_URL` from the environment, so one tenant cannot silently fall back to the process's credentials. The stdio and HTTP transports still read them from the environment.
- **Several tenants in one process.** Create one gateway per set of credentials. Each instance redacts error text, tool results and audit records with its own key only; no secret is kept in a process-wide registry, and a dropped instance releases its key.
- **Instance policy from the host.** Pass `policy` to `createBusinesscentralGateway`: `enableWrites` (default false), `disabledTools` (must name known tools) and `audit`, a function that receives each audit record instead of `BC_AUDIT_LOG` (without it the instance writes no audit; a write tool does not run if the sink throws on its start record). An instance with `policy` reads none of `BC_ENABLE_WRITES`, `BC_DISABLED_TOOLS` or `BC_AUDIT_LOG`, so tenants in one process can have different settings. Without `policy` the instance uses the environment, like the MCP server. Each call runs in a scope of its own, so a call made from inside another instance's call never inherits its policy, sink or redactor, and every audit record is redacted as a whole with the instance's own key before the sink sees it. The limits (`BC_TIMEOUT_MS`, ...) are still read from the environment and apply to every gateway in the process. Per-user and per-tenant authorization is the host's job.
- **Result format.** A successful `callTool` result has `structuredContent` and one text block: a short summary, a blank line, and the same data as compact JSON, as the MCP specification recommends (many clients read only the text). The JSON is built from the redacted result, so it holds exactly `structuredContent`. An error result has only its text, and, when the upstream API answered with an HTTP error (or a redirect, which is refused), `failure: { httpStatus, requestId? }`: the status, and the vendor's request id from a response header (`REQUEST_ID_HEADERS` in `src/errors.ts`) only when it is a hex id of 8 to 64 characters (one run of hex digits, or groups of four or more joined by single hyphens, as in a UUID) and does not hold the shape of a personal number. A host can count failures from it without reading their text. Never the response body, the vendor's error code or message.
- **Changes in batch.** A batch tool changes many independent rows in one call (`src/batch.ts`, `src/businesscentral/batches.ts`): its input is `companyId` and `items`, 1 to 200 rows (`MAX_BATCH_ITEMS`). Every row is checked before anything is sent (its schema, its GUIDs, that it changes something, and that no two rows change the same record); one bad row and nothing is sent, and the error names the row. The rows go through Business Central's OData `$batch` (`POST /$batch`), 50 requests per batch (Business Central takes 100, but a batch of 100 creates can run past the timeout, and then all of it is unknown), without an atomicity group and with `Prefer: odata.continue-on-error`, so each row succeeds or fails on its own and is matched to its answer by id; a row Business Central does not answer is unknown. The answer's `structuredContent` has `total`, `ok`, `failed`, `unknown` and `items`, one outcome per row by its `index`: `ok`, `failed` (Business Central refused the row, or the whole `$batch`, with a 4xx other than 408: not carried out; the reason names the status and Business Central's error code, never its message) or `unknown` (a 3xx, 408 or 5xx, a row without an answer, a timeout: it may have been carried out, so check it before repeating it). After a 401, 403 or 429 on a `$batch` no more are sent. The text says that the call changed nothing only when every row failed, and only then is the result an error. The catalog marks a batch tool with `batch: { itemsField: 'items', maxItems, itemLogFields }`, the fields of a row a host may log, so a host can write one log line per row before the call. A batch result withheld by the key check (gateway and MCP server) says that its rows may have been carried out. For the host's permission check a batch is one call to one tool.
- **Tool catalog.** `businesscentralToolCatalog` is a frozen list of every tool: `name` (without the `businesscentral_` prefix), `title`, `description`, `riskLevel` (`read`, `write` or `destructive`), `enabledByDefault`, `inputSchema` (JSON Schema), `batch` (only on a batch tool, see above), `broad` (true when a tool can read more than its name says, so a host gives it only to roles that may read everything) and `upstream`, the API requests the tool may make (`access`, `method` and path template). It is generated from the same tool table as the MCP server, so it cannot drift from the registered tools. `businesscentralGatewayTools` holds the same definitions without `upstream` and `broad`; `gateway.tools` lists those enabled on the instance.

## Threat model

What this server guarantees about the API key, and what it does not. It is
the yardstick for every change that touches errors, results or audit.

**Scope.** Guarantees (a), (b) and (c) apply to the embeddable gateway
(`./gateway`), the surface a multi-tenant host uses. The standalone MCP
server, configured from the environment for one key, keeps best-effort
redaction: its errors and audit records are redacted with its key, but it is
not held to these guarantees.

**Guaranteed:**

- **(a) The key never reaches anything persisted or shared:** audit sinks and
  the audit log file, logs, error texts, export hooks or files. Errors are
  our own texts; audit records and everything a gateway instance returns are
  redacted with the instance's own key before they leave it.
- **(b) No vendor-controlled free text in errors.** An error carries our own
  fixed text, the HTTP status, numbers we parse (Retry-After), and codes from
  a fixed list we wrote down; never a response body, a vendor message or
  code, a redirect's `Location`, a type or field name from the vendor, or
  the message of an error thrown while reading a response. A failure kept
  inside an otherwise returned result is the status or a fixed text as well.
  Errors never quote the key, the configured address or a refused configuration value (a timeout names its limit in milliseconds).
- **(c) Results go only to the tenant whose key it is.** One gateway
  instance per tenant; every call runs in a scope of its own; nothing about a
  tenant is kept in process-wide state. The MCP server serves one key.

**Not guaranteed (residual risk):** a vendor that deliberately echoes the
customer's own key back in data. Results are redacted on a best-effort
basis: the exact key, its URL- and JSON-encoded forms and any piece of it of
6 characters or more, in strings, object keys and the string form of
numbers and booleans, are replaced by `"‹redacted›"` before anything is
serialised. A key that comes back otherwise transformed (split into pieces
shorter than 6 characters, reversed, re-encoded, hashed) is not recognised.
Such data reaches only the tenant whose key it is, which already holds the
key. **What leaves a gateway holds no piece of the key.** This is checked at
the sink, not inferred from our texts: every output is checked in its final
form, and one that holds a piece of 6 characters of the key (or of one of
its encoded forms) is replaced by a fixed fallback. The outputs are the tool
list, every tool result as a whole (outer fields such as `isError`
included), audit records and stderr lines, and construction errors. A result becomes a fixed
"withheld" error, an audit record or line becomes a fixed one, and a
construction error becomes the fixed refusal. Every error a gateway throws is a fresh error in final form: no `cause`, a `stack` of only `name: message` (no frames, paths or function names), and name, message and stack masked against the secret. The fallbacks are a small,
closed set (`src/fallbacks.ts`), and a key that shares a piece with any of
them, or with the tool list, is refused when the gateway is created.

**Key admission.** Every key is a secret the vendor issues. A gateway
accepts only printable ASCII (0x21-0x7E) of at least 16 characters, checked
before anything is built from the key. As a cheap first filter it also
refuses a key that shares a piece of 6 characters with a string literal in
`src/` (`src/fixed-corpus.generated.ts`, kept up to date by a test). The
refusal is a fixed text that never repeats the key. The standalone MCP server (stdio and HTTP) redacts its results like the
gateway: the data is redacted before it is serialised, and a result or error
that still holds a piece of the key is withheld.

## Security model

- **One shared identity.** Every caller acts with the rights of the configured API key. Give it the least rights that work and rotate it regularly.
- **Per-user authorization belongs in front of the server.** The server checks a single bearer token and does not know the end user. For multi-user use, run it behind an identity-aware gateway that decides which users may call which tools, holds the bearer token, and is the only network path to the server. Hosts can also embed the tools through the `./gateway` module export and pass the caller identity into the audit log.
- **Tool access is not data access.** A gateway controls who may call which tool; every permitted caller still sees everything the API key can see. To separate data, run several instances with different keys.
- **Changes are opt-in and narrow.** Read tools get a client that refuses anything but GET. Change tools run only when writes are on, write their audit start record first (fail closed), are never retried, and have no tool for the chart of accounts, bank accounts, users, permission sets, settings or moving money. A delete reads the document's status first and deletes only a Draft, with that read's etag in If-Match. The second fence is Business Central's own permission set on the app.
- **Upstream content is untrusted input.** Data returned by the API may be written by anyone with access to it. Tool results label it as data; clients that combine this server with other tools should treat it accordingly.
- **The token stays on the API host.** It is sent to `https://api.businesscentral.dynamics.com` exactly (no subdomain, other port or loopback, on every surface; there is no override), redirects are never followed, answers must be JSON objects, results on every surface (gateway, stdio and HTTP) are redacted and withheld when they still hold a piece of the token, the HTTP transport logs only its own paths and no stacks, and error messages and audit records are redacted (by each instance, with that instance's key) and size-capped. See the threat model above for what is and is not guaranteed.
- **The HTTP transport fails closed.** It refuses to start on a non-loopback address or with any origin allowed unless a token is set, compares tokens in constant time, throttles failed authentication per client address, checks `Origin` and `Host` (DNS rebinding), and caps request bodies.

Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Development

```bash
npm run dev          # stdio transport
npm run dev:http     # HTTP transport on 127.0.0.1:3000
npm run typecheck
npm test
npm run build
```

Project layout:

| Path | Contents |
|---|---|
| `src/tools/businesscentral.ts` | Shared tool table (MCP and gateway), policy and audit wrapper. |
| `src/businesscentral/` | Upstream client, API calls, policy, audit, tool annotations. |
| `src/transports/` | stdio and HTTP entry points; HTTP auth, origin and host checks. |
| `src/gateway.ts` | Embeddable entry point (`./gateway` export). |
| `src/config-env.ts` | Validated environment readers. |

## Releasing

1. Bump the version in `package.json`, `server.json` (`version` and the npm package `version`) and `src/version.ts`; tests and CI check that they agree. Update `CHANGELOG.md`. Merge.
2. Tag the merged commit and push the tag: `git tag vX.Y.Z && git push origin vX.Y.Z`.
3. `release.yml` tests, packs and publishes the tarball to npm through trusted publishing (no stored token; npm adds provenance when the repository is public), then publishes `server.json` to the MCP Registry. Versions already on npm or in the registry are skipped, so a failed run can be re-run. Pre-release tags (`vX.Y.Z-rc.1`) go to the npm dist-tag `next` and not to the registry. `publish.yml` pushes the `vX.Y.Z` image.

The first version of a new package is published by hand; see the header of `.github/workflows/release.yml` (and [docs/NEW-SERVER.md](docs/NEW-SERVER.md)).

## License

The code is source-available under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE) (FSL-1.1-ALv2).

In plain words:

- **Allowed:** reading the code, running it, changing it, using it inside your own organisation (also commercially), using it for non-commercial education and research, and contributing changes back.
- **Not allowed:** making it, or something built from it, available to others as a commercial product or service that competes with it, for example a hosted service with the same functionality.
- **Becomes Apache-2.0:** each version is also licensed under the Apache License 2.0 from two years after it is released.
- **Earlier versions:** versions released before 0.3.0 were licensed under Apache-2.0 and remain so.

The terms in [LICENSE](LICENSE) are what apply; this summary does not replace them. See also [NOTICE](NOTICE).

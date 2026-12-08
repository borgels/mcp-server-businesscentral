# Configuration

How the server connects to Business Central, and every setting it reads.

## Business Central online

`BC_API_KEY` is a bearer access token for the tenant from Microsoft Entra (client credentials, `https://api.businesscentral.dynamics.com/.default`), and `BC_BASE_URL` is `https://api.businesscentral.dynamics.com/v2.0/<tenant id>/<environment>/api/v2.0`. The app must be set up in Business Central on the page Microsoft Entra Applications, with a permission set: D365 READ for reads only, D365 BUS FULL ACCESS for the changes. Microsoft does not allow SUPER for an app.

### Authentication (Microsoft Entra)

Business Central's API takes a bearer access token from Microsoft Entra. This server does not fetch one: the key it is given (`apiKey`, or `BC_API_KEY`) *is* the access token, and the host is the token provider.

- **The app.** Register a multitenant app in Microsoft Entra with the application permission **Dynamics 365 Business Central, `API.ReadWrite.All`** and a certificate. An administrator in the customer's tenant gives admin consent (`https://login.microsoftonline.com/organizations/v2.0/adminconsent?client_id=...&scope=https://api.businesscentral.dynamics.com/.default&redirect_uri=...`). In Business Central, an administrator who may manage permissions adds the app on the page **Microsoft Entra Applications** with state Enabled and a permission set: **D365 READ** for reads, **D365 BUS FULL ACCESS** for the changes (an app cannot be given SUPER). That set, not the Entra permission's name, decides what the app can do. See Microsoft's [service-to-service guide](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/automation-apis-using-s2s-authentication).
- **The token provider hook (gateway).** The host fetches an access token for the tenant with client credentials and its certificate (`https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token`, scope `https://api.businesscentral.dynamics.com/.default`), caches it until shortly before it ends, and creates a gateway instance per call with the current token. Renewal is the host's: an instance never outlives the token it was given. See [embedding.md](embedding.md).
- **Standalone server.** `BC_API_KEY` is a token fetched the same way. It lasts about an hour, and the process does not renew it: the standalone server is for trying the tools, not for running unattended.

## NAV or Business Central at an IT provider

An installation that runs at an IT provider (or at the company itself) and publishes its web services on an https address reached over the internet can be connected directly, with NavUserPassword:

- `BC_USERNAME`: the user in NAV or Business Central.
- `BC_API_KEY`: that user's web service access key (or password; at least 16 characters).
- `BC_BASE_URL`: the API root, `https://<host>:<port>/<instance>/api/v2.0`, or the web services root, `https://<host>:<port>/<instance>/ODataV4`. The other root is derived from it.

The key is sent as Basic. The address must be https and not local: `localhost`, bare names, `.local`, `.internal` and loopback, private, link-local, shared and multicast IP literals are refused. A public name that resolves to a local address is for the embedding host to refuse, since it controls the network the server runs in. The entity tools need API v2.0 (Business Central 17 and later); older NAV versions are changed through the standard pages ([tools.md](tools.md#changes-in-older-nav-through-the-standard-pages)) and read through their published web services. An installation that cannot be reached from outside is not covered by this server alone.

## Environment variables

Configuration is read from the environment (see `.env.example`). Invalid numbers, booleans, URLs and unknown tool names stop the server at startup. Booleans accept `true`/`false`, `1`/`0`, `yes`/`no` and `on`/`off`.

### Upstream API

| Variable | Default | Description |
|---|---|---|
| `BC_API_KEY` | – | **Required.** A bearer access token for Business Central from Microsoft Entra (see [Authentication](#authentication-microsoft-entra)). |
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

## Docker and HTTP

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

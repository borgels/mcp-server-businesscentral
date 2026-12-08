# mcp-server-businesscentral

A [Model Context Protocol](https://modelcontextprotocol.io) server for Microsoft Dynamics 365 Business Central. It lets Claude, or any other MCP-capable assistant, answer questions about customers, vendors, items, invoices and the ledger, and, when changes are turned on, do everyday sales and bookkeeping work: quotes, orders and invoices as drafts, posting, journals and customer payments. Older NAV (2013-2018) and Business Central before version 17 are covered too, through the standard pages.

> This is an independent, unofficial project. It is not developed, endorsed or supported by Microsoft.

- **Reads by default.** Changes run only when you turn them on.
- **Never the risky parts.** No tool touches the chart of accounts, bank details, users, permission sets or settings, none moves money, and the only delete is of a draft, checked right before.
- **Built to be run for others.** The access token is kept out of errors, logs and results, and a host can embed the tools and act for the person asking.

## What you can ask

The answers below are shortened. The company, customers and numbers are made up.

**"Which customers owe us the most right now?"**
> Northwind Retail owes 184,200.00, of which 62,000.00 is overdue. Then Harbour Foods (91,450.00) and Bluebell Cafés (38,900.00).

Uses `businesscentral_list_customers` and `businesscentral_get_customer`.

**"Make a quote for Harbour Foods: 40 cases of item 1000 at the usual price."**
> Draft quote S-QUO1042 for Harbour Foods: 40 × item 1000 at 245.00, total 9,800.00 excl. VAT. Nothing has been sent.

Uses `businesscentral_create_sales_quote`.

**"Which purchase invoices did we receive this week, and from whom?"**
> 6 invoices for 48,310.00 in total: 3 from Fjord Packaging, 2 from Nordic Freight and 1 from Westside Electric.

Uses `businesscentral_list_purchase_invoices`.

**"Raise the unit price of all items in group COFFEE by 4 %."**
> 23 items updated, each with its old and new unit price.

Uses `businesscentral_list_items` and `businesscentral_update_items`.

**"Register Bluebell Cafés' payment of 12,500.00 against invoice 103017."**
> A payment line for 12,500.00 is in the customer payment journal, applied to invoice 103017. It is not posted yet.

Uses `businesscentral_register_customer_payment`.

**"What did we spend on account 6100 last month?"**
> 14 entries for 27,640.00 in total, most of it rent (22,000.00).

Uses `businesscentral_list_general_ledger_entries`.

## What it covers

| Area | What the assistant can do |
|---|---|
| Customers, vendors, items | Read; create and update, also many at once (no bank details) |
| Sales | Quotes, orders and invoices as drafts; post and e-mail an invoice; delete a draft |
| Purchases | Read invoices; create, post or delete a draft purchase invoice (nothing is paid) |
| Bookkeeping | Chart of accounts and ledger entries (read); journal lines and posting a journal; customer payments (not posted) |
| Dimensions and attachments | Read dimensions; attach a file to a document or journal |
| Published web services | Read the pages and queries the company has published |
| Older NAV | Customers, vendors, items, contacts, sales and purchase documents and journal lines through the standard pages; no posting |

Every tool, with what it refuses, is in [docs/tools.md](docs/tools.md).

## Quick start

Requires Node.js 22 or later and an access token for Business Central from Microsoft Entra, or a web service access key for NAV or Business Central at an IT provider. [docs/configuration.md](docs/configuration.md) explains how to get either. Build from source:

```bash
git clone https://github.com/borgels/mcp-server-businesscentral.git
cd mcp-server-businesscentral
npm ci
npm run build
# the stdio server is then: node dist/transports/stdio.js
```

Claude Code:

```bash
claude mcp add businesscentral \
  --env BC_API_KEY=<key> --env BC_BASE_URL=<base url> \
  -- node /path/to/mcp-server-businesscentral/dist/transports/stdio.js
```

Claude Desktop (`claude_desktop_config.json`), or any client that launches stdio servers:

```json
{
  "mcpServers": {
    "businesscentral": {
      "command": "node",
      "args": ["/path/to/mcp-server-businesscentral/dist/transports/stdio.js"],
      "env": {
        "BC_API_KEY": "<key>",
        "BC_BASE_URL": "<base url>"
      }
    }
  }
}
```

Add `BC_ENABLE_WRITES=true` to allow changes. A token from Microsoft Entra lasts about an hour and the standalone server does not renew it, so it is for trying the tools; a host that renews tokens embeds the server instead ([docs/embedding.md](docs/embedding.md)). A Docker image that serves HTTP is described in [docs/configuration.md](docs/configuration.md#docker-and-http).

## Security in short

- Every caller acts with the rights of one app or user in Business Central. Give it the smallest permission set that works (D365 READ for reads only), and put per-user access control in a gateway in front of the server.
- The token is sent only to the Business Central API, and is redacted from errors, logs, the audit log and every result.
- Text from Business Central can be written by anyone with access to it, so treat it as untrusted input.
- Customers, vendors and documents contain personal data, which reaches the language model your client uses.

The security model and threat model are in [docs/security.md](docs/security.md). Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Documentation

- [docs/tools.md](docs/tools.md): every tool, published web services and the standard pages in older NAV.
- [docs/configuration.md](docs/configuration.md): authentication, NAV at an IT provider, all settings, Docker and HTTP.
- [docs/security.md](docs/security.md): security model and threat model.
- [docs/embedding.md](docs/embedding.md): running the tools inside your own application (`./gateway`), result format and batch changes.
- [docs/development.md](docs/development.md): development, project layout and releasing.
- [CHANGELOG.md](CHANGELOG.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## License

The code is source-available under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE) (FSL-1.1-ALv2).

In plain words:

- **Allowed:** reading the code, running it, changing it, using it inside your own organisation (also commercially), using it for non-commercial education and research, and contributing changes back.
- **Not allowed:** making it, or something built from it, available to others as a commercial product or service that competes with it, for example a hosted service with the same functionality.
- **Becomes Apache-2.0:** each version is also licensed under the Apache License 2.0 from two years after it is released.
- **Earlier versions:** versions released before 0.3.0 were licensed under Apache-2.0 and remain so.

The terms in [LICENSE](LICENSE) are what apply; this summary does not replace them. See also [NOTICE](NOTICE).

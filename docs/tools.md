# Tools

Every tool the server offers. The change tools run only with `BC_ENABLE_WRITES=true` (or `policy.enableWrites` in the gateway); see [configuration.md](configuration.md#access-control).

## Reads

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

## Changes

Writes on only:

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

None of the change tools touches the chart of accounts, bank accounts, users, permission sets or settings, none moves money, and the only delete is of a document whose status was read as Draft (Open in NAV) right before. How batch tools report each row is described in [embedding.md](embedding.md#changes-in-batch).

Refusals start with `Refused:` (`Refused: only a draft can be deleted.`, `Refused: only a posted invoice can be sent.`, `Refused: give either an id or a number for the customer.`, `Refused: nothing to change.`, `Refused: the file content is not valid base64 or is too large.`).

## Published web services

`list_web_services` reads the service document and the companies under the web services root, and `read_web_service` reads one entity set (a published page or query) in one company. Service names must be plain names (letters, digits and underscores); the company name is quoted and encoded. They are reads only: a published page can change things the change tools never touch (bank details, setup), and that cannot be told from its name, so no change goes through them. Even a read runs the page's own code (its triggers on opening and reading a record), and a published page can read what the entity tools deliberately leave out, such as vendor bank accounts; that is why `read_web_service` is broad. Multi-tenant on-premises installations (`?tenant=`) are not supported.

## Changes in older NAV through the standard pages

NAV 2013-2018 and Business Central before version 17 have no API v2.0, so the entity tools answer not found there. The `nav_*` tools change such an installation through Microsoft's standard pages, published as web services (OData v4) by the IT provider under any service name. How to connect such an installation is in [configuration.md](configuration.md#nav-or-business-central-at-an-it-provider).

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

import { BusinesscentralHttpError } from '../errors.js';
import type { UpstreamClient } from './client.js';
import { optionText, optionValue, type NavEntityType, type NavMetadata } from './nav-metadata.js';
import { readInstallation, requirePage, type FoundPage, type Installation, type NavPageKind } from './nav-pages.js';
import { companySegment } from './web-services.js';
import { REFUSED_NO_FIELDS, REFUSED_NOT_DRAFT } from './writes.js';

/**
 * Changes in NAV 2013-2018 and Business Central before version 17 through Microsoft's standard pages, published as web
 * services (OData v4): src/businesscentral/nav-pages.ts tells the pages by their object id. Each tool writes a fixed list
 * of fields, mapped here from the tool's input to the page's field names; a field the published page does not have is
 * refused before anything is sent.
 *
 * Never: bank details of any kind (bank account, IBAN, SWIFT, preferred bank account, payment method, creditor number,
 * payment reference, the recipient's bank account, pay-to), the chart of accounts, users, permissions or setup, posting,
 * moving money, or deleting anything but a document in status Open read right before the delete (and an order with no
 * shipped or invoiced line). A last check refuses any body with a field that looks like bank or payment details, so a
 * mistake in a field list cannot send one. Every change of an existing record carries the etag just read (If-Match).
 */

export const REFUSED_FIELD_MISSING = 'Refused: the published page has no field for';
export const REFUSED_NOT_OPEN = 'Refused: only an open document can be changed.';
export const REFUSED_NOT_FOUND = 'Refused: there is no such record on the page.';
export const REFUSED_FORBIDDEN_FIELD = 'Refused: bank and payment details are never written.';
/** A sales document whose page does not show whether it was printed or sent: it may have reached the customer. */
export const REFUSED_NOT_SHOWN_PRINTED = 'Refused: the published page does not show whether the document was printed or sent.';
export const REFUSED_JOURNAL_TYPE = 'Refused: only a general or cash receipts journal can get lines.';
export const REFUSED_PAYMENT_LINE = 'Refused: a payment or refund on a vendor or bank line is never written.';

/** Field names that are never written through any page, whatever a field list says. */
const FORBIDDEN_FIELD = /bank|iban|swift|giro|creditor|payment_method|payment_reference|recipient|pay_to|direct_debit|mandate|fik|password|user_id|permission/i;

/** One field a tool may set: its input name, the page's field name, and whether it is an option (enum) value. */
export interface NavField {
  readonly input: string;
  readonly field: string;
  readonly option?: boolean;
}

const f = (input: string, field: string, option = false): NavField => (option ? { input, field, option } : { input, field });

const ADDRESS: readonly NavField[] = [
  f('address', 'Address'),
  f('address2', 'Address_2'),
  f('postCode', 'Post_Code'),
  f('city', 'City'),
  f('countryCode', 'Country_Region_Code'),
  f('phoneNumber', 'Phone_No'),
  f('email', 'E_Mail'),
  f('homePage', 'Home_Page'),
];

export const CUSTOMER_FIELDS: readonly NavField[] = [
  f('name', 'Name'),
  f('name2', 'Name_2'),
  f('searchName', 'Search_Name'),
  ...ADDRESS,
  f('vatRegistrationNumber', 'VAT_Registration_No'),
  f('gln', 'GLN'),
  f('languageCode', 'Language_Code'),
  f('currencyCode', 'Currency_Code'),
  f('customerPostingGroup', 'Customer_Posting_Group'),
  f('genBusPostingGroup', 'Gen_Bus_Posting_Group'),
  f('vatBusPostingGroup', 'VAT_Bus_Posting_Group'),
  f('paymentTermsCode', 'Payment_Terms_Code'),
  f('creditLimit', 'Credit_Limit_LCY'),
  f('salespersonCode', 'Salesperson_Code'),
  f('customerPriceGroup', 'Customer_Price_Group'),
  f('customerDiscountGroup', 'Customer_Disc_Group'),
  f('blocked', 'Blocked', true),
];

export const VENDOR_FIELDS: readonly NavField[] = [
  f('name', 'Name'),
  f('name2', 'Name_2'),
  f('searchName', 'Search_Name'),
  ...ADDRESS,
  f('vatRegistrationNumber', 'VAT_Registration_No'),
  f('gln', 'GLN'),
  f('languageCode', 'Language_Code'),
  f('currencyCode', 'Currency_Code'),
  f('vendorPostingGroup', 'Vendor_Posting_Group'),
  f('genBusPostingGroup', 'Gen_Bus_Posting_Group'),
  f('vatBusPostingGroup', 'VAT_Bus_Posting_Group'),
  f('paymentTermsCode', 'Payment_Terms_Code'),
  f('purchaserCode', 'Purchaser_Code'),
  f('ourAccountNumber', 'Our_Account_No'),
  f('blocked', 'Blocked', true),
];

export const ITEM_FIELDS: readonly NavField[] = [
  f('description', 'Description'),
  f('searchDescription', 'Search_Description'),
  f('type', 'Type', true),
  f('baseUnitOfMeasure', 'Base_Unit_of_Measure'),
  f('itemCategoryCode', 'Item_Category_Code'),
  f('unitPrice', 'Unit_Price'),
  f('unitCost', 'Unit_Cost'),
  f('genProdPostingGroup', 'Gen_Prod_Posting_Group'),
  f('vatProdPostingGroup', 'VAT_Prod_Posting_Group'),
  f('inventoryPostingGroup', 'Inventory_Posting_Group'),
  f('vendorNumber', 'Vendor_No'),
  f('vendorItemNumber', 'Vendor_Item_No'),
  f('gtin', 'GTIN'),
  f('netWeight', 'Net_Weight'),
  f('grossWeight', 'Gross_Weight'),
  f('shelfNumber', 'Shelf_No'),
  f('tariffNumber', 'Tariff_No'),
  f('blocked', 'Blocked'),
];

export const CONTACT_FIELDS: readonly NavField[] = [
  f('name', 'Name'),
  f('type', 'Type', true),
  f('companyNumber', 'Company_No'),
  ...ADDRESS,
  f('mobilePhoneNumber', 'Mobile_Phone_No'),
  f('vatRegistrationNumber', 'VAT_Registration_No'),
  f('languageCode', 'Language_Code'),
  f('salespersonCode', 'Salesperson_Code'),
];

const DIMENSIONS: readonly NavField[] = [f('shortcutDimension1Code', 'Shortcut_Dimension_1_Code'), f('shortcutDimension2Code', 'Shortcut_Dimension_2_Code')];

/** Header fields of a sales document that may be changed after it was made (an open document only). */
export const SALES_HEADER_UPDATE_FIELDS: readonly NavField[] = [
  f('externalDocumentNumber', 'External_Document_No'),
  f('yourReference', 'Your_Reference'),
  f('documentDate', 'Document_Date'),
  f('postingDate', 'Posting_Date'),
  f('orderDate', 'Order_Date'),
  f('dueDate', 'Due_Date'),
  f('requestedDeliveryDate', 'Requested_Delivery_Date'),
  f('promisedDeliveryDate', 'Promised_Delivery_Date'),
  f('shipmentDate', 'Shipment_Date'),
  f('quoteValidUntilDate', 'Quote_Valid_Until_Date'),
  f('salespersonCode', 'Salesperson_Code'),
  f('locationCode', 'Location_Code'),
  ...DIMENSIONS,
];

/** A new sales document's header: the customer first (NAV fills the rest from it), then the fields given. */
export const SALES_HEADER_FIELDS: readonly NavField[] = [
  f('customerNumber', 'Sell_to_Customer_No'),
  f('currencyCode', 'Currency_Code'),
  ...SALES_HEADER_UPDATE_FIELDS,
  f('appliesToDocumentType', 'Applies_to_Doc_Type', true),
  f('appliesToDocumentNumber', 'Applies_to_Doc_No'),
];

export const SALES_LINE_FIELDS: readonly NavField[] = [
  f('type', 'Type', true),
  f('number', 'No'),
  f('description', 'Description'),
  f('quantity', 'Quantity'),
  f('unitOfMeasureCode', 'Unit_of_Measure_Code'),
  f('unitPrice', 'Unit_Price'),
  f('lineDiscountPercent', 'Line_Discount_Percent'),
  f('locationCode', 'Location_Code'),
  ...DIMENSIONS,
];

export const PURCHASE_HEADER_FIELDS: readonly NavField[] = [
  f('vendorNumber', 'Buy_from_Vendor_No'),
  f('vendorInvoiceNumber', 'Vendor_Invoice_No'),
  f('currencyCode', 'Currency_Code'),
  f('documentDate', 'Document_Date'),
  f('postingDate', 'Posting_Date'),
  f('dueDate', 'Due_Date'),
  f('purchaserCode', 'Purchaser_Code'),
  f('locationCode', 'Location_Code'),
  ...DIMENSIONS,
];

export const PURCHASE_LINE_FIELDS: readonly NavField[] = [
  f('type', 'Type', true),
  f('number', 'No'),
  f('description', 'Description'),
  f('quantity', 'Quantity'),
  f('unitOfMeasureCode', 'Unit_of_Measure_Code'),
  f('directUnitCost', 'Direct_Unit_Cost'),
  f('lineDiscountPercent', 'Line_Discount_Percent'),
  f('locationCode', 'Location_Code'),
  ...DIMENSIONS,
];

export const JOURNAL_LINE_FIELDS: readonly NavField[] = [
  f('postingDate', 'Posting_Date'),
  f('documentDate', 'Document_Date'),
  f('documentType', 'Document_Type', true),
  f('documentNumber', 'Document_No'),
  f('externalDocumentNumber', 'External_Document_No'),
  f('accountType', 'Account_Type', true),
  f('accountNumber', 'Account_No'),
  f('description', 'Description'),
  f('genPostingType', 'Gen_Posting_Type', true),
  f('vatProdPostingGroup', 'VAT_Prod_Posting_Group'),
  f('currencyCode', 'Currency_Code'),
  f('amount', 'Amount'),
  f('balAccountType', 'Bal_Account_Type', true),
  f('balAccountNumber', 'Bal_Account_No'),
  f('appliesToDocumentType', 'Applies_to_Doc_Type', true),
  f('appliesToDocumentNumber', 'Applies_to_Doc_No'),
  ...DIMENSIONS,
];

export type Json = Record<string, unknown>;

export function record(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

/** The body for one record: the given input fields in the page's names and wire values, after every check. */
export function bodyFor(metadata: NavMetadata, type: NavEntityType, fields: readonly NavField[], input: Json, what: string): Json {
  const body: Json = {};
  for (const spec of fields) {
    if (!Object.hasOwn(input, spec.input) || input[spec.input] === undefined) continue;
    const property = type.properties.get(spec.field);
    if (!property) throw new Error(`${REFUSED_FIELD_MISSING} ${spec.input} (${spec.field}) on the ${what}.`);
    let value = input[spec.input];
    if (spec.option && typeof value === 'string') {
      const wire = optionValue(metadata, property, value);
      if (wire === undefined) throw new Error(`${REFUSED_FIELD_MISSING} ${spec.input} with the value ${JSON.stringify(value).slice(0, 40)} on the ${what}.`);
      value = wire;
    }
    body[spec.field] = value;
  }
  assertNoBankFields(body);
  return body;
}

/** The last check before a body is sent: no field that looks like bank or payment details, whatever the list said. */
export function assertNoBankFields(body: Json): void {
  if (Object.keys(body).some(key => FORBIDDEN_FIELD.test(key))) throw new Error(REFUSED_FORBIDDEN_FIELD);
}

/** An OData literal for one key value, by the key property's type. */
function keyLiteral(type: NavEntityType, key: string, value: unknown): string {
  const propertyType = type.properties.get(key)?.type ?? 'Edm.String';
  if (/^Edm\.(?:Int16|Int32|Int64|Byte|Decimal|Double)$/.test(propertyType)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Business Central gave a record key that cannot be used.');
    return String(value);
  }
  if (typeof value !== 'string' || value.length > 250 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error('Business Central gave a record key that cannot be used.');
  }
  return `'${encodeURIComponent(value.replace(/'/g, "''"))}'`;
}

/** `Service(Key1='a',Key2=10000)` from the record's own key values. */
export function entityPath(company: string, service: string, type: NavEntityType, row: Json): string {
  const keys = type.keys.map(key => `${key}=${keyLiteral(type, key, row[key])}`).join(',');
  return `/${companySegment(company)}/${service}(${keys})`;
}

/** An OData string literal for a $filter, quotes doubled. */
export function filterString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function etagOf(row: Json): string {
  const etag = typeof row['@odata.etag'] === 'string' ? (row['@odata.etag'] as string).trim() : '';
  if (etag === '' || etag === '*') throw new Error('Business Central gave no record version to change.');
  return etag;
}

/** The one record on a page with this number (the page's own filter decides its document type), or a refusal. */
export async function readByNumber(client: UpstreamClient, company: string, page: FoundPage, number: string, select?: readonly string[]): Promise<Json> {
  const answer = record(
    await client.getWebService(`/${companySegment(company)}/${page.service}`, {
      $filter: `No eq ${filterString(number)}`,
      $select: select?.join(','),
      $top: 2,
    }),
  );
  const rows = Array.isArray(answer.value) ? (answer.value as unknown[]).map(record) : [];
  if (rows.length !== 1) throw new Error(`${REFUSED_NOT_FOUND} No ${page.definition.title.toLowerCase()} has that number.`);
  return rows[0]!;
}

/** What a change answers: the record's number and the fields of the tool's list, in the tool's names. Never the rest. */
export function summary(row: Json, fields: readonly NavField[], extra: Json = {}): Json {
  const out: Json = { number: row.No, ...extra };
  for (const spec of fields) {
    if (!Object.hasOwn(row, spec.field)) continue;
    out[spec.input] = spec.option ? optionText(row[spec.field]) : row[spec.field];
  }
  return out;
}

export function pageInfo(page: FoundPage): Json {
  return { page: page.pageId ?? page.definition.pageIds.join(' or '), recognizedBy: page.recognizedBy };
}

/** The HTTP status of a failed request, or undefined. Never the error's text. */
function statusOf(error: unknown): number | undefined {
  return error instanceof BusinesscentralHttpError ? error.status : undefined;
}

export function failure(step: string, position: number | undefined, error: unknown): Json {
  const status = statusOf(error);
  return {
    step,
    ...(position === undefined ? {} : { position }),
    ...(status === undefined ? {} : { httpStatus: status }),
    error: status === undefined ? 'Businesscentral API request failed.' : `Businesscentral API request failed with HTTP ${status}`,
  };
}

export interface NavRecordInput {
  company: string;
  [field: string]: unknown;
}

/** A new card (customer, vendor, item, contact). The number comes from the number series unless one is given. */
export async function navCreateCard(client: UpstreamClient, kind: NavPageKind, fields: readonly NavField[], input: NavRecordInput): Promise<unknown> {
  const installation = await readInstallation(client, input.company);
  const page = await requirePage(client, installation, kind);
  const body = bodyFor(installation.metadata, page.type, fields, input, page.definition.title);
  if (typeof input.number === 'string') body.No = input.number;
  if (Object.keys(body).length === 0) throw new Error(REFUSED_NO_FIELDS);
  const created = record(await client.postWebService(`/${companySegment(input.company)}/${page.service}`, body));
  return { ...pageInfo(page), created: summary(created, fields) };
}

/** Change fields of a card, found by its number, with the etag just read. */
export async function navUpdateCard(client: UpstreamClient, kind: NavPageKind, fields: readonly NavField[], input: NavRecordInput): Promise<unknown> {
  const installation = await readInstallation(client, input.company);
  const page = await requirePage(client, installation, kind);
  const body = bodyFor(installation.metadata, page.type, fields, input, page.definition.title);
  if (Object.keys(body).length === 0) throw new Error(REFUSED_NO_FIELDS);
  const current = await readByNumber(client, input.company, page, String(input.number));
  const updated = record(await client.patchWebService(entityPath(input.company, page.service, page.type, current), body, etagOf(current)));
  return { ...pageInfo(page), updated: summary(Object.keys(updated).length > 0 ? updated : { ...current, ...body }, fields) };
}

export type NavLineInput = Json;

/** Sales line type as NAV names it: Comment is NAV's blank type. */
export function lineInput(line: NavLineInput): Json {
  const type = line.type === undefined ? 'Item' : line.type === 'Comment' ? ' ' : line.type;
  return { ...line, type };
}

/**
 * A new document with its lines: the header first, then each line under it with line numbers 10000, 20000, ... Every
 * line is checked against the page before anything is sent. Stops at the first failed line and says what was made.
 * Nothing is posted.
 */
export async function navCreateDocument(
  client: UpstreamClient,
  kind: NavPageKind,
  headerFields: readonly NavField[],
  lineFields: readonly NavField[],
  input: NavRecordInput & { lines: NavLineInput[] },
): Promise<unknown> {
  const installation = await readInstallation(client, input.company);
  const page = await requirePage(client, installation, kind);
  const lines = page.lines!;
  const title = page.definition.title;
  const header = bodyFor(installation.metadata, page.type, headerFields, input, title);
  const bodies = input.lines.map(line => bodyFor(installation.metadata, lines.type, lineFields, lineInput(line), `${title} lines`));

  const created = record(await client.postWebService(`/${companySegment(input.company)}/${page.service}`, header));
  const document = summary(created, headerFields, { documentType: optionText(created.Document_Type), status: optionText(created.Status) });
  let path: string;
  try {
    path = `${entityPath(input.company, page.service, page.type, created)}/${lines.property}`;
  } catch {
    return { ...pageInfo(page), document, lines: [], incomplete: true, failure: failure('line', 1, undefined) };
  }
  const made: Json[] = [];
  for (const [index, body] of bodies.entries()) {
    try {
      const line = record(await client.postWebService(path, { Line_No: (index + 1) * 10000, ...body }));
      made.push(summary(line, lineFields, { lineNumber: line.Line_No, lineAmount: line.Line_Amount }));
    } catch (error) {
      return { ...pageInfo(page), document, lines: made, incomplete: true, failure: failure('line', index + 1, error) };
    }
  }
  return { ...pageInfo(page), document, lines: made };
}

/** Change header fields of a document in status Open, found by its number, with the etag just read. */
export async function navUpdateDocument(client: UpstreamClient, kind: NavPageKind, fields: readonly NavField[], input: NavRecordInput): Promise<unknown> {
  const installation = await readInstallation(client, input.company);
  const page = await requirePage(client, installation, kind);
  const body = bodyFor(installation.metadata, page.type, fields, input, page.definition.title);
  if (Object.keys(body).length === 0) throw new Error(REFUSED_NO_FIELDS);
  const current = await readByNumber(client, input.company, page, String(input.number));
  if (optionText(current.Status) !== 'Open') {
    throw new Error(`${REFUSED_NOT_OPEN} This document has status ${statusWord(current.Status)}.`);
  }
  const updated = record(await client.patchWebService(entityPath(input.company, page.service, page.type, current), body, etagOf(current)));
  const now = Object.keys(updated).length > 0 ? updated : { ...current, ...body };
  return { ...pageInfo(page), updated: summary(now, fields, { documentType: optionText(now.Document_Type), status: optionText(now.Status) }) };
}

/** NAV's document status words; anything else is a fixed word. */
export function statusWord(value: unknown): string {
  const text = optionText(value);
  return text !== undefined && ['Open', 'Released', 'Pending Approval', 'Pending Prepayment'].includes(text) ? text : 'another status';
}

function isZero(value: unknown): boolean {
  return value === 0 || value === '0';
}

function positive(value: unknown): boolean {
  return typeof value === 'number' ? value > 0 : typeof value === 'string' && Number(value) > 0;
}

/**
 * Delete a document only when NAV says it is open: status Open, read right before the delete; a sales document only when
 * its page shows No_Printed as 0 (never printed or sent), and an order only with no line shipped or invoiced. The delete
 * carries that read's etag, so a document that changed in between is not deleted.
 * Posted documents are on other pages and cannot be reached here at all.
 */
export async function navDeleteDraft(client: UpstreamClient, kind: NavPageKind, input: { company: string; number: string }): Promise<unknown> {
  const installation: Installation = await readInstallation(client, input.company);
  const page = await requirePage(client, installation, kind);
  const current = await readByNumber(client, input.company, page, input.number);
  if (optionText(current.Status) !== 'Open') {
    throw new Error(`${REFUSED_NOT_DRAFT} This document has status ${statusWord(current.Status)}.`);
  }
  // A document printed or sent (to the customer, or a quote by e-mail) has had effect outside NAV: never deleted. A sales
  // document goes out to the customer, so it is deleted only when its page shows No_Printed and it is 0; Microsoft's
  // standard pages 41-44 do not show the field, so without it the delete is refused (fail closed). A purchase invoice is
  // never sent out: it is refused only when the page shows the field above 0.
  const shown = page.type.properties.has('No_Printed');
  if (shown && positive(current.No_Printed)) {
    throw new Error(`${REFUSED_NOT_DRAFT} This document has been printed or sent.`);
  }
  if (kind !== 'purchase_invoice' && (!shown || !isZero(current.No_Printed))) {
    throw new Error(`${REFUSED_NOT_SHOWN_PRINTED} Delete it in NAV, or the IT provider can add the field No. Printed to the published page.`);
  }
  const path = entityPath(input.company, page.service, page.type, current);
  if (kind === 'sales_order') {
    const lines = page.lines!;
    const history = ['Quantity_Shipped', 'Quantity_Invoiced'];
    if (!history.every(field => lines.type.properties.has(field))) {
      throw new Error(`${REFUSED_NOT_DRAFT} The published Sales Order does not show whether its lines were shipped or invoiced.`);
    }
    const answer = record(await client.getWebService(`${path}/${lines.property}`, { $select: ['Line_No', ...history].join(','), $top: 5000 }));
    const rows = Array.isArray(answer.value) ? (answer.value as unknown[]).map(record) : [];
    if (rows.some(row => history.some(field => positive(row[field])))) {
      throw new Error(`${REFUSED_NOT_DRAFT} This order has lines that were shipped or invoiced.`);
    }
  }
  await client.deleteWebService(path, etagOf(current));
  return { ...pageInfo(page), deleted: true, number: current.No, documentType: optionText(current.Document_Type) };
}

/** A journal template or batch name: NAV's Code[10], upper case. */
export function journalName(value: string, what: 'template' | 'batch'): string {
  const name = value.trim().toUpperCase();
  if (name.length === 0 || name.length > 10 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new Error(`The journal ${what} must be its code, 1 to 10 characters.`);
  }
  return name;
}

/** The journal template types lines may be added to: never Payments, whose journals are exported to the bank. */
const JOURNAL_TYPES_ALLOWED: readonly string[] = ['General', 'Cash Receipts'];
const JOURNAL_TYPE_WORDS: readonly string[] = ['General', 'Sales', 'Purchases', 'Cash Receipts', 'Payments', 'Assets', 'Intercompany', 'Jobs'];

/**
 * The template's type, read through the General Journal Templates (101) right before lines are added: only General and
 * Cash Receipts. Page 39 does not limit the template over OData, and a Payments template's journal (the Payment Journal's
 * table) is exported to the bank. Without page 101 the type cannot be told, and nothing is written.
 */
async function assertJournalType(client: UpstreamClient, installation: Installation, template: string): Promise<void> {
  const templates = await requirePage(client, installation, 'journal_template');
  const answer = record(
    await client.getWebService(`/${companySegment(installation.company)}/${templates.service}`, {
      $filter: `Name eq ${filterString(template)}`,
      $select: 'Name,Type,Recurring',
      $top: 2,
    }),
  );
  const rows = Array.isArray(answer.value) ? (answer.value as unknown[]).map(record) : [];
  if (rows.length !== 1) throw new Error(`${REFUSED_NOT_FOUND} No journal template has that code.`);
  const type = optionText(rows[0]!.Type);
  if (type === undefined || !JOURNAL_TYPES_ALLOWED.includes(type)) {
    const word = type !== undefined && JOURNAL_TYPE_WORDS.includes(type) ? type : 'another type';
    throw new Error(`${REFUSED_JOURNAL_TYPE} This template has type ${word}.`);
  }
}

/**
 * No payment or refund on a vendor or bank line: that is what a payment to someone looks like, and it is never written.
 * A customer's payment received (Payment against a customer, balanced on the bank) is registered as before.
 */
function assertNoPaymentLine(line: NavLineInput): void {
  const moneyOut = line.documentType === 'Payment' || line.documentType === 'Refund';
  if (moneyOut && (line.accountType === 'Vendor' || line.accountType === 'Bank Account' || line.balAccountType === 'Vendor')) {
    throw new Error(REFUSED_PAYMENT_LINE);
  }
}

/**
 * Lines in one journal batch (template and batch by their codes) through the General Journal (39) or the Cash Receipt
 * Journal (255), when the template is of type General or Cash Receipts (read through page 101 first). The new lines are numbered after the batch's last line. Nothing is posted: a person posts the journal
 * in NAV. Stops at the first failed line and says what was made.
 */
export async function navAddJournalLines(
  client: UpstreamClient,
  input: { company: string; template: string; batch: string; lines: NavLineInput[] },
): Promise<unknown> {
  const template = journalName(input.template, 'template');
  const batch = journalName(input.batch, 'batch');
  input.lines.forEach(assertNoPaymentLine);
  const installation = await readInstallation(client, input.company);
  const page = await requirePage(client, installation, 'journal');
  const bodies = input.lines.map(line => bodyFor(installation.metadata, page.type, JOURNAL_LINE_FIELDS, line, page.definition.title));
  await assertJournalType(client, installation, template);
  const set = `/${companySegment(input.company)}/${page.service}`;
  const last = record(
    await client.getWebService(set, {
      $filter: `Journal_Template_Name eq ${filterString(template)} and Journal_Batch_Name eq ${filterString(batch)}`,
      $orderby: 'Line_No desc',
      $select: 'Line_No',
      $top: 1,
    }),
  );
  const lastRow = Array.isArray(last.value) && last.value.length > 0 ? record(last.value[0]) : {};
  const start = typeof lastRow.Line_No === 'number' && Number.isSafeInteger(lastRow.Line_No) ? lastRow.Line_No : 0;
  const made: Json[] = [];
  for (const [index, body] of bodies.entries()) {
    try {
      const line = record(
        await client.postWebService(set, { Journal_Template_Name: template, Journal_Batch_Name: batch, Line_No: start + (index + 1) * 10000, ...body }),
      );
      made.push(summary(line, JOURNAL_LINE_FIELDS, { lineNumber: line.Line_No }));
    } catch (error) {
      return { ...pageInfo(page), template, batch, lines: made, incomplete: true, failure: failure('line', index + 1, error) };
    }
  }
  return { ...pageInfo(page), template, batch, lines: made };
}

/**
 * Lines added to an existing document in status Open, read right before (a released document is refused), numbered after
 * its last line. Every line is checked against the page before anything is sent; stops at the first failed line and says
 * what was added. Nothing is posted or released.
 */
export async function navAddDocumentLines(
  client: UpstreamClient,
  kind: NavPageKind,
  lineFields: readonly NavField[],
  input: { company: string; number: string; lines: NavLineInput[] },
): Promise<unknown> {
  const installation = await readInstallation(client, input.company);
  const page = await requirePage(client, installation, kind);
  const lines = page.lines!;
  const bodies = input.lines.map(line => bodyFor(installation.metadata, lines.type, lineFields, lineInput(line), `${page.definition.title} lines`));
  const current = await readByNumber(client, input.company, page, input.number);
  if (optionText(current.Status) !== 'Open') {
    throw new Error(`${REFUSED_NOT_OPEN} This document has status ${statusWord(current.Status)}.`);
  }
  const path = `${entityPath(input.company, page.service, page.type, current)}/${lines.property}`;
  const last = record(await client.getWebService(path, { $orderby: 'Line_No desc', $select: 'Line_No', $top: 1 }));
  const lastRow = Array.isArray(last.value) && last.value.length > 0 ? record(last.value[0]) : {};
  const start = typeof lastRow.Line_No === 'number' && Number.isSafeInteger(lastRow.Line_No) ? lastRow.Line_No : 0;
  const document = { number: current.No, documentType: optionText(current.Document_Type), status: optionText(current.Status) };
  const made: Json[] = [];
  for (const [index, body] of bodies.entries()) {
    try {
      const line = record(await client.postWebService(path, { Line_No: start + (index + 1) * 10000, ...body }));
      made.push(summary(line, lineFields, { lineNumber: line.Line_No, lineAmount: line.Line_Amount }));
    } catch (error) {
      return { ...pageInfo(page), document, lines: made, incomplete: true, failure: failure('line', index + 1, error) };
    }
  }
  return { ...pageInfo(page), document, lines: made };
}

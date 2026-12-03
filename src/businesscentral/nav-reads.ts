import type { UpstreamClient } from './client.js';
import { DEFAULT_TOP, withNextPage } from './items.js';
import { optionText, optionValue, type NavMetadata, type NavProperty } from './nav-metadata.js';
import { readInstallation, requirePage, type FoundPage, type NavPageKind } from './nav-pages.js';
import { entityPath, filterString, pageInfo, readByNumber, record, REFUSED_FIELD_MISSING, type Json, type NavField } from './nav.js';
import { companySegment } from './web-services.js';
import { nestedFailuresAsStatus } from '../errors.js';

/**
 * Reads in NAV 2013-2018 and Business Central before version 17 through the same standard pages the NAV change tools
 * use (src/businesscentral/nav-pages.ts). Each read has a fixed list of fields, in the tool's own names: only those are
 * asked for ($select) and passed on, so a card page's bank fields are never read. Conditions, order and fields are named
 * from the same list; the value of a condition becomes an OData literal by the field's type in `$metadata`.
 */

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

export const CUSTOMER_READ_FIELDS: readonly NavField[] = [
  f('number', 'No'),
  f('name', 'Name'),
  f('name2', 'Name_2'),
  f('searchName', 'Search_Name'),
  ...ADDRESS,
  f('vatRegistrationNumber', 'VAT_Registration_No'),
  f('gln', 'GLN'),
  f('currencyCode', 'Currency_Code'),
  f('customerPostingGroup', 'Customer_Posting_Group'),
  f('genBusPostingGroup', 'Gen_Bus_Posting_Group'),
  f('vatBusPostingGroup', 'VAT_Bus_Posting_Group'),
  f('paymentTermsCode', 'Payment_Terms_Code'),
  f('creditLimit', 'Credit_Limit_LCY'),
  f('salespersonCode', 'Salesperson_Code'),
  f('customerPriceGroup', 'Customer_Price_Group'),
  f('blocked', 'Blocked', true),
  f('balance', 'Balance_LCY'),
  f('balanceDue', 'Balance_Due_LCY'),
  f('lastDateModified', 'Last_Date_Modified'),
];

export const VENDOR_READ_FIELDS: readonly NavField[] = [
  f('number', 'No'),
  f('name', 'Name'),
  f('name2', 'Name_2'),
  f('searchName', 'Search_Name'),
  ...ADDRESS,
  f('vatRegistrationNumber', 'VAT_Registration_No'),
  f('gln', 'GLN'),
  f('currencyCode', 'Currency_Code'),
  f('vendorPostingGroup', 'Vendor_Posting_Group'),
  f('genBusPostingGroup', 'Gen_Bus_Posting_Group'),
  f('vatBusPostingGroup', 'VAT_Bus_Posting_Group'),
  f('paymentTermsCode', 'Payment_Terms_Code'),
  f('purchaserCode', 'Purchaser_Code'),
  f('ourAccountNumber', 'Our_Account_No'),
  f('blocked', 'Blocked', true),
  f('balance', 'Balance_LCY'),
  f('balanceDue', 'Balance_Due_LCY'),
  f('lastDateModified', 'Last_Date_Modified'),
];

export const ITEM_READ_FIELDS: readonly NavField[] = [
  f('number', 'No'),
  f('description', 'Description'),
  f('searchDescription', 'Search_Description'),
  f('type', 'Type', true),
  f('baseUnitOfMeasure', 'Base_Unit_of_Measure'),
  f('itemCategoryCode', 'Item_Category_Code'),
  f('unitPrice', 'Unit_Price'),
  f('unitCost', 'Unit_Cost'),
  f('inventory', 'Inventory'),
  f('quantityOnSalesOrder', 'Qty_on_Sales_Order'),
  f('quantityOnPurchaseOrder', 'Qty_on_Purch_Order'),
  f('genProdPostingGroup', 'Gen_Prod_Posting_Group'),
  f('vatProdPostingGroup', 'VAT_Prod_Posting_Group'),
  f('inventoryPostingGroup', 'Inventory_Posting_Group'),
  f('vendorNumber', 'Vendor_No'),
  f('vendorItemNumber', 'Vendor_Item_No'),
  f('gtin', 'GTIN'),
  f('blocked', 'Blocked'),
  f('lastDateModified', 'Last_Date_Modified'),
];

export const CONTACT_READ_FIELDS: readonly NavField[] = [
  f('number', 'No'),
  f('name', 'Name'),
  f('type', 'Type', true),
  f('companyNumber', 'Company_No'),
  f('companyName', 'Company_Name'),
  ...ADDRESS,
  f('mobilePhoneNumber', 'Mobile_Phone_No'),
  f('vatRegistrationNumber', 'VAT_Registration_No'),
  f('salespersonCode', 'Salesperson_Code'),
];

export const SALES_DOCUMENT_READ_FIELDS: readonly NavField[] = [
  f('number', 'No'),
  f('documentType', 'Document_Type', true),
  f('customerNumber', 'Sell_to_Customer_No'),
  f('customerName', 'Sell_to_Customer_Name'),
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
  f('currencyCode', 'Currency_Code'),
  f('salespersonCode', 'Salesperson_Code'),
  f('status', 'Status', true),
];

const DIMENSIONS: readonly NavField[] = [f('shortcutDimension1Code', 'Shortcut_Dimension_1_Code'), f('shortcutDimension2Code', 'Shortcut_Dimension_2_Code')];

export const SALES_LINE_READ_FIELDS: readonly NavField[] = [
  f('lineNumber', 'Line_No'),
  f('type', 'Type', true),
  f('number', 'No'),
  f('description', 'Description'),
  f('quantity', 'Quantity'),
  f('unitOfMeasureCode', 'Unit_of_Measure_Code'),
  f('unitPrice', 'Unit_Price'),
  f('lineDiscountPercent', 'Line_Discount_Percent'),
  f('lineAmount', 'Line_Amount'),
  f('locationCode', 'Location_Code'),
  f('quantityShipped', 'Quantity_Shipped'),
  f('quantityInvoiced', 'Quantity_Invoiced'),
  ...DIMENSIONS,
];

export const PURCHASE_INVOICE_READ_FIELDS: readonly NavField[] = [
  f('number', 'No'),
  f('documentType', 'Document_Type', true),
  f('vendorNumber', 'Buy_from_Vendor_No'),
  f('vendorName', 'Buy_from_Vendor_Name'),
  f('vendorInvoiceNumber', 'Vendor_Invoice_No'),
  f('documentDate', 'Document_Date'),
  f('postingDate', 'Posting_Date'),
  f('dueDate', 'Due_Date'),
  f('currencyCode', 'Currency_Code'),
  f('purchaserCode', 'Purchaser_Code'),
  f('status', 'Status', true),
];

export const PURCHASE_LINE_READ_FIELDS: readonly NavField[] = [
  f('lineNumber', 'Line_No'),
  f('type', 'Type', true),
  f('number', 'No'),
  f('description', 'Description'),
  f('quantity', 'Quantity'),
  f('unitOfMeasureCode', 'Unit_of_Measure_Code'),
  f('directUnitCost', 'Direct_Unit_Cost'),
  f('lineDiscountPercent', 'Line_Discount_Percent'),
  f('lineAmount', 'Line_Amount'),
  f('locationCode', 'Location_Code'),
  ...DIMENSIONS,
];

export const NAV_OPERATORS = ['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'startswith'] as const;
export type NavOperator = (typeof NAV_OPERATORS)[number];

export interface NavCondition {
  field: string;
  op: NavOperator;
  value: string | number | boolean;
}

export interface NavListInput {
  company: string;
  fields?: string[];
  where?: NavCondition[];
  orderBy?: string;
  descending?: boolean;
  top?: number;
  skip?: number;
  skipToken?: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function refuseValue(spec: NavField): never {
  throw new Error(`${REFUSED_FIELD_MISSING} ${spec.input} with a value of that kind.`);
}

/** The OData literal for a condition's value, by the field's type in `$metadata`. */
function literal(metadata: NavMetadata, property: NavProperty, spec: NavField, value: string | number | boolean): string {
  const type = property.type;
  if (type === 'Edm.String') return typeof value === 'string' ? filterString(value) : refuseValue(spec);
  if (type === 'Edm.Date') return typeof value === 'string' && DATE.test(value) ? value : refuseValue(spec);
  if (type === 'Edm.DateTimeOffset') return typeof value === 'string' && DATE.test(value) ? `${value}T00:00:00Z` : refuseValue(spec);
  if (/^Edm\.(?:Int16|Int32|Int64|Byte|Decimal|Double|Single)$/.test(type)) {
    return typeof value === 'number' && Number.isFinite(value) ? String(value) : refuseValue(spec);
  }
  if (type === 'Edm.Boolean') return typeof value === 'boolean' ? String(value) : refuseValue(spec);
  if (typeof value !== 'string' || !spec.option) return refuseValue(spec);
  const wire = optionValue(metadata, property, value);
  return wire === undefined ? refuseValue(spec) : filterString(wire);
}

/** The fields of the list the published page has, by input name. */
function available(page: FoundPage, fields: readonly NavField[]): Map<string, NavField> {
  return new Map(fields.filter(spec => page.type.properties.has(spec.field)).map(spec => [spec.input, spec]));
}

function named(fields: Map<string, NavField>, name: string, title: string): NavField {
  const spec = fields.get(name);
  if (!spec) throw new Error(`${REFUSED_FIELD_MISSING} ${name} on the ${title}.`);
  return spec;
}

/** One record in the tool's names: the fields asked for, options as text. */
function mapped(row: Json, fields: readonly NavField[]): Json {
  const out: Json = {};
  for (const spec of fields) {
    if (!Object.hasOwn(row, spec.field)) continue;
    out[spec.input] = spec.option ? optionText(row[spec.field]) : row[spec.field];
  }
  return out;
}

/** The OData query for a list: $select, $filter and $orderby from the tool's own field list only. */
export function listQuery(metadata: NavMetadata, page: FoundPage, fields: readonly NavField[], input: NavListInput) {
  const title = page.definition.title;
  const usable = available(page, fields);
  const selected = input.fields?.length ? input.fields.map(name => named(usable, name, title)) : [...usable.values()];
  const conditions = (input.where ?? []).map(condition => {
    const spec = named(usable, condition.field, title);
    const property = page.type.properties.get(spec.field)!;
    if (condition.op === 'startswith') {
      if (property.type !== 'Edm.String' || typeof condition.value !== 'string') refuseValue(spec);
      return `startswith(${spec.field},${filterString(condition.value)})`;
    }
    return `${spec.field} ${condition.op} ${literal(metadata, property, spec, condition.value)}`;
  });
  const order = input.orderBy ? `${named(usable, input.orderBy, title).field}${input.descending ? ' desc' : ''}` : undefined;
  return {
    selected,
    query: {
      $select: selected.map(spec => spec.field).join(','),
      $filter: conditions.length ? conditions.join(' and ') : undefined,
      $orderby: order,
      $top: input.top ?? DEFAULT_TOP,
      $skip: input.skip,
      $skiptoken: input.skipToken,
    },
  };
}

/** A page of records from one standard page, with only the fields of the tool's list. */
export async function navList(client: UpstreamClient, kind: NavPageKind, fields: readonly NavField[], input: NavListInput): Promise<unknown> {
  const installation = await readInstallation(client, input.company);
  const page = await requirePage(client, installation, kind);
  const { selected, query } = listQuery(installation.metadata, page, fields, input);
  const answer = record(withNextPage(nestedFailuresAsStatus(await client.getWebService(`/${companySegment(input.company)}/${page.service}`, query))));
  const rows = Array.isArray(answer.value) ? (answer.value as unknown[]).map(record) : [];
  return {
    ...pageInfo(page),
    records: rows.map(row => mapped(row, selected)),
    ...(typeof answer.nextSkipToken === 'string' ? { nextSkipToken: answer.nextSkipToken } : {}),
  };
}

/** One document by its number with its lines, each with only the fields of the tool's lists. */
export async function navGetDocument(
  client: UpstreamClient,
  kind: NavPageKind,
  headerFields: readonly NavField[],
  lineFields: readonly NavField[],
  input: { company: string; number: string },
): Promise<unknown> {
  const installation = await readInstallation(client, input.company);
  const page = await requirePage(client, installation, kind);
  const lines = page.lines!;
  const headerSpecs = headerFields.filter(spec => page.type.properties.has(spec.field));
  const select = [...new Set([...page.type.keys, ...headerSpecs.map(spec => spec.field)])];
  const header = await readByNumber(client, input.company, page, input.number, select);
  const lineSpecs = lineFields.filter(spec => lines.type.properties.has(spec.field));
  const answer = record(
    await client.getWebService(`${entityPath(input.company, page.service, page.type, header)}/${lines.property}`, {
      $select: lineSpecs.map(spec => spec.field).join(','),
      $top: 1000,
    }),
  );
  const rows = Array.isArray(answer.value) ? (answer.value as unknown[]).map(record) : [];
  return { ...pageInfo(page), document: mapped(header, headerSpecs), lines: rows.map(row => mapped(row, lineSpecs)) };
}

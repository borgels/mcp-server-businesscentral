import type { UpstreamClient } from './client.js';
import { optionText, parseMetadata, type NavEntityType, type NavMetadata } from './nav-metadata.js';
import { companySegment, WEB_SERVICE_NAME } from './web-services.js';

/**
 * Microsoft's standard pages in NAV 2013-2018 and Business Central before version 17, published as web services
 * (OData v4), that the NAV tools change through. A page is told by its object id, never by the service name the IT
 * provider chose:
 *
 *   1. When the installation has published the page Web Services (810), its rows give each service's object type and
 *      id, and only a service published from the right page id is used. A copy of a page (another id) is refused.
 *   2. Otherwise a service is told by its form in `$metadata`: its key and a fixed set of fields, none of the fields that
 *      mark a payment journal, and, for a document page, the document type of a record it already shows.
 *
 * The ids are those of Microsoft's base application, the same in NAV 2013-2018 and Business Central (W1 and the Danish
 * version): Customer Card 21, Vendor Card 26, Item Card 30, Contact Card 5050, Sales Quote 41, Sales Order 42, Sales
 * Invoice 43, Sales Credit Memo 44, Purchase Invoice 51, General Journal 39, Cash Receipt Journal 255, General Journal
 * Templates 101 (read only, for a template's type). The field names
 * are the pages' control names as OData names them ("Sell-to Customer No." becomes Sell_to_Customer_No).
 */

export type NavPageKind =
  | 'customer'
  | 'vendor'
  | 'item'
  | 'contact'
  | 'sales_quote'
  | 'sales_order'
  | 'sales_invoice'
  | 'sales_credit_memo'
  | 'purchase_invoice'
  | 'journal'
  | 'journal_template';

export interface NavPageDefinition {
  readonly kind: NavPageKind;
  /** The page ids a service may be published from. */
  readonly pageIds: readonly number[];
  /** The page's name in English, as Microsoft's documentation and the IT provider know it. */
  readonly title: string;
  readonly keys: readonly string[];
  /** Fields the page's form must have. */
  readonly required: readonly string[];
  /** Fields a page of this kind never has (they mark another page on the same table). */
  readonly forbidden?: readonly string[];
  /** A document page: the document type its records have, read from one record when the page cannot be told by id. */
  readonly documentType?: string;
  /** A document page: the form of the lines part (a contained navigation property). */
  readonly lines?: { readonly keys: readonly string[]; readonly required: readonly string[] };
}

const SALES_LINES = { keys: ['Document_Type', 'Document_No', 'Line_No'], required: ['Type', 'No', 'Quantity', 'Unit_Price'] } as const;
const SALES_HEADER = { keys: ['Document_Type', 'No'], required: ['Sell_to_Customer_No', 'Status'] } as const;

export const NAV_PAGES: Readonly<Record<NavPageKind, NavPageDefinition>> = Object.freeze({
  customer: { kind: 'customer', pageIds: [21], title: 'Customer Card', keys: ['No'], required: ['Name', 'Customer_Posting_Group', 'Gen_Bus_Posting_Group'] },
  vendor: { kind: 'vendor', pageIds: [26], title: 'Vendor Card', keys: ['No'], required: ['Name', 'Vendor_Posting_Group', 'Gen_Bus_Posting_Group'] },
  item: { kind: 'item', pageIds: [30], title: 'Item Card', keys: ['No'], required: ['Description', 'Base_Unit_of_Measure', 'Inventory_Posting_Group', 'Unit_Price'] },
  contact: { kind: 'contact', pageIds: [5050], title: 'Contact Card', keys: ['No'], required: ['Name', 'Type', 'Company_No'] },
  sales_quote: { kind: 'sales_quote', pageIds: [41], title: 'Sales Quote', ...SALES_HEADER, documentType: 'Quote', lines: SALES_LINES },
  sales_order: { kind: 'sales_order', pageIds: [42], title: 'Sales Order', ...SALES_HEADER, documentType: 'Order', lines: SALES_LINES },
  sales_invoice: { kind: 'sales_invoice', pageIds: [43], title: 'Sales Invoice', ...SALES_HEADER, documentType: 'Invoice', lines: SALES_LINES },
  sales_credit_memo: { kind: 'sales_credit_memo', pageIds: [44], title: 'Sales Credit Memo', ...SALES_HEADER, documentType: 'Credit Memo', lines: SALES_LINES },
  purchase_invoice: {
    kind: 'purchase_invoice',
    pageIds: [51],
    title: 'Purchase Invoice',
    keys: ['Document_Type', 'No'],
    required: ['Buy_from_Vendor_No', 'Vendor_Invoice_No', 'Status'],
    documentType: 'Invoice',
    lines: { keys: ['Document_Type', 'Document_No', 'Line_No'], required: ['Type', 'No', 'Quantity', 'Direct_Unit_Cost'] },
  },
  // Read only: the journal template's type, before lines are added (a Payments template is never written to).
  journal_template: {
    kind: 'journal_template',
    pageIds: [101],
    title: 'General Journal Templates',
    keys: ['Name'],
    required: ['Name', 'Type', 'Recurring'],
  },
  journal: {
    kind: 'journal',
    pageIds: [39, 255],
    title: 'General Journal or Cash Receipt Journal',
    keys: ['Journal_Template_Name', 'Journal_Batch_Name', 'Line_No'],
    required: ['Posting_Date', 'Account_Type', 'Account_No', 'Amount', 'Bal_Account_No'],
    // The Payment Journal (256) is on the same table; these fields are on it and on neither page above.
    forbidden: ['Recipient_Bank_Account', 'Message_to_Recipient', 'Exported_to_Payment_File', 'Payment_Reference', 'Creditor_No'],
  },
});

/** Where each page id is published, when the page Web Services (810) says so. */
const WEB_SERVICES_PAGE_FIELDS = ['Object_Type', 'Object_ID', 'Service_Name', 'Published'] as const;

export interface FoundPage {
  readonly definition: NavPageDefinition;
  /** The entity set: the service name the installation chose. Data, never shown as an instruction. */
  readonly service: string;
  readonly type: NavEntityType;
  /** The lines part's navigation property and entity type, for a document page. */
  readonly lines?: { readonly property: string; readonly type: NavEntityType };
  /** How the page was told: by its object id (page 810) or by its form. */
  readonly recognizedBy: 'object id' | 'fields';
  readonly pageId?: number;
}

export interface Installation {
  readonly metadata: NavMetadata;
  readonly company: string;
  /** Service name to page id, from the page Web Services (810); undefined when that page is not published or readable. */
  readonly objectIds?: ReadonlyMap<string, number>;
}

/** The stable start of the refusal when a page is not published (a host can recognise it). */
export const REFUSED_NOT_PUBLISHED = 'Refused: the page is not published.';

function hasAll(type: NavEntityType, fields: readonly string[]): boolean {
  return fields.every(field => type.properties.has(field));
}

function sameKeys(type: NavEntityType, keys: readonly string[]): boolean {
  return type.keys.length === keys.length && keys.every(key => type.keys.includes(key));
}

function linesOf(metadata: NavMetadata, type: NavEntityType, form: NonNullable<NavPageDefinition['lines']>) {
  for (const navigation of type.navigation) {
    // The name goes into a path: only a plain name, as for a service.
    if (!navigation.containsTarget || !navigation.collection || !WEB_SERVICE_NAME.test(navigation.name)) continue;
    const target = metadata.entityTypes.get(navigation.target);
    if (target && sameKeys(target, form.keys) && hasAll(target, form.required)) return { property: navigation.name, type: target };
  }
  return undefined;
}

/** The entity sets whose name can go into a path (letters, digits and underscores), by name. */
function publishedSets(metadata: NavMetadata): Array<[string, string]> {
  return [...metadata.entitySets].filter(([service]) => WEB_SERVICE_NAME.test(service)).sort(([a], [b]) => a.localeCompare(b));
}

/** The services whose form fits a page definition, by name, with their lines part. */
function candidates(metadata: NavMetadata, definition: NavPageDefinition) {
  const out: Array<{ service: string; type: NavEntityType; lines?: { property: string; type: NavEntityType } }> = [];
  for (const [service, typeName] of publishedSets(metadata)) {
    const type = metadata.entityTypes.get(typeName);
    if (!type || !sameKeys(type, definition.keys) || !hasAll(type, definition.required)) continue;
    if (definition.forbidden?.some(field => type.properties.has(field))) continue;
    if (definition.lines) {
      const lines = linesOf(metadata, type, definition.lines);
      if (!lines) continue;
      out.push({ service, type, lines });
    } else {
      out.push({ service, type });
    }
  }
  return out;
}

/** The page Web Services (810), when the installation has published it: service name to page id. */
async function readObjectIds(client: UpstreamClient, metadata: NavMetadata, company: string): Promise<Map<string, number> | undefined> {
  const service = publishedSets(metadata).find(([, typeName]) => {
    const type = metadata.entityTypes.get(typeName);
    return type !== undefined && hasAll(type, WEB_SERVICES_PAGE_FIELDS);
  })?.[0];
  if (service === undefined) return undefined;
  let rows: unknown;
  try {
    rows = (await client.getWebService<{ value?: unknown }>(`/${companySegment(company)}/${service}`, {
      $select: WEB_SERVICES_PAGE_FIELDS.join(','),
      $top: 5000,
    })).value;
  } catch {
    // Published but not readable by this user: the pages are told by their form instead.
    return undefined;
  }
  if (!Array.isArray(rows)) return undefined;
  const ids = new Map<string, number>();
  for (const row of rows as Array<Record<string, unknown>>) {
    if (optionText(row?.Object_Type) !== 'Page' || row?.Published !== true) continue;
    const id = Number(row.Object_ID);
    if (typeof row.Service_Name === 'string' && Number.isSafeInteger(id)) ids.set(row.Service_Name, id);
  }
  return ids;
}

/** Read the installation's `$metadata` and, when it is published, the page Web Services (810). */
export async function readInstallation(client: UpstreamClient, company: string): Promise<Installation> {
  companySegment(company);
  const metadata = parseMetadata(await client.getWebServiceMetadata());
  const objectIds = await readObjectIds(client, metadata, company);
  return objectIds ? { metadata, company, objectIds } : { metadata, company };
}

/** The document type of one record the service shows, or undefined when it shows none. */
async function documentTypeOf(client: UpstreamClient, company: string, service: string): Promise<string | undefined> {
  const answer = await client.getWebService<{ value?: Array<Record<string, unknown>> }>(`/${companySegment(company)}/${service}`, {
    $select: 'Document_Type',
    $top: 1,
  });
  return Array.isArray(answer.value) && answer.value.length > 0 ? optionText(answer.value[0]?.Document_Type) : undefined;
}

/**
 * The published service of one standard page, or undefined. By the page id when page 810 gives it; otherwise by form,
 * and a document page also by the document type of a record it shows (one GET).
 */
export async function findPage(client: UpstreamClient, installation: Installation, kind: NavPageKind): Promise<FoundPage | undefined> {
  const definition = NAV_PAGES[kind];
  for (const candidate of candidates(installation.metadata, definition)) {
    if (installation.objectIds) {
      const pageId = installation.objectIds.get(candidate.service);
      if (pageId !== undefined && definition.pageIds.includes(pageId)) {
        return { definition, ...candidate, recognizedBy: 'object id', pageId };
      }
      continue;
    }
    if (definition.documentType !== undefined) {
      if ((await documentTypeOf(client, installation.company, candidate.service)) !== definition.documentType) continue;
    }
    return { definition, ...candidate, recognizedBy: 'fields' };
  }
  return undefined;
}

/** The page numbers, in the form the refusal and the descriptions name them: "page 21", "page 39 or 255". */
export function pageNumbers(definition: NavPageDefinition): string {
  return `page ${definition.pageIds.join(' or ')}`;
}

/** findPage, or the refusal that names the page the IT provider must publish. */
export async function requirePage(client: UpstreamClient, installation: Installation, kind: NavPageKind): Promise<FoundPage> {
  const found = await findPage(client, installation, kind);
  if (found) return found;
  const definition = NAV_PAGES[kind];
  const how = installation.objectIds
    ? ''
    : definition.documentType
      ? ' If it is published but shows no document yet, the IT provider can also publish the page Web Services (page 810), so the page is told by its number.'
      : '';
  throw new Error(
    `${REFUSED_NOT_PUBLISHED} The IT provider must publish the standard ${definition.title} (${pageNumbers(definition)}) as a web service in the company.${how}`,
  );
}

/** Every standard page and whether it is published: for the AI and for the IT provider. */
export async function listPages(client: UpstreamClient, company: string): Promise<unknown> {
  const installation = await readInstallation(client, company);
  const pages = [];
  for (const definition of Object.values(NAV_PAGES)) {
    const found = await findPage(client, installation, definition.kind);
    pages.push({
      kind: definition.kind,
      page: definition.pageIds.join(' or '),
      name: definition.title,
      published: found !== undefined,
      ...(found ? { service: found.service, recognizedBy: found.recognizedBy } : {}),
    });
  }
  return { company, toldByObjectId: installation.objectIds !== undefined, pages };
}

// Changes in NAV 2013-2018 through Microsoft's standard pages, published as web services (#34). The installation is
// imitated: a `$metadata` shaped as NAV 2016 answers it (namespace NAV, options as Edm.String, the lines part as a
// contained navigation property named after the service and the part), the page Web Services (810), records with
// etags, and the answers to POST, PATCH and DELETE.
import { describe, expect, it } from 'vitest';
import { createBusinesscentralGateway } from '../src/gateway.js';
import { assertNoBankFields, REFUSED_FORBIDDEN_FIELD } from '../src/businesscentral/nav.js';
import { decodeMemberName, parseMetadata } from '../src/businesscentral/nav-metadata.js';
import { texts } from './helpers.js';

const ODATA = 'https://nav.fjord-it.example:7048/DynamicsNAV90/ODataV4';
const KEY = 'kkkk-hhhh-ssss-uuuu-3';
const USER = 'FIRMA\\duks';
const COMPANY = 'Fjord Fødevarer';
const C = `${ODATA}/Company('Fjord%20F%C3%B8devarer')`;

// ---- An imitated NAV 2016 installation ----

type Field = string | [name: string, type: string];

function entityType(name: string, keys: string[], fields: Field[], navigation: Array<[string, string]> = []): string {
  const props = [...new Set([...keys, ...fields.map(field => (typeof field === 'string' ? field : field[0]))])].map(prop => {
    const typed = fields.find(field => typeof field !== 'string' && field[0] === prop) as [string, string] | undefined;
    const type = typed?.[1] ?? (prop === 'Line_No' ? 'Edm.Int32' : 'Edm.String');
    return `<Property Name="${prop}" Type="${type}"${keys.includes(prop) ? ' Nullable="false"' : ''} />`;
  });
  const nav = navigation.map(([prop, target]) => `<NavigationProperty Name="${prop}" Type="Collection(NAV.${target})" ContainsTarget="true" />`);
  return `<EntityType Name="${name}"><Key>${keys.map(key => `<PropertyRef Name="${key}" />`).join('')}</Key>${props.join('')}${nav.join('')}</EntityType>`;
}

const CUSTOMER_CARD: Field[] = [
  'Name', 'Name_2', 'Search_Name', 'Address', 'Address_2', 'Post_Code', 'City', 'Country_Region_Code', 'Phone_No', 'E_Mail', 'Home_Page',
  'VAT_Registration_No', 'GLN', 'Language_Code', 'Currency_Code', 'Customer_Posting_Group', 'Gen_Bus_Posting_Group', 'VAT_Bus_Posting_Group',
  'Payment_Terms_Code', 'Payment_Method_Code', 'Preferred_Bank_Account', ['Credit_Limit_LCY', 'Edm.Decimal'], 'Salesperson_Code', 'Blocked',
  ['Balance_LCY', 'Edm.Decimal'], ['Last_Date_Modified', 'Edm.Date'],
];
const VENDOR_CARD: Field[] = ['Name', 'Address', 'City', 'Vendor_Posting_Group', 'Gen_Bus_Posting_Group', 'Payment_Method_Code', 'Creditor_No', 'Preferred_Bank_Account', 'Blocked'];
const ITEM_CARD: Field[] = ['Description', 'Type', 'Base_Unit_of_Measure', ['Inventory', 'Edm.Decimal'], 'Inventory_Posting_Group', ['Unit_Price', 'Edm.Decimal'], ['Unit_Cost', 'Edm.Decimal'], 'GTIN', ['Blocked', 'Edm.Boolean']];
const CONTACT_CARD: Field[] = ['Name', 'Type', 'Company_No', 'Phone_No', 'E_Mail'];
const SALES_HEADER: Field[] = [
  'Sell_to_Customer_No', 'Sell_to_Customer_Name', 'External_Document_No', 'Your_Reference', ['Document_Date', 'Edm.Date'], ['Posting_Date', 'Edm.Date'],
  ['Due_Date', 'Edm.Date'], ['Requested_Delivery_Date', 'Edm.Date'], ['Shipment_Date', 'Edm.Date'], 'Currency_Code', 'Salesperson_Code', 'Status',
  'Payment_Method_Code', ['No_Printed', 'Edm.Int32'],
];
const SALES_LINE: Field[] = [
  'Type', 'No', 'Description', ['Quantity', 'Edm.Decimal'], 'Unit_of_Measure_Code', ['Unit_Price', 'Edm.Decimal'], ['Line_Discount_Percent', 'Edm.Decimal'],
  ['Line_Amount', 'Edm.Decimal'], 'Location_Code',
];
const ORDER_LINE: Field[] = [...SALES_LINE, ['Quantity_Shipped', 'Edm.Decimal'], ['Quantity_Invoiced', 'Edm.Decimal']];
const PURCHASE_HEADER: Field[] = ['Buy_from_Vendor_No', 'Vendor_Invoice_No', ['Posting_Date', 'Edm.Date'], ['Document_Date', 'Edm.Date'], 'Status', 'Payment_Reference', 'Creditor_No'];
const PURCHASE_LINE: Field[] = ['Type', 'No', 'Description', ['Quantity', 'Edm.Decimal'], ['Direct_Unit_Cost', 'Edm.Decimal']];
const JOURNAL: Field[] = [
  ['Posting_Date', 'Edm.Date'], 'Document_Type', 'Document_No', 'External_Document_No', 'Account_Type', 'Account_No', 'Description', ['Amount', 'Edm.Decimal'],
  'Bal_Account_Type', 'Bal_Account_No', 'Gen_Posting_Type', 'VAT_Prod_Posting_Group', 'Shortcut_Dimension_1_Code',
];
const PAYMENT_JOURNAL: Field[] = [...JOURNAL, 'Recipient_Bank_Account', 'Payment_Method_Code', 'Creditor_No', 'Exported_to_Payment_File'];
const WEB_SERVICES: Field[] = ['Object_Type', ['Object_ID', 'Edm.Int32'], 'Service_Name', ['Published', 'Edm.Boolean']];
const JOURNAL_KEYS = ['Journal_Template_Name', 'Journal_Batch_Name', 'Line_No'];
const DOC_KEYS = ['Document_Type', 'No'];
const LINE_KEYS = ['Document_Type', 'Document_No', 'Line_No'];

/** Each published service: its name (chosen by the IT provider, in Danish here), page id and entity type. */
const SERVICES: Record<string, { page: number; types: string[] }> = {
  Kunde: { page: 21, types: [entityType('Kunde', ['No'], CUSTOMER_CARD)] },
  Kunde_kopi: { page: 50021, types: [entityType('Kunde_kopi', ['No'], CUSTOMER_CARD)] },
  Kreditor: { page: 26, types: [entityType('Kreditor', ['No'], VENDOR_CARD)] },
  Vare: { page: 30, types: [entityType('Vare', ['No'], ITEM_CARD)] },
  Kontakt: { page: 5050, types: [entityType('Kontakt', ['No'], CONTACT_CARD)] },
  Tilbud: {
    page: 41,
    types: [entityType('Tilbud', DOC_KEYS, SALES_HEADER, [['TilbudSalesLines', 'TilbudSalesLines']]), entityType('TilbudSalesLines', LINE_KEYS, SALES_LINE)],
  },
  Salgsordre: {
    page: 42,
    types: [entityType('Salgsordre', DOC_KEYS, SALES_HEADER, [['SalgsordreSalesLines', 'SalgsordreSalesLines']]), entityType('SalgsordreSalesLines', LINE_KEYS, ORDER_LINE)],
  },
  Salgsfaktura: {
    page: 43,
    types: [entityType('Salgsfaktura', DOC_KEYS, SALES_HEADER, [['SalgsfakturaSalesLines', 'SalgsfakturaSalesLines']]), entityType('SalgsfakturaSalesLines', LINE_KEYS, SALES_LINE)],
  },
  Kobsfaktura: {
    page: 51,
    types: [entityType('Kobsfaktura', DOC_KEYS, PURCHASE_HEADER, [['KobsfakturaPurchLines', 'KobsfakturaPurchLines']]), entityType('KobsfakturaPurchLines', LINE_KEYS, PURCHASE_LINE)],
  },
  Finanskladde: { page: 39, types: [entityType('Finanskladde', JOURNAL_KEYS, JOURNAL)] },
  Betalingskladde: { page: 256, types: [entityType('Betalingskladde', JOURNAL_KEYS, PAYMENT_JOURNAL)] },
  Kladdetyper: { page: 101, types: [entityType('Kladdetyper', ['Name'], ['Name', 'Description', 'Type', ['Recurring', 'Edm.Boolean'], 'Bal_Account_No'])] },
  Webtjenester: { page: 810, types: [entityType('Webtjenester', ['Object_Type', 'Service_Name'], WEB_SERVICES)] },
};

/** A `$metadata` document as NAV 2016 answers it, with the services given. */
function metadata(services: string[] = Object.keys(SERVICES), extra = ''): string {
  const types = services.flatMap(service => SERVICES[service]!.types).join('');
  const sets = services.map(service => `<EntitySet Name="${service}" EntityType="NAV.${service}" />`).join('');
  return (
    '<?xml version="1.0" encoding="utf-8"?><edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx"><edmx:DataServices>' +
    `<Schema Namespace="NAV" xmlns="http://docs.oasis-open.org/odata/ns/edm">${extra}${types}<EntityContainer Name="NAV">${sets}` +
    '<FunctionImport Name="SomeCodeunit_Run" Function="NAV.SomeCodeunit_Run" /></EntityContainer></Schema></edmx:DataServices></edmx:Edmx>'
  );
}

/** The rows of the page Web Services (810) for the services given. */
function webServiceRows(services: string[] = Object.keys(SERVICES)) {
  return services.map(service => ({ Object_Type: 'Page', Object_ID: SERVICES[service]!.page, Service_Name: service, Published: true }));
}

interface Seen {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body?: unknown;
}

type Answer = { status?: number; body?: unknown; xml?: string; etag?: string };

/** A fetch that answers by "METHOD path" (decoded, query apart) and records every request. */
function installation(routes: Record<string, Answer | ((seen: Seen) => Answer)>) {
  const seen: Seen[] = [];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const record: Seen = {
      method: init?.method ?? 'GET',
      url,
      headers: { ...(init?.headers as Record<string, string>) },
      ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) as unknown } : {}),
    };
    seen.push(record);
    const route = routes[`${record.method} ${decodeURIComponent(url.origin + url.pathname)}`];
    const answer = typeof route === 'function' ? route(record) : route;
    if (!answer) return new Response(JSON.stringify({ error: { message: 'not found' } }), { status: 404, headers: { 'content-type': 'application/json' } });
    if (answer.xml !== undefined) return new Response(answer.xml, { status: 200, headers: { 'content-type': 'application/xml;charset=utf-8' } });
    if (answer.status === 204) return new Response(null, { status: 204 });
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200, headers: { 'content-type': 'application/json; odata.metadata=minimal' } });
  };
  const gw = createBusinesscentralGateway({
    apiKey: KEY,
    username: USER,
    baseUrl: ODATA,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    policy: { enableWrites: true },
  });
  return { gw, seen, writes: () => seen.filter(s => s.method !== 'GET') };
}

const DC = decodeURIComponent(C);
const META = { [`GET ${ODATA}/$metadata`]: { xml: metadata() } };
const IDS = { [`GET ${DC}/Webtjenester`]: { body: { value: webServiceRows() } } };
const ETAG = 'W/"JzQ0O0VnQUFBQUo3QkRFQU1BQXdBREFBTVFBPTE7MjAwMDE1NjE0MjA7Jw=="';

function structured(result: { structuredContent?: unknown }): Record<string, unknown> {
  return result.structuredContent as Record<string, unknown>;
}

// ---- Tests ----

describe('telling the standard pages by object id', () => {
  it('lists the published standard pages by page id, and never a copy or the payment journal', async () => {
    const { gw, writes } = installation({ ...META, ...IDS, [`GET ${DC}/Tilbud`]: { body: { value: [] } } });
    const result = await gw.callTool('nav_list_pages', { company: COMPANY });
    expect(result.isError).toBeUndefined();
    const data = structured(result);
    expect(data.toldByObjectId).toBe(true);
    const pages = data.pages as Array<Record<string, unknown>>;
    const byKind = Object.fromEntries(pages.map(page => [page.kind, page]));
    expect(byKind.customer).toMatchObject({ page: '21', published: true, service: 'Kunde', recognizedBy: 'object id' });
    expect(byKind.journal).toMatchObject({ published: true, service: 'Finanskladde' });
    expect(byKind.sales_credit_memo).toMatchObject({ page: '44', published: false });
    expect(JSON.stringify(data)).not.toContain('Kunde_kopi');
    expect(JSON.stringify(data)).not.toContain('Betalingskladde');
    expect(writes()).toEqual([]);
  });

  it('asks for the metadata as XML, with Basic', async () => {
    const { gw, seen } = installation({ ...META, ...IDS });
    await gw.callTool('nav_list_pages', { company: COMPANY });
    const meta = seen.find(s => s.url.pathname.endsWith('/$metadata'))!;
    expect(meta.headers.Accept).toBe('application/xml');
    expect(meta.headers.Authorization).toMatch(/^Basic /);
  });

  it('refuses a copy of a standard page published under another id, and sends nothing', async () => {
    const { gw, writes } = installation({
      [`GET ${ODATA}/$metadata`]: { xml: metadata(['Kunde_kopi', 'Webtjenester']) },
      [`GET ${DC}/Webtjenester`]: { body: { value: webServiceRows(['Kunde_kopi', 'Webtjenester']) } },
    });
    const result = await gw.callTool('nav_create_customer', { company: COMPANY, name: 'Kragh Tømrer' });
    expect(result.isError).toBe(true);
    expect(texts(result)[0]).toMatch(/^Refused: the page is not published\. The IT provider must publish the standard Customer Card \(page 21\)/);
    expect(writes()).toEqual([]);
  });

  it('never takes the service name as the page: a service called Kunde from another page id is not the Customer Card', async () => {
    const rows = webServiceRows().map(row => (row.Service_Name === 'Kunde' ? { ...row, Object_ID: 50100 } : row));
    const { gw, writes } = installation({ ...META, [`GET ${DC}/Webtjenester`]: { body: { value: rows } } });
    const result = await gw.callTool('nav_update_customer', { company: COMPANY, number: '10000', name: 'Ny' });
    expect(result.isError).toBe(true);
    expect(texts(result)[0]).toMatch(/^Refused: the page is not published\./);
    expect(writes()).toEqual([]);
  });

  it('tells a card by its fields when the page Web Services (810) is not published', async () => {
    const { gw, writes } = installation({
      [`GET ${ODATA}/$metadata`]: { xml: metadata(['Kunde', 'Betalingskladde']) },
      [`POST ${DC}/Kunde`]: seen => ({ status: 201, body: { '@odata.etag': ETAG, No: 'K1000', ...(seen.body as object) } }),
    });
    const result = await gw.callTool('nav_create_customer', { company: COMPANY, name: 'Kragh Tømrer' });
    expect(result.isError).toBeUndefined();
    expect(structured(result)).toMatchObject({ page: '21', recognizedBy: 'fields', created: { number: 'K1000', name: 'Kragh Tømrer' } });
    expect(writes()).toHaveLength(1);
  });

  it('never puts a service name that is not a plain name into a path', async () => {
    const xml = metadata(['Kunde']).replace('<EntitySet Name="Kunde"', '<EntitySet Name="Kunde(\'x\')/y"');
    const { gw, writes } = installation({ [`GET ${ODATA}/$metadata`]: { xml } });
    const result = await gw.callTool('nav_create_customer', { company: COMPANY, name: 'Kragh Tømrer' });
    expect(texts(result)[0]).toMatch(/^Refused: the page is not published\./);
    expect(writes()).toEqual([]);
  });

  it('never takes the payment journal for a general journal by its fields', async () => {
    const { gw, writes } = installation({ [`GET ${ODATA}/$metadata`]: { xml: metadata(['Betalingskladde']) } });
    const result = await gw.callTool('nav_add_journal_lines', {
      company: COMPANY,
      template: 'betaling',
      batch: 'standard',
      lines: [{ postingDate: '2026-12-03', accountType: 'Vendor', accountNumber: '20000', amount: 100 }],
    });
    expect(result.isError).toBe(true);
    expect(texts(result)[0]).toMatch(/General Journal or Cash Receipt Journal \(page 39 or 255\)/);
    expect(writes()).toEqual([]);
  });

  it('tells a document page by the type of a document it shows, and asks for page 810 when it shows none', async () => {
    const order = { '@odata.etag': ETAG, Document_Type: 'Order', No: '1001', Status: 'Open', Sell_to_Customer_No: '10000' };
    const known = installation({
      [`GET ${ODATA}/$metadata`]: { xml: metadata(['Tilbud', 'Salgsordre']) },
      [`GET ${DC}/Tilbud`]: { body: { value: [{ Document_Type: 'Quote' }] } },
      [`GET ${DC}/Salgsordre`]: { body: { value: [order] } },
      [`PATCH ${DC}/Salgsordre(Document_Type='Order',No='1001')`]: seen => ({ body: { ...order, ...(seen.body as object) } }),
    });
    const updated = await known.gw.callTool('nav_update_sales_document', { company: COMPANY, documentType: 'order', number: '1001', requestedDeliveryDate: '2026-12-11' });
    expect(updated.isError).toBeUndefined();
    expect(known.writes()[0]!.url.pathname).toContain('/Salgsordre(');

    const empty = installation({ [`GET ${ODATA}/$metadata`]: { xml: metadata(['Salgsordre']) }, [`GET ${DC}/Salgsordre`]: { body: { value: [] } } });
    const refused = await empty.gw.callTool('nav_create_sales_order', { company: COMPANY, customerNumber: '10000', lines: [{ number: '1200', quantity: 20 }] });
    expect(refused.isError).toBe(true);
    expect(texts(refused)[0]).toMatch(/page Web Services \(page 810\)/);
    expect(empty.writes()).toEqual([]);
  });
});

describe('cards: customers, vendors, items and contacts', () => {
  it('creates a customer with the page\'s field names and nothing else', async () => {
    const { gw, writes } = installation({
      ...META,
      ...IDS,
      [`POST ${DC}/Kunde`]: seen => ({ status: 201, body: { '@odata.etag': ETAG, No: 'K1000', Preferred_Bank_Account: 'X', ...(seen.body as object) } }),
    });
    const result = await gw.callTool('nav_create_customer', {
      company: COMPANY,
      name: 'Kragh Tømrer',
      city: 'Vejle',
      vatRegistrationNumber: '12345678',
      creditLimit: 50000,
      blocked: ' ',
    });
    expect(result.isError).toBeUndefined();
    expect(writes()[0]!.body).toEqual({ Name: 'Kragh Tømrer', City: 'Vejle', VAT_Registration_No: '12345678', Credit_Limit_LCY: 50000, Blocked: ' ' });
    // The answer has the tool's own fields only: never the page's bank fields.
    expect(JSON.stringify(structured(result))).not.toContain('Preferred_Bank_Account');
    expect(structured(result)).toMatchObject({ page: 21, recognizedBy: 'object id', created: { number: 'K1000', name: 'Kragh Tømrer', creditLimit: 50000 } });
  });

  it('has no way to set bank or payment details: the input is refused', async () => {
    const { gw, writes } = installation({ ...META, ...IDS });
    for (const [tool, extra] of [
      ['nav_create_customer', { Preferred_Bank_Account: 'B1' }],
      ['nav_create_customer', { paymentMethodCode: 'BANK' }],
      ['nav_create_vendor', { creditorNumber: '12345678' }],
      ['nav_update_vendor', { number: '20000', iban: 'not-an-iban' }],
    ] as const) {
      const result = await gw.callTool(tool, { company: COMPANY, name: 'Nordisk Stål', ...extra });
      expect(result.isError, tool).toBe(true);
    }
    expect(writes()).toEqual([]);
  });

  it('refuses a body with a bank field in the last check, whatever a field list says', () => {
    expect(() => assertNoBankFields({ Name: 'x', Preferred_Bank_Account_Code: 'B' })).toThrow(REFUSED_FORBIDDEN_FIELD);
    expect(() => assertNoBankFields({ Payment_Method_Code: 'B' })).toThrow(REFUSED_FORBIDDEN_FIELD);
    expect(() => assertNoBankFields({ Pay_to_Vendor_No: '1' })).toThrow(REFUSED_FORBIDDEN_FIELD);
    expect(() => assertNoBankFields({ Name: 'x', Payment_Terms_Code: '14 DAGE' })).not.toThrow();
  });

  it('updates a customer found by its number, with the etag just read', async () => {
    const current = { '@odata.etag': ETAG, No: '10000', Name: 'Bakkegården', City: 'Horsens' };
    const { gw, seen, writes } = installation({
      ...META,
      ...IDS,
      [`GET ${DC}/Kunde`]: { body: { value: [current] } },
      [`PATCH ${DC}/Kunde(No='10000')`]: s => ({ body: { ...current, ...(s.body as object), '@odata.etag': 'W/"2"' } }),
    });
    const result = await gw.callTool('nav_update_customer', { company: COMPANY, number: '10000', city: 'Vejle', phoneNumber: '+45 70 00 00 00' });
    expect(result.isError).toBeUndefined();
    const read = seen.find(s => s.method === 'GET' && s.url.pathname.endsWith('/Kunde'))!;
    expect(read.url.searchParams.get('$filter')).toBe("No eq '10000'");
    expect(writes()[0]!.headers['If-Match']).toBe(ETAG);
    expect(writes()[0]!.body).toEqual({ City: 'Vejle', Phone_No: '+45 70 00 00 00' });
    expect(structured(result)).toMatchObject({ updated: { number: '10000', city: 'Vejle' } });
  });

  it('quotes a number with a quote in it in the filter and in the key', async () => {
    const current = { '@odata.etag': ETAG, No: "O'BRIEN", Name: 'x' };
    const { gw, seen, writes } = installation({
      ...META,
      ...IDS,
      [`GET ${DC}/Kunde`]: { body: { value: [current] } },
      [`PATCH ${DC}/Kunde(No='O''BRIEN')`]: { body: current },
    });
    const result = await gw.callTool('nav_update_customer', { company: COMPANY, number: "O'BRIEN", city: 'Vejle' });
    expect(result.isError).toBeUndefined();
    expect(seen.find(s => s.method === 'GET' && s.url.pathname.endsWith('/Kunde'))!.url.searchParams.get('$filter')).toBe("No eq 'O''BRIEN'");
    expect(writes()).toHaveLength(1);
  });

  it('refuses a change when the record is not on the page, or nothing is given', async () => {
    const { gw, writes } = installation({ ...META, ...IDS, [`GET ${DC}/Kunde`]: { body: { value: [] } } });
    const missing = await gw.callTool('nav_update_customer', { company: COMPANY, number: '99999', city: 'Vejle' });
    expect(texts(missing)[0]).toMatch(/^Refused: there is no such record on the page\./);
    const nothing = await gw.callTool('nav_update_customer', { company: COMPANY, number: '10000' });
    expect(texts(nothing)[0]).toMatch(/^Refused: nothing to change\./);
    expect(writes()).toEqual([]);
  });

  it('passes on that the record changed in between (HTTP 412), without the installation\'s text', async () => {
    const current = { '@odata.etag': ETAG, No: '1200', Description: 'Rugbrød' };
    const { gw } = installation({
      ...META,
      ...IDS,
      [`GET ${DC}/Vare`]: { body: { value: [current] } },
      [`PATCH ${DC}/Vare(No='1200')`]: { status: 412, body: { error: { message: 'Another user has modified the record secret-detail' } } },
    });
    const result = await gw.callTool('nav_update_item', { company: COMPANY, number: '1200', unitPrice: 32.5 });
    expect(result.isError).toBe(true);
    expect(texts(result)[0]).toMatch(/HTTP 412/);
    expect(JSON.stringify(result)).not.toContain('secret-detail');
  });

  it('refuses a field the published page does not have, before anything is sent', async () => {
    const { gw, writes } = installation({ ...META, ...IDS });
    const result = await gw.callTool('nav_create_item', { company: COMPANY, description: 'Rugbrød', vendorItemNumber: 'RB-1' });
    expect(result.isError).toBe(true);
    expect(texts(result)[0]).toMatch(/^Refused: the published page has no field for vendorItemNumber \(Vendor_Item_No\)/);
    expect(writes()).toEqual([]);
  });

  it('creates a contact person under a company', async () => {
    const { gw, writes } = installation({ ...META, ...IDS, [`POST ${DC}/Kontakt`]: s => ({ status: 201, body: { No: 'KT100', ...(s.body as object) } }) });
    const result = await gw.callTool('nav_create_contact', { company: COMPANY, name: 'Mette Lund', type: 'Person', companyNumber: 'KT001' });
    expect(result.isError).toBeUndefined();
    expect(writes()[0]!.body).toEqual({ Name: 'Mette Lund', Type: 'Person', Company_No: 'KT001' });
  });
});

describe('sales and purchase documents', () => {
  it('creates a sales order with its lines under it, numbered 10000, 20000', async () => {
    const header = { '@odata.etag': ETAG, Document_Type: 'Order', No: '101005', Status: 'Open', Sell_to_Customer_No: '10000' };
    const { gw, writes } = installation({
      ...META,
      ...IDS,
      [`POST ${DC}/Salgsordre`]: s => ({ status: 201, body: { ...header, ...(s.body as object) } }),
      [`POST ${DC}/Salgsordre(Document_Type='Order',No='101005')/SalgsordreSalesLines`]: s => ({
        status: 201,
        body: { Document_Type: 'Order', Document_No: '101005', Line_Amount: 640, ...(s.body as object) },
      }),
    });
    const result = await gw.callTool('nav_create_sales_order', {
      company: COMPANY,
      customerNumber: '10000',
      requestedDeliveryDate: '2026-12-11',
      lines: [
        { number: '1200', quantity: 20, unitPrice: 32 },
        { type: 'Comment', description: 'Leveres på rampe 2' },
      ],
    });
    expect(result.isError).toBeUndefined();
    const sent = writes();
    expect(sent.map(s => s.method)).toEqual(['POST', 'POST', 'POST']);
    expect(sent[0]!.body).toEqual({ Sell_to_Customer_No: '10000', Requested_Delivery_Date: '2026-12-11' });
    expect(sent[1]!.body).toEqual({ Line_No: 10000, Type: 'Item', No: '1200', Quantity: 20, Unit_Price: 32 });
    expect(sent[2]!.body).toEqual({ Line_No: 20000, Type: ' ', Description: 'Leveres på rampe 2' });
    expect(structured(result)).toMatchObject({
      page: 42,
      document: { number: '101005', documentType: 'Order', status: 'Open', customerNumber: '10000' },
      lines: [{ lineNumber: 10000, number: '1200', lineAmount: 640 }, { lineNumber: 20000, type: ' ' }],
    });
  });

  it('checks every line before anything is sent', async () => {
    const { gw, writes } = installation({ ...META, ...IDS });
    const result = await gw.callTool('nav_create_sales_invoice', {
      company: COMPANY,
      customerNumber: '10000',
      lines: [{ number: '1200', quantity: 1 }, { type: 'Resource', number: 'R1', quantity: 1, unitOfMeasureCode: 'TIME', locationCode: 'VEJLE', shortcutDimension1Code: 'SALG' }],
    });
    expect(result.isError).toBe(true);
    expect(texts(result)[0]).toMatch(/^Refused: the published page has no field for shortcutDimension1Code/);
    expect(writes()).toEqual([]);
  });

  it('says what was made when a line fails', async () => {
    const header = { Document_Type: 'Invoice', No: '103001', Status: 'Open' };
    const { gw } = installation({
      ...META,
      ...IDS,
      [`POST ${DC}/Salgsfaktura`]: { status: 201, body: header },
      [`POST ${DC}/Salgsfaktura(Document_Type='Invoice',No='103001')/SalgsfakturaSalesLines`]: s =>
        (s.body as { Line_No: number }).Line_No === 10000 ? { status: 201, body: s.body } : { status: 400, body: { error: { message: 'Item 9999 does not exist' } } },
    });
    const result = await gw.callTool('nav_create_sales_invoice', { company: COMPANY, customerNumber: '10000', lines: [{ number: '1200', quantity: 1 }, { number: '9999', quantity: 1 }] });
    expect(result.isError).toBeUndefined();
    expect(structured(result)).toMatchObject({ incomplete: true, failure: { step: 'line', position: 2, httpStatus: 400 } });
    expect(JSON.stringify(result)).not.toContain('does not exist');
  });

  it('refuses a field a NAV 2016 quote does not have (valid until came in NAV 2017)', async () => {
    const { gw, writes } = installation({ ...META, ...IDS });
    const result = await gw.callTool('nav_create_sales_quote', { company: COMPANY, customerNumber: '10000', quoteValidUntilDate: '2026-12-31', lines: [{ number: '1200', quantity: 12 }] });
    expect(texts(result)[0]).toMatch(/^Refused: the published page has no field for quoteValidUntilDate/);
    expect(writes()).toEqual([]);
  });

  it('creates a purchase invoice with the cost per unit and nothing about payment', async () => {
    const { gw, writes } = installation({
      ...META,
      ...IDS,
      [`POST ${DC}/Kobsfaktura`]: s => ({ status: 201, body: { Document_Type: 'Invoice', No: '107001', Status: 'Open', ...(s.body as object) } }),
      [`POST ${DC}/Kobsfaktura(Document_Type='Invoice',No='107001')/KobsfakturaPurchLines`]: s => ({ status: 201, body: s.body }),
    });
    const result = await gw.callTool('nav_create_purchase_invoice', {
      company: COMPANY,
      vendorNumber: '20000',
      vendorInvoiceNumber: 'F-88812',
      postingDate: '2026-12-03',
      lines: [{ type: 'G/L Account', number: '7200', description: 'Reparation af pakkemaskine', quantity: 1, directUnitCost: 4800 }],
    });
    expect(result.isError).toBeUndefined();
    expect(writes()[0]!.body).toEqual({ Buy_from_Vendor_No: '20000', Vendor_Invoice_No: 'F-88812', Posting_Date: '2026-12-03' });
    expect(writes()[1]!.body).toEqual({ Line_No: 10000, Type: 'G/L Account', No: '7200', Description: 'Reparation af pakkemaskine', Quantity: 1, Direct_Unit_Cost: 4800 });
  });
});

describe('deleting a draft', () => {
  const invoice = { '@odata.etag': ETAG, Document_Type: 'Invoice', No: '103002', Status: 'Open', No_Printed: 0 };

  it('deletes an open sales invoice with the etag just read', async () => {
    const { gw, writes } = installation({
      ...META,
      ...IDS,
      [`GET ${DC}/Salgsfaktura`]: { body: { value: [invoice] } },
      [`DELETE ${DC}/Salgsfaktura(Document_Type='Invoice',No='103002')`]: { status: 204 },
    });
    const result = await gw.callTool('nav_delete_sales_draft', { company: COMPANY, documentType: 'invoice', number: '103002' });
    expect(result.isError).toBeUndefined();
    expect(writes()[0]!.headers['If-Match']).toBe(ETAG);
    expect(structured(result)).toMatchObject({ deleted: true, number: '103002', documentType: 'Invoice' });
  });

  it('refuses a released document and deletes nothing', async () => {
    const { gw, writes } = installation({ ...META, ...IDS, [`GET ${DC}/Salgsfaktura`]: { body: { value: [{ ...invoice, Status: 'Released' }] } } });
    const result = await gw.callTool('nav_delete_sales_draft', { company: COMPANY, documentType: 'invoice', number: '103002' });
    expect(texts(result)[0]).toBe('Refused: only a draft can be deleted. This document has status Released.');
    expect(writes()).toEqual([]);
  });

  it('refuses an open order with a shipped line', async () => {
    const order = { '@odata.etag': ETAG, Document_Type: 'Order', No: '101006', Status: 'Open', No_Printed: 0 };
    const { gw, writes } = installation({
      ...META,
      ...IDS,
      [`GET ${DC}/Salgsordre`]: { body: { value: [order] } },
      [`GET ${DC}/Salgsordre(Document_Type='Order',No='101006')/SalgsordreSalesLines`]: {
        body: { value: [{ Line_No: 10000, Quantity_Shipped: 0, Quantity_Invoiced: 0 }, { Line_No: 20000, Quantity_Shipped: 5, Quantity_Invoiced: 0 }] },
      },
    });
    const result = await gw.callTool('nav_delete_sales_draft', { company: COMPANY, documentType: 'order', number: '101006' });
    expect(texts(result)[0]).toBe('Refused: only a draft can be deleted. This order has lines that were shipped or invoiced.');
    expect(writes()).toEqual([]);
  });

  it('deletes an open order with nothing shipped or invoiced', async () => {
    const order = { '@odata.etag': ETAG, Document_Type: 'Order', No: '101007', Status: 'Open', No_Printed: 0 };
    const { gw, writes } = installation({
      ...META,
      ...IDS,
      [`GET ${DC}/Salgsordre`]: { body: { value: [order] } },
      [`GET ${DC}/Salgsordre(Document_Type='Order',No='101007')/SalgsordreSalesLines`]: { body: { value: [{ Line_No: 10000, Quantity_Shipped: 0, Quantity_Invoiced: 0 }] } },
      [`DELETE ${DC}/Salgsordre(Document_Type='Order',No='101007')`]: { status: 204 },
    });
    const result = await gw.callTool('nav_delete_sales_draft', { company: COMPANY, documentType: 'order', number: '101007' });
    expect(result.isError).toBeUndefined();
    expect(writes().map(s => s.method)).toEqual(['DELETE']);
  });

  it('never deletes without a record version', async () => {
    const { gw, writes } = installation({ ...META, ...IDS, [`GET ${DC}/Kobsfaktura`]: { body: { value: [{ Document_Type: 'Invoice', No: '107002', Status: 'Open' }] } } });
    const result = await gw.callTool('nav_delete_purchase_invoice_draft', { company: COMPANY, number: '107002' });
    expect(result.isError).toBe(true);
    expect(writes()).toEqual([]);
  });

  it('refuses to change a released document', async () => {
    const { gw, writes } = installation({ ...META, ...IDS, [`GET ${DC}/Salgsordre`]: { body: { value: [{ '@odata.etag': ETAG, Document_Type: 'Order', No: '1', Status: 'Released' }] } } });
    const result = await gw.callTool('nav_update_sales_document', { company: COMPANY, documentType: 'order', number: '1', shipmentDate: '2026-12-12' });
    expect(texts(result)[0]).toBe('Refused: only an open document can be changed. This document has status Released.');
    expect(writes()).toEqual([]);
  });
});

describe('journal lines', () => {
  it('adds lines after the batch\'s last line, with the template and batch in upper case', async () => {
    const { gw, seen, writes } = installation({
      ...META,
      ...IDS,
      [`GET ${DC}/Finanskladde`]: { body: { value: [{ Line_No: 20000 }] } },
      [`GET ${DC}/Kladdetyper`]: { body: { value: [{ Name: 'GENERELT', Type: 'General', Recurring: false }] } },
      [`POST ${DC}/Finanskladde`]: s => ({ status: 201, body: s.body }),
    });
    const result = await gw.callTool('nav_add_journal_lines', {
      company: COMPANY,
      template: 'generelt',
      batch: 'standard',
      lines: [
        { postingDate: '2026-12-01', documentNumber: 'B-1201', accountNumber: '3410', description: 'Husleje december', amount: 18500, balAccountType: 'Bank Account', balAccountNumber: 'BANK1' },
      ],
    });
    expect(result.isError).toBeUndefined();
    const last = seen.find(s => s.method === 'GET' && s.url.pathname.endsWith('/Finanskladde'))!;
    expect(last.url.searchParams.get('$filter')).toBe("Journal_Template_Name eq 'GENERELT' and Journal_Batch_Name eq 'STANDARD'");
    expect(last.url.searchParams.get('$orderby')).toBe('Line_No desc');
    expect(writes()[0]!.body).toEqual({
      Journal_Template_Name: 'GENERELT',
      Journal_Batch_Name: 'STANDARD',
      Line_No: 30000,
      Posting_Date: '2026-12-01',
      Document_No: 'B-1201',
      Account_No: '3410',
      Description: 'Husleje december',
      Amount: 18500,
      Bal_Account_Type: 'Bank Account',
      Bal_Account_No: 'BANK1',
    });
    expect(structured(result)).toMatchObject({ page: 39, template: 'GENERELT', batch: 'STANDARD', lines: [{ lineNumber: 30000, amount: 18500 }] });
  });

  it('sends an option as the enum member when the installation describes options as enums', async () => {
    const enums =
      '<EnumType Name="Gen_Journal_Account_Type"><Member Name="G_x002F_L_x0020_Account" Value="0" /><Member Name="Customer" Value="1" /><Member Name="Vendor" Value="2" /><Member Name="Bank_x0020_Account" Value="3" /></EnumType>';
    const xml = metadata(['Finanskladde']).replace(/(<EntityType Name="Finanskladde">.*?)Name="Account_Type" Type="Edm.String"/, '$1Name="Account_Type" Type="NAV.Gen_Journal_Account_Type"');
    const { gw, writes } = installation({
      [`GET ${ODATA}/$metadata`]: { xml: xml.replace('<EntityType', `${enums}<EntityType`).replace('<EntitySet Name="Finanskladde"', '<EntitySet Name="Kladdetyper" EntityType="NAV.Kladdetyper" /><EntitySet Name="Finanskladde"').replace('</Schema>', `${SERVICES.Kladdetyper!.types[0]}</Schema>`) },
      [`GET ${DC}/Kladdetyper`]: { body: { value: [{ Name: 'GENERELT', Type: 'General', Recurring: false }] } },
      [`GET ${DC}/Finanskladde`]: { body: { value: [] } },
      [`POST ${DC}/Finanskladde`]: s => ({ status: 201, body: s.body }),
    });
    const result = await gw.callTool('nav_add_journal_lines', {
      company: COMPANY,
      template: 'GENERELT',
      batch: 'STANDARD',
      lines: [{ postingDate: '2026-12-01', accountType: 'G/L Account', accountNumber: '3410', amount: 10 }],
    });
    expect(result.isError).toBeUndefined();
    expect(writes()[0]!.body).toMatchObject({ Line_No: 10000, Account_Type: 'G_x002F_L_x0020_Account' });
  });
});

describe('the metadata', () => {
  it('reads entity sets, keys, properties and contained lines', () => {
    const parsed = parseMetadata(metadata(['Salgsordre']));
    expect(parsed.entitySets.get('Salgsordre')).toBe('Salgsordre');
    const order = parsed.entityTypes.get('Salgsordre')!;
    expect(order.keys).toEqual(['Document_Type', 'No']);
    expect(order.navigation).toEqual([{ name: 'SalgsordreSalesLines', target: 'SalgsordreSalesLines', collection: true, containsTarget: true }]);
    expect(parsed.entityTypes.get('SalgsordreSalesLines')!.properties.get('Line_No')!.type).toBe('Edm.Int32');
  });

  it('decodes enum member names', () => {
    expect(decodeMemberName('G_x002F_L_x0020_Account')).toBe('G/L Account');
    expect(decodeMemberName('_blank_')).toBe(' ');
    expect(decodeMemberName('Order')).toBe('Order');
  });

  it('refuses an answer that is not metadata', async () => {
    const { gw } = installation({ [`GET ${ODATA}/$metadata`]: { body: { value: [] } } });
    const result = await gw.callTool('nav_list_pages', { company: COMPANY });
    expect(result.isError).toBe(true);
    expect(texts(result)[0]).toMatch(/something other than their metadata/);
  });

  it('refuses metadata with no published page', () => {
    expect(() => parseMetadata('<edmx:Edmx><Schema Namespace="NAV"></Schema></edmx:Edmx>')).toThrow(/no published page/);
  });
});

describe('the gate', () => {
  it('runs no NAV change without writes turned on', async () => {
    const seen: string[] = [];
    const gw = createBusinesscentralGateway({
      apiKey: KEY,
      username: USER,
      baseUrl: ODATA,
      fetchImpl: (async (input: string | URL | Request) => (seen.push(String(input)), new Response('{}', { headers: { 'content-type': 'application/json' } }))) as unknown as typeof fetch,
      policy: { enableWrites: false },
    });
    const result = await gw.callTool('nav_create_customer', { company: COMPANY, name: 'x' });
    expect(result.isError).toBe(true);
    expect(seen).toEqual([]);
  });
});

describe('reads through the standard pages', () => {
  it('lists customers with only the fields of the list, never the bank fields of the card', async () => {
    const { gw, seen, writes } = installation({
      ...META,
      ...IDS,
      [`GET ${DC}/Kunde`]: {
        body: {
          value: [{ No: '10000', Name: 'Bakkegården', City: 'Horsens', Balance_LCY: 12400, Blocked: ' ', Preferred_Bank_Account: 'leaked' }],
          '@odata.nextLink': `${C}/Kunde?$skiptoken='10000'`,
        },
      },
    });
    const result = await gw.callTool('nav_list_customers', {
      company: COMPANY,
      where: [
        { field: 'city', op: 'eq', value: 'Horsens' },
        { field: 'balance', op: 'gt', value: 1000 },
        { field: 'name', op: 'startswith', value: "Bakke'" },
        { field: 'lastDateModified', op: 'ge', value: '2026-11-01' },
      ],
      orderBy: 'balance',
      descending: true,
      top: 10,
    });
    expect(result.isError).toBeUndefined();
    const read = seen.find(s => s.method === 'GET' && s.url.pathname.endsWith('/Kunde'))!;
    const select = read.url.searchParams.get('$select')!.split(',');
    expect(select).toContain('Balance_LCY');
    expect(select.some(field => /Bank|Payment_Method/.test(field))).toBe(false);
    expect(read.url.searchParams.get('$filter')).toBe(
      "City eq 'Horsens' and Balance_LCY gt 1000 and startswith(Name,'Bakke''') and Last_Date_Modified ge 2026-11-01",
    );
    expect(read.url.searchParams.get('$orderby')).toBe('Balance_LCY desc');
    expect(read.url.searchParams.get('$top')).toBe('10');
    expect(structured(result)).toMatchObject({ page: 21, records: [{ number: '10000', name: 'Bakkegården', balance: 12400, blocked: ' ' }], nextSkipToken: "'10000'" });
    expect(JSON.stringify(structured(result))).not.toContain('leaked');
    expect(writes()).toEqual([]);
  });

  it('refuses a field outside the list, a value of the wrong kind and a field the page lacks', async () => {
    const { gw, seen } = installation({ ...META, ...IDS });
    const bank = await gw.callTool('nav_list_customers', { company: COMPANY, where: [{ field: 'Preferred_Bank_Account', op: 'eq', value: 'x' }] });
    expect(bank.isError).toBe(true);
    const kind = await gw.callTool('nav_list_customers', { company: COMPANY, where: [{ field: 'balance', op: 'gt', value: 'lots' }] });
    expect(texts(kind)[0]).toMatch(/^Refused: the published page has no field for balance with a value of that kind/);
    const missing = await gw.callTool('nav_list_customers', { company: COMPANY, fields: ['balanceDue'] });
    expect(texts(missing)[0]).toMatch(/^Refused: the published page has no field for balanceDue/);
    expect(seen.filter(s => s.url.pathname.endsWith('/Kunde'))).toEqual([]);
  });

  it('lists items with inventory', async () => {
    const { gw, seen } = installation({ ...META, ...IDS, [`GET ${DC}/Vare`]: { body: { value: [{ No: '1200', Description: 'Rugbrød', Inventory: 340 }] } } });
    const result = await gw.callTool('nav_list_items', { company: COMPANY, fields: ['number', 'description', 'inventory'] });
    expect(seen.find(s => s.url.pathname.endsWith('/Vare'))!.url.searchParams.get('$select')).toBe('No,Description,Inventory');
    expect(structured(result)).toMatchObject({ records: [{ number: '1200', description: 'Rugbrød', inventory: 340 }] });
  });

  it('lists open sales orders and gets one with its lines', async () => {
    const order = { '@odata.etag': ETAG, Document_Type: 'Order', No: '101005', Status: 'Open', Sell_to_Customer_No: '10000', Payment_Method_Code: 'leaked' };
    const { gw, seen, writes } = installation({
      ...META,
      ...IDS,
      [`GET ${DC}/Salgsordre`]: { body: { value: [order] } },
      [`GET ${DC}/Salgsordre(Document_Type='Order',No='101005')/SalgsordreSalesLines`]: {
        body: { value: [{ Line_No: 10000, Type: 'Item', No: '1200', Quantity: 20, Unit_Price: 32, Line_Amount: 640, Quantity_Shipped: 0 }] },
      },
    });
    const list = await gw.callTool('nav_list_sales_documents', { company: COMPANY, documentType: 'order', where: [{ field: 'status', op: 'eq', value: 'Open' }] });
    expect(list.isError).toBeUndefined();
    expect(seen.find(s => s.url.pathname.endsWith('/Salgsordre'))!.url.searchParams.get('$filter')).toBe("Status eq 'Open'");
    const one = await gw.callTool('nav_get_sales_document', { company: COMPANY, documentType: 'order', number: '101005' });
    expect(one.isError).toBeUndefined();
    expect(structured(one)).toMatchObject({
      page: 42,
      document: { number: '101005', documentType: 'Order', status: 'Open', customerNumber: '10000' },
      lines: [{ lineNumber: 10000, type: 'Item', number: '1200', quantity: 20, lineAmount: 640, quantityShipped: 0 }],
    });
    const header = seen.filter(s => s.url.pathname.endsWith('/Salgsordre')).at(-1)!;
    expect(header.url.searchParams.get('$select')!.split(',')).not.toContain('Payment_Method_Code');
    expect(JSON.stringify(structured(one))).not.toContain('leaked');
    expect(writes()).toEqual([]);
  });

  it('gets a purchase invoice with its lines', async () => {
    const { gw } = installation({
      ...META,
      ...IDS,
      [`GET ${DC}/Kobsfaktura`]: { body: { value: [{ Document_Type: 'Invoice', No: '107001', Status: 'Open', Buy_from_Vendor_No: '20000', Creditor_No: 'leaked' }] } },
      [`GET ${DC}/Kobsfaktura(Document_Type='Invoice',No='107001')/KobsfakturaPurchLines`]: { body: { value: [{ Line_No: 10000, No: '7200', Direct_Unit_Cost: 4800 }] } },
    });
    const result = await gw.callTool('nav_get_purchase_invoice', { company: COMPANY, number: '107001' });
    expect(structured(result)).toMatchObject({ document: { number: '107001', vendorNumber: '20000' }, lines: [{ lineNumber: 10000, directUnitCost: 4800 }] });
    expect(JSON.stringify(structured(result))).not.toContain('leaked');
  });

  it('never has a bank or payment field in a read list', async () => {
    const lists = await import('../src/businesscentral/nav-reads.js');
    for (const list of [
      lists.CUSTOMER_READ_FIELDS,
      lists.VENDOR_READ_FIELDS,
      lists.ITEM_READ_FIELDS,
      lists.CONTACT_READ_FIELDS,
      lists.SALES_DOCUMENT_READ_FIELDS,
      lists.SALES_LINE_READ_FIELDS,
      lists.PURCHASE_INVOICE_READ_FIELDS,
      lists.PURCHASE_LINE_READ_FIELDS,
    ]) {
      expect(() => assertNoBankFields(Object.fromEntries(list.map(spec => [spec.field, 1])))).not.toThrow();
    }
  });
});

describe('lines on an existing document', () => {
  it('adds lines to an open order after its last line', async () => {
    const order = { '@odata.etag': ETAG, Document_Type: 'Order', No: '101005', Status: 'Open' };
    const lines = `${DC}/Salgsordre(Document_Type='Order',No='101005')/SalgsordreSalesLines`;
    const { gw, seen, writes } = installation({
      ...META,
      ...IDS,
      [`GET ${DC}/Salgsordre`]: { body: { value: [order] } },
      [`GET ${lines}`]: { body: { value: [{ Line_No: 20000 }] } },
      [`POST ${lines}`]: s => ({ status: 201, body: s.body }),
    });
    const result = await gw.callTool('nav_add_sales_lines', { company: COMPANY, documentType: 'order', number: '101005', lines: [{ number: '1896-S', quantity: 12 }] });
    expect(result.isError).toBeUndefined();
    expect(seen.find(s => s.method === 'GET' && s.url.pathname.endsWith('SalgsordreSalesLines'))!.url.searchParams.get('$orderby')).toBe('Line_No desc');
    expect(writes()[0]!.body).toEqual({ Line_No: 30000, Type: 'Item', No: '1896-S', Quantity: 12 });
    expect(structured(result)).toMatchObject({ document: { number: '101005', status: 'Open' }, lines: [{ lineNumber: 30000 }] });
  });

  it('refuses lines on a released document and sends nothing', async () => {
    const { gw, writes } = installation({ ...META, ...IDS, [`GET ${DC}/Kobsfaktura`]: { body: { value: [{ '@odata.etag': ETAG, Document_Type: 'Invoice', No: '1', Status: 'Released' }] } } });
    const result = await gw.callTool('nav_add_purchase_lines', { company: COMPANY, number: '1', lines: [{ type: 'G/L Account', number: '7200', quantity: 1, directUnitCost: 10 }] });
    expect(texts(result)[0]).toBe('Refused: only an open document can be changed. This document has status Released.');
    expect(writes()).toEqual([]);
  });
});

describe('journal templates and payments (review of #35)', () => {
  const line = { postingDate: '2026-12-01', accountNumber: '3410', amount: 100 };

  it('refuses a Payments template, read through page 101 by object id, and writes nothing', async () => {
    const { gw, seen, writes } = installation({
      ...META,
      ...IDS,
      [`GET ${DC}/Kladdetyper`]: { body: { value: [{ Name: 'BETALING', Type: 'Payments', Recurring: false }] } },
      [`GET ${DC}/Finanskladde`]: { body: { value: [] } },
    });
    const result = await gw.callTool('nav_add_journal_lines', { company: COMPANY, template: 'betaling', batch: 'standard', lines: [line] });
    expect(texts(result)[0]).toBe('Refused: only a general or cash receipts journal can get lines. This template has type Payments.');
    const read = seen.find(s => s.url.pathname.endsWith('/Kladdetyper'))!;
    expect(read.url.searchParams.get('$filter')).toBe("Name eq 'BETALING'");
    expect(writes()).toEqual([]);
  });

  it('takes a Cash Receipts template', async () => {
    const { gw, writes } = installation({
      ...META,
      ...IDS,
      [`GET ${DC}/Kladdetyper`]: { body: { value: [{ Name: 'INDBETAL', Type: 'Cash Receipts', Recurring: false }] } },
      [`GET ${DC}/Finanskladde`]: { body: { value: [] } },
      [`POST ${DC}/Finanskladde`]: s => ({ status: 201, body: s.body }),
    });
    const result = await gw.callTool('nav_add_journal_lines', {
      company: COMPANY,
      template: 'INDBETAL',
      batch: 'STANDARD',
      lines: [{ ...line, documentType: 'Payment', accountType: 'Customer', accountNumber: '10000', amount: -1250, balAccountType: 'Bank Account', balAccountNumber: 'BANK1' }],
    });
    expect(result.isError).toBeUndefined();
    expect(writes()).toHaveLength(1);
  });

  it('refuses when the template\'s type cannot be read: page 101 is not published, or the template is unknown', async () => {
    const without = installation({ ...META, [`GET ${DC}/Webtjenester`]: { body: { value: webServiceRows(Object.keys(SERVICES).filter(s => s !== 'Kladdetyper')) } } });
    const refused = await without.gw.callTool('nav_add_journal_lines', { company: COMPANY, template: 'GENERELT', batch: 'STANDARD', lines: [line] });
    expect(texts(refused)[0]).toMatch(/^Refused: the page is not published\. The IT provider must publish the standard General Journal Templates \(page 101\)/);
    expect(without.writes()).toEqual([]);

    const unknown = installation({ ...META, ...IDS, [`GET ${DC}/Kladdetyper`]: { body: { value: [] } } });
    const none = await unknown.gw.callTool('nav_add_journal_lines', { company: COMPANY, template: 'NOPE', batch: 'STANDARD', lines: [line] });
    expect(texts(none)[0]).toMatch(/^Refused: there is no such record on the page\./);
    expect(unknown.writes()).toEqual([]);
  });

  it('refuses a payment or refund on a vendor or bank line before anything is read or sent', async () => {
    const { gw, seen } = installation({ ...META, ...IDS });
    for (const extra of <Array<Record<string, string>>>[
      { documentType: 'Payment', accountType: 'Vendor', accountNumber: '20000' },
      { documentType: 'Refund', accountType: 'Bank Account', accountNumber: 'BANK1' },
      { documentType: 'Payment', accountType: 'G/L Account', balAccountType: 'Vendor', balAccountNumber: '20000' },
    ]) {
      const result = await gw.callTool('nav_add_journal_lines', { company: COMPANY, template: 'GENERELT', batch: 'STANDARD', lines: [{ ...line, ...extra }] });
      expect(texts(result)[0]).toBe('Refused: a payment or refund on a vendor or bank line is never written.');
    }
    expect(seen).toEqual([]);
  });
});

describe('a printed or sent document is never deleted (review of #35)', () => {
  const PRINTED = '<Property Name="No_Printed" Type="Edm.Int32" />';
  const quote = { '@odata.etag': ETAG, Document_Type: 'Quote', No: '1001', Status: 'Open' };

  it('refuses a sales document when the page does not show No_Printed, and sends nothing', async () => {
    const xml = metadata().replaceAll(PRINTED, '');
    const { gw, writes } = installation({ [`GET ${ODATA}/$metadata`]: { xml }, ...IDS, [`GET ${DC}/Tilbud`]: { body: { value: [quote] } } });
    const result = await gw.callTool('nav_delete_sales_draft', { company: COMPANY, documentType: 'quote', number: '1001' });
    expect(texts(result)[0]).toBe(
      'Refused: the published page does not show whether the document was printed or sent. Delete it in NAV, or the IT provider can add the field No. Printed to the published page.',
    );
    expect(writes()).toEqual([]);
  });

  it('refuses a sales document when the page shows No_Printed but the record has no value', async () => {
    const { gw, writes } = installation({ [`GET ${ODATA}/$metadata`]: { xml: metadata() }, ...IDS, [`GET ${DC}/Tilbud`]: { body: { value: [quote] } } });
    const result = await gw.callTool('nav_delete_sales_draft', { company: COMPANY, documentType: 'quote', number: '1001' });
    expect(texts(result)[0]).toMatch(/^Refused: the published page does not show whether the document was printed or sent\./);
    expect(writes()).toEqual([]);
  });

  it('deletes a sales document with No_Printed 0', async () => {
    const { gw, writes } = installation({
      [`GET ${ODATA}/$metadata`]: { xml: metadata() },
      ...IDS,
      [`GET ${DC}/Tilbud`]: { body: { value: [{ ...quote, No_Printed: 0 }] } },
      [`DELETE ${DC}/Tilbud(Document_Type='Quote',No='1001')`]: { status: 204 },
    });
    const result = await gw.callTool('nav_delete_sales_draft', { company: COMPANY, documentType: 'quote', number: '1001' });
    expect(result.isError).toBeUndefined();
    expect(writes().map(seen => seen.method)).toEqual(['DELETE']);
  });

  it('refuses a sales document with No_Printed above 0', async () => {
    const { gw, writes } = installation({ [`GET ${ODATA}/$metadata`]: { xml: metadata() }, ...IDS, [`GET ${DC}/Tilbud`]: { body: { value: [{ ...quote, No_Printed: 1 }] } } });
    const result = await gw.callTool('nav_delete_sales_draft', { company: COMPANY, documentType: 'quote', number: '1001' });
    expect(texts(result)[0]).toBe('Refused: only a draft can be deleted. This document has been printed or sent.');
    expect(writes()).toEqual([]);
  });

  it('still deletes an open purchase invoice when the page does not show No_Printed', async () => {
    const xml = metadata().replaceAll(PRINTED, '');
    const { gw, writes } = installation({
      [`GET ${ODATA}/$metadata`]: { xml },
      ...IDS,
      [`GET ${DC}/Kobsfaktura`]: { body: { value: [{ '@odata.etag': ETAG, Document_Type: 'Invoice', No: '107001', Status: 'Open' }] } },
      [`DELETE ${DC}/Kobsfaktura(Document_Type='Invoice',No='107001')`]: { status: 204 },
    });
    const result = await gw.callTool('nav_delete_purchase_invoice_draft', { company: COMPANY, number: '107001' });
    expect(result.isError).toBeUndefined();
    expect(writes().map(seen => seen.method)).toEqual(['DELETE']);
  });

  it('refuses a printed purchase invoice', async () => {
    const xml = metadata().replace(/(<EntityType Name="Kobsfaktura">.*?)<Property Name="Status" Type="Edm.String" \/>/, `$1<Property Name="Status" Type="Edm.String" />${PRINTED}`);
    const { gw, writes } = installation({
      [`GET ${ODATA}/$metadata`]: { xml },
      ...IDS,
      [`GET ${DC}/Kobsfaktura`]: { body: { value: [{ '@odata.etag': ETAG, Document_Type: 'Invoice', No: '107001', Status: 'Open', No_Printed: 2 }] } },
    });
    const result = await gw.callTool('nav_delete_purchase_invoice_draft', { company: COMPANY, number: '107001' });
    expect(texts(result)[0]).toBe('Refused: only a draft can be deleted. This document has been printed or sent.');
    expect(writes()).toEqual([]);
  });
});

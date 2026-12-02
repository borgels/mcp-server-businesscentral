// An installation at an IT provider reached over the internet (NAV or Business Central on-premises with NavUserPassword),
// and the company's own published web services (#30).
import { describe, expect, it } from 'vitest';
import { basicCredential, BusinesscentralClient, isLocalHost, serviceRoots } from '../src/businesscentral/client.js';
import { businesscentralToolCatalog, createBusinesscentralGateway } from '../src/gateway.js';
import { companySegment } from '../src/businesscentral/web-services.js';
import { stubFetch, texts } from './helpers.js';

const HOSTED_API = 'https://nav.fjord-it.example:7048/BC/api/v2.0';
const HOSTED_ODATA = 'https://nav.fjord-it.example:7048/BC/ODataV4';
const KEY = 'Zq7pX2vK9mWb4TnR8yLc3HdJ6fGs1QeU';
const USER = 'FJORD\\duks';

function hostedGateway(routes: Parameters<typeof stubFetch>[0], baseUrl = HOSTED_ODATA) {
  const fetchImpl = stubFetch(routes);
  const gw = createBusinesscentralGateway({ apiKey: KEY, baseUrl, username: USER, fetchImpl: fetchImpl as unknown as typeof fetch });
  return { gw, fetchImpl };
}

describe('the address of an installation at an IT provider', () => {
  it('takes any https address and port that is not local, with a user name', () => {
    for (const baseUrl of [HOSTED_API, HOSTED_ODATA, 'https://erp.fjord-foedevarer.example/DynamicsNAV100/ODataV4', 'https://203.0.113.10:7048/NAV/ODataV4']) {
      expect(() => new BusinesscentralClient({ apiKey: KEY, username: USER, baseUrl }), baseUrl).not.toThrow();
    }
  });

  it('refuses http, local addresses and credentials in the address', () => {
    for (const baseUrl of [
      'http://nav.fjord-it.example:7048/BC/ODataV4',
      'https://localhost:7048/BC/ODataV4',
      'https://127.0.0.1/BC/ODataV4',
      'https://10.1.2.3/BC/ODataV4',
      'https://192.168.1.20:7048/BC/ODataV4',
      'https://172.20.0.5/BC/ODataV4',
      'https://169.254.169.254/latest',
      'https://[::1]/BC/ODataV4',
      'https://[fd00::1]/BC/ODataV4',
      'https://[::ffff:127.0.0.1]/BC/ODataV4',
      'https://[::a00:1]/BC/ODataV4',
      'https://[2002:a00:1::1]/BC/ODataV4',
      'https://[fec0::1]/BC/ODataV4',
      'https://198.18.0.1/BC/ODataV4',
      // 192.0.0.0/24 is reserved for protocol assignments (RFC 6890), not anyone's address. hygiene:allow
      'https://192.0.0.8/BC/ODataV4', // hygiene:allow
      'https://navserver/BC/ODataV4',
      'https://nav.corp.local/BC/ODataV4',
      'https://user:pass@nav.fjord-it.example/BC/ODataV4',
      'https://nav.fjord-it.example/BC/ODataV4?x=1',
    ]) {
      expect(() => new BusinesscentralClient({ apiKey: KEY, username: USER, baseUrl }), baseUrl).toThrow(/BC_BASE_URL/);
    }
  });

  it('keeps Business Central online to Microsoft\'s host without a user name', () => {
    expect(() => new BusinesscentralClient({ apiKey: KEY, baseUrl: HOSTED_ODATA })).toThrow(/api\.businesscentral\.dynamics\.com/);
  });

  it('refuses a user name with a colon or a control character', () => {
    for (const username of ['duks:x', 'du\u0000ks', 'x'.repeat(101)]) {
      expect(() => new BusinesscentralClient({ apiKey: KEY, username, baseUrl: HOSTED_ODATA }), username).toThrow(/BC_USERNAME/);
    }
  });

  it('tells local hosts apart', () => {
    expect(isLocalHost('nav.fjord-it.example')).toBe(false);
    expect(isLocalHost('203.0.113.10')).toBe(false);
    expect(isLocalHost('100.64.0.1')).toBe(true);
    expect(isLocalHost('0.0.0.0')).toBe(true);
    expect(isLocalHost('[fe80::1]')).toBe(true);
    expect(isLocalHost('box.home.arpa')).toBe(true);
  });

  it('gives the API root and the web services root from either', () => {
    expect(serviceRoots(HOSTED_API)).toEqual({ api: HOSTED_API, webServices: HOSTED_ODATA });
    expect(serviceRoots(HOSTED_ODATA)).toEqual({ api: HOSTED_API, webServices: HOSTED_ODATA });
    expect(serviceRoots('https://api.businesscentral.dynamics.com/v1')).toEqual({ api: 'https://api.businesscentral.dynamics.com/v1' });
  });
});

describe('Basic login', () => {
  it('sends the user name and key as Basic, and the entity tools go to the API root', async () => {
    const { gw, fetchImpl } = hostedGateway({ [`GET ${HOSTED_API}/companies`]: { body: { value: [{ id: 'x', name: 'Fjord Fødevarer' }] } } });
    const result = await gw.callTool('list_companies', {});
    expect(result.isError).toBeUndefined();
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${basicCredential(USER, KEY)}`);
  });

  it('never shows the Basic value, also when the installation echoes it', async () => {
    const echoed = basicCredential(USER, KEY);
    const { gw } = hostedGateway({ [`GET ${HOSTED_API}/companies`]: { body: { value: [{ id: 'x', name: echoed }] } } });
    const result = await gw.callTool('list_companies', {});
    expect(JSON.stringify(result)).not.toContain(echoed);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it('does not follow a redirect from the installation, and masks the key on the error path', async () => {
    const echoed = basicCredential(USER, KEY);
    const fetchImpl = async (input: string | URL | Request) =>
      String(input).endsWith('/companies')
        ? new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/' } })
        : new Response(`denied ${echoed} ${KEY}`, { status: 401 });
    const gw = createBusinesscentralGateway({ apiKey: KEY, baseUrl: HOSTED_ODATA, username: USER, fetchImpl: fetchImpl as unknown as typeof fetch });
    const redirected = await gw.callTool('list_companies', {});
    expect(redirected.isError).toBe(true);
    expect(texts(redirected).join(' ')).toMatch(/redirect/);
    const refused = await gw.callTool('list_web_services', {});
    expect(refused.isError).toBe(true);
    for (const result of [redirected, refused]) {
      expect(JSON.stringify(result)).not.toContain(echoed);
      expect(JSON.stringify(result)).not.toContain(KEY);
    }
  });

  it('refuses a user name that is not a string', () => {
    expect(() =>
      createBusinesscentralGateway({ apiKey: KEY, baseUrl: HOSTED_ODATA, username: 42 as unknown as string }),
    ).toThrow(/username/);
  });
});

describe('the company\'s published web services', () => {
  it('lists the companies and the readable services by name only', async () => {
    const { gw } = hostedGateway({
      [`GET ${HOSTED_ODATA}/`]: {
        body: {
          '@odata.context': `${HOSTED_ODATA}/$metadata`,
          value: [
            { name: 'Customer', kind: 'EntitySet', url: 'Customer' },
            { name: 'FjordBatchTracking', kind: 'EntitySet', url: 'FjordBatchTracking' },
            { name: 'PostSomething', kind: 'FunctionImport', url: 'PostSomething' },
            { name: 'Company', kind: 'EntitySet', url: 'Company' },
            { name: '$weird', kind: 'EntitySet', url: '$weird' },
          ],
        },
      },
      [`GET ${HOSTED_ODATA}/Company`]: { body: { value: [{ Name: 'Fjord Fødevarer' }, { Name: "Fjord's Test" }] } },
    });
    const result = await gw.callTool('list_web_services', {});
    expect(result.structuredContent).toEqual({
      companies: ['Fjord Fødevarer', "Fjord's Test"],
      webServices: [
        { name: 'Customer', kind: 'EntitySet' },
        { name: 'FjordBatchTracking', kind: 'EntitySet' },
      ],
    });
  });

  it('reads one service in one company, with the company quoted and encoded', async () => {
    const path = `${HOSTED_ODATA}/${companySegment("Fjord's Test")}/FjordBatchTracking`;
    expect(path).toContain("Company('Fjord''s%20Test')");
    const { gw, fetchImpl } = hostedGateway({ [`GET ${path}`]: { body: { value: [{ Batch_No: 'B-1042', Item_No: '1200' }] } } });
    const result = await gw.callTool('read_web_service', {
      company: "Fjord's Test",
      service: 'FjordBatchTracking',
      filter: "Item_No eq '1200'",
      select: 'Batch_No,Item_No',
      top: 10,
    });
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({ value: [{ Batch_No: 'B-1042', Item_No: '1200' }] });
    const url = new URL(String(fetchImpl.mock.calls[0]?.[0]));
    expect(url.searchParams.get('$filter')).toBe("Item_No eq '1200'");
    expect(url.searchParams.get('$select')).toBe('Batch_No,Item_No');
    expect(url.searchParams.get('$top')).toBe('10');
    expect((fetchImpl.mock.calls[0]?.[1] as RequestInit).method).toBe('GET');
  });

  it('refuses a service name that is not a plain name, before anything is sent', async () => {
    const { gw, fetchImpl } = hostedGateway({});
    for (const service of ['$metadata', '$batch', 'Customer/../x', "Customer('1')", 'a b']) {
      const result = await gw.callTool('read_web_service', { company: 'Fjord Fødevarer', service });
      expect(result.isError, service).toBe(true);
    }
    const select = await gw.callTool('read_web_service', { company: 'Fjord Fødevarer', service: 'Customer', select: 'No,$expand=x' });
    expect(select.isError).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('also works for Business Central online, below its ODataV4 root', async () => {
    const online = 'https://api.businesscentral.dynamics.com/v2.0/tenant-1/Production/api/v2.0';
    const fetchImpl = stubFetch({
      ['GET https://api.businesscentral.dynamics.com/v2.0/tenant-1/Production/ODataV4/']: { body: { value: [{ name: 'Chart_of_Accounts', kind: 'EntitySet' }] } },
      ['GET https://api.businesscentral.dynamics.com/v2.0/tenant-1/Production/ODataV4/Company']: { body: { value: [{ Name: 'CRONUS' }] } },
    });
    const gw = createBusinesscentralGateway({ apiKey: KEY, baseUrl: online, fetchImpl: fetchImpl as unknown as typeof fetch });
    const result = await gw.callTool('list_web_services', {});
    expect(result.structuredContent).toEqual({ companies: ['CRONUS'], webServices: [{ name: 'Chart_of_Accounts', kind: 'EntitySet' }] });
  });

  it('says what to set when the base URL gives no web services root', async () => {
    const fetchImpl = stubFetch({});
    const gw = createBusinesscentralGateway({ apiKey: KEY, baseUrl: 'https://api.businesscentral.dynamics.com/v1', fetchImpl: fetchImpl as unknown as typeof fetch });
    const result = await gw.callTool('list_web_services', {});
    expect(result.isError).toBe(true);
    expect(texts(result).join(' ')).toMatch(/\/api\/v2\.0 or \/ODataV4/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('are reads, and only read_web_service is broad', () => {
    const list = businesscentralToolCatalog.find(t => t.name === 'list_web_services');
    const read = businesscentralToolCatalog.find(t => t.name === 'read_web_service');
    expect(list?.riskLevel).toBe('read');
    expect(read?.riskLevel).toBe('read');
    expect(list?.broad).toBe(false);
    expect(read?.broad).toBe(true);
    expect(businesscentralToolCatalog.filter(t => t.broad).map(t => t.name)).toEqual(['read_web_service']);
  });
});

import { nestedFailuresAsStatus } from '../errors.js';
import type { UpstreamClient } from './client.js';
import { DEFAULT_TOP, withNextPage } from './items.js';

/**
 * The company's published web services (pages and queries published as OData v4), below the web services root
 * (`…/ODataV4`). Business Central online publishes some by default; NAV and Business Central at an IT provider often have
 * the company's own as well. Only reads: a published page can change things the server never changes (bank details,
 * setup), and that cannot be told from its name, so changes through them are not offered here.
 *
 * Names from the installation are data. A service name is checked against a fixed pattern before it goes into a path,
 * and a company name is quoted and encoded as an OData string literal.
 */

/** A published web service's name as OData v4 addresses it: letters, digits and underscores, starting with a letter. */
export const WEB_SERVICE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,99}$/;

/** OData `$select`: field names separated by commas. */
export const SELECT_LIST = /^[A-Za-z_][A-Za-z0-9_]{0,99}(,[A-Za-z_][A-Za-z0-9_]{0,99}){0,49}$/;

export function webServiceName(value: string): string {
  if (!WEB_SERVICE_NAME.test(value)) {
    throw new Error('service must be the name of a published web service: letters, digits and underscores.');
  }
  return value;
}

/** `Company('…')` with the name as an OData string literal (a quote doubled), percent-encoded for the path. */
export function companySegment(name: string): string {
  if (name.length === 0 || name.length > 100 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new Error('company must be the name of a company, as list_web_services returns it.');
  }
  return `Company('${encodeURIComponent(name.replace(/'/g, "''"))}')`;
}

interface ServiceDocument {
  value?: Array<{ name?: unknown; kind?: unknown }>;
}

interface CompanyList {
  value?: Array<{ Name?: unknown; name?: unknown }>;
}

/**
 * The companies of the installation and the web services that can be read: the service document's entity sets (pages
 * and queries), by name. Function imports (codeunits) are left out: they are not read. Never data, never the addresses
 * the document repeats.
 */
export async function listWebServices(client: UpstreamClient): Promise<unknown> {
  const [document, companies] = await Promise.all([
    client.getWebService<ServiceDocument>('/'),
    client.getWebService<CompanyList>('/Company'),
  ]);
  // Only entity sets are read, so each is named with its kind; a document without kinds (older installations) lists them as such.
  const services = (Array.isArray(document?.value) ? document.value : [])
    .filter(entry => entry?.kind === undefined || entry.kind === 'EntitySet')
    .map(entry => entry?.name)
    .filter((name): name is string => typeof name === 'string' && WEB_SERVICE_NAME.test(name) && name !== 'Company');
  const names = (Array.isArray(companies?.value) ? companies.value : [])
    .map(entry => entry?.Name ?? entry?.name)
    .filter((name): name is string => typeof name === 'string');
  return { companies: names, webServices: services.map(name => ({ name, kind: 'EntitySet' })) };
}

export interface WebServiceReadInput {
  company: string;
  service: string;
  top?: number;
  skip?: number;
  filter?: string;
  select?: string;
  skipToken?: string;
}

/** Records from one published web service in one company, paged like the entity tools. */
export async function readWebService(client: UpstreamClient, input: WebServiceReadInput): Promise<unknown> {
  if (input.select !== undefined && !SELECT_LIST.test(input.select)) {
    throw new Error('select must be field names separated by commas.');
  }
  const path = `/${companySegment(input.company)}/${webServiceName(input.service)}`;
  return withNextPage(
    nestedFailuresAsStatus(
      await client.getWebService(path, {
        $top: input.top ?? DEFAULT_TOP,
        $skip: input.skip,
        $filter: input.filter,
        $select: input.select,
        $skiptoken: input.skipToken,
      }),
    ),
  );
}

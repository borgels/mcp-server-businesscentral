/**
 * The parts of an OData v4 `$metadata` document (CSDL XML) that the NAV tools need: entity sets and their entity types
 * (key, properties with their types, contained navigation properties) and enum types with their members. NAV 2013-2018
 * answers `$metadata` only as XML; this reads it without an XML library, tag by tag, and keeps nothing else. Names from
 * the document are data: they are only compared with fixed names here, never shown as instructions.
 */

export interface NavProperty {
  readonly name: string;
  /** The property's type as the document gives it, e.g. `Edm.String`, `Edm.Decimal` or `NAV.Sales_Document_Type`. */
  readonly type: string;
}

export interface NavNavigation {
  readonly name: string;
  /** The target entity type's name without namespace or `Collection(...)`. */
  readonly target: string;
  readonly collection: boolean;
  readonly containsTarget: boolean;
}

export interface NavEntityType {
  readonly name: string;
  readonly keys: readonly string[];
  readonly properties: ReadonlyMap<string, NavProperty>;
  readonly navigation: readonly NavNavigation[];
}

export interface NavMetadata {
  /** Entity set name (the service name the installation chose) to its entity type's name. */
  readonly entitySets: ReadonlyMap<string, string>;
  readonly entityTypes: ReadonlyMap<string, NavEntityType>;
  /** Enum type name to its members' names as the wire carries them (e.g. `G_x002F_L_x0020_Account`). */
  readonly enumTypes: ReadonlyMap<string, readonly string[]>;
}

const TAG = /<(\/?)([A-Za-z][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const ATTRIBUTE = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function attributes(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of text.matchAll(ATTRIBUTE)) {
    out[match[1]!] = decodeEntities(match[2] ?? match[3] ?? '');
  }
  return out;
}

/** `NAV.Customer` or `Collection(NAV.Customer)` to `Customer`. */
function localTypeName(type: string): { name: string; collection: boolean } {
  const collection = /^Collection\((.*)\)$/.exec(type);
  const inner = collection ? collection[1]! : type;
  const dot = inner.lastIndexOf('.');
  return { name: dot >= 0 ? inner.slice(dot + 1) : inner, collection: collection !== null };
}

/** Strip a namespace or alias: `NAV.Sales_Document_Type` to `Sales_Document_Type`; `Edm.String` stays as it is. */
export function typeLocalName(type: string): string {
  return type.startsWith('Edm.') ? type : localTypeName(type).name;
}

/** Read a `$metadata` document. A document that holds no entity set at all is refused. */
export function parseMetadata(xml: string): NavMetadata {
  const entitySets = new Map<string, string>();
  const entityTypes = new Map<string, NavEntityType>();
  const enumTypes = new Map<string, string[]>();

  let type: { name: string; keys: string[]; properties: Map<string, NavProperty>; navigation: NavNavigation[] } | undefined;
  let enumType: { name: string; members: string[] } | undefined;
  let inKey = false;

  for (const match of xml.matchAll(TAG)) {
    const closing = match[1] === '/';
    const tag = match[2]!.replace(/^.*:/, '');
    const selfClosing = match[4] === '/';
    const attrs = closing ? {} : attributes(match[3] ?? '');

    if (tag === 'EntityType' || tag === 'ComplexType') {
      if (closing) {
        if (type && tag === 'EntityType') entityTypes.set(type.name, type);
        type = undefined;
      } else if (attrs.Name) {
        type = { name: attrs.Name, keys: [], properties: new Map(), navigation: [] };
        if (selfClosing) {
          if (tag === 'EntityType') entityTypes.set(type.name, type);
          type = undefined;
        }
      }
      continue;
    }
    if (tag === 'Key') {
      inKey = !closing && !selfClosing;
      continue;
    }
    if (tag === 'EnumType') {
      if (closing) {
        if (enumType) enumTypes.set(enumType.name, enumType.members);
        enumType = undefined;
      } else if (attrs.Name) {
        enumType = { name: attrs.Name, members: [] };
        if (selfClosing) {
          enumTypes.set(enumType.name, enumType.members);
          enumType = undefined;
        }
      }
      continue;
    }
    if (closing) continue;
    if (tag === 'PropertyRef' && type && inKey && attrs.Name) {
      type.keys.push(attrs.Name);
    } else if (tag === 'Property' && type && attrs.Name && attrs.Type) {
      type.properties.set(attrs.Name, { name: attrs.Name, type: attrs.Type });
    } else if (tag === 'NavigationProperty' && type && attrs.Name && attrs.Type) {
      const target = localTypeName(attrs.Type);
      type.navigation.push({
        name: attrs.Name,
        target: target.name,
        collection: target.collection,
        containsTarget: attrs.ContainsTarget === 'true',
      });
    } else if (tag === 'Member' && enumType && attrs.Name) {
      enumType.members.push(attrs.Name);
    } else if (tag === 'EntitySet' && attrs.Name && attrs.EntityType) {
      entitySets.set(attrs.Name, localTypeName(attrs.EntityType).name);
    }
  }

  if (entitySets.size === 0) {
    throw new Error('The Business Central web services answered with metadata that holds no published page.');
  }
  return { entitySets, entityTypes, enumTypes };
}

/**
 * An enum member's name as a value: `G_x002F_L_x0020_Account` to `G/L Account`, `_blank_` to ' '. NAV 2013-2018 sends
 * option values as plain strings; later versions as enum members with XML-encoded names.
 */
export function decodeMemberName(name: string): string {
  if (name === '_blank_') return ' ';
  return name.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

/** An option value read from a record, as text: an enum member decoded, a plain string as it is. */
export function optionText(value: unknown): string | undefined {
  return typeof value === 'string' ? decodeMemberName(value) : undefined;
}

/**
 * The value to send for an option field: the enum member whose decoded name is `value` when the property is an enum,
 * else `value` itself (NAV 2013-2018). Undefined when the enum has no such member.
 */
export function optionValue(metadata: NavMetadata, property: NavProperty | undefined, value: string): string | undefined {
  if (!property || property.type.startsWith('Edm.')) return value;
  const members = metadata.enumTypes.get(typeLocalName(property.type));
  if (!members) return value;
  return members.find(member => decodeMemberName(member) === value);
}

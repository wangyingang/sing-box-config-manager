import { canonical, isJson, object, objects, strings } from './json.js';
import { businessRuleSource, type TemplateBusiness, type TemplateBusinessRuleSource } from './template-businesses.js';
import { isDomainOnlyInlineRuleSet, isInlineRuleSetType, type UserInlineRuleSet } from './template-inline-rule-sets.js';
import type { TemplateExpansionDiagnostic, TemplateRulePreview } from './template-expansion.js';
import type { TemplateInspection } from './template-inspection.js';
import { nativeOptionName, pointer } from './template-jsonc.js';
import type { TargetPlatform } from './target-platform.js';
import type { Diagnostic, Json, Obj } from './types.js';

export interface TemplatePublicRuleSet {
  /** Catalog identity used by business policies. */
  id: string;
  /** Local tag to use if the template does not already declare this stable SRS URL. */
  tag: string;
  url: string;
  usage: 'domain' | 'ip' | 'mixed';
  platforms?: readonly TargetPlatform[];
}

type RuleSetUsage = 'dns-query' | 'dns-response' | 'dns-source' | 'route' | 'tun-address';
type Reference = { tag: string; path: string; usage: RuleSetUsage };
type TemplateReference = Reference & { replaceTag(tag: string): void };
type Path = (string | number)[];

function collectReferences(owner: Obj, field: string, path: Path, usage: RuleSetUsage): TemplateReference[] {
  const value = owner[field];
  if (!Array.isArray(value)) return typeof value === 'string' && value
    ? [{ tag: value, path: pointer([...path, field]), usage, replaceTag: tag => { owner[field] = tag; } }] : [];
  return value.flatMap((tag, index) => typeof tag === 'string' && tag
    ? [{ tag, path: pointer([...path, field, index]), usage, replaceTag: replacement => { value[index] = replacement; } }] : []);
}

function nativeOptionKey(owner: Obj, name: string): string {
  // Match the last spelling using Unicode simple case folding.
  let matched = name;
  for (const key of Object.keys(owner)) {
    if (nativeOptionName(key) === name) matched = key;
  }
  return matched;
}

function declarationContainer(config: Obj): 'absent' | 'canonical' | 'passthrough' {
  const section = nativeOptionKey(config, 'route');
  const route = config[section];
  if (!object(route)) return 'absent';
  const field = nativeOptionKey(route, 'rule_set');
  if (!Object.hasOwn(route, field)) return 'absent';
  return section === 'route' && field === 'rule_set' && Array.isArray(route[field]) ? 'canonical' : 'passthrough';
}

function exactOptionKey(_owner: Obj, name: string): string {
  return name;
}

function ruleReferences(
  rule: Json, path: Path, section: 'dns' | 'route', optionKey = exactOptionKey,
): TemplateReference[] {
  if (!object(rule)) return [];
  if (rule[optionKey(rule, 'type')] === 'logical') {
    const key = optionKey(rule, 'rules');
    const children = rule[key];
    return Array.isArray(children)
      ? children.flatMap((child, index) => ruleReferences(child, [...path, key, index], section, optionKey)) : [];
  }
  const matchResponse = rule[optionKey(rule, 'match_response')];
  const response = matchResponse === true || typeof matchResponse === 'string' && matchResponse !== '';
  const usage = section === 'route' ? 'route'
    : rule[optionKey(rule, 'rule_set_ip_cidr_match_source')] === true ? 'dns-source' : response ? 'dns-response' : 'dns-query';
  return collectReferences(rule, optionKey(rule, 'rule_set'), path, usage);
}

/** Known native consumers only. A matching tag in another field carries no reference semantics. */
function templateRuleSetReferences(config: Obj, inactive: ReadonlySet<string> = new Set()): TemplateReference[] {
  const container = declarationContainer(config);
  const optionKey = container === 'canonical' ? nativeOptionKey : exactOptionKey;
  const references: TemplateReference[] = [];
  for (const section of ['dns', 'route'] as const) {
    const sectionKey = optionKey(config, section);
    const options = config[sectionKey];
    if (!object(options)) continue;
    // Select the effective DNS list before deciding which references the Compiler manages.
    const rulesKey = section === 'dns' ? nativeOptionKey(options, 'rules') : optionKey(options, 'rules');
    if (container === 'passthrough' && rulesKey !== 'rules') continue;
    const ruleOptionKey = section === 'dns' && container === 'absent' ? nativeOptionKey : optionKey;
    const rules = options[rulesKey];
    if (!Array.isArray(rules)) continue;
    for (const [index, rule] of rules.entries()) {
      const path = [sectionKey, rulesKey, index];
      if (!inactive.has(pointer(path))) references.push(...ruleReferences(rule, path, section, ruleOptionKey));
    }
  }
  const inboundsKey = optionKey(config, 'inbounds');
  const inbounds = config[inboundsKey];
  if (Array.isArray(inbounds)) {
    for (const [index, inbound] of inbounds.entries()) {
      if (!object(inbound) || inbound[optionKey(inbound, 'type')] !== 'tun') continue;
      for (const field of ['route_address_set', 'route_exclude_address_set']) {
        references.push(...collectReferences(inbound, optionKey(inbound, field), [inboundsKey, index], 'tun-address'));
      }
    }
  }
  return references;
}

export function referencedRuleSetTags(conditions: Obj, section: 'dns' | 'route'): string[] {
  return [...new Set(ruleReferences(conditions, [], section).map(({ tag }) => tag))];
}

const routeRuleSetFields = ['type', 'mode', 'rules', 'invert', 'rule_set', 'rule_set_ip_cidr_match_source']
  .map(name => ({ name, pattern: new RegExp(`^${name}$`, 'iu') }));

/** Give reference lookup and match comparison the same effective rule-set fields. */
export function routeRuleSetConditions(rule: Obj): Obj {
  const conditions: Obj = Object.fromEntries(Object.entries(rule).map(([key, value]) => {
    const field = routeRuleSetFields.find(({ pattern }) => pattern.test(key));
    return [field?.name ?? key, value];
  }));
  if (conditions.type === 'logical' && Array.isArray(conditions.rules)) {
    conditions.rules = conditions.rules.map(child => object(child) ? routeRuleSetConditions(child) : child);
  }
  return conditions;
}

export type RuleSetConflicts = ReadonlyMap<string, readonly Diagnostic[]>;

/** Match candidate Schema paths and original input diagnostics to retained declarations. */
export function ruleSetErrors(
  declarations: Json | undefined, origins: RuleSetOrigins, diagnostics: readonly TemplateExpansionDiagnostic[],
) {
  const errors = new Map<string, TemplateExpansionDiagnostic[]>();
  if (!Array.isArray(declarations)) return errors;

  for (const [index, declaration] of declarations.entries()) {
    if (!object(declaration)) continue;
    const finalPath = pointer(['route', 'rule_set', index]);
    const source = ruleSetSourcePath(['route', 'rule_set', index], origins);
    const sourcePath = source && pointer(source);
    const matched = diagnostics.filter(diagnostic => {
      if (diagnostic.severity !== 'error') return false;
      const path = diagnostic.code === 'SCHEMA_INVALID' ? finalPath : sourcePath;
      return path !== undefined && (diagnostic.path === path || diagnostic.path.startsWith(`${path}/`));
    });
    if (!matched.length) continue;
    for (const tag of new Set(strings(declaration.tag))) {
      errors.set(tag, [...(errors.get(tag) ?? []), ...matched]);
    }
  }
  return errors;
}

export function ruleSetConflictDiagnostics(
  source: TemplateRulePreview['source'], tags: readonly string[], conflicts: RuleSetConflicts,
  businessPath?: string,
): TemplateExpansionDiagnostic[] {
  const diagnostics: TemplateExpansionDiagnostic[] = [];
  for (const tag of tags) {
    for (const conflict of conflicts.get(tag) ?? []) {
      diagnostics.push(source.kind === 'business' ? { ...source.insertion, ...conflict,
        path: businessPath ?? source.path, business: source }
        : { ...conflict, ...source.location });
    }
  }
  return diagnostics;
}

function templateDeclarations(config: Obj): Json[] {
  return object(config.route) && Array.isArray(config.route.rule_set) ? config.route.rule_set : [];
}

function missingDeclaration({ tag, path }: Reference): Diagnostic {
  return { severity: 'error', code: 'TEMPLATE_RULE_SET_MISSING', path,
    message: `模板引用的规则集 ${JSON.stringify(tag)} 必须在 route.rule_set 中显式声明` };
}

export function missingTemplateRuleSets(config: Obj, inactive?: ReadonlySet<string>): Diagnostic[] {
  const tags = new Set(templateDeclarations(config).flatMap(set => object(set) ? strings(set.tag) : []));
  return templateRuleSetReferences(config, inactive).filter(({ tag }) => !tags.has(tag)).map(missingDeclaration);
}

type Declaration = {
  definition: Obj;
  tag: string;
  path: string;
  url?: string;
  signature?: string;
  srsSignature?: string;
  containsDestinationIP?: boolean;
  domainOnly?: boolean;
  platforms?: readonly TargetPlatform[];
  origin: { index: number; tagIndex?: number } | { catalogIndex: number } | { userInlineIndex: number };
};

export type RuleSetOrigins = readonly ({ index: number; tagIndices?: number[] } | { catalogIndex: number } | { userInlineIndex: number })[];

/** Map final declaration paths back to the template, after unused candidates were removed. */
export function ruleSetSourcePath(path: Path, origins: RuleSetOrigins): Path | undefined {
  if (path[0] !== 'route' || path[1] !== 'rule_set' || typeof path[2] !== 'number') return path;
  const origin = origins[path[2]];
  if (!origin) return;
  if ('catalogIndex' in origin) return ['publicRuleSets', origin.catalogIndex, ...path.slice(3)];
  if ('userInlineIndex' in origin) return ['userInlineRuleSets', origin.userInlineIndex, ...path.slice(3)];
  const source = [...path];
  source[2] = origin.index;
  if (path[3] === 'tag' && typeof path[4] === 'number' && origin.tagIndices) {
    source[4] = origin.tagIndices[path[4]];
  }
  return source;
}

function containsDestinationIP(rules: Json | undefined): boolean {
  return objects(rules).some(rule => rule.type === 'logical' ? containsDestinationIP(rule.rules)
    : strings(rule.ip_cidr).length > 0 || strings(rule.ip_set).length > 0);
}

function effectiveContent(definition: Obj, tag: string): Obj {
  const { tag: _tag, ...effective } = definition;
  const fields = definition.type === 'remote' ? ['url', 'initial_path'] : definition.type === 'local' ? ['path'] : [];
  for (const name of fields) {
    const field = nativeOptionKey(definition, name);
    const value = definition[field];
    if (typeof value === 'string') effective[field] = value.replaceAll('{tag}', () => tag);
  }
  return effective;
}

function hasBinaryFormat(definition: Obj): boolean {
  const format = definition[nativeOptionKey(definition, 'format')];
  const url = definition.url;
  if (format !== undefined) return format === 'binary';
  if (typeof url !== 'string') return false;
  try {
    // Native format inference uses the original URL path, before replacing {tag}.
    return decodeURIComponent(new URL(url).pathname).endsWith('.srs');
  } catch {
    return false;
  }
}

export function resolveTemplateRuleSets(
  config: Obj,
  template: TemplateInspection,
  platform: TargetPlatform,
  inactive: Set<string>,
  { catalog, userInlineRuleSets, businesses, httpClientSelections }: {
    catalog: readonly TemplatePublicRuleSet[];
    userInlineRuleSets: readonly UserInlineRuleSet[];
    businesses: readonly TemplateBusiness[];
    httpClientSelections: Readonly<Record<string, string>>;
  },
  report: (diagnostic: Diagnostic, business?: TemplateBusinessRuleSource) => void,
) {
  const definitions = templateDeclarations(config);
  const canMergeAliases = declarationContainer(config) === 'canonical';
  const byTag = new Map<string, Declaration[]>();
  const byUrl = new Map<string, Declaration[]>();
  const byId = new Map<string, { entry: TemplatePublicRuleSet; index: number }>();
  const catalogByUrl = new Map<string, TemplatePublicRuleSet[]>();
  for (const [index, entry] of catalog.entries()) {
    byId.set(entry.id, { entry, index });
    const entries = catalogByUrl.get(entry.url) ?? [];
    entries.push(entry);
    catalogByUrl.set(entry.url, entries);
  }
  const platformsByPath = new Map(template.platformRestrictions.map(item => [item.location.path, item.platforms]));
  const requiredOutbounds = template.requiredOutbounds.flatMap(outbound => outbound.references.map(ref => ref.location.path));
  const used = new Map<Declaration, Set<string>>();
  const businessTags = new Map<string, string[]>();
  const generated = new Map<string, Declaration>();

  function register(declaration: Declaration) {
    const { tag, signature, url } = declaration;
    const sameTag = byTag.get(tag) ?? [];
    // Required outbound markers affect the download settings of otherwise identical declarations.
    if (signature !== undefined && sameTag.some(existing => existing.signature === signature)) return;
    sameTag.push(declaration);
    byTag.set(tag, sameTag);
    if (url) {
      const sameUrl = byUrl.get(url) ?? [];
      sameUrl.push(declaration);
      byUrl.set(url, sameUrl);
    }
  }

  for (const [index, definition] of definitions.entries()) {
    if (!object(definition)) continue;
    const path = `/route/rule_set/${index}`;
    const rawTag = definition.tag;
    const arrayTag = Array.isArray(rawTag);
    const nativeTags = arrayTag ? rawTag : [rawTag];
    const platforms = platformsByPath.get(path);
    const inline = isInlineRuleSetType(definition.type);
    const inlineIP = inline ? containsDestinationIP(definition.rules) : undefined;
    const domainOnly = inline ? isDomainOnlyInlineRuleSet(definition.rules) : undefined;
    const requiredFields = requiredOutbounds.filter(field => field.startsWith(path + '/'))
      .map(field => field.slice(path.length)).sort();
    const platformSet = platforms ? [...platforms].sort() : null;
    for (const [tagIndex, tag] of nativeTags.entries()) {
      if (typeof tag !== 'string' || !tag) continue;
      const effective = effectiveContent(definition, tag);
      const url = effective.type === 'remote' && effective.format !== 'source' && typeof effective.url === 'string'
        ? effective.url : undefined;
      const signature = isJson(effective) ? canonical([effective, platformSet, requiredFields]) : undefined;
      const srsSignature = canMergeAliases && url && signature !== undefined && hasBinaryFormat(definition)
        && ['type', 'tag', 'url'].every(name => nativeOptionKey(definition, name) === name)
        ? canonical([{ ...effective, format: 'binary' }, requiredFields]) : undefined;
      register({
        definition, tag, url, signature, srsSignature, containsDestinationIP: inlineIP, domainOnly, platforms,
        path: `${path}/tag${arrayTag ? `/${tagIndex}` : ''}`,
        origin: { index, ...(arrayTag && { tagIndex }) },
      });
    }
  }

  function use(
    declaration: Declaration, reference: Reference, business?: TemplateBusinessRuleSource,
    entry?: TemplatePublicRuleSet, retain = true,
  ) {
    const { tag, path, usage } = reference;
    if (retain) {
      const refs = used.get(declaration) ?? new Set();
      refs.add(business ? `业务 ${JSON.stringify(business.id)} ${path}` : path);
      used.set(declaration, refs);
    }
    const subject = business ? `业务 ${JSON.stringify(business.id)} 的 ${usage === 'dns-query' ? 'DNS' : 'Route'} 规则` : '模板';
    const set = entry && entry.tag !== tag ? `${entry.tag}（本地 tag ${tag}）` : tag;
    const entries = entry ? [entry] : declaration.url ? catalogByUrl.get(declaration.url) : undefined;
    if ((declaration.platforms && !declaration.platforms.includes(platform))
      || entries?.every(candidate => candidate.platforms && !candidate.platforms.includes(platform))) {
      report({ severity: 'error', code: 'RULE_SET_PLATFORM_UNSUPPORTED', path,
        message: `${subject}引用的规则集 ${JSON.stringify(set)} 不适用于 ${platform}` }, business);
    }
    const declaredUsage = entries?.[0].usage;
    const hasIP = declaration.containsDestinationIP ?? (declaredUsage === undefined ? undefined : declaredUsage !== 'domain');
    if (usage === 'dns-query' && (hasIP || business && declaration.domainOnly === false)) {
      const reason = business ? '应用于 DNS 请求业务时必须只匹配域名' : '包含目标 IP 匹配，DNS 查询尚无可匹配的响应地址';
      report({ severity: 'error', code: 'RULE_SET_USAGE_MISMATCH', path,
        message: `${subject}引用的规则集 ${JSON.stringify(set)} ${reason}` }, business);
    } else if (usage === 'tun-address' && hasIP === false) {
      report({ severity: 'error', code: 'RULE_SET_USAGE_MISMATCH', path,
        message: `TUN 地址字段引用的规则集 ${JSON.stringify(set)} 需要包含目标 IP CIDR` });
    }
  }

  const templateReferences = templateRuleSetReferences(config, inactive);
  for (const reference of templateReferences) {
    const declarations = byTag.get(reference.tag);
    if (!declarations) report(missingDeclaration(reference));
    else for (const declaration of declarations) use(declaration, reference);
  }

  // A fixed template rule must name a template declaration. User declarations enter the lookup after that check.
  for (const { definition, userInlineIndex } of userInlineRuleSets) {
    const [tag] = strings(definition.tag);
    const effective = effectiveContent(definition, tag);
    register({
      definition, tag, signature: isJson(effective) ? canonical([effective, null, []]) : undefined,
      containsDestinationIP: containsDestinationIP(definition.rules),
      domainOnly: isDomainOnlyInlineRuleSet(definition.rules),
      path: pointer(['userInlineRuleSets', userInlineIndex, 'tag', ...(Array.isArray(definition.tag) ? [0] : [])]),
      origin: { userInlineIndex },
    });
  }

  for (const [index, business] of businesses.entries()) {
    if (business.enabled === false) continue;
    for (const section of ['dns', 'route'] as const) {
      const policy = business[section];
      if (!policy?.ruleSets?.length && !policy?.publicRuleSets?.length) continue;
      const insertion = section === 'dns' ? template.dnsRules : template.routeRules;
      const source = businessRuleSource(business.id, index, section, insertion);
      const tags = new Set<string>();
      const usage = section === 'dns' ? 'dns-query' : 'route';
      for (const [selectionIndex, tag] of (policy.ruleSets ?? []).entries()) {
        if (!tag.trim()) continue;
        tags.add(tag);
        const path = `${source.path}/ruleSets/${selectionIndex}`;
        const declarations = byTag.get(tag)?.filter(candidate => candidate.domainOnly !== undefined);
        if (!declarations?.length) {
          report({ severity: 'error', code: 'BUSINESS_RULE_SET_MISSING', path,
            message: `业务 ${JSON.stringify(business.id)} 找不到内联规则集 ${JSON.stringify(tag)}` }, source);
          continue;
        }
        for (const declaration of declarations) use(declaration, { tag, usage, path }, source, undefined, !!insertion);
      }
      for (const [selectionIndex, id] of (policy.publicRuleSets ?? []).entries()) {
        const path = `${source.path}/publicRuleSets/${selectionIndex}`;
        const catalogSelection = byId.get(id);
        if (!catalogSelection) {
          report({ severity: 'error', code: 'PUBLIC_RULE_SET_UNKNOWN', path,
            message: `业务 ${JSON.stringify(business.id)} 选择了目录中不存在的规则集 ${JSON.stringify(id)}` }, source);
          continue;
        }
        const { entry, index: catalogIndex } = catalogSelection;
        const templates = byUrl.get(entry.url);
        const applicable = templates?.filter(candidate => !candidate.platforms || candidate.platforms.includes(platform));
        const declaration = applicable?.find(candidate => used.has(candidate)) ?? applicable?.[0]
          ?? templates?.[0] ?? generated.get(entry.url)
          ?? { definition: { type: 'remote', tag: entry.tag, format: 'binary', url: entry.url },
            tag: entry.tag, url: entry.url, path: pointer(['publicRuleSets', catalogIndex, 'tag']), origin: { catalogIndex } };
        if (insertion && 'catalogIndex' in declaration.origin) generated.set(entry.url, declaration);
        use(declaration, { tag: declaration.tag, usage, path },
          source, entry, !!insertion);
        tags.add(declaration.tag);
      }
      businessTags.set(source.path, [...tags]);
    }
  }

  const retainedByTag = new Map<string, { path: string; refs: Set<string> }>();
  const conflicts = new Map<string, Diagnostic[]>();
  const retainedTemplate = new Map<number, { tagIndex: number; client?: string }[]>();
  const retainedUsers = new Set<number>();
  const output: Obj[] = [];
  const origins: RuleSetOrigins[number][] = [];
  const httpClientReferences = new Map<string, Json>();
  const defaultClient = object(config.route) ? config.route.default_http_client : undefined;
  const hasClient = objects(config.http_clients).some(client => typeof client.tag === 'string' && client.tag.trim());
  function selectHttpClient({ definition, tag, url, origin }: Declaration): string | undefined {
    if (definition.type !== 'remote' || 'userInlineIndex' in origin) return;
    const path = 'index' in origin ? `/route/rule_set/${origin.index}/http_client`
      : `/publicRuleSets/${origin.catalogIndex}/url`;
    const locked = definition.http_client;
    if (locked !== undefined && locked !== '') httpClientReferences.set(path, locked);
    if (!url) return;
    let selection: string | undefined;
    const selectionPath = pointer(['ruleSetHttpClientSelections', url]);
    if (Object.hasOwn(httpClientSelections, url)) {
      selection = httpClientSelections[url];
      if (typeof selection !== 'string' || !selection.trim()) {
        report({ severity: 'error', code: 'REFERENCE_TYPE_INVALID', path: selectionPath,
          message: 'HTTP 客户端选择需要非空的字符串 tag' });
        return;
      }
    }
    if (locked !== undefined && locked !== '') {
      if (selection !== undefined && locked !== selection) {
        const client = typeof locked === 'string' ? JSON.stringify(locked) : '内联 HTTP 客户端';
        report({ severity: 'error', code: 'RULE_SET_HTTP_CLIENT_CONFLICT', path,
          message: `规则集 ${JSON.stringify(tag)} 原选 ${JSON.stringify(selection)}，模板指定 ${client}。确认采用模板设置后清除原选择` });
      }
      return;
    }
    if (selection === undefined && (defaultClient === undefined || defaultClient === '') && catalogByUrl.has(url)) {
      const instruction = hasClient ? '请选择本配置中的 HTTP 客户端' : '请先创建 HTTP 客户端，再为此规则集选择它';
      report({ severity: 'error', code: 'RULE_SET_HTTP_CLIENT_REQUIRED', path,
        message: `规则集 ${JSON.stringify(tag)} 缺少下载客户端。${instruction}` });
    }
    if (selection !== undefined) httpClientReferences.set(selectionPath, selection);
    return selection;
  }

  function addDeclaration(definition: Obj, origin: RuleSetOrigins[number], selection?: string) {
    output.push(selection === undefined ? definition : { ...definition, http_client: selection });
    origins.push(origin);
  }

  for (const [declaration, refs] of used) {
    const first = retainedByTag.get(declaration.tag);
    if (first) {
      const diagnostic: Diagnostic = { severity: 'error', code: 'RULE_SET_TAG_CONFLICT', path: declaration.path,
        message: `规则集 tag ${JSON.stringify(declaration.tag)} 对应多份声明：${first.path} 由 ${[...first.refs].join('、')} 引用；${declaration.path} 由 ${[...refs].join('、')} 引用` };
      report(diagnostic);
      const tagConflicts = conflicts.get(declaration.tag) ?? [];
      tagConflicts.push(diagnostic);
      conflicts.set(declaration.tag, tagConflicts);
    } else retainedByTag.set(declaration.tag, { path: declaration.path, refs });
  }

  // Only merge unambiguous, used template declarations. The first use picks an existing tag.
  const remoteTagsBySignature = new Map<string, string>();
  const aliases = new Map<string, string>();
  for (const declaration of used.keys()) {
    const { tag, srsSignature, platforms } = declaration;
    if (srsSignature === undefined || conflicts.has(tag) || platforms && !platforms.includes(platform)) continue;
    const retained = remoteTagsBySignature.get(srsSignature);
    if (retained === undefined) remoteTagsBySignature.set(srsSignature, tag);
    else aliases.set(tag, retained);
  }
  if (aliases.size > 0) {
    for (const reference of templateReferences) {
      const tag = aliases.get(reference.tag);
      if (tag !== undefined) reference.replaceTag(tag);
    }
    for (const [path, tags] of businessTags) {
      businessTags.set(path, [...new Set(tags.map(tag => aliases.get(tag) ?? tag))]);
    }
  }

  for (const declaration of used.keys()) {
    if (aliases.has(declaration.tag)) continue;
    if ('index' in declaration.origin) {
      const { index, tagIndex } = declaration.origin;
      const retained = retainedTemplate.get(index) ?? [];
      retained.push({ tagIndex: tagIndex ?? 0, client: selectHttpClient(declaration) });
      retainedTemplate.set(index, retained);
    } else if ('userInlineIndex' in declaration.origin) {
      retainedUsers.add(declaration.origin.userInlineIndex);
    }
  }
  for (const [index, definition] of definitions.entries()) {
    const retainedTags = retainedTemplate.get(index);
    if (retainedTags === undefined || !object(definition)) {
      inactive.add(`/route/rule_set/${index}`);
      continue;
    }
    if (Array.isArray(definition.tag)) {
      const original = definition.tag;
      // A tag pattern may resolve to a different public URL for each native tag.
      const groups: { client?: string; tagIndices: number[] }[] = [];
      for (const { tagIndex, client } of retainedTags.sort((a, b) => a.tagIndex - b.tagIndex)) {
        let group = groups.at(-1);
        if (!group || group.client !== client) {
          group = { client, tagIndices: [] };
          groups.push(group);
        }
        group.tagIndices.push(tagIndex);
      }
      for (const { client, tagIndices } of groups) {
        addDeclaration({ ...definition, tag: tagIndices.map(i => original[i]) }, { index, tagIndices }, client);
      }
    } else {
      addDeclaration(definition, { index }, retainedTags[0].client);
    }
  }
  for (const { definition, userInlineIndex } of userInlineRuleSets) {
    if (!retainedUsers.has(userInlineIndex)) continue;
    addDeclaration(definition, { userInlineIndex });
  }
  for (const declaration of generated.values()) {
    addDeclaration(declaration.definition, declaration.origin, selectHttpClient(declaration));
  }
  if (object(config.route) && (Array.isArray(config.route.rule_set) || output.length)) {
    if (config.route.rule_set === undefined || Array.isArray(config.route.rule_set)) config.route.rule_set = output;
    else report({ severity: 'error', code: 'TEMPLATE_RULE_SETS_INVALID', path: '/route/rule_set',
      message: '模板的 route.rule_set 必须是数组才能加入公共规则集' });
  }
  return { businessTags, origins, httpClientReferences, conflicts, nativeReferenceFields: canMergeAliases };
}

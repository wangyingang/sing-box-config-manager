import { canonical, isJson, object, objects, strings } from './json.js';
import { businessRuleSource, type TemplateBusiness, type TemplateBusinessRuleSource } from './template-businesses.js';
import { isDomainOnlyInlineRuleSet, isInlineRuleSetType, type UserInlineRuleSet } from './template-inline-rule-sets.js';
import type { TemplateInspection } from './template-inspection.js';
import { pointer } from './template-jsonc.js';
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
type Path = (string | number)[];

function collectReferences(value: Json | undefined, path: Path, usage: RuleSetUsage): Reference[] {
  if (!Array.isArray(value)) return typeof value === 'string' && value
    ? [{ tag: value, path: pointer(path), usage }] : [];
  return value.flatMap((tag, index) => typeof tag === 'string' && tag
    ? [{ tag, path: pointer([...path, index]), usage }] : []);
}

/** Known native consumers only. A matching tag in another field carries no reference semantics. */
export function templateRuleSetReferences(config: Obj, inactive: ReadonlySet<string> = new Set()): Reference[] {
  function ruleReferences(rule: Json, path: Path, section: 'dns' | 'route'): Reference[] {
    if (!object(rule)) return [];
    if (rule.type === 'logical') {
      return Array.isArray(rule.rules)
        ? rule.rules.flatMap((child, index) => ruleReferences(child, [...path, 'rules', index], section)) : [];
    }
    const response = rule.match_response === true || typeof rule.match_response === 'string' && rule.match_response !== '';
    const usage = section === 'route' ? 'route'
      : rule.rule_set_ip_cidr_match_source === true ? 'dns-source' : response ? 'dns-response' : 'dns-query';
    return collectReferences(rule.rule_set, [...path, 'rule_set'], usage);
  }

  const references: Reference[] = [];
  for (const section of ['dns', 'route'] as const) {
    const options = config[section];
    if (!object(options) || !Array.isArray(options.rules)) continue;
    for (const [index, rule] of options.rules.entries()) {
      const path = [section, 'rules', index];
      if (!inactive.has(pointer(path))) references.push(...ruleReferences(rule, path, section));
    }
  }
  if (Array.isArray(config.inbounds)) {
    for (const [index, inbound] of config.inbounds.entries()) {
      if (!object(inbound) || inbound.type !== 'tun') continue;
      for (const field of ['route_address_set', 'route_exclude_address_set']) {
        references.push(...collectReferences(inbound[field], ['inbounds', index, field], 'tun-address'));
      }
    }
  }
  return references;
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

function effectiveDefinition(definition: Obj, tag: string): Obj {
  const effective: Obj = { ...definition, tag };
  const fields = definition.type === 'remote' ? ['url', 'initial_path'] : definition.type === 'local' ? ['path'] : [];
  for (const field of fields) {
    const value = definition[field];
    if (typeof value === 'string') effective[field] = value.replaceAll('{tag}', () => tag);
  }
  return effective;
}

export function resolveTemplateRuleSets(
  config: Obj,
  template: TemplateInspection,
  platform: TargetPlatform,
  inactive: Set<string>,
  { catalog, userInlineRuleSets, businesses }: {
    catalog: readonly TemplatePublicRuleSet[];
    userInlineRuleSets: readonly UserInlineRuleSet[];
    businesses: readonly TemplateBusiness[];
  },
  report: (diagnostic: Diagnostic, business?: TemplateBusinessRuleSource) => void,
) {
  const definitions = templateDeclarations(config);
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
      const effective = effectiveDefinition(definition, tag);
      const url = effective.type === 'remote' && effective.format !== 'source' && typeof effective.url === 'string'
        ? effective.url : undefined;
      const signature = isJson(effective) ? canonical([effective, platformSet, requiredFields]) : undefined;
      register({
        definition, tag, url, signature, containsDestinationIP: inlineIP, domainOnly, platforms,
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

  for (const reference of templateRuleSetReferences(config, inactive)) {
    const declarations = byTag.get(reference.tag);
    if (!declarations) report(missingDeclaration(reference));
    else for (const declaration of declarations) use(declaration, reference);
  }

  // A fixed template rule must name a template declaration. User declarations enter the lookup after that check.
  for (const { definition, userInlineIndex } of userInlineRuleSets) {
    const [tag] = strings(definition.tag);
    const effective = effectiveDefinition(definition, tag);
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
            tag: entry.tag, path: pointer(['publicRuleSets', catalogIndex, 'tag']), origin: { catalogIndex } };
        if (insertion && 'catalogIndex' in declaration.origin) generated.set(entry.url, declaration);
        use(declaration, { tag: declaration.tag, usage, path },
          source, entry, !!insertion);
        tags.add(declaration.tag);
      }
      businessTags.set(source.path, [...tags]);
    }
  }

  const retainedByTag = new Map<string, { path: string; refs: Set<string> }>();
  const conflicts = new Map<string, Diagnostic>();
  const retainedTemplate = new Map<number, number[]>();
  const retainedUsers = new Set<number>();
  const output: Obj[] = [];
  const origins: RuleSetOrigins[number][] = [];
  for (const [declaration, refs] of used) {
    const first = retainedByTag.get(declaration.tag);
    if (first) {
      const diagnostic: Diagnostic = { severity: 'error', code: 'RULE_SET_TAG_CONFLICT', path: declaration.path,
        message: `规则集 tag ${JSON.stringify(declaration.tag)} 对应多份声明：${first.path} 由 ${[...first.refs].join('、')} 引用；${declaration.path} 由 ${[...refs].join('、')} 引用` };
      report(diagnostic);
      conflicts.set(declaration.tag, diagnostic);
    } else retainedByTag.set(declaration.tag, { path: declaration.path, refs });
    if ('index' in declaration.origin) {
      const { index, tagIndex } = declaration.origin;
      const retained = retainedTemplate.get(index) ?? [];
      if (tagIndex !== undefined) retained.push(tagIndex);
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
      const tagIndices = retainedTags.sort((a, b) => a - b);
      const original = definition.tag;
      output.push({ ...definition, tag: tagIndices.map(i => original[i]) });
      origins.push({ index, tagIndices });
    } else {
      output.push(definition);
      origins.push({ index });
    }
  }
  for (const { definition, userInlineIndex } of userInlineRuleSets) {
    if (!retainedUsers.has(userInlineIndex)) continue;
    output.push(definition);
    origins.push({ userInlineIndex });
  }
  for (const { definition, origin } of generated.values()) {
    output.push(definition);
    origins.push(origin);
  }
  if (object(config.route) && (Array.isArray(config.route.rule_set) || output.length)) {
    if (config.route.rule_set === undefined || Array.isArray(config.route.rule_set)) config.route.rule_set = output;
    else report({ severity: 'error', code: 'TEMPLATE_RULE_SETS_INVALID', path: '/route/rule_set',
      message: '模板的 route.rule_set 必须是数组才能加入公共规则集' });
  }
  return { businessTags, origins, conflicts };
}

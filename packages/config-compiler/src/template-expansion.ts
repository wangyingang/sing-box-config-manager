import ipaddr from 'ipaddr.js';
import { compileSchema } from 'json-schema-library';
import { findNodeAtLocation, getNodePath, getNodeValue, type Node } from 'jsonc-parser';
import { object, objects, strings } from './json.js';
import { analyzeTemplateDns, type TemplateDnsAnalysis } from './template-dns-analysis.js';
import { appendDnsServers, preserveImplicitDnsDefault, validateDnsDependencies, validateUserDnsEndpoints } from './template-dns.js';
import { appendHttpClients, validateHttpClients } from './template-http-clients.js';
import { isTargetPlatform, type TargetPlatform } from './target-platform.js';
import { expandBusinessRules, type TemplateBusiness, type TemplateBusinessRuleSource } from './template-businesses.js';
import { templatePlatformDiagnostics } from './template-platforms.js';
import { isInlineRuleSetType, prepareInlineRuleSets, type TemplateInlineRuleSetInputs } from './template-inline-rule-sets.js';
import { readTemplate } from './template-inspection.js';
import { expandOutbounds, type TemplateOutboundInputs, type TemplateOutboundPreview } from './template-outbounds.js';
import { nativeRuleOption, pointer, type TemplateLocation } from './template-jsonc.js';
import { analyzeTemplateRoute, type TemplateRouteAnalysis } from './template-route-analysis.js';
import { resolveTemplateRuleSets, ruleSetSourcePath, type RuleSetOrigins, type TemplatePublicRuleSet } from './template-rule-sets.js';
import type { Diagnostic, Json, Obj } from './types.js';

export interface TemplateExpansionInput extends TemplateOutboundInputs, TemplateInlineRuleSetInputs {
  template: string;
  platform: TargetPlatform;
  /** A full version and its corresponding, self-contained JSON Schema. */
  target: { version: string; schema: unknown };
  settings?: {
    /** Omit to follow the template, including future changes to its default. */
    logLevel?: string;
    /** Enable the optional ECS second query for requests with a trusted subnet. */
    ecsEnabled?: boolean;
  };
  /** This request's caller-verified Chinese public IPv4 /24, or null if unavailable. */
  trustedEcsSubnet?: string | null;
  /** The caller's business order is shared by DNS and Route. */
  businesses?: readonly TemplateBusiness[];
  /** Public rule sets available for business selection, identified by stable SRS URL. */
  publicRuleSets?: readonly TemplatePublicRuleSet[];
  /** Stable SRS URL to explicitly selected local HTTP client tag. */
  ruleSetHttpClientSelections?: Readonly<Record<string, string>>;
  /** Complete native HTTP client definitions, in the caller's order. */
  userHttpClients?: readonly Obj[];
  /** Complete native DNS server definitions, in the caller's order. */
  userDnsServers?: readonly Obj[];
}

export interface TemplateExpansionDiagnostic extends Diagnostic {
  line?: number;
  column?: number;
  first?: TemplateLocation;
  platform?: TargetPlatform;
  business?: TemplateBusinessRuleSource;
}

export type TemplateExportResult =
  | { ok: true; value: { json: string; version: string }; diagnostics: readonly TemplateExpansionDiagnostic[] }
  | { ok: false; diagnostics: readonly TemplateExpansionDiagnostic[] };

export interface TemplateExpansion {
  preview: TemplateOutboundPreview & {
    dns: readonly TemplateRulePreview[];
    route: readonly TemplateRulePreview[];
    dnsServers: readonly Obj[];
    inlineRuleSets: readonly Obj[];
  };
  diagnostics: readonly TemplateExpansionDiagnostic[];
  analyzeDns(): TemplateDnsAnalysis;
  analyzeRoute(): TemplateRouteAnalysis;
  exportConfig(): TemplateExportResult;
}

export interface TemplateRulePreview {
  conditions: Obj;
  action: Obj;
  source: { kind: 'template'; location: TemplateLocation } | TemplateBusinessRuleSource;
}

const actionFields = {
  dns: new Set([
    'action', 'race', 'server', 'tag', 'speculative', 'timeout', 'strategy', 'disable_cache', 'disable_optimistic_cache',
    'rewrite_ttl', 'client_subnet', 'remove_client_subnet', 'method', 'no_drop', 'rcode', 'answer', 'ns', 'extra',
  ]),
  route: new Set([
    'action', 'outbound', 'override_address', 'override_port', 'network_strategy', 'fallback_delay',
    'udp_disable_domain_unmapping', 'udp_connect', 'udp_timeout', 'tls_fragment', 'tls_fragment_fallback_delay',
    'tls_record_fragment', 'tls_spoof', 'tls_spoof_method', 'method', 'no_drop', 'sniffer', 'timeout', 'server',
    'strategy', 'disable_cache', 'disable_optimistic_cache', 'rewrite_ttl', 'client_subnet',
  ]),
};

const directActionFields = new Set([
  'bind_interface', 'inet4_bind_address', 'inet6_bind_address', 'bind_address_no_port', 'protect_path',
  'routing_mark', 'reuse_addr', 'netns', 'connect_timeout', 'tcp_fast_open', 'tcp_multi_path',
  'disable_tcp_keep_alive', 'tcp_keep_alive', 'tcp_keep_alive_interval', 'udp_fragment', 'domain_resolver',
  'network_type', 'fallback_network_type', 'domain_strategy',
]);

function versionLine(version: string): string | undefined {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(version);
  if (match && match[0] === version && !match[3]?.split('.').some(part => /^0\d+$/.test(part))) {
    return `${match[1]}.${match[2]}`;
  }
}

function isIPv4Network24(subnet: string): boolean {
  return typeof subnet === 'string' && subnet.endsWith('.0/24')
    && ipaddr.IPv4.isValidFourPartDecimal(subnet.slice(0, -3));
}

function dnsResponseReferences(rule: Node, response: string | true): Node[] {
  const action = nativeRuleOption(rule, 'action');
  if (nativeRuleOption(rule, 'type')?.value === 'logical') {
    const children = nativeRuleOption(rule, 'rules')?.children ?? [];
    const references = children.flatMap(child => dnsResponseReferences(child, response));
    if (response === true && action?.value === 'respond') references.push(action);
    return references;
  }
  const match = nativeRuleOption(rule, 'match_response');
  if (match?.value === response) return [match];
  if (response === true && action?.value === 'respond' && !(match?.type === 'string' && match.value)) return [action];
  return [];
}

function nativeActionProperties(schema: unknown, section: 'dns' | 'route', action: Json): Obj | undefined {
  if (!object(schema) || !object(schema.$defs)) return;
  const definition = schema.$defs[section === 'dns' ? 'DNSRuleAction' : 'RuleAction'];
  if (!object(definition) || !Array.isArray(definition.oneOf)) return;
  // The sing-box Schema puts each action's flattened parameters alongside properties.action.const.
  for (const variant of definition.oneOf) {
    if (!object(variant) || !object(variant.properties)) continue;
    const discriminator = variant.properties.action;
    if (object(discriminator) && discriminator.const === action) return variant.properties;
  }
}

function previewRule(
  rule: Obj, section: 'dns' | 'route', source: TemplateRulePreview['source'], schema: unknown,
): TemplateRulePreview {
  const action = rule.action === undefined || rule.action === '' ? 'route' : rule.action;
  const properties = nativeActionProperties(schema, section, action);
  const direct = section === 'route' && action === 'direct';
  function isAction(key: string): boolean {
    // A default Route rule consumes network_type as a match before reading the direct action.
    if (direct && key === 'network_type' && rule.type !== 'logical') return false;
    return actionFields[section].has(key) || (direct && directActionFields.has(key))
      || (properties !== undefined && Object.hasOwn(properties, key));
  }
  const entries = Object.entries(structuredClone(rule));
  return {
    conditions: Object.fromEntries(entries.filter(([key]) => !isAction(key))),
    action: { ...Object.fromEntries(entries.filter(([key]) => isAction(key))), action },
    source,
  };
}

function isAppendedResource(path: string, root: Node): boolean {
  const resource = /^\/(?:outbounds|dns\/servers|http_clients)\/\d+(?=\/|$)/.exec(path);
  return resource !== null && !nodeAtPointer(root, resource[0]);
}

function normalizeDnsRuleFields(rule: Obj): Obj {
  // Native option names are case insensitive. Keep the original spellings in export and source locations.
  const normalized = Object.fromEntries(Object.entries(rule).map(([key, value]) => [key.toLowerCase(), value]));
  if (normalized.type === 'logical' && Array.isArray(normalized.rules)) {
    normalized.rules = normalized.rules.map(child => object(child) ? normalizeDnsRuleFields(child) : child);
  }
  return normalized;
}

function locateSchemaError(
  path: string, root: Node, preview: Record<'dns' | 'route', TemplateRulePreview[]>, ruleListKeys: Record<'dns' | 'route', string>,
  ruleSetOrigins: RuleSetOrigins,
): { node?: Node; source?: TemplateBusinessRuleSource; templatePath?: string } {
  const rulePath = /^\/(dns|route)\/([^/]+)\/(\d+)(?=\/|$)/.exec(path);
  const section = rulePath?.[1] === 'dns' ? 'dns' : 'route';
  const source = rulePath && rulePath[2] === ruleListKeys[section]
    ? preview[section][Number(rulePath[3])]?.source : undefined;
  if (source && source.kind === 'business') return { source };
  const templatePath = rulePath && source
    ? source.location.path + path.slice(rulePath[0].length) : path;
  const ruleSetPath = /^\/route\/rule_set\/(\d+)(?=\/|$)/.exec(templatePath);
  if (ruleSetPath) {
    const [, section, field, index, ...rest] = templatePath.split('/');
    const parts = [section, field, Number(index), ...rest.map(decodePointerPart)];
    if (parts[3] === 'tag' && /^\d+$/.test(String(parts[4]))) parts[4] = Number(parts[4]);
    const mapped = ruleSetSourcePath(parts, ruleSetOrigins);
    return mapped?.[0] === 'route' ? { node: nodeAtPointer(root, pointer(mapped), true) } : {};
  }
  if (isAppendedResource(templatePath, root)) return {};
  return { node: nodeAtPointer(root, templatePath, true), templatePath };
}

function decodePointerPart(segment: string): string {
  return segment.replaceAll('~1', '/').replaceAll('~0', '~');
}

function nodeAtPointer(root: Node, path: string, nearest = false): Node | undefined {
  let node = root;
  if (!path) return node;
  for (const segment of path.slice(1).split('/')) {
    const key = decodePointerPart(segment);
    const next = findNodeAtLocation(node, [node.type === 'array' ? Number(key) : key]);
    if (!next) return nearest ? node : undefined;
    node = next;
  }
  return node;
}

/** Expand once for ordered rule preview and repeatable, validated JSON export. */
export function expandTemplate({
  template, platform, target, settings, trustedEcsSubnet, businesses = [], userDnsServers, publicRuleSets = [],
  inlineRuleSetValues, userInlineRuleSets, ruleSetHttpClientSelections = {}, userHttpClients, ...outboundInputs
}: TemplateExpansionInput): TemplateExpansion {
  const parsed = readTemplate(template);
  const diagnostics: TemplateExpansionDiagnostic[] = parsed.diagnostics;
  const error = (code: string, path: string, message: string) => diagnostics.push({ severity: 'error', code, path, message });
  const preview: Record<'dns' | 'route', TemplateRulePreview[]> = { dns: [], route: [] };
  if (!parsed.ok) return {
    preview: { ...preview, dnsServers: [], inlineRuleSets: [], outbounds: [], defaultOutbound: null, requiredOutbounds: [] },
    diagnostics,
    analyzeDns: () => ({ status: 'unavailable', diagnostics: structuredClone(diagnostics) }),
    analyzeRoute: () => ({ status: 'unavailable', diagnostics: structuredClone(diagnostics) }),
    exportConfig: () => ({ ok: false, diagnostics }),
  };

  const line = versionLine(target.version);
  if (!line) error('TARGET_VERSION_INVALID', '/target/version', '需要完整的 sing-box 版本号');
  else if (line !== parsed.value.versionLine) {
    error('TARGET_VERSION_MISMATCH', '/target/version', `目标版本 ${target.version} 不适用于模板版本线 ${parsed.value.versionLine}`);
  }
  if (!isTargetPlatform(platform)) error('TARGET_PLATFORM_INVALID', '/platform', '未知目标平台');
  else if (parsed.value.platforms && !parsed.value.platforms.includes(platform)) {
    error('TEMPLATE_PLATFORM_UNSUPPORTED', '/platform', `模板不适用于目标平台 ${platform}`);
  }
  const config = getNodeValue(parsed.root) as Obj;
  if (settings?.logLevel !== undefined) {
    if (config.log === undefined || object(config.log)) config.log = { ...config.log, level: settings.logLevel };
    else error('TEMPLATE_LOG_INVALID', '/log', '模板的 log 必须是对象才能覆盖日志级别');
  }

  const inactiveRules = new Set(parsed.value.platformRestrictions
    .filter(({ platforms }) => !platforms.includes(platform)).map(({ location }) => location.path));
  const ecsRules = parsed.value.ecsRules;
  let ecsSubnet: string | undefined;
  let removedEvaluate: Node | undefined;
  if (ecsRules) {
    const evaluatePath = ecsRules.evaluate.path;
    const respondPath = ecsRules.respond.path;
    if (settings?.ecsEnabled === true && trustedEcsSubnet != null
      && !inactiveRules.has(evaluatePath) && !inactiveRules.has(respondPath)) {
      if (isIPv4Network24(trustedEcsSubnet)) ecsSubnet = trustedEcsSubnet;
      else error('TEMPLATE_ECS_SUBNET_INVALID', '/trustedEcsSubnet', '需要 IPv4 /24 的网络地址');
    }
    if (ecsSubnet === undefined) {
      inactiveRules.add(evaluatePath);
      inactiveRules.add(respondPath);
      removedEvaluate = nodeAtPointer(parsed.root, evaluatePath);
    }
  }
  const platformDiagnostics = templatePlatformDiagnostics(parsed.ruleArrays, parsed.value, parsed.locate, [platform], inactiveRules);
  diagnostics.push(...platformDiagnostics.filter(diagnostic => diagnostic.severity === 'error'));
  const report = (diagnostic: Diagnostic, business?: TemplateBusinessRuleSource) => {
    if (business) {
      diagnostics.push({ ...business.insertion, ...diagnostic, business });
      return;
    }
    if (isAppendedResource(diagnostic.path, parsed.root)) {
      diagnostics.push(diagnostic);
      return;
    }
    const node = nodeAtPointer(parsed.root, diagnostic.path)
      ?? nodeAtPointer(parsed.root, diagnostic.path.slice(0, diagnostic.path.lastIndexOf('/')));
    diagnostics.push({ ...diagnostic, ...(node && node !== parsed.root && parsed.locate(diagnostic.path, node.offset)) });
  };
  appendHttpClients(config, userHttpClients, report);
  const inlineSets = prepareInlineRuleSets(config, parsed.inlineRuleSetSlots, { inlineRuleSetValues, userInlineRuleSets }, report);
  const ruleSets = resolveTemplateRuleSets(config, parsed.value, platform, inactiveRules,
    { catalog: publicRuleSets, userInlineRuleSets: inlineSets, businesses, httpClientSelections: ruleSetHttpClientSelections }, report);
  const appendedDns = appendDnsServers(config, userDnsServers, report);
  const outbounds = expandOutbounds(config, parsed.value, { platform, inactiveRules, ruleSetOrigins: ruleSets.origins }, outboundInputs, report);
  if (appendedDns) {
    if (appendedDns.preserveImplicitDefault) preserveImplicitDnsDefault(config, outbounds.resources);
    validateUserDnsEndpoints(config, appendedDns.firstUserServer, outbounds.resources, report);
  }
  validateHttpClients(config, outbounds.resources, ruleSets.httpClientReferences, report);
  const businessTargets = { dns: new Set(outbounds.resources.dnsServers.keys()), route: outbounds.businessOutboundTags };

  // Only check references that could lose their preceding evaluate due to ECS filtering.
  const removedTag = removedEvaluate && nativeRuleOption(removedEvaluate, 'tag')?.value;
  const removedResponse = typeof removedTag === 'string' && removedTag ? removedTag : true;
  let hasReplacementResponse = false;
  const ruleListKeys = { dns: parsed.ruleArrays.dns ? String(getNodePath(parsed.ruleArrays.dns)[1]) : 'rules', route: 'rules' };
  for (const section of ['dns', 'route'] as const) {
    const options = object(config[section]) ? config[section] : undefined;
    const ruleListKey = ruleListKeys[section];
    const rules = options?.[ruleListKey];
    const nodes = parsed.ruleArrays[section]?.children;
    const insertion = section === 'dns' ? parsed.value.dnsRules : parsed.value.routeRules;
    const businessRules = expandBusinessRules(section, businesses, insertion, platform, businessTargets[section], ruleSets.businessTags,
      diagnostic => report(diagnostic, diagnostic.business));
    const output: Json[] = [];
    function insertBusinesses() {
      for (const rule of businessRules) {
        preview[section].push(rule);
        output.push(structuredClone({ ...rule.conditions, ...rule.action }));
      }
    }
    if (!options || !Array.isArray(rules) || !nodes) {
      preview[section].push(...businessRules);
      continue;
    }
    for (const [index, rule] of rules.entries()) {
      if (index === insertion?.index) insertBusinesses();
      const path = `/${section}/${ruleListKey}/${index}`;
      if (inactiveRules.has(path)) continue;
      const node = nodes[index];
      if (section === 'dns' && removedEvaluate && !hasReplacementResponse && object(rule)) {
        if (node.offset > removedEvaluate.offset) {
          for (const reference of dnsResponseReferences(node, removedResponse)) {
            diagnostics.push({ severity: 'error', code: 'TEMPLATE_ECS_RESPONSE_REMOVED',
              ...parsed.locate(pointer(getNodePath(reference)), reference.offset), message: '此规则引用的 ECS 二次响应已随查询移除' });
          }
        }
        hasReplacementResponse = nativeRuleOption(node, 'action')?.value === 'evaluate'
          && (nativeRuleOption(node, 'tag')?.value || true) === removedResponse;
      }
      if (ecsSubnet !== undefined && path === ecsRules?.evaluate.path && object(rule)) {
        rule.client_subnet = ecsSubnet;
        // sing-box rejects a rule that sets a subnet and also asks to remove it.
        for (const field of Object.keys(rule)) {
          if (field.toLowerCase() === 'remove_client_subnet' && rule[field] === true) delete rule[field];
        }
      }
      const source = { kind: 'template' as const, location: parsed.locate(path, node.offset) };
      preview[section].push(object(rule) ? previewRule(section === 'dns' ? normalizeDnsRuleFields(rule) : rule, section, source, target.schema)
        : { conditions: {}, action: {}, source });
      output.push(rule);
    }
    if (insertion?.index === rules.length) insertBusinesses();
    // With a closed section, show unapplied businesses after all fixed rules.
    if (!insertion) preview[section].push(...businessRules);
    options[ruleListKey] = output;
  }

  validateDnsDependencies(config, outbounds, preview, parsed.ruleArrays, report);

  let json: string | undefined;
  if (line === parsed.value.versionLine) {
    try {
      // Validate the JSON that export returns, including any changes made by serialization.
      json = JSON.stringify(config);
      if (typeof target.schema !== 'boolean' && !object(target.schema)) throw new TypeError();
      // Each call owns its Schema, even when different snapshots share the same $id.
      const validator = compileSchema(target.schema, {
        formatAssertion: 'meta-schema', throwOnInvalidSchema: true, throwOnInvalidRef: true,
      });
      const invalidTemplatePaths: string[] = [];
      for (const issue of validator.validate(JSON.parse(json)).errors) {
        const property = issue.code === 'required-property-error' || issue.code === 'additional-property-error'
          ? issue.data.key : undefined;
        const path = issue.data.pointer.replace(/^#/, '') + (typeof property === 'string' ? pointer([property]) : '');
        const { node, source, templatePath } = locateSchemaError(path, parsed.root, preview, ruleListKeys, ruleSets.origins);
        if (templatePath !== undefined) invalidTemplatePaths.push(templatePath);
        const location = node ? parsed.locate(path, node.offset) : source?.insertion;
        // Library messages can contain input values, including credentials.
        diagnostics.push({ ...location, severity: 'error', code: 'SCHEMA_INVALID', path, ...(source && { business: source }),
          message: `${issue.code}: 不符合目标 Schema 的约束` });
      }
      for (const warning of platformDiagnostics) {
        if (warning.severity === 'warning' && !invalidTemplatePaths.some(path =>
          warning.path === path || warning.path.startsWith(path + '/') || path.startsWith(warning.path + '/'))) {
          diagnostics.push(warning);
        }
      }
    } catch {
      if (json === undefined) error('CONFIG_JSON_INVALID', '', '无法将展开后的配置序列化为 JSON');
      else error('TARGET_SCHEMA_INVALID', '/target/schema', '无法使用调用方提供的 Schema 进行离线校验');
    }
  }

  const allowed = !diagnostics.some(diagnostic => diagnostic.severity === 'error');
  const version = target.version;
  const dns = object(config.dns) ? config.dns : undefined;
  // Keep the analysis tied to the candidate even when a caller edits a preview.
  const exportedDnsRules = dns?.[ruleListKeys.dns];
  const dnsRules = (Array.isArray(exportedDnsRules) ? exportedDnsRules : []).map((rule, index) => {
    const entry = preview.dns[index];
    return object(rule) ? previewRule(normalizeDnsRuleFields(rule), 'dns', structuredClone(entry.source), target.schema)
      : structuredClone(entry);
  });
  const analysisDiagnostics = structuredClone(diagnostics);
  const analysisConflicts = structuredClone(ruleSets.conflicts);
  const routeRules = structuredClone(preview.route);
  const outboundTypes = new Map<string, string>();
  for (const [tag, { definition }] of outbounds.resources.outbounds) {
    if (typeof definition.type === 'string') outboundTypes.set(tag, definition.type);
  }
  const route = object(config.route) ? config.route : undefined;
  const unavailableRuleSets = new Set(objects(route?.rule_set)
    .filter(ruleSet => !isInlineRuleSetType(ruleSet.type))
    .flatMap(ruleSet => strings(ruleSet.tag)));
  const { defaultOutbound } = outbounds.preview;
  const hasImplicitDirect = (config.route === undefined || route && (route.final === undefined || route.final === ''))
    && (config.outbounds === undefined || Array.isArray(config.outbounds) && config.outbounds.length === 0);
  const fallback = defaultOutbound !== null ? { tag: defaultOutbound, type: outboundTypes.get(defaultOutbound) ?? null }
    : hasImplicitDirect ? { tag: 'direct', type: 'direct' } : null;
  return {
    preview: { ...preview, ...outbounds.preview,
      inlineRuleSets: structuredClone(objects(route?.rule_set).filter(definition => isInlineRuleSetType(definition.type))),
      dnsServers: structuredClone(objects(object(config.dns) ? config.dns.servers : undefined)) },
    diagnostics,
    analyzeDns: () => analyzeTemplateDns(dns, dnsRules, `/dns/${ruleListKeys.dns}`, analysisDiagnostics,
      { declarations: route?.rule_set, origins: ruleSets.origins, conflicts: analysisConflicts }),
    analyzeRoute: () => analyzeTemplateRoute(structuredClone(routeRules), structuredClone(analysisDiagnostics),
      outboundTypes, fallback, { declarations: route?.rule_set, origins: ruleSets.origins,
        unavailable: unavailableRuleSets, conflicts: analysisConflicts, nativeReferenceFields: ruleSets.nativeReferenceFields }),
    exportConfig: () => allowed && json !== undefined
      ? { ok: true, value: { json, version }, diagnostics } : { ok: false, diagnostics },
  };
}

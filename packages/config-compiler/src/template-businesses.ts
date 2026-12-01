import ipaddr from 'ipaddr.js';
import { object } from './json.js';
import type { TemplateRuleInsertion } from './template-inspection.js';
import { pointer, type TemplateLocation } from './template-jsonc.js';
import type { Diagnostic, Obj } from './types.js';

export interface TemplateBusinessDomain {
  value: string;
  match?: 'domain' | 'domain_suffix' | 'domain_regex';
}

export interface TemplateBusiness {
  /** Caller-owned identity carried into the preview and diagnostics. */
  id: string;
  /** Defaults to enabled. */
  enabled?: boolean;
  dns?: {
    domains?: readonly TemplateBusinessDomain[];
    action: { type: 'route'; server?: string } | { type: 'reject' };
  };
  route: {
    domains?: readonly TemplateBusinessDomain[];
    destinationIPs?: readonly string[];
    action: { type: 'route'; outbound?: string } | { type: 'reject' };
  };
}

export interface TemplateBusinessRuleSource {
  kind: 'business';
  id: string;
  path: string;
  insertion?: TemplateLocation;
}

type RuleSection = 'dns' | 'route';
type BusinessRule = { conditions: Obj; action: Obj; source: TemplateBusinessRuleSource };
type BusinessDiagnostic = Diagnostic & { business: TemplateBusinessRuleSource };

export function dnsServerTags(config: Obj): ReadonlySet<string> {
  const tags = new Set<string>();
  const servers = object(config.dns) ? config.dns.servers : undefined;
  if (Array.isArray(servers)) {
    servers.forEach((server, index) => {
      if (object(server)) tags.add(typeof server.tag === 'string' && server.tag ? server.tag : String(index));
    });
  }
  return tags;
}

function isDestinationIP(value: string): boolean {
  if (value.trim() !== value) return false;
  const [address, prefix, extra] = value.split('/');
  const ipv6 = address.includes(':');
  if (ipv6 ? address.includes('%') || !ipaddr.IPv6.isValid(address) : !ipaddr.IPv4.isValidFourPartDecimal(address)) return false;
  return prefix === undefined || (extra === undefined && /^(0|[1-9]\d*)$/.test(prefix) && Number(prefix) <= (ipv6 ? 128 : 32));
}

function businessConditions(
  domains: readonly TemplateBusinessDomain[], destinationIPs: readonly string[],
  report: (code: string, message: string, ...field: (string | number)[]) => void,
): Obj {
  const fields: Partial<Record<NonNullable<TemplateBusinessDomain['match']>, string[]>> = {};
  for (const { value, match = 'domain_suffix' } of domains) {
    if (!value.trim()) continue;
    (fields[match] ??= []).push(value);
  }
  const ips: string[] = [];
  for (const [index, value] of destinationIPs.entries()) {
    if (!value.trim()) continue;
    if (!isDestinationIP(value)) report('BUSINESS_DESTINATION_IP_INVALID', '目标 IP 必须是单个 IPv4、IPv6 或 CIDR', 'destinationIPs', index);
    ips.push(value);
  }
  // Native default rules OR the domain matchers and destination IP prefixes.
  return ips.length ? { ...fields, ip_cidr: ips } : fields;
}

export function expandBusinessRules(
  section: RuleSection, businesses: readonly TemplateBusiness[], insertion: TemplateRuleInsertion | null,
  targets: ReadonlySet<string>, report: (diagnostic: BusinessDiagnostic) => void,
): BusinessRule[] {
  const rules: BusinessRule[] = [];
  for (const [index, business] of businesses.entries()) {
    const policy = business[section];
    if (business.enabled === false || !policy) continue;
    const path = pointer(['businesses', index, section]);
    const source: TemplateBusinessRuleSource = {
      kind: 'business', id: business.id, path, ...(insertion && { insertion: insertion.location }),
    };
    function error(code: string, message: string, ...field: (string | number)[]) {
      report({ severity: 'error', code, path: path + pointer(field), business: source,
        message: `业务 ${JSON.stringify(business.id)} 的 ${section === 'dns' ? 'DNS' : 'Route'} 规则${message}` });
    }
    if (!insertion) error('BUSINESS_INSERTION_MISSING', `缺少模板插入标记 @user-${section}-rules`);
    const conditions = businessConditions(policy.domains ?? [], section === 'route' ? business.route.destinationIPs ?? [] : [], error);
    if (!Object.keys(conditions).length) error('BUSINESS_CONDITIONS_REQUIRED', '至少需要一个匹配条件');

    const { action: choice } = policy;
    const action: Obj = { action: choice.type };
    if (choice.type === 'route') {
      const field = section === 'dns' ? 'server' : 'outbound';
      const tag = field === 'server' ? ('server' in choice ? choice.server : undefined)
        : ('outbound' in choice ? choice.outbound : undefined);
      if (tag !== undefined) action[field] = tag;
      if (!tag || !targets.has(tag)) {
        const [code, resource] = field === 'server'
          ? ['BUSINESS_DNS_SERVER_INVALID', 'DNS 服务器'] : ['BUSINESS_OUTBOUND_INVALID', '代理节点、代理组或模板直连出站'];
        const reason = tag ? `找不到对应的${resource}，当前选择为 ${JSON.stringify(tag)}` : `需要选择一个${resource}`;
        error(code, reason, 'action', field);
      }
    }
    rules.push({ conditions, action, source });
  }
  return rules;
}

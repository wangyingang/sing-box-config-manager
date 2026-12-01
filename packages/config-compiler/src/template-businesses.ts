import ipaddr from 'ipaddr.js';
import { RE2JS } from 're2js';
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
    /** IDs from the public rule set catalog. */
    publicRuleSets?: readonly string[];
    domains?: readonly TemplateBusinessDomain[];
    action: { type: 'route'; server?: string; removeClientSubnet?: boolean } | { type: 'reject' };
  };
  route: {
    /** IDs from the public rule set catalog. */
    publicRuleSets?: readonly string[];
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

export function businessRuleSource(
  id: string, index: number, section: RuleSection, insertion: TemplateRuleInsertion | null,
): TemplateBusinessRuleSource {
  return { kind: 'business', id, path: pointer(['businesses', index, section]),
    ...(insertion && { insertion: insertion.location }) };
}

function isDestinationIP(value: string): boolean {
  if (value.trim() !== value) return false;
  const [address, prefix, extra] = value.split('/');
  const ipv6 = address.includes(':');
  if (ipv6 && (address.includes('%') || !ipaddr.IPv6.isValid(address))) return false;
  // Go's netip also requires strict decimal octets in an embedded IPv4 address.
  if (!ipv6 || address.includes('.')) {
    const ipv4 = address.slice(address.lastIndexOf(':') + 1);
    if (!ipaddr.IPv4.isValidFourPartDecimal(ipv4)) return false;
  }
  return prefix === undefined || (extra === undefined && /^(0|[1-9]\d*)$/.test(prefix) && Number(prefix) <= (ipv6 ? 128 : 32));
}

function businessConditions(
  domains: readonly TemplateBusinessDomain[], destinationIPs: readonly string[],
  report: (code: string, message: string, ...field: (string | number)[]) => void,
): Obj {
  const fields: Partial<Record<NonNullable<TemplateBusinessDomain['match']>, string[]>> = {};
  for (const [index, { value, match = 'domain_suffix' }] of domains.entries()) {
    if (!value.trim()) continue;
    if (match === 'domain_regex') {
      try {
        RE2JS.compile(value);
      } catch {
        report('BUSINESS_DOMAIN_REGEX_INVALID', '含有无效的 RE2 域名正则', 'domains', index, 'value');
      }
    }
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
  targets: ReadonlySet<string>, ruleSets: ReadonlyMap<string, readonly string[]>, report: (diagnostic: BusinessDiagnostic) => void,
): BusinessRule[] {
  const rules: BusinessRule[] = [];
  for (const [index, business] of businesses.entries()) {
    const policy = business[section];
    if (business.enabled === false || !policy) continue;
    const source = businessRuleSource(business.id, index, section, insertion);
    function error(code: string, message: string, ...field: (string | number)[]) {
      report({ severity: 'error', code, path: source.path + pointer(field), business: source,
        message: `业务 ${JSON.stringify(business.id)} 的 ${section === 'dns' ? 'DNS' : 'Route'} 规则${message}` });
    }
    if (!insertion) error('BUSINESS_INSERTION_MISSING', `缺少模板插入标记 @user-${section}-rules`);
    const directConditions = businessConditions(policy.domains ?? [], section === 'route' ? business.route.destinationIPs ?? [] : [], error);
    const tags = ruleSets.get(source.path);
    const hasDirectConditions = Object.keys(directConditions).length > 0;
    const conditions: Obj = tags?.length
      ? hasDirectConditions ? { type: 'logical', mode: 'or', rules: [{ rule_set: [...tags] }, directConditions] }
        : { rule_set: [...tags] }
      : directConditions;
    if (!hasDirectConditions && !policy.publicRuleSets?.length) error('BUSINESS_CONDITIONS_REQUIRED', '至少需要一个匹配条件');

    const { action: choice } = policy;
    const action: Obj = { action: choice.type };
    if (choice.type === 'route') {
      const field = section === 'dns' ? 'server' : 'outbound';
      const tag = field === 'server' ? ('server' in choice ? choice.server : undefined)
        : ('outbound' in choice ? choice.outbound : undefined);
      if (tag !== undefined) action[field] = tag;
      if (field === 'server' && tag && 'removeClientSubnet' in choice && choice.removeClientSubnet === true) {
        action.remove_client_subnet = true;
      }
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

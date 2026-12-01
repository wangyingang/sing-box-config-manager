import ipaddr from 'ipaddr.js';
import { RE2JS } from 're2js';
import type { Obj } from './types.js';

export interface TemplateBusinessDomain {
  value: string;
  match?: 'domain' | 'domain_suffix' | 'domain_regex';
}

export function isIPMatchValue(value: string): boolean {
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

export function isRuleRegex(value: string): boolean {
  try {
    RE2JS.compile(value);
    return true;
  } catch {
    return false;
  }
}

export function matchValueConditions(
  domains: readonly TemplateBusinessDomain[], destinationIPs: readonly string[],
  report: (code: string, message: string, ...field: (string | number)[]) => void,
): Obj {
  const fields: Partial<Record<NonNullable<TemplateBusinessDomain['match']>, string[]>> = {};
  for (const [index, { value, match = 'domain_suffix' }] of domains.entries()) {
    if (!value.trim()) continue;
    if (match === 'domain_regex' && !isRuleRegex(value)) {
      report('DOMAIN_REGEX_INVALID', '含有无效的 RE2 域名正则', 'domains', index, 'value');
    }
    (fields[match] ??= []).push(value);
  }
  const ips: string[] = [];
  for (const [index, value] of destinationIPs.entries()) {
    if (!value.trim()) continue;
    if (!isIPMatchValue(value)) report('DESTINATION_IP_INVALID', '目标 IP 必须是单个 IPv4、IPv6 或 CIDR', 'destinationIPs', index);
    ips.push(value);
  }
  // Native default rules OR the domain matchers and destination IP prefixes.
  return ips.length ? { ...fields, ip_cidr: ips } : fields;
}

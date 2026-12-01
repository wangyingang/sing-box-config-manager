import { findNodeAtLocation, getNodePath, type Node } from 'jsonc-parser';
import type { TemplateInspection } from './template-inspection.js';
import { nativeRuleOption, pointer, type TemplateDiagnostic, type TemplateLocation } from './template-jsonc.js';
import { TARGET_PLATFORMS, type TargetPlatform } from './target-platform.js';

const desktopProcess = ['windows', 'macos-standalone'] as const;
const android = ['android'] as const;
const appleClients = ['macos-standalone', 'macos-appstore', 'ios'] as const;
const graphicalClients = [...appleClients, ...android] as const;
const wifiPlatforms = ['windows', 'ios', 'android'] as const;
const desktopInterfaces = ['windows', 'macos-standalone', 'macos-appstore'] as const;

// Native DNS/Route rule documentation and the Apple/Android client feature tables.
const fieldPlatforms = new Map<string, readonly TargetPlatform[]>([
  ['process_name', desktopProcess], ['process_path', desktopProcess], ['process_path_regex', desktopProcess],
  ['package_name', android], ['package_name_regex', android],
  ['user', ['macos-standalone']], ['user_id', ['macos-standalone']],
  ['network_type', graphicalClients], ['network_is_expensive', graphicalClients],
  ['network_is_constrained', appleClients], ['network_interface_address', graphicalClients],
  ['interface_address', desktopInterfaces], ['default_interface_address', desktopInterfaces],
  ['source_mac_address', ['macos-standalone', 'android']], ['source_hostname', ['macos-standalone', 'android']],
  ['wifi_ssid', wifiPlatforms], ['wifi_bssid', wifiPlatforms],
]);

// Fields whose use does not impose a known platform constraint at the rule level.
const unrestrictedFields = new Set([
  'type', 'mode', 'rules', 'invert',
  'inbound', 'ip_version', 'query_type', 'query_client_subnet', 'query_dnssec', 'network', 'auth_user', 'protocol', 'client',
  'domain', 'domain_suffix', 'domain_keyword', 'domain_regex', 'source_ip_cidr', 'source_ip_is_private',
  'ip_cidr', 'ip_is_private', 'source_port', 'source_port_range', 'port', 'port_range', 'clash_mode', 'preferred_by',
  'rule_set', 'rule_set_ip_cidr_match_source', 'match_response', 'ip_accept_any',
  'response_rcode', 'response_answer', 'response_ns', 'response_extra',
  'action', 'race', 'server', 'tag', 'speculative', 'timeout', 'strategy', 'disable_cache', 'disable_optimistic_cache',
  'rewrite_ttl', 'client_subnet', 'remove_client_subnet', 'method', 'no_drop', 'rcode', 'answer', 'ns', 'extra',
  'outbound', 'override_address', 'override_port', 'network_strategy', 'fallback_delay', 'udp_disable_domain_unmapping',
  'udp_connect', 'udp_timeout', 'tls_fragment', 'tls_fragment_fallback_delay', 'tls_record_fragment', 'tls_spoof',
  'tls_spoof_method', 'sniffer', 'connect_timeout', 'disable_tcp_keep_alive', 'tcp_keep_alive', 'tcp_keep_alive_interval',
  'udp_fragment', 'domain_resolver', 'domain_strategy',
]);

export function ruleFieldPlatforms(field: string): readonly TargetPlatform[] | undefined {
  return fieldPlatforms.get(field.toLowerCase());
}

export function templatePlatformDiagnostics(
  root: Node, template: TemplateInspection, locate: (path: string, offset: number) => TemplateLocation,
  platforms: readonly TargetPlatform[] = TARGET_PLATFORMS, inactiveRules?: ReadonlySet<string>,
): TemplateDiagnostic[] {
  const diagnostics: TemplateDiagnostic[] = [];
  const restrictions = new Map(template.platformRestrictions.map(({ location, platforms }) => [location.path, platforms]));
  const applicable = platforms.filter(platform => template.platforms?.includes(platform) ?? true);
  const ecsRules = template.ecsRules;
  function applies(path: string, platform: TargetPlatform): boolean {
    return restrictions.get(path)?.includes(platform) ?? true;
  }

  function checkFields(rule: Node, active: readonly TargetPlatform[]) {
    if (rule.type !== 'object') return;
    const nestedRules = nativeRuleOption(rule, 'type')?.value === 'logical'
      ? nativeRuleOption(rule, 'rules') : undefined;
    for (const property of rule.children ?? []) {
      const [key, value] = property.children ?? [];
      if (!key || !value) continue;
      const field = String(key.value);
      const option = field.toLowerCase();
      const supported = ruleFieldPlatforms(option);
      const location = locate(pointer(getNodePath(key)), key.offset);
      if (supported) {
        for (const platform of active) {
          if (supported.includes(platform)) continue;
          diagnostics.push({ severity: 'error', code: 'TEMPLATE_RULE_PLATFORM_UNSUPPORTED', ...location, platform,
            message: `模板规则的字段 ${field} 不适用于目标平台 ${platform}` });
        }
      } else if (!unrestrictedFields.has(option)) {
        diagnostics.push({ severity: 'warning', code: 'TEMPLATE_RULE_PLATFORM_UNKNOWN', ...location,
          ...(active.length === 1 && { platform: active[0] }),
          message: `模板规则的字段 ${field} 在以下平台的适用性未知：${active.join('、')}` });
      }
      if (value === nestedRules && value.type === 'array') {
        for (const child of value.children ?? []) checkFields(child, active);
      }
    }
  }

  for (const section of ['dns', 'route'] as const) {
    for (const [index, rule] of (findNodeAtLocation(root, [section, 'rules'])?.children ?? []).entries()) {
      const path = `/${section}/rules/${index}`;
      if (inactiveRules?.has(path)) continue;
      const paired = ecsRules && (path === ecsRules.evaluate.path || path === ecsRules.respond.path);
      const active = applicable.filter(platform => applies(path, platform)
        && (!paired || (applies(ecsRules.evaluate.path, platform) && applies(ecsRules.respond.path, platform))));
      if (active.length) checkFields(rule, active);
    }
  }
  return diagnostics;
}

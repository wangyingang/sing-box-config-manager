import { object } from './json.js';
import { isTargetPlatform, type TargetPlatform } from './target-platform.js';
import { ruleFieldPlatforms } from './template-platforms.js';
import type { TemplateRuleInsertion } from './template-inspection.js';
import { pointer, type TemplateLocation } from './template-jsonc.js';
import { isRuleRegex, matchValueConditions, type TemplateBusinessDomain } from './template-match-values.js';
import type { Diagnostic, Obj } from './types.js';

export type { TemplateBusinessDomain } from './template-match-values.js';

const presetFields = ['process_name', 'process_path', 'process_path_regex', 'package_name', 'package_name_regex'] as const;
const allowedPresetFields = new Set<string>(presetFields);

export interface TemplatePlatformPreset {
  name: string;
  platforms: readonly TargetPlatform[];
  /** One native match condition set for identifying the source application. */
  conditions: Partial<Record<typeof presetFields[number], string | readonly string[]>>;
}

export interface TemplateBusiness {
  /** Caller-owned identity carried into the preview and diagnostics. */
  id: string;
  /** Defaults to enabled. */
  enabled?: boolean;
  dns?: {
    /** IDs from the public rule set catalog. */
    publicRuleSets?: readonly string[];
    /** Local tags of template or user inline rule sets. */
    ruleSets?: readonly string[];
    domains?: readonly TemplateBusinessDomain[];
    action: { type: 'route'; server?: string; removeClientSubnet?: boolean } | { type: 'reject' };
  };
  route: {
    /** IDs from the public rule set catalog. */
    publicRuleSets?: readonly string[];
    /** Local tags of template or user inline rule sets. */
    ruleSets?: readonly string[];
    domains?: readonly TemplateBusinessDomain[];
    destinationIPs?: readonly string[];
    preset?: TemplatePlatformPreset;
    action: { type: 'route'; outbound?: string } | { type: 'reject' };
  };
}

export interface TemplateBusinessRuleSource {
  kind: 'business';
  id: string;
  path: string;
  insertion?: TemplateLocation;
  preset?: string;
}

type RuleSection = 'dns' | 'route';
type BusinessRule = { conditions: Obj; action: Obj; source: TemplateBusinessRuleSource };
type BusinessDiagnostic = Diagnostic & { business: TemplateBusinessRuleSource; platform?: TargetPlatform };

export function businessRuleSource(
  id: string, index: number, section: RuleSection, insertion: TemplateRuleInsertion | null,
): TemplateBusinessRuleSource {
  return { kind: 'business', id, path: pointer(['businesses', index, section]),
    ...(insertion && { insertion: insertion.location }) };
}

function presetConditions(
  preset: TemplatePlatformPreset, platform: TargetPlatform, source: TemplateBusinessRuleSource,
  report: (diagnostic: BusinessDiagnostic) => void,
): Obj {
  const name = JSON.stringify(preset.name);
  function error(code: string, message: string, field: (string | number)[], affectedPlatform?: TargetPlatform) {
    report({ severity: 'error', code, path: source.path + pointer(['preset', ...field]), business: source,
      ...(affectedPlatform && { platform: affectedPlatform }),
      message: `业务 ${JSON.stringify(source.id)} 的预设 ${name} ${message}` });
  }
  const platforms = preset.platforms;
  const validPlatforms = Array.isArray(platforms) && platforms.length > 0 && platforms.every(isTargetPlatform);
  const applicable = validPlatforms && platforms.includes(platform);
  if (!validPlatforms) {
    error('BUSINESS_PRESET_PLATFORMS_INVALID', '需要声明至少一个有效的适用平台', ['platforms']);
  } else if (!applicable) {
    error('BUSINESS_PRESET_PLATFORM_UNSUPPORTED', `不适用于目标平台 ${platform}`, [], platform);
  }

  const conditions: Obj = {};
  if (!object(preset.conditions)) {
    error('BUSINESS_PRESET_CONDITIONS_REQUIRED', '需要至少一个应用匹配条件', ['conditions']);
    return conditions;
  }
  for (const [field, value] of Object.entries(preset.conditions)) {
    if (!allowedPresetFields.has(field)) {
      error('BUSINESS_PRESET_CONDITION_INVALID', `的字段 ${field} 不是支持的应用匹配条件`, ['conditions', field]);
      continue;
    }
    if (value === undefined) continue;
    const values = typeof value === 'string' ? [value] : value;
    if (!Array.isArray(values) || !values.length || !values.every((item): item is string => typeof item === 'string' && Boolean(item.trim()))) {
      error('BUSINESS_PRESET_CONDITION_INVALID', `的 ${field} 需要非空字符串`, ['conditions', field]);
      continue;
    }
    conditions[field] = typeof value === 'string' ? value : [...values];
    if (applicable && !ruleFieldPlatforms(field)?.includes(platform)) {
      error('BUSINESS_PRESET_FIELD_UNSUPPORTED', `的字段 ${field} 不适用于目标平台 ${platform}`, ['conditions', field], platform);
    }
    if (field.endsWith('_regex') && !values.every(isRuleRegex)) {
      error('BUSINESS_PRESET_CONDITION_INVALID', `的 ${field} 含有无效的 RE2 正则`, ['conditions', field]);
    }
  }
  if (!Object.keys(conditions).length) {
    error('BUSINESS_PRESET_CONDITIONS_REQUIRED', '需要至少一个应用匹配条件', ['conditions']);
  }
  return conditions;
}

export function expandBusinessRules(
  section: RuleSection, businesses: readonly TemplateBusiness[], insertion: TemplateRuleInsertion | null, platform: TargetPlatform,
  targets: ReadonlySet<string>, ruleSets: ReadonlyMap<string, readonly string[]>, report: (diagnostic: BusinessDiagnostic) => void,
): BusinessRule[] {
  const rules: BusinessRule[] = [];
  for (const [index, business] of businesses.entries()) {
    const policy = business[section];
    if (business.enabled === false || !policy) continue;
    const preset = section === 'route' ? business.route.preset : undefined;
    const source = { ...businessRuleSource(business.id, index, section, insertion), ...(preset && { preset: preset.name }) };
    function error(code: string, message: string, ...field: (string | number)[]) {
      report({ severity: 'error', code, path: source.path + pointer(field), business: source,
        message: `业务 ${JSON.stringify(business.id)} 的 ${section === 'dns' ? 'DNS' : 'Route'} 规则${message}` });
    }
    if (!insertion) error('BUSINESS_INSERTION_MISSING', `缺少模板插入标记 @user-${section}-rules`);
    const directConditions = matchValueConditions(policy.domains ?? [], section === 'route' ? business.route.destinationIPs ?? [] : [],
      (code, message, ...field) => error(`BUSINESS_${code}`, message, ...field));
    const alternatives: Obj[] = [];
    const tags = ruleSets.get(source.path);
    if (tags?.length) alternatives.push({ rule_set: [...tags] });
    if (Object.keys(directConditions).length) alternatives.push(directConditions);
    if (preset) {
      const match = presetConditions(preset, platform, source, report);
      if (Object.keys(match).length) alternatives.push(match);
    }
    if (!alternatives.length && !preset && !policy.publicRuleSets?.length) {
      error('BUSINESS_CONDITIONS_REQUIRED', '至少需要一个匹配条件');
    }
    const conditions: Obj = alternatives.length > 1 ? { type: 'logical', mode: 'or', rules: alternatives } : alternatives[0] ?? {};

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

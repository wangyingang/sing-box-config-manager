import { object, strings } from './json.js';
import type { TargetPlatform } from './target-platform.js';
import { inlineRuleSetTag, isInlineRuleSetType, type TemplateInlineRuleSetSlot } from './template-inspection.js';
import { pointer } from './template-jsonc.js';
import { isIPMatchValue, isRuleRegex, matchValueConditions, type TemplateBusinessDomain } from './template-match-values.js';
import type { Diagnostic, Json, Obj } from './types.js';

export interface TemplateInlineRuleSetValues {
  domains?: readonly TemplateBusinessDomain[];
  destinationIPs?: readonly string[];
}

export interface TemplateInlineRuleSetInputs {
  /** Replacement values keyed by the template's open inline rule set tag. */
  inlineRuleSetValues?: Readonly<Record<string, TemplateInlineRuleSetValues>>;
  /** Complete native inline rule set definitions with a local tag. */
  userInlineRuleSets?: readonly Obj[];
}

export interface TemplateInlineRuleSetMatch {
  domainOnly: boolean;
  unsupportedPlatform?: TargetPlatform;
}

type Report = (diagnostic: Diagnostic) => void;
type Path = (string | number)[];

function fillInlineRuleSets(
  config: Obj, slots: ReadonlyMap<string, TemplateInlineRuleSetSlot>,
  values: NonNullable<TemplateInlineRuleSetInputs['inlineRuleSetValues']>, report: Report,
) {
  const ruleSets = object(config.route) && Array.isArray(config.route.rule_set) ? config.route.rule_set : [];
  for (const [tag, { domains = [], destinationIPs = [] }] of Object.entries(values)) {
    const hasDomains = domains.some(({ value }) => value.trim());
    const hasIPs = destinationIPs.some(value => value.trim());
    if (!hasDomains && !hasIPs) continue;
    function error(code: string, message: string, ...field: (string | number)[]) {
      report({ severity: 'error', code: `INLINE_RULE_SET_${code}`, path: pointer(['inlineRuleSetValues', tag, ...field]),
        message: `内联规则集 ${JSON.stringify(tag)}：${message}` });
    }
    const slot = slots.get(tag);
    if (!slot) {
      error('VALUES_UNAVAILABLE', '当前模板没有开放此 tag，请移动或删除原有填写内容');
      continue;
    }
    const { usage, setIndex, ruleIndex } = slot;
    if (usage === 'domain' && hasIPs) error('VALUE_KIND', '该占位只接受域名', 'destinationIPs');
    if (usage === 'ip' && hasDomains) error('VALUE_KIND', '该占位只接受目标 IP 或 CIDR', 'domains');
    const conditions = matchValueConditions(usage === 'domain' ? domains : [], usage === 'ip' ? destinationIPs : [],
      error);
    if (!Object.keys(conditions).length) continue;
    const definition = ruleSets[setIndex];
    if (object(definition) && Array.isArray(definition.rules)) definition.rules[ruleIndex] = conditions;
  }
}

function appendInlineRuleSets(config: Obj, definitions: readonly Obj[], report: Report) {
  if (!definitions.length) return;
  const route = config.route === undefined ? {} : config.route;
  if (!object(route) || (route.rule_set !== undefined && !Array.isArray(route.rule_set))) {
    report({ severity: 'error', code: 'TEMPLATE_RULE_SETS_INVALID', path: '/route/rule_set',
      message: '追加内联规则集需要有效的 route 对象和 rule_set 数组' });
    return;
  }
  const additions: Obj[] = [];
  for (const [index, definition] of definitions.entries()) {
    const path = ['userInlineRuleSets', index];
    if (!object(definition) || !isInlineRuleSetType(definition.type) || !Array.isArray(definition.rules)) {
      report({ severity: 'error', code: 'USER_INLINE_RULE_SET_INVALID', path: pointer(path),
        message: '用户规则集必须是含 rules 数组的原生内联规则集' });
      continue;
    }
    if (!inlineRuleSetTag(definition.tag)) {
      report({ severity: 'error', code: 'INLINE_RULE_SET_TAG_INVALID', path: pointer([...path, 'tag']),
        message: '用户内联规则集必须恰好有一个非空的本地 tag' });
      continue;
    }
    validateNativeMatchers(definition.rules, [...path, 'rules'], report);
    additions.push(definition);
  }
  if (additions.length) {
    route.rule_set = [...(route.rule_set ?? []), ...structuredClone(additions)];
    config.route = route;
  }
}

const nativeMatcherChecks = [
  {
    fields: ['domain_regex', 'process_path_regex', 'package_name_regex'],
    accepts: isRuleRegex, code: 'USER_INLINE_RULE_SET_REGEX_INVALID', message: '用户内联规则集含有无效的 RE2 正则',
  },
  {
    fields: ['ip_cidr', 'source_ip_cidr'],
    accepts: isIPMatchValue, code: 'USER_INLINE_RULE_SET_IP_INVALID', message: '用户内联规则集的 IP 匹配项必须是 IPv4、IPv6 或 CIDR',
  },
];

function validateNativeMatchers(rules: Json[], path: Path, report: Report) {
  for (const [ruleIndex, rule] of rules.entries()) {
    if (!object(rule)) continue;
    const rulePath = [...path, ruleIndex];
    if (rule.type === 'logical') {
      if (Array.isArray(rule.rules)) validateNativeMatchers(rule.rules, [...rulePath, 'rules'], report);
      continue;
    }
    for (const { fields, accepts, code, message } of nativeMatcherChecks) {
      for (const field of fields) {
        const raw = rule[field];
        const isList = Array.isArray(raw);
        const values = isList ? raw : [raw];
        for (const [index, value] of values.entries()) {
          // The target Schema validates the shape. Check the meaning of the strings here.
          if (typeof value !== 'string' || accepts(value)) continue;
          const location = [...rulePath, field, ...(isList ? [index] : [])];
          report({ severity: 'error', code, path: pointer(location), message });
        }
      }
    }
  }
}

const domainMatchers = new Set(['domain', 'domain_suffix', 'domain_keyword', 'domain_regex']);

function isDomainOnly(rule: Json): boolean {
  if (!object(rule)) return false;
  if (rule.type === 'logical') {
    return Object.keys(rule).every(key => ['type', 'mode', 'rules', 'invert'].includes(key))
      && Array.isArray(rule.rules) && rule.rules.length > 0 && rule.rules.every(isDomainOnly);
  }
  // Empty CIDR lists do not add a native IP match condition.
  return Object.entries(rule).every(([key, value]) => key === 'type' || key === 'invert' || domainMatchers.has(key)
    || ((key === 'ip_cidr' || key === 'source_ip_cidr') && Array.isArray(value) && !value.length))
    && [...domainMatchers].some(key => strings(rule[key]).some(value => value.trim()));
}

export function expandInlineRuleSets(
  config: Obj, slots: ReadonlyMap<string, TemplateInlineRuleSetSlot>,
  { platform, inactiveRules }: { platform: TargetPlatform; inactiveRules: ReadonlySet<string> },
  { inlineRuleSetValues = {}, userInlineRuleSets = [] }: TemplateInlineRuleSetInputs, report: Report,
) {
  fillInlineRuleSets(config, slots, inlineRuleSetValues, report);
  appendInlineRuleSets(config, userInlineRuleSets, report);
  const ruleSets = object(config.route) && Array.isArray(config.route.rule_set) ? config.route.rule_set : [];
  const definitions: Obj[] = [];
  const byTag = new Map<string, TemplateInlineRuleSetMatch>();
  for (const [index, definition] of ruleSets.entries()) {
    if (!object(definition) || !isInlineRuleSetType(definition.type)) continue;
    definitions.push(definition);
    const { tag, rules } = definition;
    const domainOnly = Array.isArray(rules) && rules.length > 0 && rules.every(isDomainOnly);
    const unsupportedPlatform = inactiveRules.has(pointer(['route', 'rule_set', index])) ? platform : undefined;
    for (const name of strings(tag)) byTag.set(name, { domainOnly, unsupportedPlatform });
  }
  return { definitions, byTag };
}

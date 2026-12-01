import { object, strings } from './json.js';
import type { TemplateInlineRuleSetSlot } from './template-inspection.js';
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

export function isInlineRuleSetType(type: unknown): boolean {
  return type === undefined || type === '' || type === 'inline';
}

export function inlineRuleSetTag(value: unknown): string | undefined {
  const tag = Array.isArray(value) && value.length === 1 ? value[0] : value;
  if (typeof tag === 'string' && tag.trim()) return tag;
}

export type UserInlineRuleSet = { definition: Obj; userInlineIndex: number };

type Report = (diagnostic: Diagnostic) => void;
type Path = (string | number)[];

function fillInlineRuleSets(
  config: Obj, slots: ReadonlyMap<string, readonly TemplateInlineRuleSetSlot[]>,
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
    const placements = slots.get(tag);
    if (!placements) {
      error('VALUES_UNAVAILABLE', '当前模板没有开放此 tag，请移动或删除原有填写内容');
      continue;
    }
    // Identical declarations must remain identical after filling, so apply values before resolver deduplication.
    for (const usage of new Set(placements.map(slot => slot.usage))) {
      if (usage === 'domain' && hasIPs) error('VALUE_KIND', '该占位只接受域名', 'destinationIPs');
      if (usage === 'ip' && hasDomains) error('VALUE_KIND', '该占位只接受目标 IP 或 CIDR', 'domains');
      const conditions = matchValueConditions(usage === 'domain' ? domains : [], usage === 'ip' ? destinationIPs : [], error);
      if (!Object.keys(conditions).length) continue;
      for (const slot of placements) {
        if (slot.usage !== usage) continue;
        const definition = ruleSets[slot.setIndex];
        if (object(definition) && Array.isArray(definition.rules)) definition.rules[slot.ruleIndex] = conditions;
      }
    }
  }
}

function validatedUserInlineRuleSets(definitions: readonly Obj[], report: Report): UserInlineRuleSet[] {
  const additions: UserInlineRuleSet[] = [];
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
    additions.push({ definition: structuredClone(definition), userInlineIndex: index });
  }
  return additions;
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

export function isDomainOnlyInlineRuleSet(rules: Json | undefined): boolean {
  return Array.isArray(rules) && rules.length > 0 && rules.every(isDomainOnly);
}

export function prepareInlineRuleSets(
  config: Obj, slots: ReadonlyMap<string, readonly TemplateInlineRuleSetSlot[]>,
  { inlineRuleSetValues = {}, userInlineRuleSets = [] }: TemplateInlineRuleSetInputs, report: Report,
): UserInlineRuleSet[] {
  fillInlineRuleSets(config, slots, inlineRuleSetValues, report);
  return validatedUserInlineRuleSets(userInlineRuleSets, report);
}

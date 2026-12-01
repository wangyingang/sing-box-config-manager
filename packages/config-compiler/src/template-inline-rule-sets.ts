import { object, objects, strings } from './json.js';
import type { TemplateInlineRuleSet } from './template-inspection.js';
import { pointer } from './template-jsonc.js';
import { matchValueConditions, type TemplateBusinessDomain } from './template-match-values.js';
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

type Report = (diagnostic: Diagnostic) => void;

function isInlineRuleSet(definition: Obj): boolean {
  return definition.type === undefined || definition.type === '' || definition.type === 'inline';
}

function fillInlineRuleSets(
  config: Obj, markers: readonly TemplateInlineRuleSet[],
  values: NonNullable<TemplateInlineRuleSetInputs['inlineRuleSetValues']>, report: Report,
) {
  const ruleSets = object(config.route) && Array.isArray(config.route.rule_set) ? config.route.rule_set : [];
  const open = new Map(markers.map(marker => [marker.tag, marker]));
  for (const [tag, { domains = [], destinationIPs = [] }] of Object.entries(values)) {
    const hasDomains = domains.some(({ value }) => value.trim());
    const hasIPs = destinationIPs.some(value => value.trim());
    if (!hasDomains && !hasIPs) continue;
    function error(code: string, message: string, ...field: (string | number)[]) {
      report({ severity: 'error', code: `INLINE_RULE_SET_${code}`, path: pointer(['inlineRuleSetValues', tag, ...field]),
        message: `内联规则集 ${JSON.stringify(tag)}：${message}` });
    }
    const marker = open.get(tag);
    if (!marker) {
      error('VALUES_UNAVAILABLE', '当前模板没有开放此 tag，请移动或删除原有填写内容');
      continue;
    }
    const { usage, location } = marker;
    if (usage === 'domain' && hasIPs) error('VALUE_KIND', '该占位只接受域名', 'destinationIPs');
    if (usage === 'ip' && hasDomains) error('VALUE_KIND', '该占位只接受目标 IP 或 CIDR', 'domains');
    const conditions = matchValueConditions(usage === 'domain' ? domains : [], usage === 'ip' ? destinationIPs : [],
      error);
    if (!Object.keys(conditions).length) continue;
    // Inspection has already verified the marker points to a rule in the original array.
    const [, , , setIndex, , ruleIndex] = location.path.split('/');
    const definition = ruleSets[Number(setIndex)];
    if (object(definition) && Array.isArray(definition.rules)) definition.rules[Number(ruleIndex)] = conditions;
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
    const path = pointer(['userInlineRuleSets', index]);
    if (!object(definition) || !isInlineRuleSet(definition) || !Array.isArray(definition.rules)) {
      report({ severity: 'error', code: 'USER_INLINE_RULE_SET_INVALID', path,
        message: '用户规则集必须是含 rules 数组的原生内联规则集' });
      continue;
    }
    if (typeof definition.tag !== 'string' || !definition.tag.trim()) {
      report({ severity: 'error', code: 'TAG_REQUIRED', path: `${path}/tag`, message: '用户内联规则集必须有非空的本地 tag' });
      continue;
    }
    additions.push(definition);
  }
  if (additions.length) {
    route.rule_set = [...(route.rule_set ?? []), ...structuredClone(additions)];
    config.route = route;
  }
}

const domainMatchers = new Set(['domain', 'domain_suffix', 'domain_keyword', 'domain_regex']);

function isDomainOnly(rule: Json): boolean {
  if (!object(rule)) return false;
  if (rule.type === 'logical') {
    return Object.keys(rule).every(key => ['type', 'mode', 'rules', 'invert'].includes(key))
      && Array.isArray(rule.rules) && rule.rules.length > 0 && rule.rules.every(isDomainOnly);
  }
  return Object.keys(rule).every(key => key === 'type' || key === 'invert' || domainMatchers.has(key))
    && [...domainMatchers].some(key => strings(rule[key]).some(value => value.trim()));
}

export function expandInlineRuleSets(
  config: Obj, markers: readonly TemplateInlineRuleSet[],
  { inlineRuleSetValues = {}, userInlineRuleSets = [] }: TemplateInlineRuleSetInputs, report: Report,
) {
  fillInlineRuleSets(config, markers, inlineRuleSetValues, report);
  appendInlineRuleSets(config, userInlineRuleSets, report);
  const definitions = objects(object(config.route) ? config.route.rule_set : undefined).filter(isInlineRuleSet);
  const domainOnlyByTag = new Map<string, boolean>();
  for (const { tag, rules } of definitions) {
    const domainOnly = Array.isArray(rules) && rules.length > 0 && rules.every(isDomainOnly);
    for (const name of strings(tag)) domainOnlyByTag.set(name, domainOnly);
  }
  return { definitions, domainOnlyByTag };
}

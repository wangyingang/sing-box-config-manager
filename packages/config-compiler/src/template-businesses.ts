import type { TemplateRuleInsertion } from './template-inspection.js';
import type { TemplateInlineRuleSetMatch } from './template-inline-rule-sets.js';
import { pointer, type TemplateLocation } from './template-jsonc.js';
import { matchValueConditions, type TemplateBusinessDomain } from './template-match-values.js';
import type { Diagnostic, Obj } from './types.js';

export type { TemplateBusinessDomain } from './template-match-values.js';

export interface TemplateBusiness {
  /** Caller-owned identity carried into the preview and diagnostics. */
  id: string;
  /** Defaults to enabled. */
  enabled?: boolean;
  dns?: {
    domains?: readonly TemplateBusinessDomain[];
    ruleSets?: readonly string[];
    action: { type: 'route'; server?: string; removeClientSubnet?: boolean } | { type: 'reject' };
  };
  route: {
    domains?: readonly TemplateBusinessDomain[];
    destinationIPs?: readonly string[];
    ruleSets?: readonly string[];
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

export function expandBusinessRules(
  section: RuleSection, businesses: readonly TemplateBusiness[], insertion: TemplateRuleInsertion | null,
  targets: ReadonlySet<string>, inlineRuleSets: ReadonlyMap<string, TemplateInlineRuleSetMatch>,
  report: (diagnostic: BusinessDiagnostic) => void,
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
    const values = matchValueConditions(policy.domains ?? [], section === 'route' ? business.route.destinationIPs ?? [] : [],
      (code, message, ...field) => error(`BUSINESS_${code}`, message, ...field));
    const ruleSets: string[] = [];
    for (const [index, tag] of (policy.ruleSets ?? []).entries()) {
      if (!tag.trim()) continue;
      ruleSets.push(tag);
      const ruleSet = inlineRuleSets.get(tag);
      if (!ruleSet) {
        error('BUSINESS_RULE_SET_MISSING', `找不到内联规则集 ${JSON.stringify(tag)}`, 'ruleSets', index);
      } else if (ruleSet.unsupportedPlatform) {
        error('BUSINESS_RULE_SET_PLATFORM_UNSUPPORTED',
          `引用的内联规则集 ${JSON.stringify(tag)} 不适用于目标平台 ${ruleSet.unsupportedPlatform}`, 'ruleSets', index);
      } else if (section === 'dns' && !ruleSet.domainOnly) {
        error('BUSINESS_DNS_RULE_SET_NOT_DOMAIN', `引用的内联规则集 ${JSON.stringify(tag)} 必须只匹配域名`, 'ruleSets', index);
      }
    }
    let conditions: Obj = values;
    if (ruleSets.length) {
      const references = { rule_set: ruleSets };
      conditions = Object.keys(values).length ? { type: 'logical', mode: 'or', rules: [values, references] } : references;
    }
    if (!Object.keys(conditions).length) error('BUSINESS_CONDITIONS_REQUIRED', '至少需要一个匹配条件');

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

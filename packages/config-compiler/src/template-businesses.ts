import type { TemplateRuleInsertion } from './template-inspection.js';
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
    const directConditions = matchValueConditions(policy.domains ?? [], section === 'route' ? business.route.destinationIPs ?? [] : [],
      (code, message, ...field) => error(`BUSINESS_${code}`, message, ...field));
    const tags = ruleSets.get(source.path);
    const hasDirectConditions = Object.keys(directConditions).length > 0;
    const conditions: Obj = tags?.length
      ? hasDirectConditions ? { type: 'logical', mode: 'or', rules: [{ rule_set: [...tags] }, directConditions] }
        : { rule_set: [...tags] }
      : directConditions;
    if (!hasDirectConditions && !tags?.length && !policy.publicRuleSets?.length) error('BUSINESS_CONDITIONS_REQUIRED', '至少需要一个匹配条件');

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

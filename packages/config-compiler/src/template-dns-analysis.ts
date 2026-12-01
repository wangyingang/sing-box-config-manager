import { canonical, object, objects } from './json.js';
import type { TemplateBusinessRuleSource } from './template-businesses.js';
import type { TemplateExpansionDiagnostic, TemplateRulePreview } from './template-expansion.js';
import type { Json, Obj } from './types.js';

/** Zero-based indexes refer to the final DNS order in the report's rules array. */
export interface TemplateDnsQuery {
  rule: number;
  server: string;
  tag: string | null;
}

export type TemplateDnsPredicate =
  | { kind: 'native'; conditions: Obj; response?: TemplateDnsQuery }
  | { kind: 'logical'; mode: 'and' | 'or'; invert: boolean; rules: readonly TemplateDnsPredicate[] };

export type TemplateDnsStep =
  | { kind: 'match'; rule: number; predicate: TemplateDnsPredicate; matched: boolean }
  | { kind: 'evaluate'; query: TemplateDnsQuery; available: boolean };

type DnsTerminalRule = { rule: number; skipsFrom: number };

export type TemplateDnsOutcome =
  | ({ kind: 'respond'; query: TemplateDnsQuery } & DnsTerminalRule)
  | ({ kind: 'missing-response'; tag: string | null } & DnsTerminalRule)
  | ({ kind: 'route'; server: string } & DnsTerminalRule)
  | ({ kind: 'predefined'; rcode: Json } & DnsTerminalRule)
  | ({ kind: 'reject'; method: Json } & DnsTerminalRule)
  | { kind: 'invalid-rule'; rule: number; diagnostics: readonly TemplateExpansionDiagnostic[] }
  | { kind: 'unsupported'; rule: number; action: Json; option?: 'race' | 'speculative' }
  | { kind: 'default'; server: string | null };

export interface TemplateDnsBranch {
  steps: readonly TemplateDnsStep[];
  outcome: TemplateDnsOutcome;
}

export interface TemplateDnsCoverage {
  kind: 'full' | 'partial';
  business: TemplateBusinessRuleSource;
  /** Zero-based indexes of preceding terminal rules in the report's rules array. */
  by: readonly number[];
  server: string | null;
  message: string;
}

export type TemplateDnsAnalysis =
  | { status: 'unavailable'; diagnostics: readonly TemplateExpansionDiagnostic[] }
  | { status: 'analyzed'; rules: readonly TemplateRulePreview[]; coverage: readonly TemplateDnsCoverage[];
      branches(): IterableIterator<TemplateDnsBranch> };

type DnsRule = TemplateRulePreview & {
  errors: readonly TemplateExpansionDiagnostic[];
  exactDomains?: readonly string[];
  unconditional: boolean;
  option?: 'race' | 'speculative';
};
type Responses = ReadonlyMap<string | null, TemplateDnsQuery>;
type Trace = { previous?: Trace } & (
  | { step: Extract<TemplateDnsStep, { kind: 'match' }>; factors: readonly string[]; exactDomains?: readonly string[] }
  | { step: Extract<TemplateDnsStep, { kind: 'evaluate' }>; factors?: never; exactDomains?: never }
);
type Walk = { rule: number; responses: Responses; trace?: Trace };

const listConditions = new Set(['domain', 'domain_suffix', 'domain_keyword', 'domain_regex', 'query_type',
  'response_rcode', 'rule_set']);
const enabledOnlyConditions = new Set([
  'query_dnssec', 'source_ip_is_private', 'ip_is_private', 'ip_accept_any', 'network_is_expensive', 'network_is_constrained',
]);

function isEnabledCondition([key, value]: [string, Json]): boolean {
  return value !== false || !enabledOnlyConditions.has(key);
}

function responseTag(value: Json | undefined): string | null {
  return typeof value === 'string' && value ? value : null;
}

function match(conditions: Obj, responses: Responses): boolean | TemplateDnsPredicate {
  const { type, mode, rules, match_response: matchResponse, invert, ...fields } = conditions;
  const inverted = invert === true;
  if (type === 'logical' && (mode === 'and' || mode === 'or') && Array.isArray(rules) && rules.every(object)) {
    const predicates: TemplateDnsPredicate[] = [];
    for (const child of rules) {
      const result = match(child, responses);
      if (typeof result !== 'boolean') predicates.push(result);
      else if (result === (mode === 'or')) return result !== inverted;
    }
    return predicates.length
      ? { kind: 'logical', mode, invert: inverted, rules: predicates }
      : (mode === 'and') !== inverted;
  }

  const response = responses.get(responseTag(matchResponse));
  const needsResponse = matchResponse === true || responseTag(matchResponse) !== null;
  if (needsResponse && !response) return inverted;
  const native = type === undefined || type === '' || type === 'default'
    ? Object.fromEntries(Object.entries(fields).filter(isEnabledCondition))
    : conditions;
  if (!Object.keys(native).length) return !inverted;
  return {
    kind: 'native', conditions: { ...native, ...(inverted && { invert: true }) },
    ...(needsResponse && response && { response }),
  };
}

function predicateFactors(predicate: TemplateDnsPredicate): readonly string[] {
  if (predicate.kind !== 'native') return [canonical(predicate)];
  const conditions = Object.fromEntries(Object.entries(predicate.conditions).map(([key, value]) => [
    key, listConditions.has(key) && !Array.isArray(value) ? [value] : value,
  ]));
  const { query_type: queryType, ...rest } = conditions;
  if (queryType === undefined || conditions.invert === true) return [canonical({ ...predicate, conditions })];
  // Query type is a separate AND condition on the same request, even when examining a saved response.
  // The ECS A gate may use either the mnemonic or its DNS type code.
  const types = Array.isArray(queryType) ? queryType.map(value => value === 'A' ? 1 : value) : queryType;
  const factors = [canonical({ kind: 'query-type', types })];
  if (Object.keys(rest).length) factors.push(canonical({ ...predicate, conditions: rest }));
  return factors;
}

function knownMatch(factors: readonly string[], domains: readonly string[] | undefined, trace?: Trace): boolean | undefined {
  const remaining = domains && new Set(domains);
  // If P implies Q, a previous miss on Q rules out P and a previous hit on P proves Q.
  for (let prior = trace; prior; prior = prior.previous) {
    if (!prior.factors) continue;
    if (prior.step.matched && factors.every(factor => prior.factors.includes(factor))) return true;
    if (!prior.step.matched && prior.factors.every(factor => factors.includes(factor))) return false;
    if (remaining && !prior.step.matched && prior.exactDomains) {
      for (const domain of prior.exactDomains) remaining.delete(domain);
      if (!remaining.size) return false;
    }
  }
}

function ruleErrors(rule: TemplateRulePreview, index: number, diagnostics: readonly TemplateExpansionDiagnostic[]) {
  const source = rule.source;
  const finalPath = `/dns/rules/${index}`;
  return diagnostics.filter(diagnostic => {
    if (diagnostic.severity !== 'error') return false;
    const path = diagnostic.code === 'SCHEMA_INVALID' ? finalPath
      : source.kind === 'business' ? source.path : source.location.path;
    return diagnostic.path === path || diagnostic.path.startsWith(`${path}/`);
  });
}

function domainMatch(conditions: Obj): true | readonly string[] | undefined {
  const { type, invert, domain, match_response: matchResponse, ...other } = conditions;
  if ((type !== undefined && type !== '' && type !== 'default') || (invert !== undefined && invert !== false)
    || (matchResponse !== undefined && matchResponse !== false) || Object.entries(other).some(isEnabledCondition)) return;
  if (domain === undefined) return true;
  if (typeof domain === 'string' && domain) return [domain];
  if (Array.isArray(domain) && domain.length && domain.every((value): value is string => typeof value === 'string' && value !== '')) {
    return domain;
  }
}

function describeCoverage(rules: readonly DnsRule[], servers: readonly Obj[]): TemplateDnsCoverage[] {
  const coverage: TemplateDnsCoverage[] = [];
  const blocked = new Map<string, number>();
  const noResponses: Responses = new Map();
  let unconditionalBlocker: number | undefined;
  // FakeIP routes may be skipped for internal resolution.
  const terminalServers = new Set(servers.filter(server => typeof server.type === 'string' && server.type !== 'fakeip')
    .map(server => server.tag));
  for (const [index, rule] of rules.entries()) {
    const { exactDomains, unconditional, source, errors } = rule;
    if (errors.length || (!exactDomains && !unconditional)) continue;
    const outcome = finishRule(index, rule, noResponses);
    if (source.kind === 'business' && exactDomains) {
      const blockers = exactDomains.map(domain => blocked.get(domain) ?? unconditionalBlocker);
      const by = [...new Set(blockers.flatMap(rule => rule === undefined ? [] : [rule]))].sort((a, b) => a - b);
      if (by.length) {
        const kind = blockers.includes(undefined) ? 'partial' : 'full';
        const server = outcome.kind === 'route' ? outcome.server : null;
        const business = `业务 ${JSON.stringify(source.id)} 的 DNS 匹配条件`;
        const message = kind === 'full'
          ? `${business}已被前序规则完全覆盖${server ? `，无法由该业务选中 DNS 服务器 ${JSON.stringify(server)}` : ''}`
          : `${business}只有部分可证明被前序规则覆盖，可在分支中查看其余域名的去向`;
        coverage.push({ kind, business: source, by, server, message });
      }
    }
    // An unguarded respond ends the query whether or not there is a saved response.
    const terminal = outcome.kind === 'reject' || outcome.kind === 'predefined' || outcome.kind === 'missing-response'
      || (outcome.kind === 'route' && terminalServers.has(outcome.server));
    if (terminal && unconditionalBlocker === undefined) {
      if (unconditional) unconditionalBlocker = index;
      for (const domain of exactDomains ?? []) if (!blocked.has(domain)) blocked.set(domain, index);
    }
  }
  return coverage;
}

function finishRule(rule: number, entry: DnsRule, responses: Responses): TemplateDnsOutcome {
  const { action = null, server, method, rcode } = entry.action;
  const { option } = entry;
  if (option) return { kind: 'unsupported', rule, action, option };
  const terminal = { rule, skipsFrom: rule + 1 };
  switch (action) {
    case 'respond': {
      const tag = entry.conditions.type === 'logical' ? null : responseTag(entry.conditions.match_response);
      const query = responses.get(tag);
      return query ? { kind: 'respond', query, ...terminal } : { kind: 'missing-response', tag, ...terminal };
    }
    case 'route':
      if (typeof server === 'string' && server) return { kind: 'route', server, ...terminal };
      break;
    case 'predefined':
      return { kind: 'predefined', rcode: rcode ?? 'NOERROR', ...terminal };
    case 'reject':
      return { kind: 'reject', method: method || 'default', ...terminal };
  }
  return { kind: 'unsupported', rule, action };
}

export function analyzeTemplateDns(
  dns: Json | undefined, rules: readonly TemplateRulePreview[], diagnostics: readonly TemplateExpansionDiagnostic[],
): TemplateDnsAnalysis {
  const servers = objects(object(dns) ? dns.servers : undefined);
  const final = object(dns) ? dns.final || servers[0]?.tag : undefined;
  const entries = rules.map((rule, index): DnsRule => {
    const { race, speculative } = rule.action;
    const match = domainMatch(rule.conditions);
    return { ...rule, errors: ruleErrors(rule, index, diagnostics), exactDomains: match === true ? undefined : match,
      unconditional: match === true, option: race === true ? 'race' : speculative === true ? 'speculative' : undefined };
  });
  return {
    status: 'analyzed', rules: structuredClone(rules), coverage: structuredClone(describeCoverage(entries, servers)),
    branches: () => walkDnsRules(entries, responseTag(final)),
  };
}

function* walkDnsRules(entries: readonly DnsRule[], defaultServer: string | null): IterableIterator<TemplateDnsBranch> {
  const pending: Walk[] = [{ rule: 0, responses: new Map() }];

  function branch(outcome: TemplateDnsOutcome, trace?: Trace): TemplateDnsBranch {
    const steps: TemplateDnsStep[] = [];
    for (let entry = trace; entry; entry = entry.previous) steps.push(entry.step);
    return structuredClone({ steps: steps.reverse(), outcome });
  }

  // Use a stack so long rule lists do not consume the JS call stack. Trace prefixes are shared.
  while (pending.length) {
    const walk = pending.pop()!;
    const { rule, responses } = walk;
    let { trace } = walk;
    const entry = entries[rule];
    if (!entry) {
      yield branch({ kind: 'default', server: defaultServer }, trace);
      continue;
    }

    const next = { rule: rule + 1, responses };
    const predicate = match(entry.conditions, responses);
    const factors = typeof predicate === 'boolean' ? undefined : predicateFactors(predicate);
    const matches = factors ? knownMatch(factors, entry.exactDomains, trace) : predicate;
    if (matches === false) {
      pending.push({ ...next, trace });
      continue;
    }
    if (matches === undefined && factors && typeof predicate !== 'boolean') {
      pending.push({ ...next, trace: { previous: trace, factors, exactDomains: entry.exactDomains,
        step: { kind: 'match', rule, predicate, matched: false } } });
      trace = { previous: trace, factors, step: { kind: 'match', rule, predicate, matched: true } };
    }
    if (entry.errors.length) {
      yield branch({ kind: 'invalid-rule', rule, diagnostics: entry.errors }, trace);
      continue;
    }

    const { action, server, tag } = entry.action;
    const { option } = entry;
    if (action === 'evaluate' && !option && typeof server === 'string' && server) {
      const key = responseTag(tag);
      const query = { rule, server, tag: key };
      const unavailable = new Map(responses);
      unavailable.delete(key);
      const available = new Map(responses);
      available.set(key, query);
      pending.push(
        { ...next, responses: unavailable, trace: { previous: trace, step: { kind: 'evaluate', query, available: false } } },
        { ...next, responses: available, trace: { previous: trace, step: { kind: 'evaluate', query, available: true } } },
      );
      continue;
    }
    if (action === 'route-options' && !option) {
      pending.push({ ...next, trace });
      continue;
    }
    yield branch(finishRule(rule, entry, responses), trace);
  }
}

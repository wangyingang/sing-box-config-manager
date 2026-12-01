import { canonical, object, objects } from './json.js';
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

export type TemplateDnsAnalysis =
  | { status: 'unavailable'; diagnostics: readonly TemplateExpansionDiagnostic[] }
  | { status: 'analyzed'; rules: readonly TemplateRulePreview[]; branches(): IterableIterator<TemplateDnsBranch> };

type Responses = ReadonlyMap<string | null, TemplateDnsQuery>;
type Trace = { previous?: Trace } & (
  | { step: Extract<TemplateDnsStep, { kind: 'match' }>; factors: readonly string[] }
  | { step: Extract<TemplateDnsStep, { kind: 'evaluate' }>; factors?: never }
);
type Walk = { rule: number; responses: Responses; trace?: Trace };

const listConditions = new Set(['domain', 'domain_suffix', 'domain_keyword', 'domain_regex', 'query_type',
  'response_rcode', 'rule_set']);
const enabledOnlyConditions = new Set([
  'query_dnssec', 'source_ip_is_private', 'ip_is_private', 'ip_accept_any', 'network_is_expensive', 'network_is_constrained',
]);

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
    ? Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== false || !enabledOnlyConditions.has(key)))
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

function knownMatch(factors: readonly string[], trace?: Trace): boolean | undefined {
  // If P implies Q, a previous miss on Q rules out P and a previous hit on P proves Q.
  for (let prior = trace; prior; prior = prior.previous) {
    if (!prior.factors) continue;
    if (prior.step.matched && factors.every(factor => prior.factors.includes(factor))) return true;
    if (!prior.step.matched && prior.factors.every(factor => factors.includes(factor))) return false;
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

function finishRule(
  rule: number, { action, option, server, method, rcode, tag }: {
    action: Json; option?: 'race' | 'speculative'; server?: Json; method?: Json; rcode?: Json; tag: string | null;
  },
  responses: Responses,
): TemplateDnsOutcome {
  if (option) return { kind: 'unsupported', rule, action, option };
  const terminal = { rule, skipsFrom: rule + 1 };
  switch (action) {
    case 'respond': {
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
  const final = object(dns) ? dns.final || objects(dns.servers)[0]?.tag : undefined;
  return {
    status: 'analyzed', rules: structuredClone(rules),
    branches: () => walkDnsRules(rules, diagnostics, responseTag(final)),
  };
}

function* walkDnsRules(
  rules: readonly TemplateRulePreview[], diagnostics: readonly TemplateExpansionDiagnostic[], defaultServer: string | null,
): IterableIterator<TemplateDnsBranch> {
  const entries = rules.map((rule, index) => ({ ...rule, errors: ruleErrors(rule, index, diagnostics) }));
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
    const matches = factors ? knownMatch(factors, trace) : predicate;
    if (matches === false) {
      pending.push({ ...next, trace });
      continue;
    }
    if (matches === undefined && factors && typeof predicate !== 'boolean') {
      pending.push({ ...next, trace: { previous: trace, factors, step: { kind: 'match', rule, predicate, matched: false } } });
      trace = { previous: trace, factors, step: { kind: 'match', rule, predicate, matched: true } };
    }
    if (entry.errors.length) {
      yield branch({ kind: 'invalid-rule', rule, diagnostics: entry.errors }, trace);
      continue;
    }

    const { action = null, server, tag, race, speculative, method, rcode } = entry.action;
    const option = race === true ? 'race' : speculative === true ? 'speculative' : undefined;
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
    const referencedTag = entry.conditions.type === 'logical' ? null : responseTag(entry.conditions.match_response);
    yield branch(finishRule(rule, { action, option, server, method, rcode, tag: referencedTag }, responses), trace);
  }
}

import { canonical, object, objects, strings } from './json.js';
import type { TemplateExpansionDiagnostic, TemplateRulePreview } from './template-expansion.js';
import { referencedRuleSetTags, ruleSetConflictDiagnostics, type RuleSetConflicts } from './template-rule-sets.js';
import type { Json, Obj } from './types.js';

/** Zero-based indexes refer to the final DNS order in the report's rules array. */
export interface TemplateDnsQuery {
  rule: number;
  server: string;
  tag: string | null;
}

export type TemplateDnsPredicate =
  | { kind: 'native'; conditions: Obj; response?: TemplateDnsQuery;
      /** The drafted match includes a public rule set absent from the catalog. */
      unresolvedRuleSets?: true }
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
// Each alternative is a conjunction of factors. The predicate matches if any alternative matches.
type Alternatives = readonly (readonly string[])[];
type Trace = { previous?: Trace } & (
  | { step: Extract<TemplateDnsStep, { kind: 'match' }>; alternatives: Alternatives }
  | { step: Extract<TemplateDnsStep, { kind: 'evaluate' }>; alternatives?: never }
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

function predicateFactors(
  predicate: TemplateDnsPredicate, rule: number, conflicts: RuleSetConflicts,
): readonly string[] {
  if (predicate.kind === 'logical') {
    const { mode, invert, rules } = predicate;
    const children = rules.map(child => predicateFactors(child, rule, conflicts));
    if (mode === 'and' && !invert) return children.flat();
    return [canonical({ kind: 'logical', mode, invert, children })];
  }
  const conditions = Object.fromEntries(Object.entries(predicate.conditions).map(([key, value]) => [
    key, listConditions.has(key) && !Array.isArray(value) ? [value] : value,
  ]));
  // Scope unresolved rule-set matches to this rule. A tag collision cannot establish match equivalence.
  const ambiguous = predicate.unresolvedRuleSets || strings(conditions.rule_set).some(tag => conflicts.has(tag));
  const nativeFactor = (fields: Obj) => canonical({ ...predicate, conditions: fields, ...(ambiguous && { rule }) });
  const { query_type: queryType, ...rest } = conditions;
  if (queryType === undefined || conditions.invert === true) return [nativeFactor(conditions)];
  // Query type is a separate AND condition on the same request, even when examining a saved response.
  // The ECS A gate may use either the mnemonic or its DNS type code.
  const types = Array.isArray(queryType) ? queryType.map(value => value === 'A' ? 1 : value) : queryType;
  const factors = [canonical({ kind: 'query-type', types })];
  if (Object.keys(rest).length) factors.push(nativeFactor(rest));
  return factors;
}

function predicateAlternatives(
  predicate: TemplateDnsPredicate, rule: number, conflicts: RuleSetConflicts,
): Alternatives {
  if (predicate.kind === 'logical' && predicate.mode === 'or' && !predicate.invert) {
    return predicate.rules.flatMap(child => predicateAlternatives(child, rule, conflicts));
  }
  return [predicateFactors(predicate, rule, conflicts)];
}

function knownMatch(alternatives: Alternatives, trace?: Trace): boolean | undefined {
  const implies = (a: readonly string[], b: readonly string[]) => b.every(factor => a.includes(factor));
  let possible = alternatives;
  for (let prior = trace; prior; prior = prior.previous) {
    const previous = prior.alternatives;
    if (!previous) continue;
    if (prior.step.matched) {
      if (previous.every(a => alternatives.some(b => implies(a, b)))) return true;
    } else {
      // Missing an OR means every alternative missed, including the independently known ones.
      possible = possible.filter(a => !previous.some(b => implies(a, b)));
      if (!possible.length) return false;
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
  conflicts: RuleSetConflicts,
): TemplateDnsAnalysis {
  const final = object(dns) ? dns.final || objects(dns.servers)[0]?.tag : undefined;
  return {
    status: 'analyzed', rules: structuredClone(rules),
    branches: () => walkDnsRules(rules, diagnostics, responseTag(final), conflicts),
  };
}

function* walkDnsRules(
  rules: readonly TemplateRulePreview[], diagnostics: readonly TemplateExpansionDiagnostic[], defaultServer: string | null,
  conflicts: RuleSetConflicts,
): IterableIterator<TemplateDnsBranch> {
  const entries = rules.map((rule, index) => {
    const errors = ruleErrors(rule, index, diagnostics);
    const tags = conflicts.size ? referencedRuleSetTags(rule.conditions, 'dns') : [];
    return { ...rule, errors: [...errors, ...ruleSetConflictDiagnostics(rule.source, tags, conflicts)],
      missingPublicRuleSet: errors.some(error => error.code === 'PUBLIC_RULE_SET_UNKNOWN') };
  });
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
    let predicate = match(entry.conditions, responses);
    if (entry.missingPublicRuleSet) {
      const unresolved: TemplateDnsPredicate = { kind: 'native', conditions: {}, unresolvedRuleSets: true };
      predicate = typeof predicate === 'boolean' ? unresolved
        : { kind: 'logical', mode: 'or', invert: false, rules: [predicate, unresolved] };
    }
    const alternatives = typeof predicate === 'boolean' ? undefined : predicateAlternatives(predicate, rule, conflicts);
    const matches = alternatives ? knownMatch(alternatives, trace) : predicate;
    if (matches === false) {
      pending.push({ ...next, trace });
      continue;
    }
    if (matches === undefined && alternatives && typeof predicate !== 'boolean') {
      pending.push({ ...next, trace: {
        previous: trace, alternatives, step: { kind: 'match', rule, predicate, matched: false },
      } });
      trace = { previous: trace, alternatives, step: { kind: 'match', rule, predicate, matched: true } };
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

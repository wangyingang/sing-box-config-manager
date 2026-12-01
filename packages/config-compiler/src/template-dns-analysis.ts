import { canonical, object, objects, strings } from './json.js';
import type { TemplateBusinessRuleSource } from './template-businesses.js';
import type { TemplateExpansionDiagnostic, TemplateRulePreview } from './template-expansion.js';
import {
  referencedRuleSetTags, ruleSetConflictDiagnostics, ruleSetSchemaErrors, type RuleSetConflicts,
} from './template-rule-sets.js';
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
  missingPublicRuleSet: boolean;
  coverage: ProvenCoverage;
  exactDomains?: readonly string[];
  option?: 'race' | 'speculative';
};
type CoverageMatch = true | { field: 'domain' | 'domain_suffix' | 'rule_set'; values: readonly string[] };
// The keys prove matches. Values retain exact domains for pruning later branches after a miss.
type ProvenCoverage = true | ReadonlyMap<string, string | undefined>;
type CoverageBlocker = { coveringRule: number | undefined };
type Responses = ReadonlyMap<string | null, TemplateDnsQuery>;
// Each alternative is a conjunction of factors. The predicate matches if any alternative matches.
type Alternatives = readonly (readonly string[])[];
type Trace = { previous?: Trace; inferred?: boolean } & (
  | { step: Extract<TemplateDnsStep, { kind: 'match' }>; alternatives: Alternatives;
      /** A hit restricts the request to these exact domains. A miss rules them out. */
      domains?: ReadonlySet<string> }
  | { step: Extract<TemplateDnsStep, { kind: 'evaluate' }>; alternatives?: never }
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

function match(conditions: Obj, responses?: Responses): boolean | TemplateDnsPredicate {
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

  const response = responses?.get(responseTag(matchResponse));
  const needsResponse = matchResponse === true || responseTag(matchResponse) !== null;
  // Coverage has no branch state, so the presence of a saved response is unknown there.
  if (needsResponse && !responses) return { kind: 'native', conditions };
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

function someDomain(domains: ReadonlySet<string>, test: (domain: string) => boolean): boolean {
  for (const domain of domains) if (test(domain)) return true;
  return false;
}

function knownDomainMatch(
  domains: ReadonlySet<string>, hits: readonly ReadonlySet<string>[], misses: readonly ReadonlySet<string>[],
): boolean | undefined {
  // Any hit bounds the original question to a finite set. Intersect all hits and subtract all misses.
  const bound = hits.length ? hits.reduce((smallest, hit) => hit.size < smallest.size ? hit : smallest) : undefined;
  const possible = (domain: string) => hits.every(hit => hit.has(domain)) && misses.every(miss => !miss.has(domain));
  const candidates = bound && bound.size < domains.size ? bound : domains;
  if (!someDomain(candidates, domain => domains.has(domain) && possible(domain))) return false;
  if (bound && !someDomain(bound, domain => !domains.has(domain) && possible(domain))) return true;
}

function knownMatch(alternatives: Alternatives, exactDomains: ReadonlySet<string> | undefined, trace?: Trace): boolean | undefined {
  const implies = (a: readonly string[], b: readonly string[]) => b.every(factor => a.includes(factor));
  const hits: ReadonlySet<string>[] = [];
  const misses: ReadonlySet<string>[] = [];
  let possible = alternatives;
  for (let prior = trace; prior; prior = prior.previous) {
    const previous = prior.alternatives;
    if (!previous) continue;
    if (exactDomains && prior.domains?.size) (prior.step.matched ? hits : misses).push(prior.domains);
    if (prior.step.matched) {
      if (previous.every(a => alternatives.some(b => implies(a, b)))) return true;
    } else {
      // Missing an OR means every alternative missed, including the independently known ones.
      possible = possible.filter(a => !previous.some(b => implies(a, b)));
      if (!possible.length) return false;
    }
  }
  if (exactDomains && (hits.length || misses.length)) return knownDomainMatch(exactDomains, hits, misses);
}

function ruleErrors(rule: TemplateRulePreview, finalPath: string, diagnostics: readonly TemplateExpansionDiagnostic[]) {
  const source = rule.source;
  return diagnostics.filter(diagnostic => {
    if (diagnostic.severity !== 'error') return false;
    const path = diagnostic.code === 'SCHEMA_INVALID' ? finalPath
      : source.kind === 'business' ? source.path : source.location.path;
    return diagnostic.path === path || diagnostic.path.startsWith(`${path}/`);
  });
}

function coverageMatch(conditions: Obj): CoverageMatch | undefined {
  const { type, invert, match_response: matchResponse, ...other } = conditions;
  if ((type !== undefined && type !== '' && type !== 'default') || (invert !== undefined && invert !== false)
    || (matchResponse !== undefined && matchResponse !== false)) return;
  const fields = Object.entries(other).filter(isEnabledCondition);
  if (!fields.length) return true;
  if (fields.length !== 1) return;
  const [[field, value]] = fields;
  if (field !== 'domain' && field !== 'domain_suffix' && field !== 'rule_set') return;
  const values = Array.isArray(value) ? value : [value];
  if (values.length && values.every((item): item is string => typeof item === 'string' && item !== '')) {
    return { field, values };
  }
}

function coverageKeys(match: CoverageMatch | undefined): ProvenCoverage {
  if (match === true) return true;
  if (!match) return new Map();
  const { field, values } = match;
  // Exact domains can be covered individually. For other matchers, prove only identical conditions.
  return field === 'domain'
    ? new Map(values.map(value => [canonical({ domain: value }), value]))
    : new Map([[canonical({ [field]: values }), undefined]]);
}

function provenCoverage(predicate: boolean | TemplateDnsPredicate): ProvenCoverage {
  if (predicate === true) return true;
  if (predicate === false) return new Map();
  if (predicate.kind === 'native') return coverageKeys(coverageMatch(predicate.conditions));
  if (predicate.invert) return new Map();

  const children = predicate.rules.map(provenCoverage);
  const conditional = children.filter(child => child !== true);
  if (predicate.mode === 'or') {
    return children.includes(true) ? true : new Map(conditional.flatMap(child => [...child]));
  }
  const [first] = conditional;
  return first ? new Map([...first].filter(([key]) => conditional.every(child => child.has(key)))) : true;
}

function describeCoverage(rules: readonly DnsRule[], servers: readonly Obj[]): TemplateDnsCoverage[] {
  const coverage: TemplateDnsCoverage[] = [];
  const blocked = new Map<string, CoverageBlocker>();
  const noResponses: Responses = new Map();
  let unconditionalBlocker: CoverageBlocker | undefined;
  // FakeIP routes may be skipped for internal resolution.
  const terminalServers = new Set(servers.filter(server => typeof server.type === 'string' && server.type !== 'fakeip')
    .map(server => server.tag));
  for (const [index, rule] of rules.entries()) {
    const { coverage: match, source, errors } = rule;
    const unconditional = match === true && !rule.missingPublicRuleSet;
    const keys = match === true ? [] : [...match.keys()];
    if (!unconditional && !keys.length) continue;
    const outcome = finishRule(index, rule, noResponses);
    const invalid = errors.length > 0;
    if (!invalid && source.kind === 'business' && keys.length) {
      const coveringRuleIndexes = keys.map(key => (blocked.get(key) ?? unconditionalBlocker)?.coveringRule);
      const by = [...new Set(coveringRuleIndexes.flatMap(rule => rule === undefined ? [] : [rule]))].sort((a, b) => a - b);
      if (by.length) {
        const kind = coveringRuleIndexes.includes(undefined) ? 'partial' : 'full';
        const server = outcome.kind === 'route' ? outcome.server : null;
        const business = `业务 ${JSON.stringify(source.id)} 的 DNS 匹配条件`;
        const message = kind === 'full'
          ? `${business}已被前序规则完全覆盖${server ? `，无法由该业务选中 DNS 服务器 ${JSON.stringify(server)}` : ''}`
          : `${business}只有部分可证明被前序规则覆盖，可在分支中查看其余域名的去向`;
        coverage.push({ kind, business: source, by, server, message });
      }
    }
    // A matching invalid rule stops the branch without providing a coverage source.
    // An unguarded respond ends the query whether or not there is a saved response.
    const terminal = invalid || outcome.kind === 'reject' || outcome.kind === 'predefined' || outcome.kind === 'missing-response'
      || (outcome.kind === 'route' && terminalServers.has(outcome.server));
    if (terminal && unconditionalBlocker === undefined) {
      const blocker: CoverageBlocker = { coveringRule: invalid ? undefined : index };
      if (unconditional) unconditionalBlocker = blocker;
      for (const key of keys) if (!blocked.has(key)) blocked.set(key, blocker);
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
  dns: Json | undefined, rules: readonly TemplateRulePreview[], rulesPath: string,
  diagnostics: readonly TemplateExpansionDiagnostic[], ruleSets: { declarations: Json | undefined; conflicts: RuleSetConflicts },
): TemplateDnsAnalysis {
  const { declarations, conflicts } = ruleSets;
  const invalidRuleSets = ruleSetSchemaErrors(declarations, diagnostics);
  const servers = objects(object(dns) ? dns.servers : undefined);
  const final = object(dns) ? dns.final || servers[0]?.tag : undefined;
  const entries = rules.map((rule, index): DnsRule => {
    const { race, speculative } = rule.action;
    const tags = conflicts.size || invalidRuleSets.size ? referencedRuleSetTags(rule.conditions, 'dns') : [];
    const errors = [...ruleErrors(rule, `${rulesPath}/${index}`, diagnostics),
      ...ruleSetConflictDiagnostics(rule.source, tags, conflicts),
      ...new Set(tags.flatMap(tag => invalidRuleSets.get(tag) ?? []))];
    const missingPublicRuleSet = errors.some(error => error.code === 'PUBLIC_RULE_SET_UNKNOWN');
    const simpleMatch = coverageMatch(rule.conditions);
    return { ...rule, errors, missingPublicRuleSet,
      coverage: errors.length ? provenCoverage(match(rule.conditions)) : coverageKeys(simpleMatch),
      exactDomains: !missingPublicRuleSet && simpleMatch !== true && simpleMatch?.field === 'domain' ? simpleMatch.values : undefined,
      option: race === true ? 'race' : speculative === true ? 'speculative' : undefined };
  });
  return {
    status: 'analyzed', rules: structuredClone(rules), coverage: structuredClone(describeCoverage(entries, servers)),
    branches: () => walkDnsRules(entries, responseTag(final), conflicts),
  };
}

function* walkDnsRules(
  entries: readonly DnsRule[], defaultServer: string | null, conflicts: RuleSetConflicts,
): IterableIterator<TemplateDnsBranch> {
  const pending: Walk[] = [{ rule: 0, responses: new Map() }];
  const domainFacts = entries.map(({ exactDomains, errors, coverage }) => {
    const onHit = exactDomains && new Set(exactDomains);
    // A miss also rules out domains sufficient to match one arm of an invalid OR.
    const onMiss = onHit ?? (errors.length && coverage !== true
      ? new Set([...coverage.values()].filter(domain => domain !== undefined)) : undefined);
    return { onHit, onMiss };
  });

  function branch(outcome: TemplateDnsOutcome, trace?: Trace): TemplateDnsBranch {
    const steps: TemplateDnsStep[] = [];
    for (let entry = trace; entry; entry = entry.previous) if (!entry.inferred) steps.push(entry.step);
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
    if (predicate === false) {
      pending.push({ ...next, trace });
      continue;
    }
    if (typeof predicate !== 'boolean') {
      const alternatives = predicateAlternatives(predicate, rule, conflicts);
      const { onHit, onMiss } = domainFacts[rule];
      const matches = knownMatch(alternatives, onHit, trace);
      // Keep inferred predicates available to later rules without adding a redundant public match step.
      const fact = { previous: trace, alternatives, inferred: matches !== undefined };
      if (matches !== true) {
        pending.push({ ...next, trace: {
          ...fact, domains: onMiss, step: { kind: 'match', rule, predicate, matched: false },
        } });
        if (matches === false) continue;
      }
      trace = { ...fact, domains: onHit, step: { kind: 'match', rule, predicate, matched: true } };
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

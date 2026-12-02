import { canonical, object, objects, strings } from './json.js';
import type { TemplateBusinessRuleSource } from './template-businesses.js';
import type { TemplateExpansionDiagnostic, TemplateRulePreview } from './template-expansion.js';
import {
  referencedRuleSetTags, ruleSetConflictDiagnostics, ruleSetErrors, type RuleSetConflicts, type RuleSetOrigins,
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

type DnsRule = TemplateRulePreview & CoverageProof & {
  errors: readonly TemplateExpansionDiagnostic[];
  missingPublicRuleSet: boolean;
  exactDomains?: readonly string[];
  /** A hit requires one of these domains, but other conditions can still prevent a hit. */
  requiredDomains?: readonly string[];
  coverageStopPredicate?: TemplateDnsPredicate;
  option?: 'race' | 'speculative';
};
type CoverageMatcher = { field: string; value: string };
// The keys compare matchers for equivalence. The values allow domain overlap checks.
type ProvenCoverage = true | ReadonlyMap<string, CoverageMatcher>;
// An unrecognized OR arm leaves the known keys sufficient but not exhaustive.
type CoverageProof = { coverage: ProvenCoverage; exhaustiveCoverage: boolean };
type CoverageBlocker = { index: number; provesCoverage: boolean };
type UncertainStop = { index: number; predicate: TemplateDnsPredicate };
type CoveragePart = { blocker?: CoverageBlocker; matcher?: CoverageMatcher };
type MatchScope = boolean | 'unknown';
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

const domainConditions = new Set(['domain', 'domain_suffix', 'domain_keyword', 'domain_regex']);
const listConditions = new Set([...domainConditions, 'query_type', 'response_rcode', 'rule_set']);
const unknownCoverage: CoverageProof = { coverage: new Map(), exhaustiveCoverage: false };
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

function knownMatch(
  alternatives: Alternatives, requiredDomains: ReadonlySet<string> | undefined, domainOnly: boolean, trace?: Trace,
): boolean | undefined {
  const implies = (a: readonly string[], b: readonly string[]) => b.every(factor => a.includes(factor));
  const hits: ReadonlySet<string>[] = [];
  const misses: ReadonlySet<string>[] = [];
  let possible = alternatives;
  for (let prior = trace; prior; prior = prior.previous) {
    const previous = prior.alternatives;
    if (!previous) continue;
    if (requiredDomains && prior.domains?.size) (prior.step.matched ? hits : misses).push(prior.domains);
    if (prior.step.matched) {
      if (previous.every(a => alternatives.some(b => implies(a, b)))) return true;
    } else {
      // Missing an OR means every alternative missed, including the independently known ones.
      possible = possible.filter(a => !previous.some(b => implies(a, b)));
      if (!possible.length) return false;
    }
  }
  if (requiredDomains && (hits.length || misses.length)) {
    const domainMatch = knownDomainMatch(requiredDomains, hits, misses);
    // A disjoint domain rules out even a guarded match. A matching domain alone cannot prove its guards.
    if (domainMatch === false || domainOnly) return domainMatch;
  }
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

function nativeCoverage(conditions: Obj): CoverageProof {
  const { type, invert, match_response: matchResponse, ...other } = conditions;
  if ((type !== undefined && type !== '' && type !== 'default') || (invert !== undefined && invert !== false)
    || (matchResponse !== undefined && matchResponse !== false)) return unknownCoverage;
  const fields = Object.entries(other).filter(isEnabledCondition);
  if (!fields.length) return { coverage: true, exhaustiveCoverage: true };
  const coverage = new Map<string, CoverageMatcher>();
  for (const [field, input] of fields) {
    // Native domain matchers form one OR group. A rule set mixed with other fields has different semantics.
    if (!domainConditions.has(field) && !(field === 'rule_set' && fields.length === 1)) return unknownCoverage;
    const values = Array.isArray(input) ? input : [input];
    if (!values.length) return unknownCoverage;
    for (const value of values) {
      if (typeof value !== 'string' || !value) return unknownCoverage;
      coverage.set(canonical({ [field]: value }), { field, value });
    }
  }
  return { coverage, exhaustiveCoverage: true };
}

function exactDomainValues(coverage: Exclude<ProvenCoverage, true>): string[] {
  return [...coverage.values()].flatMap(({ field, value }) => field === 'domain' ? [value] : []);
}

function exactRequestDomains({ coverage, exhaustiveCoverage }: CoverageProof): readonly string[] | undefined {
  if (!exhaustiveCoverage || coverage === true || !coverage.size) return;
  const domains = exactDomainValues(coverage);
  return domains.length === coverage.size ? domains : undefined;
}

function provenCoverage(predicate: boolean | TemplateDnsPredicate): CoverageProof {
  if (typeof predicate === 'boolean') return { coverage: predicate ? true : new Map(), exhaustiveCoverage: true };
  if (predicate.kind === 'native') return nativeCoverage(predicate.conditions);
  if (predicate.invert) return unknownCoverage;

  const children = predicate.rules.map(provenCoverage);
  const conditional = children.map(child => child.coverage).filter(child => child !== true);
  if (predicate.mode === 'or') {
    if (conditional.length < children.length) return { coverage: true, exhaustiveCoverage: true };
    return { coverage: new Map(conditional.flatMap(child => [...child])),
      exhaustiveCoverage: children.every(child => child.exhaustiveCoverage) };
  }
  const [first] = conditional;
  if (!first) return { coverage: true, exhaustiveCoverage: true };
  // Shared keys suffice for an AND. Different matchers can also overlap at runtime.
  return { coverage: new Map([...first].filter(([key]) => conditional.every(child => child.has(key)))),
    exhaustiveCoverage: false };
}

function usesQueryTypeOrDnssec(predicate: TemplateDnsPredicate): boolean {
  if (predicate.kind === 'logical') return predicate.rules.some(usesQueryTypeOrDnssec);
  const { query_type: queryType, query_dnssec: queryDnssec } = predicate.conditions;
  if (queryDnssec === true) return true;
  return Array.isArray(queryType) ? queryType.length > 0 : queryType !== undefined;
}

function logicalScope(scopes: readonly MatchScope[], mode: 'and' | 'or'): MatchScope {
  const decisive = mode === 'or';
  if (scopes.includes(decisive)) return decisive;
  return scopes.includes('unknown') ? 'unknown' : !decisive;
}

function domainScope(field: string, value: string, matcher: CoverageMatcher | undefined): MatchScope {
  if (!matcher) return 'unknown';
  if (field === matcher.field && value === matcher.value) return true;
  if ((field !== 'domain' && field !== 'domain_suffix')
    || (matcher.field !== 'domain' && matcher.field !== 'domain_suffix')) return 'unknown';

  const normalizeName = (value: string) => value.toLowerCase().replace(/^\.|\.$/g, '');
  const within = (domain: string, suffix: string) => domain === suffix || domain.endsWith('.' + suffix);
  const ruleName = normalizeName(value);
  const businessName = normalizeName(matcher.value);
  if (field === 'domain' && matcher.field === 'domain') return ruleName === businessName ? 'unknown' : false;
  if (field === 'domain') return within(ruleName, businessName) ? 'unknown' : false;
  if (matcher.field === 'domain') return within(businessName, ruleName) ? 'unknown' : false;
  return within(businessName, ruleName) || within(ruleName, businessName) ? 'unknown' : false;
}

// A domain and its strict descendants can have different first terminal rules.
// A plain suffix claims both. A leading-dot suffix claims only the descendants.
class DomainStops {
  private readonly names = new Map<string, { apex?: CoverageBlocker; descendants?: CoverageBlocker }>();
  private readonly subdomains = new Map<string, string[]>();

  record({ field, value }: CoverageMatcher, blocker: CoverageBlocker): void {
    if (field !== 'domain' && field !== 'domain_suffix') return;
    const strict = field === 'domain_suffix' && value.startsWith('.');
    const name = strict ? value.slice(1) : value;
    let entry = this.names.get(name);
    if (!entry) {
      entry = {};
      this.names.set(name, entry);
      for (let dot = name.indexOf('.'); dot !== -1; dot = name.indexOf('.', dot + 1)) {
        const suffix = name.slice(dot + 1);
        const descendants = this.subdomains.get(suffix);
        if (descendants) descendants.push(name);
        else this.subdomains.set(suffix, [name]);
      }
    }
    if (!strict) entry.apex ??= blocker;
    if (field === 'domain_suffix') entry.descendants ??= blocker;
  }

  private first(name: string, descendants: boolean): CoverageBlocker | undefined {
    const local = this.names.get(name);
    let first = descendants ? local?.descendants : local?.apex;
    for (let dot = name.indexOf('.'); dot !== -1; dot = name.indexOf('.', dot + 1)) {
      const ancestor = this.names.get(name.slice(dot + 1))?.descendants;
      if (ancestor && (!first || ancestor.index < first.index)) first = ancestor;
    }
    return first;
  }

  *parts(matcher: CoverageMatcher, fallback?: CoverageBlocker): Generator<CoveragePart> {
    if (matcher.field !== 'domain_suffix') {
      const first = matcher.field === 'domain' ? this.first(matcher.value, false) : undefined;
      yield { matcher, blocker: first ?? fallback };
      return;
    }

    const strict = matcher.value.startsWith('.');
    const base = strict ? matcher.value.slice(1) : matcher.value;
    const part = (name: string, descendants: boolean): CoveragePart => ({
      matcher: descendants ? { field: 'domain_suffix', value: '.' + name } : { field: 'domain', value: name },
      blocker: this.first(name, descendants) ?? fallback,
    });
    if (!strict) yield part(base, false);
    yield part(base, true);
    // Each known child boundary can change the first stop. Between boundaries
    // all remaining descendants inherit the same decision from their ancestors.
    for (const name of this.subdomains.get(base) ?? []) {
      yield part(name, false);
      yield part(name, true);
    }
  }
}

// An earlier stop can match none, all, or an undetermined part of the questions for this matcher.
function stopScope(predicate: TemplateDnsPredicate, matcher: CoverageMatcher | undefined): MatchScope {
  if (predicate.kind === 'logical') {
    const result = logicalScope(predicate.rules.map(child => stopScope(child, matcher)), predicate.mode);
    return predicate.invert && typeof result === 'boolean' ? !result : result;
  }
  const { type, invert, rule_set: ruleSet, ip_cidr: ipCidr, ip_is_private: privateIp, ip_accept_any: anyIp,
    geosite, ...conditions } = predicate.conditions;
  if (type !== undefined && type !== '' && type !== 'default') return 'unknown';
  // Address or rule-set matches can satisfy the destination group even if its domains miss.
  if (ruleSet !== undefined || ipCidr !== undefined || privateIp === true || anyIp === true || geosite !== undefined) return 'unknown';

  const fields = Object.entries(conditions).filter(isEnabledCondition);
  const domains = fields.filter(([field]) => domainConditions.has(field));
  const destination = domains.length ? logicalScope(domains.flatMap(([field, input]) => {
    const values = strings(input);
    return values.length ? values.map(value => domainScope(field, value, matcher)) : ['unknown'];
  }), 'or') : true;
  const result = destination === true && fields.length > domains.length ? 'unknown' : destination;
  return invert === true && typeof result === 'boolean' ? !result : result;
}

function coverageAttribution(
  blocker: CoverageBlocker | undefined, matcher: CoverageMatcher | undefined, uncertainStops: readonly UncertainStop[],
): { index?: number; complete: boolean } {
  if (!blocker?.provesCoverage) return { complete: false };
  let complete = true;
  for (const stop of uncertainStops) {
    if (stop.index >= blocker.index) break;
    const scope = stopScope(stop.predicate, matcher);
    if (scope === true) return { complete: false };
    if (scope === 'unknown') complete = false;
  }
  return { index: blocker.index, complete };
}

function describeCoverage(rules: readonly DnsRule[], servers: readonly Obj[]) {
  const coverage: TemplateDnsCoverage[] = [];
  const unreachable = new Set<number>();
  const blocked = new Map<string, CoverageBlocker>();
  const uncertainStops: UncertainStop[] = [];
  const domainStops = new DomainStops();
  const noResponses: Responses = new Map();
  let unconditionalBlocker: CoverageBlocker | undefined;
  // FakeIP routes may be skipped for internal resolution.
  const terminalServers = new Set(servers.filter(server => typeof server.type === 'string' && server.type !== 'fakeip')
    .map(server => server.tag));
  for (const [index, rule] of rules.entries()) {
    const { coverage: match, source, errors } = rule;
    const unconditional = match === true && !rule.missingPublicRuleSet;
    const outcome = finishRule(index, rule, noResponses);
    const invalid = errors.length > 0;
    // Ordinary evaluate and route-options continue; unsupported options/actions stop the known path.
    const uncertain = outcome.kind === 'unsupported' && (rule.option !== undefined
      || (rule.action.action !== 'evaluate' && rule.action.action !== 'route-options'));
    // Both the branch walker and the business report use the first stop for
    // each part of this rule. Unknown stops cut paths but cannot claim coverage.
    const business = !invalid && source.kind === 'business' ? source : undefined;
    const domainRule = rule.exhaustiveCoverage && !rule.missingPublicRuleSet && match !== true
      && [...match.values()].every(({ field }) => field === 'domain' || field === 'domain_suffix');
    if (business || domainRule) {
      const parts: CoveragePart[] = [];
      if (match !== true) {
        for (const [key, matcher] of match) {
          for (const part of domainStops.parts(matcher, blocked.get(key) ?? unconditionalBlocker)) parts.push(part);
        }
      }
      if (!rule.exhaustiveCoverage) parts.push({ blocker: unconditionalBlocker });
      if (business) {
        const attributions = parts.map(({ blocker, matcher }) => coverageAttribution(blocker, matcher, uncertainStops));
        const by = [...new Set(attributions.flatMap(({ index }) => index === undefined ? [] : [index]))].sort((a, b) => a - b);
        if (by.length) {
          const kind = attributions.every(({ complete }) => complete) ? 'full' : 'partial';
          const server = outcome.kind === 'route' ? outcome.server : null;
          const subject = `业务 ${JSON.stringify(business.id)} 的 DNS 匹配条件`;
          const message = kind === 'full'
            ? `${subject}已被前序规则完全覆盖${server ? `，无法由该业务选中 DNS 服务器 ${JSON.stringify(server)}` : ''}`
            : `${subject}只有部分可证明被前序规则覆盖，可在分支中查看其余查询的去向`;
          coverage.push({ kind, business, by, server, message });
        }
      }
      if (parts.length && parts.every(part => part.blocker)) {
        unreachable.add(index);
        continue;
      }
    }
    // Matching invalid or uncertain rules stop the known branch without providing a coverage source.
    // An unguarded respond ends the query whether or not there is a saved response.
    const terminal = invalid || uncertain || outcome.kind === 'reject' || outcome.kind === 'predefined' || outcome.kind === 'missing-response'
      || (outcome.kind === 'route' && terminalServers.has(outcome.server));
    if (terminal && unconditionalBlocker === undefined) {
      const blocker: CoverageBlocker = { index, provesCoverage: !invalid && !uncertain };
      if (!blocker.provesCoverage && rule.coverageStopPredicate) {
        uncertainStops.push({ index, predicate: rule.coverageStopPredicate });
      }
      if (unconditional) unconditionalBlocker = blocker;
      if (match !== true) {
        for (const [key, matcher] of match) {
          if (blocked.has(key)) continue;
          blocked.set(key, blocker);
          domainStops.record(matcher, blocker);
        }
      }
    }
  }
  return { coverage, unreachable };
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
  diagnostics: readonly TemplateExpansionDiagnostic[],
  ruleSets: { declarations: Json | undefined; origins: RuleSetOrigins; conflicts: RuleSetConflicts },
): TemplateDnsAnalysis {
  const { declarations, conflicts } = ruleSets;
  const invalidRuleSets = ruleSetErrors(declarations, ruleSets.origins, diagnostics);
  const servers = objects(object(dns) ? dns.servers : undefined);
  const final = object(dns) ? dns.final || servers[0]?.tag : undefined;
  const entries = rules.map((rule, index): DnsRule => {
    const { race, speculative } = rule.action;
    const tags = conflicts.size || invalidRuleSets.size ? referencedRuleSetTags(rule.conditions, 'dns') : [];
    const errors = [...ruleErrors(rule, `${rulesPath}/${index}`, diagnostics),
      ...ruleSetConflictDiagnostics(rule.source, tags, conflicts),
      ...new Set(tags.flatMap(tag => invalidRuleSets.get(tag) ?? []))];
    const missingPublicRuleSet = errors.some(error => error.code === 'PUBLIC_RULE_SET_UNKNOWN');
    const predicate = match(rule.conditions);
    const proof = provenCoverage(predicate);
    const { query_type: queryType, ...withoutQueryType } = rule.conditions;
    const domainProof = queryType === undefined ? proof : provenCoverage(match(withoutQueryType));
    return { ...rule, errors, missingPublicRuleSet, ...proof,
      exactDomains: missingPublicRuleSet ? undefined : exactRequestDomains(proof),
      requiredDomains: missingPublicRuleSet ? undefined : exactRequestDomains(domainProof),
      coverageStopPredicate: typeof predicate !== 'boolean' && usesQueryTypeOrDnssec(predicate) ? predicate : undefined,
      option: race === true ? 'race' : speculative === true ? 'speculative' : undefined };
  });
  const { coverage, unreachable } = describeCoverage(entries, servers);
  return {
    status: 'analyzed', rules: structuredClone(rules), coverage: structuredClone(coverage),
    branches: () => walkDnsRules(entries, responseTag(final), conflicts, unreachable),
  };
}

function* walkDnsRules(
  entries: readonly DnsRule[], defaultServer: string | null, conflicts: RuleSetConflicts,
  unreachable: ReadonlySet<number>,
): IterableIterator<TemplateDnsBranch> {
  const pending: Walk[] = [{ rule: 0, responses: new Map() }];
  const domainFacts = entries.map(({ exactDomains, requiredDomains, errors, coverage }) => {
    const onHit = requiredDomains && new Set(requiredDomains);
    // A miss also rules out domains sufficient to match one arm of an invalid OR.
    const onMiss = (exactDomains && new Set(exactDomains)) ?? (errors.length && coverage !== true
      ? new Set(exactDomainValues(coverage)) : undefined);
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
    if (unreachable.has(rule)) {
      pending.push({ ...next, trace });
      continue;
    }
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
      const matches = knownMatch(alternatives, onHit, entry.exactDomains !== undefined, trace);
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

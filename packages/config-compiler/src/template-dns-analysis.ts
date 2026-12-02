import { object, objects } from './json.js';
import { allQuestions, DnsQuestionMatches, splitQuestions, type DnsQuestions, type DnsTest } from './template-dns-questions.js';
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

type DnsRule = TemplateRulePreview & {
  errors: readonly TemplateExpansionDiagnostic[];
  missingPublicRuleSet: boolean;
  option?: 'race' | 'speculative';
  test: DnsTest;
  predicate: TemplateDnsPredicate | boolean;
  responseTags: readonly (string | null)[];
  continuation: TemplateDnsQuery | 'next' | null;
};
type Responses = ReadonlyMap<string | null, TemplateDnsQuery>;
type Trace = { step: TemplateDnsStep; previous?: Trace };
type Walk = { rule: number; responses: Responses; questions: DnsQuestions; trace?: Trace };
type DnsFact = { questions: DnsQuestions; trace?: Trace; outcome: TemplateDnsOutcome };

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
  // The static predicate has no saved answers. Resolve it again on each reachable response state.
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

function ruleErrors(rule: TemplateRulePreview, finalPath: string, diagnostics: readonly TemplateExpansionDiagnostic[]) {
  const source = rule.source;
  return diagnostics.filter(diagnostic => {
    if (diagnostic.severity !== 'error') return false;
    const path = diagnostic.code === 'SCHEMA_INVALID' ? finalPath
      : source.kind === 'business' ? source.path : source.location.path;
    return diagnostic.path === path || diagnostic.path.startsWith(`${path}/`);
  });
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
  const matches = new DnsQuestionMatches(rules);
  const entries = rules.map((rule, index): DnsRule => {
    const { race, speculative } = rule.action;
    const tags = conflicts.size || invalidRuleSets.size ? referencedRuleSetTags(rule.conditions, 'dns') : [];
    const errors = [...ruleErrors(rule, `${rulesPath}/${index}`, diagnostics),
      ...ruleSetConflictDiagnostics(rule.source, tags, conflicts),
      ...new Set(tags.flatMap(tag => invalidRuleSets.get(tag) ?? []))];
    const missingPublicRuleSet = errors.some(error => error.code === 'PUBLIC_RULE_SET_UNKNOWN');
    const predicate = rulePredicate(rule.conditions, missingPublicRuleSet);
    const option = race === true ? 'race' : speculative === true ? 'speculative' : undefined;
    const { action, server, tag } = rule.action;
    let continuation: DnsRule['continuation'] = null;
    if (!option && !errors.length) {
      if (action === 'evaluate' && typeof server === 'string' && server) {
        continuation = { rule: index, server, tag: responseTag(tag) };
      } else if (action === 'route-options') continuation = 'next';
    }
    return { ...rule, errors, missingPublicRuleSet, predicate, continuation, test: matches.compile(predicate, index, conflicts),
      responseTags: responseTags(rule.conditions), option };
  });
  const walk = (stop: number, steps: boolean) =>
    walkDnsFacts(entries, responseTag(final), conflicts, matches, stop, steps);
  let coverage: TemplateDnsCoverage[] | undefined;
  return {
    status: 'analyzed', rules: structuredClone(rules),
    get coverage() { return coverage ??= summarizeCoverage(entries, servers, matches, walk); },
    *branches() {
      for (const { outcome, trace } of walk(entries.length, true)) {
        const steps: TemplateDnsStep[] = [];
        for (let t = trace; t; t = t.previous) steps.push(t.step);
        yield structuredClone({ steps: steps.reverse(), outcome });
      }
    },
  };
}

function responseTags(conditions: Obj): (string | null)[] {
  const tags = conditions.match_response ? [responseTag(conditions.match_response)] : [];
  if (Array.isArray(conditions.rules)) for (const child of conditions.rules) {
    if (object(child)) tags.push(...responseTags(child));
  }
  return tags;
}

function rulePredicate(conditions: Obj, missingPublicRuleSet: boolean, responses?: Responses): boolean | TemplateDnsPredicate {
  const predicate = match(conditions, responses);
  if (!missingPublicRuleSet) return predicate;
  const unresolved: TemplateDnsPredicate = { kind: 'native', conditions: {}, unresolvedRuleSets: true };
  return typeof predicate === 'boolean' ? unresolved : { kind: 'logical', mode: 'or', invert: false, rules: [predicate, unresolved] };
}

// A summary may coalesce an evaluate's available/missing branches only when
// neither its answer nor its trace will be read before the last business rule.
function observedEvaluations(entries: readonly DnsRule[], stop: number): Set<number> {
  const live = new Set<string | null>();
  const observed = new Set<number>();
  for (let i = stop - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.continuation && entry.continuation !== 'next') {
      const { tag } = entry.continuation;
      if (!live.has(tag)) continue;
      observed.add(i);
      if (entry.test === true && !entry.responseTags.length) live.delete(tag);
    }
    if (entry.action.action === 'respond') live.add(entry.conditions.type === 'logical' ? null : responseTag(entry.conditions.match_response));
    for (const tag of entry.responseTags) live.add(tag);
  }
  return observed;
}

function* walkDnsFacts(
  entries: readonly DnsRule[], defaultServer: string | null, conflicts: RuleSetConflicts,
  matches: DnsQuestionMatches, stop: number, steps: boolean,
): IterableIterator<DnsFact> {
  const pending: Walk[] = [{ rule: 0, responses: new Map(), questions: allQuestions }];
  const observed = steps ? undefined : observedEvaluations(entries, stop);
  while (pending.length) {
    const { rule, responses, questions, trace } = pending.pop()!;
    if (rule >= stop) {
      yield { questions, trace, outcome: { kind: 'default', server: defaultServer } };
      continue;
    }
    const entry = entries[rule];
    const { continuation } = entry;
    const next = { rule: rule + 1, responses };
    if (observed && continuation && (continuation === 'next' || !observed.has(rule))) {
      pending.push({ ...next, questions });
      continue;
    }

    const predicate = entry.responseTags.length ? rulePredicate(entry.conditions, entry.missingPublicRuleSet, responses) : entry.predicate;
    const test = entry.responseTags.length ? matches.compile(predicate, rule, conflicts) : entry.test;
    const [hit, miss] = splitQuestions(questions, test);
    const recordMatch = (matched: boolean) => steps && hit.length && miss.length && typeof predicate !== 'boolean'
      ? { previous: trace, step: { kind: 'match' as const, rule, predicate, matched } } : trace;
    if (miss.length) pending.push({ ...next, questions: miss, trace: recordMatch(false) });
    if (!hit.length) continue;

    const matched = recordMatch(true);
    if (entry.errors.length) {
      yield { questions: hit, trace: matched, outcome: { kind: 'invalid-rule', rule, diagnostics: entry.errors } };
    } else if (continuation === 'next') {
      pending.push({ ...next, questions: hit, trace: matched });
    } else if (continuation) {
      const query = continuation;
      for (const available of [false, true]) {
        const saved = new Map(responses);
        if (available) saved.set(query.tag, query);
        else saved.delete(query.tag);
        pending.push({ rule: next.rule, questions: hit, responses: saved,
          trace: steps ? { previous: matched, step: { kind: 'evaluate', query, available } } : undefined });
      }
    } else {
      yield { questions: hit, trace: matched, outcome: finishRule(rule, entry, responses) };
    }
  }
}

function summarizeCoverage(
  entries: readonly DnsRule[], servers: readonly Obj[], matches: DnsQuestionMatches,
  walk: (stop: number, steps: boolean) => IterableIterator<DnsFact>,
): TemplateDnsCoverage[] {
  const businesses = entries.flatMap((entry, index) => entry.source.kind === 'business' && !entry.errors.length
    ? [{ entry, index, business: entry.source, by: new Set<number>(), complete: true }] : []);
  const last = businesses.at(-1);
  if (!last) return [];
  const terminalServers = new Set(servers.filter(server => typeof server.type === 'string' && server.type !== 'fakeip')
    .map(server => server.tag));
  for (const { outcome, questions } of walk(last.index + 1, false)) {
    if (outcome.kind === 'default') continue;
    for (const business of businesses) {
      if (outcome.rule > business.index) continue;
      const [part] = splitQuestions(questions, business.entry.test);
      if (!part.length) continue;
      if (outcome.rule < business.index && outcome.kind !== 'invalid-rule' && outcome.kind !== 'unsupported'
        && (outcome.kind !== 'route' || terminalServers.has(outcome.server))
        && matches.sharesDestination(entries[outcome.rule].test, business.entry.test, part)) {
        business.by.add(outcome.rule);
      } else {
        business.complete = false;
      }
    }
  }
  return businesses.flatMap(({ entry, business, by, complete }): TemplateDnsCoverage[] => {
    if (!by.size) return [];
    const server = entry.action.action === 'route' && typeof entry.action.server === 'string' ? entry.action.server : null;
    const subject = `业务 ${JSON.stringify(business.id)} 的 DNS 匹配条件`;
    const message = complete
      ? `${subject}已被前序规则完全覆盖${server ? `，无法由该业务选中 DNS 服务器 ${JSON.stringify(server)}` : ''}`
      : `${subject}在所列分支条件下有部分查询被前序规则覆盖，可在分支中查看各自的去向`;
    return [{ kind: complete ? 'full' : 'partial', business: structuredClone(business), by: [...by].sort((a, b) => a - b), server, message }];
  });
}

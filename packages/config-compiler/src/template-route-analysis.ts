import type { TemplateBusinessRuleSource } from './template-businesses.js';
import type { TemplateExpansionDiagnostic, TemplateRulePreview } from './template-expansion.js';
import { anyRouteMatch, implies, knownOverlap, routeMatch, type RouteMatch } from './template-route-match.js';
import {
  referencedRuleSetTags, routeRuleSetConditions, ruleSetConflictDiagnostics, ruleSetSchemaErrors, type RuleSetConflicts,
} from './template-rule-sets.js';
import type { Json } from './types.js';

export interface TemplateRouteOutbound {
  tag: string;
  type: string | null;
}

export type TemplateRouteOutcome =
  | { kind: 'route'; outbound: TemplateRouteOutbound }
  | { kind: 'reject' }
  | { kind: 'hijack-dns' }
  | { kind: 'invalid-rule'; diagnostics: readonly TemplateExpansionDiagnostic[] }
  | { kind: 'unsupported'; action: Json; message: string };

export interface TemplateRouteStep {
  rule: TemplateRulePreview;
  /** Remote or local rule-set tags whose contents were not supplied. */
  unavailableRuleSets: readonly string[];
  /** Null when the match is ruled out by earlier rules on this path. */
  onMatch: TemplateRouteOutcome | null;
  /** Zero-based index in rules, or null when there is no miss branch. */
  onMiss: number | 'fallback' | null;
}

export interface TemplateRouteCoverage {
  kind: 'full' | 'partial';
  business: TemplateBusinessRuleSource;
  /** Zero-based indexes of preceding terminating rules in the analyzed order. */
  by: readonly number[];
  outbound: string | null;
  /** False if fixed template rules cover the entire business. */
  reorderingCanHelp: false | null;
  message: string;
}

export type TemplateRouteAnalysis =
  | { status: 'unavailable'; diagnostics: readonly TemplateExpansionDiagnostic[] }
  | { status: 'analyzed'; rules: readonly TemplateRouteStep[]; coverage: readonly TemplateRouteCoverage[];
      entry: number | 'fallback'; fallback: TemplateRouteOutbound | null };

type Rule = { index: number; step: TemplateRouteStep; match: RouteMatch; outcome: TemplateRouteOutcome };

function ruleErrors(rule: TemplateRulePreview, index: number, diagnostics: readonly TemplateExpansionDiagnostic[]) {
  return diagnostics.filter(diagnostic => {
    if (diagnostic.severity !== 'error') return false;
    if (diagnostic.business && rule.source.kind !== 'business') return false;
    const source = rule.source;
    const path = diagnostic.code === 'SCHEMA_INVALID' ? `/route/rules/${index}`
      : source.kind === 'business' ? source.path : source.location.path;
    return diagnostic.path === path || diagnostic.path.startsWith(`${path}/`);
  });
}

function afterInvalidMatches(overlap: RouteMatch, invalid: readonly RouteMatch[]): RouteMatch {
  if (typeof overlap !== 'boolean' && overlap.kind === 'any') {
    return anyRouteMatch(overlap.terms.map(term => afterInvalidMatches(term, invalid)));
  }
  // Only attribute alternatives that were not already intercepted by a known invalid match.
  return invalid.some(match => knownOverlap(overlap, match) !== false) ? false : overlap;
}

function describeCoverage(rule: Rule, predecessors: readonly Rule[]): TemplateRouteCoverage | undefined {
  const { source } = rule.step.rule;
  if (source.kind !== 'business' || rule.match === false || rule.outcome.kind === 'invalid-rule') return;
  const invalid: RouteMatch[] = [];
  const candidates: Rule[] = [];
  for (const previous of predecessors) {
    if (previous.outcome.kind === 'invalid-rule') {
      invalid.push(previous.match);
    } else if (!invalid.length) {
      candidates.push(previous);
    } else {
      const match = afterInvalidMatches(knownOverlap(rule.match, previous.match), invalid);
      if (match !== false) candidates.push({ ...previous, match });
    }
  }
  const templateOnly = candidates.filter(previous => previous.step.rule.source.kind === 'template');
  const fullyCovered = (parts: readonly Rule[]) => implies(rule.match, anyRouteMatch(parts.map(previous => previous.match)));
  const fixed = fullyCovered(templateOnly);
  const full = fixed || fullyCovered(candidates);
  const by: number[] = [];
  const attributed: RouteMatch[] = [];
  for (const previous of fixed ? templateOnly : candidates) {
    const overlap = knownOverlap(rule.match, previous.match);
    if (!implies(overlap, anyRouteMatch(attributed))) {
      by.push(previous.index);
      attributed.push(overlap);
    }
  }
  if (!by.length) return;
  const kind = full ? 'full' : 'partial';
  const outbound = rule.outcome.kind === 'route' ? rule.outcome.outbound.tag : null;
  const affected = `业务 ${JSON.stringify(source.id)}`;
  const result = full ? `${affected}的匹配条件已被前序规则完全覆盖${outbound ? `，无法由该业务选中 ${JSON.stringify(outbound)}` : ''}`
    : `${affected}只有部分匹配条件可证明被前序规则覆盖，其他条件仍可能到达该业务`;
  return { kind, business: source, by, outbound,
    reorderingCanHelp: fixed ? false : null, message: result + (fixed ? '。调整用户业务顺序无效' : '') };
}

export function analyzeTemplateRoute(
  preview: readonly TemplateRulePreview[], diagnostics: readonly TemplateExpansionDiagnostic[],
  outboundTypes: ReadonlyMap<string, string>, fallback: TemplateRouteOutbound | null,
  ruleSets: { declarations: Json | undefined; unavailable: ReadonlySet<string>; conflicts: RuleSetConflicts;
    nativeReferenceFields: boolean },
): TemplateRouteAnalysis {
  const outbound = (tag: string): TemplateRouteOutbound => ({ tag, type: outboundTypes.get(tag) ?? null });
  const invalidRuleSets = ruleSetSchemaErrors(ruleSets.declarations, diagnostics);
  const rules: Rule[] = preview.map((rule, index) => {
    const conditions = ruleSets.nativeReferenceFields ? routeRuleSetConditions(rule.conditions) : rule.conditions;
    const tags = referencedRuleSetTags(conditions, 'route');
    const { source } = rule;
    const businessPath = source.kind === 'business' ? `${source.path}/publicRuleSets` : undefined;
    const errors = [...ruleErrors(rule, index, diagnostics),
      ...ruleSetConflictDiagnostics(source, tags, ruleSets.conflicts, businessPath),
      ...new Set(tags.flatMap(tag => invalidRuleSets.get(tag) ?? []))];
    const action = rule.action.action ?? null;
    let outcome: TemplateRouteOutcome;
    if (errors.length) outcome = { kind: 'invalid-rule', diagnostics: errors };
    else if (action === 'route' && typeof rule.action.outbound === 'string') {
      outcome = { kind: 'route', outbound: outbound(rule.action.outbound) };
    } else if (action === 'reject' || action === 'hijack-dns') outcome = { kind: action };
    else outcome = { kind: 'unsupported', action, message: `命中后从该规则的 ${JSON.stringify(action)} 动作起无法继续推演` };
    const unreliableMatch = errors.some(error => error.code === 'RULE_SET_TAG_CONFLICT' || error.code === 'PUBLIC_RULE_SET_UNKNOWN')
      || errors.length > 0 && !Object.keys(rule.conditions).length;
    const match = unreliableMatch
      ? { kind: 'atom', field: 'invalid-rule', key: `invalid-rule:${index}` } as const : routeMatch(conditions);
    const step = { rule, unavailableRuleSets: tags.filter(tag => ruleSets.unavailable.has(tag)), onMatch: outcome, onMiss: null };
    return { index, step, match, outcome };
  });

  const coverage: TemplateRouteCoverage[] = [];
  const terminals: Rule[] = [];
  let missed: RouteMatch[] = [];
  let previous: TemplateRouteStep | undefined;
  let entry: number | 'fallback' = 'fallback';
  for (const rule of rules) {
    const { index, step, match, outcome } = rule;
    const finding = describeCoverage(rule, terminals);
    if (finding) coverage.push(finding);
    if (implies(match, anyRouteMatch(missed))) {
      step.onMatch = null;
      continue;
    }
    if (entry === 'fallback') entry = index;
    if (previous) previous.onMiss = index;
    if (outcome.kind === 'unsupported') {
      // An unsupported action may change match facts before routing continues.
      terminals.length = 0;
      if (match === true) missed = [];
      else missed.push(match);
    } else {
      // An invalid match stops its branch; on a miss, earlier facts still hold.
      terminals.push(rule);
      missed.push(match);
    }
    previous = match === true ? undefined : step;
  }
  if (previous) previous.onMiss = 'fallback';
  return { status: 'analyzed', rules: rules.map(rule => rule.step), coverage, entry, fallback: fallback && { ...fallback } };
}

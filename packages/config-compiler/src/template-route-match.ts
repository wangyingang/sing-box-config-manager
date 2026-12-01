import { canonical, object } from './json.js';
import type { Json, Obj } from './types.js';

export type RouteMatch = boolean
  | { kind: 'atom'; field: string; key: string }
  | { kind: 'all' | 'any'; terms: readonly RouteMatch[] };

const destinationFields = new Set(['domain', 'domain_suffix', 'domain_keyword', 'domain_regex', 'ip_cidr', 'ip_is_private']);
const independentFields = new Set(['inbound', 'ip_version', 'network', 'auth_user', 'protocol', 'client', 'port',
  'source_port', 'process_name', 'process_path', 'process_path_regex', 'package_name', 'user', 'user_id']);

// These select one value per connection. Each field admits at least this many distinct values.
const singleValueFields = new Map([
  ['network', 2], ['ip_version', 2], ['port', 65535], ['source_port', 65535], ['domain', Infinity],
]);

function hasConflictingValues(terms: readonly RouteMatch[]): boolean {
  const allowed = new Map<string, Set<string>>();
  for (const term of terms) {
    if (typeof term === 'boolean' || term.kind === 'all') continue;
    const alternatives = term.kind === 'any' ? term.terms : [term];
    const first = alternatives[0];
    if (typeof first === 'boolean' || first.kind !== 'atom' || !singleValueFields.has(first.field)) continue;
    const keys = alternatives.flatMap(alternative =>
      typeof alternative !== 'boolean' && alternative.kind === 'atom' && alternative.field === first.field ? [alternative.key] : []);
    if (keys.length !== alternatives.length) continue;
    const candidates = new Set(keys);
    const previous = allowed.get(first.field);
    if (previous) {
      for (const key of previous) if (!candidates.has(key)) previous.delete(key);
      if (!previous.size) return true;
    } else allowed.set(first.field, candidates);
  }
  return false;
}

function combine(kind: 'all' | 'any', terms: readonly RouteMatch[]): RouteMatch {
  const identity = kind === 'all';
  if (terms.includes(!identity)) return !identity;
  const remaining = terms.flatMap(term => typeof term !== 'boolean' && term.kind === kind ? term.terms : [term])
    .filter(term => term !== identity);
  if (remaining.length === 0) return identity;
  if (kind === 'all' && hasConflictingValues(remaining)) return false;
  return remaining.length === 1 ? remaining[0] : { kind, terms: remaining };
}

function atom(field: string, value: Json): RouteMatch {
  return { kind: 'atom', field, key: canonical([field, value]) };
}

export function routeMatch(conditions: Obj): RouteMatch {
  const { type, mode, rules, invert, rule_set: ruleSet, rule_set_ip_cidr_match_source: matchSource, ...fields } = conditions;
  const opaque = () => atom('native', conditions);
  const inverted = invert !== undefined && invert !== false;
  if (type === 'logical' && (mode === 'or' || mode === 'and') && Array.isArray(rules) && rules.length && rules.every(object)) {
    return inverted ? opaque() : combine(mode === 'or' ? 'any' : 'all', rules.map(routeMatch));
  }
  if (type !== undefined && type !== '' && type !== 'default') return opaque();
  if (mode !== undefined || rules !== undefined || (matchSource !== undefined && typeof matchSource !== 'boolean')) return opaque();

  const entries = Object.entries(fields);
  const tags = Array.isArray(ruleSet) ? ruleSet : ruleSet === undefined ? [] : [ruleSet];
  if (tags.length) {
    // A rule-set can merge its own matching groups with outer conditions in sing-box.
    if (entries.length || inverted) return opaque();
    return combine('any', tags.map(tag => atom(matchSource === true ? 'source-rule-set' : 'rule-set', tag)));
  }
  if (entries.some(([field]) => !destinationFields.has(field) && !independentFields.has(field))) return opaque();
  const destination: RouteMatch[] = [];
  const independent: RouteMatch[] = [];
  for (const [field, value] of entries) {
    if (field === 'ip_is_private' && value === false) continue;
    const values = Array.isArray(value) ? value : [value];
    if (!values.length) continue;
    const matches = values.map(item => atom(field, item));
    if (destinationFields.has(field)) destination.push(...matches);
    else independent.push(combine('any', matches));
  }
  if (destination.length) independent.push(combine('any', destination));
  return inverted && independent.length ? opaque() : combine('all', independent);
}

/** A conservative implication test over the match conditions we can compare offline. */
export function implies(from: RouteMatch, to: RouteMatch): boolean {
  if (from === false || to === true) return true;
  if (from === true || to === false) return false;
  if (to.kind === 'all') return to.terms.every(term => implies(from, term));
  if (from.kind === 'any') return from.terms.every(term => implies(term, to));
  if (to.kind === 'any' && to.terms.some(term => implies(from, term))) return true;
  if (from.kind === 'all') return from.terms.some(term => implies(term, to));
  return from.kind === 'atom' && to.kind === 'atom' && from.key === to.key;
}

export function anyRouteMatch(matches: readonly RouteMatch[]): RouteMatch {
  return combine('any', matches);
}

/** Return only the portion of the overlap we can prove from the conditions. */
export function knownOverlap(left: RouteMatch, right: RouteMatch): RouteMatch {
  if (implies(left, right)) return left;
  if (implies(right, left)) return right;
  if (typeof left !== 'boolean' && left.kind === 'any') {
    return anyRouteMatch(left.terms.map(term => knownOverlap(term, right)));
  }
  if (typeof right !== 'boolean' && right.kind === 'any') {
    return anyRouteMatch(right.terms.map(term => knownOverlap(left, term)));
  }
  return false;
}

function disjoint(left: RouteMatch, right: RouteMatch): boolean {
  if (typeof left !== 'boolean' && left.kind === 'any') return left.terms.every(term => disjoint(term, right));
  if (typeof right !== 'boolean' && right.kind === 'any') return right.terms.every(term => disjoint(left, term));
  return combine('all', [left, right]) === false;
}

/** Find one miss branch for a conjunction of exact fields. More complex predicates can remain unproven. */
function hasMissWitness(overlap: RouteMatch, guards: readonly RouteMatch[]): boolean {
  const required = new Map<string, string>();
  const terms = typeof overlap !== 'boolean' && overlap.kind === 'all' ? overlap.terms : [overlap];
  for (const term of terms) {
    if (term === true) continue;
    if (typeof term === 'boolean' || term.kind !== 'atom' || !singleValueFields.has(term.field)) return false;
    required.set(term.field, term.key);
  }
  type Exclusions = ReadonlyMap<string, ReadonlySet<string>>;
  const failures = new Map<string, Exclusions[]>();
  function misses(remaining: readonly RouteMatch[], excluded: Exclusions): boolean {
    if (!remaining.length) return true;
    const key = JSON.stringify(remaining);
    const previous = failures.get(key) ?? [];
    // Adding exclusions cannot repair a branch already proven impossible.
    if (previous.some(failed => [...failed].every(([field, values]) =>
      [...values].every(value => excluded.get(field)?.has(value))))) return false;
    if (search(remaining, excluded)) return true;
    failures.set(key, [...previous, excluded]);
    return false;
  }
  function search(remaining: readonly RouteMatch[], excluded: Exclusions): boolean {
    const [guard, ...rest] = remaining;
    if (typeof guard === 'boolean') return !guard && misses(rest, excluded);
    // An AND misses when any term misses; an OR requires all terms to miss.
    // Keep each choice isolated so later guards can backtrack to another witness.
    if (guard.kind !== 'atom') return guard.kind === 'all'
      ? guard.terms.some(term => misses([term, ...rest], excluded))
      : misses([...guard.terms, ...rest], excluded);
    // An unknown set can miss on the analyzed branch. This assumption stays attached to the result.
    if (guard.field === 'rule-set' || guard.field === 'source-rule-set') return misses(rest, excluded);
    const choices = singleValueFields.get(guard.field);
    if (choices === undefined || required.get(guard.field) === guard.key) return false;
    if (required.has(guard.field)) return misses(rest, excluded);
    const values = new Set(excluded.get(guard.field));
    values.add(guard.key);
    const next = new Map(excluded).set(guard.field, values);
    return values.size < choices && misses(rest, next);
  }
  return misses(guards, new Map());
}

/** Restrict coverage to the portion that can reach its source after earlier invalid rules miss. */
export function afterInvalidMatches(overlap: RouteMatch, invalid: readonly RouteMatch[]): RouteMatch {
  if (overlap === false) return false;
  if (typeof overlap !== 'boolean' && overlap.kind === 'any') {
    return anyRouteMatch(overlap.terms.map(term => afterInvalidMatches(term, invalid)));
  }
  const guards = invalid.map((match, index) => ({ match, index })).filter(guard => !disjoint(overlap, guard.match));
  if (!guards.length) return overlap;
  const matches = guards.map(guard => guard.match);
  if (implies(overlap, anyRouteMatch(matches)) || !hasMissWitness(overlap, matches)) return false;
  return combine('all', [overlap, ...guards.map(guard => atom('missed-invalid-rule', guard.index))]);
}

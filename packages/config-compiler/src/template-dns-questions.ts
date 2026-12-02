import { RE2JS } from 're2js';
import { canonical, object, strings } from './json.js';
import type { TemplateDnsPredicate } from './template-dns-analysis.js';
import type { RuleSetConflicts } from './template-rule-sets.js';
import type { Json, Obj } from './types.js';

type Flag = { kind: 'flag'; bit: bigint; knownHits: bigint; knownMisses: bigint };
export type DnsTest = boolean | Flag
  | { kind: 'domains'; mask: bigint } | { kind: 'types'; mask: bigint }
  | { kind: 'and'; terms: DnsTest[] } | { kind: 'or'; terms: DnsTest[] }
  | { kind: 'not'; term: DnsTest };
type Questions = { domains: bigint; types: bigint; yes: bigint; no: bigint };
export type DnsQuestions = readonly Questions[];
const domainFields = ['domain', 'domain_suffix', 'domain_keyword', 'domain_regex'];
const destinationFields = [...domainFields, 'rule_set'];
const requestFields = new Set([...destinationFields, 'query_dnssec']);
const listFields = new Set([...destinationFields, 'response_rcode', 'query_client_subnet', 'inbound', 'network',
  'auth_user', 'protocol', 'source_ip_cidr', 'source_port', 'source_port_range', 'port', 'port_range',
  'process_name', 'process_path', 'process_path_regex', 'package_name', 'package_name_regex', 'user', 'user_id',
  'network_type', 'wifi_ssid', 'wifi_bssid', 'default_interface_address', 'source_mac_address', 'source_hostname',
  'preferred_by', 'ip_cidr', 'response_answer', 'response_ns', 'response_extra']);
export const allQuestions: DnsQuestions = [{ domains: -1n, types: -1n, yes: 0n, no: 0n }];

function combine(kind: 'and' | 'or', tests: DnsTest[]): DnsTest {
  const identity = kind === 'and';
  if (tests.includes(!identity)) return !identity;
  const terms = tests.filter(term => term !== identity);
  if (!terms.length) return identity;
  if (terms.length === 1) return terms[0];
  return { kind, terms };
}

// All literal names split into an apex and its remaining descendants. This finite
// partition covers unnamed subdomains too, without probing representative queries.
export class DnsQuestionMatches {
  private readonly names = new Map<string, number>();
  private readonly suffixes = new Map<string, bigint>();
  private readonly patterns = new Map<string, Flag>();
  private readonly types = new Map<string, bigint>();
  // A repeated opaque predicate must keep its truth value on the same path.
  private readonly flags = new Map<string, bigint>();
  private destinationBits = 0n;

  constructor(rules: readonly { conditions: Obj }[]) {
    const collect = (fields: Obj) => {
      const suffixes = strings(fields.domain_suffix).map(value => value.replace(/^\./, ''));
      for (const name of suffixes) this.suffixes.set(name, 0n);
      for (const name of [...strings(fields.domain), ...suffixes]) {
        if (!this.names.has(name)) this.names.set(name, this.names.size);
      }
      if (Array.isArray(fields.rules)) fields.rules.filter(object).forEach(collect);
    };
    rules.forEach(rule => collect(rule.conditions));
    for (const [name, index] of this.names) {
      const subtree = 3n << BigInt(2 * index);
      let ancestor = name;
      for (;;) {
        const mask = this.suffixes.get(ancestor);
        if (mask !== undefined) this.suffixes.set(ancestor, mask | subtree);
        const dot = ancestor.indexOf('.');
        if (dot === -1) break;
        ancestor = ancestor.slice(dot + 1);
      }
    }
  }

  private flag(key: unknown, destination = false): Flag {
    const bit = this.bit(this.flags, canonical(key));
    if (destination) this.destinationBits |= bit;
    return { kind: 'flag', bit, knownHits: 0n, knownMisses: 0n };
  }

  private bit(table: Map<string, bigint>, key: string): bigint {
    let bit = table.get(key);
    if (bit === undefined) {
      bit = 1n << BigInt(table.size);
      table.set(key, bit);
    }
    return bit;
  }

  private apex(name: string): bigint {
    return 1n << BigInt(2 * this.names.get(name)!);
  }

  private queryTypes(input: Json): DnsTest {
    const types: DnsTest[] = [];
    let mask = 0n;
    for (const value of Array.isArray(input) ? input : [input]) {
      const code = value === 'A' ? 1 : value === 'AAAA' ? 28 : value;
      // An unfamiliar mnemonic may alias a numeric code. Keep its overlap
      // unknown rather than treating two spellings as distinct types.
      if (typeof code === 'number') mask |= this.bit(this.types, String(code));
      else types.push(this.flag(['query_type', code]));
    }
    if (mask) types.push({ kind: 'types', mask });
    return types.length ? combine('or', types) : true;
  }

  private pattern(field: string, value: string): Flag {
    const key = canonical([field, value]);
    const cached = this.patterns.get(key);
    if (cached) return cached;
    const flag = this.flag([field, value], true);
    this.patterns.set(key, flag);
    let matches: (name: string) => boolean;
    if (field === 'domain_keyword') matches = name => name.includes(value);
    else {
      // Invalid drafts still have a possible match, carrying their diagnostic.
      try {
        const compiled = RE2JS.compile(value);
        matches = name => compiled.test(name);
      } catch {
        return flag;
      }
    }
    for (const [name, index] of this.names) {
      const apex = 1n << BigInt(2 * index);
      if (!matches(name)) flag.knownMisses |= apex;
      else {
        flag.knownHits |= apex;
        // Every descendant contains the same literal suffix. A regex match on
        // the apex alone says nothing about the remaining descendants.
        if (field === 'domain_keyword') flag.knownHits |= apex << 1n;
      }
    }
    return flag;
  }

  private destination(fields: Obj): DnsTest {
    const terms: DnsTest[] = [];
    let mask = 0n;
    for (const field of destinationFields) {
      for (const value of strings(fields[field])) {
        if (field === 'domain') mask |= this.apex(value);
        else if (field === 'domain_suffix') {
          const name = value.replace(/^\./, '');
          const subtree = this.suffixes.get(name)!;
          mask |= value.startsWith('.') ? subtree & ~this.apex(name) : subtree;
        } else if (field === 'rule_set') terms.push(this.flag([field, value], true));
        else terms.push(this.pattern(field, value));
      }
    }
    if (mask) terms.push({ kind: 'domains', mask });
    return terms.length ? combine('or', terms) : true;
  }

  compile(predicate: TemplateDnsPredicate | boolean, index: number, conflicts: RuleSetConflicts): DnsTest {
    if (typeof predicate === 'boolean') return predicate;
    if (predicate.kind === 'logical') {
      const term = combine(predicate.mode, predicate.rules.map(child => this.compile(child, index, conflicts)));
      return predicate.invert ? { kind: 'not', term } : term;
    }
    const { invert, query_type: queryType, ...fields } = predicate.conditions;
    const terms: DnsTest[] = [];
    if (queryType !== undefined) terms.push(this.queryTypes(queryType));
    const keys = Object.keys(fields);
    const scoped = predicate.unresolvedRuleSets || strings(fields.rule_set).some(tag => conflicts.has(tag));
    const invalidMatcher = destinationFields.some(key => {
      const value = fields[key];
      return value !== undefined && typeof value !== 'string'
        && !(Array.isArray(value) && value.every(item => typeof item === 'string'));
    }) || (fields.query_dnssec !== undefined && typeof fields.query_dnssec !== 'boolean');
    if (predicate.response || scoped || invalidMatcher || keys.some(key => !requestFields.has(key))
      || (fields.rule_set !== undefined && keys.some(key => domainFields.includes(key)))) {
      if (keys.length || scoped) {
        const normalized = Object.fromEntries(Object.entries(fields).map(([key, value]) =>
          [key, listFields.has(key) && !Array.isArray(value) ? [value] : value]));
        terms.push(this.flag(['native', normalized, predicate.response ?? null, scoped ? index : null]));
      }
    } else {
      if (fields.query_dnssec === true) terms.push(this.flag(['query_dnssec']));
      terms.push(this.destination(fields));
    }
    const term = combine('and', terms);
    return invert === true ? { kind: 'not', term } : term;
  }

  // Prove a common destination using the very same hit/miss operation as the
  // walk. A path constrained only by request type or saved response is not a
  // destination witness. Neither is an assumed overlap of two unrelated sets.
  sharesDestination(source: DnsTest, business: DnsTest, path: DnsQuestions): boolean {
    const impliesBoth = (witness: Questions) => !splitQuestions([witness], source)[1].length
      && !splitQuestions([witness], business)[1].length;
    for (const part of path) {
      if (impliesBoth({ ...allQuestions[0], domains: part.domains })) return true;
      let flags = part.yes & this.destinationBits;
      while (flags) {
        const bit = flags & -flags;
        if (impliesBoth({ ...allQuestions[0], yes: bit })) return true;
        flags ^= bit;
      }
    }
    return false;
  }
}

// Every question entering a rule appears in exactly one of its two results.
// An opaque match retains both possibilities and their opposite assumptions.
export function splitQuestions(input: DnsQuestions, test: DnsTest): [DnsQuestions, DnsQuestions] {
  if (!input.length) return [[], []];
  if (typeof test === 'boolean') return test ? [input, []] : [[], input];
  if (test.kind === 'not') {
    const [hit, miss] = splitQuestions(input, test.term);
    return [miss, hit];
  }
  if (test.kind === 'and' || test.kind === 'or') {
    const and = test.kind === 'and';
    let rest = input;
    const decided: Questions[] = [];
    for (const term of test.terms) {
      const [hit, miss] = splitQuestions(rest, term);
      for (const part of and ? miss : hit) decided.push(part);
      rest = and ? hit : miss;
      if (!rest.length) break;
    }
    return and ? [rest, decided] : [decided, rest];
  }
  const hit: Questions[] = [], miss: Questions[] = [];
  for (const q of input) {
    if (test.kind === 'flag') {
      const possibleHits = q.domains & ~test.knownMisses;
      const possibleMisses = q.domains & ~test.knownHits;
      if (!(q.no & test.bit) && possibleHits) hit.push({ ...q, domains: possibleHits, yes: q.yes | test.bit });
      if (!(q.yes & test.bit) && possibleMisses) miss.push({ ...q, domains: possibleMisses, no: q.no | test.bit });
    } else {
      const key = test.kind, yes = q[key] & test.mask, no = q[key] & ~test.mask;
      if (yes) hit.push({ ...q, [key]: yes });
      if (no) miss.push({ ...q, [key]: no });
    }
  }
  return [hit, miss];
}

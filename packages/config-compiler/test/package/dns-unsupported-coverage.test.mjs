import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate } from '@sing-box-config-manager/config-compiler';
import schema from '../../schemas/sing-box-1.14.4.json' with { type: 'json' };

const evaluate = { rule_set: 'work-sites', action: 'evaluate', server: 'normal' };
const rejections = [
  { rule_set: 'work-sites', action: 'reject' },
  { domain: 'extra.example', action: 'reject' },
];

function expand(rules, {
  id = 'work', ruleSets = ['work-sites'], domain = 'extra.example', domainMatch = 'domain', remote = false, targetSchema = schema,
} = {}) {
  const template = `// @sing-box-version 1.14
{
  "dns": {
    "servers": [
      { "type": "udp", "tag": "normal", "server": "192.0.2.53" },
      { "type": "udp", "tag": "chosen", "server": "192.0.2.54" }
    ],
    "final": "normal",
    "rules": [
      ${rules.map(rule => JSON.stringify(rule)).join(',\n      ')}
      // @user-dns-rules
    ]
  },
  ${remote ? '"http_clients": [{"tag":"downloads"}],' : ''}
  "outbounds": [{ "type": "direct", "tag": "egress" }],
  "route": {
    "rule_set": [${JSON.stringify(remote
      ? { type: 'remote', tag: 'work-sites', url: 'https://rules.example/work.srs', format: 'binary', http_client: 'downloads' }
      : { type: 'inline', tag: 'work-sites', rules: [{ domain: 'inside.example' }] })}],
    "rules": [
      // @user-route-rules
    ]
  }
}`;
  const domains = [{ match: domainMatch, value: domain }];
  return expandTemplate({
    template, platform: 'macos-standalone', target: { version: '1.14.4', schema: targetSchema },
    businesses: [{
      id,
      dns: { ruleSets, domains, action: { type: 'route', server: 'chosen' } },
      route: { domains, action: { type: 'route', outbound: 'egress' } },
    }],
  });
}

function assertDirectExport(expansion, prefix) {
  const exported = expansion.exportConfig();
  assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
  assert.equal(exported.value.version, '1.14.4');
  assert.deepEqual(JSON.parse(exported.value.json).dns.rules.slice(0, prefix.length), prefix);
  return exported;
}

for (const { name, prefix, kind, by, outcomes, option } of [
  { name: 'speculative evaluate leaves coverage unknown for its matched rule set',
    prefix: [{ ...evaluate, speculative: true }, ...rejections], kind: 'partial', by: [2], option: 'speculative',
    outcomes: ['unsupported', 'reject', 'default'] },
  { name: 'race evaluate leaves coverage unknown for its matched rule set',
    prefix: [{ ...evaluate, race: true }, ...rejections], kind: 'partial', by: [2], option: 'race',
    outcomes: ['unsupported', 'reject', 'default'] },
  { name: 'ordinary evaluate reaches the rule set rejection and proves full coverage',
    prefix: [evaluate, ...rejections], kind: 'full', by: [1, 2],
    outcomes: ['reject', 'reject', 'reject', 'default'] },
  { name: 'deleting evaluate renumbers the reachable full coverage sources',
    prefix: rejections, kind: 'full', by: [0, 1], outcomes: ['reject', 'reject', 'default'] },
  { name: 'route-options continues to the reachable full coverage sources',
    prefix: [{ rule_set: 'work-sites', action: 'route-options', disable_cache: true }, ...rejections],
    kind: 'full', by: [1, 2], outcomes: ['reject', 'reject', 'default'] },
]) {
  test(name, () => {
    const expansion = expand(prefix);
    // Export must work directly, without asking for analysis first.
    const exported = assertDirectExport(expansion, prefix);

    const report = expansion.analyzeDns();
    assert.equal(report.status, 'analyzed');
    const branches = [...report.branches()];
    assert.deepEqual(branches.map(({ outcome }) => outcome.kind), outcomes);
    if (kind === 'partial') {
      assert.deepEqual(branches[0].outcome,
        { kind: 'unsupported', rule: 0, action: 'evaluate', option });
      assert.ok(branches.slice(1).every(({ steps }) => steps.some(step =>
        step.kind === 'match' && step.rule === 0 && !step.matched)));
      assert.equal(branches[1].outcome.rule, 2);
      assert.ok(branches.every(({ outcome }) => outcome.kind !== 'reject' || outcome.rule !== 1));
    } else {
      assert.ok(branches.every(({ outcome }) => outcome.kind !== 'route' || outcome.server !== 'chosen'));
    }
    assert.deepEqual(report.coverage.map(({ kind, by, business: { kind: source, id, path }, server }) =>
      ({ kind, by, business: { kind: source, id, path }, server })), [{
      kind, by, business: { kind: 'business', id: 'work', path: '/businesses/0/dns' }, server: 'chosen',
    }]);
    if (kind === 'partial') assert.doesNotMatch(report.coverage[0].message, /无法.*chosen/);
    else assert.match(report.coverage[0].message, /无法.*chosen/);
    assert.deepEqual(expansion.exportConfig(), exported);
  });
}

const voiceDomain = 'a.example';
const evaluateA = { query_type: 'A', action: 'evaluate', server: 'normal', tag: 'first' };
const evaluatedA = { ...evaluateA, domain: voiceDomain };
const speculativeA = { ...evaluatedA, speculative: true };
const unsupported = { kind: 'unsupported', rule: 0, action: 'evaluate', option: 'speculative' };
const reject = { kind: 'reject', rule: 1, method: 'default', skipsFrom: 2 };

function matchesQuery(predicate, name, queryType, dnssecRequested) {
  if (predicate.kind === 'logical') {
    assert.equal(predicate.invert, false);
    const matches = predicate.rules.map(child => matchesQuery(child, name, queryType, dnssecRequested));
    return predicate.mode === 'and' ? matches.every(Boolean) : matches.some(Boolean);
  }
  const { domain, domain_suffix: suffix, query_type: guard, query_dnssec: dnssec, invert } = predicate.conditions;
  const matched = (domain === undefined || domain === name)
    && (suffix === undefined || name === suffix || name.endsWith(suffix.startsWith('.') ? suffix : `.${suffix}`))
    && (guard === undefined || guard === queryType) && (dnssec === undefined || dnssec === dnssecRequested);
  return invert ? !matched : matched;
}

for (const { name, first, forA, forAAAA, kind, evaluated = false } of [
  { name: 'speculative A query on the business domain', first: speculativeA,
    forA: unsupported, forAAAA: reject, kind: 'partial' },
  { name: 'ordinary A query on the business domain', first: evaluatedA,
    forA: reject, forAAAA: reject, kind: 'full', evaluated: true },
  { name: 'speculative query on the business domain without a query-type guard',
    first: { domain: 'a.example', action: 'evaluate', server: 'normal', tag: 'first', speculative: true },
    forA: unsupported, forAAAA: unsupported },
  { name: 'speculative A query on a different domain', first: { ...speculativeA, domain: 'b.example' },
    forA: reject, forAAAA: reject, kind: 'full' },
  { name: 'a DNSSEC guard still leaves the speculative A query unknown',
    first: { ...speculativeA, query_dnssec: true }, forA: unsupported, forAAAA: reject, kind: 'partial' },
  { name: 'a matching domain suffix still leaves the speculative A query unknown',
    first: { ...evaluateA, speculative: true, domain_suffix: '.example' },
    forA: unsupported, forAAAA: reject, kind: 'partial' },
  { name: 'a disjoint domain suffix leaves the rejection fully proven',
    first: { ...evaluateA, speculative: true, domain_suffix: '.other.example' },
    forA: reject, forAAAA: reject, kind: 'full' },
  { name: 'an inverted AAAA query-type condition leaves the A query unknown',
    first: { ...evaluateA, query_type: 'AAAA', invert: true, speculative: true },
    forA: unsupported, forAAAA: reject, kind: 'partial' },
  { name: 'an inverted condition that always matches leaves no coverage',
    first: { ...speculativeA, domain: 'b.example', invert: true }, forA: unsupported, forAAAA: unsupported },
  { name: 'a logical OR can require the query type on the business domain',
    first: { action: 'evaluate', server: 'normal', tag: 'first', speculative: true,
      type: 'logical', mode: 'or', rules: [{ domain: 'a.example', query_type: 'A' }, { domain: 'b.example' }] },
    forA: unsupported, forAAAA: reject, kind: 'partial' },
  { name: 'a logical AND still leaves the speculative A query unknown',
    first: { action: 'evaluate', server: 'normal', tag: 'first', speculative: true,
      type: 'logical', mode: 'and', rules: [{ domain: 'a.example' }, { query_type: 'A' }] },
    forA: unsupported, forAAAA: reject, kind: 'partial' },
]) {
  test(name, () => assertQueryCoverage(first, [
    { type: 'A', outcome: forA, evaluated },
    { type: 'AAAA', outcome: forAAAA },
  ], kind));
}

function assertQueryCoverage(first, queries, kind, { domainMatch = 'domain', domain = voiceDomain } = {}) {
  const prefix = [first, { [domainMatch]: domain, action: 'reject' }];
  const expansion = expand(prefix, { id: 'voice', ruleSets: [], domain, domainMatch });
  const exported = assertDirectExport(expansion, prefix);

  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  const branches = [...report.branches()];
  for (const { name = voiceDomain, type, dnssec = true, outcome: expected, evaluated = false } of queries) {
    const question = `${name} ${type} (DNSSEC requested: ${dnssec})`;
    const reachable = branches.filter(({ steps }) => steps.every(step => step.kind !== 'match'
      || step.matched === matchesQuery(step.predicate, name, type, dnssec)));
    assert.ok(reachable.length, question);
    for (const { outcome, steps } of reachable) {
      assert.deepEqual(outcome, expected, question);
      assert.deepEqual(steps.filter(step => step.kind === 'evaluate').map(step => step.query),
        evaluated ? [{ rule: 0, server: 'normal', tag: 'first' }] : [], question);
    }
  }
  assert.deepEqual(report.coverage.map(({ kind, by, business: { id }, server }) => ({ kind, by, id, server })),
    kind ? [{ kind, by: [1], id: 'voice', server: 'chosen' }] : []);
  if (kind === 'partial') assert.doesNotMatch(report.coverage[0].message, /无法.*chosen/);
  if (kind === 'full') assert.match(report.coverage[0].message, /无法.*chosen/);
  assert.deepEqual(expansion.exportConfig(), exported);
  return branches;
}

const ordinaryQuery = { domain: voiceDomain, action: 'evaluate', server: 'normal', tag: 'first' };
const dnssecQuery = { ...ordinaryQuery, query_dnssec: true };
const speculativeDnssecQuery = { ...dnssecQuery, speculative: true };

for (const { name, first, withDnssec, withoutDnssec, kind, evaluated } of [
  { name: 'a speculative query guarded only by DNSSEC leaves partial coverage',
    first: speculativeDnssecQuery, withDnssec: unsupported, withoutDnssec: reject, kind: 'partial' },
  { name: 'adding an A query-type guard still leaves partial coverage',
    first: { ...speculativeDnssecQuery, query_type: 'A' }, withDnssec: unsupported, withoutDnssec: reject, kind: 'partial' },
  { name: 'ordinary DNSSEC evaluation reaches the rejection and proves full coverage',
    first: dnssecQuery, withDnssec: reject, withoutDnssec: reject, kind: 'full', evaluated: true },
  { name: 'removing the DNSSEC guard leaves both A queries unknown',
    first: { ...ordinaryQuery, speculative: true }, withDnssec: unsupported, withoutDnssec: unsupported },
]) {
  test(name, () => assertQueryCoverage(first, [
    { type: 'A', dnssec: true, outcome: withDnssec, evaluated },
    { type: 'A', dnssec: false, outcome: withoutDnssec },
  ], kind));
}

test('a rejection before the query-type guard already covers the business domain', () => {
  const prefix = [{ domain: voiceDomain, action: 'reject' }, speculativeA];
  const expansion = expand(prefix, { id: 'voice', ruleSets: [], domain: voiceDomain });
  const exported = assertDirectExport(expansion, prefix);
  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual(report.coverage.map(({ kind, by }) => ({ kind, by })), [{ kind: 'full', by: [0] }]);
  assert.deepEqual([...report.branches()].map(({ outcome }) => outcome.kind), ['reject', 'default']);
  assert.deepEqual(expansion.exportConfig(), exported);
});

test('an exact query-type guard outside the business suffix does not trim its coverage', () => {
  const prefix = [{ ...speculativeA, domain: 'b.example.net' }, { domain_suffix: '.example.com', action: 'reject' }];
  const expansion = expand(prefix, { id: 'voice', ruleSets: [], domain: '.example.com', domainMatch: 'domain_suffix' });
  const exported = assertDirectExport(expansion, prefix);
  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual(report.coverage.map(({ kind, by }) => ({ kind, by })), [{ kind: 'full', by: [1] }]);
  assert.deepEqual(expansion.exportConfig(), exported);
});

const businessSuffix = { domainMatch: 'domain_suffix', domain: 'example.com' };
const exactEvaluation = { ...ordinaryQuery, domain: 'a.example.com' };
const speculativeExact = { ...exactEvaluation, speculative: true };

for (const { name, first, forExactName, forOtherName, kind, evaluated } of [
  { name: 'a speculative query for one exact domain leaves the business suffix partially covered',
    first: speculativeExact, forExactName: unsupported, forOtherName: reject, kind: 'partial' },
  { name: 'ordinary evaluation for one exact domain allows full coverage of the business suffix',
    first: exactEvaluation, forExactName: reject, forOtherName: reject, kind: 'full', evaluated: true },
  { name: 'a speculative query outside the business suffix allows full coverage',
    first: { ...speculativeExact, domain: 'a.example.org' }, forExactName: reject, forOtherName: reject, kind: 'full' },
  { name: 'a speculative query for the entire business suffix leaves no proven coverage',
    first: { domain_suffix: businessSuffix.domain, action: 'evaluate', server: 'normal', tag: 'first', speculative: true },
    forExactName: unsupported, forOtherName: unsupported },
]) {
  test(name, () => assertQueryCoverage(first, [
    { name: 'a.example.com', type: 'A', outcome: forExactName, evaluated },
    { name: 'b.example.com', type: 'A', outcome: forOtherName },
  ], kind, businessSuffix));
}

test('an earlier rejection of the exact domain keeps the speculative query from affecting suffix coverage', () => {
  const prefix = [
    { domain: 'a.example.com', action: 'reject' },
    speculativeExact,
    { domain_suffix: businessSuffix.domain, action: 'reject' },
  ];
  const expansion = expand(prefix, { id: 'voice', ruleSets: [], ...businessSuffix });
  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  const branches = [...report.branches()];
  assert.deepEqual(branches.map(({ outcome }) => outcome.kind), ['reject', 'reject', 'default']);
  assert.deepEqual(report.coverage.map(({ kind }) => kind), ['full']);
});

for (const { firstSuffix, exactDomain = 'a.example.com', outcome, kind } of [
  { firstSuffix: 'a.example.com', outcome: 'reject', kind: 'full' },
  { firstSuffix: '.example.com', outcome: 'reject', kind: 'full' },
  { firstSuffix: 'sub.example.com', exactDomain: 'a.sub.example.com', outcome: 'reject', kind: 'full' },
  { firstSuffix: '.a.example.com', outcome: 'unsupported', kind: 'partial' },
]) {
  test(`counts a speculative exact-domain stop only if the earlier suffix ${firstSuffix} misses`, () => {
    const prefix = [
      { domain_suffix: firstSuffix, action: 'reject' },
      { ...speculativeExact, domain: exactDomain },
      { domain_suffix: businessSuffix.domain, action: 'reject' },
    ];
    const expansion = expand(prefix, { id: 'voice', ruleSets: [], ...businessSuffix });
    const report = expansion.analyzeDns();
    assert.equal(report.status, 'analyzed');
    const reachable = [...report.branches()].filter(({ steps }) => steps.every(step => step.kind !== 'match'
      || step.matched === matchesQuery(step.predicate, exactDomain, 'A', false)));
    assert.deepEqual(reachable.map(branch => branch.outcome.kind), [outcome]);
    assert.deepEqual(report.coverage.map(coverage => coverage.kind), [kind]);
  });
}

test('a speculative query on the apex leaves full coverage of a subdomain-only suffix', () => {
  assertQueryCoverage({ ...speculativeExact, domain: 'example.com' }, [
    { name: 'a.example.com', type: 'A', outcome: reject },
    { name: 'b.example.com', type: 'A', outcome: reject },
  ], 'full', { domainMatch: 'domain_suffix', domain: '.example.com' });
});

const nestedBusiness = { domainMatch: 'domain_suffix', domain: 'voice.example.com' };
const usVoice = 'service.us.voice.example.com';
const euVoice = 'service.eu.voice.example.com';

for (const { name, suffix, speculative = true, us, eu, kind, allStop = false } of [
  { name: 'a narrower suffix leaves a proven rejection outside the unknown subtree',
    suffix: 'us.voice.example.com', us: unsupported, eu: reject, kind: 'partial' },
  { name: 'a broader suffix stops the entire business before the rejection',
    suffix: 'example.com', us: unsupported, eu: unsupported, allStop: true },
  { name: 'ordinary evaluation on the narrower suffix reaches the rejection',
    suffix: 'us.voice.example.com', speculative: false, us: reject, eu: reject, kind: 'full' },
  { name: 'a disjoint suffix leaves the whole business covered by the rejection',
    suffix: 'other.example.com', us: reject, eu: reject, kind: 'full' },
  { name: 'an equal suffix leaves no reachable rejection for the business',
    suffix: nestedBusiness.domain, us: unsupported, eu: unsupported, allStop: true },
]) {
  test(name, () => {
    const first = { domain_suffix: suffix, action: 'evaluate', server: 'normal', tag: 'first',
      ...(speculative && { speculative: true }) };
    const branches = assertQueryCoverage(first, [
      { name: usVoice, type: 'A', outcome: us, evaluated: !speculative },
      { name: euVoice, type: 'A', outcome: eu },
    ], kind, nestedBusiness);
    if (allStop) assert.ok(branches.every(({ outcome }) => outcome.kind !== 'reject'));
  });
}

test('only attributes the reachable part of a business when an earlier sibling rule already terminated', () => {
  const expansion = expand([
    { domain_suffix: 'eu.voice.example.com', action: 'reject' },
    { domain_suffix: 'example.com', action: 'evaluate', server: 'normal', tag: 'first', speculative: true },
    { domain_suffix: nestedBusiness.domain, action: 'reject' },
  ], { id: 'voice', ruleSets: [], ...nestedBusiness });
  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual(report.coverage.map(({ kind, by }) => ({ kind, by })), [{ kind: 'partial', by: [0] }]);
  assert.ok([...report.branches()].every(({ outcome }) => outcome.kind !== 'reject' || outcome.rule === 0));
});

test('a subdomain-only unknown stop leaves the suffix apex to the rejection', () => {
  const first = { domain_suffix: '.voice.example.com', action: 'evaluate', server: 'normal', speculative: true };
  assertQueryCoverage(first, [
    { name: nestedBusiness.domain, type: 'A', outcome: reject },
    { name: usVoice, type: 'A', outcome: unsupported },
  ], 'partial', nestedBusiness);
});

// Independent witnesses for the same branch and coverage contract. Membership
// of the downloaded set is an explicit hypothesis, never read by the compiler.
for (const [label, condition, hit] of [
  ['exact', { domain: usVoice }, name => name === usVoice],
  ['regex', { domain_regex: '^service[.]us[.]voice[.]example[.]com$' }, name => name === usVoice],
  ['keyword', { domain_keyword: '.us.' }, name => name.includes('.us.')],
  ['remote set', { rule_set: 'work-sites' }, (_name, member) => member],
]) {
  for (const option of [null, 'speculative', 'race']) {
    test(`business coverage agrees with terminal branches for ${label} and ${option ?? 'ordinary evaluate'}`, () => {
      const prefix = [{ ...condition, action: 'evaluate', server: 'normal', ...(option && { [option]: true }) },
        { domain_suffix: nestedBusiness.domain, action: 'reject' }];
      const expansion = expand(prefix, { ...nestedBusiness, id: 'voice', ruleSets: [], remote: label === 'remote set' });
      const before = assertDirectExport(expansion, prefix);
      const report = expansion.analyzeDns();
      assert.equal(report.status, 'analyzed');
      const branches = [...report.branches()];
      for (const [name, member] of [[usVoice, true], [euVoice, false]]) {
        const first = hit(name, member);
        const outcomes = branches.filter(b => b.steps.every(step => step.kind !== 'match'
          || step.matched === (step.rule === 0 ? first : true))).map(b => [b.outcome.kind, b.outcome.rule]);
        assert.ok(outcomes.length);
        for (const outcome of outcomes) assert.deepEqual(outcome, first && option ? ['unsupported', 0] : ['reject', 1]);
      }
      assert.deepEqual(report.coverage.map(c => [c.kind, c.by, c.business.id, c.server]),
        [[option ? 'partial' : 'full', [1], 'voice', 'chosen']]);
      assert.deepEqual(expansion.exportConfig(), before);
    });
  }
}

test('only reachable terminal branches contribute a source after a repeated opaque condition', () => {
  const gate = { rule_set: 'work-sites' };
  const prefix = [{ ...gate, action: 'evaluate', speculative: true, server: 'normal' },
    { ...gate, action: 'reject' }, { domain_suffix: nestedBusiness.domain, action: 'reject' }];
  const expansion = expand(prefix, { ...nestedBusiness, id: 'voice', ruleSets: [], remote: true });
  const before = assertDirectExport(expansion, prefix);
  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.ok([...report.branches()].every(b => b.outcome.rule !== 1));
  assert.deepEqual(report.coverage.map(c => [c.kind, c.by]), [['partial', [2]]]);
  assert.deepEqual(expansion.exportConfig(), before);
});

test('coverage can skip unobserved answers while branches still expose each evaluate step', () => {
  const prefix = Array.from({ length: 40 }, (_, i) => ({ action: 'evaluate', server: 'normal', tag: 'q' + i }));
  prefix.push({ match_response: 'q39', action: 'route-options', disable_cache: true },
    { domain_suffix: nestedBusiness.domain, action: 'reject' });
  const report = expand(prefix, { ...nestedBusiness, id: 'voice', ruleSets: [] }).analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual(report.coverage.map(c => [c.kind, c.by]), [['full', [41]]]);
  assert.equal(report.branches().next().value.steps.filter(s => s.kind === 'evaluate').length, 40);
});

for (const [condition, business, expected] of [
  [{ domain_regex: '^service[.]us[.]voice[.]example[.]com$' }, { domainMatch: 'domain', domain: usVoice }, []],
  [{ domain_regex: '^service[.]us[.]voice[.]example[.]com$' }, { domainMatch: 'domain', domain: euVoice }, ['full']],
  [{ domain_keyword: 'voice.example.com' }, nestedBusiness, []],
]) {
  test(`a known ${business.domain} match or miss also constrains its pattern branch ${JSON.stringify(condition)}`, () => {
    const prefix = [{ ...condition, action: 'evaluate', server: 'normal', speculative: true },
      { [business.domainMatch]: business.domain, action: 'reject' }];
    const report = expand(prefix, { ...business, id: 'voice', ruleSets: [] }).analyzeDns();
    assert.equal(report.status, 'analyzed');
    assert.deepEqual(report.coverage.map(c => c.kind), expected);
    assert.equal([...report.branches()].some(b => b.outcome.kind === 'reject'), expected.length > 0);
  });
}

const witnessGrids = [
  {
    name: 'every full DNS coverage report handles every concrete business witness at a listed source',
    exact: usVoice, other: euVoice, keyword: '.us.', regex: '^service[.]us[.]voice[.]example[.]com$',
  },
  {
    name: 'full DNS coverage agrees with concrete requests for the suffix apex and its immediate children',
    exact: 'us.voice.example.com', other: 'eu.voice.example.com', keyword: 'us.', regex: '^us[.]voice[.]example[.]com$',
  },
];

function verifyWitnessGrid(t, { exact, other, keyword, regex }) {
  // Full Schema cases above check export. This grid computes matches independently
  // for concrete requests, including both possible answers for remote set membership.
  const suffix = nestedBusiness.domain;
  const conditions = [
    [{ domain: exact }, q => q.name === exact],
    [{ domain_suffix: suffix }, q => q.name === suffix || q.name.endsWith('.' + suffix)],
    [{ domain_keyword: keyword }, q => q.name.includes(keyword)],
    [{ domain_regex: regex }, q => q.name === exact],
    [{ rule_set: 'work-sites' }, q => q.member],
    [{ query_type: 'A' }, q => q.type === 'A'],
    [{ query_dnssec: true }, q => q.dnssec],
    [{ domain: 'outside.test' }, q => q.name === 'outside.test'],
  ];
  const questions = [];
  for (const name of [exact, other, suffix]) {
    for (const member of [false, true]) {
      for (const type of ['A', 'AAAA']) {
        for (const dnssec of [false, true]) questions.push({ name, member, type, dnssec });
      }
    }
  }

  let configurations = 0;
  let requests = 0;
  let fullyCovered = 0;
  function verify(prefix, matchers, business) {
    const expansion = expand(prefix, { ...business, id: 'voice', ruleSets: [], remote: true, targetSchema: true });
    const before = assertDirectExport(expansion, prefix);
    const report = expansion.analyzeDns();
    assert.equal(report.status, 'analyzed');
    const branches = [...report.branches()];
    const [coverage] = report.coverage;
    if (coverage) {
      assert.equal(report.coverage.length, 1);
      assert.equal(coverage.business.id, 'voice');
      assert.equal(coverage.server, 'chosen');
    }

    const outcomes = [...prefix.map(rule => rule.action === 'reject' ? 'reject' : 'unsupported'), 'route'];
    for (const query of questions) {
      if (business.domainMatch === 'domain' && query.name !== business.domain) continue;
      const matches = [...matchers.map(matcher => matcher(query)), true];
      const first = matches.indexOf(true);
      const context = JSON.stringify({ prefix, business, query, first, expected: outcomes[first], coverage });
      const observed = branches.filter(({ steps }) => steps.every(step =>
        step.kind !== 'match' || step.matched === matches[step.rule]));
      assert.ok(observed.length, context);
      for (const { outcome } of observed) {
        assert.equal(outcome.rule, first, context);
        assert.equal(outcome.kind, outcomes[first], context);
        if (coverage?.kind === 'full') {
          assert.equal(outcome.kind, 'reject', context);
          assert.ok(coverage.by.includes(outcome.rule), context);
        }
      }
      requests++;
    }
    assert.deepEqual(expansion.exportConfig(), before);
    if (coverage?.kind === 'full') fullyCovered++;
    configurations++;
  }

  for (const [gate, gateMatches] of conditions) {
    for (const [reject, rejectMatches] of conditions) {
      const stop = { ...gate, action: 'evaluate', server: 'normal', speculative: true };
      const deny = { ...reject, action: 'reject' };
      for (const business of [nestedBusiness, { domainMatch: 'domain', domain: exact }]) {
        verify([stop, deny], [gateMatches, rejectMatches], business);
        verify([deny, stop], [rejectMatches, gateMatches], business);
      }
    }
  }
  assert.equal(configurations, 256);
  assert.equal(requests, 4096);
  assert.ok(fullyCovered > 0, 'the grid must exercise full coverage');
  t.diagnostic(`${configurations} configurations, ${requests} requests, ${fullyCovered} fully covered`);
}

for (const grid of witnessGrids) {
  test(grid.name, t => verifyWitnessGrid(t, grid));
}

for (const [label, children] of [
  ['identical domains', [{ domain: usVoice }, { domain: usVoice }]],
  ['overlapping lists', [{ domain: [usVoice, euVoice] }, { domain: [usVoice, 'outside.test'] }]],
  ['shared rule set in both OR arms', ['left.test', 'right.test'].map(name => ({
    type: 'logical', mode: 'or', rules: [{ rule_set: 'work-sites' }, { domain: name }],
  }))],
]) {
  test(`coverage uses the shared result for a conjunction of ${label}`, () => {
    const prefix = [{ type: 'logical', mode: 'and', rules: children, action: 'reject' }];
    const sets = label.startsWith('shared') ? ['work-sites'] : [];
    const expansion = expand(prefix, { id: 'voice', ruleSets: sets, domain: sets.length ? 'uncovered.test' : usVoice });
    const before = assertDirectExport(expansion, prefix);
    const report = expansion.analyzeDns();
    assert.deepEqual(report.coverage.map(c => [c.kind, c.by]), [[sets.length ? 'partial' : 'full', [0]]]);
    assert.equal([...report.branches()].some(b => b.outcome.server === 'chosen'), sets.length > 0);
    assert.deepEqual(expansion.exportConfig(), before);
  });
}

test('a missed opaque native condition cannot match again under a singleton-array spelling', () => {
  const prefix = [{ source_ip_cidr: ['10.0.0.0/8'], domain: usVoice, action: 'reject' },
    { source_ip_cidr: '10.0.0.0/8', domain: [usVoice], action: 'reject' }];
  const expansion = expand(prefix, { id: 'voice', ruleSets: [], domain: usVoice });
  const before = assertDirectExport(expansion, prefix);
  const report = expansion.analyzeDns();
  assert.ok([...report.branches()].every(b => b.outcome.rule !== 1));
  assert.ok(report.coverage.every(c => !c.by.includes(1)));
  assert.deepEqual(expansion.exportConfig(), before);
});

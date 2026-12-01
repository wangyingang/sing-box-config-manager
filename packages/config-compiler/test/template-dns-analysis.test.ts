import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate } from '../src/index.js';
import { ecsInput, ecsTemplate } from './template-ecs-fixture.js';

const dnsCoverageTemplate = `// @sing-box-version 1.14
{
  "dns": {
    "servers": [
      { "type": "udp", "tag": "dns-default", "server": "192.0.2.53" },
      { "type": "udp", "tag": "dns-business", "server": "192.0.2.54" }
    ],
    "rules": [
      { "domain": "ok.example", "action": "reject" }
      // @user-dns-rules
    ]
  },
  "outbounds": [{ "type": "direct", "tag": "direct" }],
  "route": {
    "rules": [
      // @user-route-rules
    ]
  }
}`;

function expandDnsCoverage(domains: readonly string[], template = dnsCoverageTemplate) {
  return expandTemplate({
    ...ecsInput, template,
    businesses: [{
      id: 'work',
      dns: { domains: domains.map(value => ({ value, match: 'domain' })),
        action: { type: 'route', server: 'dns-business' } },
      route: { domains: [{ value: 'ok.example', match: 'domain' }], action: { type: 'route', outbound: 'direct' } },
    }],
  });
}

test('identifies the template rejection and DNS server selection of a fully covered business', () => {
  const expansion = expandDnsCoverage(['ok.example']);
  const exported = expansion.exportConfig();
  assert.ok(exported.ok, JSON.stringify(exported.diagnostics));

  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.equal(report.coverage.length, 1);
  const [coverage] = report.coverage;
  assert.equal(coverage.kind, 'full');
  assert.equal(coverage.business.id, 'work');
  assert.equal(coverage.business.path, '/businesses/0/dns');
  assert.equal(coverage.server, 'dns-business');
  assert.deepEqual(coverage.by, [0]);
  const blocker = report.rules[coverage.by[0]];
  assert.deepEqual(blocker.source, { kind: 'template', location: { path: '/dns/rules/0', line: 9, column: 7 } });
  assert.equal(blocker.action.action, 'reject');
  assert.ok([...report.branches()].every(({ outcome }) => outcome.kind !== 'route' || outcome.server !== 'dns-business'));
  assert.deepEqual(expansion.exportConfig(), exported);
});

test('reports partial coverage and preserves DNS server selection for an uncovered domain', () => {
  const expansion = expandDnsCoverage(['ok.example', 'other.example']);
  const exported = expansion.exportConfig();
  assert.ok(exported.ok, JSON.stringify(exported.diagnostics));

  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual(report.coverage.map(({ kind, by, business, server }) => ({ kind, by, id: business.id, server })), [
    { kind: 'partial', by: [0], id: 'work', server: 'dns-business' },
  ]);
  const branches = [...report.branches()];
  assert.ok(branches.some(({ outcome }) => outcome.kind === 'reject' && outcome.rule === 0));
  assert.deepEqual(branches.filter(({ outcome }) => outcome.kind === 'route'), [{
    steps: [
      { kind: 'match', rule: 0, predicate: { kind: 'native', conditions: { domain: 'ok.example' } }, matched: false },
      { kind: 'match', rule: 1, predicate: { kind: 'native', conditions: { domain: ['ok.example', 'other.example'] } }, matched: true },
    ],
    outcome: { kind: 'route', rule: 1, server: 'dns-business', skipsFrom: 2 },
  }]);
  assert.deepEqual(expansion.exportConfig(), exported);
});

test('attributes full coverage across earlier exact-domain rules without a contradictory DNS branch', () => {
  const template = dnsCoverageTemplate.replace('{ "domain": "ok.example", "action": "reject" }',
    '{ "domain": "ok.example", "action": "reject" },\n      { "domain": "other.example", "action": "reject" }');
  const expansion = expandDnsCoverage(['other.example', 'ok.example'], template);
  assert.ok(expansion.exportConfig().ok, JSON.stringify(expansion.diagnostics));
  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual(report.coverage.map(({ kind, by }) => ({ kind, by })), [{ kind: 'full', by: [0, 1] }]);
  assert.ok([...report.branches()].every(({ outcome }) => outcome.kind !== 'route'));
});

test('includes an unguarded respond in coverage even when its saved answer may be absent', () => {
  const template = dnsCoverageTemplate.replace('{ "domain": "ok.example", "action": "reject" }',
    `{ "action": "evaluate", "server": "dns-default" },
      { "domain": "other.example", "action": "respond" },
      { "domain": "ok.example", "action": "reject" }`);
  const expansion = expandDnsCoverage(['other.example', 'ok.example'], template);
  assert.ok(expansion.exportConfig().ok, JSON.stringify(expansion.diagnostics));
  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual(report.coverage.map(({ kind, by }) => ({ kind, by })), [{ kind: 'full', by: [1, 2] }]);
  const outcomes = [...report.branches()].map(({ outcome }) => outcome.kind);
  assert.ok(outcomes.includes('respond'));
  assert.ok(outcomes.includes('missing-response'));
  assert.ok(!outcomes.includes('route'));
});

test('finds an exact-domain blocker with a disabled guard and an unconditional blocker for the rest', () => {
  const template = dnsCoverageTemplate.replace('{ "domain": "ok.example", "action": "reject" }',
    `{ "domain": "ok.example", "query_dnssec": false, "action": "reject" },
      { "action": "predefined", "rcode": "REFUSED" }`);
  const expansion = expandDnsCoverage(['other.example', 'ok.example'], template);
  assert.ok(expansion.exportConfig().ok, JSON.stringify(expansion.diagnostics));
  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual(report.coverage.map(({ kind, by }) => ({ kind, by })), [{ kind: 'full', by: [0, 1] }]);
  assert.deepEqual([...report.branches()].map(({ outcome }) => outcome.kind), ['reject', 'predefined']);
});

test('keeps a DNS business reachable after an evaluate or a query-type guarded rejection', () => {
  for (const action of ['"action": "evaluate", "server": "dns-default", "tag": "early"',
    '"action": "reject", "query_type": "A"']) {
    const template = dnsCoverageTemplate.replace('"action": "reject"', action);
    const expansion = expandDnsCoverage(['ok.example'], template);
    assert.ok(expansion.exportConfig().ok, JSON.stringify(expansion.diagnostics));
    const report = expansion.analyzeDns();
    assert.equal(report.status, 'analyzed');
    assert.deepEqual(report.coverage, []);
    assert.ok([...report.branches()].some(({ outcome }) => outcome.kind === 'route' && outcome.server === 'dns-business'));
  }
});

test('explains the second query, saved answers and early returns in final DNS order', () => {
  for (const [first, second] of [['first-answer', 'second-answer'], ['before-ecs', 'after-ecs']]) {
    const expanded = expandTemplate({
      ...ecsInput,
      template: ecsTemplate.replaceAll('first-answer', first).replaceAll('second-answer', second),
      settings: { ecsEnabled: true },
      trustedEcsSubnet: '223.5.5.0/24',
    });
    const report = expanded.analyzeDns();
    assert.equal(report.status, 'analyzed');
    const branches = [...report.branches()];
    assert.equal(report.rules[2].action.client_subnet, '223.5.5.0/24');

    const adopted = branches.find(({ outcome }) => outcome.kind === 'respond' && outcome.query.rule === 2);
    assert.ok(adopted);
    assert.deepEqual(adopted, {
      steps: [
        { kind: 'match', rule: 0, predicate: { kind: 'native', conditions: { domain: 'github.com' } }, matched: false },
        { kind: 'evaluate', query: { rule: 1, server: 'dns-proxy', tag: first }, available: true },
        {
          kind: 'match', rule: 2, matched: true,
          predicate: {
            kind: 'native', conditions: { query_type: 'A', response_rcode: 'NOERROR', rule_set: 'china-ips' },
            response: { rule: 1, server: 'dns-proxy', tag: first },
          },
        },
        { kind: 'evaluate', query: { rule: 2, server: 'dns-proxy', tag: second }, available: true },
        {
          kind: 'match', rule: 3, matched: true,
          predicate: {
            kind: 'native', conditions: { response_rcode: 'NOERROR', rule_set: 'china-ips' },
            response: { rule: 2, server: 'dns-proxy', tag: second },
          },
        },
      ],
      outcome: { kind: 'respond', rule: 3, query: { rule: 2, server: 'dns-proxy', tag: second }, skipsFrom: 4 },
    });

    const firstReturns = branches.filter(({ outcome }) => outcome.kind === 'respond' && outcome.query.rule === 1);
    assert.deepEqual(firstReturns.map(({ outcome }) => outcome), Array(3).fill({
      kind: 'respond', rule: 4, query: { rule: 1, server: 'dns-proxy', tag: first }, skipsFrom: 5,
    }));
    assert.ok(firstReturns.some(({ steps }) => steps.some(s => s.kind === 'match' && s.rule === 2 && !s.matched)
      && !steps.some(s => s.kind === 'evaluate' && s.query.rule === 2)));
    assert.ok(firstReturns.some(({ steps }) => steps.some(s => s.kind === 'evaluate' && s.query.rule === 2 && !s.available)));
    assert.ok(firstReturns.some(({ steps }) => steps.some(s => s.kind === 'match' && s.rule === 3 && !s.matched)));
    assert.ok(branches.some(({ outcome, steps }) => outcome.kind === 'predefined' && outcome.rcode === 'SERVFAIL'
      && steps.some(s => s.kind === 'evaluate' && s.query.rule === 1 && !s.available)
      && !steps.some(s => s.kind === 'evaluate' && s.query.rule === 2)));
  }
});

test('without trusted ECS a saved response can be returned regardless of RCODE', () => {
  for (const [ecsEnabled, trustedEcsSubnet] of [[true, null], [false, '223.5.5.0/24']] as const) {
    const expanded = expandTemplate({ ...ecsInput, settings: { ecsEnabled }, trustedEcsSubnet });
    const exported = expanded.exportConfig();
    assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
    const config = JSON.parse(exported.value.json);
    assert.deepEqual(config.route.rules[0].rule_set, 'china-ips');
    assert.deepEqual(config.route.rule_set.map((set: { tag: string }) => set.tag), ['china-ips']);

    const report = expanded.analyzeDns();
    assert.equal(report.status, 'analyzed');
    const branches = [...report.branches()];
    assert.deepEqual(report.rules.map(({ action }) => action.action), ['route', 'evaluate', 'respond', 'predefined']);
    assert.deepEqual(report.rules[2].conditions, { match_response: 'first-answer' });
    assert.deepEqual(branches.map(({ outcome, steps }) => ({
      outcome,
      availability: steps.filter(step => step.kind === 'evaluate').map(step => step.available),
    })), [
      { outcome: { kind: 'route', rule: 0, server: 'dns-proxy', skipsFrom: 1 }, availability: [] },
      {
        outcome: { kind: 'respond', rule: 2, query: { rule: 1, server: 'dns-proxy', tag: 'first-answer' }, skipsFrom: 3 },
        availability: [true],
      },
      { outcome: { kind: 'predefined', rule: 3, rcode: 'SERVFAIL', skipsFrom: 4 }, availability: [false] },
    ]);
    assert.deepEqual(expanded.exportConfig(), exported);
  }
});

test('stops a matching invalid DNS business at its insertion and continues the branch that misses', () => {
  const expanded = expandTemplate({
    ...ecsInput,
    template: ecsTemplate.replace('      { "domain": "github.com"', '      // @user-dns-rules\n      { "domain": "github.com"'),
    businesses: [{
      id: 'voice',
      dns: { domains: [{ value: 'voice.example' }], action: { type: 'route', server: 'missing-dns' } },
      route: { domains: [{ value: 'voice.example' }], action: { type: 'route', outbound: 'missing-outbound' } },
    }],
  });
  const report = expanded.analyzeDns();
  assert.equal(report.status, 'analyzed');
  const branches = [...report.branches()];
  assert.deepEqual(report.rules[0].source, expanded.preview.dns[0].source);
  const matched = branches.find(({ outcome }) => outcome.kind === 'invalid-rule');
  assert.ok(matched?.outcome.kind === 'invalid-rule');
  assert.equal(matched.outcome.rule, 0);
  assert.ok(matched.outcome.diagnostics.some(diagnostic => diagnostic.code === 'BUSINESS_DNS_SERVER_INVALID'
    && diagnostic.business?.id === 'voice' && diagnostic.path === '/businesses/0/dns/action/server'
    && diagnostic.line !== undefined));
  assert.ok(matched.outcome.diagnostics.every(diagnostic => !diagnostic.path.startsWith('/businesses/0/route')));
  assert.equal(matched.steps.length, 1);
  assert.ok(branches.some(({ steps, outcome }) => outcome.kind === 'respond'
    && steps[0].kind === 'match' && !steps[0].matched));
  assert.equal(expanded.exportConfig().ok, false);
});

test('reports uncertainty at a matched unsupported action and still explains the missed branch', () => {
  const expanded = expandTemplate({
    ...ecsInput,
    target: { ...ecsInput.target, schema: true },
    template: ecsTemplate.replace('"action": "route", "server": "dns-proxy"', '"action": "future-action"'),
  });
  const before = expanded.exportConfig();
  assert.equal(before.ok, true);
  const report = expanded.analyzeDns();
  assert.equal(report.status, 'analyzed');
  const branches = [...report.branches()];
  assert.deepEqual(branches[0].outcome, { kind: 'unsupported', rule: 0, action: 'future-action' });
  assert.ok(branches.some(({ steps, outcome }) => outcome.kind === 'respond'
    && steps[0].kind === 'match' && !steps[0].matched));
  assert.deepEqual(expanded.exportConfig(), before);
});

test('identifies a response overwritten by a later anonymous evaluate even when a named response is available', () => {
  const template = ecsTemplate
    .replace('      { "match_response": "first-answer", "action": "respond" },',
      `      { "action": "evaluate", "server": "dns-proxy" },
      { "action": "evaluate", "server": "dns-proxy" },
      { "match_response": true, "action": "respond" },`);
  const report = expandTemplate({ ...ecsInput, template }).analyzeDns();
  assert.equal(report.status, 'analyzed');
  const branches = [...report.branches()];
  const returns = branches.filter(({ outcome }) => outcome.kind === 'respond');
  assert.ok(returns.length);
  assert.ok(returns.every(({ outcome }) => outcome.kind === 'respond' && outcome.query.rule === 3
    && outcome.query.tag === null));
  assert.ok(branches.some(({ steps, outcome }) => outcome.kind === 'predefined'
    && steps.some(step => step.kind === 'evaluate' && step.query.rule === 2 && step.available)));
});

test('skips an impossible branch when two DNS rules test the same predicate', () => {
  const template = ecsTemplate.replace(
    '      { "action": "evaluate", "server": "dns-proxy", "tag": "first-answer"',
    '      { "domain": ["github.com"], "action": "predefined", "rcode": "NXDOMAIN" },\n'
    + '      { "action": "evaluate", "server": "dns-proxy", "tag": "first-answer"',
  );
  const expanded = expandTemplate({ ...ecsInput, template });
  const report = expanded.analyzeDns();
  assert.equal(report.status, 'analyzed');
  const branches = [...report.branches()];
  assert.equal(branches.some(({ outcome }) => outcome.kind === 'predefined' && outcome.rcode === 'NXDOMAIN'), false);
  assert.ok(branches.some(({ outcome }) => outcome.kind === 'respond'));
});

test('reports the error when an unguarded respond cannot find an anonymous response', () => {
  const template = ecsTemplate.replace('"match_response": "first-answer", "action": "respond"', '"action": "respond"');
  const report = expandTemplate({ ...ecsInput, template }).analyzeDns();
  assert.equal(report.status, 'analyzed');
  const branches = [...report.branches()];
  assert.ok(branches.some(({ outcome }) => outcome.kind === 'missing-response'
    && outcome.rule === 2 && outcome.tag === null && outcome.skipsFrom === 3));
  assert.ok(branches.every(({ outcome }) => outcome.kind !== 'predefined'));
});

test('retains the surviving part of a logical test when one response is absent', () => {
  const template = ecsTemplate.replace(
    '{ "match_response": "first-answer", "action": "respond" }',
    `{
      "type": "logical", "mode": "or",
      "rules": [
        { "match_response": "never-produced" },
        { "match_response": "first-answer", "response_rcode": "NXDOMAIN" }
      ],
      "action": "predefined", "rcode": "REFUSED"
    },
    { "match_response": "first-answer", "action": "respond" }`,
  );
  const report = expandTemplate({ ...ecsInput, template }).analyzeDns();
  assert.equal(report.status, 'analyzed');
  const branches = [...report.branches()];
  const refused = branches.find(({ outcome }) => outcome.kind === 'predefined' && outcome.rcode === 'REFUSED');
  assert.deepEqual(refused?.steps.at(-1), {
    kind: 'match', rule: 2, matched: true,
    predicate: {
      kind: 'logical', mode: 'or', invert: false, rules: [{
        kind: 'native', conditions: { response_rcode: 'NXDOMAIN' },
        response: { rule: 1, server: 'dns-proxy', tag: 'first-answer' },
      }],
    },
  });
  assert.ok(branches.some(({ steps, outcome }) => outcome.kind === 'respond'
    && steps.some(step => step.kind === 'match' && step.rule === 2 && !step.matched)));
});

test('identifies rule position when ECS filtering changes a later diagnostic index', () => {
  const template = ecsTemplate.replace('"rcode": "SERVFAIL"', '"rcode": "NOT-A-RESPONSE-CODE"');
  const report = expandTemplate({ ...ecsInput, template }).analyzeDns();
  assert.equal(report.status, 'analyzed');
  const branches = [...report.branches()];
  const invalid = branches.find(({ outcome }) => outcome.kind === 'invalid-rule');
  assert.ok(invalid?.outcome.kind === 'invalid-rule');
  assert.equal(invalid.outcome.rule, 3);
  const source = report.rules[3].source;
  assert.equal(source.kind === 'template' && source.location.path, '/dns/rules/5');
  assert.ok(invalid.outcome.diagnostics.some(diagnostic => diagnostic.path.startsWith('/dns/rules/3')
    && diagnostic.code === 'SCHEMA_INVALID'));
  assert.ok(branches.some(({ outcome }) => outcome.kind === 'respond'));
});

test('can continue reading outcomes past a long prefix of conditional rules', () => {
  const rules = Array.from({ length: 270 }, (_, index) => ({
    domain: `branch-${index}.example`, action: 'predefined', rcode: 'REFUSED',
  }));
  const report = expandTemplate({
    ...ecsInput, target: { ...ecsInput.target, schema: true }, template: `// @sing-box-version 1.14\n${JSON.stringify({ dns: { rules } })}`,
  }).analyzeDns();
  assert.equal(report.status, 'analyzed');
  const branches = [...report.branches()];
  assert.equal(report.rules.length, 270);
  assert.equal(branches.length, 271);
  assert.deepEqual(branches.at(-1)?.outcome, { kind: 'default', server: null });
});

test('binds DNS option aliases accepted by a permissive target Schema', () => {
  const report = expandTemplate({
    ...ecsInput,
    target: { ...ecsInput.target, schema: true },
    template: ecsTemplate.replace('"match_response": "first-answer", "action": "respond"',
      '"MATCH_RESPONSE": "first-answer", "ACTION": "respond"'),
  }).analyzeDns();
  assert.equal(report.status, 'analyzed');
  const branches = [...report.branches()];
  assert.ok(branches.some(({ outcome }) => outcome.kind === 'respond'
    && outcome.query.tag === 'first-answer' && outcome.query.rule === 1));
  assert.ok(branches.every(({ outcome }) => outcome.kind !== 'missing-response'));
});

test('keeps DNS analysis tied to the expansion even after callers edit a report or preview', () => {
  const expansion = expandTemplate(ecsInput);
  const before = expansion.analyzeDns();
  assert.equal(before.status, 'analyzed');
  const expectedRules = structuredClone(before.rules);
  const expectedBranches = [...before.branches()];
  before.rules[1].action.server = 'changed-report';
  expansion.preview.dns[1].action.server = 'changed-preview';
  const after = expansion.analyzeDns();
  assert.equal(after.status, 'analyzed');
  assert.deepEqual(after.rules, expectedRules);
  assert.deepEqual([...after.branches()], expectedBranches);
});

test('does not consider ECS after an earlier terminal rule has handled all A queries', () => {
  for (const type of ['A', 1]) {
    const template = ecsTemplate.replace('      { "domain": "github.com"',
      `      { "query_type": ${JSON.stringify(type)}, "action": "reject" },\n      { "domain": "github.com"`);
    const report = expandTemplate({
      ...ecsInput, template, settings: { ecsEnabled: true }, trustedEcsSubnet: '223.5.5.0/24',
    }).analyzeDns();
    assert.equal(report.status, 'analyzed');
    const branches = [...report.branches()];
    assert.ok(branches.some(({ outcome }) => outcome.kind === 'reject'));
    assert.ok(branches.some(({ outcome }) => outcome.kind === 'respond' && outcome.query.tag === 'first-answer'));
    assert.ok(branches.every(({ steps }) => !steps.some(step => step.kind === 'evaluate' && step.query.tag === 'second-answer')));
  }
});

test('disabled DNS matchers leave the fallback based only on response availability', () => {
  for (const option of ['query_dnssec', 'network_is_expensive', 'network_is_constrained']) {
    const template = ecsTemplate.replace('"match_response": "first-answer", "action": "respond"',
      `"match_response": "first-answer", "${option}": false, "action": "respond"`);
    const expansion = expandTemplate({ ...ecsInput, platform: 'ios', template });
    assert.ok(expansion.exportConfig().ok, JSON.stringify(expansion.diagnostics));
    const report = expansion.analyzeDns();
    assert.equal(report.status, 'analyzed');
    const withFirstResponse = [...report.branches()].filter(({ steps }) =>
      steps.some(step => step.kind === 'evaluate' && step.query.tag === 'first-answer' && step.available));
    assert.equal(withFirstResponse.length, 1);
    assert.ok(withFirstResponse.every(({ outcome }) => outcome.kind === 'respond'));
  }
});

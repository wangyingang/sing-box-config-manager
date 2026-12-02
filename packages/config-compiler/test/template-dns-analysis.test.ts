import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate, type TemplateExpansionInput } from '@sing-box-config-manager/config-compiler';
import { ecsInput, ecsTemplate } from './template-ecs-fixture.ts';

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

function expandVoiceDnsCoverage(firstServer?: string) {
  const route = firstServer === undefined ? ''
    : `      { "domain": "ok.example", "action": "route", "server": ${JSON.stringify(firstServer)} },\n`;
  const template = dnsCoverageTemplate.replace('"dns-business"', '"chosen"')
    .replace('      { "domain": "ok.example", "action": "reject" }', reject => route + reject);
  return expandTemplate({
    ...ecsInput, template,
    businesses: [{
      id: 'voice',
      dns: { domains: [{ value: 'ok.example', match: 'domain' }], action: { type: 'route', server: 'chosen' } },
      route: { domains: [{ value: 'ok.example', match: 'domain' }], action: { type: 'route', outbound: 'direct' } },
    }],
  });
}

test('stops at an invalid DNS rule and omits the unreachable template rejection from coverage', () => {
  const expansion = expandVoiceDnsCoverage('missing');
  assert.deepEqual(expansion.preview.dns.map(({ action, source }) => ({
    action, path: source.kind === 'template' ? source.location.path : source.path,
  })), [
    { action: { action: 'route', server: 'missing' }, path: '/dns/rules/0' },
    { action: { action: 'reject' }, path: '/dns/rules/1' },
    { action: { action: 'route', server: 'chosen' }, path: '/businesses/0/dns' },
  ]);

  const exported = expansion.exportConfig();
  assert.equal(exported.ok, false);
  const missingServer = exported.diagnostics.find(diagnostic => diagnostic.code === 'REFERENCE_MISSING'
    && diagnostic.path === '/dns/rules/0/server' && diagnostic.message.includes('"missing"'));
  assert.ok(missingServer);

  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual([...report.branches()].map(({ outcome }) => outcome), [
    { kind: 'invalid-rule', rule: 0, diagnostics: [missingServer] },
    { kind: 'default', server: 'dns-default' },
  ]);
  assert.deepEqual(report.coverage, []);
});

for (const { description, firstServer, expectedOutcome } of [
  {
    description: 'repairing the first template DNS rule',
    firstServer: 'dns-default',
    expectedOutcome: { kind: 'route', rule: 0, server: 'dns-default', skipsFrom: 1 },
  },
  {
    description: 'deleting the first template DNS rule',
    firstServer: undefined,
    expectedOutcome: { kind: 'reject', rule: 0, method: 'default', skipsFrom: 1 },
  },
] as const) {
  test(`attributes full DNS coverage to the first reachable template rule after ${description}`, () => {
    const expansion = expandVoiceDnsCoverage(firstServer);
    const report = expansion.analyzeDns();
    assert.equal(report.status, 'analyzed');
    assert.deepEqual([...report.branches()].map(({ outcome }) => outcome), [
      expectedOutcome,
      { kind: 'default', server: 'dns-default' },
    ]);
    assert.deepEqual(report.coverage.map(({ kind, by, business, server }) => ({ kind, by, id: business.id, server })), [
      { kind: 'full', by: [0], id: 'voice', server: 'chosen' },
    ]);
    const blocker = report.rules[report.coverage[0].by[0]];
    assert.equal(blocker.source.kind, 'template');
    assert.equal(blocker.source.location.path, '/dns/rules/0');
    assert.equal(blocker.action.action, expectedOutcome.kind);

    const exported = expansion.exportConfig();
    assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
    assert.equal(exported.value.version, '1.14.4');
  });
}

for (const [description, mode, rules] of [
  ['overlapping exact domains', 'and', [{ domain: ['ok.example', 'other.example'] }, { domain: ['ok.example', 'alt.example'] }]],
  ['alternative exact domains', 'or', [{ domain: 'ok.example' }, { domain: 'alt.example' }]],
  ['a domain or a query type', 'or', [{ domain: 'ok.example' }, { query_type: 'A' }]],
] as const) {
  test(`keeps only the reachable DNS coverage source after an invalid rule matching ${description}`, () => {
    const invalidRule = { type: 'logical', mode, rules, action: 'route', server: 'missing' };
    const template = dnsCoverageTemplate.replace('      { "domain": "ok.example", "action": "reject" }',
      reject => `      ${JSON.stringify(invalidRule)},\n${reject},\n      { "domain": "other.example", "action": "reject" }`);
    const report = expandDnsCoverage(['ok.example', 'other.example'], template).analyzeDns();
    assert.equal(report.status, 'analyzed');
    assert.deepEqual(report.coverage.map(({ kind, by, business, server }) => ({ kind, by, id: business.id, server })), [
      { kind: 'partial', by: [2], id: 'work', server: 'dns-business' },
    ]);
    assert.deepEqual([...report.branches()].map(({ outcome }) => outcome.kind === 'invalid-rule' ? {
      kind: outcome.kind, rule: outcome.rule,
    } : outcome), [
      { kind: 'invalid-rule', rule: 0 },
      { kind: 'reject', rule: 2, method: 'default', skipsFrom: 3 },
      { kind: 'default', server: 'dns-default' },
    ]);
  });
}

test('omits coverage after an invalid DNS rule whose logical conditions always match', () => {
  const template = dnsCoverageTemplate.replace('      { "domain": "ok.example", "action": "reject" }', reject => `
      { "type": "logical", "mode": "or", "invert": true, "rules": [{ "query_dnssec": false, "invert": true }],
        "action": "route", "server": "missing" },
${reject}`);
  const report = expandDnsCoverage(['ok.example'], template).analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual([...report.branches()].map(({ outcome }) => outcome.kind), ['invalid-rule']);
  assert.deepEqual(report.coverage, []);
});

const voiceSitesTemplate = dnsCoverageTemplate.replace('"domain": "ok.example"', '"rule_set": "voice-sites"')
  .replace('"route": {', `"route": {
    "rule_set": [{ "type": "inline", "tag": "voice-sites", "rules": [{ "domain": "ok.example" }] }],`);

for (const { name, template, match } of [
  {
    name: 'domain suffix',
    template: dnsCoverageTemplate.replace('"domain": "ok.example"', '"domain_suffix": "ok.example"'),
    match: { domains: [{ value: 'ok.example', match: 'domain_suffix' }] },
  },
  {
    name: 'inline rule set',
    template: voiceSitesTemplate,
    match: { ruleSets: ['voice-sites'] },
  },
] as const) {
  test(`reports a fully covered DNS business with the same ${name} as a template rejection`, () => {
    const expansion = expandTemplate({
      ...ecsInput,
      template: template.replace('"dns-business"', '"chosen"'),
      businesses: [{
        id: 'voice',
        dns: { ...match, action: { type: 'route', server: 'chosen' } },
        route: { domains: [{ value: 'ok.example' }], action: { type: 'route', outbound: 'direct' } },
      }],
    });
    const exported = expansion.exportConfig();
    assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
    const report = expansion.analyzeDns();
    assert.equal(report.status, 'analyzed');
    assert.deepEqual([...report.branches()].map(({ outcome }) => outcome), [
      { kind: 'reject', rule: 0, method: 'default', skipsFrom: 1 },
      { kind: 'default', server: 'dns-default' },
    ]);
    assert.deepEqual(report.coverage.map(({ kind, by, business, server }) => ({ kind, by, id: business.id, server })), [
      { kind: 'full', by: [0], id: 'voice', server: 'chosen' },
    ]);
    assert.deepEqual(report.rules[report.coverage[0].by[0]].source,
      { kind: 'template', location: { path: '/dns/rules/0', line: 9, column: 7 } });
    assert.deepEqual(expansion.exportConfig(), exported);
  });
}

test('does not prove DNS coverage with a rule set rejected by the target Schema', () => {
  const expansion = expandTemplate({
    ...ecsInput,
    template: voiceSitesTemplate.replace('"domain": "ok.example" }]', '"domain": "ok.example", "invert": 7 }]'),
    businesses: [{
      id: 'voice',
      dns: { ruleSets: ['voice-sites'], action: { type: 'route', server: 'dns-business' } },
      route: { domains: [{ value: 'ok.example' }], action: { type: 'route', outbound: 'direct' } },
    }],
  });
  const exported = expansion.exportConfig();
  assert.equal(exported.ok, false);
  const schemaError = exported.diagnostics.find(diagnostic =>
    diagnostic.code === 'SCHEMA_INVALID' && diagnostic.path === '/route/rule_set/0');
  assert.ok(schemaError);
  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual(report.coverage, []);
  const [hit, miss] = [...report.branches()];
  assert.deepEqual(hit.outcome, { kind: 'invalid-rule', rule: 0, diagnostics: [schemaError] });
  assert.deepEqual(miss.outcome, { kind: 'default', server: 'dns-default' });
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

test('rules out a guarded DNS route for the same domain list an earlier rule rejects', () => {
  const template = dnsCoverageTemplate.replace('{ "domain": "ok.example", "action": "reject" }',
    `{ "domain": ["ok.example", "other.example"], "action": "reject" },
      { "domain": ["ok.example", "other.example"], "query_type": "A", "action": "route", "server": "dns-business" }`);
  const expansion = expandTemplate({ ...ecsInput, template });
  assert.ok(expansion.exportConfig().ok, JSON.stringify(expansion.diagnostics));
  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual([...report.branches()].map(({ outcome }) => outcome.kind), ['reject', 'default']);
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

const businessDnsInput = {
  ...ecsInput,
  template: `// @sing-box-version 1.14
{
  "dns": {
    "servers": [
      { "type": "udp", "tag": "dns-default", "server": "192.0.2.53" },
      { "type": "udp", "tag": "dns-business", "server": "192.0.2.54" }
    ],
    "rules": [
      // @user-dns-rules
    ]
  },
  "http_clients": [{ "tag": "downloads" }],
  "route": {
    "default_http_client": "downloads",
    "rules": [
      // @user-route-rules
    ]
  }
}`,
} satisfies TemplateExpansionInput;

const firstSet = {
  id: 'first-set', tag: 'shared-tag', url: 'https://rules.example/stable/first.srs', usage: 'domain',
} as const;
const secondSet = { ...firstSet, id: 'second-set', url: 'https://rules.example/stable/second.srs' };

test('keeps both conflicting DNS businesses reachable and explains each invalid hit', () => {
  const input = {
    ...businessDnsInput,
    publicRuleSets: [firstSet, secondSet],
    businesses: [
      { id: 'choose-server', dns: { publicRuleSets: [firstSet.id], action: { type: 'route', server: 'dns-business' } },
        route: { domains: [{ value: 'first.example' }], action: { type: 'reject' } } },
      { id: 'deny-query', dns: { publicRuleSets: [secondSet.id], action: { type: 'reject' } },
        route: { domains: [{ value: 'second.example' }], action: { type: 'reject' } } },
    ],
  } satisfies TemplateExpansionInput;
  const draft = expandTemplate(input);
  const report = draft.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual(report.rules, draft.preview.dns);
  assert.deepEqual(report.rules.map(({ source }) => source.kind === 'business' && source.id), ['choose-server', 'deny-query']);
  const exported = draft.exportConfig();
  assert.equal(exported.ok, false);
  assert.ok(exported.diagnostics.some(diagnostic => diagnostic.code === 'RULE_SET_TAG_CONFLICT'));

  const branches = [...report.branches()];
  assert.deepEqual(branches.map(({ outcome }) => outcome.kind), ['invalid-rule', 'invalid-rule', 'default']);
  for (const [index, id] of ['choose-server', 'deny-query'].entries()) {
    const { outcome, steps } = branches[index];
    assert.equal(outcome.kind, 'invalid-rule');
    assert.equal(outcome.rule, index);
    assert.ok(outcome.diagnostics.some(diagnostic => diagnostic.code === 'RULE_SET_TAG_CONFLICT'
      && diagnostic.business?.id === id && diagnostic.path.startsWith(`/businesses/${index}/dns`)
      && diagnostic.message.includes('shared-tag')));
    assert.deepEqual(steps.map(step => step.kind === 'match' && [step.rule, step.matched]),
      index === 0 ? [[0, true]] : [[0, false], [1, true]]);
  }

  const repaired = expandTemplate({ ...input, publicRuleSets: [firstSet, { ...secondSet, tag: 'second-tag' }] });
  const fixedReport = repaired.analyzeDns();
  assert.equal(fixedReport.status, 'analyzed');
  assert.deepEqual([...fixedReport.branches()].map(({ outcome }) => outcome), [
    { kind: 'route', rule: 0, server: 'dns-business', skipsFrom: 1 },
    { kind: 'reject', rule: 1, method: 'default', skipsFrom: 2 },
    { kind: 'default', server: 'dns-default' },
  ]);
  assert.equal(repaired.exportConfig().ok, true);
});

test('keeps the original diagnostic for each DNS business in a three-way tag conflict', () => {
  const thirdSet = { ...firstSet, id: 'third-set', url: 'https://rules.example/stable/third.srs' };
  const draft = expandTemplate({
    ...businessDnsInput,
    publicRuleSets: [firstSet, secondSet, thirdSet],
    businesses: [firstSet, secondSet, thirdSet].map(({ id }) => ({
      id, dns: { publicRuleSets: [id], action: { type: 'reject' } },
      route: { domains: [{ value: `${id}.example` }], action: { type: 'reject' } },
    })),
  });
  const report = draft.analyzeDns();
  assert.equal(report.status, 'analyzed');
  const branches = [...report.branches()];
  assert.deepEqual(branches.map(({ outcome }) => outcome.kind), ['invalid-rule', 'invalid-rule', 'invalid-rule', 'default']);
  for (const [index, id] of ['first-set', 'second-set', 'third-set'].entries()) {
    const { outcome } = branches[index];
    assert.equal(outcome.kind, 'invalid-rule');
    assert.equal(outcome.rule, index);
    assert.ok(outcome.diagnostics.some(diagnostic => diagnostic.code === 'RULE_SET_TAG_CONFLICT'
      && diagnostic.business?.id === id && diagnostic.message.includes(`/businesses/${index}/dns/publicRuleSets/0`)));
  }
});

test('keeps a later DNS rule reachable when an earlier business selects a missing catalog ID', () => {
  const dnsAction = { type: 'route', server: 'dns-business' } as const;
  const input = {
    ...businessDnsInput,
    publicRuleSets: [firstSet],
    businesses: [
      { id: 'catalog-selection', dns: { publicRuleSets: ['missing-id'], action: dnsAction },
        route: { domains: [{ value: 'first.example' }], action: { type: 'reject' } } },
      { id: 'deny-query', dns: { domains: [{ value: 'second.example' }], action: { type: 'reject' } },
        route: { domains: [{ value: 'second.example' }], action: { type: 'reject' } } },
    ],
  } satisfies TemplateExpansionInput;
  const draft = expandTemplate(input);
  const report = draft.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual(report.rules, draft.preview.dns);
  assert.deepEqual(report.rules.map(({ source }) => source.kind === 'business' && source.id), ['catalog-selection', 'deny-query']);
  assert.equal(draft.exportConfig().ok, false);

  const [invalid, rejects, fallback] = [...report.branches()];
  assert.equal(invalid.outcome.kind, 'invalid-rule');
  assert.equal(invalid.outcome.rule, 0);
  assert.ok(invalid.outcome.diagnostics.some(diagnostic => diagnostic.code === 'PUBLIC_RULE_SET_UNKNOWN'
    && diagnostic.business?.id === 'catalog-selection' && diagnostic.path === '/businesses/0/dns/publicRuleSets/0'
    && diagnostic.message.includes('missing-id')));
  assert.deepEqual(invalid.steps, [
    { kind: 'match', rule: 0, predicate: { kind: 'native', conditions: {}, unresolvedRuleSets: true }, matched: true },
  ]);
  assert.deepEqual(rejects.outcome, { kind: 'reject', rule: 1, method: 'default', skipsFrom: 2 });
  assert.deepEqual(rejects.steps.map(step => step.kind === 'match' && [step.rule, step.matched]), [[0, false], [1, true]]);
  assert.deepEqual(fallback.outcome, { kind: 'default', server: 'dns-default' });

  const repaired = expandTemplate({ ...input, businesses: [
    { ...input.businesses[0], dns: { publicRuleSets: [firstSet.id], action: dnsAction } },
    input.businesses[1],
  ] });
  const fixedReport = repaired.analyzeDns();
  assert.equal(fixedReport.status, 'analyzed');
  assert.deepEqual([...fixedReport.branches()].map(({ outcome }) => outcome), [
    { kind: 'route', rule: 0, server: 'dns-business', skipsFrom: 1 },
    { kind: 'reject', rule: 1, method: 'default', skipsFrom: 2 },
    { kind: 'default', server: 'dns-default' },
  ]);
  assert.equal(repaired.exportConfig().ok, true);
});

test('uses known domain matches even when a DNS business also selects a missing catalog ID', () => {
  const domain = { match: 'domain', value: 'known.example' } as const;
  const draft = expandTemplate({
    ...businessDnsInput,
    template: businessDnsInput.template.replace('      // @user-dns-rules', `
      { "domain": "known.example", "action": "evaluate", "server": "dns-business" },
      // @user-dns-rules`),
    businesses: [
      { id: 'incomplete', dns: { domains: [domain], publicRuleSets: ['missing-id'], action: { type: 'reject' } },
        route: { domains: [domain], action: { type: 'reject' } } },
      { id: 'known-domain', dns: { domains: [domain], action: { type: 'route', server: 'dns-business' } },
        route: { domains: [domain], action: { type: 'reject' } } },
    ],
  });
  const report = draft.analyzeDns();
  assert.equal(report.status, 'analyzed');
  const branches = [...report.branches()];
  assert.deepEqual(branches.map(({ outcome }) => outcome.kind), ['invalid-rule', 'invalid-rule', 'invalid-rule', 'default']);
  const afterEvaluate = branches.filter(({ steps }) => steps.some(step => step.kind === 'evaluate'));
  assert.equal(afterEvaluate.length, 2);
  assert.ok(afterEvaluate.every(({ outcome }) => outcome.kind === 'invalid-rule' && outcome.rule === 1));
});

test('uses separate query-type facts when a fixed DNS rule uses a conflicting local tag', () => {
  const draft = expandTemplate({
    ...businessDnsInput,
    template: businessDnsInput.template
      .replace('      // @user-dns-rules', `
      { "query_type": "A", "action": "reject" },
      { "query_type": "A", "rule_set": "shared-tag", "action": "reject" },
      // @user-dns-rules`)
      .replace('    "default_http_client": "downloads",', `
    "default_http_client": "downloads",
    "rule_set": [{ "type": "inline", "tag": "shared-tag", "rules": [{ "domain": "known.example" }] }],`),
    publicRuleSets: [firstSet],
    businesses: [
      { id: 'inline', dns: { ruleSets: ['shared-tag'], action: { type: 'reject' } },
        route: { domains: [{ value: 'known.example' }], action: { type: 'reject' } } },
      { id: 'public', dns: { publicRuleSets: [firstSet.id], action: { type: 'reject' } },
        route: { domains: [{ value: 'other.example' }], action: { type: 'reject' } } },
    ],
  });
  const report = draft.analyzeDns();
  assert.equal(report.status, 'analyzed');
  const branches = [...report.branches()];
  assert.deepEqual(branches.map(({ outcome }) => outcome.kind), ['reject', 'invalid-rule', 'invalid-rule', 'default']);
  const inline = branches[1].outcome;
  assert.equal(inline.kind, 'invalid-rule');
  assert.equal(inline.rule, 2);
  assert.ok(inline.diagnostics.some(diagnostic => diagnostic.code === 'RULE_SET_TAG_CONFLICT'
    && diagnostic.business?.id === 'inline' && diagnostic.path === '/businesses/0/dns'));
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

function expandDomainRules(rules: object[]) {
  const template = '// @sing-box-version 1.14\n' + JSON.stringify({
    dns: { servers: [{ type: 'udp', tag: 'chosen', server: '192.0.2.53' }], rules },
  });
  const expansion = expandTemplate({ ...ecsInput, template });
  const exported = expansion.exportConfig();
  assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  return [...report.branches()];
}

for (const [name, evaluateDomain, rejectDomain, afterQuery, withoutQuery] of [
  ['disjoint', 'a.example', 'b.example', ['default'], ['reject', 'default']],
  ['identical', 'a.example', 'a.example', ['reject'], ['default']],
  ['overlapping', ['a.example', 'b.example'], ['b.example', 'c.example'], ['reject', 'default'], ['reject', 'default']],
  ['contained', 'a.example', ['a.example', 'b.example'], ['reject'], ['reject', 'default']],
] as const) {
  test(`reports the possible DNS outcomes after evaluating ${name} exact domains`, () => {
    const branches = expandDomainRules([
      { domain: evaluateDomain, action: 'evaluate', server: 'chosen', tag: 'first' },
      { domain: rejectDomain, action: 'reject' },
    ]);
    const queried = new Set<string>();
    const skipped = new Set<string>();
    for (const { steps, outcome } of branches) {
      const query = steps.find(step => step.kind === 'evaluate');
      if (query) assert.deepEqual(query.query, { rule: 0, server: 'chosen', tag: 'first' });
      if (outcome.kind === 'reject') assert.equal(outcome.rule, 1);
      if (outcome.kind === 'default') assert.equal(outcome.server, 'chosen');
      (query ? queried : skipped).add(outcome.kind);
    }
    assert.deepEqual(queried, new Set(afterQuery));
    assert.deepEqual(skipped, new Set(withoutQuery));
  });
}

test('intersects both DNS queries before rejecting the remaining exact domain', () => {
  const branches = expandDomainRules([
    { domain: ['a.example', 'b.example'], action: 'evaluate', server: 'chosen', tag: 'first' },
    { domain: ['b.example', 'c.example'], action: 'evaluate', server: 'chosen', tag: 'second' },
    { domain: 'b.example', action: 'reject' },
  ]);
  const paths = new Set(branches.map(({ steps, outcome }) => {
    const queries = steps.filter(step => step.kind === 'evaluate').map(step => step.query.rule);
    if (outcome.kind === 'reject') assert.equal(outcome.rule, 2);
    return `${queries.join(',')} → ${outcome.kind}`;
  }));
  assert.deepEqual(paths, new Set(['0,1 → reject', '0 → default', '1 → default', ' → default']));
});

test('uses an inferred exact-domain miss to skip a later guarded DNS rule', () => {
  const branches = expandDomainRules([
    { domain: 'a.example', action: 'evaluate', server: 'chosen', tag: 'first' },
    { domain: 'b.example', action: 'reject' },
    { domain: 'b.example', query_type: 'A', action: 'predefined', rcode: 'REFUSED' },
  ]);
  const afterQuery = branches.filter(({ steps }) => steps.some(step => step.kind === 'evaluate'));
  assert.deepEqual(new Set(afterQuery.map(({ outcome }) => outcome.kind)), new Set(['default']));
  assert.ok(branches.every(({ outcome }) => outcome.kind !== 'predefined'));
});

test('uses an inferred exact-domain hit to take a later logical DNS rule', () => {
  const branches = expandDomainRules([
    { domain: ['a.example', 'b.example'], action: 'evaluate', server: 'chosen', tag: 'first' },
    { domain: ['b.example', 'c.example'], action: 'evaluate', server: 'chosen', tag: 'second' },
    { domain: 'b.example', action: 'route-options', disable_cache: true },
    { type: 'logical', mode: 'or', rules: [{ domain: 'b.example' }, { query_type: 'A' }], action: 'reject' },
  ]);
  const bothQueries = branches.filter(({ steps }) => steps.filter(step => step.kind === 'evaluate').length === 2);
  assert.ok(bothQueries.length);
  assert.ok(bothQueries.every(({ outcome }) => outcome.kind === 'reject' && outcome.rule === 3));
  assert.ok(bothQueries.every(({ steps }) => !steps.some(step => step.kind === 'match' && step.rule >= 2)));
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

function expandDnsRuleList(field: string, allowedField = field) {
  return expandTemplate({
    template: `// @sing-box-version 1.14
{ "dns": { "${field}": [
  { "domain": "docs.example", "action": "reject" }
] } }`,
    platform: 'macos-standalone',
    target: { version: '1.14.4', schema: { properties: { dns: {
      properties: { [allowedField]: { type: 'array' } }, required: [allowedField], additionalProperties: false,
    } } } },
  });
}

for (const field of ['rules', 'RULES', 'Rule\u017f']) {
  test(`previews and analyzes dns.${field} when the target Schema accepts that spelling`, () => {
    const expansion = expandDnsRuleList(field);
    const exported = expansion.exportConfig();
    assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
    assert.deepEqual(JSON.parse(exported.value.json).dns, {
      [field]: [{ domain: 'docs.example', action: 'reject' }],
    });
    assert.deepEqual(expansion.preview.dns, [{
      conditions: { domain: 'docs.example' }, action: { action: 'reject' },
      source: { kind: 'template', location: { path: `/dns/${field}/0`, line: 3, column: 3 } },
    }]);

    const report = expansion.analyzeDns();
    assert.equal(report.status, 'analyzed');
    const step = { kind: 'match', rule: 0, predicate: { kind: 'native', conditions: { domain: 'docs.example' } } };
    assert.deepEqual([...report.branches()], [
      { steps: [{ ...step, matched: true }], outcome: { kind: 'reject', rule: 0, method: 'default', skipsFrom: 1 } },
      { steps: [{ ...step, matched: false }], outcome: { kind: 'default', server: null } },
    ]);
  });
}

test('blocks export of dns.RULES when the target Schema only accepts dns.rules', () => {
  const exported = expandDnsRuleList('RULES', 'rules').exportConfig();
  assert.equal(exported.ok, false);
  assert.ok(exported.diagnostics.some(d => d.code === 'SCHEMA_INVALID' && d.path === '/dns/RULES'));
});

test('locates a Schema error in dns.RULES after filtering an earlier template rule', () => {
  const expansion = expandTemplate({
    template: `// @sing-box-version 1.14
{ "dns": { "RULES": [
  // @platforms ios
  { "domain": "ios.example", "action": "reject" },
  { "domain": "docs.example", "action": "reject", "method": "unknown" }
] } }`,
    platform: 'macos-standalone',
    target: { version: '1.14.4', schema: {
      properties: { dns: { properties: { RULES: { items: { properties: { method: { const: 'default' } } } } } } },
    } },
  });
  const exported = expansion.exportConfig();
  assert.equal(exported.ok, false);
  const error = exported.diagnostics.find(d => d.code === 'SCHEMA_INVALID' && d.path === '/dns/RULES/0/method');
  assert.ok(error);
  assert.equal(error.line, 5);
  assert.deepEqual(expansion.preview.dns.map(rule => rule.source), [
    { kind: 'template', location: { path: '/dns/RULES/1', line: 5, column: 3 } },
  ]);
  const report = expansion.analyzeDns();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual([...report.branches()].map(branch => branch.outcome), [
    { kind: 'invalid-rule', rule: 0, diagnostics: [error] }, { kind: 'default', server: null },
  ]);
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

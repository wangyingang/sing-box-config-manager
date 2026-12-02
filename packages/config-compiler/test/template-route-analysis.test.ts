import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate, type TemplateExpansionInput, type TemplateBusiness } from '@sing-box-config-manager/config-compiler';
import schema from '../schemas/sing-box-1.14.4.json' with { type: 'json' };

const voice = { id: 'voice', tag: 'chatgpt-voice', url: 'https://rules.example/chatgpt-voice.srs', usage: 'ip' } as const;
const voiceBusiness = {
  id: '语音走 JMS', route: { publicRuleSets: [voice.id], action: { type: 'route', outbound: 'jms-s1' } },
} satisfies TemplateBusiness;

const template = `// @sing-box-version 1.14
{
  "outbounds": [{ "type": "direct", "tag": "direct" }, { "type": "selector", "tag": "ai", "outbounds": ["jms-s1"] }],
  "http_clients": [{ "tag": "download" }],
  "route": {
    "rules": [
      { "network": "udp", "port": 443, "action": "reject" },
      { "rule_set": ["openai", "chatgpt-voice"], "action": "route", "outbound": "ai" },
      // @user-route-rules
    ],
    "rule_set": [
      { "type": "remote", "tag": "openai", "format": "binary", "url": "https://rules.example/openai.srs", "http_client": "download" },
      { "type": "remote", "tag": "chatgpt-voice", "format": "binary", "url": "${voice.url}", "http_client": "download" }
    ]
  }
}`;

const baseInput = {
  template, platform: 'macos-standalone', target: { version: '1.14.4', schema },
  publicRuleSets: [voice], userOutbounds: [{ type: 'shadowsocks', tag: 'jms-s1', server: '192.0.2.1', server_port: 443,
    method: 'aes-128-gcm', password: 'fixture-only' }],
} satisfies TemplateExpansionInput;

function analyze(input: TemplateExpansionInput) {
  const expansion = expandTemplate(input);
  const report = expansion.analyzeRoute();
  assert.equal(report.status, 'analyzed');
  return { expansion, report };
}

test('scene 6: safety may reject voice traffic before the AI rule that fully covers the user business', () => {
  const other = {
    id: 'other', route: { domains: [{ value: 'other.example' }], action: { type: 'route', outbound: 'direct' } },
  } satisfies TemplateBusiness;
  for (const businesses of [[voiceBusiness, other], [other, voiceBusiness]]) {
    const { expansion, report } = analyze({ ...baseInput, businesses });
    const businessIndex = businesses.indexOf(voiceBusiness) + 2;
    const expectedSource = expansion.preview.route[businessIndex].source;
    const coverage = report.coverage.find(item => item.business.id === voiceBusiness.id);
    assert.ok(coverage);
    assert.deepEqual(coverage.business, expectedSource);
    assert.equal(coverage.kind, 'full');
    assert.deepEqual(coverage.by, [1]);
    assert.equal(coverage.outbound, 'jms-s1');
    assert.equal(coverage.reorderingCanHelp, false);
    assert.match(coverage.message, /无法由该业务选中.*jms-s1/);
    assert.deepEqual(report.rules[1].rule.source, expansion.preview.route[1].source);
    assert.deepEqual(report.rules[0].onMatch, { kind: 'reject' });
    assert.equal(report.rules[0].onMiss, 1);
    assert.deepEqual(report.rules[1].onMatch, { kind: 'route', outbound: { tag: 'ai', type: 'selector' } });
    assert.deepEqual(report.rules[1].unavailableRuleSets, ['openai', 'chatgpt-voice']);
    assert.notEqual(report.rules[1].onMiss, businessIndex);
    assert.equal(report.rules[businessIndex].onMatch, null);
    assert.ok(expansion.exportConfig().ok, JSON.stringify(expansion.diagnostics));
  }
});

test('covers only the voice alternative and follows the unknown set miss to remaining conditions', () => {
  const business = { ...voiceBusiness, route: { ...voiceBusiness.route, domains: [{ value: 'call.example' }] } };
  const { expansion, report } = analyze({ ...baseInput, businesses: [business] });
  assert.deepEqual(report.coverage.map(({ kind, by, outbound, reorderingCanHelp }) =>
    ({ kind, by, outbound, reorderingCanHelp })), [{ kind: 'partial', by: [1], outbound: 'jms-s1', reorderingCanHelp: null }]);
  assert.deepEqual(report.rules[1].unavailableRuleSets, ['openai', 'chatgpt-voice']);
  assert.equal(report.rules[1].onMiss, 2);
  assert.deepEqual(report.rules[2].onMatch, { kind: 'route', outbound: { tag: 'jms-s1', type: 'shadowsocks' } });
  assert.equal(report.rules[2].onMiss, 'fallback');
  assert.deepEqual(report.fallback, { tag: 'direct', type: 'direct' });
  assert.ok(expansion.exportConfig().ok, JSON.stringify(expansion.diagnostics));
});

test('DNS hijack ends its branch, an unsupported action stops its match, and misses can reach a urltest group', () => {
  const custom = `// @sing-box-version 1.14
  {
    "outbounds": [{ "type": "direct", "tag": "direct" }, { "type": "urltest", "tag": "auto", "outbounds": ["jms-s1"] }],
    "route": { "rules": [
      { "port": 53, "action": "hijack-dns" },
      { "port": 1234, "action": "route-options", "override_port": 8080 },
      { "domain": "example.org", "action": "route", "outbound": "auto" }
    ] }
  }`;
  const { expansion, report } = analyze({ ...baseInput, template: custom });
  assert.equal(report.entry, 0);
  assert.deepEqual(report.rules[0].onMatch, { kind: 'hijack-dns' });
  assert.equal(report.rules[0].onMiss, 1);
  assert.equal(report.rules[1].onMatch?.kind, 'unsupported');
  assert.equal(report.rules[1].onMatch.action, 'route-options');
  assert.match(report.rules[1].onMatch.message, /从该规则.*route-options.*起无法继续推演/);
  assert.equal(report.rules[1].onMiss, 2);
  assert.deepEqual(report.rules[2].onMatch, { kind: 'route', outbound: { tag: 'auto', type: 'urltest' } });
  assert.ok(expansion.exportConfig().ok, JSON.stringify(expansion.diagnostics));
});

test('explains a matched invalid business in its original position and continues separately on a miss', () => {
  const custom = `// @sing-box-version 1.14
  { "outbounds": [{ "type": "direct", "tag": "direct" }], "route": { "rules": [
    { "port": 53, "action": "hijack-dns" },
    // @user-route-rules
    { "domain": "later.example", "action": "route", "outbound": "direct" }
  ] } }`;
  const { expansion, report } = analyze({ ...baseInput, template: custom, businesses: [{
    id: 'broken', route: { domains: [{ value: 'broken.example', match: 'domain' }], action: { type: 'route', outbound: 'missing' } },
  }] });
  assert.equal(report.rules[0].onMiss, 1);
  const { rule, onMatch, onMiss } = report.rules[1];
  assert.equal(rule.source.kind, 'business');
  assert.equal(rule.source.id, 'broken');
  assert.equal(onMatch?.kind, 'invalid-rule');
  assert.ok(onMatch.diagnostics.some(d => d.code === 'BUSINESS_OUTBOUND_INVALID'
    && d.path === '/businesses/0/route/action/outbound' && d.line === 4));
  assert.equal(onMiss, 2);
  assert.deepEqual(report.rules[2].onMatch, { kind: 'route', outbound: { tag: 'direct', type: 'direct' } });
  assert.equal(expansion.exportConfig().ok, false);
});

test('an earlier unsupported action cannot carry match facts into a later coverage proof', () => {
  const custom = `// @sing-box-version 1.14
  { "outbounds": [{ "type": "direct", "tag": "direct" }], "route": { "rules": [
    { "port": 443, "action": "reject" },
    { "action": "sniff" },
    { "domain": "voice.example", "action": "route", "outbound": "direct" },
    { "domain": ["voice.example", "other.example"], "action": "reject" },
    // @user-route-rules
  ] } }`;
  const { expansion, report } = analyze({ ...baseInput, template: custom, businesses: [{
    id: 'direct-voice', route: { domains: [{ value: 'voice.example', match: 'domain' }],
      action: { type: 'route', outbound: 'direct' } },
  }] });
  assert.deepEqual(report.rules[0].onMatch, { kind: 'reject' });
  assert.equal(report.rules[0].onMiss, 1);
  assert.equal(report.rules[1].onMatch?.kind, 'unsupported');
  assert.equal(report.rules[1].onMiss, null);
  assert.deepEqual(report.coverage.map(({ kind, by }) => ({ kind, by })), [{ kind: 'full', by: [2] }]);
  assert.deepEqual(report.rules[2].onMatch, { kind: 'route', outbound: { tag: 'direct', type: 'direct' } });
  assert.ok(expansion.exportConfig().ok, JSON.stringify(expansion.diagnostics));
});

test('a rejected business condition does not become a catch-all when no matcher can be expanded', () => {
  const { expansion, report } = analyze({ ...baseInput, businesses: [{
    ...voiceBusiness, route: { ...voiceBusiness.route, publicRuleSets: ['missing-catalog-id'] },
  }] });
  assert.equal(report.rules[2].onMatch?.kind, 'invalid-rule');
  assert.equal(report.rules[2].onMiss, 'fallback');
  assert.equal(expansion.exportConfig().ok, false);
});

test('distinct rulesets with a conflicting tag cannot prove coverage and both matches report the conflict', () => {
  const unrelated = { id: 'other-voice', tag: voice.tag, url: 'https://rules.example/other.srs', usage: 'ip' } as const;
  const { expansion, report } = analyze({ ...baseInput, publicRuleSets: [unrelated], businesses: [{
    ...voiceBusiness, route: { ...voiceBusiness.route, publicRuleSets: [unrelated.id] },
  }] });
  assert.deepEqual(report.coverage, []);
  assert.equal(report.rules[1].onMatch?.kind, 'invalid-rule');
  assert.equal(report.rules[1].onMiss, 2);
  const outcome = report.rules[2].onMatch;
  assert.equal(outcome?.kind, 'invalid-rule');
  assert.ok(outcome.diagnostics.some(d => d.code === 'RULE_SET_TAG_CONFLICT'
    && d.path === '/businesses/0/route/publicRuleSets' && d.business?.id === voiceBusiness.id));
  assert.equal(expansion.exportConfig().ok, false);
});

function expandVoiceRuleSet(invert: number | boolean) {
  const expansion = expandTemplate({
    platform: 'macos-standalone', target: baseInput.target,
    template: `// @sing-box-version 1.14
    {
      "outbounds": [{ "type": "direct", "tag": "egress" }],
      "route": {
        "rule_set": [{ "type": "inline", "tag": "sites", "rules": [{ "domain": "ok.example", "invert": ${invert} }] }],
        "rules": [
          { "rule_set": "sites", "action": "reject" },
          // @user-route-rules
        ]
      }
    }`,
    businesses: [{ id: 'voice', route: { ruleSets: ['sites'], action: { type: 'route', outbound: 'egress' } } }],
  });
  assert.deepEqual(expansion.preview.route.map(({ source }) => source.kind === 'template'
    ? [source.kind, source.location.path] : [source.kind, source.id, source.path]), [
    ['template', '/route/rules/0'], ['business', 'voice', '/businesses/0/route'],
  ]);
  return expansion;
}

test('a Route match stops at the invalid rule-set declaration and cannot prove coverage of voice', () => {
  const expansion = expandVoiceRuleSet(7);
  const exported = expansion.exportConfig();
  assert.equal(exported.ok, false);
  const declarationError = exported.diagnostics.find(diagnostic =>
    diagnostic.code === 'SCHEMA_INVALID' && diagnostic.path === '/route/rule_set/0');
  assert.ok(declarationError);

  const report = expansion.analyzeRoute();
  assert.equal(report.status, 'analyzed');
  assert.equal(report.entry, 0);
  assert.deepEqual(report.rules[0].onMatch, { kind: 'invalid-rule', diagnostics: [declarationError] });
  assert.deepEqual(report.coverage, []);
});

test('the repaired rule-set declaration lets the template reject and fully cover voice', () => {
  const expansion = expandVoiceRuleSet(false);
  const exported = expansion.exportConfig();
  assert.ok(exported.ok, JSON.stringify(exported.diagnostics));

  const report = expansion.analyzeRoute();
  assert.equal(report.status, 'analyzed');
  assert.deepEqual(report.rules[0].onMatch, { kind: 'reject' });
  assert.deepEqual(report.coverage.map(({ kind, by, business, outbound }) => ({ kind, by, id: business.id, outbound })), [
    { kind: 'full', by: [0], id: 'voice', outbound: 'egress' },
  ]);
  assert.match(report.coverage[0].message, /无法由该业务选中.*egress/);
  assert.equal(report.rules[1].onMatch, null);
});

function analyzeVoiceAfterInvalidSet(fixedRules: readonly object[], domains = ['voice.example']) {
  return analyze({ platform: 'macos-standalone', target: baseInput.target,
    template: `// @sing-box-version 1.14
    {
      "outbounds": [{ "type": "direct", "tag": "egress" }],
      "route": {
        "rule_set": [{ "type": "inline", "tag": "bad", "rules": [{ "domain": "bad.example", "invert": 7 }] }],
        "rules": [
          ${fixedRules.map(rule => JSON.stringify(rule)).join(',\n')},
          // @user-route-rules
        ]
      }
    }`,
    businesses: [{ id: 'voice', route: { domains: domains.map(value => ({ match: 'domain', value })),
      action: { type: 'route', outbound: 'egress' } } }],
  });
}

const rejectVoice = { domain: 'voice.example', action: 'reject' };

test('an invalid rule-set match preserves coverage established before it', () => {
  const { report } = analyzeVoiceAfterInvalidSet([rejectVoice, { rule_set: 'bad', action: 'reject' }]);
  assert.equal(report.rules[1].onMatch?.kind, 'invalid-rule');
  assert.equal(report.rules[2].onMatch, null);
  assert.deepEqual(report.coverage.map(({ kind, by, business, outbound }) => [kind, by, business.id, outbound]),
    [['full', [0], 'voice', 'egress']]);
});

test('an unconditional invalid rule-set match leaves no later coverage source', () => {
  const { report } = analyzeVoiceAfterInvalidSet([
    { type: 'logical', mode: 'or', rules: [{ rule_set: 'bad' }, { ip_is_private: false }], action: 'reject' },
    rejectVoice,
  ]);
  assert.equal(report.rules[0].onMatch?.kind, 'invalid-rule');
  assert.equal(report.rules[0].onMiss, null);
  assert.equal(report.rules[1].onMatch, null);
  assert.deepEqual(report.coverage, []);
});

test('a wider Route rule covers only domains still reachable after an invalid rule-set match', () => {
  const rules = [
    { type: 'logical', mode: 'or', rules: [{ rule_set: 'bad' }, { domain: 'voice.example' }], action: 'reject' },
    { domain: ['voice.example', 'other.example'], action: 'reject' },
  ];
  const { report } = analyzeVoiceAfterInvalidSet(rules);
  assert.equal(report.rules[0].onMiss, 1);
  assert.deepEqual(report.rules[1].onMatch, { kind: 'reject' });
  assert.equal(report.rules[2].onMatch, null);
  assert.deepEqual(report.coverage, []);

  const mixed = analyzeVoiceAfterInvalidSet(rules, ['voice.example', 'other.example']);
  assert.deepEqual(mixed.report.coverage.map(({ kind, by }) => ({ kind, by })), [{ kind: 'partial', by: [1] }]);
});

test('an invalid port branch leaves only partial coverage for an independent domain', () => {
  const invalidHttps = { type: 'logical', mode: 'or', rules: [{ rule_set: 'bad' }, { port: 443 }], action: 'reject' };
  const { report } = analyzeVoiceAfterInvalidSet([invalidHttps, rejectVoice]);
  assert.equal(report.rules[0].onMatch?.kind, 'invalid-rule');
  assert.deepEqual(report.rules[1].onMatch, { kind: 'reject' });
  assert.deepEqual(report.coverage.map(({ kind, by }) => ({ kind, by })), [{ kind: 'partial', by: [1] }]);

  const ports = analyzeVoiceAfterInvalidSet([invalidHttps, { ...rejectVoice, port: 443 }, { ...rejectVoice, port: 8443 }]);
  assert.equal(ports.report.rules[1].onMatch, null);
  assert.equal(ports.report.rules[0].onMiss, 2);
  assert.deepEqual(ports.report.rules[2].onMatch, { kind: 'reject' });
  assert.deepEqual(ports.report.coverage.map(({ kind, by }) => ({ kind, by })), [{ kind: 'partial', by: [2] }]);
});

test('a disjoint exact domain preserves full coverage after a guarded invalid rule-set match', () => {
  const { report } = analyzeVoiceAfterInvalidSet([
    { type: 'logical', mode: 'and', rules: [{ rule_set: 'bad' }, { domain: 'other.example' }], action: 'reject' },
    rejectVoice,
  ]);
  assert.deepEqual(report.coverage.map(({ kind, by }) => ({ kind, by })), [{ kind: 'full', by: [1] }]);
});

test('omits later coverage when an invalid native condition has no proven miss for the domain', () => {
  const { report } = analyzeVoiceAfterInvalidSet([
    { type: 'logical', mode: 'or', rules: [{ rule_set: 'bad' }, { domain_regex: '^voice[.]example$' }], action: 'reject' },
    rejectVoice,
  ]);
  assert.equal(report.rules[0].onMatch?.kind, 'invalid-rule');
  assert.deepEqual(report.coverage, []);
});

test('a Route rule receives a declaration error once across nested references to its retained aliases', () => {
  const { expansion, report } = analyze({
    platform: 'macos-standalone', target: baseInput.target,
    template: `// @sing-box-version 1.14
    { "route": {
      "rule_set": [
        { "type": "inline", "tag": "unused", "rules": [{ "domain": "unused.example" }] },
        { "type": "inline", "tag": "other", "rules": [{ "domain": "other.example" }] },
        { "type": "inline", "tag": ["sites", "alias"], "rules": [{ "domain": "ok.example", "invert": 7 }] }
      ],
      "rules": [
        { "rule_set": "other", "action": "reject" },
        { "type": "logical", "mode": "or", "rules": [{ "rule_set": "sites" }, { "rule_set": "alias" }], "action": "reject" }
      ]
    } }`,
  });
  const declarationError = expansion.diagnostics.find(diagnostic =>
    diagnostic.code === 'SCHEMA_INVALID' && diagnostic.path === '/route/rule_set/1');
  assert.ok(declarationError);
  assert.deepEqual(report.rules[0].onMatch, { kind: 'reject' });
  assert.equal(report.rules[0].onMiss, 1);
  assert.deepEqual(report.rules[1].onMatch, { kind: 'invalid-rule', diagnostics: [declarationError] });
});

for (const [name, rules] of [
  ['direct', [
    { rule_set: 'bad', RULE_SET: 'good', action: 'reject' },
    { RULE_SET: 'bad', action: 'reject' },
  ]],
  ['reordered', [
    { rule_set: 'bad', RULE_SET: 'good', action: 'reject' },
    { RULE_SET: 'good', rule_set: 'bad', action: 'reject' },
  ]],
  ['logical', [
    { TYPE: 'logical', mode: 'or', RULES: [{ rule_set: 'bad', RULE_SET: 'good' }], action: 'reject' },
    { TYPE: 'logical', mode: 'or', RULES: [{ RULE_SET: 'bad' }], action: 'reject' },
  ]],
] as const) {
  test(`only the effective rule-set field selects declaration errors in a ${name} Route rule`, () => {
    const routeOptions = schema.$defs.RouteOptions;
    const target = { version: '1.14.4', schema: { ...schema, $defs: { ...schema.$defs, RouteOptions: {
      ...routeOptions, properties: { ...routeOptions.properties, rules: { type: 'array' } },
    } } } };
    const { expansion, report } = analyze({ platform: 'macos-standalone', target,
      template: `// @sing-box-version 1.14
      { "route": {
        "rule_set": [
          { "type": "inline", "tag": "good", "rules": [{ "domain": "good.example" }] },
          { "type": "inline", "tag": "bad", "rules": [{ "domain": "bad.example", "invert": 7 }] }
        ],
        "rules": ${JSON.stringify(rules)}
      } }`,
    });
    const declarationError = expansion.diagnostics.find(diagnostic =>
      diagnostic.code === 'SCHEMA_INVALID' && diagnostic.path === '/route/rule_set/1');
    assert.ok(declarationError);
    assert.deepEqual(report.rules.map(step => step.onMatch), [
      { kind: 'reject' }, { kind: 'invalid-rule', diagnostics: [declarationError] },
    ]);
  });
}

test('a rule requiring both TCP and UDP cannot cover part of a business', () => {
  const custom = `// @sing-box-version 1.14
  { "outbounds": [{ "type": "direct", "tag": "direct" }], "route": { "rules": [
    { "type": "logical", "mode": "and", "rules": [
        { "network": "tcp" }, { "network": "udp" }, { "domain": "call.example" }
      ], "action": "reject" },
    // @user-route-rules
  ] } }`;
  const { expansion, report } = analyze({ ...baseInput, template: custom, businesses: [{
    id: 'call', route: { domains: [{ value: 'call.example', match: 'domain' }], action: { type: 'route', outbound: 'direct' } },
  }] });
  assert.deepEqual(report.coverage, []);
  assert.equal(report.entry, 1);
  assert.equal(report.rules[0].onMatch, null);
  assert.deepEqual(report.rules[1].onMatch, { kind: 'route', outbound: { tag: 'direct', type: 'direct' } });
  assert.ok(expansion.exportConfig().ok, JSON.stringify(expansion.diagnostics));
});

test('an empty rule-set list does not add a match constraint', () => {
  const { expansion, report } = analyze({ ...baseInput, template: template.replace(
    '"network": "udp", "port": 443', '"rule_set": []'), businesses: [voiceBusiness] });
  assert.equal(report.entry, 0);
  assert.deepEqual(report.rules[0].onMatch, { kind: 'reject' });
  assert.equal(report.rules[0].onMiss, null);
  assert.equal(report.rules[1].onMatch, null);
  assert.deepEqual(report.coverage.map(({ kind, by }) => ({ kind, by })), [{ kind: 'full', by: [0] }]);
  assert.ok(expansion.exportConfig().ok, JSON.stringify(expansion.diagnostics));
});

test('an unmatched remote set can use the implicit direct outbound when none is configured', () => {
  const noOutbounds = template.replace(/^  "outbounds".*\n/m, '')
    .replace('"action": "route", "outbound": "ai"', '"action": "reject"');
  const { expansion, report } = analyze({ ...baseInput, template: noOutbounds, userOutbounds: [] });
  assert.equal(report.rules[1].onMiss, 'fallback');
  assert.deepEqual(report.fallback, { tag: 'direct', type: 'direct' });
  assert.ok(expansion.exportConfig().ok, JSON.stringify(expansion.diagnostics));
});

test('distinct exact domains are mutually exclusive unless the rule offers another match condition', () => {
  const custom = `// @sing-box-version 1.14
  { "outbounds": [{ "type": "direct", "tag": "direct" }], "route": { "rules": [
    { "type": "logical", "mode": "and", "rules": [
        { "domain": "a.example" }, { "domain": ["b.example", "b.example"] }
      ], "action": "reject" },
    // @user-route-rules
  ] } }`;
  const input = { ...baseInput, template: custom, businesses: [{
    id: 'call', route: { domains: [{ value: 'a.example', match: 'domain' }], action: { type: 'route', outbound: 'direct' } },
  }] } satisfies TemplateExpansionInput;
  const { expansion, report } = analyze(input);
  assert.deepEqual(report.coverage, []);
  assert.equal(report.entry, 1);
  assert.equal(report.rules[0].onMatch, null);
  assert.ok(expansion.exportConfig().ok, JSON.stringify(expansion.diagnostics));

  const alternative = analyze({ ...input, template: custom.replace(
    '"domain": ["b.example", "b.example"]', '"domain": "b.example", "domain_suffix": "example"') });
  assert.deepEqual(alternative.report.rules[0].onMatch, { kind: 'reject' });
  assert.equal(alternative.report.rules[0].onMiss, 1);
});

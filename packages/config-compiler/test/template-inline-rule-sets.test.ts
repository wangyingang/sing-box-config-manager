import assert from 'node:assert/strict';
import test from 'node:test';
import schema from '../schemas/sing-box-1.14.4.json' with { type: 'json' };
import { expandTemplate, type Obj, type TemplateExpansionInput } from '@sing-box-config-manager/config-compiler';

const template = `// @sing-box-version 1.14
{
  "dns": { "rules": [
    { "rule_set": "team-sites", "action": "reject" },
    // @user-dns-rules
    { "domain": "after.example", "action": "reject" }
  ] },
  "route": {
    "rules": [
      { "rule_set": "private-destinations", "action": "reject" },
      // @user-route-rules
      { "domain": "after.example", "action": "reject" }
    ],
    "rule_set": [
      { "tag": "team-sites", "rules": [
        { "domain": "always.example" },
        // @user-values domain
        { "domain_suffix": "placeholder.invalid" },
        { "domain_keyword": "internal" }
      ] },
      { "type": "inline", "tag": ["private-destinations"], "rules": [
        // @user-values ip
        { "ip_cidr": "192.0.2.0/24" }
      ] },
      { "tag": "closed-sites", "rules": [{ "domain": "closed.example" }] }
    ]
  }
}`;

const input = { template, platform: 'macos-standalone', target: { version: '1.14.4', schema } } satisfies TemplateExpansionInput;

test('fills identical same-tag template declarations before the resolver deduplicates them', () => {
  const declaration = `{ "tag": "shared", "rules": [
    // @user-values domain
    { "domain": "placeholder.example" }
  ] }`;
  const result = expandTemplate({
    ...input,
    template: `// @sing-box-version 1.14
{ "route": {
  "rules": [{ "rule_set": "shared", "action": "reject" }],
  "rule_set": [${declaration}, ${declaration}]
} }`,
    inlineRuleSetValues: { shared: { domains: [{ value: 'resolved.example' }] } },
  }).exportConfig();
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  assert.deepEqual(JSON.parse(result.value.json).route.rule_set, [
    { tag: 'shared', rules: [{ domain_suffix: ['resolved.example'] }] },
  ]);
});

test('fills only the marked rules and restores referenced placeholders when values are cleared', () => {
  const filled = expandTemplate({
    ...input,
    inlineRuleSetValues: {
      'team-sites': { domains: [
        { value: 'exact.example', match: 'domain' },
        { value: 'suffix.example' },
        { value: '^regex[0-9]+\\.example$', match: 'domain_regex' },
      ] },
      'private-destinations': { destinationIPs: ['198.51.100.7', '2001:db8::/48'] },
    },
  });
  const result = filled.exportConfig();
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  const expected = [
    { tag: 'team-sites', rules: [
      { domain: 'always.example' },
      { domain: ['exact.example'], domain_suffix: ['suffix.example'], domain_regex: ['^regex[0-9]+\\.example$'] },
      { domain_keyword: 'internal' },
    ] },
    { type: 'inline', tag: ['private-destinations'], rules: [{ ip_cidr: ['198.51.100.7', '2001:db8::/48'] }] },
  ];
  assert.deepEqual(filled.preview.inlineRuleSets, expected);
  assert.deepEqual(JSON.parse(result.value.json).route.rule_set, expected);

  const cleared = expandTemplate({ ...input, inlineRuleSetValues: {
    'team-sites': { domains: [] }, 'private-destinations': { destinationIPs: [] },
  } }).exportConfig();
  assert.ok(cleared.ok, JSON.stringify(cleared.diagnostics));
  const { dns, route } = JSON.parse(cleared.value.json);
  assert.equal(dns.rules[0].rule_set, 'team-sites');
  assert.equal(route.rules[0].rule_set, 'private-destinations');
  assert.deepEqual(route.rule_set[0].rules, [
    { domain: 'always.example' }, { domain_suffix: 'placeholder.invalid' }, { domain_keyword: 'internal' },
  ]);
  assert.deepEqual(route.rule_set[1].rules, [{ ip_cidr: '192.0.2.0/24' }]);
});

test('shares a named set across businesses and keeps a DNS request that uses an IP set at its insertion', () => {
  const businesses = [
    {
      id: 'work',
      dns: { ruleSets: ['closed-sites', 'user-sites'], domains: [{ value: 'one.example' }], action: { type: 'reject' } },
      route: { ruleSets: ['user-sites'], action: { type: 'reject' } },
    },
    {
      id: 'other',
      dns: { ruleSets: ['user-sites'], action: { type: 'reject' } },
      route: { ruleSets: ['closed-sites', 'user-sites'], destinationIPs: ['198.51.100.1'], action: { type: 'reject' } },
    },
    { id: 'route-only', route: { ruleSets: ['private-destinations', 'user-sites'], action: { type: 'reject' } } },
  ] as const;
  const pureRules: Obj[] = [{ type: 'logical', mode: 'or', rules: [
    { domain: 'user.example' }, { domain_suffix: 'other-user.example' },
  ] }];
  const mixedRules: Obj[] = [{ type: 'logical', mode: 'or', rules: [
    { domain: 'user.example' }, { ip_cidr: '2001:db8::/48' },
  ] }];

  const changed = expandTemplate({ ...input, businesses, userInlineRuleSets: [{ tag: 'user-sites', rules: mixedRules }] });
  assert.deepEqual(changed.preview.inlineRuleSets.at(-1)?.rules, mixedRules);
  assert.deepEqual(changed.preview.dns.map(row => row.source.kind === 'business' ? row.source.id : row.conditions), [
    { rule_set: 'team-sites' }, 'work', 'other', { domain: 'after.example' },
  ]);
  const invalid = changed.diagnostics.filter(diagnostic => diagnostic.code === 'RULE_SET_USAGE_MISMATCH');
  assert.deepEqual(invalid.map(diagnostic => [diagnostic.business?.id, diagnostic.path]), [
    ['work', '/businesses/0/dns/ruleSets/1'], ['other', '/businesses/1/dns/ruleSets/0'],
  ]);
  assert.ok(invalid.every(diagnostic => diagnostic.message.includes('user-sites') && diagnostic.line === 5));
  assert.equal(changed.exportConfig().ok, false);

  const repaired = expandTemplate({
    ...input, businesses, userInlineRuleSets: [{ type: 'inline', tag: 'user-sites', rules: pureRules }],
  });
  const result = repaired.exportConfig();
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  const { dns, route } = JSON.parse(result.value.json);
  assert.deepEqual(dns.rules.slice(1, 3), [
    { type: 'logical', mode: 'or', rules: [
      { rule_set: ['closed-sites', 'user-sites'] }, { domain_suffix: ['one.example'] },
    ], action: 'reject' },
    { rule_set: ['user-sites'], action: 'reject' },
  ]);
  assert.deepEqual(route.rules.slice(1, 4), [
    { rule_set: ['user-sites'], action: 'reject' },
    { type: 'logical', mode: 'or', rules: [
      { rule_set: ['closed-sites', 'user-sites'] }, { ip_cidr: ['198.51.100.1'] },
    ], action: 'reject' },
    { rule_set: ['private-destinations', 'user-sites'], action: 'reject' },
  ]);
  assert.deepEqual(route.rule_set.filter((set: { tag: string }) => set.tag === 'user-sites'), [
    { type: 'inline', tag: 'user-sites', rules: pureRules },
  ]);

  const routeOnly = expandTemplate({
    ...input, businesses: [businesses[2]], userInlineRuleSets: [{ tag: 'user-sites', rules: mixedRules }],
  }).exportConfig();
  assert.ok(routeOnly.ok, JSON.stringify(routeOnly.diagnostics));
  assert.deepEqual(JSON.parse(routeOnly.value.json).route.rule_set.at(-1).rules, mixedRules);
});

test('locates unapplied values by their original tag after a template change', () => {
  const switched = { ...input, template: template.replaceAll('team-sites', 'new-sites') };
  const values = { domains: [{ value: 'saved.example' }] };
  const draft = expandTemplate({ ...switched, inlineRuleSetValues: { 'team-sites': values } });
  assert.deepEqual(draft.diagnostics.map(diagnostic => [diagnostic.code, diagnostic.path]), [
    ['INLINE_RULE_SET_VALUES_UNAVAILABLE', '/inlineRuleSetValues/team-sites'],
  ]);
  assert.match(draft.diagnostics[0].message, /team-sites/);
  assert.equal(draft.preview.inlineRuleSets[0].tag, 'new-sites');
  assert.equal(draft.exportConfig().ok, false);
  assert.deepEqual(values, { domains: [{ value: 'saved.example' }] });

  const moved = expandTemplate({ ...switched, inlineRuleSetValues: { 'new-sites': values } }).exportConfig();
  assert.ok(moved.ok, JSON.stringify(moved.diagnostics));
  assert.deepEqual(JSON.parse(moved.value.json).route.rule_set[0].rules[1], { domain_suffix: ['saved.example'] });
  const cleared = expandTemplate({ ...switched, inlineRuleSetValues: { 'team-sites': { domains: [] } } }).exportConfig();
  assert.ok(cleared.ok, JSON.stringify(cleared.diagnostics));
});

test('identifies wrong or invalid values without discarding other draft conditions', () => {
  const draft = expandTemplate({ ...input, inlineRuleSetValues: {
    'team-sites': { domains: [{ value: '[', match: 'domain_regex' }], destinationIPs: ['198.51.100.1'] },
    'private-destinations': { destinationIPs: ['203.0.113.1/33'] },
    'closed-sites': { domains: [{ value: 'unapplied.example' }] },
  } });
  assert.deepEqual(draft.diagnostics.map(diagnostic => [diagnostic.code, diagnostic.path]), [
    ['INLINE_RULE_SET_VALUE_KIND', '/inlineRuleSetValues/team-sites/destinationIPs'],
    ['INLINE_RULE_SET_DOMAIN_REGEX_INVALID', '/inlineRuleSetValues/team-sites/domains/0/value'],
    ['INLINE_RULE_SET_DESTINATION_IP_INVALID', '/inlineRuleSetValues/private-destinations/destinationIPs/0'],
    ['INLINE_RULE_SET_VALUES_UNAVAILABLE', '/inlineRuleSetValues/closed-sites'],
  ]);
  assert.deepEqual(draft.preview.inlineRuleSets[0].rules, [
    { domain: 'always.example' }, { domain_regex: ['['] }, { domain_keyword: 'internal' },
  ]);
  assert.equal(draft.exportConfig().ok, false);
});

test('blocks collisions between retained rule set tags and other config resources', () => {
  const draft = expandTemplate({
    ...input,
    template: template.replace('"dns": { "rules"', '"dns": { "servers": [{ "type": "local", "tag": "explicit-local" }], "rules"'),
    userOutbounds: [{ type: 'socks', tag: 'team-sites', server: '192.0.2.1', server_port: 1080 }],
    userDnsServers: [{ type: 'local', tag: 'custom' }],
    userInlineRuleSets: [{ tag: 'custom', rules: [{ domain: 'custom.example' }] }],
    businesses: [{ id: 'custom', route: { ruleSets: ['custom'], action: { type: 'reject' } } }],
  });
  const conflicts = draft.diagnostics.filter(diagnostic => diagnostic.code === 'TAG_DUPLICATE');
  assert.deepEqual(conflicts.map(diagnostic => diagnostic.path), ['/route/rule_set/0/tag', '/userInlineRuleSets/0/tag']);
  assert.match(conflicts[0].message, /team-sites.*\/outbounds\/0\/tag/);
  assert.match(conflicts[1].message, /custom.*\/dns\/servers\/1\/tag/);
  assert.equal(draft.exportConfig().ok, false);
});

test('locates a missing business set and skips checks for disabled businesses', () => {
  const businesses = [
    { id: 'unresolved', route: { ruleSets: ['missing'], action: { type: 'reject' } } },
    { id: 'paused', enabled: false, route: { ruleSets: ['also-missing'], action: { type: 'reject' } } },
  ] as const;
  const draft = expandTemplate({ ...input, businesses });
  assert.deepEqual(draft.diagnostics.map(diagnostic => [diagnostic.code, diagnostic.path, diagnostic.business?.id]), [
    ['BUSINESS_RULE_SET_MISSING', '/businesses/0/route/ruleSets/0', 'unresolved'],
  ]);
  assert.deepEqual(draft.preview.route[1].conditions, { rule_set: ['missing'] });
  assert.equal(draft.exportConfig().ok, false);
});

test('accepts a native single-tag array and ignores an empty IP matcher in a DNS set', () => {
  const expansion = expandTemplate({
    ...input,
    userInlineRuleSets: [
      { tag: ['aliased-form'], rules: [{ domain_suffix: 'array.example' }] },
      { tag: 'empty-ip', rules: [{ domain_suffix: 'dns.example', ip_cidr: [], source_ip_cidr: [] }] },
    ],
    businesses: [{
      id: 'work',
      dns: { ruleSets: ['empty-ip'], action: { type: 'reject' } },
      route: { ruleSets: ['aliased-form'], action: { type: 'reject' } },
    }],
  });
  const result = expansion.exportConfig();
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  assert.deepEqual(JSON.parse(result.value.json).route.rule_set.at(-2).tag, ['aliased-form']);
  assert.deepEqual(expansion.preview.dns[1].conditions, { rule_set: ['empty-ip'] });
});

test('validates native regex and IP matcher values inside user rule sets', () => {
  const businesses = [{ id: 'work', route: { ruleSets: ['native'], action: { type: 'reject' } } }] as const;
  const makeRules = (pattern: string, prefix: string, source: string): Obj[] => [
    { domain_regex: pattern },
    { type: 'logical', mode: 'or', rules: [
      { ip_cidr: ['198.51.100.7', prefix] },
      { source_ip_cidr: source },
    ] },
  ];
  const rules = makeRules('[', '2001:db8::/129', '999.1.2.3');
  const draft = expandTemplate({ ...input, businesses, userInlineRuleSets: [{ tag: 'native', rules }] });
  assert.deepEqual(draft.diagnostics.map(diagnostic => [diagnostic.code, diagnostic.path]), [
    ['USER_INLINE_RULE_SET_REGEX_INVALID', '/userInlineRuleSets/0/rules/0/domain_regex'],
    ['USER_INLINE_RULE_SET_IP_INVALID', '/userInlineRuleSets/0/rules/1/rules/0/ip_cidr/1'],
    ['USER_INLINE_RULE_SET_IP_INVALID', '/userInlineRuleSets/0/rules/1/rules/1/source_ip_cidr'],
  ]);
  assert.deepEqual(draft.preview.inlineRuleSets.at(-1)?.rules, rules);
  assert.equal(draft.exportConfig().ok, false);

  const repaired = expandTemplate({ ...input, businesses, userInlineRuleSets: [{
    tag: 'native', rules: makeRules('^www\\.example$', '2001:db8::/64', '203.0.113.0/24'),
  }] }).exportConfig();
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
});

test('checks platform restrictions on template sets referenced by a business', () => {
  const platformTemplate = template.replace(
    '{ "tag": "closed-sites", "rules": [{ "domain": "closed.example" }] }',
    '// @platforms android\n      { "tag": "closed-sites", "rules": [{ "package_name": "org.example.app" }] }',
  );
  const businesses = [{ id: 'android-app', route: { ruleSets: ['closed-sites'], action: { type: 'reject' } } }] as const;
  const draft = expandTemplate({ ...input, template: platformTemplate, businesses, platform: 'windows' });
  assert.deepEqual(draft.diagnostics.map(diagnostic => [diagnostic.code, diagnostic.path, diagnostic.business?.id]), [
    ['RULE_SET_PLATFORM_UNSUPPORTED', '/businesses/0/route/ruleSets/0', 'android-app'],
  ]);
  assert.match(draft.diagnostics[0].message, /closed-sites.*windows/);
  assert.deepEqual(draft.preview.route[1].conditions, { rule_set: ['closed-sites'] });
  assert.equal(draft.exportConfig().ok, false);

  const repaired = expandTemplate({ ...input, template: platformTemplate, businesses, platform: 'android' }).exportConfig();
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  assert.deepEqual(JSON.parse(repaired.value.json).route.rules[1], { rule_set: ['closed-sites'], action: 'reject' });
});

test('combines inline and public sets in one business and prunes unused declarations', () => {
  const expansion = expandTemplate({
    ...input,
    userInlineRuleSets: [
      { tag: 'work-domains', rules: [{ domain_suffix: 'work.example' }] },
      { tag: 'unused-inline', rules: [{ domain_suffix: 'unused.example' }] },
    ],
    publicRuleSets: [
      { id: 'work-catalog', tag: 'public-work', url: 'https://rules.example/work.srs', usage: 'domain' },
      { id: 'unused-catalog', tag: 'unused-public', url: 'https://rules.example/unused.srs', usage: 'domain' },
    ],
    userHttpClients: [{ tag: 'downloads' }],
    ruleSetHttpClientSelections: { 'https://rules.example/work.srs': 'downloads' },
    businesses: [{
      id: 'work',
      dns: {
        ruleSets: ['work-domains'], publicRuleSets: ['work-catalog'], domains: [{ value: 'extra.example' }],
        action: { type: 'reject' },
      },
      route: { ruleSets: ['work-domains'], publicRuleSets: ['work-catalog'], action: { type: 'reject' } },
    }],
  });
  const result = expansion.exportConfig();
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  const { dns, route } = JSON.parse(result.value.json);
  const references = { rule_set: ['work-domains', 'public-work'] };
  const dnsConditions = { type: 'logical', mode: 'or', rules: [references, { domain_suffix: ['extra.example'] }] };
  assert.deepEqual(expansion.preview.dns[1].conditions, dnsConditions);
  assert.deepEqual(dns.rules[1], { ...dnsConditions, action: 'reject' });
  assert.deepEqual(route.rules[1], { ...references, action: 'reject' });
  assert.deepEqual(expansion.preview.inlineRuleSets.map(set => set.tag), ['team-sites', ['private-destinations'], 'work-domains']);
  assert.deepEqual(route.rule_set.map((set: Obj) => set.tag), ['team-sites', ['private-destinations'], 'work-domains', 'public-work']);
  assert.equal(route.rule_set.at(-1).http_client, 'downloads');
});

test('a fixed rule still requires its own template declaration when a user supplies the same tag', () => {
  const expansion = expandTemplate({
    ...input,
    template: template.replace('"rule_set": "private-destinations"', '"rule_set": "user-only"'),
    userInlineRuleSets: [{ tag: 'user-only', rules: [{ domain: 'user.example' }] }],
    businesses: [{ id: 'work', route: { ruleSets: ['user-only'], action: { type: 'reject' } } }],
  });
  assert.deepEqual(expansion.diagnostics.map(diagnostic => [diagnostic.code, diagnostic.path]), [
    ['TEMPLATE_RULE_SET_MISSING', '/route/rules/0/rule_set'],
  ]);
  assert.deepEqual(expansion.preview.route[1].conditions, { rule_set: ['user-only'] });
  assert.equal(expansion.exportConfig().ok, false);
});

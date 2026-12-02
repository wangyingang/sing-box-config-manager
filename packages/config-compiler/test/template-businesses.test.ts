import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate, type TemplateExpansionInput } from '@sing-box-config-manager/config-compiler';
import schema from '../schemas/sing-box-1.14.4.json' with { type: 'json' };

const input = {
  template: `// @sing-box-version 1.14
{
  "dns": {
    "servers": [
      { "type": "udp", "tag": "dns-ai", "server": "192.0.2.53",
        // @require-outbound
        "detour": "ai-exit"
      },
      { "type": "local", "tag": "dns-proxy" }
    ],
    "rules": [
      { "domain": "ai.example", "action": "route", "server": "dns-ai" },
      // @user-dns-rules
      { "domain": "fallback.example", "action": "reject" }
    ]
  },
  "route": { "rules": [
    { "protocol": "dns", "action": "hijack-dns" },
    // @platforms android
    { "package_name": "example.app", "action": "reject" },
    { "domain": "ai.example", "action": "route",
      // @require-outbound
      "outbound": "ai-exit"
    },
    // @user-route-rules
    { "domain": "fallback.example", "action": "reject" }
  ] },
  "outbounds": [
    { "type": "direct", "tag": "local-network" },
    { "type": "direct", "tag": "other-network" },
    { "type": "selector", "tag": "auto", "outbounds": ["jms-s1"] }
  ]
}`,
  platform: 'macos-standalone',
  target: { version: '1.14.4', schema },
  userOutbounds: [{ type: 'shadowsocks', tag: 'jms-s1', server: '192.0.2.1', server_port: 443,
    method: 'aes-128-gcm', password: 'example' }],
  outboundSelections: { 'ai-exit': 'jms-s1' },
} satisfies TemplateExpansionInput;

const github = {
  id: 'github',
  dns: { domains: [{ value: 'github.com' }], action: { type: 'route', server: 'dns-proxy' } },
  route: { domains: [{ value: 'github.com' }], action: { type: 'route', outbound: 'jms-s1' } },
} as const;
const lan = {
  id: 'lan',
  route: { domains: [{ value: 'router.example', match: 'domain' }], action: { type: 'route', outbound: 'other-network' } },
} as const;

test('one ordered business list places Route-only and DNS-enabled businesses between fixed rules', () => {
  const fixedDNS = [
    { domain: 'ai.example', action: 'route', server: 'dns-ai' },
    { domain: 'fallback.example', action: 'reject' },
  ];
  const fixedRoute = [
    { protocol: 'dns', action: 'hijack-dns' },
    { domain: 'ai.example', action: 'route', outbound: 'jms-s1' },
    { domain: 'fallback.example', action: 'reject' },
  ];
  const githubRoute = { domain_suffix: ['github.com'], action: 'route', outbound: 'jms-s1' };
  const lanRoute = { domain: ['router.example'], action: 'route', outbound: 'other-network' };
  const initial = expandTemplate({ ...input, businesses: [github, lan] });
  const swapped = expandTemplate({ ...input, businesses: [lan, github] });

  for (const { expansion, routeRules, ids } of [
    { expansion: initial, routeRules: [githubRoute, lanRoute], ids: ['github', 'lan'] },
    { expansion: swapped, routeRules: [lanRoute, githubRoute], ids: ['lan', 'github'] },
  ]) {
    const preview = expansion.preview;
    const exported = expansion.exportConfig();
    assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
    const config = JSON.parse(exported.value.json);
    assert.deepEqual(config.dns.rules, [
      fixedDNS[0], { domain_suffix: ['github.com'], action: 'route', server: 'dns-proxy' }, fixedDNS[1],
    ]);
    assert.deepEqual(config.route.rules, [fixedRoute[0], fixedRoute[1], ...routeRules, fixedRoute[2]]);
    assert.deepEqual(preview.dns.map(row => ({ ...row.conditions, ...row.action })), config.dns.rules);
    assert.deepEqual(preview.route.map(row => ({ ...row.conditions, ...row.action })), config.route.rules);
    assert.deepEqual(preview.dns.flatMap(row => row.source.kind === 'business' ? [row.source.id] : []), ['github']);
    assert.deepEqual(preview.route.flatMap(row => row.source.kind === 'business' ? [row.source.id] : []), ids);
    assert.deepEqual(preview.route.flatMap(row => row.source.kind === 'template' ? [row.source.location.path] : []),
      ['/route/rules/0', '/route/rules/2', '/route/rules/3']);
  }
});

test('uses independent DNS and Route conditions, native alternatives and different actions', () => {
  const expansion = expandTemplate({
    ...input,
    businesses: [
      {
        id: 'mixed',
        dns: {
          domains: [{ match: 'domain', value: 'blocked.example' }, { match: 'domain_regex', value: '^track[0-9]+\\.example$' }],
          action: { type: 'reject' },
        },
        route: {
          domains: [{ value: 'service.example' }, { value: '.example.net' }],
          destinationIPs: ['192.0.2.7', '192.0.2.0/24', '2001:db8::1', '2001:db8:abcd::/48'],
          action: { type: 'route', outbound: 'auto' },
        },
      },
      {
        id: 'reject-route',
        dns: { domains: [{ value: 'resolve.example' }], action: { type: 'route', server: 'dns-proxy' } },
        route: { domains: [{ value: 'route.example', match: 'domain' }], action: { type: 'reject' } },
      },
    ],
  });
  const result = expansion.exportConfig();
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  const config = JSON.parse(result.value.json);
  // The native default rule ORs its domain match fields and destination ip_cidr.
  assert.deepEqual(config.dns.rules.slice(1, 3), [
    { domain: ['blocked.example'], domain_regex: ['^track[0-9]+\\.example$'], action: 'reject' },
    { domain_suffix: ['resolve.example'], action: 'route', server: 'dns-proxy' },
  ]);
  assert.deepEqual(config.route.rules.slice(2, 4), [
    {
      domain_suffix: ['service.example', '.example.net'],
      ip_cidr: ['192.0.2.7', '192.0.2.0/24', '2001:db8::1', '2001:db8:abcd::/48'],
      action: 'route', outbound: 'auto',
    },
    { domain: ['route.example'], action: 'reject' },
  ]);
});

test('keeps invalid business rules at their insertion points with diagnostics until corrected', () => {
  const draft = expandTemplate({
    ...input,
    businesses: [
      {
        ...github,
        dns: { domains: [], action: { type: 'route', server: 'missing-dns' } },
        route: { domains: [], action: { type: 'route' } },
      },
      lan,
    ],
  });
  assert.deepEqual(draft.preview.dns[1].source, {
    kind: 'business', id: 'github', path: '/businesses/0/dns', insertion: { path: '/dns/rules', line: 13, column: 7 },
  });
  assert.deepEqual(draft.preview.dns[1].conditions, {});
  assert.deepEqual(draft.preview.dns[1].action, { action: 'route', server: 'missing-dns' });
  assert.equal(draft.preview.route[3].source.kind, 'business');
  assert.equal(draft.preview.route[4].conditions.domain, 'fallback.example');
  const result = draft.exportConfig();
  assert.equal(result.ok, false);
  for (const [path, code] of [
    ['/businesses/0/dns', 'BUSINESS_CONDITIONS_REQUIRED'],
    ['/businesses/0/dns/action/server', 'BUSINESS_DNS_SERVER_INVALID'],
    ['/businesses/0/route', 'BUSINESS_CONDITIONS_REQUIRED'],
    ['/businesses/0/route/action/outbound', 'BUSINESS_OUTBOUND_INVALID'],
  ]) {
    assert.ok(result.diagnostics.some(d => d.path === path && d.code === code && d.business?.id === 'github'), path);
  }
  assert.ok(expandTemplate({ ...input, businesses: [github, lan] }).exportConfig().ok);
});

test('shows a business with a missing insertion after fixed rules and skips disabled businesses', () => {
  const template = input.template.replace('      // @user-dns-rules\n', '');
  const disabled = { id: 'disabled', enabled: false, route: { action: { type: 'route', outbound: 'missing-exit' } } } as const;
  const draft = expandTemplate({ ...input, template, businesses: [disabled, github] });
  assert.deepEqual(draft.preview.dns.map(rule => rule.source.kind), ['template', 'template', 'business']);
  assert.deepEqual(draft.preview.dns[2].source, { kind: 'business', id: 'github', path: '/businesses/1/dns' });
  assert.equal(draft.preview.route[2].source.kind, 'business');
  const result = draft.exportConfig();
  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostics.map(d => [d.code, d.path, d.business?.id]), [
    ['BUSINESS_INSERTION_MISSING', '/businesses/1/dns', 'github'],
  ]);
  assert.ok(expandTemplate({ ...input, template, businesses: [disabled, lan] }).exportConfig().ok);
});

test('only uses actual exits and server tags, and inserts into empty template rule arrays', () => {
  const template = `// @sing-box-version 1.14
{
  "dns": { "servers": [{ "type": "local" }], "rules": [
    // @user-dns-rules
  ] },
  "route": { "rules": [
    // @user-route-rules
  ] }
}`;
  const business = {
    id: 'different-tags',
    dns: { domains: [{ value: 'elsewhere.example' }], action: { type: 'route', server: '0' } },
    route: { destinationIPs: ['2001:db8::2'], action: { type: 'route', outbound: 'direct' } },
  } as const;
  const draft = expandTemplate({ ...input, template, businesses: [business] });
  assert.deepEqual(draft.diagnostics.map(d => [d.code, d.path]), [['BUSINESS_OUTBOUND_INVALID', '/businesses/0/route/action/outbound']]);
  assert.deepEqual(draft.preview.outbounds.map(outbound => outbound.tag), ['jms-s1']);
  const fixed = expandTemplate({ ...input, template, businesses: [{
    ...business, route: { ...business.route, action: { type: 'route', outbound: 'jms-s1' } },
  }] }).exportConfig();
  assert.ok(fixed.ok, JSON.stringify(fixed.diagnostics));
  const config = JSON.parse(fixed.value.json);
  assert.deepEqual(config.dns.rules, [{ domain_suffix: ['elsewhere.example'], action: 'route', server: '0' }]);
  assert.deepEqual(config.route.rules, [{ ip_cidr: ['2001:db8::2'], action: 'route', outbound: 'jms-s1' }]);
  assert.deepEqual(config.outbounds.map((outbound: { tag: string }) => outbound.tag), ['jms-s1']);
});

test('points to invalid IP conditions and cannot turn blank input into a catch-all rule', () => {
  const draft = expandTemplate({ ...input, businesses: [{
    id: 'draft',
    dns: { domains: [{ value: ' ' }], action: { type: 'reject' } },
    route: {
      destinationIPs: ['192.0.2.0/33', 'fe80::1%en0', '::ffff:192.000.2.1', '', '::ffff:192.0.2.4'],
      action: { type: 'reject' },
    },
  }] });
  assert.equal(draft.exportConfig().ok, false);
  assert.deepEqual(draft.diagnostics.map(d => [d.code, d.path]), [
    ['BUSINESS_CONDITIONS_REQUIRED', '/businesses/0/dns'],
    ['BUSINESS_DESTINATION_IP_INVALID', '/businesses/0/route/destinationIPs/0'],
    ['BUSINESS_DESTINATION_IP_INVALID', '/businesses/0/route/destinationIPs/1'],
    ['BUSINESS_DESTINATION_IP_INVALID', '/businesses/0/route/destinationIPs/2'],
  ]);
});

test('diagnoses malformed or unsupported regex using the native RE2 syntax', () => {
  const business = {
    ...github,
    dns: { ...github.dns, domains: [{ match: 'domain_regex', value: '[' }] },
    route: { ...github.route, domains: [{ match: 'domain_regex', value: '(?=github)github' }] },
  } as const;
  const draft = expandTemplate({ ...input, businesses: [business] });
  assert.equal(draft.exportConfig().ok, false);
  assert.equal(draft.preview.dns[1].source.kind, 'business');
  assert.equal(draft.preview.route[2].source.kind, 'business');
  assert.deepEqual(draft.diagnostics.map(d => [d.code, d.path, d.business?.id]), [
    ['BUSINESS_DOMAIN_REGEX_INVALID', '/businesses/0/dns/domains/0/value', 'github'],
    ['BUSINESS_DOMAIN_REGEX_INVALID', '/businesses/0/route/domains/0/value', 'github'],
  ]);
  const pattern = '(?i)^github\\.com$';
  const fixed = expandTemplate({ ...input, businesses: [{
    ...business,
    dns: { ...business.dns, domains: [{ match: 'domain_regex', value: pattern }] },
    route: { ...business.route, domains: [{ match: 'domain_regex', value: pattern }] },
  }] }).exportConfig();
  assert.ok(fixed.ok, JSON.stringify(fixed.diagnostics));
  const config = JSON.parse(fixed.value.json);
  assert.deepEqual(config.dns.rules[1].domain_regex, [pattern]);
  assert.deepEqual(config.route.rules[2].domain_regex, [pattern]);
});

test('maps target Schema errors to the inserted business or original fixed rule', () => {
  const expansion = expandTemplate({
    ...input,
    businesses: [github],
    target: {
      version: '1.14.4',
      schema: {
        properties: { route: { properties: { rules: {
          prefixItems: [
            {},
            {},
            { properties: { outbound: { const: 'schema-required-outbound' } } },
            { properties: { domain: { const: 'schema-required-domain' } } },
          ],
        } } } },
      },
    },
  });
  const result = expansion.exportConfig();
  assert.equal(result.ok, false);
  const lineOf = (content: string) => input.template.split('\n').findIndex(line => line.includes(content)) + 1;
  assert.ok(result.diagnostics.some(d => d.code === 'SCHEMA_INVALID' && d.path === '/route/rules/2/outbound'
    && d.business?.id === 'github' && d.business.path === '/businesses/0/route' && d.line === lineOf('@user-route-rules')));
  const fixedLine = input.template.slice(0, input.template.lastIndexOf('fallback.example')).split('\n').length;
  assert.ok(result.diagnostics.some(d => d.code === 'SCHEMA_INVALID' && d.path === '/route/rules/3/domain'
    && d.business === undefined && d.line === fixedLine));
});

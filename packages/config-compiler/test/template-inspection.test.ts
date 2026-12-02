import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectTemplate } from '@sing-box-config-manager/config-compiler';

test('reads any major.minor version line and optional platforms from JSONC alone', () => {
  for (const versionLine of ['1.14', '1.15', '2.3']) {
    const result = inspectTemplate(`// @sing-box-version ${versionLine}\n{}`);
    assert.ok(result.ok);
    assert.equal(result.value.versionLine, versionLine);
    assert.equal(result.value.platforms, null);
    assert.deepEqual(result.diagnostics, []);
  }

  const restricted = inspectTemplate([
    '// Template for desktop clients',
    '// @sing-box-version 1.15',
    '// @template-platforms macos-standalone, windows',
    '{"log": {"level": "info",},}',
  ].join('\r\n'));
  assert.ok(restricted.ok);
  assert.deepEqual(restricted.value.platforms, ['macos-standalone', 'windows']);
});

test('reads the five target platforms on both platform markers', () => {
  const result = inspectTemplate(`// @sing-box-version 1.15
// @template-platforms windows, macos-standalone, macos-appstore, ios, android
{ "route": { "rules": [
  // @platforms windows macos-standalone macos-appstore ios android
  { "action": "reject" }
] } }`);
  assert.ok(result.ok);
  const platforms = ['windows', 'macos-standalone', 'macos-appstore', 'ios', 'android'];
  assert.deepEqual(result.value.platforms, platforms);
  assert.deepEqual(result.value.platformRestrictions[0].platforms, platforms);
});

test('locates misspelled platform values on both platform markers', () => {
  const result = inspectTemplate(`// @sing-box-version 1.15
// @template-platforms windows, andriod
{ "route": { "rules": [
  // @platforms andriod
  { "action": "reject" }
] } }`);
  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostics.map(({ path, line }) => [path, line]), [['', 2], ['/route/rules/0', 4]]);
  assert.match(result.diagnostics[0].message, /@template-platforms.*andriod/);
  assert.match(result.diagnostics[1].message, /@platforms.*andriod/);
});

test('discovers the editable groups, rule sets, and positions between fixed rules', () => {
  const result = inspectTemplate(`// @sing-box-version 1.14
{
  "outbounds": [
    { "type": "direct", "tag": "direct" },
    {
      "type": "urltest", "tag": "auto",
      // @user-outbound-append-members
      "outbounds": []
    },
    { "type": "selector", "tag": "fixed", "outbounds": ["auto"] }
  ],
  "dns": {
    "rules": [
      { "query_type": "AAAA", "action": "reject" },
      // @user-dns-rules
      { "action": "route", "server": "dns-direct" }
    ]
  },
  "route": {
    "rules": [
      { "action": "hijack-dns" }
      // @user-route-rules
    ],
    "rule_set": [
      { "tag": "custom-domains", "rules": [
        { "domain": "fixed.example" },
        // @user-values domain
        { "domain_suffix": "example.org" }
      ] },
      { "type": "inline", "tag": "custom-ips", "rules": [
        // @user-values ip
        { "ip_cidr": ["192.0.2.0/24"] }
      ] },
      { "type": "inline", "tag": "fixed-set", "rules": [{ "domain": "example.net" }] }
    ]
  }
}`);
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.value.proxyGroups.map(({ tag, type, appendMembers }) => ({ tag, type, appendMembers })), [
    { tag: 'auto', type: 'urltest', appendMembers: true },
    { tag: 'fixed', type: 'selector', appendMembers: false },
  ]);
  assert.deepEqual(result.value.inlineRuleSets.map(({ tag, usage, location }) => ({ tag, usage, path: location.path })), [
    { tag: 'custom-domains', usage: 'domain', path: '/route/rule_set/0/rules/1' },
    { tag: 'custom-ips', usage: 'ip', path: '/route/rule_set/1/rules/0' },
  ]);
  assert.deepEqual(result.value.dnsRules, { index: 1, location: { path: '/dns/rules', line: 15, column: 7 } });
  assert.deepEqual(result.value.routeRules, { index: 1, location: { path: '/route/rules', line: 22, column: 7 } });

  const noOpenings = inspectTemplate('// @sing-box-version 1.14\n{}');
  assert.ok(noOpenings.ok);
  assert.equal(noOpenings.value.routeRules, null);
  assert.equal(noOpenings.value.dnsRules, null);
});

test('groups all marked outbound references by name and reports their effective platforms', () => {
  const result = inspectTemplate(`// @sing-box-version 1.15
// @template-platforms macos-standalone ios
{
  "dns": { "servers": [
    { "tag": "dns-ai", "type": "https", "server": "192.0.2.53",
      // @require-outbound
      "detour": "ai"
    }
  ] },
  "route": {
    "rules": [
      // @platforms macos-standalone windows
      { "type": "logical", "mode": "and", "rules": [{ "domain_suffix": "example.net" }],
        // @require-outbound
        "outbound": "ai"
      },
      // @platforms windows
      { "action": "route",
        // @require-outbound
        "outbound": "desktop-only"
      }
    ],
    // @require-outbound
    "final": "__proto__"
  }
}`);
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.value.requiredOutbounds.map(({ name, status, references }) => ({
    name, status, references: references.map(({ location, platforms }) => [location.path, location.line, platforms]),
  })), [
    { name: 'ai', status: 'pending', references: [
      ['/dns/servers/0/detour', 7, ['macos-standalone', 'ios']],
      ['/route/rules/0/outbound', 15, ['macos-standalone']],
    ] },
    { name: 'desktop-only', status: 'pending', references: [['/route/rules/1/outbound', 20, []]] },
    { name: '__proto__', status: 'pending', references: [['/route/final', 24, ['macos-standalone', 'ios']]] },
  ]);
});

test('locates rule-set platform declarations and the ECS rules without applying them', () => {
  const result = inspectTemplate(`// @sing-box-version 1.14
{
  "dns": { "rules": [
    { "action": "evaluate", "tag": "first", "server": "dns-direct" },
    // @platforms ios
    // @with-ecs
    { "action": "evaluate", "tag": "lookup", "server": "dns-direct" },
    // @with-ecs
    { "action": "respond", "match_response": "lookup" },
    { "action": "respond", "match_response": "first" }
  ] },
  "route": { "rule_set": [
    // @platforms ios
    { "type": "remote", "tag": "remote", "url": "https://example.net/set.srs" }
  ] }
}`);
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.value.platformRestrictions.map(({ location, platforms }) => [location.path, platforms]),
    [['/dns/rules/1', ['ios']], ['/route/rule_set/0', ['ios']]]);
  assert.equal(result.value.ecsRules?.evaluate.path, '/dns/rules/1');
  assert.equal(result.value.ecsRules?.respond.path, '/dns/rules/2');
  assert.deepEqual(result.value.requiredOutbounds, []);
});

test('points to both occurrences of a duplicate key in the same object', () => {
  const result = inspectTemplate(String.raw`// @sing-box-version 1.14
{
  "dns": { "final": "dns-local" },
  "route": { "final": "direct" },
  "future~feature": {
    "a/b": "first",
    "a\u002fb": "second"
  }
}`);
  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostics.map(({ code, path, line, column, first }) => ({ code, path, line, column, first })), [
    {
      code: 'TEMPLATE_FIELD_DUPLICATE', path: '/future~0feature/a~1b', line: 7, column: 5,
      first: { path: '/future~0feature/a~1b', line: 6, column: 5 },
    },
  ]);
});

test('diagnoses misplaced, malformed and repeated markers at the source line', () => {
  const result = inspectTemplate(`// @sing-box-version 1.14
// @sing-box-version 1.15
{
  // @template-platforms ios
  "dns": { "rules": [
    // @user-route-rules
    // @user-dns-rules
    { "action": "reject" },
    // @user-dns-rules
    // @with-ecs
    { "action": "route", "server": "local" }
  ] },
  "outbounds": [{
    "type": "direct", "tag": "direct",
    // @user-outbound-append-members
    "outbounds": []
  }],
  "route": { "rule_set": [{
    "type": "inline", "tag": "custom-rules", "rules": [
      // @user-values domain
      { "domain": "first.example" },
      // @user-values ip
      { "ip_cidr": "192.0.2.0/24" }
    ]
  }] },
  "log": {
    // @require-outbound
    "detour": "missing"
  }
}`);
  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostics.map(({ code, line, first }) => [code, line, first?.line]), [
    ['TEMPLATE_MARKER_DUPLICATE', 2, 1],
    ['TEMPLATE_MARKER_POSITION', 4, undefined],
    ['TEMPLATE_MARKER_POSITION', 6, undefined],
    ['TEMPLATE_MARKER_DUPLICATE', 9, 7],
    ['TEMPLATE_MARKER_POSITION', 10, undefined],
    ['TEMPLATE_MARKER_POSITION', 15, undefined],
    ['TEMPLATE_MARKER_DUPLICATE', 22, 20],
    ['TEMPLATE_MARKER_POSITION', 27, undefined],
  ]);
});

test('reports missing or invalid version headers and malformed JSONC without throwing', () => {
  for (const [input, code] of [
    ['{}', 'TEMPLATE_VERSION_REQUIRED'],
    ['// @sing-box-version 1.14.4\n{}', 'TEMPLATE_MARKER_ARGUMENT'],
    ['// @sing-box-version 1.14\n{', 'TEMPLATE_JSONC_INVALID'],
    ['// @sing-box-version 1.14\n[]', 'TEMPLATE_ROOT_INVALID'],
  ] as const) {
    const result = inspectTemplate(input);
    assert.equal(result.ok, false);
    assert.equal(result.diagnostics[0].code, code);
  }
});

test('ignores marker text in string values and ordinary comments', () => {
  const result = inspectTemplate(`// @sing-box-version 1.14
/* // @sing-box-version 1.15 */
{
  "log": { "note": "https://example.com/ // @user-route-rules" },
  "route": {
    "rules": [
      // Keep this URL as documentation: https://example.com/ @platforms ios
      // @user-route-rules
    ]
  }
}`);
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  assert.equal(result.value.routeRules?.index, 0);
  assert.deepEqual(result.value.platformRestrictions, []);
});

test('diagnoses an incomplete ECS pair and duplicate evaluate markers', () => {
  const result = inspectTemplate(`// @sing-box-version 1.14
{
  "dns": { "rules": [
    // @with-ecs
    { "action": "evaluate", "tag": "ecs-v4", "server": "local" },
    // @with-ecs
    { "action": "evaluate", "tag": "ecs-v6", "server": "local" }
  ] }
}`);
  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostics.map(({ code, path, first }) => [code, path, first?.path]), [
    ['TEMPLATE_ECS_PAIR_INVALID', '/dns/rules/0', undefined],
    ['TEMPLATE_MARKER_DUPLICATE', '/dns/rules/1', '/dns/rules/0'],
  ]);
});

test('accepts an insertion marker between rules when the comma follows the marker', () => {
  const result = inspectTemplate(`// @sing-box-version 1.15
{
  "route": { "rules": [
    { "action": "hijack-dns" }
    // @user-route-rules
    ,{ "action": "reject" }
  ] }
}`);
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  assert.equal(result.value.routeRules?.index, 1);
});

test('rejects an ECS respond marker when the rule returns a different response', () => {
  const result = inspectTemplate(`// @sing-box-version 1.14
{
  "dns": { "rules": [
    { "action": "evaluate", "tag": "first", "server": "local" },
    // @with-ecs
    { "action": "evaluate", "tag": "second", "server": "local" },
    // @with-ecs
    { "action": "respond", "match_response": "first" }
  ] }
}`);
  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostics.map(({ code, path }) => [code, path]),
    [['TEMPLATE_ECS_PAIR_INVALID', '/dns/rules/2/match_response']]);
});

test('distinguishes outbound detours from same-named fields on non-dialing resources', () => {
  const shadowTls = inspectTemplate(`// @sing-box-version 1.14
{
  "inbounds": [{
    "type": "shadowtls",
    "handshake_for_server_name": {
      "example.org": {
        "server": "192.0.2.1",
        // @require-outbound
        "detour": "handshake-proxy"
      }
    }
  }]
}`);
  assert.ok(shadowTls.ok, JSON.stringify(shadowTls.diagnostics));
  assert.equal(shadowTls.value.requiredOutbounds[0].references[0].location.path,
    '/inbounds/0/handshake_for_server_name/example.org/detour');

  const wrongInbound = inspectTemplate(`// @sing-box-version 1.14
{
  "inbounds": [{
    "type": "mixed",
    "handshake_for_server_name": {
      "example.org": {
        "server": "192.0.2.1",
        // @require-outbound
        "detour": "handshake-proxy"
      }
    }
  }]
}`);
  assert.equal(wrongInbound.ok, false);
  assert.equal(wrongInbound.diagnostics[0].code, 'TEMPLATE_MARKER_POSITION');

  const fakeIp = inspectTemplate(`// @sing-box-version 1.14
{
  "dns": { "servers": [{
    "type": "fakeip", "tag": "fakeip", "inet4_range": "198.18.0.0/15",
    // @require-outbound
    "detour": "unexpected"
  }] }
}`);
  assert.equal(fakeIp.ok, false);
  assert.deepEqual(fakeIp.diagnostics.map(({ code, path }) => [code, path]),
    [['TEMPLATE_MARKER_POSITION', '/dns/servers/0/detour']]);
});

test('does not treat detours to an inbound as required outbounds', () => {
  const result = inspectTemplate(`// @sing-box-version 1.14
{
  "endpoints": [{ "type": "openvpn-server", "tag": "vpn",
    // @require-outbound
    "detour": "listener"
  }],
  "services": [{ "type": "api", "tag": "local-api", "listen": "127.0.0.1",
    // @require-outbound
    "detour": "listener"
  }]
}`);
  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostics.map(({ code, path }) => [code, path]), [
    ['TEMPLATE_MARKER_POSITION', '/endpoints/0/detour'],
    ['TEMPLATE_MARKER_POSITION', '/services/0/detour'],
  ]);
});

test('rejects a pair whose anonymous ECS response can be replaced before respond', () => {
  const result = inspectTemplate(`// @sing-box-version 1.14
{
  "dns": { "rules": [
    // @with-ecs
    { "action": "evaluate", "server": "local" },
    { "action": "evaluate", "server": "another" },
    // @with-ecs
    { "action": "respond", "match_response": true }
  ] }
}`);
  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostics.map(({ code, path }) => [code, path]),
    [['TEMPLATE_ECS_PAIR_INVALID', '/dns/rules/1']]);
});

test('locates fixed client subnets even outside the ECS pair', () => {
  const result = inspectTemplate(`// @sing-box-version 1.14
{
  "dns": {
    "CLIENT_SUBNET": "223.5.5.0/24",
    "servers": [{ "type": "udp", "client_subnet": "119.29.29.0/24" }],
    "rules": [
      // @with-ecs
      { "action": "evaluate", "tag": "second", "client_subnet": "223.5.5.0/24" },
      // @with-ecs
      { "action": "respond", "match_response": "second" }
    ]
  },
  "route": { "default_domain_resolver": { "server": "dns-proxy", "client_subnet": "119.29.29.0/24" } }
}`);
  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostics.map(({ code, path, line, column }) => ({ code, path, line, column })), [
    { code: 'TEMPLATE_FIXED_CLIENT_SUBNET', path: '/dns/CLIENT_SUBNET', line: 4, column: 5 },
    { code: 'TEMPLATE_FIXED_CLIENT_SUBNET', path: '/dns/servers/0/client_subnet', line: 5, column: 34 },
    { code: 'TEMPLATE_FIXED_CLIENT_SUBNET', path: '/dns/rules/0/client_subnet', line: 8, column: 48 },
    { code: 'TEMPLATE_FIXED_CLIENT_SUBNET', path: '/route/default_domain_resolver/client_subnet', line: 13, column: 66 },
  ]);
});

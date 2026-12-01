import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate, type TemplateExpansionInput } from '../src/index.js';
import schema14 from '../schemas/sing-box-1.14.4.json' with { type: 'json' };

const template = `// @sing-box-version 1.14
{
  "dns": {
    "servers": [{ "type": "udp", "tag": "dns-proxy", "server": "192.0.2.53" }],
    "rules": [
      { "domain": "github.com", "action": "route", "server": "dns-proxy" },
      { "action": "evaluate", "server": "dns-proxy", "tag": "first-answer", "remove_client_subnet": true },
      // @with-ecs
      { "query_type": "A", "match_response": "first-answer", "response_rcode": "NOERROR", "rule_set": "china-ips",
        "action": "evaluate", "server": "dns-proxy", "tag": "second-answer", "remove_client_subnet": true },
      // @with-ecs
      { "match_response": "second-answer", "response_rcode": "NOERROR", "rule_set": "china-ips", "action": "respond" },
      { "match_response": "first-answer", "action": "respond" },
      { "action": "predefined", "rcode": "SERVFAIL" }
    ]
  },
  "outbounds": [{ "type": "direct", "tag": "direct" }],
  "route": {
    "rules": [{ "rule_set": "china-ips", "action": "route", "outbound": "direct" }],
    "rule_set": [{ "type": "inline", "tag": "china-ips", "rules": [{ "ip_cidr": "223.5.5.0/24" }] }]
  }
}`;

const input = {
  template, platform: 'macos-standalone', target: { version: '1.14.4', schema: schema14 },
} satisfies TemplateExpansionInput;

test('uses only the current trusted subnet for the paired ECS rules in preview and export', () => {
  const github = { domain: 'github.com', action: 'route', server: 'dns-proxy' };
  const first = { action: 'evaluate', server: 'dns-proxy', tag: 'first-answer', remove_client_subnet: true };
  const respondFirst = { match_response: 'first-answer', action: 'respond' };
  const fallback = { action: 'predefined', rcode: 'SERVFAIL' };
  const settings = { ecsEnabled: true };
  for (const [ecsSettings, subnet] of [
    [settings, '223.5.5.0/24'],
    [settings, null],
    [{ ecsEnabled: false }, '223.5.5.0/24'],
    [settings, '119.29.29.0/24'],
  ] as const) {
    const expected = [github, first, ...(ecsSettings.ecsEnabled && subnet ? [
      { query_type: 'A', match_response: 'first-answer', response_rcode: 'NOERROR', rule_set: 'china-ips',
        action: 'evaluate', server: 'dns-proxy', tag: 'second-answer', client_subnet: subnet },
      { match_response: 'second-answer', response_rcode: 'NOERROR', rule_set: 'china-ips', action: 'respond' },
    ] : []), respondFirst, fallback];
    const expanded = expandTemplate({ ...input, settings: ecsSettings, trustedEcsSubnet: subnet });
    assert.deepEqual(expanded.preview.dns.map(rule => ({ ...rule.conditions, ...rule.action })), expected);
    const firstResponseSource = expanded.preview.dns.at(-2)?.source;
    assert.equal(firstResponseSource?.kind === 'template' && firstResponseSource.location.path, '/dns/rules/4');
    const result = expanded.exportConfig();
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
    const config = JSON.parse(result.value.json);
    assert.deepEqual(config.dns.rules, expected);
    assert.deepEqual(config.route.rules, [{ rule_set: 'china-ips', action: 'route', outbound: 'direct' }]);
    assert.deepEqual(config.route.rule_set.map((set: { tag: string }) => set.tag), ['china-ips']);
  }
  assert.deepEqual(settings, { ecsEnabled: true });
});

test('keeps the ECS pair only where both rules are active and asks only for surviving outbound references', () => {
  const restricted = template
    .replace('// @with-ecs\n      { "match_response"', '// @platforms macos-standalone\n      // @with-ecs\n      { "match_response"')
    .replace('"rules": [{ "rule_set": "china-ips", "action": "route", "outbound": "direct" }]',
      `"rules": [
        // @platforms macos-standalone
        {
          "domain": "github.com",
          // @require-outbound
          "outbound": "github-egress"
        },
        { "rule_set": "china-ips", "action": "route", "outbound": "direct" }
      ]`);
  const options = {
    ...input, template: restricted, settings: { ecsEnabled: true }, trustedEcsSubnet: '223.5.5.0/24',
  };
  const android = expandTemplate({ ...options, platform: 'android' });
  assert.deepEqual(android.preview.dns.map(({ source }) => source.kind === 'template' && source.location.path),
    ['/dns/rules/0', '/dns/rules/1', '/dns/rules/4', '/dns/rules/5']);
  assert.deepEqual(android.preview.requiredOutbounds, []);
  assert.ok(android.exportConfig().ok, JSON.stringify(android.diagnostics));

  const macos = expandTemplate({ ...options, trustedEcsSubnet: null });
  assert.equal(macos.preview.requiredOutbounds[0]?.name, 'github-egress');
  assert.ok(macos.diagnostics.some(d => d.code === 'TEMPLATE_OUTBOUND_REQUIRED' && d.path === '/route/rules/0/outbound'));
  assert.equal(macos.exportConfig().ok, false);
});

test('rejects a network value that is not a canonical IPv4 /24 when the pair would use it', () => {
  for (const trustedEcsSubnet of ['223.5.5.0/16', '223.5.5.1/24', '223.5.256.0/24', '2001:db8::/24']) {
    const expanded = expandTemplate({ ...input, settings: { ecsEnabled: true }, trustedEcsSubnet });
    assert.ok(expanded.diagnostics.some(d => d.code === 'TEMPLATE_ECS_SUBNET_INVALID' && d.path === '/trustedEcsSubnet'));
    assert.equal(expanded.exportConfig().ok, false);
  }
});

test('a custom DNS transport header named client_subnet is preserved', () => {
  const customHeader = { client_subnet: 'example-header-value' };
  const source = template.replace('"type": "udp"', `"type": "https", "headers": ${JSON.stringify(customHeader)}`);
  const result = expandTemplate({ ...input, template: source, settings: { ecsEnabled: false } }).exportConfig();
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  assert.deepEqual(JSON.parse(result.value.json).dns.servers[0].headers, customHeader);
});

test('rejects a fixed subnet supplied as a user outbound resolver option', () => {
  const expanded = expandTemplate({
    ...input,
    settings: { ecsEnabled: false },
    userOutbounds: [{
      type: 'socks', tag: 'github-egress', server: 'example.com', server_port: 1080,
      domain_resolver: { server: 'dns-proxy', client_subnet: '223.5.5.0/24' },
    }],
  });
  assert.ok(expanded.diagnostics.some(d => d.code === 'TEMPLATE_FIXED_CLIENT_SUBNET'
    && d.path === '/outbounds/1/domain_resolver/client_subnet'));
  assert.equal(expanded.exportConfig().ok, false);
});

test('reports a surviving fallback that needs the removed ECS response', () => {
  const source = template.replace('{ "match_response": "first-answer", "action": "respond" }', `{
        "type": "logical", "mode": "and",
        "rules": [
          { "match_response": "second-answer", "response_rcode": "NXDOMAIN" },
          { "query_type": "A" }
        ],
        "action": "route", "server": "dns-proxy"
      },
      { "match_response": "first-answer", "action": "respond" }`);
  const options = { ...input, template: source, settings: { ecsEnabled: true } };
  const withEcs = expandTemplate({ ...options, trustedEcsSubnet: '223.5.5.0/24' }).exportConfig();
  assert.ok(withEcs.ok, JSON.stringify(withEcs.diagnostics));
  const expanded = expandTemplate({ ...options, trustedEcsSubnet: null });
  assert.ok(expanded.preview.dns.some(({ source }) => source.kind === 'template' && source.location.path === '/dns/rules/4'));
  assert.ok(expanded.diagnostics.some(d => d.code === 'TEMPLATE_ECS_RESPONSE_REMOVED'
    && d.path === '/dns/rules/4/rules/0/match_response' && d.line !== undefined));
  assert.equal(expanded.exportConfig().ok, false);

  const alias = expandTemplate({
    ...options,
    template: source.replace('"match_response": "second-answer", "response_rcode": "NXDOMAIN"',
      '"MATCH_RESPONSE": "second-answer", "response_rcode": "NXDOMAIN"'),
    target: { ...options.target, schema: true },
    trustedEcsSubnet: null,
  });
  assert.ok(alias.diagnostics.some(d => d.code === 'TEMPLATE_ECS_RESPONSE_REMOVED'
    && d.path === '/dns/rules/4/rules/0/MATCH_RESPONSE'));
  assert.equal(alias.exportConfig().ok, false);
});

test('GitHub DNS removes request ECS only when its server action opts in', () => {
  const source = template
    .replace('{ "domain": "github.com", "action": "route", "server": "dns-proxy" },',
      `{ "domain": "ai.example", "action": "route", "server": "dns-proxy" },
      // @user-dns-rules`)
    .replace('"rules": [{ "rule_set": "china-ips"',
      `"rules": [
      // @user-route-rules
      { "rule_set": "china-ips"`);
  const node = { type: 'socks', tag: 'jms-s1', server: '192.0.2.7', server_port: 1080 };
  for (const [ecsEnabled, trustedEcsSubnet] of [[true, '223.5.5.0/24'], [true, null], [false, '223.5.5.0/24']] as const) {
    for (const removeClientSubnet of [undefined, false, true]) {
      const expanded = expandTemplate({
        ...input, template: source, settings: { ecsEnabled }, trustedEcsSubnet, userOutbounds: [node],
        businesses: [{
          id: 'github',
          dns: {
            domains: [{ value: 'github.com' }],
            action: { type: 'route', server: 'dns-proxy',
              ...(removeClientSubnet !== undefined && { removeClientSubnet }) },
          },
          route: { domains: [{ value: 'github.com' }], action: { type: 'route', outbound: 'jms-s1' } },
        }],
      });
      const dns = expanded.preview.dns[1];
      assert.equal(dns.source.kind, 'business');
      assert.equal(dns.source.id, 'github');
      const expectedAction = removeClientSubnet === true
        ? { action: 'route', server: 'dns-proxy', remove_client_subnet: true }
        : { action: 'route', server: 'dns-proxy' };
      assert.deepEqual(dns.action, expectedAction);
      const exported = expanded.exportConfig();
      assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
      const config = JSON.parse(exported.value.json);
      assert.deepEqual(config.dns.rules[1], { domain_suffix: ['github.com'], ...expectedAction });
      assert.deepEqual(config.route.rules[0], { domain_suffix: ['github.com'], action: 'route', outbound: 'jms-s1' });
    }
  }
});

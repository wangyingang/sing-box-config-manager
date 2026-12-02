import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate, type Obj, type TemplateExpansionInput } from '@sing-box-config-manager/config-compiler';
import schema14 from '../schemas/sing-box-1.14.4.json' with { type: 'json' };

const template = `// @sing-box-version 1.14
{
  "dns": {
    "servers": [{ "type": "local", "tag": "dns-local" }],
    "rules": [
      { "domain": "one.example", "server": "dns-ai" },
      { "domain": "two.example", "server": "dns-ai" },
      { "domain": "fallback.example", "server": "dns-local" }
    ],
    "final": "dns-local"
  }
}`;
const input = {
  template,
  platform: 'macos-standalone',
  target: { version: '1.14.4', schema: schema14 },
  userDnsServers: [
    { type: 'https', tag: 'dns-ai', server: '192.0.2.53', detour: 'egress' },
    { type: 'udp', tag: 'dns-unused', server: '192.0.2.54' },
  ] as Obj[],
  userOutbounds: [
    { type: 'socks', tag: 'A', server: '192.0.2.7', server_port: 1080 },
    { type: 'socks', tag: 'B', server: 'proxy.example', server_port: 1080, domain_resolver: { server: 'dns-ai' } },
    { type: 'selector', tag: 'egress', default: 'A', outbounds: ['A', 'B'] },
  ] as Obj[],
} satisfies TemplateExpansionInput;

test('reports the DNS cycle when B is selected and exports after B uses an independent resolver', () => {
  const broken = expandTemplate(input);
  assert.deepEqual(broken.preview.dnsServers, [{ type: 'local', tag: 'dns-local' }, ...input.userDnsServers]);
  const cycle = broken.diagnostics.find(diagnostic => diagnostic.code === 'DNS_DEPENDENCY_CYCLE');
  assert.equal(cycle?.severity, 'error');
  assert.equal(cycle.path, '/outbounds/1/domain_resolver/server');
  assert.match(cycle.message, /egress.*选择.*B/);
  assert.match(cycle.message, /解析 B → 查询 dns-ai → 经 egress 发送 → 经 B 发送 → 再次需要解析 B/);
  assert.equal(broken.exportConfig().ok, false);

  const repaired = expandTemplate({
    ...input,
    userOutbounds: input.userOutbounds.map(outbound => outbound.tag === 'B'
      ? { ...outbound, domain_resolver: 'dns-local' } : outbound),
  });
  const result = repaired.exportConfig();
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  const config = JSON.parse(result.value.json);
  assert.deepEqual(config.dns.servers, repaired.preview.dnsServers);
  assert.equal(config.dns.final, 'dns-local');
  assert.deepEqual(config.dns.rules.map((rule: { server: string }) => rule.server), ['dns-ai', 'dns-ai', 'dns-local']);
  assert.equal(config.outbounds[2].default, 'A');
});

test('validates a newly declared DNS server even when no rule references it', () => {
  const result = expandTemplate({
    ...input,
    userDnsServers: [
      { type: 'https', tag: 'dns-ai', server: '192.0.2.53' },
      { type: 'https', tag: 'A', server: 42 },
      { type: 'udp', tag: 'no-address' },
    ],
  }).exportConfig();
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.some(diagnostic =>
    diagnostic.code === 'TAG_DUPLICATE' && diagnostic.path === '/dns/servers/2/tag'));
  assert.ok(result.diagnostics.some(diagnostic =>
    diagnostic.code === 'SCHEMA_INVALID' && diagnostic.path.startsWith('/dns/servers/2') && diagnostic.line === undefined));
  assert.ok(result.diagnostics.some(diagnostic =>
    diagnostic.code === 'DNS_SERVER_ADDRESS_REQUIRED' && diagnostic.path === '/dns/servers/3/server'));
});

test('reports an unused DNS server reference to a missing endpoint', () => {
  const server = { type: 'tailscale', tag: 'resolver', endpoint: 'vpn' };
  const expansion = expandTemplate({
    template: '// @sing-box-version 1.14\n{}',
    platform: input.platform,
    target: input.target,
    userDnsServers: [server],
  });

  assert.deepEqual(expansion.preview.dnsServers[0], server);
  const diagnostic = expansion.diagnostics.find(d => d.path === '/dns/servers/0/endpoint');
  assert.equal(diagnostic?.code, 'REFERENCE_MISSING');
  assert.match(diagnostic.message, /endpoint.*"vpn".*不存在/);
  assert.equal(expansion.exportConfig().ok, false);
});

test('rejects an outbound tag used as a DNS endpoint reference', () => {
  const server = { type: 'tailscale', tag: 'resolver', endpoint: 'vpn' };
  const expansion = expandTemplate({
    template: '// @sing-box-version 1.14\n{"outbounds":[{"type":"direct","tag":"vpn"}]}',
    platform: input.platform,
    target: input.target,
    userDnsServers: [server],
  });

  assert.deepEqual(expansion.preview.dnsServers[0], server);
  const diagnostic = expansion.diagnostics.find(d => d.path === '/dns/servers/0/endpoint');
  assert.equal(diagnostic?.code, 'REFERENCE_TYPE_INVALID');
  assert.match(diagnostic.message, /"vpn".*tailscale endpoint/);
  assert.equal(expansion.exportConfig().ok, false);
});

test('requires an endpoint of the matching protocol even for an unused DNS server', async t => {
  for (const [type, wrongType, matchingType] of [
    ['tailscale', 'wireguard', 'tailscale'],
    ['openconnect', 'tailscale', 'openconnect'],
    ['openvpn', 'openvpn-server', 'openvpn-client'],
  ]) {
    await t.test(type, () => {
      const local = { type: 'local', tag: 'dns-local' };
      const server = { type, tag: 'resolver', endpoint: 'vpn' };
      const expand = (endpointType: string) => expandTemplate({
        template: '// @sing-box-version 1.14\n' + JSON.stringify({
          dns: { servers: [local] },
          endpoints: [{ type: endpointType, tag: 'vpn' }],
        }),
        platform: input.platform,
        target: input.target,
        userDnsServers: [server],
      });

      const wrong = expand(wrongType);
      assert.deepEqual(wrong.preview.dnsServers, [local, server]);
      const diagnostic = wrong.diagnostics.find(d => d.path === '/dns/servers/1/endpoint');
      assert.equal(diagnostic?.code, 'REFERENCE_TYPE_INVALID');
      assert.ok(diagnostic.message.includes(matchingType + ' endpoint'));
      assert.equal(wrong.exportConfig().ok, false);

      const fixed = expand(matchingType).exportConfig();
      assert.ok(fixed.ok, JSON.stringify(fixed.diagnostics));
      assert.deepEqual(JSON.parse(fixed.value.json).dns.servers, [local, server]);
    });
  }
});

test('keeps the template first DNS server as the implicit default and preserves an explicit override', () => {
  const independent = {
    ...input,
    userOutbounds: input.userOutbounds.map(outbound => outbound.tag === 'B'
      ? { ...outbound, domain_resolver: 'dns-local' } : outbound),
  };
  const implicit = expandTemplate({
    ...independent,
    template: template.replace(',\n    "final": "dns-local"', ''),
  }).exportConfig();
  assert.ok(implicit.ok);
  const implicitDns = JSON.parse(implicit.value.json).dns;
  assert.equal(implicitDns.servers[0].tag, 'dns-local');
  assert.equal(implicitDns.final, undefined);

  const explicit = expandTemplate({
    ...independent,
    template: template.replace('"final": "dns-local"', '"final": "dns-second"')
      .replace('"tag": "dns-local" }]', '"tag": "dns-local" }, { "type": "local", "tag": "dns-second" }]'),
  }).exportConfig();
  assert.ok(explicit.ok);
  assert.equal(JSON.parse(explicit.value.json).dns.final, 'dns-second');
});

test('an unused resolver on an IP address does not create a lookup loop through an outbound', () => {
  const userDnsServers: Obj[] = [
    { type: 'https', tag: 'dns-ai', server: '192.0.2.53', detour: 'egress', domain_resolver: 'dns-unused' },
    { type: 'https', tag: 'dns-unused', server: '192.0.2.54', detour: 'B' },
  ];
  const expansion = expandTemplate({ ...input, userDnsServers });
  // B points at dns-ai, so select A for dns-ai by making A its only member.
  const fixedGroup = input.userOutbounds.map(outbound => outbound.tag === 'egress' ? { ...outbound, outbounds: ['A'] } : outbound);
  const independent = expandTemplate({ ...input, userDnsServers, userOutbounds: fixedGroup });
  assert.equal(expansion.exportConfig().ok, false);
  assert.ok(independent.exportConfig().ok, JSON.stringify(independent.diagnostics));
});

test('reports DNS transport startup cycles even when both addresses are IPs and the servers are unused', () => {
  const expansion = expandTemplate({
    ...input,
    userOutbounds: [],
    userDnsServers: [
      { type: 'udp', tag: 'dns-ai', server: '192.0.2.53' },
      { type: 'udp', tag: 'first', server: '192.0.2.54', domain_resolver: 'second' },
      { type: 'udp', tag: 'second', server: '192.0.2.55', domain_resolver: { server: 'first' } },
    ],
  });
  assert.equal(expansion.exportConfig().ok, false);
  const cycle = expansion.diagnostics.find(diagnostic => diagnostic.code === 'DNS_DEPENDENCY_CYCLE');
  assert.equal(cycle?.path, '/dns/servers/2/domain_resolver');
  assert.match(cycle.message, /first → second → first/);
});

test('preserves the built-in local DNS default for a template with no declared servers', () => {
  const expansion = expandTemplate({
    ...input,
    template: '// @sing-box-version 1.14\n{}',
    userOutbounds: [],
    userDnsServers: [{ type: 'udp', tag: 'local', server: '192.0.2.53' }],
  });
  const result = expansion.exportConfig();
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  const dns = JSON.parse(result.value.json).dns;
  assert.deepEqual(dns.servers[0], { type: 'udp', tag: 'local', server: '192.0.2.53' });
  assert.deepEqual(dns.servers.find((server: Obj) => server.tag === dns.final), { type: 'local', tag: dns.final });
  assert.notEqual(dns.final, 'local');
});

test('locates a non-JSON DNS definition without rewriting the preview or throwing', () => {
  const circular: Obj = { type: 'local', tag: 'circular' };
  circular.invalid = circular;
  const result = expandTemplate({
    ...input,
    template: '// @sing-box-version 1.14\n{}',
    target: { version: '1.14.4', schema: { type: 'object' } },
    userOutbounds: [],
    userDnsServers: [
      { type: 'udp', tag: 'non-finite', server: '192.0.2.53', server_port: NaN },
      circular,
      { type: 'udp', tag: 'valid', server: '192.0.2.53' },
    ],
  });
  assert.equal(result.exportConfig().ok, false);
  assert.deepEqual(result.diagnostics.filter(d => d.code === 'USER_DNS_SERVER_INVALID').map(d => d.path),
    ['/dns/servers/0', '/dns/servers/1']);
  assert.ok(result.preview.dnsServers.some(server => server.tag === 'valid'));
});

test('detects a DNS server hostname lookup through an explicitly configured direct detour', () => {
  const expansion = expandTemplate({
    ...input,
    template: '// @sing-box-version 1.14\n{"outbounds":[{"type":"direct","tag":"local-egress","domain_resolver":"dns-ai"}]}',
    userOutbounds: [],
    userDnsServers: [{ type: 'https', tag: 'dns-ai', server: 'resolver.example', detour: 'local-egress' }],
  });
  assert.equal(expansion.exportConfig().ok, false);
  const cycle = expansion.diagnostics.find(diagnostic => diagnostic.code === 'DNS_DEPENDENCY_CYCLE');
  assert.equal(cycle?.path, '/outbounds/0/domain_resolver');
  assert.match(cycle.message, /dns-ai.*查询 dns-ai.*经 local-egress 发送.*再次需要解析 dns-ai/s);
});

test('carries a DNS destination hostname through nested groups to a direct member', () => {
  const userDnsServers = [{ type: 'https', tag: 'dns-ai', server: 'resolver.example', detour: 'egress' }];
  const grouped = {
    ...input,
    template: `// @sing-box-version 1.14
{
  "dns": { "servers": [{ "type": "local", "tag": "dns-local" }] },
  "outbounds": [{ "type": "direct", "tag": "local-egress", "domain_resolver": "dns-ai" }]
}`,
    userOutbounds: [
      { type: 'socks', tag: 'A', server: '192.0.2.7', server_port: 1080 },
      { type: 'selector', tag: 'egress', default: 'A', outbounds: ['A', 'nested'] },
      { type: 'urltest', tag: 'nested', outbounds: ['A', 'local-egress'] },
    ] as Obj[],
    userDnsServers,
  };
  const expansion = expandTemplate(grouped);
  const cycle = expansion.diagnostics.find(diagnostic => diagnostic.code === 'DNS_DEPENDENCY_CYCLE');
  assert.equal(cycle?.path, '/outbounds/0/domain_resolver');
  assert.match(cycle.message, /egress 选择成员 nested.*nested 选择成员 local-egress/);
  assert.match(cycle.message, /查询 dns-ai → 经 egress 发送 → 经 nested 发送 → 经 local-egress 发送/);
  assert.equal(expansion.exportConfig().ok, false);

  const fixed = expandTemplate({
    ...grouped,
    userDnsServers: [{ ...userDnsServers[0], domain_resolver: 'dns-local' }],
  });
  assert.ok(fixed.exportConfig().ok, JSON.stringify(fixed.diagnostics));
});

test('reports the consistent member choice after a different traversal path reaches the same proxy', () => {
  const expansion = expandTemplate({
    ...input,
    template: '// @sing-box-version 1.14\n{"outbounds":[{"type":"direct","tag":"direct","domain_resolver":"d0"}]}',
    userOutbounds: [
      { type: 'socks', tag: 'A', server: 'a.example', server_port: 1080, domain_resolver: 'd1' },
      { type: 'socks', tag: 'B', server: 'b.example', server_port: 1080, domain_resolver: 'd1' },
      { type: 'selector', tag: 'egress', outbounds: ['direct', 'B'] },
    ],
    userDnsServers: [
      { type: 'https', tag: 'd0', server: '192.0.2.53', detour: 'egress' },
      { type: 'https', tag: 'd1', server: 'dns.example', detour: 'egress' },
    ],
  });
  assert.equal(expansion.exportConfig().ok, false);
  const cycles = expansion.diagnostics.filter(diagnostic => diagnostic.code === 'DNS_DEPENDENCY_CYCLE');
  assert.ok(cycles.some(cycle => /选择成员 B.*解析 B → 查询 d1 → 经 egress 发送 → 经 B 发送/.test(cycle.message)));
  assert.ok(cycles.every(cycle => !/选择成员 direct.*选择成员 B/.test(cycle.message)));
});

test('identifies when a proxy forwards its server hostname to a direct detour for resolution', () => {
  const proxied = {
    ...input,
    template: '// @sing-box-version 1.14\n{"outbounds":[{"type":"direct","tag":"direct","domain_resolver":"dns-ai"}]}',
    userOutbounds: [
      { type: 'socks', tag: 'B', server: 'proxy.example', server_port: 1080, detour: 'bootstrap' },
      { type: 'selector', tag: 'bootstrap', outbounds: ['direct'] },
    ] as Obj[],
    userDnsServers: [{ type: 'https', tag: 'dns-ai', server: '192.0.2.53', detour: 'B' }],
  };
  const expansion = expandTemplate(proxied);
  assert.equal(expansion.exportConfig().ok, false);
  const cycle = expansion.diagnostics.find(diagnostic => diagnostic.code === 'DNS_DEPENDENCY_CYCLE');
  assert.equal(cycle?.path, '/outbounds/0/domain_resolver');
  assert.match(cycle.message, /解析 B → 查询 dns-ai → 经 B 发送 → 经 bootstrap 发送 → 经 direct 发送/);

  const fixed = expandTemplate({
    ...proxied,
    userOutbounds: proxied.userOutbounds.map(outbound => outbound.tag === 'B' ? { ...outbound, server: '192.0.2.55' } : outbound),
  });
  assert.ok(fixed.exportConfig().ok, JSON.stringify(fixed.diagnostics));
});

test('two ordered businesses can share an added DNS server and choose ECS removal independently', () => {
  const expanded = expandTemplate({
    ...input,
    template: `// @sing-box-version 1.14
{
  "dns": {
    "servers": [{ "type": "local", "tag": "dns-local" }],
    "rules": [
      // @user-dns-rules
      { "action": "predefined", "rcode": "SERVFAIL" }
    ]
  },
  "route": {
    "rules": [
      // @user-route-rules
    ]
  }
}`,
    userOutbounds: input.userOutbounds.map(outbound => outbound.tag === 'B'
      ? { ...outbound, domain_resolver: 'dns-local' } : outbound),
    businesses: ['first', 'second'].map((id, index) => ({
      id,
      dns: { domains: [{ value: `${id}.example` }], action: { type: 'route', server: 'dns-ai', removeClientSubnet: index === 0 } },
      route: { domains: [{ value: `${id}.example` }], action: { type: 'route', outbound: 'A' } },
    })),
  });
  const result = expanded.exportConfig();
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  assert.deepEqual(JSON.parse(result.value.json).dns.rules, [
    { domain_suffix: ['first.example'], action: 'route', server: 'dns-ai', remove_client_subnet: true },
    { domain_suffix: ['second.example'], action: 'route', server: 'dns-ai' },
    { action: 'predefined', rcode: 'SERVFAIL' },
  ]);
  assert.deepEqual(expanded.preview.dns.slice(0, 2).map(({ source }) => source.kind === 'business' && source.id), ['first', 'second']);
});

test('preserves DNS transport headers and rejects a fixed ECS subnet in an added DNS resolver', () => {
  const userDnsServer = {
    type: 'https', tag: 'private-dns', server: 'resolver.example', headers: { client_subnet: 'header-value' },
  };
  const options = {
    ...input,
    template: '// @sing-box-version 1.14\n{"dns":{"servers":[{"type":"local","tag":"dns-local"}]}}',
    userOutbounds: [],
  };
  const valid = expandTemplate({
    ...options, userDnsServers: [{ ...userDnsServer, domain_resolver: 'dns-local' }],
  }).exportConfig();
  assert.ok(valid.ok, JSON.stringify(valid.diagnostics));
  assert.deepEqual(JSON.parse(valid.value.json).dns.servers[1].headers, userDnsServer.headers);
  const invalid = expandTemplate({
    ...options, userDnsServers: [{ ...userDnsServer, domain_resolver: { server: 'dns-local', client_subnet: '223.5.5.0/24' } }],
  }).exportConfig();
  assert.equal(invalid.ok, false);
  assert.ok(invalid.diagnostics.some(diagnostic => diagnostic.code === 'TEMPLATE_FIXED_CLIENT_SUBNET'
    && diagnostic.path === '/dns/servers/1/domain_resolver/client_subnet'));
});

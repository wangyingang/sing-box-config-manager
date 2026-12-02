import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate, type TemplateExpansionInput } from '@sing-box-config-manager/config-compiler';
import schema from '../schemas/sing-box-1.14.4.json' with { type: 'json' };

const github = {
  id: 'catalog-github', tag: 'github', url: 'https://rules.example/stable/github.srs', usage: 'domain',
} as const;
const alias = { ...github, id: 'alias', tag: 'catalog-alias' };
const template = `// @sing-box-version 1.14
{
  "outbounds": [{ "type": "direct", "tag": "direct" }],
  "dns": {
    "servers": [{ "type": "local", "tag": "resolver" }],
    "rules": [
      // @user-dns-rules
    ]
  },
  "http_clients": [{ "tag": "template-client" }, { "tag": "default-client" }],
  "route": {
    "rules": [
      // @user-route-rules
    ],
    "default_http_client": "default-client",
    "rule_set": [{ "type": "remote", "tag": "template-github", "format": "binary", "url": "${github.url}" }]
  }
}`;
const input = {
  template, platform: 'macos-standalone', target: { version: '1.14.4', schema }, publicRuleSets: [github, alias],
  businesses: [{
    id: 'first', dns: { publicRuleSets: [github.id], action: { type: 'route', server: 'resolver' } },
    route: { publicRuleSets: [github.id], action: { type: 'route', outbound: 'direct' } },
  }, {
    id: 'second', dns: { publicRuleSets: [alias.id], action: { type: 'reject' } },
    route: { publicRuleSets: [alias.id], action: { type: 'reject' } },
  }],
} satisfies TemplateExpansionInput;

function exported(candidate: TemplateExpansionInput) {
  const result = expandTemplate(candidate).exportConfig();
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  return JSON.parse(result.value.json);
}

test('two businesses share one declaration and its explicitly selected HTTP client', () => {
  const config = exported({ ...input, ruleSetHttpClientSelections: { [github.url]: 'template-client' } });
  assert.deepEqual(config.route.rule_set, [{
    type: 'remote', tag: 'template-github', format: 'binary', url: github.url, http_client: 'template-client',
  }]);
  assert.deepEqual(config.dns.rules, [
    { rule_set: ['template-github'], action: 'route', server: 'resolver' },
    { rule_set: ['template-github'], action: 'reject' },
  ]);
  assert.deepEqual(config.route.rules, [
    { rule_set: ['template-github'], action: 'route', outbound: 'direct' },
    { rule_set: ['template-github'], action: 'reject' },
  ]);
});

test('template download settings survive a normal export and block export on a conflicting old choice', () => {
  const locked = template.replace('"url":', '"http_client": "template-client", "url":')
    .replace('"template-github"', '"renamed-github"');
  const candidate = { ...input, template: locked };
  assert.equal(exported(candidate).route.rule_set[0].http_client, 'template-client');
  const matching = { ...candidate, ruleSetHttpClientSelections: { [github.url]: 'template-client' } };
  assert.equal(exported(matching).route.rule_set[0].http_client, 'template-client');

  const conflicted = expandTemplate({
    ...candidate, ruleSetHttpClientSelections: { [github.url]: 'default-client' },
  });
  const conflict = conflicted.diagnostics.find(d => d.code === 'RULE_SET_HTTP_CLIENT_CONFLICT');
  assert.equal(conflict?.path, '/route/rule_set/0/http_client');
  assert.equal(conflict.line, 16);
  assert.match(conflict.message, /renamed-github.*default-client.*template-client/);
  assert.deepEqual(conflicted.preview.dns.map(rule => rule.conditions), [
    { rule_set: ['renamed-github'] }, { rule_set: ['renamed-github'] },
  ]);
  assert.deepEqual(conflicted.preview.route.map(rule => rule.action), [
    { action: 'route', outbound: 'direct' }, { action: 'reject' },
  ]);
  assert.equal(conflicted.exportConfig().ok, false);
  assert.equal(exported(candidate).route.rule_set[0].http_client, 'template-client');
});

test('an unselected public rule set inherits the route default or asks the user to pick or create a client', () => {
  const config = exported(input);
  assert.equal(config.route.default_http_client, 'default-client');
  assert.equal(Object.hasOwn(config.route.rule_set[0], 'http_client'), false);

  const noDefault = template.replace('    "default_http_client": "default-client",\n', '');
  const noClients = noDefault.replace('  "http_clients": [{ "tag": "template-client" }, { "tag": "default-client" }],\n', '');
  for (const [source, instruction] of [[noDefault, '选择'], [noClients, '创建']]) {
    const expanded = expandTemplate({ ...input, template: source });
    const errors = expanded.diagnostics.filter(d => d.code === 'RULE_SET_HTTP_CLIENT_REQUIRED');
    assert.equal(errors.length, 1);
    assert.equal(errors[0].path, '/route/rule_set/0/http_client');
    assert.ok(errors[0].message.includes(instruction));
    assert.equal(expanded.preview.dns.length, 2);
    assert.equal(expanded.exportConfig().ok, false);
  }
  assert.equal(exported({ ...input, template: noClients, businesses: [] }).route.rule_set.length, 0);
});

test('keeps and validates user HTTP clients even when no rule set uses them', () => {
  const userClient = {
    tag: 'user-client', engine: 'go', version: 2, detour: 'direct', headers: { 'X-Example': 'one' },
  };
  const config = exported({ ...input, userHttpClients: [userClient] });
  assert.deepEqual(config.http_clients, [{ tag: 'template-client' }, { tag: 'default-client' }, userClient]);

  const invalid = expandTemplate({ ...input, userHttpClients: [{ ...userClient, version: -1 }] });
  assert.equal(invalid.exportConfig().ok, false);
  assert.ok(invalid.diagnostics.some(d => d.code === 'SCHEMA_INVALID' && d.path === '/http_clients/2/version'
    && d.line === undefined), JSON.stringify(invalid.diagnostics));

  const unresolved = expandTemplate({
    ...input, userHttpClients: [{ ...userClient, detour: 'missing-egress', domain_resolver: { server: 'direct' } }],
  });
  assert.equal(unresolved.exportConfig().ok, false);
  assert.ok(unresolved.diagnostics.some(d => d.code === 'REFERENCE_MISSING' && d.path === '/http_clients/2/detour'));
  assert.ok(unresolved.diagnostics.some(d => d.code === 'REFERENCE_TYPE_INVALID'
    && d.path === '/http_clients/2/domain_resolver/server'));

  const collision = expandTemplate({ ...input, userHttpClients: [{ ...userClient, tag: 'resolver' }] });
  assert.equal(collision.exportConfig().ok, false);
  assert.ok(collision.diagnostics.some(d => d.code === 'TAG_DUPLICATE' && d.path === '/http_clients/2/tag'
    && d.message.includes('/dns/servers/0/tag') && d.line === undefined));
});

test('blocks a fixed resolver ECS subnet in both template and user HTTP clients', () => {
  const withoutSubnet = { tag: 'downloads', domain_resolver: { server: 'resolver' }, headers: { client_subnet: 'custom-header' } };
  const client = { ...withoutSubnet, domain_resolver: { ...withoutSubnet.domain_resolver, client_subnet: '203.0.113.0/24' } };
  const appendToTemplate = (definition: typeof withoutSubnet) =>
    template.replace('{ "tag": "default-client" }]', `{ "tag": "default-client" }, ${JSON.stringify(definition)}]`);
  const options = { ...input, settings: { ecsEnabled: false }, trustedEcsSubnet: null };
  for (const [source, candidate] of [
    ['template', { ...options, template: appendToTemplate(client) }],
    ['user', { ...options, userHttpClients: [client] }],
  ] as const) {
    const expansion = expandTemplate(candidate);
    const diagnostic = expansion.diagnostics.find(d => d.code === 'TEMPLATE_FIXED_CLIENT_SUBNET');
    assert.equal(diagnostic?.path, '/http_clients/2/domain_resolver/client_subnet', source);
    assert.equal(diagnostic.severity, 'error', source);
    assert.equal(diagnostic.line !== undefined, source === 'template', source);
    assert.equal(expansion.exportConfig().ok, false, source);
  }

  for (const candidate of [
    { ...options, template: appendToTemplate(withoutSubnet) },
    { ...options, userHttpClients: [withoutSubnet] },
  ]) {
    assert.deepEqual(exported(candidate).http_clients.at(-1), withoutSubnet);
  }
});

test('a generated declaration can use a newly added client, and dormant selections are ignored', () => {
  const generated = template
    .replace('  "http_clients": [{ "tag": "template-client" }, { "tag": "default-client" }],\n', '')
    .replace(/,\n    "default_http_client":.*\n    "rule_set":.*\n/, '\n');
  const candidate = { ...input, template: generated };
  const required = expandTemplate(candidate).diagnostics.find(d => d.code === 'RULE_SET_HTTP_CLIENT_REQUIRED');
  assert.equal(required?.path, '/publicRuleSets/0/url');
  assert.match(required.message, /github.*创建/);
  const userHttpClients = [{ tag: 'user-client', detour: 'direct' }];
  const ruleSetHttpClientSelections = { [github.url]: 'user-client', 'https://rules.example/unused.srs': 'missing' };
  const config = exported({ ...candidate, userHttpClients, ruleSetHttpClientSelections });
  assert.deepEqual(config.http_clients, userHttpClients);
  assert.deepEqual(config.route.rule_set, [{
    type: 'remote', tag: 'github', format: 'binary', url: github.url, http_client: 'user-client',
  }]);
});

test('native tag patterns keep each stable URL paired with its own selected client', () => {
  const second = { ...alias, tag: 'second', url: 'https://rules.example/stable/second.srs' };
  const third = { ...alias, id: 'third', tag: 'third', url: 'https://rules.example/stable/third.srs' };
  const patterned = template.replace('"tag": "template-github"', '"tag": ["github", "second", "third"]')
    .replace(github.url, 'https://rules.example/stable/{tag}.srs');
  const config = exported({
    ...input, template: patterned, publicRuleSets: [github, second, third],
    businesses: [{ id: 'all', route: { publicRuleSets: [github.id, second.id, third.id], action: { type: 'reject' } } }],
    ruleSetHttpClientSelections: { [github.url]: 'template-client', [third.url]: 'template-client' },
  });
  assert.deepEqual(config.route.rule_set.map((set: { tag: string[]; http_client?: string }) => [set.tag, set.http_client]), [
    [['github'], 'template-client'], [['second'], undefined], [['third'], 'template-client'],
  ]);
  assert.deepEqual(config.route.rules, [{ rule_set: ['github', 'second', 'third'], action: 'reject' }]);
});

test('locates missing and wrong-kind client references in each download input', () => {
  const selectionPath = '/ruleSetHttpClientSelections/https:~1~1rules.example~1stable~1github.srs';
  for (const [tag, code] of [['missing', 'REFERENCE_MISSING'], ['resolver', 'REFERENCE_TYPE_INVALID']]) {
    for (const [candidate, path] of [
      [{ ...input, ruleSetHttpClientSelections: { [github.url]: tag } }, selectionPath],
      [{ ...input, template: template.replace('"default-client",\n    "rule_set"', JSON.stringify(tag) + ',\n    "rule_set"') },
        '/route/default_http_client'],
      [{ ...input, template: template.replace('"url":', `"http_client": "${tag}", "url":`) },
        '/route/rule_set/0/http_client'],
    ] as const) {
      const expanded = expandTemplate(candidate);
      assert.equal(expanded.exportConfig().ok, false);
      const diagnostic = expanded.diagnostics.find(d => d.code === code && d.path === path);
      assert.ok(diagnostic, JSON.stringify(expanded.diagnostics));
      assert.ok(diagnostic.message.includes(tag));
    }
  }
});

test('validates the template’s inline HTTP client and keeps the original definition', () => {
  const valid = template.replace('"url":', '"http_client": { "domain_resolver": "resolver" }, "url":');
  assert.deepEqual(exported({ ...input, template: valid }).route.rule_set[0].http_client, { domain_resolver: 'resolver' });
  for (const [resolver, code, suffix] of [
    ['"missing"', 'REFERENCE_MISSING', ''],
    ['{ "server": "direct" }', 'REFERENCE_TYPE_INVALID', '/server'],
  ]) {
    const broken = valid.replace('"domain_resolver": "resolver"', `"domain_resolver": ${resolver}`);
    const expansion = expandTemplate({ ...input, template: broken });
    assert.equal(expansion.exportConfig().ok, false);
    const path = `/route/rule_set/0/http_client/domain_resolver${suffix}`;
    assert.ok(expansion.diagnostics.some(d => d.code === code && d.path === path && d.line === 16));
  }
  const conflict = expandTemplate({ ...input, template: valid, ruleSetHttpClientSelections: { [github.url]: 'default-client' } });
  assert.equal(conflict.exportConfig().ok, false);
  assert.match(conflict.diagnostics.find(d => d.code === 'RULE_SET_HTTP_CLIENT_CONFLICT')?.message ?? '',
    /template-github.*default-client.*内联 HTTP 客户端/);
});

test('checks HTTP version-specific fields in unused native client definitions', () => {
  for (const [options, field] of [
    [{ version: 1, idle_timeout: '1s' }, 'idle_timeout'],
    [{ initial_packet_size: 1200 }, 'initial_packet_size'],
  ] as const) {
    const expansion = expandTemplate({ ...input, userHttpClients: [{ tag: 'unused', ...options }] });
    assert.equal(expansion.exportConfig().ok, false);
    assert.ok(expansion.diagnostics.some(d => d.code === 'HTTP_CLIENT_VERSION_FIELD_INVALID'
      && d.path === `/http_clients/2/${field}`));
  }
  const client = { tag: 'unused', version: 3, initial_packet_size: 1200, idle_timeout: '1s' };
  assert.deepEqual(exported({ ...input, userHttpClients: [client] }).http_clients.at(-1), client);
});

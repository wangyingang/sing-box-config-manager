import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate, inspectTemplate, TARGET_PLATFORMS, type Obj, type TargetPlatform } from '@sing-box-config-manager/config-compiler';
import schema14 from '../schemas/sing-box-1.14.4.json' with { type: 'json' };

function schemaWithLogLevel(level: string): Obj {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://sing-box.sagernet.org/schema.json',
    type: 'object',
    properties: { log: { $ref: '#/$defs/log' } },
    required: ['log'],
    $defs: {
      log: { type: 'object', properties: { level: { const: level } }, required: ['level'] },
    },
  };
}

test('exports using the caller’s exact version and Schema, including a prerelease', () => {
  const platform: TargetPlatform = 'windows';
  const stable = { version: '1.14.4', schema: schemaWithLogLevel('info') };
  const next = { version: '1.15.0', schema: schemaWithLogLevel('debug') };
  const prerelease = { ...next, version: '1.15.0-alpha.2' };
  const template14 = '// @sing-box-version 1.14\n{ "log": { "level": "info" } }';
  const template15 = '// @sing-box-version 1.15\n{ "log": { "level": "debug" } }';
  for (const [template, target] of [[template14, stable], [template15, next], [template15, prerelease]] as const) {
    const output = expandTemplate({ template, platform, target }).exportConfig();
    assert.ok(output.ok);
    assert.equal(output.value.version, target.version);
  }

  for (const [template, target] of [[template14, next], [template15, stable]] as const) {
    const output = expandTemplate({ template, platform, target }).exportConfig();
    assert.equal(output.ok, false);
    assert.ok(output.diagnostics.some(d => d.code === 'TARGET_VERSION_MISMATCH' && d.path === '/target/version'));
  }

  for (const [template, target, wrong] of [[template14, stable, next], [template15, next, stable]] as const) {
    const output = expandTemplate({ template, platform, target: { ...target, schema: wrong.schema } }).exportConfig();
    assert.equal(output.ok, false);
    assert.ok(output.diagnostics.some(d => d.code === 'SCHEMA_INVALID' && d.path === '/log/level' && d.line === 2));
  }

  const other = expandTemplate({
    template: template15.replace('1.15', '2.3'), platform, target: { ...next, version: '2.3.0-rc.1+build.7' },
  }).exportConfig();
  assert.ok(other.ok);
  assert.equal(other.value.version, '2.3.0-rc.1+build.7');
});

const templateWithRules = `// @sing-box-version 1.14
// @template-platforms windows, android
{
  "log": { "level": "info", "timestamp": true },
  "dns": { "servers": [{ "type": "local", "tag": "local" }], "rules": [
    { "domain_suffix": "blocked.example", "action": "reject" },
    { "query_type": "A", "server": "local", "disable_cache": true }
  ] },
  "route": { "rules": [
    { "protocol": "dns", "action": "hijack-dns" },
    // @platforms android
    { "package_name": "example.app", "action": "reject" },
    { "type": "logical", "mode": "or", "rules": [{ "domain": "blocked.example" }, { "port": 25 }], "action": "reject" },
  ] },
  "outbounds": [{ "type": "anytls", "tag": "proxy", "server": "proxy.example", "server_port": 443,
    "password": "example", "tls": { "enabled": true, "certificate_path": "/device-only/ca.pem", "alpn": ["h2"] } }]
}`;

test('previews fixed rules in output order with matching conditions, actions and template locations', () => {
  assert.deepEqual(TARGET_PLATFORMS, ['windows', 'macos-standalone', 'macos-appstore', 'ios', 'android']);
  const inspection = inspectTemplate(templateWithRules);
  assert.ok(inspection.ok && inspection.value.platforms);
  const target = { version: '1.14.4', schema: schema14 };
  for (const platform of inspection.value.platforms) {
    const input = { template: templateWithRules, platform, target };
    const expansion = expandTemplate(input);
    const exported = expansion.exportConfig();
    assert.ok(exported.ok);
    const output = JSON.parse(exported.value.json);
    assert.deepEqual(expandTemplate(input).exportConfig(), exported);

    const { dns, route } = expansion.preview;
    assert.deepEqual(dns.map(rule => [rule.conditions, rule.action]), [
      [{ domain_suffix: 'blocked.example' }, { action: 'reject' }],
      [{ query_type: 'A' }, { action: 'route', server: 'local', disable_cache: true }],
    ]);
    assert.deepEqual(output.dns.rules, [
      { domain_suffix: 'blocked.example', action: 'reject' },
      { query_type: 'A', server: 'local', disable_cache: true },
    ]);
    assert.deepEqual(route.map(rule => rule.source), [
      { kind: 'template', location: { path: '/route/rules/0', line: 10, column: 5 } },
      ...(platform === 'android' ? [{ kind: 'template', location: { path: '/route/rules/1', line: 12, column: 5 } }] : []),
      { kind: 'template', location: { path: '/route/rules/2', line: 13, column: 5 } },
    ]);
    assert.deepEqual(route.map(rule => ({ ...rule.conditions, ...rule.action })), output.route.rules);
    assert.deepEqual(output.route.rules.map((rule: Obj) => rule.protocol ?? rule.package_name ?? rule.type),
      platform === 'android' ? ['dns', 'example.app', 'logical'] : ['dns', 'logical']);
    assert.deepEqual(output.outbounds[0].tls, { enabled: true, certificate_path: '/device-only/ca.pem', alpn: ['h2'] });
  }
});

test('keeps the previous expansion when template rule order changes', () => {
  const first = '{ "protocol": "dns", "action": "hijack-dns" }';
  const second = '{ "domain": "blocked.example", "action": "reject" }';
  const template = (rules: string[]) => `// @sing-box-version 1.14\n{ "route": { "rules": [${rules.join(',')}] } }`;
  const input = { template: template([first, second]), platform: 'windows' as const, target: { version: '1.14.4', schema: schema14 } };
  const previous = expandTemplate(input);
  const changed = expandTemplate({ ...input, template: template([second, first]) });
  for (const [expansion, expected] of [[previous, ['hijack-dns', 'reject']], [changed, ['reject', 'hijack-dns']]] as const) {
    const exported = expansion.exportConfig();
    assert.ok(exported.ok);
    assert.deepEqual(expansion.preview.route.map(rule => rule.action.action), expected);
    assert.deepEqual(JSON.parse(exported.value.json).route.rules.map((rule: Obj) => rule.action), expected);
  }
});

test('uses the target Schema action definitions to show new action parameters in preview', () => {
  const expansion = expandTemplate({
    template: `// @sing-box-version 1.15
{ "route": { "rules": [
  { "domain": "example.test", "action": "direct", "connect_timeout": "2s" },
  { "network_type": "wifi", "action": "reject" }
] } }`,
    platform: 'android',
    target: {
      version: '1.15.0-alpha.10',
      schema: {
        properties: { route: { properties: { rules: { items: { $ref: '#/$defs/RuleAction' } } } } },
        $defs: {
          RuleAction: { oneOf: [
            { properties: { action: { const: 'direct' }, connect_timeout: { type: 'string' }, network_type: { type: 'string' } },
              required: ['action'] },
            { properties: { action: { const: 'reject' } }, required: ['action'] },
          ] },
        },
      },
    },
  });
  assert.deepEqual(expansion.preview.route.map(rule => [rule.conditions, rule.action]), [
    [{ domain: 'example.test' }, { action: 'direct', connect_timeout: '2s' }],
    [{ network_type: 'wifi' }, { action: 'reject' }],
  ]);
  const exported = expansion.exportConfig();
  assert.ok(exported.ok);
  assert.deepEqual(JSON.parse(exported.value.json).route.rules,
    expansion.preview.route.map(rule => ({ ...rule.conditions, ...rule.action })));
});

test('shows known direct action parameters for an equivalent inline Schema', () => {
  const expansion = expandTemplate({
    template: `// @sing-box-version 1.15
{ "route": { "rules": [
  { "network_type": "wifi", "action": "direct", "connect_timeout": "2s" },
  { "type": "logical", "mode": "or", "rules": [{ "domain": "example.test" }], "action": "direct", "network_type": "wifi" }
] } }`,
    platform: 'android',
    target: {
      version: '1.15.0-alpha.10',
      schema: { properties: { route: { properties: { rules: { items: { properties: {
        action: { const: 'direct' }, connect_timeout: { type: 'string' }, network_type: { type: 'string' },
      } } } } } } },
    },
  });
  assert.ok(expansion.exportConfig().ok);
  assert.deepEqual(expansion.preview.route.map(rule => [rule.conditions.network_type, rule.action]), [
    ['wifi', { action: 'direct', connect_timeout: '2s' }],
    [undefined, { action: 'direct', network_type: 'wifi' }],
  ]);
});

test('keeps a preview when the platform is outside the template declaration', () => {
  const expansion = expandTemplate({
    template: templateWithRules, platform: 'ios', target: { version: '1.14.4', schema: schema14 },
  });
  assert.equal(expansion.preview.dns.length, 2);
  const exported = expansion.exportConfig();
  assert.equal(exported.ok, false);
  assert.ok(exported.diagnostics.some(d => d.code === 'TEMPLATE_PLATFORM_UNSUPPORTED' && d.path === '/platform'));
});

test('reports an unfilled outbound on a retained rule and keeps that rule in preview', () => {
  const input = {
    template: `// @sing-box-version 1.14
{
  "route": { "rules": [
    // @platforms android
    {
      "domain": "example.test",
      // @require-outbound
      "outbound": "chosen"
    }
  ] }
}`,
    target: { version: '1.14.4', schema: schema14 },
  };
  const android = expandTemplate({ ...input, platform: 'android' });
  assert.equal(android.preview.route.length, 1);
  const exported = android.exportConfig();
  assert.equal(exported.ok, false);
  assert.ok(exported.diagnostics.some(d => d.code === 'TEMPLATE_OUTBOUND_REQUIRED' && d.path === '/route/rules/0/outbound' && d.line === 8));
  assert.ok(expandTemplate({ ...input, platform: 'windows' }).exportConfig().ok);
});

test('maps a Schema error after platform filtering to the original rule line', () => {
  const expansion = expandTemplate({
    template: templateWithRules.replace('"port": 25', '"port": "not a port"'),
    platform: 'windows',
    target: {
      version: '1.14.4',
      schema: {
        properties: {
          route: { properties: { rules: {
            prefixItems: [{}, { properties: { rules: { prefixItems: [{}, { properties: { port: { type: 'integer' } } }] } } }],
          } } },
        },
      },
    },
  });
  assert.equal(expansion.preview.route.length, 2);
  const exported = expansion.exportConfig();
  assert.equal(exported.ok, false);
  assert.ok(exported.diagnostics.some(d => d.code === 'SCHEMA_INVALID' && d.path === '/route/rules/1/rules/1/port' && d.line === 13));
});

test('reports a Schema with missing dependencies without fetching it or falling back', () => {
  const expansion = expandTemplate({
    template: templateWithRules, platform: 'windows',
    target: { version: '1.14.4', schema: { $ref: 'https://example.invalid/referenced-schema.json' } },
  });
  const exported = expansion.exportConfig();
  assert.equal(exported.ok, false);
  assert.ok(exported.diagnostics.some(d => d.code === 'TARGET_SCHEMA_INVALID' && d.path === '/target/schema'));
});

test('rejects a numeric template value that cannot survive JSON export', () => {
  const result = expandTemplate({
    template: '// @sing-box-version 1.14\n{ "limit": 1e999 }', platform: 'windows',
    target: { version: '1.14.4', schema: { type: 'object' } },
  }).exportConfig();
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.some(d => d.code === 'TEMPLATE_JSONC_INVALID' && d.path === '/limit' && d.line === 2));
});

test('keeps an explicit log level across template changes and preserves the other log fields', () => {
  const input = {
    template: templateWithRules, platform: 'windows' as const,
    target: { version: '1.14.4', schema: { type: 'object' } },
    settings: { logLevel: 'info' },
  };
  const initial = expandTemplate(input);
  input.template = input.template.replace('"level": "info"', '"level": "debug"');
  const explicit = expandTemplate(input);
  const following = expandTemplate({ ...input, settings: {} });
  for (const [expansion, expected] of [[initial, 'info'], [explicit, 'info'], [following, 'debug']] as const) {
    const result = expansion.exportConfig();
    assert.ok(result.ok);
    assert.deepEqual(JSON.parse(result.value.json).log, { level: expected, timestamp: true });
  }
});

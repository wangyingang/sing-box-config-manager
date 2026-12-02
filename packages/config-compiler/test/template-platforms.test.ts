import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate, inspectTemplate, type TargetPlatform, type TemplateExpansionInput } from '@sing-box-config-manager/config-compiler';
import schema from '../schemas/sing-box-1.14.4.json' with { type: 'json' };

const target = { version: '1.14.4', schema };
const template = `// @sing-box-version 1.14
{
  "outbounds": [{ "type": "direct", "tag": "lan" }],
  "dns": {
    "servers": [{ "type": "local", "tag": "local" }],
    "rules": [
      { "domain": "before.example", "action": "reject" },
      // @platforms android
      { "package_name": ["example.fixed"], "domain": "fixed.example", "action": "route", "server": "local" },
      // @user-dns-rules
      { "domain": "after.example", "action": "reject" }
    ]
  },
  "route": { "rules": [
    { "domain": "before.example", "action": "reject" },
    // @platforms android
    { "package_name": ["example.fixed"], "domain": "fixed.example", "action": "route",
      // @require-outbound
      "outbound": "android-proxy"
    },
    // @user-route-rules
    { "domain": "after.example", "action": "reject" }
  ] }
}`;
const outbound = { type: 'socks', tag: 'proxy', server: '192.0.2.1', server_port: 1080 };

test('filters complete DNS and Route rules in a universal template and needs only active outbound selections', () => {
  const inspection = inspectTemplate(template);
  assert.ok(inspection.ok);
  assert.equal(inspection.value.platforms, null);
  assert.deepEqual(inspection.value.requiredOutbounds[0].references.map(reference => reference.platforms), [['android']]);

  const android = expandTemplate({ template, platform: 'android', target, userOutbounds: [outbound] });
  assert.equal(android.exportConfig().ok, false);
  assert.ok(android.diagnostics.some(d => d.code === 'TEMPLATE_OUTBOUND_REQUIRED' && d.path === '/route/rules/1/outbound'));

  const selected = expandTemplate({ template, platform: 'android', target, userOutbounds: [outbound],
    outboundSelections: { 'android-proxy': 'proxy' } });
  const windows = expandTemplate({ template, platform: 'windows', target });
  for (const [platform, expansion] of [['android', selected], ['windows', windows]] as const) {
    const result = expansion.exportConfig();
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
    const config = JSON.parse(result.value.json);
    for (const section of ['dns', 'route'] as const) {
      assert.deepEqual(config[section].rules, [
        { domain: 'before.example', action: 'reject' },
        ...(platform === 'android' ? [{
          package_name: ['example.fixed'], domain: 'fixed.example', action: 'route',
          ...(section === 'dns' ? { server: 'local' } : { outbound: 'proxy' }),
        }] : []),
        { domain: 'after.example', action: 'reject' },
      ]);
      assert.deepEqual(expansion.preview[section].map(rule => ({ ...rule.conditions, ...rule.action })), config[section].rules);
    }
  }
  assert.deepEqual(windows.preview.requiredOutbounds, []);
});

test('template authors see each incompatible platform and the original nested rule field', () => {
  const invalid = `// @sing-box-version 1.14
// @template-platforms android, windows, macos-appstore
{ "route": { "rules": [
  { "domain": "first.example", "action": "reject" },
  // @platforms android, windows, macos-standalone
  { "TYPE": "logical", "mode": "or", "rules": [
    { "package_name": ["example.app"] },
    { "domain": "fallback.example" }
  ], "action": "reject" },
  { "process_name": "Example", "action": "reject" }
] } }`;
  const inspected = inspectTemplate(invalid);
  assert.equal(inspected.ok, false);
  assert.deepEqual(inspected.diagnostics.map(({ severity, path, line, platform }) => [severity, path, line, platform]), [
    ['error', '/route/rules/1/rules/0/package_name', 7, 'windows'],
    ['error', '/route/rules/2/process_name', 10, 'macos-appstore'],
    ['error', '/route/rules/2/process_name', 10, 'android'],
  ]);

  const expanded = expandTemplate({ template: invalid, platform: 'windows', target: { ...target, schema: true } });
  assert.equal(expanded.preview.route.length, 3);
  assert.equal(expanded.exportConfig().ok, false);
  assert.ok(expanded.diagnostics.some(d => d.code === 'TEMPLATE_RULE_PLATFORM_UNSUPPORTED'
    && d.platform === 'windows' && d.path === '/route/rules/1/rules/0/package_name'));
  const unsupported = expandTemplate({ template: invalid, platform: 'ios', target });
  assert.equal(unsupported.preview.route.length, 2);
  assert.equal(unsupported.exportConfig().ok, false);
  assert.ok(unsupported.diagnostics.some(d => d.code === 'TEMPLATE_PLATFORM_UNSUPPORTED'));
});

test('warns about an unfamiliar field accepted by the target Schema and preserves its value', () => {
  const source = `// @sing-box-version 1.15
{ "dns": { "rules": [{ "domain": "example.test", "future_match": "draft", "action": "reject" }] } }`;
  const inspected = inspectTemplate(source);
  assert.ok(inspected.ok);
  assert.ok(inspected.diagnostics.some(d => d.code === 'TEMPLATE_RULE_PLATFORM_UNKNOWN'
    && d.path === '/dns/rules/0/future_match' && d.severity === 'warning'));

  const compile = (type: 'string' | 'integer', checkLog = false) => expandTemplate({
    template: source, platform: 'android',
    target: { version: '1.15.0-alpha.1', schema: {
      properties: { dns: { properties: { rules: { items: { properties: { future_match: { type } } } } } } },
      ...(checkLog && { required: ['log'] }),
    } },
  });
  const result = compile('string').exportConfig();
  assert.ok(result.ok);
  assert.deepEqual(result.diagnostics.map(({ code, severity, path, platform }) => [code, severity, path, platform]), [
    ['TEMPLATE_RULE_PLATFORM_UNKNOWN', 'warning', '/dns/rules/0/future_match', 'android'],
  ]);
  assert.equal(JSON.parse(result.value.json).dns.rules[0].future_match, 'draft');

  const rejected = compile('integer').exportConfig();
  assert.equal(rejected.ok, false);
  assert.ok(rejected.diagnostics.some(d => d.code === 'SCHEMA_INVALID'));
  assert.ok(rejected.diagnostics.every(d => d.code !== 'TEMPLATE_RULE_PLATFORM_UNKNOWN'));

  const unrelatedError = compile('string', true).exportConfig();
  assert.equal(unrelatedError.ok, false);
  assert.ok(unrelatedError.diagnostics.some(d => d.code === 'SCHEMA_INVALID' && d.path === '/log'));
  assert.ok(unrelatedError.diagnostics.some(d => d.code === 'TEMPLATE_RULE_PLATFORM_UNKNOWN'
    && d.path === '/dns/rules/0/future_match'));
});

test('retains an incompatible selected preset at its business position until explicitly disabled', () => {
  const preset = { name: 'Android apps', platforms: ['android'] satisfies TargetPlatform[],
    conditions: { package_name: ['example.chat', 'example.call'] } };
  const appBusiness = {
    id: 'chat',
    dns: { domains: [{ value: 'chat.example' }], action: { type: 'route', server: 'local' } },
    route: { preset, action: { type: 'route', outbound: 'proxy' } },
  } as const;
  const before = { id: 'before', route: { domains: [{ value: 'one.example' }], action: { type: 'reject' } } } as const;
  const after = { id: 'after', route: { domains: [{ value: 'two.example' }], action: { type: 'reject' } } } as const;
  const input = { template, target, userOutbounds: [outbound], outboundSelections: { 'android-proxy': 'proxy' },
    businesses: [before, appBusiness, after] };
  const compile = (platform: TargetPlatform, businesses: TemplateExpansionInput['businesses'] = input.businesses) =>
    expandTemplate({ ...input, platform, businesses });

  const android = compile('android').exportConfig();
  assert.ok(android.ok, JSON.stringify(android.diagnostics));
  assert.deepEqual(JSON.parse(android.value.json).route.rules.slice(2, 5), [
    { domain_suffix: ['one.example'], action: 'reject' },
    { package_name: ['example.chat', 'example.call'], action: 'route', outbound: 'proxy' },
    { domain_suffix: ['two.example'], action: 'reject' },
  ]);

  const windows = compile('windows');
  assert.equal(windows.exportConfig().ok, false);
  assert.deepEqual(windows.preview.route.slice(1, 4).map(rule => rule.source.kind === 'business' && rule.source.id),
    ['before', 'chat', 'after']);
  assert.deepEqual(windows.preview.route[2].conditions, preset.conditions);
  assert.deepEqual(windows.preview.route[2].action, { action: 'route', outbound: 'proxy' });
  const errors = windows.diagnostics.filter(d => d.severity === 'error');
  assert.equal(errors.length, 1);
  const [error] = errors;
  assert.equal(error.code, 'BUSINESS_PRESET_PLATFORM_UNSUPPORTED');
  assert.equal(error.platform, 'windows');
  assert.equal(error.path, '/businesses/1/route/preset');
  assert.deepEqual(error.business, windows.preview.route[2].source);
  assert.equal(error.business?.preset, 'Android apps');
  for (const text of ['chat', 'Android apps', 'windows']) assert.ok(error.message.includes(text));

  const disabled = [before, { ...appBusiness, enabled: false }, after];
  for (const platform of ['windows', 'android'] as const) {
    const expansion = compile(platform, disabled);
    const result = expansion.exportConfig();
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
    assert.ok(expansion.diagnostics.every(d => d.business?.id !== 'chat'));
    for (const section of ['dns', 'route'] as const) {
      assert.ok(expansion.preview[section].every(rule => rule.source.kind !== 'business' || rule.source.id !== 'chat'));
      assert.equal(JSON.parse(result.value.json)[section].rules.length,
        (platform === 'android' ? 3 : 2) + (section === 'route' ? 2 : 0));
    }
  }
  const reenabled = compile('android', [before, { ...appBusiness, enabled: true }, after]).exportConfig();
  assert.deepEqual(reenabled, android);
});

test('keeps a desktop preset as one condition set alongside manual Route matches', () => {
  const preset = {
    name: 'Desktop browser', platforms: ['windows', 'macos-standalone'] as const,
    conditions: { process_name: ['browser'], process_path: ['/opt/browser'] },
  };
  const expansion = expandTemplate({
    template, platform: 'windows', target,
    businesses: [{
      id: 'browser',
      route: { preset, domains: [{ value: 'browser.example' }], action: { type: 'route', outbound: 'lan' } },
    }],
  });
  const result = expansion.exportConfig();
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  assert.deepEqual(JSON.parse(result.value.json).route.rules[1], {
    type: 'logical', mode: 'or',
    rules: [{ domain_suffix: ['browser.example'] }, { process_name: ['browser'], process_path: ['/opt/browser'] }],
    action: 'route', outbound: 'lan',
  });
});

test('rejects a preset declaration whose specified matcher cannot work on the selected platform', () => {
  const expansion = expandTemplate({
    template, platform: 'windows', target,
    businesses: [{
      id: 'invalid',
      route: {
        preset: { name: 'Apps', platforms: ['windows'], conditions: { package_name: 'example.app' } },
        action: { type: 'reject' },
      },
    }],
  });
  assert.equal(expansion.exportConfig().ok, false);
  assert.ok(expansion.diagnostics.some(d => d.code === 'BUSINESS_PRESET_FIELD_UNSUPPORTED'
    && d.platform === 'windows' && d.path === '/businesses/0/route/preset/conditions/package_name'));
  assert.deepEqual(expansion.preview.route[1].conditions, { package_name: 'example.app' });
});

test('allows Wi-Fi rule fields on a Windows target with native WLAN support', () => {
  const template = `// @sing-box-version 1.14
// @template-platforms windows
{ "route": { "rules": [
  { "wifi_ssid": "Office", "wifi_bssid": "00:00:5e:00:53:00", "action": "reject" }
] } }`;
  assert.ok(inspectTemplate(template).ok);
  const result = expandTemplate({ template, target, platform: 'windows' }).exportConfig();
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  assert.equal(JSON.parse(result.value.json).route.rules[0].wifi_ssid, 'Office');
});

test('reports unsupported preset fields instead of silently broadening a valid matcher', () => {
  const conditions = { process_name: 'browser', unsupported_condition: true };
  const expansion = expandTemplate({
    template, platform: 'windows', target,
    businesses: [{
      id: 'browser',
      route: {
        preset: { name: 'Desktop browser', platforms: ['windows'], conditions },
        action: { type: 'reject' },
      },
    }],
  });
  assert.equal(expansion.exportConfig().ok, false);
  assert.ok(expansion.diagnostics.some(d => d.code === 'BUSINESS_PRESET_CONDITION_INVALID'
    && d.path === '/businesses/0/route/preset/conditions/unsupported_condition'));
});

test('keeps a platform preset, rule set and manual matches as separate alternatives in one business', () => {
  const businesses = [{
    id: 'work',
    route: {
      ruleSets: ['work-sites'],
      domains: [{ value: 'work.example' }],
      preset: { name: 'Work app', platforms: ['android'], conditions: { package_name: 'example.work' } },
      action: { type: 'route', outbound: 'lan' },
    },
  }] satisfies NonNullable<TemplateExpansionInput['businesses']>;
  const input: TemplateExpansionInput = {
    template, platform: 'android', target, businesses, userOutbounds: [outbound],
    outboundSelections: { 'android-proxy': 'proxy' },
    userInlineRuleSets: [{ type: 'inline', tag: 'work-sites', rules: [{ domain: 'support.example' }] }],
  };
  const android = expandTemplate(input).exportConfig();
  assert.ok(android.ok, JSON.stringify(android.diagnostics));
  const result = JSON.parse(android.value.json);
  assert.deepEqual(result.route.rules[2], {
    type: 'logical', mode: 'or',
    rules: [{ rule_set: ['work-sites'] }, { domain_suffix: ['work.example'] }, { package_name: 'example.work' }],
    action: 'route', outbound: 'lan',
  });
  assert.equal(result.route.rule_set[0].tag, 'work-sites');

  const windows = expandTemplate({ ...input, platform: 'windows' });
  assert.equal(windows.exportConfig().ok, false);
  assert.deepEqual(windows.preview.route[1].conditions.rules, result.route.rules[2].rules);
  assert.ok(windows.diagnostics.some(d => d.code === 'BUSINESS_PRESET_PLATFORM_UNSUPPORTED'));

  const disabled = expandTemplate({ ...input, platform: 'windows',
    businesses: [{ ...businesses[0], enabled: false }] });
  const exported = disabled.exportConfig();
  assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
  assert.equal(disabled.preview.route.length, 2);
  assert.equal(JSON.parse(exported.value.json).route.rule_set, undefined);
});

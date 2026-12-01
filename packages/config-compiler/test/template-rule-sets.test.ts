import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parse } from 'jsonc-parser';
import { expandTemplate, inspectTemplate, type TemplateExpansionInput } from '../src/index.js';
import schema from '../schemas/sing-box-1.14.4.json' with { type: 'json' };

const target = { version: '1.14.4', schema };
const platform = 'macos-standalone' as const;
const github = { id: 'catalog-github', tag: 'github', url: 'https://rules.example/stable/github.srs', usage: 'domain' } as const;

function exported(input: TemplateExpansionInput) {
  const result = expandTemplate(input).exportConfig();
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  return JSON.parse(result.value.json);
}

const aliasedRuleSet = `// @sing-box-version 1.14
{
  "dns": { "rules": [{ "RULE_SET": "work", "action": "reject" }] },
  "route": { "rule_set": [
    { "type": "inline", "tag": "work", "rules": [{ "domain": "work.example" }] }
  ] }
}`;

function targetWithDnsRuleField(field: string) {
  const rule = {
    properties: { [field]: { type: 'string' }, action: { const: 'reject' } },
    additionalProperties: false,
  };
  return {
    version: target.version,
    schema: { properties: { dns: { properties: { rules: { items: rule } } } } },
  };
}

test('retains a rule set referenced by a DNS field alias when the target Schema accepts the spelling', () => {
  const input = { template: aliasedRuleSet, platform };
  const config = exported({ ...input, target: targetWithDnsRuleField('RULE_SET') });
  assert.deepEqual(config.dns.rules, [{ RULE_SET: 'work', action: 'reject' }]);
  assert.deepEqual(config.route.rule_set, [{ type: 'inline', tag: 'work', rules: [{ domain: 'work.example' }] }]);

  const rejected = expandTemplate({ ...input, target }).exportConfig();
  assert.equal(rejected.ok, false);
  assert.ok(rejected.diagnostics.some(d => d.code === 'SCHEMA_INVALID' && d.path === '/dns/rules/0' && d.line === 3));
});

test('matches a known reference field using Unicode simple case folding', () => {
  const field = 'rule_\u017fet';
  const template = aliasedRuleSet.replace('RULE_SET', field);
  const config = exported({ template, platform, target: targetWithDnsRuleField(field) });
  assert.deepEqual(config.dns.rules, [{ [field]: 'work', action: 'reject' }]);
  assert.deepEqual(config.route.rule_set, [{ type: 'inline', tag: 'work', rules: [{ domain: 'work.example' }] }]);
});

test('an unknown DNS rule field survives export without retaining a declaration whose tag matches its value', () => {
  const template = aliasedRuleSet.replace('"RULE_SET"', '"future_option"');
  const config = exported({ template, platform, target: targetWithDnsRuleField('future_option') });
  assert.deepEqual(config.dns.rules, [{ future_option: 'work', action: 'reject' }]);
  assert.deepEqual(config.route.rule_set, []);
});

test('retains a DNS source IP rule set through aliased logical rule fields and its rule list', () => {
  const template = `// @sing-box-version 1.14
{
  "dns": { "RULES": [{ "TYPE": "logical", "mode": "or", "RULES": [
    { "Rule_Set": ["source"], "RULE_SET_IP_CIDR_MATCH_SOURCE": true }
  ], "action": "reject" }] },
  "route": { "rule_set": [
    { "type": "inline", "tag": "source", "rules": [{ "ip_cidr": "192.0.2.0/24" }] }
  ] }
}`;
  const targetWithRuleListAlias = {
    version: target.version,
    schema: { properties: { dns: { properties: { RULES: { type: 'array' } }, additionalProperties: false } } },
  };
  const input = { template, platform, target: targetWithRuleListAlias };
  const config = exported(input);
  assert.deepEqual(config.dns.RULES[0].RULES, [{ Rule_Set: ['source'], RULE_SET_IP_CIDR_MATCH_SOURCE: true }]);
  assert.deepEqual(config.route.rule_set.map((entry: { tag: string }) => entry.tag), ['source']);

  const unresolved = expandTemplate({ ...input, template: template.replace('"tag": "source"', '"tag": "other"') }).exportConfig();
  assert.equal(unresolved.ok, false);
  assert.ok(unresolved.diagnostics.some(d => d.code === 'TEMPLATE_RULE_SET_MISSING'
    && d.path === '/dns/RULES/0/RULES/0/Rule_Set/0' && d.line === 4));
});

test('a fixed template rule must declare its own rule set even if a business uses that catalog tag', () => {
  const template = `// @sing-box-version 1.14
{
  "route": { "rules": [
    { "type": "logical", "mode": "or", "rules": [{ "rule_set": "github" }], "action": "reject" },
    // @user-route-rules
    { "domain": "other.example", "action": "reject" }
  ] }
}`;
  const path = '/route/rules/0/rules/0/rule_set';
  const inspection = inspectTemplate(template);
  assert.equal(inspection.ok, false);
  assert.ok(inspection.diagnostics.some(d => d.code === 'TEMPLATE_RULE_SET_MISSING' && d.path === path && d.line === 4));
  const expansion = expandTemplate({
    template, platform, target,
    publicRuleSets: [github],
    businesses: [{ id: 'github-business', route: { publicRuleSets: [github.id], action: { type: 'reject' } } }],
  });
  assert.equal(expansion.exportConfig().ok, false);
  assert.ok(expansion.diagnostics.some(d => d.code === 'TEMPLATE_RULE_SET_MISSING' && d.path === path));
  assert.equal(expansion.preview.route.length, 3);
});

const insertions = `// @sing-box-version 1.14
{
  "dns": { "rules": [
    // @user-dns-rules
  ] },
  "outbounds": [{ "type": "direct", "tag": "direct" }],
  "http_clients": [{ "tag": "downloads" }, { "tag": "template-client" }],
  "route": {
    "default_http_client": "downloads",
    "rules": [
      // @user-route-rules
    ],
    "rule_set": [
      { "type": "remote", "tag": "template-github", "format": "binary", "url": "${github.url}",
        "http_client": "template-client", "update_interval": "3h" }
    ]
  }
}`;

test('businesses share the template tag and the original download settings for one stable SRS URL', () => {
  const alias = { ...github, id: 'github-alias', tag: 'another-github' };
  const config = exported({
    template: insertions, platform, target, publicRuleSets: [github, alias],
    businesses: [
      { id: 'first', dns: { publicRuleSets: [github.id], action: { type: 'reject' } },
        route: { publicRuleSets: [github.id], action: { type: 'route', outbound: 'direct' } } },
      { id: 'second', route: { publicRuleSets: [alias.id], action: { type: 'reject' } } },
    ],
  });
  assert.deepEqual(config.dns.rules, [{ rule_set: ['template-github'], action: 'reject' }]);
  assert.deepEqual(config.route.rules, [
    { rule_set: ['template-github'], action: 'route', outbound: 'direct' },
    { rule_set: ['template-github'], action: 'reject' },
  ]);
  assert.deepEqual(config.route.rule_set, [
    { type: 'remote', tag: 'template-github', format: 'binary', url: github.url,
      http_client: 'template-client', update_interval: '3h' },
  ]);
});

const ips = { id: 'ips', tag: 'ip-set', url: 'https://rules.example/stable/ips.srs', usage: 'ip' } as const;
const mixed = { id: 'mixed', tag: 'mix-set', url: 'https://rules.example/stable/mixed.srs', usage: 'mixed' } as const;

test('creates remote declarations only for public selections that appear in final rules', () => {
  const alias = { ...ips, id: 'ips-alias', tag: 'alternate-ips' };
  const input = {
    template: insertions, platform, target, publicRuleSets: [github, ips, mixed, alias],
    businesses: [{ id: 'targets', route: { publicRuleSets: [ips.id, mixed.id], action: { type: 'reject' } } },
      { id: 'reuse', route: { publicRuleSets: [alias.id], action: { type: 'route', outbound: 'direct' } } },
      { id: 'disabled', enabled: false, route: { publicRuleSets: [github.id], action: { type: 'reject' } } }],
  } satisfies TemplateExpansionInput;
  const config = exported(input);
  assert.equal(config.route.default_http_client, 'downloads');
  assert.deepEqual(config.route.rule_set, [
    { type: 'remote', tag: 'ip-set', format: 'binary', url: ips.url },
    { type: 'remote', tag: 'mix-set', format: 'binary', url: mixed.url },
  ]);
  assert.deepEqual(config.route.rules, [
    { rule_set: ['ip-set', 'mix-set'], action: 'reject' },
    { rule_set: ['ip-set'], action: 'route', outbound: 'direct' },
  ]);
  assert.deepEqual(exported({ ...input, businesses: [] }).route.rule_set, []);
});

test('a DNS business can match either multiple domain sets or its own domain, and locates IP misuse', () => {
  const extra = { id: 'other', tag: 'other-set', url: 'https://rules.example/stable/other.srs', usage: 'domain' } as const;
  const business = {
    id: 'development', dns: {
      publicRuleSets: [github.id, extra.id], domains: [{ value: 'my.example', match: 'domain' }],
      action: { type: 'reject' },
    }, route: { publicRuleSets: [ips.id, mixed.id], action: { type: 'reject' } },
  } satisfies NonNullable<TemplateExpansionInput['businesses']>[number];
  const input = { template: insertions, platform, target, publicRuleSets: [github, extra, ips, mixed] };
  const config = exported({ ...input, businesses: [business] });
  assert.deepEqual(config.dns.rules, [{
    type: 'logical', mode: 'or', rules: [
      { rule_set: ['template-github', 'other-set'] },
      { domain: ['my.example'] },
    ], action: 'reject',
  }]);
  for (const badSet of [ips, mixed]) {
    const expansion = expandTemplate({
      ...input, businesses: [{ ...business, dns: { ...business.dns, publicRuleSets: [github.id, badSet.id] } }],
    });
    const diagnostic = expansion.diagnostics.find(d => d.code === 'RULE_SET_USAGE_MISMATCH');
    assert.equal(diagnostic?.path, '/businesses/0/dns/publicRuleSets/1');
    assert.equal(diagnostic.business?.id, 'development');
    assert.ok(diagnostic.message.includes(badSet.tag));
    assert.deepEqual(expansion.preview.route[0].conditions, { rule_set: ['ip-set', 'mix-set'] });
    assert.equal(expansion.exportConfig().ok, false);
  }
});

test('conflicting local tags block export only while both contents are referenced', () => {
  const template = insertions.replace('// @user-route-rules', `// @platforms windows
      { "rule_set": "template-github", "action": "reject" },
      // @user-route-rules`);
  const entry = { ...ips, tag: 'template-github' };
  const input = {
    template, target, publicRuleSets: [entry],
    businesses: [{ id: 'country', route: { publicRuleSets: [entry.id], action: { type: 'reject' } } }],
  } satisfies Omit<TemplateExpansionInput, 'platform'>;
  const windows = expandTemplate({ ...input, platform: 'windows' });
  const conflict = windows.diagnostics.find(d => d.code === 'RULE_SET_TAG_CONFLICT');
  assert.ok(conflict);
  assert.match(conflict.message, /\/route\/rules\/0\/rule_set/);
  assert.match(conflict.message, /country.*\/businesses\/0\/route\/publicRuleSets\/0/);
  assert.equal(windows.exportConfig().ok, false);
  const config = exported({ ...input, platform });
  assert.deepEqual(config.route.rule_set, [{ type: 'remote', tag: 'template-github', format: 'binary', url: ips.url }]);
  const fixedOnly = exported({ ...input, platform: 'windows', businesses: [] });
  assert.equal(fixedOnly.route.rule_set[0].url, github.url);
});

test('keeps TUN rule-set references and preserves unrelated fields with values equal to a tag', () => {
  const template = `// @sing-box-version 1.14
{
  "inbounds": [{ "type": "tun", "route_address_set": "include", "route_exclude_address_set": ["exclude"] }],
  "route": { "rule_set": [
    { "type": "local", "tag": ["unused", "include", "exclude"], "format": "binary", "path": "{tag}.srs" },
    { "type": "inline", "tag": "coincidence", "rules": [{ "domain": "example.org" }] }
  ] },
  "future_feature": { "rule_set": "coincidence", "route_address_set": "unused" }
}`;
  const targetWithFutureField = {
    version: target.version,
    schema: { ...schema, properties: { ...schema.properties, future_feature: { type: 'object' } } },
  };
  const config = exported({ template, platform, target: targetWithFutureField });
  assert.deepEqual(config.route.rule_set, [{ type: 'local', tag: ['include', 'exclude'], format: 'binary', path: '{tag}.srs' }]);
  assert.deepEqual(config.inbounds[0].route_address_set, 'include');
  assert.deepEqual(config.inbounds[0].route_exclude_address_set, ['exclude']);
  assert.deepEqual(config.future_feature, { rule_set: 'coincidence', route_address_set: 'unused' });

  const withAliases = template
    .replace('"route_address_set": "include"', '"ROUTE_ADDRESS_SET": "include"')
    .replace('"route_exclude_address_set": ["exclude"]', '"Route_Exclude_Address_Set": ["exclude"]');
  const aliasSchema = { ...targetWithFutureField.schema, properties: {
    ...targetWithFutureField.schema.properties, inbounds: { type: 'array' },
  } };
  const aliased = exported({ template: withAliases, platform, target: { ...targetWithFutureField, schema: aliasSchema } });
  assert.deepEqual(aliased.route.rule_set, config.route.rule_set);
  assert.deepEqual(aliased.inbounds[0], { type: 'tun', ROUTE_ADDRESS_SET: 'include', Route_Exclude_Address_Set: ['exclude'] });
});

test('checks both template and catalog platform restrictions at the active references', () => {
  const template = insertions
    .replace('{ "type": "remote"', '// @platforms windows\n      { "type": "remote"')
    .replace('// @user-route-rules', `// @platforms macos-standalone
      { "rule_set": "template-github", "action": "reject" },
      // @user-route-rules`);
  const business = { id: 'github', route: { publicRuleSets: [github.id], action: { type: 'reject' } } } as const;
  const macOS = expandTemplate({ template, platform, target, publicRuleSets: [github], businesses: [business] });
  assert.equal(macOS.exportConfig().ok, false);
  assert.deepEqual(macOS.diagnostics.filter(d => d.code === 'RULE_SET_PLATFORM_UNSUPPORTED').map(d => d.path), [
    '/route/rules/0/rule_set', '/businesses/0/route/publicRuleSets/0',
  ]);
  const windows = expandTemplate({
    template, platform: 'windows', target,
    publicRuleSets: [{ ...github, platforms: ['ios'] }], businesses: [business],
  });
  assert.equal(windows.exportConfig().ok, false);
  assert.equal(windows.diagnostics.find(d => d.code === 'RULE_SET_PLATFORM_UNSUPPORTED')?.business?.id, 'github');
  assert.equal(exported({ template, platform: 'windows', target }).route.rule_set.length, 0);
});

test('GitHub keeps 14 of 20 reference declarations, with china-ips kept by Route even after ECS removal', () => {
  // Adapt the historical example's placeholders to template directives and in-memory node inputs.
  const reference = readFileSync(new URL(
    '../../../docs/history/config-compiler-handoff-2026-11-30/config-common.jsonc', import.meta.url,
  ), 'utf8');
  assert.equal(parse(reference).route.rule_set.length, 20);
  const template = '// @sing-box-version 1.14\n' + reference
    .replace('"detour": "dmit-vps"', '// @require-outbound\n        "detour": "ai-egress"')
    .replace('"outbound": "dmit-vps"', '// @require-outbound\n        "outbound": "ai-egress"')
    .replace('      // ==================== 用户自定义业务 DNS Policy', '      // @user-dns-rules\n      // ==================== 用户自定义业务 DNS Policy')
    .replace('      // ==================== 用户自定义业务 Route Policy', '      // @user-route-rules\n      // ==================== 用户自定义业务 Route Policy')
    .replace('      {\n        "query_type": "A",\n        "match_response": "first"', '      // @with-ecs\n      {\n        "query_type": "A",\n        "match_response": "first"')
    .replace('        "client_subnet": "${CLIENT_CN_IPV4_PREFIX}",\n', '')
    .replace('      {\n        "match_response": "ecs"', '      // @with-ecs\n      {\n        "match_response": "ecs"')
    .replace(/      "tag": "auto",\n      "outbounds":/, '      "tag": "auto",\n      // @user-outbound-append-members\n      "outbounds":')
    .replace(/\{\s*"type": "(?:shadowsocks|vless|hysteria2)",\s*"tag": "([^"]+)"\s*\}/g,
      (_, tag: string) => `{ "type": "socks", "tag": "${tag}", "server": "192.0.2.10", "server_port": 1080 }`);
  const stable = 'https://raw.githubusercontent.com/wangyingang/sing-box-rule-artifacts/main/stable';
  const publicRuleSets = [
    { ...github, url: `${stable}/github/domains.srs` },
    { ...ips, url: `${stable}/china-ips/ips.srs`, tag: 'china-ips' },
    { ...ips, url: `${stable}/chatgpt-voice/ips.srs`, id: 'voice', tag: 'chatgpt-voice' },
  ];
  for (const trustedEcsSubnet of ['223.5.5.0/24', null]) {
    const config = exported({
      template, platform, target, trustedEcsSubnet, settings: { ecsEnabled: true }, publicRuleSets,
      outboundSelections: { 'ai-egress': 'jms-s1' }, outboundMemberAppends: { auto: ['jms-s1'] },
      businesses: [{
        id: 'github', dns: { publicRuleSets: [github.id], action: { type: 'route', server: 'dns-proxy' } },
        route: { publicRuleSets: [github.id], action: { type: 'route', outbound: 'jms-s1' } },
      }, {
        id: 'voice', route: { publicRuleSets: ['voice'], action: { type: 'route', outbound: 'jms-s1' } },
      }],
    });
    assert.deepEqual(config.route.rule_set.map((set: { tag: string }) => set.tag), [
      'local-names', 'ech-sensitive', 'custom-direct-domains', 'custom-direct-ips', 'custom-proxy-domains',
      'custom-proxy-ips', 'anthropic', 'google-deepmind', 'openai', 'chatgpt-voice', 'github',
      'china-ips', 'china-domains', 'global',
    ]);
    assert.equal(config.dns.rules.filter((rule: { rule_set?: string }) => rule.rule_set === 'china-ips').length,
      trustedEcsSubnet ? 2 : 0);
    const githubDNS = config.dns.rules.findIndex((rule: { rule_set?: string[] }) => rule.rule_set?.[0] === 'github');
    const githubRoute = config.route.rules.findIndex((rule: { rule_set?: string[] }) => rule.rule_set?.[0] === 'github');
    assert.deepEqual(config.dns.rules[githubDNS],
      { rule_set: ['github'], action: 'route', server: 'dns-proxy' });
    assert.deepEqual(config.route.rules[githubRoute],
      { rule_set: ['github'], action: 'route', outbound: 'jms-s1' });
    assert.deepEqual(config.route.rules[githubRoute + 1],
      { rule_set: ['chatgpt-voice'], action: 'route', outbound: 'jms-s1' });
    assert.ok(config.route.rules[githubRoute - 1].rule_set.includes('chatgpt-voice'));
    assert.equal(config.route.rules[githubRoute - 1].outbound, 'jms-s1');
    assert.equal(config.dns.rules[githubDNS - 1].server, 'dns-ai');
    assert.equal(config.dns.servers.find((server: { tag: string }) => server.tag === 'dns-ai').detour, 'jms-s1');
    assert.equal(config.route.rules.at(-1).rule_set, 'china-ips');
  }
});

test('prunes unused tag collisions and required outbound references before validating remaining declarations', () => {
  const template = insertions.replace('"rule_set": [', `"rule_set": [
      { "type": "remote", "tag": "direct", "format": "binary", "url": "https://rules.example/unused.srs",
        "http_client": {
          // @require-outbound
          "detour": "unused-egress"
        }
      },`);
  const input = { template, platform, target, publicRuleSets: [github] };
  const businesses = [{ id: 'github', route: { publicRuleSets: [github.id], action: { type: 'reject' } } }] as const;
  const expanded = expandTemplate({ ...input, businesses });
  assert.deepEqual(expanded.preview.requiredOutbounds, []);
  assert.ok(expanded.exportConfig().ok, JSON.stringify(expanded.diagnostics));

  const active = template.replace('// @user-route-rules', '{ "rule_set": "direct", "action": "reject" }');
  const retained = expandTemplate({ ...input, template: active });
  assert.equal(retained.preview.requiredOutbounds[0]?.name, 'unused-egress');
  assert.ok(retained.diagnostics.some(d => d.code === 'TAG_DUPLICATE' && d.path === '/route/rule_set/0/tag'));
  assert.equal(retained.exportConfig().ok, false);

  const generated = expandTemplate({
    ...input, publicRuleSets: [{ ...ips, tag: 'direct' }],
    businesses: [{ id: 'target', route: { publicRuleSets: [ips.id], action: { type: 'reject' } } }],
  });
  const collision = generated.diagnostics.find(d => d.code === 'TAG_DUPLICATE');
  assert.equal(collision?.path, '/publicRuleSets/0/tag');
  assert.equal(collision.line, undefined);
});

test('distinguishes a fixed download detour from a required outbound using the same template value', () => {
  const duplicateDownloads = `[
      { "type": "remote", "tag": "github", "url": "${github.url}", "http_client": { "detour": "direct" } },
      { "type": "remote", "tag": "github", "url": "${github.url}", "http_client": {
        // @require-outbound
        "detour": "direct"
      } }
    ]`;
  const template = insertions
    .replace(/"rule_set": \[[\s\S]*?\n    \]/, `"rule_set": ${duplicateDownloads}`)
    .replace('// @user-route-rules', '{ "rule_set": "github", "action": "reject" }');
  const expanded = expandTemplate({ template, platform, target });
  assert.equal(expanded.exportConfig().ok, false);
  const conflict = expanded.diagnostics.find(d => d.code === 'RULE_SET_TAG_CONFLICT');
  assert.match(conflict?.message ?? '', /\/route\/rule_set\/0\/tag.*\/route\/rule_set\/1\/tag/);

  const identical = template.replace('// @require-outbound', '');
  assert.equal(exported({ template: identical, platform, target }).route.rule_set.length, 1);
  const platformLists = identical
    .replace('"rule_set": [', '"rule_set": [\n      // @platforms windows macos-standalone')
    .replace('      { "type": "remote", "tag": "github", "url": "' + github.url + '", "http_client": {\n',
      '      // @platforms macos-standalone windows\n      { "type": "remote", "tag": "github", "url": "' + github.url + '", "http_client": {\n');
  assert.equal(exported({ template: platformLists, platform, target }).route.rule_set.length, 1);
});

test('compares the effective URL and settings when a native tag list and scalar declare identical content', () => {
  const template = insertions
    .replace('"rule_set": [', `"rule_set": [
      { "type": "remote", "tag": ["github", "unused"], "format": "binary",
        "url": "https://rules.example/stable/{tag}.srs", "http_client": "template-client", "update_interval": "3h" },`)
    .replace('"tag": "template-github"', '"tag": "github"')
    .replace('// @user-route-rules', '{ "rule_set": "github", "action": "reject" }');
  const config = exported({ template, platform, target });
  assert.deepEqual(config.route.rule_set, [{
    type: 'remote', tag: ['github'], format: 'binary', url: 'https://rules.example/stable/{tag}.srs',
    http_client: 'template-client', update_interval: '3h',
  }]);
});

test('allows native fixed DNS source IP matches and requires destination IPs for TUN routes', () => {
  const template = `// @sing-box-version 1.14
{
  "dns": { "rules": [
    { "rule_set": "destination", "rule_set_ip_cidr_match_source": true, "action": "reject" },
    { "rule_set": "source", "action": "reject" }
  ] },
  "route": { "rule_set": [
    { "type": "inline", "tag": "destination", "rules": [{ "ip_cidr": "192.0.2.0/24" }] },
    { "type": "inline", "tag": "source", "rules": [{ "source_ip_cidr": "192.0.2.0/24" }] }
  ] }
}`;
  assert.equal(exported({ template, platform, target }).route.rule_set.length, 2);
  const withTun = template.replace('"route":', `"inbounds": [{ "type": "tun", "route_address_set": "source" }],
  "route":`);
  const expanded = expandTemplate({ template: withTun, platform, target });
  assert.equal(expanded.exportConfig().ok, false);
  assert.deepEqual(expanded.diagnostics.map(d => [d.code, d.path]), [
    ['RULE_SET_USAGE_MISMATCH', '/inbounds/0/route_address_set'],
  ]);
});

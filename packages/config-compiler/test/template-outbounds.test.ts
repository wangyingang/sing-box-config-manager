import assert from 'node:assert/strict';
import test from 'node:test';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { expandTemplate, inspectTemplate, type Obj, type TemplateExpansionInput } from '@sing-box-config-manager/config-compiler';
import schema14 from '../schemas/sing-box-1.14.4.json' with { type: 'json' };

const template = `// @sing-box-version 1.14
// @template-platforms macos-standalone
{
  "outbounds": [
    { "type": "direct", "tag": "direct" },
    { "type": "urltest", "tag": "auto",
      // @user-outbound-append-members
      "outbounds": []
    }
  ],
  "dns": { "servers": [
    { "type": "https", "tag": "dns-ai", "server": "8.8.8.8",
      // @require-outbound
      "detour": "model-egress"
    }
  ] },
  "route": { "rules": [
    { "domain_suffix": "model.example",
      // @require-outbound
      "outbound": "model-egress"
    }
  ], "final": "auto" }
}`;
const target = { version: '1.14.4', schema: schema14 };

function node(tag: string, server = '192.0.2.7'): Obj {
  return { type: 'socks', tag, server, server_port: 1080 };
}

test('keeps an invalid SOCKS port in preview and exports only JSON accepted by the target Schema', () => {
  const input = {
    template: '// @sing-box-version 1.14\n{ "outbounds": [{ "type": "direct", "tag": "direct" }] }',
    platform: 'macos-standalone', target,
  } satisfies TemplateExpansionInput;
  const proxy = node('proxy');
  for (const server_port of [NaN, Infinity, null, '1080', -1, 1.1, 65_536]) {
    const invalidProxy = { ...proxy, server_port };
    const draft = expandTemplate({ ...input, userOutbounds: [invalidProxy] });
    assert.deepEqual(draft.preview.outbounds[1], invalidProxy);
    assert.ok(draft.diagnostics.some(d => d.severity === 'error' && d.path === '/outbounds/1/server_port'),
      JSON.stringify(draft.diagnostics));
    assert.equal(draft.exportConfig().ok, false);
  }

  const exported = expandTemplate({ ...input, userOutbounds: [proxy] }).exportConfig();
  assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
  const config = JSON.parse(exported.value.json);
  assert.equal(config.outbounds[1].server_port, 1080);
  // The upstream Schema has annotations that Ajv does not recognize.
  const validate = new Ajv2020({ strict: false }).compile(target.schema);
  assert.ok(validate(config), JSON.stringify(validate.errors));
});

test('validates serialized values against the target Schema outside server_port', () => {
  const draft = expandTemplate({
    template: '// @sing-box-version 1.14\n{}',
    platform: 'macos-standalone', target,
    userOutbounds: [{ ...node('proxy'), routing_mark: NaN }],
  });
  const exported = draft.exportConfig();
  assert.equal(exported.ok, false);
  assert.ok(exported.diagnostics.some(d => d.code === 'SCHEMA_INVALID' && d.path.startsWith('/outbounds/0')));
});

test('fills the macOS standalone AI references with one explicit choice and uses the latest node parameters', () => {
  const inspection = inspectTemplate(template);
  assert.ok(inspection.ok);
  assert.equal(inspection.value.requiredOutbounds.length, 1);
  assert.equal(inspection.value.requiredOutbounds[0].references.length, 2);

  const input = {
    template, platform: 'macos-standalone', target,
    userOutbounds: [node('jms-s1')],
    outboundMemberAppends: { auto: ['jms-s1'] },
  } satisfies TemplateExpansionInput;
  const pending = expandTemplate(input);
  assert.equal(pending.preview.route.length, 1);
  assert.equal(pending.preview.requiredOutbounds[0].selectedTag, null);
  assert.equal(pending.exportConfig().ok, false);
  assert.equal(pending.diagnostics.filter(d => d.code === 'TEMPLATE_OUTBOUND_REQUIRED').length, 2);

  const first = expandTemplate({ ...input, outboundSelections: { 'model-egress': 'jms-s1' } });
  const updated = expandTemplate({
    ...input, userOutbounds: [node('jms-s1', '192.0.2.8')], outboundSelections: { 'model-egress': 'jms-s1' },
  });
  for (const [expanded, server] of [[first, '192.0.2.7'], [updated, '192.0.2.8']] as const) {
    assert.deepEqual(expanded.preview.outbounds, [
      { type: 'direct', tag: 'direct' },
      { type: 'urltest', tag: 'auto', outbounds: ['jms-s1'] },
      node('jms-s1', server),
    ]);
    assert.equal(expanded.preview.requiredOutbounds[0].selectedTag, 'jms-s1');
    assert.deepEqual(expanded.preview.requiredOutbounds[0].references.map(ref => ref.location.path),
      ['/dns/servers/0/detour', '/route/rules/0/outbound']);
    assert.equal(expanded.preview.route[0].action.outbound, 'jms-s1');
    assert.equal(expanded.preview.defaultOutbound, 'auto');

    const exported = expanded.exportConfig();
    assert.ok(exported.ok);
    const configuration = JSON.parse(exported.value.json);
    assert.deepEqual(configuration.outbounds, expanded.preview.outbounds);
    assert.equal(configuration.dns.servers[0].detour, 'jms-s1');
    assert.equal(configuration.route.rules[0].outbound, 'jms-s1');
  }
});

test('a template without AI references keeps the order of user nodes and complete groups', () => {
  const group = { type: 'selector', tag: 'custom', outbounds: ['latest'], default: 'latest', interrupt_exist_connections: true };
  const expansion = expandTemplate({
    template: '// @sing-box-version 1.14\n{ "outbounds": [] }',
    platform: 'macos-standalone', target, userOutbounds: [group, node('latest')],
    outboundSelections: { 'model-egress': 'jms-s1' },
  });
  assert.deepEqual(expansion.preview.requiredOutbounds, []);
  assert.equal(expansion.preview.defaultOutbound, 'custom');
  assert.deepEqual(expansion.preview.outbounds, [group, node('latest')]);
  const exported = expansion.exportConfig();
  assert.ok(exported.ok);
  assert.deepEqual(JSON.parse(exported.value.json), { outbounds: [group, node('latest')] });
});

test('preserves template member order and selector default while appending each new tag once', () => {
  const selector = template.replace('"urltest", "tag": "auto"', '"selector", "tag": "auto", "default": "fixed"')
    .replace('"outbounds": []', '"outbounds": ["fixed", "direct"]')
    .replace('{ "type": "direct", "tag": "direct" },', '{ "type": "direct", "tag": "direct" },\n'
      + '{ "type": "selector", "tag": "fixed", "outbounds": ["direct"] },');
  const input = {
    template: selector, platform: 'macos-standalone', target,
    userOutbounds: [node('first'), node('second')],
    outboundMemberAppends: { auto: ['second', 'direct', 'first', 'second'] },
    outboundSelections: { 'model-egress': 'fixed' },
  } satisfies TemplateExpansionInput;
  const expansion = expandTemplate(input);
  assert.deepEqual(expansion.preview.outbounds[2], {
    type: 'selector', tag: 'auto', default: 'fixed', outbounds: ['fixed', 'direct', 'second', 'first'],
  });
  assert.ok(expansion.exportConfig().ok);
  const warning = expansion.diagnostics.find(d => d.code === 'TEMPLATE_OUTBOUND_REACHES_DIRECT');
  assert.equal(warning?.severity, 'warning');
  assert.match(warning.message, /fixed.*→.*direct/);

  const rejected = expandTemplate({ ...input, outboundMemberAppends: { fixed: ['first'] } });
  assert.equal(rejected.exportConfig().ok, false);
  assert.ok(rejected.diagnostics.some(d => d.code === 'TEMPLATE_GROUP_APPEND_INVALID'
    && d.path === '/outboundMemberAppends/fixed' && d.message.includes('fixed')));
});

test('only an open template group may be empty before expansion', () => {
  const closed = inspectTemplate(template.replace('      // @user-outbound-append-members\n', ''));
  assert.equal(closed.ok, false);
  assert.ok(closed.diagnostics.some(d => d.code === 'GROUP_EMPTY' && d.path === '/outbounds/1/outbounds' && d.line === 7));
  const expanded = expandTemplate({
    template, platform: 'macos-standalone', target, userOutbounds: [node('jms-s1')],
    outboundSelections: { 'model-egress': 'jms-s1' },
  });
  assert.equal(expanded.exportConfig().ok, false);
  assert.ok(expanded.diagnostics.some(d => d.code === 'GROUP_EMPTY' && d.path === '/outbounds/1/outbounds' && d.message.includes('auto')));
});

test('locates cycles, missing and wrong-type outbound references, invalid defaults and cross-type tag collisions', () => {
  const input = {
    template, platform: 'macos-standalone', target,
    outboundMemberAppends: { auto: ['outer', 'dns-ai', 'missing'] },
    userOutbounds: [
      { type: 'selector', tag: 'outer', default: 'incorrect', outbounds: ['auto'] },
      node('dns-ai'),
    ],
    outboundSelections: { 'model-egress': 'direct' },
  } satisfies TemplateExpansionInput;
  const broken = expandTemplate({
    ...input,
    template: template.replace('], "final": "auto"', '], "final": "missing-final"'),
  });
  const exported = broken.exportConfig();
  assert.equal(exported.ok, false);
  for (const [code, path] of [
    ['OUTBOUND_CYCLE', '/outbounds/2/outbounds/0'],
    ['GROUP_DEFAULT_INVALID', '/outbounds/2/default'],
    ['REFERENCE_MISSING', '/outbounds/1/outbounds/2'],
    ['REFERENCE_MISSING', '/route/final'],
    ['TAG_DUPLICATE', '/dns/servers/0/tag'],
    ['TEMPLATE_OUTBOUND_SELECTION_INVALID', '/dns/servers/0/detour'],
  ]) {
    assert.ok(exported.diagnostics.some(d => d.code === code && d.path === path), JSON.stringify(exported.diagnostics));
  }
  assert.ok(exported.diagnostics.some(d => d.code === 'OUTBOUND_CYCLE' && d.message.includes('auto → outer → auto')));

  const wrongKind = expandTemplate({ ...input, userOutbounds: input.userOutbounds.slice(0, 1) });
  assert.ok(wrongKind.diagnostics.some(d => d.code === 'REFERENCE_TYPE_INVALID' && d.path === '/outbounds/1/outbounds/1'));

  const repaired = expandTemplate({
    ...input, outboundMemberAppends: { auto: ['jms-s1'] },
    userOutbounds: [node('jms-s1'), { type: 'selector', tag: 'outer', outbounds: ['auto'], default: 'auto' }],
    outboundSelections: { 'model-egress': 'outer' },
  });
  assert.ok(repaired.exportConfig().ok);
});

test('checks fixed outbound references only at active native fields and keeps their template positions', () => {
  const expanded = expandTemplate({
    template: `// @sing-box-version 1.14
{
  "outbounds": [{ "type": "direct", "tag": "direct" }],
  "dns": { "servers": [{"type": "https", "tag": "resolver", "server": "192.0.2.53", "detour": "gone"}] },
  "route": { "rules": [
    // @platforms android
    { "domain_suffix": "android.example", "outbound": "android-gone" },
    { "domain_suffix": "example.net", "outbound": "resolver" }
  ] },
  "future": { "detour": "unknown", "outbound": "unknown" }
}`,
    platform: 'windows', target: { version: '1.14.4', schema: {} },
  });
  assert.deepEqual(expanded.diagnostics.map(({ code, path, line }) => [code, path, line]), [
    ['REFERENCE_MISSING', '/dns/servers/0/detour', 4],
    ['REFERENCE_TYPE_INVALID', '/route/rules/1/outbound', 8],
  ]);
  assert.equal(expanded.preview.route.length, 1);
});

test('rejects a native route rule with no outbound and a user entry that is neither a proxy node nor a group', () => {
  const expanded = expandTemplate({
    template: '// @sing-box-version 1.14\n{ "route": { "rules": [{ "domain": "example.net", "action": "route" }] } }',
    platform: 'windows', target, userOutbounds: [{ type: 'direct', tag: 'local' }],
  });
  assert.equal(expanded.exportConfig().ok, false);
  assert.ok(expanded.diagnostics.some(d => d.code === 'REFERENCE_MISSING' && d.path === '/route/rules/0/outbound'));
  assert.ok(expanded.diagnostics.some(d => d.code === 'USER_OUTBOUND_TYPE_INVALID' && d.path === '/outbounds/0/type'));
});

test('locates resource collisions with native numbered tags and rule-set tag arrays', () => {
  const expanded = expandTemplate({
    template: `// @sing-box-version 1.14
{
  "outbounds": [{ "type": "direct" }],
  "dns": { "servers": [{ "type": "local", "tag": "0" }] },
  "route": {
    "final": "another-set",
    "rules": [{ "rule_set": ["another-set", "proxy"], "action": "reject" }],
    "rule_set": [{
      "type": "remote", "tag": ["another-set", "proxy"], "url": "https://example.net/{tag}.srs"
    }]
  }
}`,
    platform: 'windows', target, userOutbounds: [node('proxy')],
  });
  assert.equal(expanded.exportConfig().ok, false);
  for (const [code, path] of [
    ['TAG_DUPLICATE', '/dns/servers/0/tag'],
    ['TAG_DUPLICATE', '/route/rule_set/0/tag/1'],
    ['REFERENCE_TYPE_INVALID', '/route/final'],
  ]) {
    assert.ok(expanded.diagnostics.some(d => d.code === code && d.path === path), JSON.stringify(expanded.diagnostics));
  }
});

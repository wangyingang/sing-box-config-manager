import assert from 'node:assert/strict';
import test from 'node:test';
import schema from '../schemas/sing-box-1.14.4.json' with { type: 'json' };
import { expandTemplate, type TemplateExpansionInput } from '@sing-box-config-manager/config-compiler';

function expand(domainRegex: string, unusedPrefix = false) {
  return expandTemplate({
    template: `// @sing-box-version 1.14
{
  "dns": {
    "servers": [{ "type": "udp", "tag": "chosen", "server": "1.1.1.1" }],
    "rules": [
      // @user-dns-rules
    ]
  },
  "outbounds": [{ "type": "direct", "tag": "egress" }],
  "route": { "rules": [
    // @user-route-rules
  ] }
}`,
    platform: 'macos-standalone', target: { version: '1.14.4', schema },
    userInlineRuleSets: [
      ...(unusedPrefix ? [{ tag: 'unused', rules: [{ domain: 'unused.example' }] }] : []),
      { tag: 'sites', rules: [{ domain_regex: domainRegex }] },
    ],
    businesses: [
      { id: 'block',
        dns: { ruleSets: ['sites'], action: { type: 'reject' } },
        route: { ruleSets: ['sites'], action: { type: 'reject' } } },
      { id: 'voice',
        dns: { ruleSets: ['sites'], action: { type: 'route', server: 'chosen' } },
        route: { ruleSets: ['sites'], action: { type: 'route', outbound: 'egress' } } },
    ],
  } satisfies TemplateExpansionInput);
}

test('a user inline rule-set regex error stops DNS and Route matches without proving coverage', () => {
  const expansion = expand('[');
  for (const section of ['dns', 'route'] as const) {
    assert.deepEqual(expansion.preview[section].map(({ source, conditions }) => ({
      source: source.kind === 'business' ? [source.kind, source.id, source.path] : source.kind, conditions,
    })), [
      { source: ['business', 'block', `/businesses/0/${section}`], conditions: { rule_set: ['sites'] } },
      { source: ['business', 'voice', `/businesses/1/${section}`], conditions: { rule_set: ['sites'] } },
    ]);
  }
  const exported = expansion.exportConfig();
  assert.equal(exported.ok, false);
  const error = exported.diagnostics.find(diagnostic => diagnostic.code === 'USER_INLINE_RULE_SET_REGEX_INVALID');
  assert.ok(error);
  assert.equal(error.path, '/userInlineRuleSets/0/rules/0/domain_regex');

  const dns = expansion.analyzeDns();
  assert.equal(dns.status, 'analyzed');
  const branches = [...dns.branches()];
  assert.deepEqual(branches.map(({ outcome }) => outcome), [
    { kind: 'invalid-rule', rule: 0, diagnostics: [error] },
    { kind: 'default', server: 'chosen' },
  ]);
  assert.deepEqual(dns.coverage, []);

  const route = expansion.analyzeRoute();
  assert.equal(route.status, 'analyzed');
  assert.equal(route.entry, 0);
  assert.deepEqual(route.rules[0].onMatch, { kind: 'invalid-rule', diagnostics: [error] });
  assert.equal(route.rules[1].onMatch, null);
  assert.deepEqual(route.coverage, []);
});

test('repairing only the regex restores rejection, full coverage, and direct export', () => {
  const expansion = expand('^ok$');
  const exported = expansion.exportConfig();
  assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
  assert.equal(exported.value.version, '1.14.4');
  assert.deepEqual(JSON.parse(exported.value.json).route.rule_set, [
    { tag: 'sites', rules: [{ domain_regex: '^ok$' }] },
  ]);

  const dns = expansion.analyzeDns();
  assert.equal(dns.status, 'analyzed');
  assert.deepEqual([...dns.branches()].map(({ outcome }) => outcome), [
    { kind: 'reject', rule: 0, skipsFrom: 1, method: 'default' },
    { kind: 'default', server: 'chosen' },
  ]);
  assert.deepEqual(dns.coverage.map(({ kind, by, business, server }) => [kind, by, business.id, server]), [
    ['full', [0], 'voice', 'chosen'],
  ]);
  assert.match(dns.coverage[0].message, /chosen/);

  const route = expansion.analyzeRoute();
  assert.equal(route.status, 'analyzed');
  assert.deepEqual(route.rules[0].onMatch, { kind: 'reject' });
  assert.equal(route.rules[1].onMatch, null);
  assert.deepEqual(route.coverage.map(({ kind, by, business, outbound }) => [kind, by, business.id, outbound]), [
    ['full', [0], 'voice', 'egress'],
  ]);
  assert.match(route.coverage[0].message, /无法由该业务选中.*egress/);
});

test('retained user rule sets keep the original diagnostic index after unused declarations are pruned', () => {
  const expansion = expand('[', true);
  assert.deepEqual(expansion.preview.inlineRuleSets.map(({ tag }) => tag), ['sites']);
  const error = expansion.diagnostics.find(diagnostic => diagnostic.code === 'USER_INLINE_RULE_SET_REGEX_INVALID');
  assert.ok(error);
  assert.equal(error.path, '/userInlineRuleSets/1/rules/0/domain_regex');
  const dns = expansion.analyzeDns();
  const route = expansion.analyzeRoute();
  assert.equal(dns.status, 'analyzed');
  assert.equal(route.status, 'analyzed');
  assert.deepEqual([...dns.branches()][0].outcome, { kind: 'invalid-rule', rule: 0, diagnostics: [error] });
  assert.deepEqual(route.rules[0].onMatch, { kind: 'invalid-rule', diagnostics: [error] });
  assert.deepEqual(dns.coverage, []);
  assert.deepEqual(route.coverage, []);
});

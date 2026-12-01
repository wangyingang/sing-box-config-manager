import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate } from '@sing-box-config-manager/config-compiler';
import schema from '../../schemas/sing-box-1.14.4.json' with { type: 'json' };

const evaluate = { rule_set: 'work-sites', action: 'evaluate', server: 'normal' };
const rejections = [
  { rule_set: 'work-sites', action: 'reject' },
  { domain: 'extra.example', action: 'reject' },
];

function expand(rules) {
  const template = `// @sing-box-version 1.14
{
  "dns": {
    "servers": [
      { "type": "udp", "tag": "normal", "server": "192.0.2.53" },
      { "type": "udp", "tag": "chosen", "server": "192.0.2.54" }
    ],
    "final": "normal",
    "rules": [
      ${rules.map(rule => JSON.stringify(rule)).join(',\n      ')}
      // @user-dns-rules
    ]
  },
  "outbounds": [{ "type": "direct", "tag": "direct" }],
  "route": {
    "rule_set": [{ "type": "inline", "tag": "work-sites", "rules": [{ "domain": "inside.example" }] }],
    "rules": [
      // @user-route-rules
    ]
  }
}`;
  return expandTemplate({
    template, platform: 'macos-standalone', target: { version: '1.14.4', schema },
    businesses: [{
      id: 'work',
      dns: { ruleSets: ['work-sites'], domains: [{ match: 'domain', value: 'extra.example' }],
        action: { type: 'route', server: 'chosen' } },
      route: { domains: [{ match: 'domain', value: 'extra.example' }], action: { type: 'route', outbound: 'direct' } },
    }],
  });
}

for (const { name, prefix, kind, by, outcomes, option } of [
  { name: 'speculative evaluate leaves coverage unknown for its matched rule set',
    prefix: [{ ...evaluate, speculative: true }, ...rejections], kind: 'partial', by: [2], option: 'speculative',
    outcomes: ['unsupported', 'reject', 'default'] },
  { name: 'race evaluate leaves coverage unknown for its matched rule set',
    prefix: [{ ...evaluate, race: true }, ...rejections], kind: 'partial', by: [2], option: 'race',
    outcomes: ['unsupported', 'reject', 'default'] },
  { name: 'ordinary evaluate reaches the rule set rejection and proves full coverage',
    prefix: [evaluate, ...rejections], kind: 'full', by: [1, 2],
    outcomes: ['reject', 'reject', 'reject', 'default'] },
  { name: 'deleting evaluate renumbers the reachable full coverage sources',
    prefix: rejections, kind: 'full', by: [0, 1], outcomes: ['reject', 'reject', 'default'] },
  { name: 'route-options continues to the reachable full coverage sources',
    prefix: [{ rule_set: 'work-sites', action: 'route-options', disable_cache: true }, ...rejections],
    kind: 'full', by: [1, 2], outcomes: ['reject', 'reject', 'default'] },
]) {
  test(name, () => {
    const expansion = expand(prefix);
    // Export must work directly, without asking for analysis first.
    const exported = expansion.exportConfig();
    assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
    assert.equal(exported.value.version, '1.14.4');
    assert.deepEqual(JSON.parse(exported.value.json).dns.rules.slice(0, prefix.length), prefix);

    const report = expansion.analyzeDns();
    assert.equal(report.status, 'analyzed');
    const branches = [...report.branches()];
    assert.deepEqual(branches.map(({ outcome }) => outcome.kind), outcomes);
    if (kind === 'partial') {
      assert.deepEqual(branches[0].outcome,
        { kind: 'unsupported', rule: 0, action: 'evaluate', option });
      assert.ok(branches.slice(1).every(({ steps }) => steps.some(step =>
        step.kind === 'match' && step.rule === 0 && !step.matched)));
      assert.equal(branches[1].outcome.rule, 2);
      assert.ok(branches.every(({ outcome }) => outcome.kind !== 'reject' || outcome.rule !== 1));
    } else {
      assert.ok(branches.every(({ outcome }) => outcome.kind !== 'route' || outcome.server !== 'chosen'));
    }
    assert.deepEqual(report.coverage.map(({ kind, by, business: { kind: source, id, path }, server }) =>
      ({ kind, by, business: { kind: source, id, path }, server })), [{
      kind, by, business: { kind: 'business', id: 'work', path: '/businesses/0/dns' }, server: 'chosen',
    }]);
    if (kind === 'partial') assert.doesNotMatch(report.coverage[0].message, /无法.*chosen/);
    else assert.match(report.coverage[0].message, /无法.*chosen/);
    assert.deepEqual(expansion.exportConfig(), exported);
  });
}

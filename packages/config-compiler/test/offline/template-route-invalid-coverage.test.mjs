import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate } from '@sing-box-config-manager/config-compiler';
import schema from '../../schemas/sing-box-1.14.4.json' with { type: 'json' };

const rejectVoice = { domain: 'voice.example', action: 'reject' };

function expand(rules, ruleSets = []) {
  return expandTemplate({
    platform: 'macos-standalone', target: { version: '1.14.4', schema },
    template: `// @sing-box-version 1.14
    {
      "outbounds": [{ "type": "direct", "tag": "egress" }],
      "route": {
        "rule_set": ${JSON.stringify(ruleSets)},
        "rules": [
          ${rules.map(rule => JSON.stringify(rule)).join(',\n')},
          // @user-route-rules
        ]
      }
    }`,
    businesses: [{ id: 'voice', route: {
      domains: [{ match: 'domain', value: 'voice.example' }],
      action: { type: 'route', outbound: 'egress' },
    } }],
  });
}

function coverage(report) {
  assert.equal(report.status, 'analyzed');
  return report.coverage.map(({ kind, by, business, outbound }) => ({ kind, by, business: business.id, outbound }));
}

test('a domain and port rule with an invalid action leaves partial Route coverage on other ports', () => {
  const expansion = expand([{ ...rejectVoice, port: 443, method: 'invalid-method' }, rejectVoice]);
  assert.equal(expansion.exportConfig().ok, false);
  const report = expansion.analyzeRoute();
  assert.equal(report.status, 'analyzed');
  assert.equal(report.rules[0].onMatch?.kind, 'invalid-rule');
  assert.ok(report.rules[0].onMatch.diagnostics.some(diagnostic =>
    diagnostic.code === 'SCHEMA_INVALID' && diagnostic.path === '/route/rules/0'));
  assert.equal(report.rules[0].onMiss, 1);
  assert.deepEqual(report.rules[1].onMatch, { kind: 'reject' });
  assert.deepEqual(coverage(report), [{ kind: 'partial', by: [1], business: 'voice', outbound: 'egress' }]);
});

test('an invalid port-only action still leaves partial Route coverage for voice', () => {
  const expansion = expand([{ port: 443, action: 'reject', method: 'invalid-method' }, rejectVoice]);
  assert.equal(expansion.exportConfig().ok, false);
  assert.deepEqual(coverage(expansion.analyzeRoute()), [
    { kind: 'partial', by: [1], business: 'voice', outbound: 'egress' },
  ]);
});

test('repairing the action allows both rules to prove full coverage and direct export', () => {
  const expansion = expand([{ ...rejectVoice, port: 443, method: 'default' }, rejectVoice]);
  const exported = expansion.exportConfig();
  assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
  assert.equal(exported.value.version, '1.14.4');
  assert.equal(JSON.parse(exported.value.json).route.rules[0].method, 'default');
  assert.deepEqual(coverage(expansion.analyzeRoute()), [
    { kind: 'full', by: [0, 1], business: 'voice', outbound: 'egress' },
  ]);
});

test('a logical AND with an invalid set leaves partial coverage when its port condition misses', () => {
  const expansion = expand([
    { type: 'logical', mode: 'and', rules: [{ rule_set: 'bad' }, { port: 443 }, { domain: 'voice.example' }], action: 'reject' },
    rejectVoice,
  ], [{ type: 'inline', tag: 'bad', rules: [{ domain: 'voice.example', invert: 7 }] }]);
  assert.equal(expansion.exportConfig().ok, false);
  const report = expansion.analyzeRoute();
  assert.equal(report.status, 'analyzed');
  assert.equal(report.rules[0].onMatch?.kind, 'invalid-rule');
  assert.ok(report.rules[0].onMatch.diagnostics.some(diagnostic =>
    diagnostic.code === 'SCHEMA_INVALID' && diagnostic.path === '/route/rule_set/0'));
  assert.equal(report.rules[0].onMiss, 1);
  assert.deepEqual(report.rules[1].onMatch, { kind: 'reject' });
  assert.deepEqual(coverage(report), [{ kind: 'partial', by: [1], business: 'voice', outbound: 'egress' }]);
});

test('misses of multiple invalid AND rules must share a consistent connection', () => {
  const invalid = { action: 'reject', method: 'invalid-method' };
  const expansion = expand([
    { type: 'logical', mode: 'and', rules: [{ network: 'tcp' }, { domain: 'voice.example' }], ...invalid },
    { network: 'udp', ...invalid },
    rejectVoice,
  ]);
  assert.equal(expansion.exportConfig().ok, false);
  assert.deepEqual(coverage(expansion.analyzeRoute()), []);
});

test('a later invalid guard can require a different miss of an earlier AND', () => {
  const invalid = { action: 'reject', method: 'invalid-method' };
  const expansion = expand([
    { type: 'logical', mode: 'and', rules: [{ network: 'tcp' }, { port: 443 }], ...invalid },
    { type: 'logical', mode: 'and', rules: [{ network: 'udp' }, { domain: 'voice.example' }], ...invalid },
    rejectVoice,
  ]);
  assert.equal(expansion.exportConfig().ok, false);
  assert.deepEqual(coverage(expansion.analyzeRoute()), [
    { kind: 'partial', by: [2], business: 'voice', outbound: 'egress' },
  ]);
});

test('many invalid AND guards preserve reachable coverage without enumerating every miss combination', () => {
  const invalid = { action: 'reject', method: 'invalid-method' };
  const expansion = expand([
    ...Array.from({ length: 24 }, (_, index) => ({
      type: 'logical', mode: 'and', rules: [{ network: 'tcp' }, { port: 443 + index }], ...invalid,
    })),
    { network: 'udp', ...invalid },
    rejectVoice,
  ]);
  const start = performance.now();
  assert.deepEqual(coverage(expansion.analyzeRoute()), [
    { kind: 'partial', by: [25], business: 'voice', outbound: 'egress' },
  ]);
  // The unpruned search takes seconds and doubles with each additional guard.
  assert.ok(performance.now() - start < 3000, 'Route analysis must prune previously impossible miss branches');
});

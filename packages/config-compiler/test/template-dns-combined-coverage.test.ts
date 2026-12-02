import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate } from '@sing-box-config-manager/config-compiler';
import { ecsInput } from './template-ecs-fixture.ts';

const domain = { domain: 'extra.example', action: 'reject' };
const ruleSet = { rule_set: 'work-sites', action: 'reject' };
const exact = { match: 'domain', value: 'extra.example' } as const;
const suffix = { match: 'domain_suffix', value: 'research.example' } as const;
const regex = { match: 'domain_regex', value: '^other\\.example$' } as const;
const rejectRegex = { domain_regex: regex.value, action: 'reject' };
const workSites = { type: 'inline', tag: 'work-sites', rules: [{ domain: 'inside.example' }] };

for (const { name, prefix, domains = [exact], sets = [workSites], coverage, chosen } of [
  { name: 'no earlier rejection', prefix: [], coverage: [], chosen: true },
  { name: 'a rejection for the exact domain', prefix: [domain], coverage: [{ kind: 'partial', by: [0] }], chosen: true },
  { name: 'rejections for both alternatives', prefix: [domain, ruleSet], coverage: [{ kind: 'full', by: [0, 1] }], chosen: false },
  { name: 'an unconditional rejection', prefix: [{ action: 'reject' }], coverage: [{ kind: 'full', by: [0] }], chosen: false },
  { name: 'separate rejections for multiple exact domains and the rule set',
    domains: [exact, { match: 'domain', value: 'other.example' }],
    prefix: [domain, { domain: 'other.example', action: 'reject' }, ruleSet],
    coverage: [{ kind: 'full', by: [0, 1, 2] }], chosen: false },
  { name: 'separate rejections for multiple rule sets and the exact domain',
    sets: [workSites, { type: 'inline', tag: 'partner-sites', rules: [{ domain: 'partner.example' }] }],
    prefix: [ruleSet, { rule_set: 'partner-sites', action: 'reject' }, domain],
    coverage: [{ kind: 'full', by: [0, 1, 2] }], chosen: false },
  { name: 'a rejected rule set and an uncovered domain regex',
    domains: [regex],
    prefix: [ruleSet], coverage: [{ kind: 'partial', by: [0] }], chosen: true },
  { name: 'a rejected exact domain alongside an uncovered suffix',
    domains: [exact, suffix], prefix: [domain], coverage: [{ kind: 'partial', by: [0] }], chosen: true },
  { name: 'separate rejections for an exact domain, a suffix and the rule set',
    domains: [exact, suffix], prefix: [domain, { domain_suffix: suffix.value, action: 'reject' }, ruleSet],
    coverage: [{ kind: 'full', by: [0, 1, 2] }], chosen: false },
  { name: 'one rejection listing both an exact domain and a suffix',
    domains: [exact, suffix], prefix: [{ ...domain, domain_suffix: suffix.value }, ruleSet],
    coverage: [{ kind: 'full', by: [0, 1] }], chosen: false },
  { name: 'an identical regex and a rule set rejected before an unconditional rule',
    domains: [regex], prefix: [rejectRegex, ruleSet, { action: 'reject' }],
    coverage: [{ kind: 'full', by: [0, 1] }], chosen: false },
  { name: 'a rule set rejection followed by a rejection for the identical regex',
    domains: [regex], prefix: [ruleSet, rejectRegex], coverage: [{ kind: 'full', by: [0, 1] }], chosen: false },
  { name: 'a query-type guard on an exact domain and a suffix',
    domains: [exact, suffix], prefix: [{ ...domain, domain_suffix: suffix.value, query_type: 'A' }],
    coverage: [], chosen: true },
  { name: 'a saved-response guard on a regex',
    domains: [regex], prefix: [{ action: 'evaluate', server: 'normal' }, { ...rejectRegex, match_response: true }],
    coverage: [], chosen: true },
  { name: 'an inverted exact domain and suffix',
    domains: [exact, suffix], prefix: [{ ...domain, domain_suffix: suffix.value, invert: true }],
    coverage: [], chosen: true },
] as const) {
  test(`reports DNS coverage for a business matching a rule set or a domain with ${name}`, () => {
    const template = `// @sing-box-version 1.14
{
  "dns": {
    "servers": [
      { "type": "udp", "tag": "normal", "server": "192.0.2.53" },
      { "type": "udp", "tag": "chosen", "server": "192.0.2.54" }
    ],
    "final": "normal",
    "rules": [
      ${prefix.map(rule => JSON.stringify(rule)).join(',\n      ')}
      // @user-dns-rules
    ]
  },
  "outbounds": [{ "type": "direct", "tag": "direct" }],
  "route": {
    "rule_set": ${JSON.stringify(sets)},
    "rules": [
      // @user-route-rules
    ]
  }
}`;
    const expansion = expandTemplate({ ...ecsInput, template, businesses: [{
      id: 'work',
      dns: { ruleSets: sets.map(set => set.tag), domains, action: { type: 'route', server: 'chosen' } },
      route: { domains: [exact], action: { type: 'route', outbound: 'direct' } },
    }] });

    const exported = expansion.exportConfig();
    assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
    const report = expansion.analyzeDns();
    assert.equal(report.status, 'analyzed');
    const selections = [...report.branches()].filter(({ outcome }) =>
      outcome.kind === 'route' && outcome.rule === prefix.length && outcome.server === 'chosen');
    assert.equal(selections.length > 0, chosen);
    if (coverage[0]?.kind === 'partial') {
      // The other alternative can select chosen after the first rejection misses.
      assert.ok(selections.some(({ steps }) => steps.some(step => step.kind === 'match' && step.rule === 0 && !step.matched)));
    }
    assert.deepEqual(report.coverage.map(({ kind, by, business, server }) => ({ kind, by, id: business.id, server })),
      coverage.map(expected => ({ ...expected, id: 'work', server: 'chosen' })));
  });
}

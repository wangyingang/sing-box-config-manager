import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate, type TemplateDnsBranch, type TemplateDnsPredicate } from '@sing-box-config-manager/config-compiler';
import schema14 from '../schemas/sing-box-1.14.4.json' with { type: 'json' };

const requests = [
  { domain: 'a.example', queryType: 'A' },
  { domain: 'a.example', queryType: 'AAAA' },
  { domain: 'b.example', queryType: 'A' },
  { domain: 'b.example', queryType: 'AAAA' },
  { domain: 'other.example', queryType: 'A' },
  { domain: 'other.example', queryType: 'AAAA' },
];

function matchesRequest(predicate: TemplateDnsPredicate, request: typeof requests[number]): boolean {
  assert.equal(predicate.kind, 'native');
  const { conditions } = predicate;
  assert.ok(Object.keys(conditions).every(key => key === 'domain' || key === 'query_type'));
  return conditions.domain === request.domain
    && (conditions.query_type === undefined || conditions.query_type === request.queryType);
}

function result(branch: TemplateDnsBranch): string {
  const queries = branch.steps.filter(step => step.kind === 'evaluate');
  for (const { query } of queries) assert.deepEqual(query, { rule: 0, server: 'chosen', tag: 'first' });
  if (branch.outcome.kind === 'reject') assert.equal(branch.outcome.rule, 1);
  else assert.deepEqual(branch.outcome, { kind: 'default', server: 'chosen' });
  return `${queries.length ? 'queried' : 'skipped'}:${branch.outcome.kind}`;
}

// Expected results follow the two rules for each concrete question, independently of the analyzer.
for (const { queryTypeRule, rejectDomain, expected } of [
  { queryTypeRule: 0, rejectDomain: 'b.example', expected: [
    'queried:default', 'skipped:default', 'skipped:reject', 'skipped:reject', 'skipped:default', 'skipped:default',
  ] },
  { queryTypeRule: 1, rejectDomain: 'b.example', expected: [
    'queried:default', 'queried:default', 'skipped:reject', 'skipped:default', 'skipped:default', 'skipped:default',
  ] },
  { queryTypeRule: 0, rejectDomain: 'a.example', expected: [
    'queried:reject', 'skipped:reject', 'skipped:default', 'skipped:default', 'skipped:default', 'skipped:default',
  ] },
  { queryTypeRule: 1, rejectDomain: 'a.example', expected: [
    'queried:reject', 'queried:default', 'skipped:default', 'skipped:default', 'skipped:default', 'skipped:default',
  ] },
]) {
  test(`preserves reachable DNS paths with query_type on rule ${queryTypeRule} and rejection of ${rejectDomain}`, () => {
    const rules = [
      { domain: 'a.example', action: 'evaluate', server: 'chosen', tag: 'first' },
      { domain: rejectDomain, action: 'reject' },
    ].map((rule, index) => index === queryTypeRule ? { ...rule, query_type: 'A' } : rule);
    const expansion = expandTemplate({
      template: '// @sing-box-version 1.14\n' + JSON.stringify({
        dns: { servers: [{ type: 'udp', tag: 'chosen', server: '192.0.2.53' }], rules },
      }),
      platform: 'macos-standalone',
      target: { version: '1.14.4', schema: schema14 },
    });
    // Export is available directly, without first requesting an analysis.
    const exported = expansion.exportConfig();
    assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
    assert.equal(exported.value.version, '1.14.4');
    assert.deepEqual(JSON.parse(exported.value.json).dns.rules, rules);

    const analysis = expansion.analyzeDns();
    assert.equal(analysis.status, 'analyzed');
    const branches = [...analysis.branches()];
    assert.deepEqual(new Set(branches.map(result)), new Set(expected));
    const witnessed = new Set<TemplateDnsBranch>();
    for (const [index, request] of requests.entries()) {
      const reachable = branches.filter(branch => branch.steps.every(step => step.kind !== 'match'
        || matchesRequest(step.predicate, request) === step.matched));
      assert.ok(reachable.length, JSON.stringify(request));
      assert.deepEqual(new Set(reachable.map(result)), new Set([expected[index]]), JSON.stringify(request));
      for (const branch of reachable) witnessed.add(branch);
    }
    assert.equal(witnessed.size, branches.length, 'every reported branch has a concrete request witness');
    assert.deepEqual(expansion.exportConfig(), exported);
  });
}

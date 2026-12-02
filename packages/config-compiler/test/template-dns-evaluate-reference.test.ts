import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate } from '@sing-box-config-manager/config-compiler';

function input(rulesKey: string, actionKey: string, serverKey: string, server = 'missing') {
  const rule = { domain: 'docs.example', [actionKey]: 'evaluate', [serverKey]: server, tag: 'answer' };
  return {
    template: '// @sing-box-version 1.14\n' + JSON.stringify({
      dns: { servers: [{ type: 'local', tag: 'chosen' }], [rulesKey]: [rule] },
    }, null, 2),
    platform: 'macos-standalone' as const,
    target: {
      version: '1.14.4',
      schema: {
        type: 'object', required: ['dns'], additionalProperties: false,
        properties: {
          dns: {
            type: 'object', required: ['servers', rulesKey], additionalProperties: false,
            properties: {
              servers: {
                type: 'array', minItems: 1, maxItems: 1,
                items: {
                  type: 'object', required: ['type', 'tag'], additionalProperties: false,
                  properties: { type: { const: 'local' }, tag: { const: 'chosen' } },
                },
              },
              [rulesKey]: {
                type: 'array', minItems: 1, maxItems: 1,
                items: {
                  type: 'object', required: ['domain', actionKey, serverKey, 'tag'], additionalProperties: false,
                  properties: {
                    domain: { const: 'docs.example' }, [actionKey]: { const: 'evaluate' },
                    [serverKey]: { type: 'string' }, tag: { const: 'answer' },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}

for (const [rulesKey, actionKey, serverKey] of [
  ['rules', 'action', 'server'],
  ['RULES', 'action', 'server'],
  ['RULES', 'ACTION', 'SERVER'],
]) {
  test(`blocks missing evaluate server at /dns/${rulesKey}/0/${serverKey}`, () => {
    const expansion = expandTemplate(input(rulesKey, actionKey, serverKey));
    const [rule] = expansion.preview.dns;
    assert.deepEqual(rule.conditions, { domain: 'docs.example' });
    assert.deepEqual(rule.action, { action: 'evaluate', server: 'missing', tag: 'answer' });
    assert.equal(rule.source.kind, 'template');
    assert.equal(rule.source.kind === 'template' && rule.source.location.path, `/dns/${rulesKey}/0`);
    const diagnostic = expansion.diagnostics.find(d => d.code === 'REFERENCE_MISSING');
    assert.ok(diagnostic);
    assert.equal(diagnostic.severity, 'error');
    assert.equal(diagnostic.path, `/dns/${rulesKey}/0/${serverKey}`);
    assert.match(diagnostic.message, /missing/);
    assert.ok(diagnostic.line);

    // Export must reject the invalid rule before any optional analysis is run.
    const exported = expansion.exportConfig();
    assert.equal(exported.ok, false);
    assert.ok(exported.diagnostics.includes(diagnostic));
    assert.ok(!exported.diagnostics.some(d => d.code === 'SCHEMA_INVALID'));
    const analysis = expansion.analyzeDns();
    assert.equal(analysis.status, 'analyzed');
    const branches = [...analysis.branches()];
    assert.deepEqual(branches.map(({ outcome }) => outcome), [
      { kind: 'invalid-rule', rule: 0, diagnostics: [diagnostic] },
      { kind: 'default', server: 'chosen' },
    ]);
    assert.deepEqual(branches.map(({ steps }) => steps), [
      [{ kind: 'match', rule: 0, predicate: { kind: 'native', conditions: { domain: 'docs.example' } }, matched: true }],
      [{ kind: 'match', rule: 0, predicate: { kind: 'native', conditions: { domain: 'docs.example' } }, matched: false }],
    ]);
    assert.deepEqual(expansion.exportConfig(), exported);
  });
}

test('exports a valid uppercase evaluate rule with its original field spelling', () => {
  const expansion = expandTemplate(input('RULES', 'ACTION', 'SERVER', 'chosen'));
  const [rule] = expansion.preview.dns;
  assert.deepEqual(rule.conditions, { domain: 'docs.example' });
  assert.deepEqual(rule.action, { action: 'evaluate', server: 'chosen', tag: 'answer' });
  assert.deepEqual(expansion.diagnostics, []);
  const exported = expansion.exportConfig();
  assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
  assert.equal(exported.value.version, '1.14.4');
  assert.deepEqual(JSON.parse(exported.value.json), {
    dns: {
      servers: [{ type: 'local', tag: 'chosen' }],
      RULES: [{ domain: 'docs.example', ACTION: 'evaluate', SERVER: 'chosen', tag: 'answer' }],
    },
  });
  const analysis = expansion.analyzeDns();
  assert.equal(analysis.status, 'analyzed');
  const branches = [...analysis.branches()];
  const queries = branches.flatMap(({ steps }) => steps.filter(step => step.kind === 'evaluate'));
  assert.deepEqual(queries, [true, false].map(available => ({
    kind: 'evaluate', query: { rule: 0, server: 'chosen', tag: 'answer' }, available,
  })));
  assert.ok(branches.every(({ outcome }) => outcome.kind === 'default' && outcome.server === 'chosen'));
  assert.deepEqual(expansion.exportConfig(), exported);
});

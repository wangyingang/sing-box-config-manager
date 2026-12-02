import assert from 'node:assert/strict';
import test from 'node:test';
import { expandTemplate, inspectTemplate } from '@sing-box-config-manager/config-compiler';

for (const field of ['process_name', 'PROCESS_NAME', 'proce\u017f\u017f_name']) {
  test(`rejects the native process field spelling ${field} on iOS while retaining the draft location`, () => {
    const template = `// @sing-box-version 1.14
// @template-platforms ios
{ "dns": { "RULES": [
  { "${field}": "example-app", "action": "reject" }
] } }`;
    const inspected = inspectTemplate(template);
    assert.equal(inspected.ok, false);
    assert.deepEqual(inspected.diagnostics.map(({ code, severity, path, platform, line, column }) =>
      ({ code, severity, path, platform, line, column })), [{
      code: 'TEMPLATE_RULE_PLATFORM_UNSUPPORTED', severity: 'error',
      path: `/dns/RULES/0/${field}`, platform: 'ios', line: 4, column: 5,
    }]);
    assert.ok(inspected.diagnostics[0].message.includes(field));

    const expanded = expandTemplate({ template, platform: 'ios', target: { version: '1.14.4', schema: {
      type: 'object', required: ['dns'],
      properties: { dns: { type: 'object', required: ['RULES'], properties: {
        RULES: { type: 'array', items: { type: 'object', additionalProperties: false,
          required: [field, 'action'], properties: { [field]: { const: 'example-app' }, action: { const: 'reject' } } } },
      } } },
    } } });
    assert.equal(expanded.preview.dns.length, 1);
    assert.deepEqual(Object.values(expanded.preview.dns[0].conditions), ['example-app']);
    assert.deepEqual(expanded.preview.dns[0].action, { action: 'reject' });
    assert.equal(expanded.preview.dns[0].source.kind, 'template');
    assert.equal(expanded.preview.dns[0].source.location.path, '/dns/RULES/0');
    assert.deepEqual(expanded.diagnostics, inspected.diagnostics);
    const exported = expanded.exportConfig();
    assert.equal(exported.ok, false);
    assert.deepEqual(exported.diagnostics, expanded.diagnostics);
  });
}

test('preserves a Schema-accepted field with unknown iOS applicability as an exportable warning', () => {
  const template = `// @sing-box-version 1.14
// @template-platforms ios
{ "dns": { "RULES": [
  { "future_process_name": "example-app", "action": "reject" }
] } }`;
  const inspected = inspectTemplate(template);
  assert.ok(inspected.ok);
  assert.deepEqual(inspected.diagnostics.map(({ code, severity, path, platform, line, column }) =>
    ({ code, severity, path, platform, line, column })), [{
    code: 'TEMPLATE_RULE_PLATFORM_UNKNOWN', severity: 'warning',
    path: '/dns/RULES/0/future_process_name', platform: 'ios', line: 4, column: 5,
  }]);

  const expanded = expandTemplate({ template, platform: 'ios', target: { version: '1.14.4', schema: {
    type: 'object', required: ['dns'],
    properties: { dns: { type: 'object', required: ['RULES'], properties: {
      RULES: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['future_process_name', 'action'],
        properties: { future_process_name: { const: 'example-app' }, action: { const: 'reject' } } } },
    } } },
  } } });
  assert.deepEqual(expanded.diagnostics, inspected.diagnostics);
  assert.deepEqual(expanded.preview.dns[0].conditions, { future_process_name: 'example-app' });
  const exported = expanded.exportConfig();
  assert.ok(exported.ok, JSON.stringify(exported.diagnostics));
  assert.deepEqual(exported.diagnostics, inspected.diagnostics);
  assert.equal(exported.value.version, '1.14.4');
  assert.deepEqual(JSON.parse(exported.value.json).dns.RULES, [
    { future_process_name: 'example-app', action: 'reject' },
  ]);
});

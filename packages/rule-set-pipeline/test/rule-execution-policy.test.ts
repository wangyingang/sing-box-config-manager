import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { executionPlan, verifyExecution } from '../src/rule-execution-policy.js';
import { workflowRedactor } from '../src/rule-workflow.js';

const dispatch = {
  GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
  RULE_INPUT_TARGET: 'main', RULE_DRY_RUN: 'false', RULE_OPERATION: 'sync',
};
const isolated = { ...dispatch, GITHUB_REF: 'refs/heads/codex/reviewed', RULE_INPUT_TARGET: 'acceptance-123' };
const requests = [
  { RULE_OPERATION: 'sync' },
  { RULE_OPERATION: 'pin', RULE_ID: 'fixed', RULE_VERSION: '2026-11-23T13:36:44.463Z~b92b79b4' },
  { RULE_OPERATION: 'resume', RULE_ID: 'fixed' },
  { RULE_OPERATION: 'cleanup' },
];

test('manual operations, automatic sync and schedule respect the independent gates', () => {
  // Expected routes for sync/pin/resume, cleanup and schedule, respectively.
  for (const [update, cleanup, writes, cleans, daily] of [
    [undefined, undefined, 'read_only', 'read_only', 'read_only'],
    ['true', 'false', 'production', 'read_only', 'production'],
    ['false', 'true', 'read_only', 'production', 'production'],
    ['true', 'true', 'production', 'production', 'production'],
  ]) {
    const gates = { RULE_UPDATE_ENABLED: update, RULE_CLEANUP_ENABLED: cleanup };
    for (const manual of [dispatch, isolated]) {
      const plan = executionPlan({ ...manual, ...gates, RULE_OPERATION: 'status' });
      assert.equal(plan.mode, 'read_only');
      assert.equal(plan.needsNative, false);
      for (const request of requests) {
        const env = { ...manual, ...gates, ...request };
        const actual = executionPlan(env);
        assert.equal(actual.mode, manual === isolated ? 'acceptance' : request.RULE_OPERATION === 'cleanup' ? cleans : writes);
        assert.equal(actual.needsNative, actual.mode !== 'read_only');
        const preview = executionPlan({ ...env, RULE_DRY_RUN: 'true' });
        assert.equal(preview.mode, 'read_only');
        assert.equal(preview.needsNative, true);
      }
    }
    const push = { GITHUB_EVENT_NAME: 'push', GITHUB_REF: dispatch.GITHUB_REF, ...gates };
    assert.equal(executionPlan(push).mode, writes);
    assert.equal(executionPlan({ ...push, GITHUB_EVENT_NAME: 'schedule' }).mode, daily);
    const { request, mode } = executionPlan({ ...push, GITHUB_REF: 'refs/heads/acceptance-x' });
    assert.equal(mode, 'acceptance');
    assert.equal(request.target, 'acceptance-x');
  }
  for (const value of ['TRUE', '1', 'yes', ' true', 'true ', '']) {
    const gates = { RULE_UPDATE_ENABLED: value, RULE_CLEANUP_ENABLED: value };
    assert.equal(executionPlan({ ...dispatch, ...gates, GITHUB_EVENT_NAME: 'schedule' }).mode, 'read_only');
  }
});

test('invalid events, refs and dispatch inputs cannot reach a credential step', () => {
  for (const target of ['', 'MAIN', 'main ', 'acceptance-', 'acceptance-..x', 'acceptance-x.', 'acceptance-x.lock',
    'acceptance-a/b', 'acceptance-x\nmode=production']) {
    assert.throws(() => executionPlan({ ...dispatch, RULE_INPUT_TARGET: target }));
  }
  for (const invalid of [
    { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_REF: 'refs/tags/main' },
    { GITHUB_REF: isolated.GITHUB_REF }, { GITHUB_REF: isolated.GITHUB_REF, GITHUB_EVENT_NAME: 'schedule' },
    { RULE_DRY_RUN: 'TRUE' }, { RULE_DRY_RUN: undefined }, { RULE_OPERATION: 'SYNC' },
    { RULE_OPERATION: 'pin', RULE_ID: 'fixed', RULE_VERSION: '--help' },
    { RULE_OPERATION: 'resume', RULE_ID: 'bad id' }, { RULE_OPERATION: 'status', RULE_DRY_RUN: 'true' },
  ]) assert.throws(() => executionPlan({ ...dispatch, ...invalid }));
  const env = { ...isolated, GITHUB_JOB: 'acceptance', RULE_TARGET: isolated.RULE_INPUT_TARGET,
    RULE_CONFIG_BRANCH: isolated.RULE_INPUT_TARGET, RULE_NEEDS_NATIVE: 'true' };
  assert.equal(verifyExecution(env).mode, 'acceptance');
  for (const patch of [{ GITHUB_JOB: 'production' }, { RULE_CONFIG_BRANCH: 'main' }, { RULE_TARGET: 'main' },
    { RULE_NEEDS_NATIVE: 'false' }, { RULE_DRY_RUN: 'true' }]) assert.throws(() => verifyExecution({ ...env, ...patch }));
});

const workflows = fileURLToPath(new URL('../../../.github/workflows/', import.meta.url));
const maintenance = 'rule-maintenance.yml';
const workflow = (file: string) => parse(readFileSync(join(workflows, file), 'utf8'));

test('only the production job requests the protected environment', () => {
  const { jobs } = workflow(maintenance);
  assert.deepEqual(jobs.production.environment, { name: 'rules-production', deployment: false });
  assert.equal(jobs.production.if,
    "needs.plan.outputs.mode == 'production' && github.ref == 'refs/heads/main' && needs.plan.outputs.target == 'main'");
  for (const name of ['plan', 'read_only', 'acceptance']) assert.equal(jobs[name].environment, undefined, name);
});

test('other workflows cannot directly select production credentials or an unchecked environment', () => {
  const files = readdirSync(workflows).filter(file => /\.ya?ml$/i.test(file));
  assert.ok(files.includes('ci.yml'));
  assert.ok(!files.includes('rule-environment-probe.yml'));
  for (const file of files.filter(file => file !== maintenance)) {
    const spec = workflow(file);
    assert.doesNotMatch(JSON.stringify(spec), /RULE_ARTIFACT_TOKEN/i, file);
    if (file === 'ci.yml') assert.doesNotMatch(JSON.stringify(spec), /RULE_ACCEPTANCE_TOKEN/i, file);
    for (const [job, { environment }] of Object.entries<{ environment?: string | { name: string } }>(spec.jobs)) {
      if (environment === undefined) continue;
      const name = typeof environment === 'string' ? environment : environment.name;
      assert.doesNotMatch(name.trim(), /^rules-production$|\$\{\{/i, file + ': ' + job);
    }
  }
});

test('workflow binds only the chosen writer directly on the business step, before shell startup', () => {
  const spec = workflow(maintenance);
  const { jobs, ...rest } = spec;
  assert.deepEqual(spec.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(jobs), ['plan', 'read_only', 'production', 'acceptance']);
  assert.doesNotMatch(JSON.stringify([rest, jobs.plan, jobs.read_only]), /secrets|RULE_(?:ARTIFACT|ACCEPTANCE)_TOKEN/i);
  for (const name of ['read_only', 'production', 'acceptance']) {
    const { steps, ...job } = jobs[name];
    assert.equal(job.needs, 'plan');
    assert.ok(job.if.includes("needs.plan.outputs.mode == '" + name + "'"));
    const index = steps.findIndex((step: { run?: string }) => step.run === 'node --import tsx src/rule-workflow.ts');
    assert.ok(index > 0);
    assert.match(steps[index - 1].run, /rule-execution-policy\.ts$/);
    assert.doesNotMatch(JSON.stringify([job, ...steps.filter((_: unknown, i: number) => i !== index)]), /secrets/i);
    const expected = name === 'production' ? '${{ secrets.RULE_ARTIFACT_TOKEN }}' : '${{ secrets.RULE_ACCEPTANCE_TOKEN }}';
    const { env, ...operation } = steps[index];
    assert.doesNotMatch(JSON.stringify(operation), /secrets/i);
    assert.deepEqual(env, {
      GITHUB_TOKEN: '${{ github.token }}', RULE_RESULT_PATH: '${{ runner.temp }}/rule-result.json',
      ...(name === 'read_only' ? {} : { GH_TOKEN: expected }),
    });
    assert.equal(steps[0].with['persist-credentials'], false);
  }
});

test('diagnostics mask synthetic identities and common authentication encodings', () => {
  const token = 'example+/secret=';
  const redact = workflowRedactor('example-reader', token);
  for (const value of [token, encodeURIComponent(token), Buffer.from(token).toString('base64'),
    Buffer.from('x-access-token:' + token).toString('base64'), 'example-reader']) {
    assert.equal(redact('failed: ' + value), 'failed: [redacted]');
  }
  assert.equal(redact('Authorization: Basic unrelated'), 'Authorization: Basic [redacted]');
});

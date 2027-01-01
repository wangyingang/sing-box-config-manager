import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { buildNative, decompileRuleBinary, invalidNativeSourceRules } from '../src/native.js';
import { createActionsRulesContext } from '../src/rules-context.js';
import { ghJson, GitHubHttpError } from '../src/publication.js';

const head = 'a'.repeat(40);
const scratch = 'maintenance-941f6c16-53dc-49f6-89f9-6549d93723b2-files';

// Record roles at process startup, never actual credential values or the full environment.
async function sandbox(t: TestContext, target = 'main') {
  const directory = await mkdtemp(join(tmpdir(), 'rules-environment-'));
  const previous = process.env;
  process.env = { HOME: directory, PATH: directory + delimiter + previous.PATH, TMPDIR: directory,
    GH_TOKEN: 'fake-write', GITHUB_TOKEN: 'fake-read', GH_ENTERPRISE_TOKEN: 'extra', GITHUB_ENTERPRISE_TOKEN: 'extra',
    RULE_ARTIFACT_TOKEN: 'extra', RULE_ACCEPTANCE_TOKEN: 'extra', RULE_ARTIFACT_READ_TOKEN: 'extra',
    RULE_TARGET: target, RULE_CONFIG_BRANCH: target, RULE_UPDATE_ENABLED: 'true', RULE_CLEANUP_ENABLED: 'true',
    GITHUB_OUTPUT: 'extra', GH_HOST: 'unexpected.invalid', OTHER_SECRET: 'extra' };
  t.after(async () => {
    process.env = previous;
    await rm(directory, { recursive: true, force: true });
  });
  const trace = join(directory, 'calls');
  await writeFile(trace, '');
  const install = async (tool: string, script: string) => {
    const file = join(directory, tool);
    await writeFile(file, `#!${process.execPath}
const fs = process.getBuiltinModule('node:fs');
const args = process.argv.slice(2), env = process.env;
const role = env.GH_TOKEN === 'fake-read' ? 'read' : env.GH_TOKEN === 'fake-write' ? 'write' : 'none';
if (Object.keys(env).some(k => /TOKEN|SECRET|GITHUB_OUTPUT/.test(k) && k !== 'GH_TOKEN')
  || (role === 'none' ? 'GH_TOKEN' in env : env.GH_HOST !== 'github.com')
  || args.some(s => /fake-read|fake-write/.test(s))) process.exit(90);
const record = action => fs.appendFileSync(${JSON.stringify(trace)}, action + ':' + role + '\\n');
${script}
`, { mode: 0o700 });
    return file;
  };
  return { install, calls: async () => (await readFile(trace, 'utf8')).split('\n').filter(Boolean) };
}

test('Actions rejects missing or crossed credentials before any remote operation', async t => {
  await sandbox(t);
  await assert.rejects(createActionsRulesContext('read_only'), /GH_TOKEN/);
  await assert.rejects(createActionsRulesContext('acceptance'), /mode/);
  delete process.env.GITHUB_TOKEN;
  await assert.rejects(createActionsRulesContext('production'), /GITHUB_TOKEN/);
  process.env.GITHUB_TOKEN = 'fake-read';
  delete process.env.GH_TOKEN;
  await assert.rejects(createActionsRulesContext('production'), /RULE_ARTIFACT_TOKEN/);
  process.env.RULE_TARGET = process.env.RULE_CONFIG_BRANCH = 'acceptance-test';
  await assert.rejects(createActionsRulesContext('production'), /mode/);
  await assert.rejects(createActionsRulesContext('acceptance'), /RULE_ACCEPTANCE_TOKEN/);
  process.env.GH_TOKEN = 'fake-read';
  await assert.rejects(createActionsRulesContext('acceptance'), /RULE_ACCEPTANCE_TOKEN/);
});

for (const target of ['main', 'acceptance-test']) {
  test(`Read-only Actions block all three transports before network access on ${target}`, async t => {
    const fake = await sandbox(t, target);
    await fake.install('gh', "record('gh'); process.exit(1);");
    await fake.install('git', "record('git'); process.exit(1);");
    delete process.env.GH_TOKEN;
    const context = await createActionsRulesContext('read_only');
    assert.equal(context.allowWrites, false);
    assert.equal(context.allowCleanupWrites, false);
    await assert.rejects(context.repository.commit(target, head, { 'pipeline/state.json': Buffer.from('{}') }, 'write', async () => {}), /Read-only/);
    await assert.rejects(context.cleanup!.baseline.stage(scratch, undefined, {}, 'stage'), /Read-only/);
    await assert.rejects(context.cleanup!.refs.update([{ ref: 'refs/heads/' + target, after: head }]), /Read-only/);
    assert.deepEqual(await fake.calls(), []);
  });

  test(`Only artifact mutations and git push receive the selected writer on ${target}`, async t => {
    const fake = await sandbox(t, target);
    await fake.install('gh', `
const path = args[1];
const method = args[2] === '--method' ? args[3] : 'GET';
record(method);
if (method !== 'GET') fs.readFileSync(0);
const data = method !== 'GET' ? {sha:'${head}'} :
  path.includes('/contents/') ? {encoding:'base64',content:'ZmlsZQ=='} :
  path.includes('/git/ref/') ? {ref:'refs/heads/${target}',object:{sha:'${head}'}} :
  path.includes('/git/trees/') ? {tree:[],truncated:false} :
  path.includes('/git/commits/') ? {tree:{sha:'${head}'}} :
  path.includes('/commits/') ? {sha:'${head}'} : {private:false};
console.log(JSON.stringify(data));`);
    await fake.install('git', `
const op = args.find(s => ['init','fetch','ls-remote','push'].includes(s));
if (!op || args.includes('credential.helper=!gh auth git-credential') !== (op === 'push')) process.exit(91);
record(op);`);
    const context = await createActionsRulesContext(target === 'main' ? 'production' : 'acceptance');
    assert.equal(context.token, 'fake-read');
    assert.equal((await context.readConfiguration()).content, 'file');
    await context.cleanup!.baseline.snapshot(scratch);
    await context.repository.commit(target, head, { 'pipeline/state.json': Buffer.from('{}') }, 'write', async () => {});
    await assert.rejects(context.cleanup!.refs.update([{
      ref: target === 'main' ? 'refs/heads/acceptance-test' : 'refs/heads/main', after: head,
    }]), /outside the selected target/);
    await context.cleanup!.refs.list();
    await context.cleanup!.refs.update([{ ref: 'refs/heads/' + target, after: head }]);
    const calls = await fake.calls();
    assert.ok(calls.filter(c => c === 'GET:read').length >= 10);
    assert.deepEqual(calls.filter(c => c !== 'GET:read'),
      ['POST:write', 'POST:write', 'POST:write', 'PATCH:write', 'ls-remote:none', 'init:none', 'fetch:none', 'push:write']);
  });
}

test('API and Git authentication failures do not echo child stderr or retry with another credential', async t => {
  const fake = await sandbox(t);
  await fake.install('gh', `record('gh'); console.error('gh: Bearer ' + env.GH_TOKEN + ' (HTTP 401)'); process.exitCode=1;`);
  await fake.install('git', `record('git'); console.error('fake-write'); process.exitCode=1;`);
  const context = await createActionsRulesContext('production');
  await assert.rejects(context.readConfiguration(), /GET .*git\/ref\/heads\/main: HTTP 401$/);
  await assert.rejects(ghJson(['api', 'repos/example/example'], undefined, 'fake-write'), error =>
    error instanceof GitHubHttpError && error.status === 401 && !error.message.includes('fake-write'));
  await assert.rejects(context.cleanup!.refs.list(), /^Error: Maintenance git ls-remote failed \(exit 1\)$/);
  assert.deepEqual(await fake.calls(), ['gh:read', 'gh:write', 'git:none']);
});

test('native version, compile, decompile and both match paths receive no credentials or runner command files', async t => {
  const fake = await sandbox(t);
  const binary = await fake.install('sing-box', `
record(args[0] === 'version' ? args[0] : args[1]);
if (args[0] === 'version') console.log('sing-box version 1.14.4');
if (args.includes('-o')) fs.writeFileSync(args.at(-1), '{}');`);
  const terms = [{ type: 'domain', value: 'example.test' }] as const;
  await buildNative(terms, binary);
  await decompileRuleBinary(Buffer.from('test'), binary);
  await invalidNativeSourceRules(terms, binary);
  assert.deepEqual(await fake.calls(), ['version:none', 'compile:none', 'match:none', 'match:none',
    'version:none', 'decompile:none', 'version:none', 'match:none']);
});

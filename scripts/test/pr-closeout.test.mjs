import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const script = fileURLToPath(new URL('../close-pr.mjs', import.meta.url));
const ghFixture = fileURLToPath(new URL('./fixtures/closeout-github.cjs', import.meta.url));
function fixture(t, { twoRounds = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pr-closeout-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = join(root, 'origin.git'), main = join(root, 'main'), task = join(root, 'task'), evidence = join(task, '.verification');
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(root, 'init', '--bare', '--initial-branch=main', origin);
  git(root, 'clone', origin, main);
  git(main, 'config', 'user.name', 'Fixture'); git(main, 'config', 'user.email', 'fixture@example.com');
  writeFileSync(join(main, '.gitignore'), '.verification/\nnode_modules/\n.env\n');
  writeFileSync(join(main, 'tracked.txt'), 'base\n');
  git(main, 'add', '.'); git(main, 'commit', '-m', 'base'); git(main, 'push', 'origin', 'main');
  const base = git(main, 'rev-parse', 'HEAD');
  git(main, 'worktree', 'add', task, '-b', 'codex/test');
  const commits = [];
  if (twoRounds) {
    for (const message of ['initial review', 'second review']) {
      git(task, 'commit', '--allow-empty', '-m', message);
      commits.push(git(task, 'rev-parse', 'HEAD'));
    }
  }
  writeFileSync(join(task, 'tracked.txt'), 'task\n');
  git(task, 'add', '.'); git(task, 'commit', '-m', 'task'); git(task, 'push', 'origin', 'codex/test');
  const head = git(task, 'rev-parse', 'HEAD');
  // Real Git transport remains local; the configured origin still identifies
  // the same GitHub repository as the fake external API.
  git(main, 'config', `url.${origin}.insteadOf`, 'https://github.com/example/project.git');
  git(main, 'config', 'remote.origin.url', 'https://github.com/example/project.git');
  mkdirSync(evidence); writeFileSync(join(evidence, 'result.json'), '{"passed":true}\n');
  const bin = join(root, 'bin'); mkdirSync(bin);
  copyFileSync(ghFixture, join(bin, 'gh')); chmodSync(join(bin, 'gh'), 0o755);
  const dataPath = join(root, 'github.json'), callsPath = join(root, 'calls.jsonl');
  const data = { origin, head, base, commits: [...commits, head] };
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  let run = 0;
  return { root, origin, main, task, evidence, head, data, git,
    raceAtRemoval(mode) {
      writeFileSync(join(bin, 'git'), `#!/usr/bin/env node
const cp = require('node:child_process'), fs = require('node:fs');
const args = process.argv.slice(2);
const removing = args.includes('worktree') && args.includes('remove');
if (removing && ${JSON.stringify(mode)} === 'new-file') fs.writeFileSync(${JSON.stringify(join(task, 'late-user.txt'))}, 'preserve me');
const result = cp.spawnSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit' });
if (removing && result.status === 0 && ${JSON.stringify(mode)} === 'new-head') {
  const state = JSON.parse(fs.readFileSync(process.env.CLOSEOUT_DATA));
  cp.execFileSync(${JSON.stringify(realGit)}, ['-C', ${JSON.stringify(main)}, 'update-ref', 'refs/heads/codex/test', state.merge]);
}
if (removing && result.status === 0 && ${JSON.stringify(mode)} === 'new-worktree') {
  cp.execFileSync(${JSON.stringify(realGit)}, ['-C', ${JSON.stringify(main)}, 'worktree', 'add', ${JSON.stringify(join(root, 'other-task'))}, 'codex/test']);
}
process.exit(result.status ?? 1);
`, { mode: 0o755 });
    },
    commands: () => readFileSync(callsPath, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)),
    run(extra = [], { actions = true, issues = [48] } = {}) {
      const output = join(root, `report-${++run}`);
      writeFileSync(dataPath, JSON.stringify(data)); writeFileSync(callsPath, '');
      const args = ['--pr', '56', ...(issues.length ? issues.flatMap(number => ['--issue', String(number)]) : ['--no-issues']), '--repo', 'example/project', '--out', output,
        '--expected-head', head, ...(actions ? ['--merge', '--subject', 'test: 合并样本', '--cleanup', '--main-worktree', main,
          '--task-worktree', task, '--evidence', evidence, '--sync-main', '--publish-record'] : []), ...extra];
      const result = spawnSync(process.execPath, [script, ...args], { cwd: main, encoding: 'utf8', env: {
        ...process.env, PATH: `${bin}${delimiter}${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
        CLOSEOUT_DATA: dataPath, CLOSEOUT_CALLS: callsPath,
      } });
      const report = existsSync(join(output, 'report.json')) ? JSON.parse(readFileSync(join(output, 'report.json'))) : undefined;
      const remote = JSON.parse(readFileSync(dataPath)); Object.assign(data, remote);
      return { code: result.status, stderr: result.stderr, stdout: result.stdout, report, output,
        remote, calls: this.commands() };
    },
  };
}
const mutations = calls => calls.filter(args => ['pr merge', 'pr comment', 'issue close', 'issue edit', 'issue comment'].includes(args.slice(0, 2).join(' ')));

test('默认预览保存快照，保留所有本地和远端状态', t => {
  const f = fixture(t), result = f.run();
  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.equal(result.report.status, 'planned');
  assert.deepEqual(mutations(result.calls), []);
  assert.equal(f.git(f.main, 'rev-parse', 'HEAD'), f.data.base);
  assert.equal(f.git(f.task, 'rev-parse', 'HEAD'), f.data.head);
  assert.equal(f.git(f.origin, 'rev-parse', 'refs/heads/codex/test'), f.data.head);
  assert.equal(result.report.evidence.cloud[0].commit_sha, f.data.head);
});

test('显式执行完成合并、归档、清理、同步及一次交付记录', t => {
  const f = fixture(t);
  const body = join(f.root, 'issue.md'); writeFileSync(body, '- [x] 已由 Agent 验收\n');
  const result = f.run(['--apply', '--issue-body', `48=${body}`, '--ci-run', '123']);
  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.equal(result.report.status, 'completed');
  assert.equal(result.report.after.pullRequest.state, 'MERGED');
  assert.equal(result.report.issues[0].stateReason, 'COMPLETED');
  assert.equal(f.git(f.main, 'rev-parse', 'HEAD'), result.remote.merge);
  assert.equal(f.git(f.main, 'status', '--porcelain'), '');
  assert.equal(existsSync(f.task), false);
  assert.equal(f.git(f.main, 'branch', '--list', 'codex/test'), '');
  assert.equal(f.git(f.main, 'ls-remote', '--heads', 'origin', 'refs/heads/codex/test'), '');
  assert.equal(readFileSync(join(result.output, 'evidence-1/result.json'), 'utf8'), '{"passed":true}\n');
  assert.equal(result.remote.edited, '- [x] 已由 Agent 验收\n');
  assert.deepEqual(result.remote.records.map(record => record.kind), ['pr comment', 'issue comment']);
  assert.equal(result.remote.records[0].body, result.remote.records[1].body);
  assert.equal(result.calls.filter(args => args[0] === 'api' && args.some(arg => arg.includes('statusCheckRollup'))).length, 2);
  assert.ok(result.calls.find(args => args[0] === 'pr' && args[1] === 'merge').includes('--match-head-commit'));
});

for (const [change, update, reason] of [
  ['CI 重新运行', { ciState: 'PENDING' }, /CI/],
  ['CI 失败', { ciState: 'FAILURE' }, /CI/],
  ['额外 CI 重新运行', { runStatus: 'in_progress' }, /CI run/],
  ['云端审查开始', { reviewStatus: 'running' }, /Codex/],
  ['新增请求修改', { reviews: [{ id: 'r', url: 'https://example.com/r', body: '请修改', author: { login: 'reviewer' },
    state: 'CHANGES_REQUESTED', commit: null, submittedAt: '2026-11-18T00:00:00Z' }] }, /请求修改/],
  ['新增未解决讨论', { threads: [{ id: 'late', isResolved: false, isOutdated: true }] }, /threads/],
  ['关闭关联变化', { references: [48, 49] }, /关联|意外/],
  ['关联工单已关闭', { closed: true }, /工单/],
  ['目标分支变化', { baseRefName: 'other' }, /变化|目标/],
]) test(`初检通过后${change}，合并前停止且保留任务资源`, t => {
  const f = fixture(t);
  f.data.onRecheck = update;
  const result = f.run(['--apply', '--ci-run', '123']);
  assert.equal(result.code, 1, result.stdout);
  assert.equal(result.remote.commentReads, 2);
  assert.match(result.report.errors.join('\n'), reason);
  assert.deepEqual(mutations(result.calls), []);
  assert.equal(f.git(f.main, 'rev-parse', 'HEAD'), f.data.base);
  assert.equal(f.git(f.task, 'rev-parse', 'HEAD'), f.head);
  assert.equal(f.git(f.origin, 'rev-parse', 'refs/heads/codex/test'), f.head);
});

for (const [fault, setup, expected] of [
  ['错误 head', f => { f.data.head = 'a'.repeat(40); }, /获准提交/],
  ['关闭关联缺失', f => { f.data.references = []; }, /缺少自动关闭/],
  ['关闭关联多余', f => { f.data.references = [48, 49]; }, /意外/],
  ['draft', f => { f.data.draft = true; }, /草稿/],
  ['CI 未完成', f => { f.data.ciState = 'PENDING'; }, /CI/],
  ['CI 身份错误', f => { f.data.ciHead = 'b'.repeat(40); }, /CI/],
  ['额外 CI 身份错误', f => { f.data.runHead = 'b'.repeat(40); }, /CI run/],
  ['Codex 摘要缺失', f => { f.data.noCloud = true; }, /Codex/],
  ['Codex 仍运行', f => { f.data.reviewStatus = 'running'; }, /Codex/],
  ['Codex 覆盖旧 head', f => { f.data.reviewHead = 'c'.repeat(40); }, /Codex/],
  ['Codex 未解决 finding', f => { f.data.findings = true; }, /Codex/],
  ['未解决 thread', f => { f.data.threads = [{ id: 'thread1', isResolved: false, isOutdated: false }]; }, /threads/],
  ['任务工作区有修改', f => { writeFileSync(join(f.task, 'tracked.txt'), 'dirty'); }, /未提交/],
  ['任务有未跟踪文件', f => { writeFileSync(join(f.task, 'user.txt'), 'keep'); }, /未跟踪/],
  ['未归档 ignored 文件', f => { writeFileSync(join(f.task, '.env'), 'keep'); }, /ignored/],
  ['main 有修改', f => { writeFileSync(join(f.main, 'tracked.txt'), 'dirty'); }, /未提交/],
  ['任务本地 head 移动', f => { f.git(f.task, 'commit', '--allow-empty', '-m', 'other task'); }, /偏离/],
  ['任务锁定', f => { f.git(f.main, 'worktree', 'lock', f.task); }, /锁定/],
  ['不同来源仓库', f => { f.data.fork = 'other/project'; }, /fork/],
  ['证据符号链接', f => { symlinkSync(join(f.evidence, 'result.json'), join(f.evidence, 'alias')); }, /符号链接/],
  ['读取失败', f => { f.data.failRead = true; }, /GitHub/],
]) test(`${fault} 阻止所有远端写入和清理`, t => {
  const f = fixture(t); setup(f);
  const result = f.run(['--apply', '--ci-run', '123']);
  assert.equal(result.code, 1, result.stdout);
  assert.match(result.report.errors.join('\n'), expected);
  assert.deepEqual(mutations(result.calls), []);
  assert.ok(existsSync(f.task));
  assert.equal(f.git(f.origin, 'rev-parse', 'refs/heads/codex/test'), f.head);
});

for (const fault of ['拒绝合并', '合并回复丢失', '只排队未合并', '合并前 head 移动']) test(`${fault} 后不关闭工单、不清理、不发布记录`, t => {
  const f = fixture(t);
  if (fault === '拒绝合并') f.data.failWrite = 'pr merge';
  if (fault === '合并回复丢失') f.data.lostMergeResponse = true;
  if (fault === '只排队未合并') { f.data.queueOnly = true; f.data.noAutoClose = true; }
  if (fault === '合并前 head 移动') f.data.moveOnGuard = true;
  const result = f.run(['--apply']);
  assert.equal(result.code, 1);
  assert.ok(existsSync(f.task));
  assert.ok(mutations(result.calls).every(args => args[0] === 'pr' && args[1] === 'merge'));
  assert.equal(f.git(f.main, 'rev-parse', 'HEAD'), f.data.base);
});

for (const fault of ['新 ignored 文件', '证据变化', '归档损坏', '远端 head 移动']) test(`合并后${fault} 阻止删除`, t => {
  const f = fixture(t);
  if (fault === '新 ignored 文件') f.data.injectAfterMerge = { path: join(f.task, '.env'), content: 'user change' };
  if (fault === '证据变化') f.data.injectAfterMerge = { path: join(f.evidence, 'result.json'), content: 'changed' };
  if (fault === '归档损坏') f.data.injectAfterMerge = { path: join(f.root, 'report-1/evidence-1/result.json'), content: 'corrupt archive' };
  if (fault === '远端 head 移动') f.data.moveRemote = true;
  const result = f.run(['--apply']);
  assert.equal(result.code, 1);
  assert.ok(result.remote.merged);
  assert.ok(existsSync(f.task));
  assert.equal(f.git(f.main, 'branch', '--list', 'codex/test').includes('codex/test'), true);
  assert.ok(!result.remote.records);
});

test('工单未自动关闭时按显式合并授权补做 completed', t => {
  const f = fixture(t); f.data.noAutoClose = true;
  const result = f.run(['--apply']);
  assert.equal(result.code, 0, result.stdout);
  assert.equal(result.report.issues[0].stateReason, 'COMPLETED');
  assert.equal(result.calls.filter(args => args[0] === 'issue' && args[1] === 'close').length, 1);
});

test('允许的 CI 跳过仍按 skipped 保存，未声明时阻止执行', t => {
  const f = fixture(t); f.data.checks = [
    { id: 'ci1', __typename: 'CheckRun', name: 'Workspace checks', status: 'COMPLETED', conclusion: 'SUCCESS' },
    { id: 'ci2', __typename: 'CheckRun', name: 'Native sing-box', status: 'COMPLETED', conclusion: 'SKIPPED' },
  ];
  assert.equal(f.run().code, 1);
  const result = f.run(['--allow-skipped-check', 'Native sing-box']);
  assert.equal(result.code, 0, result.stdout);
  assert.equal(result.report.evidence.ci.checks[1].conclusion, 'SKIPPED');
});

test('仅合并不隐含清理、同步或发布授权', t => {
  const f = fixture(t), result = f.run(['--apply', '--merge', '--subject', 'test: 仅合并'], { actions: false });
  assert.equal(result.code, 0, result.stdout);
  assert.ok(existsSync(f.task));
  assert.equal(f.git(f.main, 'rev-parse', 'HEAD'), f.data.base);
  assert.deepEqual(mutations(result.calls).map(args => args.slice(0, 2).join(' ')), ['pr merge']);
});

test('评论发布失败后立即停止后续工单评论，保留实际完成记录', t => {
  const f = fixture(t); f.data.failWrite = 'pr comment';
  const result = f.run(['--apply']);
  assert.equal(result.code, 1);
  assert.equal(existsSync(f.task), false);
  assert.equal(result.report.steps.find(step => step.name === 'remove-task-worktree').status, 'completed');
  assert.ok(!result.calls.some(args => args[0] === 'issue' && args[1] === 'comment'));
  assert.equal(result.report.steps.at(-1).status, 'failed-result-may-be-unknown');
});


test('fetch 失败后不再同步、删除或发布', t => {
  const f = fixture(t);
  const fetchHead = join(f.main, '.git/FETCH_HEAD');
  rmSync(fetchHead, { force: true }); mkdirSync(fetchHead);
  const result = f.run(['--apply']);
  assert.equal(result.code, 1);
  assert.equal(result.report.steps.at(-1).name, 'fetch-main');
  assert.equal(f.git(f.main, 'rev-parse', 'HEAD'), f.data.base);
  assert.ok(existsSync(f.task));
  assert.ok(!result.remote.records);
});

test('远端拒绝删除后保留本地分支与 worktree，立即停止', t => {
  const f = fixture(t);
  writeFileSync(join(f.origin, 'hooks/update'), '#!/bin/sh\nif [ "$1" = "refs/heads/codex/test" ]; then exit 1; fi\nexit 0\n', { mode: 0o755 });
  const result = f.run(['--apply']);
  assert.equal(result.code, 1);
  assert.equal(result.report.steps.at(-1).name, 'delete-remote-branch');
  assert.ok(existsSync(f.task));
  assert.equal(f.git(f.origin, 'rev-parse', 'refs/heads/codex/test'), f.head);
  assert.equal(f.git(f.main, 'branch', '--list', 'codex/test').includes('codex/test'), true);
  assert.ok(!result.remote.records);
});


test('帮助和无明确授权的参数在 GitHub 读取之前退出', t => {
  const f = fixture(t);
  for (const args of [['--help'], ['--apply'], ['--apply', '--merge', '--expected-head', f.head],
    ['--pr', '56', '--no-issues', '--out', join(f.root, 'invalid'), '--apply', '--cleanup'],
    ['--pr', '56', '--no-issues', '--out', join(f.root, 'invalid'), '--expected-head', 'short']]) {
    const result = spawnSync(process.execPath, [script, ...args], { cwd: f.main, encoding: 'utf8' });
    assert.equal(result.status, args[0] === '--help' ? 0 : 1);
  }
});

test('清理不能删除保留工作区，任务和默认分支都保持原状', t => {
  const f = fixture(t), result = f.run(['--apply', '--task-worktree', f.main]);
  assert.equal(result.code, 1);
  assert.deepEqual(mutations(result.calls), []);
  assert.ok(existsSync(f.main)); assert.ok(existsSync(f.task));
});

test('不带合并授权时，打开的 PR 不能触发清理或同步', t => {
  const f = fixture(t), result = f.run(['--apply', '--cleanup', '--main-worktree', f.main, '--task-worktree', f.task,
    '--evidence', f.evidence], { actions: false });
  assert.equal(result.code, 1);
  assert.match(result.report.errors.join('\n'), /合并授权/);
  assert.deepEqual(mutations(result.calls), []); assert.ok(existsSync(f.task));
});


test('合并完成后可仅执行剩余的清理和同步，不再次合并或发布', t => {
  const f = fixture(t);
  const merged = f.run(['--apply', '--merge', '--subject', 'test: 先合并'], { actions: false });
  assert.equal(merged.code, 0, merged.stdout);
  const cleaned = f.run(['--apply', '--cleanup', '--sync-main', '--main-worktree', f.main, '--task-worktree', f.task,
    '--evidence', f.evidence], { actions: false });
  assert.equal(cleaned.code, 0, cleaned.stdout);
  assert.deepEqual(mutations(cleaned.calls), []);
  assert.equal(existsSync(f.task), false);
  assert.equal(f.git(f.main, 'rev-parse', 'HEAD'), merged.remote.merge);
});

test('显式无关联工单时只发布 PR 记录，不修改其他工单', t => {
  const f = fixture(t); f.data.references = [];
  const result = f.run(['--apply'], { issues: [] });
  assert.equal(result.code, 0, result.stdout);
  assert.deepEqual(result.report.issues, []);
  assert.ok(!result.calls.some(args => args[0] === 'issue'));
  assert.deepEqual(result.remote.records.map(record => record.kind), ['pr comment']);
});


test('worktree 移除后本地分支被并发推进时，CAS 保留新 head', t => {
  const f = fixture(t); f.raceAtRemoval('new-head');
  const result = f.run(['--apply']);
  assert.equal(result.code, 1);
  assert.equal(result.report.steps.at(-1).name, 'delete-local-branch');
  assert.equal(f.git(f.main, 'rev-parse', 'refs/heads/codex/test'), result.remote.merge);
  assert.ok(!result.remote.records);
});

test('最终移除前出现未跟踪文件时，Git 自身检查保留文件及 worktree', t => {
  const f = fixture(t); f.raceAtRemoval('new-file');
  const result = f.run(['--apply']);
  assert.equal(result.code, 1);
  assert.equal(result.report.steps.at(-1).name, 'remove-task-worktree');
  assert.equal(readFileSync(join(f.task, 'late-user.txt'), 'utf8'), 'preserve me');
  assert.equal(f.git(f.main, 'rev-parse', 'refs/heads/codex/test'), f.head);
  assert.ok(!result.remote.records);
});


test('移除后任务分支被新的 worktree 占用时拒绝删除 ref', t => {
  const f = fixture(t); f.raceAtRemoval('new-worktree');
  const result = f.run(['--apply']);
  assert.equal(result.code, 1);
  assert.equal(result.report.steps.at(-1).name, 'delete-local-branch');
  assert.equal(f.git(f.main, 'rev-parse', 'refs/heads/codex/test'), f.head);
  assert.ok(existsSync(join(f.root, 'other-task')));
});

for (const mode of ['独立 pushurl', '多 pushurl', '合并后 pushurl 变化']) test(`${mode} 不得删除另一仓库分支`, t => {
  const f = fixture(t), other = join(f.root, 'other.git');
  f.git(f.root, 'clone', '--bare', f.origin, other);
  if (mode === '合并后 pushurl 变化') {
    const path = join(f.main, '.git/config');
    f.data.injectAfterMerge = { path, content: readFileSync(path, 'utf8')+'\n[remote "origin"]\n  pushurl = '+other+'\n' };
  } else {
    f.git(f.main, 'config', '--add', 'remote.origin.pushurl', other);
    if (mode === '多 pushurl') f.git(f.main, 'config', '--add', 'remote.origin.pushurl', f.origin);
  }
  const result = f.run(['--apply']);
  assert.equal(result.code, 1);
  assert.match(result.report.errors.join('\n'), /fetch\/push/);
  assert.equal(f.git(other, 'rev-parse', 'refs/heads/codex/test'), f.head);
  assert.ok(existsSync(f.task));
  assert.equal(f.git(f.main, 'rev-parse', 'refs/heads/codex/test'), f.head);
  if (mode !== '合并后 pushurl 变化') assert.deepEqual(mutations(result.calls), []);
});


for (const fault of ['lost-merge-response', 'issue-close-failure']) test(`${fault} 后显式 --merge 补关已合并 PR 的工单`, t => {
  const f = fixture(t); f.data.noAutoClose = true;
  if (fault === 'lost-merge-response') f.data.lostMergeResponse = true;
  else f.data.failWrite = 'issue close';
  const first = f.run(['--apply']);
  assert.equal(first.code, 1);
  assert.ok(first.remote.merged); assert.ok(existsSync(f.task));
  delete f.data.failWrite; delete f.data.lostMergeResponse;
  const second = f.run(['--apply']);
  assert.equal(second.code, 0, second.stdout);
  assert.equal(second.report.issues[0].stateReason, 'COMPLETED');
  assert.equal(existsSync(f.task), false);
  assert.equal(second.calls.filter(args => args[0] === 'pr' && args[1] === 'merge').length, 0);
  assert.equal(second.calls.filter(args => args[0] === 'issue' && args[1] === 'close').length, 1);
  assert.deepEqual(second.remote.records.map(record => record.kind), ['pr comment', 'issue comment']);
});

test('已合并 PR 的工单仍 open 时，清理授权不隐含关单授权', t => {
  const f = fixture(t); f.data.noAutoClose = true; f.data.lostMergeResponse = true;
  assert.equal(f.run(['--apply']).code, 1);
  const result = f.run(['--apply', '--cleanup', '--main-worktree', f.main, '--task-worktree', f.task,
    '--evidence', f.evidence], { actions: false });
  assert.equal(result.code, 1);
  assert.deepEqual(mutations(result.calls), []);
  assert.ok(existsSync(f.task));
});

test('显式恢复不会将 NOT_PLANNED 冒充 completed', t => {
  const f = fixture(t);
  assert.equal(f.run(['--apply', '--merge', '--subject', 'test: 先合并'], { actions: false }).code, 0);
  f.data.closeReason = 'NOT_PLANNED';
  const result = f.run(['--apply']);
  assert.equal(result.code, 1);
  assert.match(result.report.errors.join('\n'), /NOT_PLANNED/);
  assert.deepEqual(mutations(result.calls), []);
  assert.ok(existsSync(f.task));
});

const bot = { login: 'chatgpt-codex-connector' };
const reviewBody = { id: 'body', author: bot, url: 'https://example.com/review/1', body: 'Check validation',
  submittedAt: '2026-11-18T00:00:00Z', state: 'COMMENTED', commit: null };

function exceptionFixture(t, count = 0) {
  const f = fixture(t, { twoRounds: true });
  f.data.reviewHead = f.data.commits[1];
  const path = join(f.root, 'exception.json');
  const record = { repository: 'example/project', pr: 56, head: f.head, authorized: true,
    rounds: f.data.commits.slice(0, 2).map((commit, i) => ({ commit, evidence: `review-${i}.json` })),
    changes: '修复字段引用', verification: '/private/local-evidence', risks: '未运行完整集成测试', findings: [] };
  if (count) {
    f.data.findings = true;
    f.data.reviews = [reviewBody];
    f.data.threads = Array.from({ length: count }, (_, i) => {
      const url = 'https://example.com/comment/' + i;
      record.findings.push({ sources: [reviewBody.url, url], resolution: 'fixed', reason: '修复引用', verification: '公开接口回归' });
      return { id: 't' + i, isResolved: true, isOutdated: i === 0,
        comments: [{ id: 'c' + i, author: bot, body: 'Missing reference ' + i, url }] };
    });
  }
  return { ...f, record, path, runException(args = [], options) {
    writeFileSync(path, JSON.stringify(record));
    return f.run(['--review-exception', path, ...args], options);
  } };
}

test('#265 无工单、#260 早期 findings 已解决，当前 head 使用默认路径', t => {
  const f = fixture(t); f.data.references = [];
  for (const reviews of [[], [reviewBody]]) {
    f.data.reviews = reviews;
    f.data.threads = reviews.map(() => ({ id: 'resolved', isResolved: true, isOutdated: true }));
    const result = f.run([], { actions: false, issues: [] });
    assert.equal(result.code, 0, result.stdout);
    assert.equal(result.report.review.decision, 'default');
    assert.deepEqual(mutations(result.calls), []);
  }
});

test('#236 两轮后继续修复，默认阻止，显式例外可预览和执行，公开正文不含本地证据', t => {
  const f = exceptionFixture(t);
  const blocked = f.run(['--apply']);
  assert.equal(blocked.code, 1);
  assert.match(blocked.report.errors[0], /未覆盖最终 head/);
  assert.deepEqual(mutations(blocked.calls), []);
  const preview = f.runException();
  assert.equal(preview.code, 0, preview.stdout);
  assert.deepEqual(mutations(preview.calls), []);
  assert.equal(preview.report.review.coverage, 'ancestor');
  assert.equal(preview.report.review.decision, 'exception');
  const result = f.runException(['--apply']);
  assert.equal(result.code, 0, result.stdout);
  assert.deepEqual(result.report.reviewException, f.record);
  assert.equal(result.report.acceptance, 'not-evaluated');
  const body = result.remote.records[0].body;
  for (const value of [f.head, f.data.reviewHead, f.data.merge, '未经云端复审']) assert.ok(body.includes(value));
  assert.doesNotMatch(body, /local-evidence|review-0.json|authorized/);
});

for (const [pr, count] of [[203, 3], [208, 2]]) test(`#${pr} 旧摘要仍有 findings，按来源逐条复核且保留原始结论`, t => {
  const f = exceptionFixture(t, count);
  const last = f.record.findings.pop();
  f.record.findings[0].sources.push(last.sources[1]);
  assert.match(f.runException().report.errors[0], /逐条记录/);
  f.record.findings[0].sources.pop();
  const missing = f.runException(['--apply']);
  assert.equal(missing.code, 1);
  assert.match(missing.report.errors[0], /逐条复核/);
  assert.deepEqual(mutations(missing.calls), []);
  f.record.findings.push(last);
  const result = f.runException(['--apply']);
  assert.equal(result.code, 0, result.stdout);
  assert.equal(result.report.evidence.cloud[0].has_unresolved_findings, true);
  assert.equal(result.report.reviewException.findings.length, count);
  assert.match(result.remote.records[0].body, /仍标记有未解决 findings/);
});

for (const [fault, change, reason] of [
  ['仓库', r => { r.repository = 'other/project'; }, /仓库/],
  ['PR', r => { r.pr = 57; }, /PR/],
  ['最终 head', r => { r.head = r.rounds[0].commit; }, /head/],
  ['首轮提交不属于 PR', (r, d) => { r.rounds[0].commit = d.base; }, /提交历史/],
  ['截断的摘要', (_, d) => { d.brokenSummary = true; }, /摘要格式/],
  ['审查 SHA', r => { r.rounds[1].commit = r.head; }, /审查提交/],
  ['仅一轮', r => { r.rounds.shift(); }, /两轮/],
  ['重复证据', r => { r.rounds[1].evidence = r.rounds[0].evidence; }, /两轮/],
  ['无授权', r => { r.authorized = false; }, /授权/],
  ['空白验证', r => { r.verification = ' '; }, /验证/],
  ['非 PR 提交', (_, d) => { d.commits = [d.head]; }, /提交历史/],
  ['非祖先', (_, d) => { d.ancestor = d.base; }, /祖先/],
  ['摘要缺失', (_, d) => { d.noCloud = true; }, /缺少/],
  ['审查运行中', (_, d) => { d.reviewStatus = 'running'; }, /未完成/],
  ['CI 身份错误', (_, d) => { d.ciHead = d.base; }, /CI/],
  ['未声明跳过', (_, d) => { d.checks = [{ id: 'ci', __typename: 'CheckRun', name: 'Native', status: 'COMPLETED', conclusion: 'SKIPPED' }]; }, /跳过/],
  ['未解决过时讨论', (_, d) => { d.threads[0].isResolved = false; }, /threads/],
  ['仍有请求修改', (_, d) => { d.reviews = [{ ...reviewBody, state: 'CHANGES_REQUESTED' }]; }, /请求修改/],
  ['未知处理结论', r => { r.findings[0].resolution = 'pending'; }, /处理结论/],
  ['未获接受的范围外问题', r => { r.findings[0].resolution = 'out-of-scope'; }, /用户接受/],
  ['缺少修复证据', r => { delete r.findings[0].verification; }, /验证依据/],
  ['遗漏正文', r => { r.findings[0].sources.shift(); }, /逐条复核/],
  ['非本 PR 来源', r => { r.findings[0].sources.push('foreign'); }, /来源/],
  ['最新 head 仍有问题', (_, d) => { d.reviewHead = d.head; }, /不适用/],
  ['工单关联不符', (_, d) => { d.references = [48, 49]; }, /意外/],
  ['合并前审查内容变化', (_, d) => { d.onRecheck = { reviews: [{ ...reviewBody, body: 'changed' }] }; }, /审查依据变化/],
]) test(`审查例外不能放行：${fault}`, t => {
  const f = exceptionFixture(t, 1);
  change(f.record, f.data);
  const result = f.runException(['--apply']);
  assert.equal(result.code, 1, result.stdout);
  assert.match(result.report.errors[0], reason);
  assert.deepEqual(mutations(result.calls), []);
  assert.ok(existsSync(f.task));
  assert.equal(f.git(f.origin, 'rev-parse', 'refs/heads/codex/test'), f.head);
});

test('例外合并与清理分开授权，回执绑定实际合并提交，重查当前审查状态', t => {
  const f = exceptionFixture(t, 1);
  const merged = f.runException(['--apply', '--merge', '--subject', 'test: 仅合并'], { actions: false });
  assert.equal(merged.code, 0, merged.stdout);
  assert.ok(existsSync(f.task));
  const receipt = join(merged.output, 'report.json');
  const retry = () => f.run(['--apply', '--review-exception', receipt]);
  f.data.merge = f.data.base;
  assert.match(retry().report.errors[0], /合并提交/);
  f.data.merge = merged.remote.merge;
  const comment = f.data.threads[0].comments[0], original = comment.body;
  comment.body = 'new issue';
  assert.match(retry().report.errors[0], /审查依据变化/);
  f.data.threads[0].comments[0].body = original;
  f.data.threads.push({ id: 'late', isResolved: false, isOutdated: false });
  assert.match(retry().report.errors[0], /threads/);
  assert.ok(existsSync(f.task));
  f.data.threads.pop();
  const result = retry();
  assert.equal(result.code, 0, result.stdout);
  assert.ok(!mutations(result.calls).some(args => args[1] === 'merge'));
  assert.equal(existsSync(f.task), false);
});

test('例外合并回复丢失，核实实际合并提交后恢复，不重复合并', t => {
  const f = exceptionFixture(t);
  f.data.lostMergeResponse = true;
  const lost = f.runException(['--apply']);
  assert.equal(lost.code, 1);
  assert.ok(lost.remote.merged);
  assert.match(f.runException(['--apply']).report.errors[0], /合并提交/);
  f.record.mergeCommit = lost.remote.merge;
  const result = f.runException(['--apply']);
  assert.equal(result.code, 0, result.stdout);
  assert.ok(!mutations(result.calls).some(args => args[1] === 'merge'));
});

test('禁止把私有例外记录误传为 PR 或工单正文', t => {
  const f = exceptionFixture(t);
  for (const args of [['--record', f.path], ['--issue-body', '48=' + f.path]]) {
    const result = f.runException(['--apply', ...args]);
    assert.match(result.report.errors[0], /禁止/);
    assert.deepEqual(mutations(result.calls), []);
  }
});

test('新审查覆盖最终 head 后按默认路径交付多个工单', t => {
  const f = exceptionFixture(t);
  f.data.references = [48, 49];
  const options = { issues: [48, 49] };
  f.data.reviewHead = f.head;
  assert.match(f.runException(['--apply'], options).report.errors[0], /移除 --review-exception/);
  const result = f.run(['--apply'], options);
  assert.equal(result.code, 0, result.stdout);
  assert.equal(result.report.review.decision, 'default');
  assert.deepEqual(result.report.issues.map(issue => issue.stateReason), ['COMPLETED', 'COMPLETED']);
  assert.deepEqual(result.remote.records.map(record => record.kind), ['pr comment', 'issue comment', 'issue comment']);
});

test('例外校验覆盖仅出现在审查正文的问题，范围外结论需接受并说明后续处置', t => {
  const f = exceptionFixture(t, 1);
  f.data.threads = [];
  f.record.findings = [];
  assert.match(f.runException().report.errors[0], /逐条复核/);
  f.record.findings.push({ sources: [reviewBody.url], reason: '不影响当前契约', resolution: 'out-of-scope',
    accepted: true, followUp: '另行跟踪' });
  const preview = f.runException();
  assert.equal(preview.code, 0, preview.stdout);
  assert.deepEqual(mutations(preview.calls), []);
});

import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { commitId, github, requireThat } from './github-delivery.mjs';
import { isCodexAuthor, readPullRequestCommits } from './spec-delivery.mjs';

const text = value => typeof value === 'string' && value.trim().length > 0;

export async function readException(path) {
  const raw = await readFile(path, 'utf8');
  let input;
  try { input = JSON.parse(raw); }
  catch { throw new Error('--review-exception 需要有效的 JSON'); }
  requireThat(input && typeof input === 'object' && !Array.isArray(input), '审查例外记录格式错误');
  if (input.reviewException) {
    const { after, reviewException } = input;
    requireThat(after?.pullRequest?.state === 'MERGED' && commitId(after.pullRequest.mergeCommit)
      && after.repository === reviewException.repository && after.pullRequest.number === reviewException.pr
      && after.pullRequest.headCommit === reviewException.head, '原执行报告未确认例外对应的合并结果');
    requireThat(input.evidence?.cloud?.length && input.review?.decision === 'exception', '原报告缺少例外审查证据');
    return { raw, record: { ...reviewException, mergeCommit: after.pullRequest.mergeCommit }, prior: input.evidence };
  }
  return { raw, record: input };
}

function reviewBasis(evidence) {
  return {
    summary: evidence.cloud[0],
    reviews: evidence.reviews.filter(isCodexAuthor),
    comments: evidence.threads.flatMap(thread => thread.comments.filter(isCodexAuthor)),
  };
}

function checkHistory(snapshot, rounds) {
  const { repository, pullRequest: pr } = snapshot;
  const commits = readPullRequestCommits(snapshot);
  const reviewed = rounds[1].commit;
  requireThat(rounds.every(r => r.commit !== pr.headCommit && commits.includes(r.commit)), 'Codex 审查提交不在当前 PR 较早的提交历史中');
  const comparison = github('api', `repos/${repository}/compare/${reviewed}...${pr.headCommit}?per_page=1`,
    '--jq', '{base:.base_commit.sha, ancestor:.merge_base_commit.sha, status}');
  requireThat(comparison?.status === 'ahead' && comparison.base === reviewed && comparison.ancestor === reviewed,
    '无法确认 Codex 审查提交是最终 head 的祖先');
}

// One finding may be described in both a review body and an inline comment.
// The agent checks the substance and any additional findings within each source.
function checkFindings(evidence, findings, unresolved) {
  requireThat(Array.isArray(findings), 'findings 应为数组');
  const inline = new Map();
  for (const thread of evidence.threads) {
    for (const comment of thread.comments.filter(isCodexAuthor)) inline.set(comment.url, thread.id);
  }
  const bodies = evidence.reviews.filter(review => isCodexAuthor(review) && text(review.body));
  const sources = new Set([...inline.keys(), ...bodies.map(item => item.url)]);
  const covered = new Set();
  for (const item of findings) {
    requireThat(Array.isArray(item?.sources) && item.sources.length && item.sources.every(url => sources.has(url))
      && text(item.reason), 'finding 缺少本 PR 的 Codex 来源或处理依据');
    const threads = new Set(item.sources.filter(url => inline.has(url)).map(url => inline.get(url)));
    requireThat(threads.size <= 1, '不同讨论线程的 findings 须逐条记录');
    requireThat(['fixed', 'obsolete', 'invalid', 'out-of-scope'].includes(item.resolution), 'finding 尚未解决或处理结论无效');
    if (['fixed', 'obsolete'].includes(item.resolution)) {
      requireThat(text(item.verification), 'finding 缺少修复验证依据');
    }
    if (item.resolution === 'out-of-scope') {
      requireThat(text(item.followUp) && item.accepted === true, '范围外 finding 缺少后续处置或用户接受记录');
    }
    for (const url of item.sources) covered.add(url);
  }
  if (unresolved) {
    requireThat(covered.size && covered.size === sources.size, 'Codex 摘要仍有未解决 findings，须逐条复核审查正文和行内评论');
  }
}

function checkException(record, snapshot, evidence) {
  const { repository, pullRequest: pr } = snapshot;
  const review = evidence.cloud[0];
  requireThat(record.repository === repository && record.pr === pr.number && record.head === pr.headCommit,
    '审查例外的仓库、PR 或最终 head 不符');
  requireThat(pr.state === 'MERGED' ? record.mergeCommit === pr.mergeCommit : record.mergeCommit == null,
    '审查例外的合并提交与当前 PR 不符，恢复前请核对实际合并回执');
  const rounds = record.rounds;
  requireThat(Array.isArray(rounds) && rounds.length === 2 && rounds.every(r => commitId(r?.commit) && text(r.evidence))
    && rounds[0].evidence.trim() !== rounds[1].evidence.trim(), '需要两轮独立的 Codex 审查证据');
  requireThat(rounds[1].commit === review.commit_sha, '审查例外未对应最新 Codex 审查提交');
  requireThat(text(record.changes) && text(record.verification) && text(record.risks) && record.authorized === true,
    '审查例外缺少后续修改、本地复核与验证依据、剩余风险或知情授权');
  checkFindings(evidence, record.findings, review.has_unresolved_findings);
  checkHistory(snapshot, rounds);
}

export function checkReview(report, snapshot, { record, prior } = {}) {
  const { cloud, reviews, threads } = report.evidence;
  const review = cloud[0], head = snapshot.pullRequest.headCommit;
  const status = report.review = {
    execution: review ? review.status ?? 'unknown' : 'missing',
    reviewedHead: review?.commit_sha ?? null, head,
    coverage: review?.status !== 'completed' ? 'unknown' : review.commit_sha === head ? 'current' : 'different',
    findings: review?.status !== 'completed' ? 'unknown' : review.has_unresolved_findings ? 'unresolved' : 'clear',
    decision: 'blocked',
  };
  requireThat(review, '缺少可核对的 Codex 审查摘要');
  requireThat(review.status === 'completed', `Codex 审查未完成：${status.execution}`);
  requireThat(threads.every(thread => thread.isResolved), '存在未解决的 review threads');
  requireThat(!reviews.some(item => item.state === 'CHANGES_REQUESTED' && !item.author?.login), '存在无法归属的请求修改 review');
  const latest = new Map();
  for (const item of [...reviews].sort((a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt)))) {
    if (item.author?.login && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(item.state)) latest.set(item.author.login, item.state);
  }
  requireThat(![...latest.values()].includes('CHANGES_REQUESTED'), '仍有请求修改的 review');
  if (status.coverage === 'current') {
    requireThat(!review.has_unresolved_findings, 'Codex 审查仍有未解决 findings，当前 head 不适用例外');
    requireThat(!record, 'Codex 已覆盖当前 head，请移除 --review-exception');
    status.decision = 'default';
    return;
  }
  requireThat(record, `Codex 审查覆盖 ${review.commit_sha}，未覆盖最终 head ${head}`
    + (review.has_unresolved_findings ? '，摘要仍有未解决 findings' : ''));
  checkException(record, snapshot, report.evidence);
  if (prior) requireThat(isDeepStrictEqual(reviewBasis(prior), reviewBasis(report.evidence)), '审查依据变化，请重新复核例外');
  status.coverage = 'ancestor';
  status.decision = 'exception';
  report.reviewException = record;
}

// Only publish verified identities and enumerated outcomes. Free text and evidence paths stay local.
export function reviewMarkdown(report) {
  const { review, reviewException: record } = report;
  const summary = `- Codex 审查：${review.execution}，覆盖 \`${review.reviewedHead}\`，摘要${review.findings === 'clear' ? '无' : '仍标记有'}未解决 findings\n`;
  if (!record) return summary + '- 云端审查覆盖最终 head，未使用例外。\n';
  const results = record.findings.map(item => item.resolution).join('、');
  return summary + `- 审查例外：两轮审查覆盖 \`${record.rounds[0].commit}\`、\`${review.reviewedHead}\`。最终 head 未经云端复审。\n`
    + `- 已记录后续修改的本地复核、验证依据、剩余风险和知情授权。${results ? '逐条复核结论：' + results + '。' : ''}详见本地 report.json。\n`;
}

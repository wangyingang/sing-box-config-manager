import { appendFileSync, copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runRulesCli } from './cli.js';
import { createActionsRulesContext, createGitHubRulesContext, type RulesContext } from './rules-context.js';
import { readSchedulePreflight } from './rules-status.js';
import { verifyExecution, validTarget, workflowArguments, type RuleWorkflowRequest } from './rule-execution-policy.js';
export type { RuleWorkflowRequest } from './rule-execution-policy.js';

type WorkflowReport = (text: string) => void;
type WorkflowRunner = (request: RuleWorkflowRequest, report: WorkflowReport, context?: RulesContext) => Promise<number>;
interface WorkflowResult {
  status: string;
  exitCode: number;
  error?: string;
  results?: { status: string; error?: string }[];
}

/** Actions adapts inputs only. All five operations use the CLI's application services and write gates. */
export async function runRuleWorkflow(request: RuleWorkflowRequest, report: WorkflowReport, context?: RulesContext): Promise<number> {
  try {
    validTarget(request.target);
    const args = workflowArguments(request);
    const execution = context ?? await createGitHubRulesContext();
    if (execution.targetBranch !== request.target) throw new Error('Workflow context and target disagree');
    return await runRulesCli(args, report, execution);
  } catch (error) {
    report(JSON.stringify({ operation: request.operation, target: request.target, status: 'failed', exitCode: 1,
      error: error instanceof Error ? error.message : String(error) }));
    return 1;
  }
}

function sharedStateException(row: { status?: string; error?: string }) {
  return row.status === 'superseded'
    || /RULE_(WRITE_|INTENT_|MAINTENANCE|STATE_|TARGET_|MIGRATION)|PUBLICATION_(PENDING|CONFLICT)/.test(row.error ?? '');
}

function uncertainSharedState(result: WorkflowResult) {
  if (result.status === 'disabled') return false;
  return result.status === 'pending' || Boolean(result.error)
    || result.results?.some(row => row.status === 'pending' || sharedStateException(row));
}

/** Trigger orchestration is internal; daily is deliberately not a sixth manager operation. */
export async function runRuleAutomation(request: { event: 'push' | 'schedule'; target: string }, report: WorkflowReport,
  context?: RulesContext, execute: WorkflowRunner = runRuleWorkflow): Promise<number> {
  validTarget(request.target);
  const execution = context ?? await createGitHubRulesContext();
  if (execution.targetBranch !== request.target) throw new Error('Workflow context and target disagree');
  async function operation(name: 'sync' | 'cleanup') {
    let result: WorkflowResult | undefined;
    const exitCode = await execute({ operation: name, target: request.target }, text => {
      report(text);
      result = JSON.parse(text) as WorkflowResult;
    }, execution);
    if (!result || result.exitCode !== exitCode) throw new Error(`Missing or inconsistent ${name} workflow result`);
    return result;
  }
  if (request.event === 'push') return (await operation('sync')).exitCode;
  if (request.event !== 'schedule') throw new Error('Only push and schedule are automatic rule triggers');

  // Default-off hosts can report the observed configuration without interpreting
  // or migrating old production state. The services still enforce both gates.
  if (!execution.allowWrites && !(execution.allowCleanupWrites ?? execution.allowWrites)) {
    const sync = await operation('sync');
    const cleanup = await operation('cleanup');
    return sync.exitCode || cleanup.exitCode ? 1 : 0;
  }
  const observed = await readSchedulePreflight({ context: execution });
  const blocked = !observed.observedHeads || Boolean(observed.error)
    || observed.results.some(row => sharedStateException({ error: row.lastFailure }));
  // A registration only routes the run to sync. Sync verifies intent, receipts and CAS before writing.
  const recoverDelivery = !blocked && observed.status === 'pending' && observed.results.some(row => row.pendingOperation);
  report(JSON.stringify({ ...observed, ...(recoverDelivery && observed.maintenance !== 'maintenance' && { continueWith: 'sync' }) }));
  if (observed.maintenance === 'maintenance') {
    const resumed = await operation('cleanup');
    // A disabled cleanup is not evidence that maintenance was completed.
    if (resumed.exitCode !== 0 || resumed.status !== 'success') return 1;
  } else if (blocked || (observed.status === 'pending' && !recoverDelivery)) {
    return 1;
  }
  const sync = await operation('sync');
  if (recoverDelivery && sync.status === 'disabled') return 1;
  // An ordinary per-rule source failure does not block a safe cleanup. A shared
  // conflict or unknown result must be resolved before another write is attempted.
  if (uncertainSharedState(sync)) return 1;
  const cleanup = await operation('cleanup');
  return sync.exitCode || cleanup.exitCode ? 1 : 0;
}

/** Mask credentials before serialization, including common URL and HTTP Basic encodings. */
export function workflowRedactor(...credentials: (string | undefined)[]) {
  const masks = new Set<string>();
  for (const token of credentials) {
    if (!token) continue;
    masks.add(token);
    masks.add(encodeURIComponent(token));
    masks.add(JSON.stringify(token).slice(1, -1));
    for (const value of [token, 'x-access-token:' + token, token + ':']) {
      masks.add(Buffer.from(value).toString('base64'));
      masks.add(Buffer.from(value).toString('base64url'));
    }
  }
  const ordered = [...masks].sort((a, b) => b.length - a.length);
  return (text: string) => ordered.reduce((value, token) => value.replaceAll(token, '[redacted]'), text)
    .replace(/(authorization:\s*(?:bearer|basic|token)\s+)[^\s"']+/gi, '$1[redacted]');
}

async function main() {
  const env = process.env;
  const summary = env.GITHUB_STEP_SUMMARY;
  if (!summary) throw new Error('Missing GITHUB_STEP_SUMMARY');
  const redact = workflowRedactor(env.GH_TOKEN, env.GITHUB_TOKEN);
  const results: unknown[] = [];
  const report = (value: string) => {
    const safe = JSON.stringify(JSON.parse(value), (_, item) => typeof item === 'string' ? redact(item) : item);
    results.push(JSON.parse(safe));
    appendFileSync(summary, `\`\`\`json\n${safe.replaceAll('\`', '\\u0060')}\n\`\`\`\n`);
  };
  const event = env.GITHUB_EVENT_NAME;
  const target = env.RULE_TARGET;
  let exitCode = 1;
  try {
    const { mode, request } = verifyExecution(env);
    const context = await createActionsRulesContext(mode);
    if (event === 'push' || event === 'schedule') {
      exitCode = await runRuleAutomation({ event, target: request.target }, report, context);
    } else {
      exitCode = await runRuleWorkflow(request, report, context);
    }
  } catch (error) {
    report(JSON.stringify({ status: 'failed', exitCode: 1, error: error instanceof Error ? error.message : String(error) }));
  } finally {
    appendFileSync(summary, `\nOverall result: ${exitCode === 0 ? 'success (see each operation for disabled/unchanged)' : 'failed; completed changes remain in effect'}\n`);
    if (env.RULE_RESULT_PATH) writeFileSync(env.RULE_RESULT_PATH, JSON.stringify({ event, target, exitCode, results }, null, 2) + '\n');
    if (env.RUNNER_TEMP) copyFileSync(summary, join(env.RUNNER_TEMP, 'rule-maintenance-summary.md'));
    process.exitCode = exitCode;
  }
}
if (import.meta.main) await main();

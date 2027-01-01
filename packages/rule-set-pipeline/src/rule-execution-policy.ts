// Runs directly under Node 24 before pnpm install. Keep this module dependency-free.
import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface RuleWorkflowRequest {
  target: string;
  operation: string;
  id?: string;
  version?: string;
  dryRun?: boolean;
}

export function validTarget(target: string) {
  if (target !== 'main' && (!/^acceptance-[a-zA-Z0-9._-]+$/.test(target)
    || target.includes('..') || target.endsWith('.') || target.endsWith('.lock'))) throw new Error('Invalid workflow target');
}

export function workflowArguments(request: RuleWorkflowRequest) {
  const { operation, id, version, dryRun } = request;
  const hasId = id !== undefined && id !== '';
  const hasVersion = version !== undefined && version !== '';
  const valid = operation === 'status' ? !hasVersion && !dryRun
    : operation === 'sync' || operation === 'cleanup' ? !hasId && !hasVersion
    : operation === 'pin' ? hasId && hasVersion
    : operation === 'resume' ? hasId && !hasVersion : false;
  if (!valid || (id && !/^[a-z][a-z0-9-]*$/.test(id)) || version?.startsWith('-') || /[\s\x00-\x1f\x7f]/.test(version ?? '')) {
    throw new Error('Use status [id], sync, pin <id> <version>, resume <id>, or cleanup; unrelated inputs are not accepted');
  }
  return [operation, ...hasId ? [id!] : [], ...hasVersion ? [version!] : [], ...dryRun ? ['--dry-run'] : [], '--json'];
}

type Mode = 'read_only' | 'production' | 'acceptance';

export function executionPlan(env: NodeJS.ProcessEnv) {
  const { GITHUB_EVENT_NAME: event, GITHUB_REF: ref } = env;
  if (!ref?.startsWith('refs/heads/') || !['workflow_dispatch', 'push', 'schedule'].includes(event ?? '')) {
    throw new Error('Expected a rule operation on a branch');
  }
  const target = event === 'push' ? ref.slice('refs/heads/'.length)
    : event === 'schedule' ? 'main' : env.RULE_INPUT_TARGET ?? '';
  validTarget(target);
  if (target === 'main' && ref !== 'refs/heads/main') throw new Error('Production requires the main branch');
  const manual = event === 'workflow_dispatch';
  if (manual && env.RULE_DRY_RUN !== 'true' && env.RULE_DRY_RUN !== 'false') throw new Error('Invalid dry_run');
  const dryRun = manual && env.RULE_DRY_RUN === 'true';
  const operation = manual ? env.RULE_OPERATION ?? '' : 'sync';
  const request = { target, operation, id: env.RULE_ID, version: env.RULE_VERSION, dryRun };
  workflowArguments(request);
  const update = env.RULE_UPDATE_ENABLED === 'true';
  const cleanup = env.RULE_CLEANUP_ENABLED === 'true';
  const enabled = event === 'schedule' ? update || cleanup : operation === 'cleanup' ? cleanup : update;
  const choose = (mode: Mode, reason: string) => ({ request, mode, reason, needsNative: dryRun || mode !== 'read_only' });
  if (operation === 'status') return choose('read_only', 'status');
  if (dryRun) return choose('read_only', 'dry-run');
  if (target !== 'main') return choose('acceptance', 'isolated-write');
  const gate = event === 'schedule' ? 'schedule' : operation === 'cleanup' ? 'cleanup' : 'update';
  return choose(enabled ? 'production' : 'read_only', gate + (enabled ? '-enabled' : '-disabled'));
}

export function verifyExecution(env: NodeJS.ProcessEnv) {
  const plan = executionPlan(env);
  if (plan.mode !== env.GITHUB_JOB || plan.request.target !== env.RULE_TARGET
    || env.RULE_CONFIG_BRANCH !== env.RULE_TARGET || String(plan.needsNative) !== env.RULE_NEEDS_NATIVE) {
    throw new Error('Execution job, target or configuration disagrees with the event and write gates');
  }
  return plan;
}

if (import.meta.main) {
  const env = process.env;
  if (env.GITHUB_JOB === 'plan') {
    const { mode, request, needsNative } = executionPlan(env);
    appendFileSync(env.GITHUB_OUTPUT!, `mode=${mode}\ntarget=${request.target}\nneeds_native=${needsNative}\n`);
  } else {
    const { mode, reason } = verifyExecution(env);
    const checkoutCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    writeFileSync(join(env.RUNNER_TEMP!, 'rule-execution.json'), JSON.stringify({
      runId: env.GITHUB_RUN_ID, runAttempt: env.GITHUB_RUN_ATTEMPT,
      eventSha: env.GITHUB_SHA, workflowSha: env.GITHUB_WORKFLOW_SHA, checkoutCommit,
      executionMode: mode, selectionReason: reason,
    }, null, 2) + '\n');
  }
}

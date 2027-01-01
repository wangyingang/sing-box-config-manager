import { access, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { parseBuildConfiguration } from './configuration.js';
import { ARTIFACT_REPOSITORY, ghJson } from './publication.js';
import { githubRulesRepository, type RulesRepository } from './rules-repository.js';
import { sha256 } from './release.js';
import { githubBaselineTransport, type BaselineTransport } from './maintenance-baseline-transport.js';
import { gitMaintenanceRefs, type MaintenanceRefTransport } from './maintenance-refs.js';
import { createOperationEvidenceVerifier } from './evidence-download.js';
import { cacheImmutableGitReads } from './immutable-github.js';
import { createStableDeliveryReader } from './stable-deliveries.js';
import { createOperationNativeBuilder } from './native.js';
import { reportRulesProgress, type RulesProgress } from './rules-progress.js';

const SOURCE_REPOSITORY = 'wangyingang/sing-box-config-manager';
const CONFIGURATION_PATH = 'packages/rule-set-pipeline/config/rulesets.yml';
export interface ConfigurationSnapshot { revision: string; content: string; origin: string }
export interface RulesContext {
  /** A trusted host reads the current pushed definition, not a user-supplied commit. */
  readConfiguration(): Promise<ConfigurationSnapshot>;
  repository: RulesRepository;
  targetBranch: string;
  allowWrites: boolean;
  /** History maintenance has an independent environment gate. */
  allowCleanupWrites?: boolean;
  binary?: string;
  fetch?: typeof fetch;
  token?: string;
  now?: () => Date;
  /** Trusted maintenance transports; never inferred from a custom/test repository. */
  cleanup?: { baseline: BaselineTransport; refs: MaintenanceRefTransport };
}
export interface RulesRequest {
  context?: RulesContext; dryRun?: boolean; draft?: string;
  onProgress?: (event: RulesProgress) => void;
}

export async function readCurrentRulesConfiguration(request: typeof ghJson = ghJson, branch = 'main'): Promise<ConfigurationSnapshot> {
  if (branch !== 'main' && !/^acceptance-[a-zA-Z0-9._-]+$/.test(branch)) throw new Error('Invalid official configuration branch');
  // A short commit selector can resolve a tag after the configuration branch is deleted.
  const head = await request(['api', `repos/${SOURCE_REPOSITORY}/git/ref/heads/${branch}`]);
  const commit = head?.object;
  if (head?.ref !== `refs/heads/${branch}` || !/^[a-f0-9]{40}$/.test(commit?.sha)) {
    throw new Error('Cannot establish current official configuration revision');
  }
  const file = await request(['api', `repos/${SOURCE_REPOSITORY}/contents/${CONFIGURATION_PATH}?ref=${commit.sha}`]);
  if (file?.encoding !== 'base64' || typeof file.content !== 'string') throw new Error('Official configuration is unavailable');
  return { revision: commit.sha, content: Buffer.from(file.content, 'base64').toString('utf8'), origin: `${SOURCE_REPOSITORY}@${branch}` };
}

async function installedBinary() {
  if (process.env.SING_BOX_BINARY) {
    if (!isAbsolute(process.env.SING_BOX_BINARY)) throw new Error('SING_BOX_BINARY must be an absolute path');
    return process.env.SING_BOX_BINARY;
  }
  const candidates: string[] = [];
  const versions = join(homedir(), '.sbvm', 'versions', 'v1.14.4');
  try {
    for (const directory of await readdir(versions)) candidates.push(join(versions, directory, 'sing-box'));
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  candidates.push(...(process.env.PATH ?? '').split(delimiter).filter(Boolean).map(directory => join(directory, 'sing-box')));
  for (const path of candidates) {
    try { await access(path); return path; } catch { /* Try another configured location. */ }
  }
}

interface ActionsCredentials { readToken: string; writeToken?: string }

/** The two approved transports use plain GET or an explicit JSON POST/PATCH only. */
function artifactRequest({ readToken, writeToken }: ActionsCredentials): typeof ghJson {
  return async (args, input) => {
    const root = `repos/${ARTIFACT_REPOSITORY}`;
    if (args[0] !== 'api' || !(args[1] === root || args[1]?.startsWith(root + '/'))) {
      throw new Error('Unexpected artifact API destination');
    }
    if (args.length === 2 && input === undefined) return ghJson(args, undefined, readToken);
    if (!writeToken || args.length !== 6 || args[2] !== '--method' || !['POST', 'PATCH'].includes(args[3])
      || args[4] !== '--input' || args[5] !== '-' || input === undefined) throw new Error('Unauthorized artifact mutation');
    return ghJson(args, input, writeToken);
  };
}

export async function createActionsRulesContext(mode: 'read_only' | 'production' | 'acceptance'): Promise<RulesContext> {
  const { RULE_TARGET: target, RULE_CONFIG_BRANCH: branch, GITHUB_TOKEN: readToken, GH_TOKEN: writeToken } = process.env;
  if (!target || target !== branch || !['read_only', 'production', 'acceptance'].includes(mode)
    || (mode === 'production' && target !== 'main') || (mode === 'acceptance' && target === 'main')) {
    throw new Error('Actions execution mode does not match the target and configuration');
  }
  if (!readToken?.trim()) throw new Error('GITHUB_TOKEN is required for Actions reads');
  if (mode === 'read_only') {
    if (writeToken !== undefined) throw new Error('Read-only Actions cannot receive GH_TOKEN');
    return githubContext({ readToken });
  }
  if (!writeToken?.trim() || writeToken === readToken) {
    throw new Error(`${mode === 'production' ? 'RULE_ARTIFACT_TOKEN' : 'RULE_ACCEPTANCE_TOKEN'} is required for Actions writes`);
  }
  return githubContext({ readToken, writeToken });
}

/** The local CLI keeps its existing gh login and default configuration branch. */
export function createGitHubRulesContext(): Promise<RulesContext> {
  return githubContext();
}

async function githubContext(actions?: ActionsCredentials): Promise<RulesContext> {
  const targetBranch = process.env.RULE_TARGET ?? 'main';
  if (targetBranch !== 'main' && !/^acceptance-[a-zA-Z0-9._-]+$/.test(targetBranch)) throw new Error('Invalid isolated target');
  const configurationBranch = process.env.RULE_CONFIG_BRANCH ?? 'main';
  if (configurationBranch !== 'main' && (targetBranch === 'main' || configurationBranch !== targetBranch)) {
    throw new Error('Isolated configuration must match its acceptance target; it cannot authorize production');
  }
  const request = actions ? artifactRequest(actions) : ghJson;
  const repository = githubRulesRepository(targetBranch, request);
  const baseline = githubBaselineTransport(request);
  const refs = gitMaintenanceRefs(undefined, actions && { targetBranch, writeToken: actions.writeToken });
  const readOnly = actions && !actions.writeToken;
  if (readOnly) {
    const denied = async (): Promise<never> => { throw new Error('Read-only Actions cannot write artifacts'); };
    repository.commit = denied;
    baseline.stage = denied;
  }
  const sourceToken = actions?.readToken ?? process.env.GITHUB_TOKEN;
  const readSource = cacheImmutableGitReads((args, input) => ghJson(args, input, sourceToken));
  return { targetBranch, repository, readConfiguration: () => readCurrentRulesConfiguration(readSource, configurationBranch),
    cleanup: { baseline, refs },
    allowWrites: !readOnly && (targetBranch !== 'main' || process.env.RULE_UPDATE_ENABLED === 'true'),
    allowCleanupWrites: !readOnly && (targetBranch !== 'main' || process.env.RULE_CLEANUP_ENABLED === 'true'),
    binary: await installedBinary(), token: sourceToken ?? process.env.GH_TOKEN };
}

export async function loadRulesRequest(request: RulesRequest, writeKind: 'update' | 'cleanup' = 'update') {
  reportRulesProgress(request.onProgress, 'configuration');
  const context = request.context ?? await createGitHubRulesContext();
  if (request.draft !== undefined && !request.dryRun) throw new Error('Draft configuration is only allowed with --dry-run');
  const observed = request.draft === undefined ? await context.readConfiguration()
    : { content: request.draft, revision: `draft:${sha256(request.draft)}`, origin: 'local-draft' };
  if (!observed.revision || !observed.origin) throw new Error('Configuration must identify its revision and origin');
  const configuration = parseBuildConfiguration(observed.content);
  if (context.targetBranch !== 'main' && !/^acceptance-[a-zA-Z0-9._-]+$/.test(context.targetBranch)) throw new Error('Invalid isolated target');
  if (context.targetBranch === 'main' && configuration.target.branch !== 'main') throw new Error('Draft/test target cannot authorize production writes');
  if (context.repository.branch !== (context.targetBranch === 'main' ? 'candidates' : context.targetBranch)) throw new Error('Rules context repository does not match its target');
  configuration.target.branch = context.targetBranch;
  const allowWrites = writeKind === 'cleanup' ? context.allowCleanupWrites ?? context.allowWrites : context.allowWrites;
  const readbackRequests: string[] = [];
  const downloadEvidence = (url: string) => {
    readbackRequests.push(url);
    return context.repository.download(url);
  };
  return { context, observed, configuration, readbackRequests, downloadEvidence, dryRun: Boolean(request.dryRun), allowWrites, writeKind,
    nativeBuild: createOperationNativeBuilder(), branchHeads: new Map<string, Promise<string>>(),
    readStableDeliveries: createStableDeliveryReader(),
    verifyEvidence: createOperationEvidenceVerifier(downloadEvidence),
    progress: (stage: RulesProgress['stage'], id?: string) => reportRulesProgress(request.onProgress, stage, id) };
}
export type LoadedRules = Awaited<ReturnType<typeof loadRulesRequest>>;

export async function guardRulesConfiguration(loaded: LoadedRules) {
  const allowed = loaded.writeKind === 'cleanup'
    ? loaded.context.allowCleanupWrites ?? loaded.context.allowWrites : loaded.context.allowWrites;
  if (!allowed) throw new Error('RULE_WRITES_DISABLED: configuration has not been applied');
  const current = await loaded.context.readConfiguration();
  if (current.revision !== loaded.observed.revision || current.content !== loaded.observed.content) {
    throw new Error('RULE_INTENT_SUPERSEDED: official configuration changed; run sync again');
  }
}

export function rulesBinary(context: RulesContext) {
  if (!context.binary) throw new Error('Install sing-box 1.14.4 or configure SING_BOX_BINARY once for this environment');
  return context.binary;
}

import { execFile } from 'node:child_process';
import { githubEnvironment } from './process-environment.js';
import { githubPublicationRepository, type PublicationRepository } from './publication-repository.js';

export const ARTIFACT_REPOSITORY = 'wangyingang/sing-box-rule-artifacts';
export const PUBLICATION_BRANCH = 'candidates';
export interface PublicationTransport {
  repository?: PublicationRepository;
  commit(files: Record<string, Buffer>, message: string): Promise<string>;
  download(url: string): Promise<Buffer>;
}

export class GitHubHttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

/** Only the local CLI may omit the identity to use the existing gh login. */
export function ghJson(args: string[], input?: unknown, token?: string): Promise<any> {
  // Identify the failing API without recording credentials, bodies or query values.
  const methodIndex = args.indexOf('--method');
  const method = methodIndex >= 0 ? args[methodIndex + 1] : input === undefined ? 'GET' : 'POST';
  const path = args[0] === 'api' ? args[1]?.split(/[?#]/, 1)[0] : undefined;
  const request = path && /^repos\/[A-Za-z0-9._/-]+$/.test(path) && /^[A-Z]+$/.test(method ?? '')
    ? `${method} ${path}: ` : '';
  return new Promise((resolve, reject) => {
    const child = execFile('gh', args, { timeout: 120_000, maxBuffer: 16 * 1024 * 1024,
      env: token === undefined ? process.env : githubEnvironment(token) }, (error, stdout, stderr) => {
      if (error) {
        const status = /^gh: .* \(HTTP (\d{3})\)$/m.exec(stderr)?.[1];
        // An authenticated child can echo headers, inputs or a query in stderr.
        const detail = token === undefined ? stderr.trim() || error.message
          : status ? `HTTP ${status}` : error.killed ? 'timed out' : `exit ${error.code ?? 'unknown'}`;
        const message = `gh failed: ${request}${detail}`;
        reject(status && !error.killed ? new GitHubHttpError(Number(status), message) : new Error(message));
      } else { try { resolve(stdout.trim() ? JSON.parse(stdout) : null); } catch { reject(new Error(`gh failed: ${request}invalid JSON response`)); } }
    });
    if (input !== undefined) child.stdin!.end(JSON.stringify(input));
  });
}
export function immutableUrl(commit: string, path: string): string {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Publication did not return a full commit');
  return `https://raw.githubusercontent.com/${ARTIFACT_REPOSITORY}/${commit}/${path}`;
}

export function githubPublication(request: typeof ghJson = ghJson, branch = PUBLICATION_BRANCH): PublicationTransport {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(branch)) throw new Error('Invalid publication branch');
  const api = (path: string, input?: unknown) => request(['api', `repos/${ARTIFACT_REPOSITORY}${path ? `/${path}` : ''}`,
    ...(input === undefined ? [] : ['--method', 'POST', '--input', '-'])], input);
  return {
    repository: githubPublicationRepository(branch, request),
    async commit(files, message) {
      const repository = await api('');
      if (repository.private) throw new Error('Artifact repository must be public');
      const refs = await api(`git/matching-refs/heads/${branch}`);
      let head = refs.find((ref: { ref: string }) => ref.ref === `refs/heads/${branch}`)?.object.sha;
      if (!head) {
        const main = await api(`git/ref/heads/${repository.default_branch}`);
        // A concurrent creator causes a safe retry rather than an overwrite.
        const ref = await api('git/refs', { ref: `refs/heads/${branch}`, sha: main.object.sha });
        head = ref.object.sha;
      }
      const parent = await api(`git/commits/${head}`);
      const existing = await api(`git/trees/${parent.tree.sha}?recursive=1`);
      if (existing.truncated) throw new Error('Cannot prove candidate paths are new: truncated tree');
      const paths = new Set(existing.tree.map((entry: { path: string }) => entry.path));
      // Legacy isolated fixtures may append to an unmanaged branch. Once a
      // branch is initialized, every candidate write must carry its journal.
      if (paths.has('pipeline/state.json') || paths.has('pipeline/identity.json')) {
        throw new Error('Unregistered candidate write: use the remote update/rebuild session');
      }
      const tree = [];
      for (const [path, content] of Object.entries(files)) {
        // This transport can only append unique candidate paths, never stable files.
        if (!/^candidates\/[a-f0-9-]+\/[a-z0-9._-]+$/.test(path)) throw new Error('Invalid candidate path');
        if (paths.has(path)) throw new Error('Refusing to overwrite a historical candidate file');
        const blob = await api('git/blobs', { content: content.toString('base64'), encoding: 'base64' });
        tree.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
      }
      const createdTree = await api('git/trees', { base_tree: parent.tree.sha, tree });
      const commit = await api('git/commits', { message, tree: createdTree.sha, parents: [head] });
      // GitHub rejects a non-fast-forward update if another publisher moved head.
      await request(['api', `repos/${ARTIFACT_REPOSITORY}/git/refs/heads/${branch}`,
        '--method', 'PATCH', '--input', '-'], { sha: commit.sha, force: false });
      return commit.sha;
    },
    async download(url) {
      if (!url.startsWith(`https://raw.githubusercontent.com/${ARTIFACT_REPOSITORY}/`)) throw new Error('Unexpected readback URL');
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000), cache: 'no-store' });
      if (!response.ok) throw new Error(`Readback HTTP ${response.status}: ${url}`);
      return Buffer.from(await response.arrayBuffer());
    },
  };
}

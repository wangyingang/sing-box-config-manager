/** Child processes never need the runner's command files or inherited credentials. */
export function toolEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'TZ', 'SystemRoot', 'USERPROFILE']) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

/** Used for explicit github.com identities, including the helper used by git push. */
export function githubEnvironment(token: string): NodeJS.ProcessEnv {
  if (!token.trim()) throw new Error('Missing explicit GitHub credential');
  return { ...toolEnvironment(), GH_HOST: 'github.com', GH_TOKEN: token, GH_PROMPT_DISABLED: '1' };
}

import {
  EnvHttpProxyAgent,
  getGlobalDispatcher,
  setGlobalDispatcher,
} from 'undici';

const PROXY_ENV_VARS = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'http_proxy',
  'https_proxy',
] as const;

function hasProxyEnv(): boolean {
  return PROXY_ENV_VARS.some((name) => {
    const value = process.env[name];
    return value !== undefined && value !== '';
  });
}

/**
 * Node's global `fetch` does not read HTTP_PROXY/HTTPS_PROXY by default.
 * Install undici's env-aware dispatcher so server-side outbound requests honor
 * standard proxy variables (including NO_PROXY via EnvHttpProxyAgent).
 */
export function setupFetchProxy(): void {
  if (!hasProxyEnv()) {
    return;
  }

  const current = getGlobalDispatcher();
  if (current instanceof EnvHttpProxyAgent) {
    return;
  }

  setGlobalDispatcher(new EnvHttpProxyAgent());
}
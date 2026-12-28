import assert from 'node:assert';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { Agent, EnvHttpProxyAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';

import { setupFetchProxy } from './setupFetchProxy.ts';

const PROXY_ENV_KEYS = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'http_proxy',
  'https_proxy',
  'NO_PROXY',
  'no_proxy',
] as const;

describe('setupFetchProxy', () => {
  const savedEnv: Record<string, string | undefined> = {};
  let savedDispatcher: ReturnType<typeof getGlobalDispatcher>;

  beforeEach(() => {
    savedDispatcher = getGlobalDispatcher();
    for (const key of PROXY_ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    setGlobalDispatcher(new Agent());
  });

  afterEach(() => {
    for (const key of PROXY_ENV_KEYS) {
      const value = savedEnv[key];
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    setGlobalDispatcher(savedDispatcher);
  });

  test('does not change the dispatcher when no proxy env vars are set', () => {
    setupFetchProxy();
    assert.ok(!(getGlobalDispatcher() instanceof EnvHttpProxyAgent));
  });

  test('sets EnvHttpProxyAgent when HTTP_PROXY is set', () => {
    process.env.HTTP_PROXY = 'http://127.0.0.1:9000';
    setupFetchProxy();
    assert.ok(
      getGlobalDispatcher() instanceof EnvHttpProxyAgent,
      'expected global fetch dispatcher to use EnvHttpProxyAgent when HTTP_PROXY is set',
    );
  });

  test('sets EnvHttpProxyAgent when HTTPS_PROXY is set', () => {
    process.env.HTTPS_PROXY = 'http://127.0.0.1:9000';
    setupFetchProxy();
    assert.ok(
      getGlobalDispatcher() instanceof EnvHttpProxyAgent,
      'expected global fetch dispatcher to use EnvHttpProxyAgent when HTTPS_PROXY is set',
    );
  });

  test('honors lowercase http_proxy', () => {
    process.env.http_proxy = 'http://127.0.0.1:9000';
    setupFetchProxy();
    assert.ok(getGlobalDispatcher() instanceof EnvHttpProxyAgent);
  });
});
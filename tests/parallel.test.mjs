import assert from 'node:assert/strict';
import test from 'node:test';
import { searchParallel } from '../src/lib/parallel.ts';

const version = '2025-06-18';
const url = 'https://example.org/';

for (const scenario of ['JSON', 'SSE', 'HTTP error', 'timeout']) {
  test(`Parallel search: ${scenario}`, async (t) => {
    const session = scenario !== 'JSON';
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_, init) => {
      const { method, id, params } = init.body ? JSON.parse(init.body) : init;
      requests.push({
        method,
        params,
        headers: new Headers(init.headers),
        signal: init.signal,
      });
      const rpc = { jsonrpc: '2.0', id };
      if (method === 'initialize') {
        return Response.json(
          { ...rpc, result: { protocolVersion: version } },
          { headers: session ? { 'Mcp-Session-Id': 'test' } : {} },
        );
      }
      if (method === 'notifications/initialized')
        return new Response(null, { status: 202 });
      if (method === 'DELETE') throw new Error('Cleanup failed');
      if (scenario === 'HTTP error') return new Response(null, { status: 503 });
      if (scenario === 'timeout') {
        return new Promise((_, reject) => {
          init.signal.onabort = () => reject(init.signal.reason);
        });
      }

      const messages = [
        { ...rpc, method: 'ping' },
        { ...rpc, result: { structuredContent: { results: [{ url }] } } },
      ];
      if (scenario === 'JSON') return Response.json(messages);
      const events = messages.map((m) => `data: ${JSON.stringify(m)}\n\n`);
      return new Response(events.join(''), {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const query = 'how do solar eclipses happen?';
    const search = searchParallel(query, { timeoutMs: 100 });
    if (scenario === 'HTTP error') await assert.rejects(search, /503/);
    else if (scenario === 'timeout') await assert.rejects(search, /timed out/);
    else assert.equal((await search).results[0].url, url);

    const expected = ['initialize', 'notifications/initialized', 'tools/call'];
    if (session) expected.push('DELETE');
    assert.deepEqual(
      requests.map((r) => r.method),
      expected,
    );
    assert.deepEqual(requests[2].params, {
      name: 'web_search',
      arguments: {
        objective: `Find relevant web pages about: ${query}`,
        search_queries: [query],
      },
    });
    for (const { headers } of requests.slice(1)) {
      assert.equal(headers.get('MCP-Protocol-Version'), version);
      assert.equal(headers.get('Mcp-Session-Id'), session ? 'test' : null);
    }
    if (session) {
      assert.ok(requests.at(-1).signal);
      assert.notEqual(requests.at(-1).signal, requests[0].signal);
    }
  });
}

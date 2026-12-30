import pkg from '../../package.json' with { type: 'json' };

const PARALLEL_MCP_URL = 'https://mcp.parallel.ai/mcp';
const MCP_PROTOCOL_VERSION = '2025-03-26';
const USER_AGENT = `Vane/${pkg.version} (+https://github.com/ItzCrazyKns/Vane)`;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_RESULTS = 10;
const MAX_CONTENT_CHARS = 2000;

export interface ParallelSearchOptions {
  timeoutMs?: number;
  endpoint?: string;
}

export interface ParallelSearchResult {
  title: string;
  url: string;
  content?: string;
}

type JsonRpcMessage = {
  jsonrpc: '2.0';
  id?: number | string | null;
  result?: any;
  error?: { code: number; message: string };
};

/**
 * Reads a Streamable HTTP MCP response (either a single JSON body or an SSE
 * stream) and returns the JSON-RPC message whose id matches `id`. The stream
 * is cancelled as soon as the matching message arrives so the connection is
 * not held open.
 */
const readRpcResponse = async (
  res: Response,
  id: number,
): Promise<JsonRpcMessage> => {
  const contentType = res.headers.get('content-type') || '';

  const isSSE = contentType.includes('text/event-stream');
  const findResponse = (body: JsonRpcMessage | JsonRpcMessage[]) =>
    (Array.isArray(body) ? body : [body]).find(
      (m) =>
        m?.jsonrpc === '2.0' &&
        m.id === id &&
        !('method' in m) &&
        Object.hasOwn(m, 'result') !== Object.hasOwn(m, 'error'),
    );

  if (!res.body) throw new Error('Parallel MCP returned an empty stream');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let bytes = 0;

  const parseEvent = (event: string): JsonRpcMessage | undefined => {
    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');

    if (!data) return;

    try {
      return findResponse(JSON.parse(data));
    } catch {
      /* ignore non-JSON events such as keep-alives */
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (value) {
        bytes += value.byteLength;
        if (bytes > MAX_RESPONSE_BYTES)
          throw new Error('Parallel MCP response too large');
        buffer += decoder.decode(value, { stream: true });
      }
      if (done) buffer += decoder.decode();

      if (!isSSE) {
        if (!done) continue;
        const match = findResponse(JSON.parse(buffer));
        if (!match) throw new Error('Parallel MCP response had no matching id');
        return match;
      }

      let boundary = buffer.search(/\r?\n\r?\n/);
      while (boundary !== -1) {
        const event = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary).replace(/^\r?\n\r?\n/, '');
        const msg = parseEvent(event);
        if (msg) return msg;
        boundary = buffer.search(/\r?\n\r?\n/);
      }

      if (done) {
        const msg = parseEvent(buffer);
        if (msg) return msg;
        throw new Error('Parallel MCP stream ended without a response');
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
};

const postRpc = async (
  endpoint: string,
  body: { jsonrpc: '2.0'; method: string; id?: number; params?: object },
  signal: AbortSignal,
  headers: Record<string, string>,
) => {
  const res = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    headers,
    body: JSON.stringify(body),
    signal,
  });

  if (body.method === 'initialize') {
    const sessionId = res.headers.get('Mcp-Session-Id');
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
  }

  if (!res.ok) {
    res.body?.cancel().catch(() => {});
    const retry = res.status === 429 && res.headers.get('Retry-After');
    throw new Error(
      `Parallel MCP error: ${res.status} ${res.statusText}${retry ? ` (Retry-After: ${retry})` : ''}`,
    );
  }

  return res;
};

const parseToolResult = (result: any) => {
  if (result?.isError) {
    const message = result.content?.find((c: any) => c.type === 'text')?.text;
    throw new Error(
      `Parallel web_search failed: ${message || 'unknown error'}`,
    );
  }

  if (result?.structuredContent?.results) return result.structuredContent;

  const text = result?.content?.find((c: any) => c.type === 'text')?.text;
  if (!text) throw new Error('Parallel web_search returned no content');

  return JSON.parse(text);
};

/**
 * Runs a web search through Parallel's hosted MCP server. No API key is
 * needed. Results are returned in the same shape as `searchSearxng` so the
 * rest of the search pipeline does not need to change.
 */
export const searchParallel = async (
  query: string,
  opts: ParallelSearchOptions = {},
) => {
  if (!query.trim()) return { results: [], suggestions: [] as string[] };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'User-Agent': USER_AGENT,
    'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
  };
  const endpoint = opts.endpoint ?? PARALLEL_MCP_URL;
  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    opts.timeoutMs ?? 20000,
  );

  try {
    const initRes = await postRpc(
      endpoint,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'vane', version: pkg.version },
        },
      },
      controller.signal,
      headers,
    );

    const init = await readRpcResponse(initRes, 1);
    if (init.error) {
      throw new Error(`Parallel MCP initialize failed: ${init.error.message}`);
    }

    const version = init.result?.protocolVersion;
    if (![MCP_PROTOCOL_VERSION, '2025-06-18', '2025-11-25'].includes(version)) {
      throw new Error('Unsupported Parallel MCP protocol version');
    }
    headers['MCP-Protocol-Version'] = version;

    const notifyRes = await postRpc(
      endpoint,
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      controller.signal,
      headers,
    );
    notifyRes.body?.cancel().catch(() => {});

    const callRes = await postRpc(
      endpoint,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'web_search',
          arguments: {
            objective: `Find relevant web pages about: ${query}`,
            search_queries: [query],
          },
        },
      },
      controller.signal,
      headers,
    );

    const call = await readRpcResponse(callRes, 2);
    if (call.error) {
      throw new Error(`Parallel web_search failed: ${call.error.message}`);
    }

    const data = parseToolResult(call.result);
    if (!Array.isArray(data?.results)) {
      throw new Error('Invalid Parallel web_search results');
    }
    const rawResults: any[] = data.results;

    const results: ParallelSearchResult[] = rawResults
      .filter((r) => r && typeof r.url === 'string')
      .slice(0, MAX_RESULTS)
      .map((r) => {
        const excerpts: string[] = Array.isArray(r.excerpts) ? r.excerpts : [];
        const content = excerpts.join('\n\n').slice(0, MAX_CONTENT_CHARS);

        return {
          title: r.title || r.url,
          url: r.url,
          content: content || undefined,
        };
      });

    return { results, suggestions: [] as string[] };
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error('Parallel search timed out');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    if (headers['Mcp-Session-Id']) {
      try {
        const res = await fetch(endpoint, {
          method: 'DELETE',
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(1000),
        });
        res.body?.cancel().catch(() => {});
      } catch {
        // Cleanup must not replace the search result or error.
      }
    }
  }
};

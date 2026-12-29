/**
 * Regression tests for #1243: Gemini 3.x rejects the follow-up request of a
 * tool-calling turn with 400 "Function call is missing a thought_signature"
 * because the `extra_content.google.thought_signature` returned on tool calls
 * was dropped when the assistant message was replayed.
 *
 * Run with: npx tsx --test tests/gemini-thought-signature.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import z from 'zod';
import GeminiLLM from '../src/lib/models/providers/gemini/geminiLLM';
import Researcher from '../src/lib/agents/search/researcher';
import { ActionRegistry } from '../src/lib/agents/search/researcher/actions';
import SessionManager from '../src/lib/session';

const SIG = 'sig-abc123';
const tools = [
  {
    name: 'web_search',
    description: 'search',
    schema: z.object({ queries: z.array(z.string()) }),
  },
];

type MockOptions = { sigLate?: boolean; research?: boolean };

function startMock(opts: MockOptions = {}) {
  const replayed: any[] = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const b = JSON.parse(body || '{}');
      const msgs: any[] = b.messages || [];
      const toolResults = msgs.filter((m) => m.role === 'tool').length;
      const chunk = (delta: any, finish: any = null) => ({
        id: 'x',
        object: 'chat.completion.chunk',
        created: 1,
        model: b.model,
        choices: [{ index: 0, delta, finish_reason: finish }],
      });
      const send = (payload: any, status = 200) => {
        if (b.stream) {
          res.writeHead(status, { 'content-type': 'text/event-stream' });
          if (status === 200) {
            for (const ch of payload)
              res.write(`data: ${JSON.stringify(ch)}\n\n`);
            res.write('data: [DONE]\n\n');
          } else {
            res.write(JSON.stringify(payload));
          }
          res.end();
        } else {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(payload));
        }
      };
      const completion = (message: any, finish: string) => ({
        id: 'x',
        object: 'chat.completion',
        created: 1,
        model: b.model,
        choices: [{ index: 0, message, finish_reason: finish }],
      });

      const sig = { extra_content: { google: { thought_signature: SIG } } };
      if (toolResults === 0) {
        const base = {
          index: 0,
          id: 'call_1',
          type: 'function',
          function: {
            name: 'web_search',
            arguments: '{"queries":["searxng"]}',
          },
        };
        if (!b.stream) {
          send(
            completion(
              {
                role: 'assistant',
                content: null,
                tool_calls: [{ ...base, ...sig }],
              },
              'tool_calls',
            ),
          );
        } else if (opts.sigLate) {
          // signature arrives on a later delta of the same tool call
          send([
            chunk({
              role: 'assistant',
              tool_calls: [
                {
                  ...base,
                  function: { name: 'web_search', arguments: '{"queries":' },
                },
              ],
            }),
            chunk({
              tool_calls: [
                { index: 0, function: { arguments: '["searxng"]}' }, ...sig },
              ],
            }),
            chunk({}, 'tool_calls'),
          ]);
        } else {
          send([
            chunk({ role: 'assistant', tool_calls: [{ ...base, ...sig }] }),
            chunk({ tool_calls: [{ index: 0, function: { arguments: '' } }] }),
            chunk({}, 'tool_calls'),
          ]);
        }
        return;
      }

      const asst = msgs.find((m) => m.role === 'assistant' && m.tool_calls);
      const got =
        asst?.tool_calls?.[0]?.extra_content?.google?.thought_signature;
      replayed.push(asst?.tool_calls?.[0]);
      if (got !== SIG) {
        send(
          {
            error: {
              code: 400,
              message:
                'Function call is missing a thought_signature in functionCall parts.',
              status: 'INVALID_ARGUMENT',
            },
          },
          400,
        );
        return;
      }
      const toolNames = (b.tools || []).map((t: any) => t.function?.name);
      if (opts.research && b.stream && toolNames.includes('done')) {
        send([
          chunk({
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                id: 'call_2',
                type: 'function',
                function: { name: 'done', arguments: '{}' },
              },
            ],
          }),
          chunk({}, 'tool_calls'),
        ]);
        return;
      }
      if (b.stream)
        send([chunk({ role: 'assistant', content: 'ok' }), chunk({}, 'stop')]);
      else send(completion({ role: 'assistant', content: 'ok' }, 'stop'));
    });
  });
  return new Promise<{ url: string; replayed: any[]; close: () => void }>(
    (resolve) => {
      srv.listen(0, '127.0.0.1', () => {
        const port = (srv.address() as any).port;
        resolve({
          url: `http://127.0.0.1:${port}/v1beta/openai`,
          replayed,
          close: () => {
            (srv as any).closeAllConnections?.();
            srv.close();
          },
        });
      });
    },
  );
}

async function roundTrip(mode: 'generate' | 'stream', opts: MockOptions = {}) {
  const mock = await startMock(opts);
  try {
    const llm = new GeminiLLM({
      apiKey: 'test',
      model: 'models/gemini-3.1-flash-lite',
      baseURL: mock.url,
    } as any);
    let calls: any[] = [];
    if (mode === 'generate') {
      calls = (
        await llm.generateText({
          messages: [{ role: 'user', content: 'que es searxng' }],
          tools,
        })
      ).toolCalls;
    } else {
      for await (const c of llm.streamText({
        messages: [{ role: 'user', content: 'que es searxng' }],
        tools,
      })) {
        if (c.toolCallChunk?.length) calls = c.toolCallChunk;
      }
    }
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].arguments, { queries: ['searxng'] });
    const history: any[] = [
      { role: 'user', content: 'que es searxng' },
      { role: 'assistant', content: '', tool_calls: calls },
      {
        role: 'tool',
        id: calls[0].id,
        name: calls[0].name,
        content: '{"results":[]}',
      },
    ];
    if (mode === 'generate') {
      const r = await llm.generateText({ messages: history, tools });
      assert.equal(r.content, 'ok');
    } else {
      let out = '';
      for await (const c of llm.streamText({ messages: history, tools }))
        out += c.contentChunk;
      assert.equal(out, 'ok');
    }
    assert.equal(
      mock.replayed[0]?.extra_content?.google?.thought_signature,
      SIG,
    );
  } finally {
    mock.close();
  }
}

test('generateText: Gemini thought signature is replayed with the tool call', () =>
  roundTrip('generate'));
test('streamText: Gemini thought signature is replayed with the tool call', () =>
  roundTrip('stream'));
test('streamText: signature delivered on a later tool-call delta is kept', () =>
  roundTrip('stream', { sigLate: true }));

test('tool calls without extra_content are sent back unchanged', async () => {
  const llm = new GeminiLLM({
    apiKey: 'test',
    model: 'm',
    baseURL: 'http://127.0.0.1:1',
  } as any);
  const converted: any[] = (llm as any).convertToOpenAIMessages([
    {
      role: 'assistant',
      content: '',
      tool_calls: [{ id: 'c1', name: 'web_search', arguments: { q: 1 } }],
    },
  ]);
  assert.deepEqual(converted[0].tool_calls, [
    {
      id: 'c1',
      type: 'function',
      function: { name: 'web_search', arguments: '{"q":1}' },
    },
  ]);
});

async function runResearch(opts: MockOptions) {
  const mock = await startMock({ ...opts, research: true });
  const original = ActionRegistry.executeAll;
  (ActionRegistry as any).executeAll = async (calls: any[]) =>
    calls.map(() => ({ type: 'search_results', results: [] }));
  try {
    const llm = new GeminiLLM({
      apiKey: 'test',
      model: 'models/gemini-3.1-flash-lite',
      baseURL: mock.url,
    } as any);
    const out = await new Researcher().research(new SessionManager(), {
      chatHistory: [],
      followUp: 'que es searxng',
      classification: {
        classification: {
          skipSearch: false,
          personalSearch: false,
          academicSearch: false,
          discussionSearch: false,
          showWeatherWidget: false,
          showStockWidget: false,
          showCalculationWidget: false,
        },
        standaloneFollowUp: 'que es searxng',
      },
      config: {
        llm,
        embedding: {} as any,
        sources: ['web'],
        mode: 'speed',
        fileIds: [],
      } as any,
    });
    assert.equal(out.findings.length, 1);
    assert.equal(
      mock.replayed[0]?.extra_content?.google?.thought_signature,
      SIG,
    );
  } finally {
    (ActionRegistry as any).executeAll = original;
    mock.close();
  }
}

test('researcher loop (as in #1243): web search with Gemini 3.x completes', () =>
  runResearch({}));
test('researcher loop: signature on a later delta survives chunk merging', () =>
  runResearch({ sigLate: true }));

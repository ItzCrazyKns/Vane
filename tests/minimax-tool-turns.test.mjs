import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import MiniMaxLLM from '../src/lib/models/providers/minimax/minimaxLLM.ts';
import MiniMaxAnthropicLLM from '../src/lib/models/providers/minimax/minimaxAnthropicLLM.ts';
import ToolCallHistory from '../src/lib/models/providers/minimax/toolCallHistory.ts';
import ProviderConnectionField from '../src/components/Settings/Sections/Models/ProviderConnectionField.tsx';

const config = {
  apiKey: 'test',
  model: 'MiniMax-M4',
  baseURL: 'http://127.0.0.1',
};
const first = { role: 'user', content: 'Find a public source.' };
const call = { id: 'call-1', name: 'lookup', arguments: {} };
const followup = (calls) => ({
  messages: [
    first,
    { role: 'assistant', content: '', tool_calls: calls },
    { role: 'tool', id: call.id, name: call.name, content: 'Result.' },
  ],
});

async function collectUntilDone(llm) {
  const calls = [];
  for await (const chunk of llm.streamText({ messages: [first] })) {
    assert.equal(chunk.additionalInfo?.reasoningContent, undefined);
    calls.push(...chunk.toolCallChunk);
    if (chunk.done) break;
  }
  return calls;
}

test('M4 OpenAI chat preserves text and reasoning when the consumer stops at done', async () => {
  const llm = new MiniMaxLLM(config);
  const requests = [];
  llm.openAIClient.chat.completions.create = async (request) => {
    requests.push(request);
    if (request.stream)
      return (async function* () {
        yield {
          choices: [
            { delta: { reasoning_content: 'check a ' }, finish_reason: null },
          ],
        };
        yield {
          choices: [
            {
              delta: { reasoning_content: 'source', content: 'Looking.' },
              finish_reason: null,
            },
          ],
        };
        yield {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: call.id,
                    type: 'function',
                    function: { name: call.name, arguments: '{}' },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        };
        yield { choices: [{ delta: {}, finish_reason: 'tool_calls' }] };
      })();
    return {
      choices: [{ message: { content: 'Done.' }, finish_reason: 'stop' }],
    };
  };
  const calls = await collectUntilDone(llm);
  await llm.generateText(followup(calls));
  assert.equal(requests[1].model, 'MiniMax-M4');
  assert.equal(requests[1].messages[1].content, 'Looking.');
  assert.equal(requests[1].messages[1].reasoning_content, 'check a source');
  assert.equal(requests[1].messages[1].tool_calls[0].id, call.id);
});

test('M4 OpenAI replays reasoning from non-streaming tool calls', async () => {
  const llm = new MiniMaxLLM(config);
  const requests = [];
  llm.openAIClient.chat.completions.create = async (request) => {
    requests.push(request);
    return {
      choices: [
        {
          message: {
            content: null,
            reasoning_content: 'check a source',
            tool_calls: [
              {
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: '{}' },
              },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
    };
  };
  const response = await llm.generateText({ messages: [first] });
  await llm.generateText(followup(response.toolCalls));
  assert.equal(requests[1].messages[1].reasoning_content, 'check a source');
});

test('M4 Anthropic stores the complete signed turn before emitting done', async () => {
  const llm = new MiniMaxAnthropicLLM(config);
  const native = [
    {
      type: 'thinking',
      thinking: 'check a source',
      signature: 'stub-signature',
    },
    { type: 'tool_use', id: call.id, name: call.name, input: {} },
  ];
  const requests = [];
  llm.anthropicClient.messages.stream = () => ({
    async *[Symbol.asyncIterator]() {
      yield { type: 'content_block_start', index: 1, content_block: native[1] };
      yield { type: 'message_delta', delta: { stop_reason: 'tool_use' } };
      yield { type: 'message_stop' };
    },
    async finalMessage() {
      return { content: native, stop_reason: 'tool_use' };
    },
  });
  llm.anthropicClient.messages.create = async (request) => {
    requests.push(request);
    return {
      content: [{ type: 'text', text: 'Done.' }],
      stop_reason: 'end_turn',
    };
  };
  const calls = await collectUntilDone(llm);
  await llm.generateText(followup(calls));
  assert.deepEqual(requests[0].messages[1].content, native);
});

test('live tool history survives eviction from the recent ID cache', () => {
  const history = new ToolCallHistory();
  history.remember([call], 'first response');
  for (let i = 0; i < 105; i++)
    history.remember([{ ...call, id: String(i) }], 'recent');
  assert.equal(history.get([call]), 'first response');
  assert.equal(history.get([{ ...call, id: '104' }]), 'recent');
});

test('connection fields render region options and preserve the saved selection', () => {
  const field = {
    type: 'select',
    key: 'baseURL',
    name: 'Endpoint',
    required: true,
    options: [
      { name: 'Global', value: 'https://api.minimax.io/v1' },
      { name: 'China', value: 'https://api.minimaxi.com/anthropic' },
    ],
  };
  const html = renderToStaticMarkup(
    createElement(ProviderConnectionField, {
      field,
      value: field.options[1].value,
      onChange() {},
    }),
  );
  assert.match(html, /<select\b/);
  assert.match(
    html,
    /value="https:\/\/api\.minimaxi\.com\/anthropic" selected=""/,
  );
});

test('API key fields mask credentials and regular text stays visible', () => {
  for (const [fieldType, inputType] of [
    ['password', 'password'],
    ['string', 'text'],
  ]) {
    const html = renderToStaticMarkup(
      createElement(ProviderConnectionField, {
        field: { type: fieldType, key: 'value', name: 'Value' },
        value: 'fixture',
        onChange() {},
      }),
    );
    assert.match(html, new RegExp('type="' + inputType + '"'));
  }
});

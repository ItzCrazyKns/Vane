import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import OllamaEmbedding from '../src/lib/models/providers/ollama/ollamaEmbedding';

function trackConcurrency() {
  let active = 0;
  let peak = 0;

  function provider(model: string, baseURL?: string) {
    const embedding = new OllamaEmbedding({ model, baseURL });
    embedding.ollamaClient.embed = async ({ input }) => {
      active++;
      peak = Math.max(peak, active);
      try {
        await setImmediate();
        if (input[0] === 'fail') throw new Error('unavailable');
        assert.ok(Array.isArray(input));
        return {
          model,
          embeddings: input.map((text) => [Number(text)]),
          total_duration: 0,
          load_duration: 0,
          prompt_eval_count: 0,
        };
      } finally {
        active--;
      }
    };
    return embedding;
  }

  return { provider, peak: () => peak };
}

test('text and chunk calls share a limit across models at the same Ollama URL', async () => {
  const { provider, peak } = trackConcurrency();
  const a = provider('a');
  const b = provider('b', 'http://localhost:11434/');
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) => {
      const input = [String(i), String(i + 1)];
      return i % 2
        ? a.embedText(input)
        : b.embedChunks(input.map((content) => ({ content, metadata: {} })));
    }),
  );

  assert.equal(peak(), 4);
  results.forEach((result, i) => assert.deepEqual(result, [[i], [i + 1]]));
});

test('failed calls release slots and other Ollama servers run independently', async () => {
  const { provider, peak } = trackConcurrency();
  const a = provider('a');
  const b = provider('b', 'http://localhost:11435');
  const failures = Array.from({ length: 4 }, () =>
    assert.rejects(a.embedText(['fail']), /unavailable/),
  );
  const queued = a.embedText(['1']);
  const other = b.embedText(['2']);

  await Promise.all(failures);
  assert.deepEqual(await queued, [[1]]);
  assert.deepEqual(await other, [[2]]);
  assert.equal(peak(), 5);
});

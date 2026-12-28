import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getTokenCount, splitText } from './splitText';

test(
  'splitText terminates and splits when a single segment exceeds maxTokens',
  { timeout: 5000 },
  () => {
    const text = 'lorem '.repeat(800);
    const maxTokens = 512;
    const overlapTokens = 128;

    const chunks = splitText(text, maxTokens, overlapTokens);

    assert.equal(chunks.length, 2);

    const joined = chunks.join('');
    assert.equal(joined, text);

    for (const chunk of chunks) {
      assert.ok(
        getTokenCount(chunk) <= maxTokens + overlapTokens,
        `chunk exceeds maxTokens + overlapTokens: ${getTokenCount(chunk)}`,
      );
    }
  },
);
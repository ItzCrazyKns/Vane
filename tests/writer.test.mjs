import assert from 'node:assert/strict';
import test from 'node:test';
import { getWriterPrompt } from '../src/lib/prompts/search/writer.ts';

test('skipping search keeps the conversation and widget context without requiring sources', () => {
  const prompt = getWriterPrompt(
    null,
    [{ type: 'calculation', data: {}, llmContext: '2 + 2 = 4' }],
    'Answer in French.',
    'quality',
  );

  assert.match(prompt, /conversation/i);
  assert.match(prompt, /2 \+ 2 = 4/);
  assert.match(prompt, /Answer in French/);
  assert.match(prompt, /QUALITY MODE/);
  assert.doesNotMatch(
    prompt,
    /\[number\]|Citation Requirements|search again|<search_results/,
  );
});

test('a search with no findings keeps the search fallback', () => {
  const prompt = getWriterPrompt(
    { findings: [], searchFindings: [] },
    [],
    '',
    'balanced',
  );

  assert.match(prompt, /Citation Requirements/);
  assert.match(prompt, /search again/);
});

test('a search with findings keeps indexed sources and citation instructions', () => {
  const prompt = getWriterPrompt(
    {
      findings: [],
      searchFindings: [{ metadata: { title: 'Example' }, content: 'A fact' }],
    },
    [],
    '',
    'speed',
  );

  assert.match(prompt, /<result index=1 title=Example>A fact<\/result>/);
  assert.match(prompt, /Cite every single fact/);
});

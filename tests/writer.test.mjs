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

test('an empty search keeps the fallback, user instructions and quality mode', () => {
  const prompt = getWriterPrompt(
    { findings: [], searchFindings: [] },
    [],
    'Answer in Spanish.',
    'quality',
  );

  assert.match(prompt, /Citation Requirements/);
  assert.match(prompt, /search again/);
  assert.match(prompt, /Answer in Spanish/);
  assert.match(prompt, /QUALITY MODE/);
});

const withFindings = {
  findings: [],
  searchFindings: [{ metadata: { title: 'Example' }, content: 'A fact' }],
};

test('speed and balanced modes omit quality instructions with or without search', () => {
  for (const mode of ['speed', 'balanced']) {
    for (const results of [
      null,
      { findings: [], searchFindings: [] },
      withFindings,
    ]) {
      const prompt = getWriterPrompt(results, [], '', mode);
      assert.doesNotMatch(prompt, /QUALITY MODE/);
    }
  }
});

test('a search with findings keeps indexed sources and citation instructions', () => {
  const prompt = getWriterPrompt(withFindings, [], '', 'speed');
  assert.match(prompt, /<result index=1 title=Example>A fact<\/result>/);
  assert.match(prompt, /Cite every single fact/);
});

test('quality mode keeps user instructions alongside indexed sources', () => {
  const prompt = getWriterPrompt(
    withFindings,
    [],
    'Answer in German.',
    'quality',
  );
  assert.match(prompt, /<result index=1 title=Example>A fact<\/result>/);
  assert.match(prompt, /Answer in German/);
  assert.match(prompt, /QUALITY MODE/);
});

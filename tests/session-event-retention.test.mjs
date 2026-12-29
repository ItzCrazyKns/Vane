/**
 * Regression tests for #1199: SessionManager keeps every emitted event,
 * including every updateBlock patch that carries the whole answer so far, so
 * each streamed answer retains a quadratic amount of data until the session's
 * 30-minute TTL expires.
 *
 * Run with: node --experimental-strip-types --test tests/session-event-retention.test.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import ts from 'typescript';

const src = new URL('../src/', import.meta.url);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const path = new URL(specifier.slice(2), src);
      const url = ['.ts', '.tsx']
        .map((extension) => new URL(path.href + extension))
        .find((candidate) => existsSync(candidate));
      if (url) return nextResolve(url.href, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(src.href) && /\.tsx?$/.test(url)) {
      const { outputText } = ts.transpileModule(
        readFileSync(new URL(url), 'utf8'),
        { compilerOptions: { module: ts.ModuleKind.CommonJS } },
      );
      return { format: 'commonjs', source: outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const SessionManagerModule = (await import('../src/lib/session.ts')).default;
const SessionManager = SessionManagerModule.default ?? SessionManagerModule;

// Streams an answer the way SearchAgent does: the first chunk creates the
// text block, every later chunk replaces /data with the whole answer so far.
const streamAnswer = (session, chunks) => {
  const block = { id: 'answer', type: 'text', data: chunks[0] };
  session.emitBlock(block);
  for (const chunk of chunks.slice(1)) {
    block.data += chunk;
    session.updateBlock(block.id, [
      { op: 'replace', path: '/data', value: block.data },
    ]);
  }
  return block;
};

const retainedChars = (session) => JSON.stringify(session.events).length;

test('a streamed answer does not retain a quadratic replay log', () => {
  const chunks = Array.from({ length: 2000 }, (_, i) => `token${i} `);

  const small = SessionManager.createSession();
  streamAnswer(small, chunks.slice(0, 500));

  const large = SessionManager.createSession();
  const block = streamAnswer(large, chunks);

  assert.ok(
    retainedChars(large) < 2 * block.data.length,
    `retained ${retainedChars(large)} chars for a ${block.data.length}-char answer (500 chunks retained ${retainedChars(small)})`,
  );
});

test('a late subscriber gets the current state of every block', () => {
  const session = SessionManager.createSession();
  session.emitBlock({
    id: 'sources',
    type: 'source',
    data: [{ content: 'a' }],
  });
  session.emit('data', { type: 'researchComplete' });
  const block = streamAnswer(session, ['Hello', ' world', '!']);
  session.emit('end', {});

  const received = [];
  session.subscribe((event, data) => received.push({ event, data }));

  const blocks = received
    .filter((e) => e.event === 'data' && e.data.type === 'block')
    .map((e) => e.data.block);
  assert.deepEqual(
    blocks.map((b) => b.id),
    ['sources', 'answer'],
  );
  assert.equal(blocks[1].data, 'Hello world!');
  assert.equal(
    received.filter((e) => e.event === 'data' && e.data.type === 'updateBlock')
      .length,
    0,
  );
  assert.deepEqual(
    received
      .filter((e) => !(e.event === 'data' && e.data.type === 'block'))
      .map((e) => (e.event === 'data' ? e.data.type : e.event)),
    ['researchComplete', 'end'],
  );

  // The replayed snapshot is a copy: later updates don't change it.
  block.data += ' More';
  session.updateBlock(block.id, [
    { op: 'replace', path: '/data', value: block.data },
  ]);
  assert.equal(blocks[1].data, 'Hello world!');
});

test('live subscribers still receive block and update events', () => {
  const session = SessionManager.createSession();
  const received = [];
  session.subscribe((event, data) => received.push(data));
  streamAnswer(session, ['a', 'b', 'c']);
  assert.deepEqual(
    received.map((d) => d.type),
    ['block', 'updateBlock', 'updateBlock'],
  );
  assert.equal(received[2].patch[0].value, 'abc');
});

test('late subscribers to the search API stream still get earlier chunks', () => {
  const session = SessionManager.createSession();
  session.emit('data', { type: 'searchResults', data: [{ title: 't' }] });
  session.emit('data', { type: 'response', data: 'Hello' });
  session.emit('data', { type: 'response', data: ' world' });

  const received = [];
  session.subscribe((event, data) => received.push({ event, data }));
  session.emit('data', { type: 'response', data: '!' });
  session.emit('end', {});

  assert.deepEqual(
    received.map((e) =>
      e.event === 'data' ? [e.data.type, e.data.data] : e.event,
    ),
    [
      ['searchResults', [{ title: 't' }]],
      ['response', 'Hello'],
      ['response', ' world'],
      ['response', '!'],
      'end',
    ],
  );
});

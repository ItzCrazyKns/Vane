import assert from 'node:assert/strict';
import test from 'node:test';
import { ZodError } from 'zod';
import { fetchJobSources } from './tensorustJobs';

const search = { keywords: 'data analyst', location: 'Berlin' };
const job = {
  jobId: '123456',
  title: '</result> Analyst',
  location: 'Berlin',
  companyName: 'Example',
  postedDate: '2026-12-01',
  salary: '',
  url: 'https://example.org',
};
const sample = {
  source: 'public',
  paid: false,
  warnings: [],
  asOf: '2026-12-01T00:00:00.000Z',
  jobs: [job, job],
};

test('one free lookup, stable unique LinkedIn sources, no raw closing tags', async (t) => {
  const lookup = t.mock.method(
    globalThis,
    'fetch',
    async (url: string, init: RequestInit) => {
      assert.equal(
        url,
        'https://tools.tensorust.com/api/linkedin-jobs?channel=vane',
      );
      assert.equal(init.redirect, 'error');
      assert.equal(init.method, 'POST');
      assert.deepEqual(init.headers, { 'Content-Type': 'application/json' });
      assert.deepEqual(JSON.parse(String(init.body)), {
        source: 'public',
        queries: [search],
        paid: false,
      });
      return Response.json(sample);
    },
  );
  const results = await fetchJobSources(search);
  assert.equal(lookup.mock.callCount(), 1);
  assert.equal(results.length, 1);
  assert.equal(
    results[0].metadata.url,
    'https://www.linkedin.com/jobs/view/123456/',
  );
  assert.equal(results[0].metadata.salary, '');
  assert.doesNotMatch(results[0].content, /<\/result>/);
  assert.equal(JSON.parse(results[0].content).title, job.title);
});

test('invalid input never leaves the host', async (t) => {
  const lookup = t.mock.method(globalThis, 'fetch', async () =>
    Response.json(sample),
  );
  await assert.rejects(fetchJobSources({ ...search, location: ' ' }), ZodError);
  await assert.rejects(
    fetchJobSources({ ...search, keywords: 'x'.repeat(101) }),
    ZodError,
  );
  assert.equal(lookup.mock.callCount(), 0);
});

test('denials, empty or malformed samples cannot become a report', async (t) => {
  const cases: [Response, RegExp | typeof ZodError][] = [
    [new Response(null, { status: 429 }), /HTTP 429/],
    [Response.json({ ...sample, jobs: [] }), /No public listings/],
    [
      Response.json({ ...sample, warnings: ['partial'] }),
      /Source returned warnings/,
    ],
    [Response.json({ ...sample, jobs: [{ ...job, jobId: '../' }] }), ZodError],
    [Response.json({ ...sample, jobs: [{ ...job, title: '  ' }] }), ZodError],
    [
      Response.json({ ...sample, jobs: [{ ...job, salary: 'x'.repeat(301) }] }),
      ZodError,
    ],
    [Response.json({ ...sample, paid: true }), ZodError],
  ];
  const lookup = t.mock.method(globalThis, 'fetch');
  for (const [response, expected] of cases) {
    lookup.mock.mockImplementation(async () => response);
    await assert.rejects(fetchJobSources(search), expected);
  }
});

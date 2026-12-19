import type { Chunk } from '@/lib/types';
import z from 'zod';

const field = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\x00-\x1f\x7f]+$/);
export const jobSearch = z
  .object({
    keywords: field,
    location: field,
  })
  .strict();

export class JobSourceError extends Error {}

const listingField = z.string().trim().max(300);
const snapshot = z.object({
  source: z.literal('public'),
  paid: z.literal(false),
  asOf: z.iso.datetime().max(40),
  warnings: z.array(z.string()),
  jobs: z
    .array(
      z.object({
        jobId: z.string().regex(/^\d{5,18}$/),
        title: listingField.min(1),
        companyName: listingField,
        location: listingField,
        postedDate: z.string().trim().max(32),
        salary: listingField,
      }),
    )
    .max(10),
});

export async function fetchJobSources(
  search: z.infer<typeof jobSearch>,
): Promise<Chunk[]> {
  const response = await fetch(
    'https://tools.tensorust.com/api/linkedin-jobs?channel=vane',
    {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'public',
        paid: false,
        queries: [jobSearch.parse(search)],
      }),
      signal: AbortSignal.timeout(20000),
    },
  );
  if (!response.ok) throw new JobSourceError(`HTTP ${response.status}`);

  const { jobs, asOf, warnings } = snapshot.parse(await response.json());
  // Do not turn an unavailable guest page into an empty hiring report.
  if (warnings.length) throw new JobSourceError('Source returned warnings');
  if (!jobs.length) throw new JobSourceError('No public listings');
  const unique = new Map(jobs.map((job) => [job.jobId, job]));
  return Array.from(unique.values(), (job) => ({
    metadata: {
      ...job,
      asOf,
      url: 'https://www.linkedin.com/jobs/view/' + job.jobId + '/',
    },
    content: JSON.stringify({ ...job, asOf })
      .replaceAll('<', '\\u003c')
      .replaceAll('>', '\\u003e'),
  }));
}

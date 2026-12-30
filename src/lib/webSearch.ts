import { getSearxngURL, getWebSearchBackend } from './config/serverRegistry';
import { searchParallel } from './parallel';
import { searchSearxng, SearxngSearchOptions } from './searxng';

/**
 * Search entry point for the researcher. Requests that target specific
 * SearXNG engines (academic, discussions) always go to SearXNG. General web
 * searches use the configured backend, and fall back to SearXNG when the
 * Parallel backend fails and a SearXNG URL is configured.
 */
export const searchWeb = async (query: string, opts?: SearxngSearchOptions) => {
  const targetsEngines = (opts?.engines?.length ?? 0) > 0;

  if (targetsEngines || getWebSearchBackend() !== 'parallel') {
    return searchSearxng(query, opts);
  }

  try {
    return { ...(await searchParallel(query)), backend: 'parallel' as const };
  } catch (err) {
    if (!getSearxngURL()) throw err;

    console.error('Parallel search failed, falling back to SearXNG:', err);
    return searchSearxng(query, opts);
  }
};

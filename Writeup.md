### Solution Writeup:

### The bug

`splitText()` chunks text by first splitting it into segments on `(?<=\. |\n|! |\? |; |:\s|\d+\.\s|- |\* )`. The outer loop only advances via `chunkStart = chunkEnd`. If the segment at `chunkStart` alone exceeds `maxTokens`, the inner loop breaks on its very first check with `chunkEnd === chunkStart`. `chunkContent` is then empty, the `chunkStart = chunkEnd` assignment is a no-op, and the outer loop repeats the same state forever.

Each iteration still pushes a chunk (an empty string for the first segment, or the overlap prefix alone for later ones), so the `result` array grows without bound until the Node process dies of heap exhaustion — the HTTP request that triggered it never completes. Realistic triggers are texts without any of the ASCII delimiters above: CJK paragraphs (。 is not a delimiter), base64 blobs, minified JSON/JS. The function is shared by file-upload ingestion (`src/lib/uploads/manager.ts`, hit via `POST /api/uploads`) and web-search scraping (`src/lib/agents/search/researcher/actions/scrapeURL.ts` and `.../search/baseSearch.ts`), so both flows hang the server.

### Reproduction

From the repo root (Git Bash):

```bash
timeout 10 npx -y tsx -e "import {splitText} from './src/lib/utils/splitText'; console.log(splitText('lorem '.repeat(800), 512, 128).length)"
```

- **Before the fix:** no output is printed; the command is killed by `timeout` after 10 s (exit code 124). Memory climbs while it runs, and without the timeout the process eventually crashes with `JavaScript heap out of memory`.
- **After applying the fix below:** it prints `2` instantly.

Same symptom from the UI: `node -e "require('fs').writeFileSync('poison.txt','lorem '.repeat(800))"`, attach `poison.txt` to a chat, send a message — `POST /api/uploads` never returns.

### Verified Fix

Insert after the inner accumulation loop closes (actual file line 43), i.e. between line 43 `}` and line 45 `let overlapBeforeStart …` (line 44 is blank):

```ts
    if (chunkEnd === chunkStart) {
      const limit = Math.max(1, maxTokens);
      const oversized = segments[chunkStart];

      try {
        const tokens = enc.encode(oversized);

        for (let i = 0; i < tokens.length; i += limit) {
          result.push(enc.decode(tokens.slice(i, i + limit)));
        }
      } catch {
        const charLimit = limit * 4;

        for (let i = 0; i < oversized.length; i += charLimit) {
          result.push(oversized.slice(i, i + charLimit));
        }
      }

      chunkStart++;
      continue;
    }
```

***Why hard-split rather than only force-advancing `chunkStart`: a bare `chunkEnd = chunkStart + 1` also stops the hang, but it emits the oversized segment as a single chunk that exceeds `maxTokens` (plus its overlap prefix) — the chunk-size limit is the invariant `splitText` exists to enforce, and the embedding models that consume these chunks have a bounded context window. The `catch` branch mirrors `getTokenCount`'s `length / 4` fallback for inputs that tiktoken cannot encode.***

### Verification evidence

The fix was verified on a byte-identical copy of the actual `src/lib/utils/splitText.ts` (sha256 `fc1af2f4…`), compiled with the repo's own strict TypeScript settings, and the exact code block above was additionally confirmed byte-identical to a commented variant of the same fix:

| Case (input) | Original build | Patched build |
|---|---|---|
| `just_over` — 513-token segment, 1 over `maxTokens` | **HANG** (killed at 10 s) | 2 chunks, max 512 tokens |
| `cjk_uploads` — 2,100-token CJK, no delimiters | **HANG** | 5 chunks, max 512 |
| `b64_uploads` — 16,001-token base64 blob | **HANG** | 32 chunks, max 512 |
| `json_minified` — 2,404-token minified JSON | **HANG** | 5 chunks, max 512 |
| `mixed_oversized` — normal text + oversized segment | **HANG** | 6 chunks; all 80 segments present, in order |
| `scrape_realistic` / `b64_scrape` — 16k tokens at `maxTokens=4000` (scrape-flow parameters) | **HANG** | 6 / 5 chunks, max 4000 |
| `normal_en`, `exact_boundary` (exactly 512 tokens), `tiny`, `empty`, `cjk_small` | completes | **byte-identical output to original** |

Invariants on the patched build: every case terminates, no chunk exceeds `maxTokens`, all chunks non-empty, every segment appears in the output, and the hard-split pieces of an oversized segment appear contiguously so no content is lost. Well-formed inputs — including the exact-boundary case (`>` is strict, so a segment of exactly `maxTokens` still fits one chunk) — are byte-for-byte unchanged, so the patch alters nothing on the normal path.
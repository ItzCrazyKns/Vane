## CodeGraph

Prefer the existing CodeGraph MCP server for definitions, callers and dependencies.
If unavailable, use `python3 .devtools/codegraph_local.py query SYMBOL` or replace
`query` with `callers` or `callees`. Verify results against the source. If the
index is missing, stale or incomplete, use `git grep` and targeted file reads.

For optional local setup, install `npm install -g @colbymchenry/codegraph@1.6.7`
or set `CODEGRAPH_BIN` to that executable. In a clean checkout without secrets or
private data, run `python3 .devtools/codegraph_local.py init` once, then use
`sync` after edits. Indexing reads the working tree, including eligible untracked
files. Keep indexes local. For stdio MCP, configure your client to run
`python3 /absolute/path/to/.devtools/codegraph_local.py mcp` after initialization.
Skip this setup if a managed CodeGraph server is already available.

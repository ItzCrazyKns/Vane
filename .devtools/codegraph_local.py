"""Local CodeGraph CLI and stdio MCP entry point. Run from any directory."""
import os
from pathlib import Path
import shutil
import subprocess
import sys

VERSION = "1.6.7"
ROOT = Path(__file__).resolve().parents[1]


def main():
    args = sys.argv[1:]
    if not args or args[0] not in {"init", "sync", "query", "callers", "callees", "status", "mcp"}:
        sys.exit("Usage: codegraph_local.py init|sync|query|callers|callees|status|mcp [symbol]")
    if len(args) != (2 if args[0] in {"query", "callers", "callees"} else 1):
        sys.exit("Specify one symbol for query, callers or callees only.")
    exe = shutil.which(os.environ.get("CODEGRAPH_BIN", "codegraph"))
    if not exe:
        sys.exit(f"Install @colbymchenry/codegraph@{VERSION} or set CODEGRAPH_BIN.")
    os.chdir(ROOT)
    os.umask(0o077)
    os.environ.update(CODEGRAPH_TELEMETRY="0", DO_NOT_TRACK="1", CODEGRAPH_NO_DAEMON="1",
                      CODEGRAPH_NO_DOWNLOAD="1", CODEGRAPH_NO_UPDATE_CHECK="1",
                      CODEGRAPH_DIR=".codegraph", CODEGRAPH_MCP_TOOLS="search,callers,callees,status")
    if subprocess.check_output([exe, "--version"], text=True).strip() != VERSION:
        sys.exit(f"Expected CodeGraph {VERSION}.")
    if args[0] == "init":
        args = ["init", "--local-only", "--yes"]
    elif not (ROOT / ".codegraph" / "codegraph.db").is_file():
        sys.exit("Run init in a clean source checkout first.")
    elif args[0] == "mcp":
        args = ["serve", "--mcp", "--no-telemetry", "--path", str(ROOT)]
    os.execv(exe, [exe, *args])


if __name__ == "__main__":
    main()

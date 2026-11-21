#!/usr/bin/env python3
"""Drop-in Claude Code / agent harness hook for AFM v0.1.

Reads a hook JSON payload on stdin (expects tool_input.file_path or path),
runs zero-dep `afm_md` lint on `.md`/`.afm` files, and prints actionable
diagnostics to stderr (exiting 2 on errors to block unsafe writes).
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

# Allow running directly from the repo without pip install
REPO_PY = Path(__file__).resolve().parents[1] / "python"
if REPO_PY.exists() and str(REPO_PY) not in sys.path:
    sys.path.insert(0, str(REPO_PY))

from afm_md import lint_afm, parse_afm  # noqa: E402


def main() -> int:
    raw = sys.stdin.read().strip()
    if not raw:
        return 0
    try:
        event = json.loads(raw)
    except json.JSONDecodeError:
        return 0

    tool_input = event.get("tool_input") or {}
    file_path = tool_input.get("file_path") or tool_input.get("path") or ""
    if not file_path or not file_path.endswith((".md", ".afm")):
        return 0
    if not os.path.isfile(file_path):
        return 0

    max_author = os.environ.get("AFM_MAX_AUTHOR", "agent")
    text = Path(file_path).read_text("utf-8")
    doc = parse_afm(text, file=file_path, max_author=max_author)
    if not doc.frontmatter.has_frontmatter or not doc.frontmatter.spec.startswith("afm/"):
        return 0

    diags = lint_afm(doc, max_author=max_author)
    errors = [d for d in diags if d.severity == "error"]
    for d in diags:
        print(f"[afm-guard] {d.file}:{d.line} [{d.severity}] {d.code}: {d.message}", file=sys.stderr)

    return 2 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())

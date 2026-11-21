"""Minimal zero-dependency CLI for afm_md (lint, compile, index, parse, wrap)."""

from __future__ import annotations

import argparse
import dataclasses
import json
import os
import sys
from pathlib import Path

from .compiler import compile_afm, format_prompt, split_prompt_channels
from .linter import lint_afm
from .parser import index_afm, parse_afm
from .serializer import serialize_block

SKIP_DIRS = frozenset(("node_modules", ".git", "dist", "build", "__pycache__", ".venv"))


def _collect_files(targets: list[str]) -> list[str]:
    results: list[str] = []
    for t in targets:
        p = Path(t)
        if p.is_file():
            results.append(str(p))
        elif p.is_dir():
            for root, dirs, files in os.walk(p):
                dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS)
                for fname in sorted(files):
                    if fname.endswith((".md", ".afm")):
                        results.append(str(Path(root) / fname))
    return sorted(results)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="afm-py", description="AFM v0.1 Python CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    for name in ("parse", "index", "lint", "compile"):
        sp = sub.add_parser(name)
        sp.add_argument("targets", nargs="+")
        sp.add_argument("--max-author", choices=("user", "repo", "agent", "external"))
        if name == "lint":
            sp.add_argument("--strict", action="store_true")
            sp.add_argument("--json", action="store_true")
            sp.add_argument("--today")
        elif name == "compile":
            sp.add_argument("--path", action="append", default=None)
            sp.add_argument("--phase")
            sp.add_argument("--allow-agent-rules", action="store_true")
            sp.add_argument("--compact", action="store_true")
            sp.add_argument("--no-prose", action="store_true")
            sp.add_argument("--format", choices=("prompt", "json", "channels"), default="prompt")

    wrap_p = sub.add_parser("wrap")
    wrap_p.add_argument("block_type")
    wrap_p.add_argument("attrs", nargs="*")

    args = parser.parse_args(argv)

    if args.cmd == "wrap":
        body = sys.stdin.read()
        attr_map: dict[str, str] = {}
        for item in args.attrs:
            if "=" in item:
                k, v = item.split("=", 1)
                attr_map[k] = v
        print(serialize_block(args.block_type, body, attrs=attr_map))
        return 0

    files = _collect_files(args.targets)
    if args.cmd == "parse":
        docs = [
            dataclasses.asdict(
                parse_afm(Path(f).read_text("utf-8"), file=f, max_author=args.max_author)
            )
            for f in files
        ]
        print(json.dumps(docs[0] if len(docs) == 1 else docs, indent=2))
        return 0

    if args.cmd == "index":
        indices = [
            dataclasses.asdict(
                index_afm(Path(f).read_text("utf-8"), file=f, max_author=args.max_author)
            )
            for f in files
        ]
        print(json.dumps(indices, indent=2))
        return 0

    if args.cmd == "lint":
        docs = [
            parse_afm(Path(f).read_text("utf-8"), file=f, max_author=args.max_author)
            for f in files
        ]
        diags = lint_afm(docs, today=args.today, max_author=args.max_author)
        if args.json:
            print(json.dumps([dataclasses.asdict(d) for d in diags], indent=2))
        else:
            for d in diags:
                print(f"{d.file or '<stdin>'}:{d.line} [{d.severity}] {d.code}: {d.message}")
        has_err = any(d.severity == "error" for d in diags)
        return 1 if (has_err or (args.strict and len(diags) > 0)) else 0

    if args.cmd == "compile":
        docs = [
            parse_afm(
                Path(f).read_text("utf-8"),
                file=f,
                active_paths=args.path,
                active_phase=args.phase,
                max_author=args.max_author,
            )
            for f in files
        ]
        ctx = compile_afm(
            docs,
            active_paths=args.path,
            active_phase=args.phase,
            allow_agent_rules=args.allow_agent_rules,
            max_author=args.max_author,
            include_prose=not args.no_prose,
        )
        if args.format == "json":
            print(json.dumps(dataclasses.asdict(ctx), indent=2))
        elif args.format == "channels":
            print(
                json.dumps(
                    dataclasses.asdict(split_prompt_channels(ctx, compact=args.compact)),
                    indent=2,
                )
            )
        else:
            print(format_prompt(ctx, compact=args.compact))
        return 0

    return 2


if __name__ == "__main__":
    raise SystemExit(main())

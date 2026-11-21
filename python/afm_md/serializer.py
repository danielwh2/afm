"""Fence-safe AFM block and document serializer."""

from __future__ import annotations

import re
from typing import Any, Mapping, Sequence

_BARE_SAFE_RE = re.compile(r'^[^\s"\\]+$')


def min_safe_colons(body: str, min_colons: int = 3) -> int:
    max_found = 0
    for line in body.split("\n"):
        if line.startswith(":"):
            count = 0
            while count < len(line) and line[count] == ":":
                count += 1
            if count > max_found:
                max_found = count
    return max(min_colons, max_found + 1)


def _format_attr_value(val: str) -> str:
    if val and _BARE_SAFE_RE.match(val):
        return val
    escaped = val.replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


def serialize_block(
    block_type: str,
    body: str,
    attrs: Mapping[str, str | bool | None] | None = None,
    min_colons: int = 3,
) -> str:
    clean_body = body.replace("\r\n", "\n").replace("\r", "\n").rstrip("\n")
    fence = ":" * min_safe_colons(clean_body, min_colons)
    parts: list[str] = []
    if attrs:
        for k, v in attrs.items():
            if v is None:
                continue
            sval = "true" if v is True else "false" if v is False else str(v)
            parts.append(f"{k}={_format_attr_value(sval)}")
    header = f"{fence}{block_type} {' '.join(parts)}" if parts else f"{fence}{block_type}"
    return f"{header}\n{clean_body}\n{fence}" if clean_body else f"{header}\n{fence}"


def append_block(
    existing_content: str,
    block_type: str,
    body: str,
    attrs: Mapping[str, str | bool | None] | None = None,
    min_colons: int = 3,
) -> str:
    serialized = serialize_block(block_type, body, attrs=attrs, min_colons=min_colons)
    if not existing_content.strip():
        return f"{serialized}\n"
    return f"{existing_content.rstrip(chr(10))}\n\n{serialized}\n"


def serialize_document(
    *,
    frontmatter: Mapping[str, Any] | None = None,
    prose: str | None = None,
    blocks: Sequence[Mapping[str, Any]] | None = None,
) -> str:
    parts: list[str] = []
    if frontmatter:
        fm_lines = ["---", f"spec: {frontmatter.get('spec', 'afm/0.1')}"]
        for key in ("kind", "author", "updated"):
            if frontmatter.get(key):
                fm_lines.append(f"{key}: {frontmatter[key]}")
        if frontmatter.get("scope"):
            fm_lines.append(f"scope: {_format_attr_value(str(frontmatter['scope']))}")
        extra = frontmatter.get("extra")
        if isinstance(extra, Mapping):
            for k, v in extra.items():
                fm_lines.append(f"{k}: {_format_attr_value(str(v))}")
        fm_lines.append("---")
        parts.append("\n".join(fm_lines))

    if prose and prose.strip():
        parts.append(prose.replace("\r\n", "\n").replace("\r", "\n").strip())

    if blocks:
        for b in blocks:
            parts.append(
                serialize_block(
                    b["type"],
                    b["body"],
                    attrs=b.get("attrs"),
                    min_colons=b.get("min_colons", 3),
                )
            )

    return "\n\n".join(parts) + "\n" if parts else ""

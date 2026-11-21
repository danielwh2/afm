"""Breakout-safe AFM callout block and document serializer."""

from __future__ import annotations

import re
from typing import Any, Mapping, Sequence

_BARE_SAFE_RE = re.compile(r'^[^\s"\\`]+$')


def _format_attr_value(val: str) -> str:
    if val and _BARE_SAFE_RE.match(val):
        return val
    escaped = val.replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


def serialize_block(
    block_type: str,
    body: str,
    attrs: Mapping[str, str | bool | None] | None = None,
) -> str:
    clean_body = body.replace("\r\n", "\n").replace("\r", "\n").rstrip("\n")
    parts: list[str] = []
    if attrs:
        for k, v in attrs.items():
            if v is None:
                continue
            sval = "true" if v is True else "false" if v is False else str(v)
            parts.append(f"{k}={_format_attr_value(sval)}")
    tag = f"[!{block_type.upper()}]"
    header = f"> {tag} {' '.join(parts)}" if parts else f"> {tag}"
    if not clean_body:
        return header
    quoted = "\n".join(f"> {line}" if line else ">" for line in clean_body.split("\n"))
    return f"{header}\n{quoted}"


def append_block(
    existing_content: str,
    block_type: str,
    body: str,
    attrs: Mapping[str, str | bool | None] | None = None,
) -> str:
    serialized = serialize_block(block_type, body, attrs=attrs)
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
                )
            )

    return "\n\n".join(parts) + "\n" if parts else ""

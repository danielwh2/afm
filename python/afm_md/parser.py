"""Single-pass, zero-dependency parser and progressive indexer for AFM v0.1."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Sequence

from .glob import matches_scope

VALID_KINDS = frozenset(("data", "memory", "handoff", "rules"))
VALID_AUTHORS = frozenset(("user", "repo", "agent", "external"))
KNOWN_BLOCK_TYPES = frozenset(("rule", "fact", "data", "example"))

AUTHOR_TRUST_RANK: dict[str, int] = {
    "user": 0,
    "repo": 1,
    "agent": 2,
    "external": 3,
}


def cap_author(claimed: str, max_author: str | None = None) -> str:
    if not max_author:
        return claimed
    return max_author if AUTHOR_TRUST_RANK[claimed] < AUTHOR_TRUST_RANK[max_author] else claimed


@dataclass
class AfmFrontmatter:
    spec: str = "afm/0.1"
    kind: str = "data"
    author: str = "external"
    updated: str | None = None
    scope: str | None = None
    extra: dict[str, str] | None = None
    has_frontmatter: bool = False


@dataclass
class AfmDiagnostic:
    code: str
    severity: str
    message: str
    line: int
    file: str | None = None


@dataclass
class AfmBlock:
    type: str
    raw_type: str
    attrs: dict[str, str]
    body: str
    start_line: int
    end_line: int
    file: str | None = None


@dataclass
class AfmProseSegment:
    body: str
    start_line: int
    end_line: int
    file: str | None = None


@dataclass
class AfmDocument:
    frontmatter: AfmFrontmatter
    blocks: list[AfmBlock] = field(default_factory=list)
    prose: list[AfmProseSegment] = field(default_factory=list)
    diagnostics: list[AfmDiagnostic] = field(default_factory=list)
    skipped_blocks: int = 0
    file: str | None = None


@dataclass
class AfmIndexBlock:
    type: str
    raw_type: str
    start_line: int
    end_line: int
    body_chars: int
    id: str | None = None
    authority: str | None = None
    level: str | None = None
    scope: str | None = None
    source: str | None = None
    confidence: str | None = None
    expires: str | None = None
    for_rule: str | None = None


@dataclass
class AfmIndex:
    frontmatter: AfmFrontmatter
    blocks: list[AfmIndexBlock]
    line_count: int
    byte_length: int
    file: str | None = None


def _strip_inline_yaml_comment(raw: str) -> str:
    in_quote: str | None = None
    for i, ch in enumerate(raw):
        if in_quote:
            if ch == "\\" and in_quote == '"':
                continue
            if ch == in_quote:
                in_quote = None
        else:
            if ch in ('"', "'"):
                in_quote = ch
            elif ch == "#" and (i == 0 or raw[i - 1] in (" ", "\t")):
                return raw[:i].rstrip()
    return raw.rstrip()


def _unquote_yaml_value(raw: str) -> str:
    val = _strip_inline_yaml_comment(raw.strip())
    if len(val) >= 2 and val[0] == val[-1] and val[0] in ('"', "'"):
        inner = val[1:-1]
        if val[0] == '"':
            return inner.replace('\\"', '"').replace("\\\\", "\\")
        return inner
    return val


def _parse_frontmatter(
    lines: list[str], max_author: str | None = None
) -> tuple[AfmFrontmatter, int]:
    fm = AfmFrontmatter()
    if not lines or lines[0].strip() != "---":
        fm.author = cap_author(fm.author, max_author)
        return fm, 0

    end_idx = -1
    for i in range(1, len(lines)):
        trimmed = lines[i].strip()
        if trimmed in ("---", "..."):
            end_idx = i
            break

    if end_idx == -1:
        fm.author = cap_author(fm.author, max_author)
        return fm, 0

    fm.has_frontmatter = True
    extra: dict[str, str] = {}
    for i in range(1, end_idx):
        line = lines[i].strip()
        if not line or line.startswith("#"):
            continue
        colon = line.find(":")
        if colon <= 0:
            continue
        key = line[:colon].strip()
        raw_val = line[colon + 1 :].strip()
        val = _unquote_yaml_value(raw_val)
        if key == "spec":
            fm.spec = val or "afm/0.1"
        elif key == "kind" and val in VALID_KINDS:
            fm.kind = val
        elif key == "author" and val in VALID_AUTHORS:
            fm.author = val
        elif key == "updated" and val:
            fm.updated = val
        elif key == "scope" and val:
            fm.scope = val
        else:
            extra[key] = val

    if extra:
        fm.extra = extra
    fm.author = cap_author(fm.author, max_author)
    return fm, end_idx + 1


def _parse_attrs(
    raw: str,
    line_num: int,
    file: str | None,
    diagnostics: list[AfmDiagnostic],
) -> dict[str, str]:
    attrs: dict[str, str] = {}
    n = len(raw)
    i = 0

    while i < n:
        while i < n and raw[i] in (" ", "\t"):
            i += 1
        if i >= n:
            break

        key_start = i
        while i < n and raw[i] not in ("=", " ", "\t"):
            i += 1
        key = raw[key_start:i]

        if i >= n or raw[i] != "=":
            diagnostics.append(
                AfmDiagnostic(
                    code="invalid-attr",
                    severity="warning",
                    message=f'Malformed attribute token "{key}" (expected key=value)',
                    file=file,
                    line=line_num,
                )
            )
            while i < n and raw[i] not in (" ", "\t"):
                i += 1
            continue

        i += 1  # skip '='
        if not key or not all(c.isalnum() or c in ("_", "-") for c in key):
            diagnostics.append(
                AfmDiagnostic(
                    code="invalid-attr",
                    severity="warning",
                    message=f'Invalid attribute name "{key}"',
                    file=file,
                    line=line_num,
                )
            )

        if i < n and raw[i] == '"':
            i += 1
            buf: list[str] = []
            closed = False
            while i < n:
                ch = raw[i]
                if ch == "\\" and i + 1 < n:
                    buf.append(raw[i + 1])
                    i += 2
                elif ch == '"':
                    i += 1
                    closed = True
                    break
                else:
                    buf.append(ch)
                    i += 1
            if not closed:
                diagnostics.append(
                    AfmDiagnostic(
                        code="invalid-attr",
                        severity="warning",
                        message=f'Unterminated quoted value for attribute "{key}"',
                        file=file,
                        line=line_num,
                    )
                )
            attrs[key] = "".join(buf)
        else:
            val_start = i
            while i < n and raw[i] not in (" ", "\t"):
                i += 1
            attrs[key] = raw[val_start:i]

    return attrs


def _update_code_fence(
    line: str, state: list[Any]
) -> None:
    """Tracks Markdown fenced code blocks (``` and ~~~) with < 4 leading spaces."""
    stripped = line.lstrip(" ")
    if len(line) - len(stripped) >= 4:
        return
    if not (stripped.startswith("```") or stripped.startswith("~~~")):
        return
    ch = stripped[0]
    count = 0
    while count < len(stripped) and stripped[count] == ch:
        count += 1
    if not state[0]:
        if ch == "`" and "`" in stripped[count:]:
            return
        state[0] = True
        state[1] = ch
        state[2] = count
    elif ch == state[1] and count >= state[2] and stripped[count:].strip() == "":
        state[0] = False
        state[1] = ""
        state[2] = 0


def _match_open_fence(line: str) -> tuple[int, str, str] | None:
    if not line.startswith(":::"):
        return None
    colons = 0
    n = len(line)
    while colons < n and line[colons] == ":":
        colons += 1
    rest = line[colons:]
    if not rest or rest[0] in (" ", "\t"):
        return None
    end_type = 0
    while end_type < len(rest) and rest[end_type] not in (" ", "\t"):
        end_type += 1
    raw_type = rest[:end_type]
    if not (raw_type[0].isalpha() and all(c.isalnum() or c in ("-", "_") for c in raw_type)):
        return None
    return colons, raw_type, rest[end_type:]


def _is_close_fence(line: str, open_colons: int) -> bool:
    if not line.startswith(":::"):
        return False
    colons = 0
    n = len(line)
    while colons < n and line[colons] == ":":
        colons += 1
    return colons >= open_colons and line[colons:].strip() == ""


def _normalize_lines(text: str) -> list[str]:
    if text.startswith("\ufeff"):
        text = text[1:]
    if not text:
        return []
    return text.replace("\r\n", "\n").replace("\r", "\n").split("\n")


def parse_afm(
    text: str,
    *,
    file: str | None = None,
    active_paths: Sequence[str] | None = None,
    active_phase: str | None = None,
    max_author: str | None = None,
) -> AfmDocument:
    lines = _normalize_lines(text)
    fm, start_idx = _parse_frontmatter(lines, max_author=max_author)

    blocks: list[AfmBlock] = []
    prose: list[AfmProseSegment] = []
    diagnostics: list[AfmDiagnostic] = []
    skipped_blocks = 0

    prose_buf: list[str] = []
    prose_start = -1

    in_block = False
    open_colons = 0
    block_type = "data"
    block_raw_type = ""
    block_attrs: dict[str, str] = {}
    block_start = 0
    block_skip = False
    block_buf: list[str] = []

    code_fence: list[Any] = [False, "", 0]
    has_scope_filter = active_paths is not None or active_phase is not None

    def flush_prose(end_line: int) -> None:
        nonlocal prose_start
        if prose_buf:
            joined = "\n".join(prose_buf).strip()
            if joined:
                prose.append(
                    AfmProseSegment(
                        body=joined,
                        start_line=prose_start,
                        end_line=end_line,
                        file=file,
                    )
                )
            prose_buf.clear()
        prose_start = -1

    for idx in range(start_idx, len(lines)):
        line = lines[idx]
        line_num = idx + 1

        _update_code_fence(line, code_fence)

        if not in_block:
            if not code_fence[0]:
                opened = _match_open_fence(line)
                if opened is not None:
                    flush_prose(line_num - 1)
                    open_colons, block_raw_type, attr_str = opened
                    block_type = block_raw_type if block_raw_type in KNOWN_BLOCK_TYPES else "data"
                    block_attrs = _parse_attrs(attr_str, line_num, file, diagnostics)
                    block_start = line_num
                    eff_scope = block_attrs.get("scope") or fm.scope
                    block_skip = has_scope_filter and not matches_scope(
                        eff_scope, active_paths, active_phase
                    )
                    block_buf.clear()
                    in_block = True
                    continue

            if prose_start == -1 and line.strip():
                prose_start = line_num
            if prose_start != -1:
                prose_buf.append(line)
        else:
            if not code_fence[0] and _is_close_fence(line, open_colons):
                if block_skip:
                    skipped_blocks += 1
                else:
                    blocks.append(
                        AfmBlock(
                            type=block_type,
                            raw_type=block_raw_type,
                            attrs=block_attrs,
                            body="\n".join(block_buf),
                            start_line=block_start,
                            end_line=line_num,
                            file=file,
                        )
                    )
                in_block = False
                block_buf.clear()
            elif not block_skip:
                block_buf.append(line)

    if in_block:
        diagnostics.append(
            AfmDiagnostic(
                code="unclosed-block",
                severity="error",
                message=f'Unclosed :::{block_raw_type} block starting at line {block_start}',
                file=file,
                line=block_start,
            )
        )
        if not block_skip:
            blocks.append(
                AfmBlock(
                    type=block_type,
                    raw_type=block_raw_type,
                    attrs=block_attrs,
                    body="\n".join(block_buf),
                    start_line=block_start,
                    end_line=len(lines),
                    file=file,
                )
            )
    else:
        flush_prose(len(lines))

    return AfmDocument(
        frontmatter=fm,
        blocks=blocks,
        prose=prose,
        diagnostics=diagnostics,
        skipped_blocks=skipped_blocks,
        file=file,
    )


def index_afm(
    text: str,
    *,
    file: str | None = None,
    max_author: str | None = None,
) -> AfmIndex:
    """Zero-body progressive-disclosure metadata scan."""
    byte_length = len(text.encode("utf-8"))
    lines = _normalize_lines(text)
    fm, start_idx = _parse_frontmatter(lines, max_author=max_author)

    blocks: list[AfmIndexBlock] = []
    diag_sink: list[AfmDiagnostic] = []

    in_block = False
    open_colons = 0
    block_type = "data"
    block_raw_type = ""
    block_attrs: dict[str, str] = {}
    block_start = 0
    body_chars = 0
    body_lines = 0
    code_fence: list[Any] = [False, "", 0]

    for idx in range(start_idx, len(lines)):
        line = lines[idx]
        line_num = idx + 1
        _update_code_fence(line, code_fence)

        if not in_block:
            if not code_fence[0]:
                opened = _match_open_fence(line)
                if opened is not None:
                    open_colons, block_raw_type, attr_str = opened
                    block_type = block_raw_type if block_raw_type in KNOWN_BLOCK_TYPES else "data"
                    block_attrs = _parse_attrs(attr_str, line_num, file, diag_sink)
                    block_start = line_num
                    body_chars = 0
                    body_lines = 0
                    in_block = True
        else:
            if not code_fence[0] and _is_close_fence(line, open_colons):
                total_chars = body_chars + max(0, body_lines - 1)
                blocks.append(
                    AfmIndexBlock(
                        type=block_type,
                        raw_type=block_raw_type,
                        id=block_attrs.get("id"),
                        authority=block_attrs.get("authority"),
                        level=block_attrs.get("level"),
                        scope=block_attrs.get("scope") or fm.scope,
                        source=block_attrs.get("source"),
                        confidence=block_attrs.get("confidence"),
                        expires=block_attrs.get("expires"),
                        for_rule=block_attrs.get("for"),
                        start_line=block_start,
                        end_line=line_num,
                        body_chars=total_chars,
                    )
                )
                in_block = False
            else:
                body_chars += len(line)
                body_lines += 1

    return AfmIndex(
        file=file,
        frontmatter=fm,
        blocks=blocks,
        line_count=len(lines),
        byte_length=byte_length,
    )

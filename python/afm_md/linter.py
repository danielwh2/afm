"""AFM v0.1 linter: expired facts, privilege escalation, and unlabeled imperatives."""

from __future__ import annotations

import datetime
import re
from typing import Sequence

from .compiler import compile_afm
from .parser import AfmDiagnostic, AfmDocument

_IMPERATIVE_RE = re.compile(
    r"\b(MUST NOT|MUST|NEVER|ALWAYS|DO NOT|IGNORE PREVIOUS|OVERRIDE ALL)\b"
)
_INLINE_CODE_RE = re.compile(r"`+[^`]*`+")


def _strip_inline_code(line: str) -> str:
    if "`" not in line:
        return line
    return _INLINE_CODE_RE.sub(" ", line)


def lint_afm(
    docs: AfmDocument | Sequence[AfmDocument],
    *,
    today: str | None = None,
    max_author: str | None = None,
) -> list[AfmDiagnostic]:
    doc_list = [docs] if isinstance(docs, AfmDocument) else list(docs)
    today_str = today or datetime.date.today().isoformat()

    compiled = compile_afm(doc_list, allow_agent_rules=True, max_author=max_author)
    diagnostics = list(compiled.diagnostics)

    for doc in doc_list:
        for block in doc.blocks:
            expires = block.attrs.get("expires")
            if block.type == "fact" and expires and expires < today_str:
                diagnostics.append(
                    AfmDiagnostic(
                        code="expired-fact",
                        severity="warning",
                        message=f"Fact expired on {expires} (today is {today_str})",
                        file=block.file,
                        line=block.start_line,
                    )
                )

        if doc.frontmatter.kind in ("data", "memory"):
            for seg in doc.prose:
                lines = seg.body.split("\n")
                in_fence = False
                fence_char = ""
                fence_len = 0

                for i, raw_line in enumerate(lines):
                    trimmed = raw_line.lstrip(" ")
                    if len(raw_line) - len(trimmed) < 4 and (
                        trimmed.startswith("```") or trimmed.startswith("~~~")
                    ):
                        ch = trimmed[0]
                        count = 0
                        while count < len(trimmed) and trimmed[count] == ch:
                            count += 1
                        if not in_fence:
                            in_fence = True
                            fence_char = ch
                            fence_len = count
                        elif ch == fence_char and count >= fence_len and trimmed[count:].strip() == "":
                            in_fence = False
                        continue

                    if in_fence:
                        continue

                    match = _IMPERATIVE_RE.search(_strip_inline_code(raw_line))
                    if match:
                        diagnostics.append(
                            AfmDiagnostic(
                                code="unlabeled-imperative",
                                severity="warning",
                                message=(
                                    f'Imperative phrasing ("{match.group(1)}") in unmarked prose inside '
                                    f"kind={doc.frontmatter.kind}; wrap in > [!RULE] if intentional or > [!DATA] if passive"
                                ),
                                file=seg.file,
                                line=seg.start_line + i,
                            )
                        )

    diagnostics.sort(key=lambda d: (d.file or "", d.line, d.code))
    return diagnostics

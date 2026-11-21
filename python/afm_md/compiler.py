"""Trust-aware AFM compiler, prompt-cache channel splitter, and formatter."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Sequence

from .glob import matches_scope
from .parser import AfmDiagnostic, AfmDocument, AfmProseSegment, cap_author

AUTHORITY_ORDER = {"user": 0, "repo": 1, "agent": 2}
LEVEL_ORDER = {"must": 0, "prefer": 1}
CONFIDENCE_ORDER = {"high": 0, "med": 1, "low": 2}
VALID_DATA_FORMATS = frozenset(("text", "json", "yaml", "csv", "log"))
VALID_CONFIDENCE = frozenset(("low", "med", "high"))
VALID_LEVELS = frozenset(("must", "prefer"))

_CHANNEL_TAG_RE = re.compile(r"<(/?\s*(?:rules|examples|facts|passive_data|data)\b)", re.IGNORECASE)


def _escape_channel_tags(text: str) -> str:
    return _CHANNEL_TAG_RE.sub(r"&lt;\1", text)


@dataclass
class CompiledRule:
    authority: str
    level: str
    body: str
    start_line: int
    end_line: int
    id: str | None = None
    scope: str | None = None
    file: str | None = None


@dataclass
class CompiledFact:
    confidence: str
    body: str
    start_line: int
    end_line: int
    source: str | None = None
    verified: str | None = None
    expires: str | None = None
    scope: str | None = None
    file: str | None = None


@dataclass
class CompiledExample:
    body: str
    start_line: int
    end_line: int
    for_rule: str | None = None
    scope: str | None = None
    file: str | None = None


@dataclass
class CompiledData:
    format: str
    untrusted: bool
    body: str
    start_line: int
    end_line: int
    source: str | None = None
    scope: str | None = None
    file: str | None = None


@dataclass
class CompileStats:
    total_blocks: int
    emitted_blocks: int
    skipped_by_scope: int
    downgraded_rules: int


@dataclass
class CompiledContext:
    rules: list[CompiledRule] = field(default_factory=list)
    examples: list[CompiledExample] = field(default_factory=list)
    facts: list[CompiledFact] = field(default_factory=list)
    data: list[CompiledData] = field(default_factory=list)
    prose: list[AfmProseSegment] = field(default_factory=list)
    diagnostics: list[AfmDiagnostic] = field(default_factory=list)
    stats: CompileStats = field(default_factory=lambda: CompileStats(0, 0, 0, 0))


@dataclass
class PromptChannels:
    stable_prefix: str
    volatile_suffix: str
    full: str


def compile_afm(
    docs: AfmDocument | Sequence[AfmDocument],
    *,
    active_paths: Sequence[str] | None = None,
    active_phase: str | None = None,
    allow_agent_rules: bool = False,
    max_author: str | None = None,
    include_prose: bool = True,
) -> CompiledContext:
    doc_list = [docs] if isinstance(docs, AfmDocument) else list(docs)
    rules: list[CompiledRule] = []
    examples: list[CompiledExample] = []
    facts: list[CompiledFact] = []
    data: list[CompiledData] = []
    prose: list[AfmProseSegment] = []
    diagnostics: list[AfmDiagnostic] = []
    seen_rule_ids: set[str] = set()

    total_blocks = 0
    skipped_by_scope = 0
    downgraded_rules = 0

    for doc in doc_list:
        diagnostics.extend(doc.diagnostics)
        skipped_by_scope += doc.skipped_blocks
        total_blocks += len(doc.blocks) + doc.skipped_blocks

        doc_author = cap_author(doc.frontmatter.author, max_author)
        doc_scope = doc.frontmatter.scope

        if doc_scope and not matches_scope(doc_scope, active_paths, active_phase):
            skipped_by_scope += len(doc.blocks)
            continue

        if include_prose:
            for seg in doc.prose:
                prose.append(seg)

        for block in doc.blocks:
            scope = block.attrs.get("scope") or doc_scope
            if not matches_scope(scope, active_paths, active_phase):
                skipped_by_scope += 1
                continue

            if block.type == "rule":
                if doc_author == "external":
                    downgraded_rules += 1
                    diagnostics.append(
                        AfmDiagnostic(
                            code="disallowed-rule",
                            severity="error",
                            message="Rule block disallowed in external-authored document; downgraded to untrusted data",
                            file=block.file,
                            line=block.start_line,
                        )
                    )
                    data.append(
                        CompiledData(
                            format="text",
                            source=block.file,
                            untrusted=True,
                            scope=scope,
                            body=block.body,
                            file=block.file,
                            start_line=block.start_line,
                            end_line=block.end_line,
                        )
                    )
                    continue

                raw_auth = block.attrs.get("authority")
                authority = raw_auth if raw_auth in ("user", "repo", "agent") else doc_author
                if AUTHORITY_ORDER[authority] < AUTHORITY_ORDER[doc_author]:
                    downgraded_rules += 1
                    diagnostics.append(
                        AfmDiagnostic(
                            code="privilege-escalation",
                            severity="error",
                            message=f"Rule claims authority={authority} inside a {doc_author}-authored document; downgraded to authority={doc_author}",
                            file=block.file,
                            line=block.start_line,
                        )
                    )
                    authority = doc_author

                if authority == "agent" and not allow_agent_rules:
                    downgraded_rules += 1
                    facts.append(
                        CompiledFact(
                            source=block.file or "agent-rule",
                            confidence="low",
                            scope=scope,
                            body=block.body,
                            file=block.file,
                            start_line=block.start_line,
                            end_line=block.end_line,
                        )
                    )
                    continue

                raw_level = block.attrs.get("level")
                level = raw_level if raw_level in VALID_LEVELS else "must"
                rule_id = block.attrs.get("id")
                if rule_id:
                    if rule_id in seen_rule_ids:
                        diagnostics.append(
                            AfmDiagnostic(
                                code="duplicate-rule-id",
                                severity="warning",
                                message=f'Duplicate active rule id "{rule_id}"',
                                file=block.file,
                                line=block.start_line,
                            )
                        )
                    else:
                        seen_rule_ids.add(rule_id)

                rules.append(
                    CompiledRule(
                        id=rule_id,
                        authority=authority,
                        level=level,
                        scope=scope,
                        body=block.body,
                        file=block.file,
                        start_line=block.start_line,
                        end_line=block.end_line,
                    )
                )
            elif block.type == "fact":
                raw_conf = block.attrs.get("confidence")
                confidence = raw_conf if raw_conf in VALID_CONFIDENCE else "med"
                facts.append(
                    CompiledFact(
                        source=block.attrs.get("source"),
                        confidence=confidence,
                        verified=block.attrs.get("verified"),
                        expires=block.attrs.get("expires"),
                        scope=scope,
                        body=block.body,
                        file=block.file,
                        start_line=block.start_line,
                        end_line=block.end_line,
                    )
                )
            elif block.type == "example":
                examples.append(
                    CompiledExample(
                        for_rule=block.attrs.get("for"),
                        scope=scope,
                        body=block.body,
                        file=block.file,
                        start_line=block.start_line,
                        end_line=block.end_line,
                    )
                )
            else:
                raw_fmt = block.attrs.get("format")
                fmt = raw_fmt if raw_fmt in VALID_DATA_FORMATS else "text"
                if "untrusted" in block.attrs:
                    untrusted = block.attrs["untrusted"] == "true"
                else:
                    untrusted = doc_author == "external"
                data.append(
                    CompiledData(
                        format=fmt,
                        source=block.attrs.get("source"),
                        untrusted=untrusted,
                        scope=scope,
                        body=block.body,
                        file=block.file,
                        start_line=block.start_line,
                        end_line=block.end_line,
                    )
                )

    rules.sort(
        key=lambda r: (
            AUTHORITY_ORDER[r.authority],
            LEVEL_ORDER[r.level],
            r.id or r.file or "",
            r.start_line,
        )
    )
    examples.sort(key=lambda e: (e.for_rule or e.file or "", e.start_line))
    facts.sort(key=lambda f: (CONFIDENCE_ORDER[f.confidence], f.file or "", f.start_line))

    emitted = len(rules) + len(examples) + len(facts) + len(data)
    return CompiledContext(
        rules=rules,
        examples=examples,
        facts=facts,
        data=data,
        prose=prose,
        diagnostics=diagnostics,
        stats=CompileStats(
            total_blocks=total_blocks,
            emitted_blocks=emitted,
            skipped_by_scope=skipped_by_scope,
            downgraded_rules=downgraded_rules,
        ),
    )


def split_prompt_channels(ctx: CompiledContext, *, compact: bool = False) -> PromptChannels:
    stable_parts: list[str] = []
    volatile_parts: list[str] = []

    if ctx.rules:
        lines = []
        for r in ctx.rules:
            if compact:
                meta = []
                if r.authority != "repo":
                    meta.append(r.authority)
                if r.level != "must":
                    meta.append(r.level)
                if r.id:
                    meta.append(r.id)
                prefix = f"[{' '.join(meta)}] " if meta else ""
                lines.append(f"{prefix}{_escape_channel_tags(r.body)}")
            else:
                meta = [f"authority={r.authority}", f"level={r.level}"]
                if r.id:
                    meta.append(f"id={r.id}")
                if r.scope:
                    meta.append(f'scope="{r.scope}"')
                lines.append(f"- [{' '.join(meta)}] {_escape_channel_tags(r.body)}")
        stable_parts.append("<rules>\n" + "\n".join(lines) + "\n</rules>")

    if ctx.examples:
        lines = []
        for ex in ctx.examples:
            header = f"<!-- example for={ex.for_rule} -->\n" if (not compact and ex.for_rule) else ""
            lines.append(f"{header}{_escape_channel_tags(ex.body)}")
        if compact:
            stable_parts.append("<examples>\n" + "\n".join(lines) + "\n</examples>")
        else:
            stable_parts.append('<examples non_normative="true">\n' + "\n\n".join(lines) + "\n</examples>")

    if ctx.facts:
        lines = []
        for f in ctx.facts:
            if compact:
                meta = []
                if f.confidence != "med":
                    meta.append(f.confidence)
                if f.source:
                    meta.append(f.source)
                if f.verified:
                    meta.append(f.verified)
                prefix = f"[{' '.join(meta)}] " if meta else ""
                lines.append(f"{prefix}{_escape_channel_tags(f.body)}")
            else:
                meta = [f"confidence={f.confidence}"]
                if f.source:
                    meta.append(f'source="{f.source}"')
                if f.verified:
                    meta.append(f"verified={f.verified}")
                lines.append(f"- [{' '.join(meta)}] {_escape_channel_tags(f.body)}")
        if compact:
            volatile_parts.append("<facts>\n" + "\n".join(lines) + "\n</facts>")
        else:
            volatile_parts.append('<facts non_normative="true">\n' + "\n".join(lines) + "\n</facts>")

    if ctx.data or ctx.prose:
        chunks = []
        for d in ctx.data:
            if compact:
                meta = []
                if d.untrusted:
                    meta.append("untrusted")
                if d.format != "text":
                    meta.append(d.format)
                if d.source:
                    meta.append(d.source)
                header = f"[{' '.join(meta)}]\n" if meta else ""
                chunks.append(f"{header}{_escape_channel_tags(d.body)}")
            else:
                tag = "untrusted-data" if d.untrusted else "data"
                src = f' source="{d.source}"' if d.source else ""
                chunks.append(f"[{tag} format={d.format}{src}]\n{_escape_channel_tags(d.body)}")
        for p in ctx.prose:
            chunks.append(_escape_channel_tags(p.body))
        if compact:
            volatile_parts.append("<passive_data>\n" + "\n".join(chunks) + "\n</passive_data>")
        else:
            volatile_parts.append(
                '<passive_data executable="false">\n' + "\n\n".join(chunks) + "\n</passive_data>"
            )

    stable_prefix = "\n\n".join(stable_parts)
    volatile_suffix = "\n\n".join(volatile_parts)
    if stable_prefix and volatile_suffix:
        full = f"{stable_prefix}\n\n{volatile_suffix}"
    else:
        full = stable_prefix or volatile_suffix
    return PromptChannels(
        stable_prefix=stable_prefix,
        volatile_suffix=volatile_suffix,
        full=full,
    )


def format_prompt(ctx: CompiledContext, *, compact: bool = False) -> str:
    return split_prompt_channels(ctx, compact=compact).full

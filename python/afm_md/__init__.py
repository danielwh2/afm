"""Agent-Flavored Markdown (afm/0.1) — zero-dependency Python reference implementation."""

from .compiler import (
    CompiledContext,
    CompiledData,
    CompiledExample,
    CompiledFact,
    CompiledRule,
    CompileStats,
    PromptChannels,
    compile_afm,
    format_prompt,
    split_prompt_channels,
)
from .glob import match_glob, matches_scope
from .linter import lint_afm
from .parser import (
    AfmBlock,
    AfmDiagnostic,
    AfmDocument,
    AfmFrontmatter,
    AfmIndex,
    AfmIndexBlock,
    AfmProseSegment,
    cap_author,
    index_afm,
    parse_afm,
)
from .serializer import append_block, min_safe_colons, serialize_block, serialize_document

__all__ = [
    "AfmBlock",
    "AfmDiagnostic",
    "AfmDocument",
    "AfmFrontmatter",
    "AfmIndex",
    "AfmIndexBlock",
    "AfmProseSegment",
    "CompileStats",
    "CompiledContext",
    "CompiledData",
    "CompiledExample",
    "CompiledFact",
    "CompiledRule",
    "PromptChannels",
    "append_block",
    "cap_author",
    "compile_afm",
    "format_prompt",
    "index_afm",
    "lint_afm",
    "match_glob",
    "matches_scope",
    "min_safe_colons",
    "parse_afm",
    "serialize_block",
    "serialize_document",
    "split_prompt_channels",
]

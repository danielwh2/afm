"""Linear-time, ReDoS-proof glob and phase scope matcher for AFM."""

from __future__ import annotations

from functools import lru_cache
from typing import Sequence


def _match_segment(pattern: str, text: str) -> bool:
    pi = ti = 0
    star_pi = star_ti = -1
    plen, tlen = len(pattern), len(text)

    while ti < tlen:
        if pi < plen and (pattern[pi] == "?" or pattern[pi] == text[ti]):
            pi += 1
            ti += 1
        elif pi < plen and pattern[pi] == "*":
            star_pi = pi
            pi += 1
            star_ti = ti
        elif star_pi != -1:
            pi = star_pi + 1
            star_ti += 1
            ti = star_ti
        else:
            return False

    while pi < plen and pattern[pi] == "*":
        pi += 1
    return pi == plen


def match_glob(pattern: str, path: str) -> bool:
    """Iterative segment-level glob matcher supporting ``**``, ``*``, and ``?``."""
    norm_pattern = pattern.lstrip("/")
    norm_path = path.lstrip("/")
    if norm_pattern in ("*", "**"):
        return True

    p_segs = norm_pattern.split("/")
    t_segs = norm_path.split("/")
    pi = ti = 0
    glob_pi = glob_ti = -1
    plen, tlen = len(p_segs), len(t_segs)

    while ti < tlen:
        if pi < plen and p_segs[pi] == "**":
            glob_pi = pi
            pi += 1
            glob_ti = ti
        elif pi < plen and _match_segment(p_segs[pi], t_segs[ti]):
            pi += 1
            ti += 1
        elif glob_pi != -1:
            pi = glob_pi + 1
            glob_ti += 1
            ti = glob_ti
        else:
            return False

    while pi < plen and p_segs[pi] == "**":
        pi += 1
    return pi == plen


@lru_cache(maxsize=4096)
def _parse_scope(scope: str) -> tuple[tuple[str, ...], tuple[str, ...], tuple[str, ...]]:
    pos: list[str] = []
    neg: list[str] = []
    phases: list[str] = []
    for raw in scope.split(","):
        tok = raw.strip()
        if not tok:
            continue
        if tok.startswith("phase:"):
            phases.append(tok[6:])
        elif tok.startswith("!"):
            item = tok[1:].strip()
            if item:
                neg.append(item)
        else:
            pos.append(tok)
    return tuple(pos), tuple(neg), tuple(phases)


def matches_scope(
    scope: str | None,
    active_paths: Sequence[str] | None = None,
    active_phase: str | None = None,
) -> bool:
    if not scope or scope in ("*", "**"):
        return True

    pos, neg, phases = _parse_scope(scope)

    if phases:
        if not active_phase or active_phase not in phases:
            return False

    if pos or neg:
        if active_paths is None:
            return True
        if len(active_paths) == 0:
            return False
        for path in active_paths:
            pos_ok = not pos or any(match_glob(pat, path) for pat in pos)
            if not pos_ok:
                continue
            if not any(match_glob(pat, path) for pat in neg):
                return True
        return False

    return True

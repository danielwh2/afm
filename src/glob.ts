/**
 * Linear-time, ReDoS-proof glob & phase scope matcher for AFM.
 *
 * Supports:
 * - Wildcards: `*` (single segment), `**` (zero or more segments), `?` (single non-slash char)
 * - Phase scopes: `phase:<name>`
 * - Comma-separated multi-scopes: `src/audio/**,src/synth/**`
 * - Negations: `src/**,!src/generated/**`
 * - Combined path + phase: `src/audio/**,phase:review` (both path and phase must match)
 */

/**
 * Iterative O(n*m) wildcard matcher for a single path segment (no `/` in text).
 * Zero regexes => immune to catastrophic backtracking (ReDoS).
 */
function matchSegment(pattern: string, text: string): boolean {
  let pi = 0;
  let ti = 0;
  let starPi = -1;
  let starTi = -1;

  while (ti < text.length) {
    if (pi < pattern.length && (pattern[pi] === "?" || pattern[pi] === text[ti])) {
      pi++;
      ti++;
    } else if (pi < pattern.length && pattern[pi] === "*") {
      starPi = pi++;
      starTi = ti;
    } else if (starPi !== -1) {
      pi = starPi + 1;
      ti = ++starTi;
    } else {
      return false;
    }
  }

  while (pi < pattern.length && pattern[pi] === "*") pi++;
  return pi === pattern.length;
}

/**
 * Iterative segment-level glob matcher supporting `**`, `*`, and `?`.
 * Guaranteed polynomial / linear in practice, zero regex compilation.
 */
export function matchGlob(pattern: string, path: string): boolean {
  const normPattern = pattern.replace(/^\/+/, "");
  const normPath = path.replace(/^\/+/, "");
  if (normPattern === "*" || normPattern === "**") return true;

  const pSegs = normPattern.split("/");
  const tSegs = normPath.split("/");

  let pi = 0;
  let ti = 0;
  let globStarPi = -1;
  let globStarTi = -1;

  while (ti < tSegs.length) {
    if (pi < pSegs.length && pSegs[pi] === "**") {
      globStarPi = pi++;
      globStarTi = ti;
    } else if (pi < pSegs.length && matchSegment(pSegs[pi]!, tSegs[ti]!)) {
      pi++;
      ti++;
    } else if (globStarPi !== -1) {
      pi = globStarPi + 1;
      ti = ++globStarTi;
    } else {
      return false;
    }
  }

  while (pi < pSegs.length && pSegs[pi] === "**") pi++;
  return pi === pSegs.length;
}

interface ParsedScope {
  positivePaths: string[];
  negativePaths: string[];
  phases: string[];
}

const parsedScopeCache = new Map<string, ParsedScope>();

function parseScope(scope: string): ParsedScope {
  const cached = parsedScopeCache.get(scope);
  if (cached) return cached;

  const positivePaths: string[] = [];
  const negativePaths: string[] = [];
  const phases: string[] = [];

  const tokens = scope.split(",");
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!.trim();
    if (!tok) continue;
    if (tok.startsWith("phase:")) {
      phases.push(tok.slice(6));
    } else if (tok.startsWith("!")) {
      const neg = tok.slice(1).trim();
      if (neg) negativePaths.push(neg);
    } else {
      positivePaths.push(tok);
    }
  }

  const parsed: ParsedScope = { positivePaths, negativePaths, phases };
  if (parsedScopeCache.size < 4096) {
    parsedScopeCache.set(scope, parsed);
  }
  return parsed;
}

export function matchesScope(
  scope: string | undefined,
  activePaths?: string[],
  activePhase?: string,
): boolean {
  if (!scope || scope === "*" || scope === "**") return true;

  const { positivePaths, negativePaths, phases } = parseScope(scope);

  // 1. Phase check (if scope specifies any phase:<name>)
  if (phases.length > 0) {
    if (!activePhase || !phases.includes(activePhase)) return false;
  }

  // 2. Path check (if scope specifies any positive or negative path globs)
  if (positivePaths.length > 0 || negativePaths.length > 0) {
    if (!activePaths) {
      // Caller didn't constrain activePaths -> include path-scoped blocks
      return true;
    }
    if (activePaths.length === 0) return false;

    for (let i = 0; i < activePaths.length; i++) {
      const p = activePaths[i]!;
      const posOk =
        positivePaths.length === 0 ||
        positivePaths.some((pat) => matchGlob(pat, p));
      if (!posOk) continue;

      const excluded = negativePaths.some((pat) => matchGlob(pat, p));
      if (!excluded) return true;
    }
    return false;
  }

  return true;
}

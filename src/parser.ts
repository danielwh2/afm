import { matchesScope } from "./glob.js";
import type {
  AfmDiagnostic,
  AfmDocument,
  AfmFrontmatter,
  AfmIndex,
  AfmIndexBlock,
  AfmProseSegment,
  AfmRawBlock,
  AuthorKind,
  BlockType,
  DocumentKind,
  ParseOptions,
} from "./types.js";

const VALID_KINDS = new Set<DocumentKind>(["data", "memory", "handoff", "rules"]);
const VALID_AUTHORS = new Set<AuthorKind>(["user", "repo", "agent", "external"]);
const VALID_TYPES = new Set<BlockType>(["rule", "fact", "data", "example"]);

const AUTHOR_TRUST_RANK: Record<AuthorKind, number> = {
  user: 0,
  repo: 1,
  agent: 2,
  external: 3,
};

/**
 * Caps a claimed document author against a harness-supplied trust boundary.
 * Higher rank number = lower trust (external=3 is least trusted).
 */
export function capAuthor(
  claimed: AuthorKind,
  maxAuthor?: AuthorKind,
): AuthorKind {
  if (!maxAuthor) return claimed;
  return AUTHOR_TRUST_RANK[claimed] < AUTHOR_TRUST_RANK[maxAuthor]
    ? maxAuthor
    : claimed;
}

/**
 * Parses optional leading backtick shorthand (e.g. `` `src/audio/**` ``)
 * followed by flat space-separated key=value or key="quoted value" attributes.
 */
function parseHeaderMeta(
  raw: string,
  blockType: BlockType,
  line: number,
  file: string | undefined,
  diagnostics: AfmDiagnostic[],
): Record<string, string> {
  const attrs: Record<string, string> = {};
  const len = raw.length;
  let i = 0;

  while (i < len && (raw.charCodeAt(i) === 32 || raw.charCodeAt(i) === 9)) i++;

  // Optional positional backtick shorthand: `value`
  let positional: string | undefined;
  if (i < len && raw.charCodeAt(i) === 96) {
    const close = raw.indexOf("`", i + 1);
    if (close !== -1) {
      positional = raw.slice(i + 1, close);
      i = close + 1;
    } else {
      diagnostics.push({
        code: "invalid-attr",
        severity: "error",
        message: `Unterminated backtick shorthand near "${raw.slice(i).trim()}"`,
        file,
        line,
      });
      i = len;
    }
  }

  while (i < len) {
    while (i < len && (raw.charCodeAt(i) === 32 || raw.charCodeAt(i) === 9)) i++;
    if (i >= len) break;

    const keyStart = i;
    while (i < len) {
      const c = raw.charCodeAt(i);
      const isKeyChar =
        (c >= 97 && c <= 122) ||
        (c >= 48 && c <= 57) ||
        c === 95 ||
        c === 45;
      if (!isKeyChar) break;
      i++;
    }

    const key = raw.slice(keyStart, i);
    if (!key || i >= len || raw.charCodeAt(i) !== 61) {
      diagnostics.push({
        code: "invalid-attr",
        severity: "error",
        message: `Malformed attribute near "${raw.slice(keyStart).trim()}"`,
        file,
        line,
      });
      while (i < len && raw.charCodeAt(i) !== 32 && raw.charCodeAt(i) !== 9) i++;
      continue;
    }

    i++; // consume '='
    if (i >= len) {
      diagnostics.push({
        code: "invalid-attr",
        severity: "error",
        message: `Missing value for attribute "${key}"`,
        file,
        line,
      });
      break;
    }

    if (raw.charCodeAt(i) === 34) {
      i++; // consume opening '"'
      let val = "";
      let closed = false;
      while (i < len) {
        const ch = raw[i]!;
        if (ch === "\\" && i + 1 < len) {
          val += raw[i + 1]!;
          i += 2;
          continue;
        }
        if (ch === '"') {
          i++;
          closed = true;
          break;
        }
        val += ch;
        i++;
      }
      if (!closed) {
        diagnostics.push({
          code: "invalid-attr",
          severity: "error",
          message: `Unterminated quoted value for attribute "${key}"`,
          file,
          line,
        });
      }
      attrs[key] = val;
    } else {
      const valStart = i;
      while (i < len && raw.charCodeAt(i) !== 32 && raw.charCodeAt(i) !== 9) i++;
      const val = raw.slice(valStart, i);
      if (!val || val.includes('"')) {
        diagnostics.push({
          code: "invalid-attr",
          severity: "error",
          message: `Invalid bare value for attribute "${key}"`,
          file,
          line,
        });
      }
      attrs[key] = val;
    }
  }

  if (positional !== undefined) {
    if (blockType === "rule" && attrs.scope === undefined) {
      attrs.scope = positional;
    } else if (
      (blockType === "fact" || blockType === "data") &&
      attrs.source === undefined
    ) {
      attrs.source = positional;
    } else if (blockType === "example" && attrs.for === undefined) {
      attrs.for = positional;
    }
  }

  return attrs;
}

/**
 * Matches a column-0 AFM callout opening line:
 *   > [!TYPE] [`shorthand`] [key=value ...]
 * Returns null if the line is a regular blockquote or not a callout header.
 */
function matchCalloutHeader(
  line: string,
): { rawType: string; resolvedType: BlockType; metaRaw: string } | null {
  if (line.charCodeAt(0) !== 62) return null; // '>'
  let i = 1;
  while (i < line.length && (line.charCodeAt(i) === 32 || line.charCodeAt(i) === 9)) {
    i++;
  }
  if (line.charCodeAt(i) !== 91 || line.charCodeAt(i + 1) !== 33) return null; // '[!'
  i += 2;

  const typeStart = i;
  const first = line.charCodeAt(i);
  const isAlpha =
    (first >= 65 && first <= 90) || (first >= 97 && first <= 122);
  if (!isAlpha) return null;
  i++;

  while (i < line.length) {
    const c = line.charCodeAt(i);
    if (
      (c >= 65 && c <= 90) ||
      (c >= 97 && c <= 122) ||
      (c >= 48 && c <= 57) ||
      c === 95 ||
      c === 45
    ) {
      i++;
    } else {
      break;
    }
  }

  if (line.charCodeAt(i) !== 93) return null; // ']'
  const rawType = line.slice(typeStart, i).toLowerCase();
  i++; // consume ']'

  if (i < line.length) {
    const after = line.charCodeAt(i);
    if (after !== 32 && after !== 9) return null;
  }

  const resolvedType: BlockType = VALID_TYPES.has(rawType as BlockType)
    ? (rawType as BlockType)
    : "data";

  return { rawType, resolvedType, metaRaw: line.slice(i) };
}

/**
 * Strips one leading `>` and at most one following space from a callout body line.
 */
function stripCalloutPrefix(line: string): string {
  if (line.length <= 1) return "";
  return line.charCodeAt(1) === 32 ? line.slice(2) : line.slice(1);
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      return trimmed.slice(1, -1).replace(/\\(["\\])/g, "$1");
    }
    if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
      return trimmed.slice(1, -1).replace(/''/g, "'");
    }
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      const inner = trimmed.slice(1, -1);
      return inner
        .split(",")
        .map((item) => unquoteYamlScalar(item))
        .filter((item) => item.length > 0)
        .join(",");
    }
  }
  const hashIdx = trimmed.indexOf(" #");
  return (hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed).trim();
}

function isOnlySpaces(line: string, from: number): boolean {
  for (let i = from; i < line.length; i++) {
    const c = line.charCodeAt(i);
    if (c !== 32 && c !== 9) return false;
  }
  return true;
}

interface FenceState {
  inCodeFence: boolean;
  codeFenceChar: number;
  codeFenceLen: number;
}

function updateCodeFenceState(line: string, state: FenceState): void {
  const firstChar = line.charCodeAt(0);
  if (firstChar !== 96 && firstChar !== 126 && firstChar !== 32) return;

  let leadSpaces = 0;
  while (leadSpaces < 4 && line.charCodeAt(leadSpaces) === 32) leadSpaces++;
  if (leadSpaces >= 4) return;

  const ch = line.charCodeAt(leadSpaces);
  if (ch !== 96 && ch !== 126) return;

  let count = 0;
  while (line.charCodeAt(leadSpaces + count) === ch) count++;
  if (count < 3) return;

  if (!state.inCodeFence) {
    if (ch === 126 || line.indexOf("`", leadSpaces + count) === -1) {
      state.inCodeFence = true;
      state.codeFenceChar = ch;
      state.codeFenceLen = count;
    }
  } else if (
    ch === state.codeFenceChar &&
    count >= state.codeFenceLen &&
    isOnlySpaces(line, leadSpaces + count)
  ) {
    state.inCodeFence = false;
    state.codeFenceChar = 0;
    state.codeFenceLen = 0;
  }
}

function parseFrontmatterSection(
  input: string,
  maxAuthor?: AuthorKind,
): { frontmatter: AfmFrontmatter; startPos: number; startLine: number } {
  const frontmatter: AfmFrontmatter = {
    kind: "data",
    author: "external",
    hasFrontmatter: false,
  };

  let pos = input.charCodeAt(0) === 0xfeff ? 1 : 0; // Strip UTF-8 BOM
  const len = input.length;

  const sliceLine = (): { line: string; nextPos: number } | null => {
    if (pos >= len) return null;
    const nl = input.indexOf("\n", pos);
    if (nl === -1) {
      const raw = input.slice(pos);
      return {
        line: raw.endsWith("\r") ? raw.slice(0, -1) : raw,
        nextPos: len,
      };
    }
    const raw = input.slice(pos, nl);
    return {
      line: raw.endsWith("\r") ? raw.slice(0, -1) : raw,
      nextPos: nl + 1,
    };
  };

  const first = sliceLine();
  if (!first || first.line !== "---") {
    frontmatter.author = capAuthor(frontmatter.author, maxAuthor);
    return { frontmatter, startPos: pos, startLine: 0 };
  }

  const savedPos = pos;
  pos = first.nextPos;
  let lineNum = 1;
  let foundClose = false;
  const fmLines: string[] = [];

  while (true) {
    const next = sliceLine();
    if (!next) break;
    pos = next.nextPos;
    lineNum++;
    if (next.line === "---" || next.line === "...") {
      foundClose = true;
      break;
    }
    fmLines.push(next.line);
  }

  if (!foundClose) {
    frontmatter.author = capAuthor(frontmatter.author, maxAuthor);
    return { frontmatter, startPos: savedPos, startLine: 0 };
  }

  frontmatter.hasFrontmatter = true;
  let extra: Record<string, string> | undefined;

  for (let i = 0; i < fmLines.length; i++) {
    const fl = fmLines[i]!.trim();
    if (!fl || fl.startsWith("#")) continue;
    const colon = fl.indexOf(":");
    if (colon === -1) continue;
    const k = fl.slice(0, colon).trim();
    const v = unquoteYamlScalar(fl.slice(colon + 1));
    if (k === "spec") frontmatter.spec = v;
    else if (k === "kind" && VALID_KINDS.has(v as DocumentKind)) {
      frontmatter.kind = v as DocumentKind;
    } else if (k === "author" && VALID_AUTHORS.has(v as AuthorKind)) {
      frontmatter.author = v as AuthorKind;
    } else if (k === "updated") frontmatter.updated = v;
    else if (k === "scope") frontmatter.scope = v;
    else if (k.length > 0) {
      if (!extra) extra = {};
      extra[k] = v;
    }
  }

  if (extra) frontmatter.extra = extra;
  frontmatter.author = capAuthor(frontmatter.author, maxAuthor);
  return { frontmatter, startPos: pos, startLine: lineNum };
}

/**
 * Single-pass O(n) scanner for Agent-Flavored Markdown (afm/0.1) callout syntax.
 * Uses indexOf('\n') without splitting the entire file into an array.
 */
export function parseAfm(input: string, options: ParseOptions = {}): AfmDocument {
  const file = options.file;
  const diagnostics: AfmDiagnostic[] = [];
  const blocks: AfmRawBlock[] = [];
  const prose: AfmProseSegment[] = [];
  let skippedBlocks = 0;

  const { frontmatter, startPos, startLine } = parseFrontmatterSection(
    input,
    options.maxAuthor,
  );

  // O(1) document-level scope fast-skip: if frontmatter declares a scope that
  // does not match the active task, skip scanning the document body entirely.
  if (
    frontmatter.scope &&
    (options.activePaths !== undefined || options.activePhase !== undefined) &&
    !matchesScope(frontmatter.scope, options.activePaths, options.activePhase)
  ) {
    return {
      frontmatter,
      blocks,
      prose,
      diagnostics,
      skippedBlocks,
      file,
    };
  }

  const len = input.length;
  let pos = startPos;
  let lineNum = startLine;

  const fenceState: FenceState = {
    inCodeFence: false,
    codeFenceChar: 0,
    codeFenceLen: 0,
  };

  let inBlock = false;
  let blockType: BlockType = "data";
  let blockRawType = "";
  let blockAttrs: Record<string, string> = {};
  let blockStartLine = 0;
  let blockEndLine = 0;
  let blockSkipped = false;
  let blockBodyLines: string[] = [];

  let proseStartLine = 0;
  let proseStartPos = -1;
  let proseEndPos = -1;

  const flushProse = (endLine: number) => {
    if (proseStartPos === -1 || proseEndPos <= proseStartPos) {
      proseStartPos = -1;
      proseEndPos = -1;
      proseStartLine = 0;
      return;
    }
    const rawProse = input.slice(proseStartPos, proseEndPos);
    const body = rawProse.includes("\r")
      ? rawProse.replace(/\r\n?/g, "\n").trim()
      : rawProse.trim();
    if (body.length > 0) {
      prose.push({ body, startLine: proseStartLine, endLine, file });
    }
    proseStartPos = -1;
    proseEndPos = -1;
    proseStartLine = 0;
  };

  const flushBlock = () => {
    if (!inBlock) return;
    if (!blockSkipped) {
      blocks.push({
        type: blockType,
        rawType: blockRawType,
        attrs: blockAttrs,
        body: blockBodyLines.join("\n").trim(),
        startLine: blockStartLine,
        endLine: blockEndLine,
        file,
      });
    }
    inBlock = false;
    blockSkipped = false;
    blockBodyLines = [];
  };

  const hasScopeFilter =
    options.activePaths !== undefined || options.activePhase !== undefined;

  while (pos < len) {
    const lineStart = pos;
    const nl = input.indexOf("\n", pos);
    const lineEnd = nl === -1 ? len : nl;
    pos = nl === -1 ? len : nl + 1;
    lineNum++;

    const cleanEnd =
      lineEnd > lineStart && input.charCodeAt(lineEnd - 1) === 13
        ? lineEnd - 1
        : lineEnd;

    const c0 = lineStart < cleanEnd ? input.charCodeAt(lineStart) : 0;

    if (inBlock) {
      if (c0 === 62) {
        blockEndLine = lineNum;
        if (!blockSkipped) {
          const bodyStart =
            lineStart + 1 < cleanEnd && input.charCodeAt(lineStart + 1) === 32
              ? lineStart + 2
              : lineStart + 1;
          blockBodyLines.push(input.slice(bodyStart, cleanEnd));
        }
        continue;
      }
      flushBlock();
    }

    if (c0 === 96 || c0 === 126 || c0 === 32) {
      updateCodeFenceState(input.slice(lineStart, cleanEnd), fenceState);
    }

    if (fenceState.inCodeFence) {
      if (proseStartPos === -1) {
        proseStartPos = lineStart;
        proseStartLine = lineNum;
      }
      proseEndPos = cleanEnd;
      continue;
    }

    if (c0 === 62) {
      const line = input.slice(lineStart, cleanEnd);
      const header = matchCalloutHeader(line);
      if (header) {
        flushProse(lineNum - 1);
        const attrs =
          header.metaRaw.length > 0
            ? parseHeaderMeta(
                header.metaRaw,
                header.resolvedType,
                lineNum,
                file,
                diagnostics,
              )
            : {};

        inBlock = true;
        blockType = header.resolvedType;
        blockRawType = header.rawType;
        blockAttrs = attrs;
        blockStartLine = lineNum;
        blockEndLine = lineNum;
        blockBodyLines = [];

        if (hasScopeFilter) {
          const effectiveScope = attrs.scope ?? frontmatter.scope;
          blockSkipped = !matchesScope(
            effectiveScope,
            options.activePaths,
            options.activePhase,
          );
          if (blockSkipped) skippedBlocks++;
        } else {
          blockSkipped = false;
        }
        continue;
      }
    }

    if (proseStartPos === -1) {
      proseStartPos = lineStart;
      proseStartLine = lineNum;
    }
    proseEndPos = cleanEnd;
  }

  if (inBlock) {
    flushBlock();
  } else {
    flushProse(lineNum);
  }

  return { file, frontmatter, blocks, prose, diagnostics, skippedBlocks };
}

/**
 * Progressive-disclosure zero-body-allocation indexer.
 * Scans an AFM file in one linear pass and returns only frontmatter and block
 * metadata + line ranges so agents can decide which line ranges to read.
 */
export function indexAfm(
  input: string,
  options: { file?: string; maxAuthor?: AuthorKind } = {},
): AfmIndex {
  const file = options.file;
  const { frontmatter, startPos, startLine } = parseFrontmatterSection(
    input,
    options.maxAuthor,
  );
  const blocks: AfmIndexBlock[] = [];
  const diagnosticsSink: AfmDiagnostic[] = [];

  const len = input.length;
  let pos = startPos;
  let lineNum = startLine;

  const fenceState: FenceState = {
    inCodeFence: false,
    codeFenceChar: 0,
    codeFenceLen: 0,
  };

  let inBlock = false;
  let current: AfmIndexBlock | null = null;

  while (pos < len) {
    const lineStart = pos;
    const nl = input.indexOf("\n", pos);
    const lineEnd = nl === -1 ? len : nl;
    pos = nl === -1 ? len : nl + 1;
    lineNum++;

    const cleanEnd =
      lineEnd > lineStart && input.charCodeAt(lineEnd - 1) === 13
        ? lineEnd - 1
        : lineEnd;

    const c0 = lineStart < cleanEnd ? input.charCodeAt(lineStart) : 0;

    if (inBlock && current) {
      if (c0 === 62) {
        current.endLine = lineNum;
        const lineLen = cleanEnd - lineStart;
        const prefixLen =
          lineLen >= 2 && input.charCodeAt(lineStart + 1) === 32 ? 2 : 1;
        current.bodyChars += Math.max(0, lineLen - prefixLen) + 1;
        continue;
      }
      if (current.bodyChars > 0) current.bodyChars--;
      blocks.push(current);
      current = null;
      inBlock = false;
    }

    // Ultra-fast skip: if not a callout '>' or code fence (` ~ space), skip slicing
    if (c0 !== 62 && c0 !== 96 && c0 !== 126 && c0 !== 32) {
      continue;
    }

    const line = input.slice(lineStart, cleanEnd);
    updateCodeFenceState(line, fenceState);
    if (fenceState.inCodeFence) continue;

    if (c0 === 62) {
      const header = matchCalloutHeader(line);
      if (header) {
        const attrs =
          header.metaRaw.length > 0
            ? parseHeaderMeta(
                header.metaRaw,
                header.resolvedType,
                lineNum,
                file,
                diagnosticsSink,
              )
            : {};
        inBlock = true;
        current = {
          type: header.resolvedType,
          rawType: header.rawType,
          id: attrs.id,
          authority: attrs.authority,
          level: attrs.level,
          scope: attrs.scope ?? frontmatter.scope,
          source: attrs.source,
          confidence: attrs.confidence,
          expires: attrs.expires,
          for: attrs.for,
          startLine: lineNum,
          endLine: lineNum,
          bodyChars: 0,
        };
      }
    }
  }

  if (inBlock && current) {
    if (current.bodyChars > 0) current.bodyChars--;
    blocks.push(current);
  }

  return {
    file,
    frontmatter,
    blocks,
    lineCount: lineNum,
    byteLength: Buffer.byteLength(input, "utf8"),
  };
}

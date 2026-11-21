import { compileAfm } from "./compiler.js";
import type { AfmDiagnostic, AfmDocument, LintOptions } from "./types.js";

const IMPERATIVE_RE =
  /\b(MUST NOT|MUST|NEVER|ALWAYS|DO NOT|IGNORE PREVIOUS|OVERRIDE ALL)\b/;

/**
 * Strips inline code spans (`...`) so documenting keywords like `` `MUST` ``
 * does not trigger false-positive unlabeled-imperative warnings.
 */
function stripInlineCode(line: string): string {
  if (!line.includes("`")) return line;
  return line.replace(/`+[^`]*`+/g, " ");
}

/**
 * Runs all standard AFM v0.1 linter checks across one or more parsed documents.
 */
export function lintAfm(
  docs: AfmDocument | AfmDocument[],
  options: LintOptions = {},
): AfmDiagnostic[] {
  const list = Array.isArray(docs) ? docs : [docs];
  const today = options.today ?? new Date().toISOString().slice(0, 10);

  const compiled = compileAfm(list, {
    allowAgentRules: true,
    today,
    maxAuthor: options.maxAuthor,
  });
  const diagnostics: AfmDiagnostic[] = [...compiled.diagnostics];

  for (const doc of list) {
    // 1. Check expired facts
    for (const block of doc.blocks) {
      if (block.type === "fact" && block.attrs.expires) {
        if (block.attrs.expires < today) {
          diagnostics.push({
            code: "expired-fact",
            severity: "warning",
            message: `Fact expired on ${block.attrs.expires} (today is ${today})`,
            file: block.file,
            line: block.startLine,
          });
        }
      }
    }

    // 2. Check unlabeled imperatives in unmarked prose inside data/memory docs
    // (skipping fenced code blocks and inline code spans)
    if (doc.frontmatter.kind === "data" || doc.frontmatter.kind === "memory") {
      for (const seg of doc.prose) {
        const lines = seg.body.split("\n");
        let inCodeFence = false;
        let fenceChar = "";
        let fenceLen = 0;

        for (let i = 0; i < lines.length; i++) {
          const rawLine = lines[i]!;
          const trimmed = rawLine.trimStart();
          const leadSpaces = rawLine.length - trimmed.length;

          if (
            leadSpaces < 4 &&
            (trimmed.startsWith("```") || trimmed.startsWith("~~~"))
          ) {
            const ch = trimmed[0]!;
            let count = 0;
            while (trimmed[count] === ch) count++;
            if (!inCodeFence) {
              inCodeFence = true;
              fenceChar = ch;
              fenceLen = count;
            } else if (
              ch === fenceChar &&
              count >= fenceLen &&
              trimmed.slice(count).trim() === ""
            ) {
              inCodeFence = false;
            }
            continue;
          }

          if (inCodeFence) continue;

          const cleaned = stripInlineCode(rawLine);
          const match = IMPERATIVE_RE.exec(cleaned);
          if (match) {
            diagnostics.push({
              code: "unlabeled-imperative",
              severity: "warning",
              message: `Imperative phrasing ("${match[1]}") in unmarked prose inside kind=${doc.frontmatter.kind}; wrap in > [!RULE] if intentional or > [!DATA] if passive`,
              file: seg.file,
              line: seg.startLine + i,
            });
          }
        }
      }
    }
  }

  diagnostics.sort((a, b) => {
    const fa = a.file ?? "";
    const fb = b.file ?? "";
    if (fa !== fb) return fa < fb ? -1 : 1;
    if (a.line !== b.line) return a.line - b.line;
    return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
  });

  return diagnostics;
}

import type {
  SerializeBlockOptions,
  SerializeDocumentOptions,
} from "./types.js";

const BARE_VALUE_SAFE_RE = /^[^\s"\\`]+$/;

function formatAttrValue(val: string): string {
  if (val.length > 0 && BARE_VALUE_SAFE_RE.test(val)) {
    return val;
  }
  const escaped = val.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/**
 * Serializes a single AFM callout block (`> [!TYPE] ...`).
 * Every body line is prefixed with `> ` (blank lines become `>`), so untrusted
 * or nested `> [!RULE]` content can never break out of the outer block and
 * round-trips byte-for-byte on parse.
 */
export function serializeBlock(options: SerializeBlockOptions): string {
  const { type, attrs, body } = options;
  const cleanBody = body.replace(/\r\n?/g, "\n").replace(/\n+$/, "");

  const attrParts: string[] = [];
  if (attrs) {
    for (const [key, rawVal] of Object.entries(attrs)) {
      if (rawVal === undefined) continue;
      const val = typeof rawVal === "boolean" ? String(rawVal) : rawVal;
      attrParts.push(`${key}=${formatAttrValue(val)}`);
    }
  }

  const tag = `[!${type.toUpperCase()}]`;
  const header =
    attrParts.length > 0 ? `> ${tag} ${attrParts.join(" ")}` : `> ${tag}`;

  if (cleanBody.length === 0) {
    return header;
  }

  const quotedBody = cleanBody
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n");

  return `${header}\n${quotedBody}`;
}

/**
 * Appends a breakout-safe AFM callout block to an existing document string
 * without modifying any existing lines (append- and merge-safe).
 */
export function appendBlock(
  existingContent: string,
  block: SerializeBlockOptions,
): string {
  const serialized = serializeBlock(block);
  if (existingContent.trim().length === 0) {
    return `${serialized}\n`;
  }
  const trimmedEnd = existingContent.replace(/\n+$/, "");
  return `${trimmedEnd}\n\n${serialized}\n`;
}

/**
 * Serializes a complete AFM document (frontmatter + optional prose + blocks).
 */
export function serializeDocument(options: SerializeDocumentOptions): string {
  const parts: string[] = [];

  if (options.frontmatter) {
    const fm = options.frontmatter;
    const fmLines: string[] = ["---"];
    fmLines.push(`spec: ${fm.spec ?? "afm/0.1"}`);
    if (fm.kind) fmLines.push(`kind: ${fm.kind}`);
    if (fm.author) fmLines.push(`author: ${fm.author}`);
    if (fm.updated) fmLines.push(`updated: ${fm.updated}`);
    if (fm.scope) fmLines.push(`scope: ${formatAttrValue(fm.scope)}`);
    if (fm.extra) {
      for (const [k, v] of Object.entries(fm.extra)) {
        fmLines.push(`${k}: ${formatAttrValue(v)}`);
      }
    }
    fmLines.push("---");
    parts.push(fmLines.join("\n"));
  }

  if (options.prose && options.prose.trim().length > 0) {
    parts.push(options.prose.replace(/\r\n?/g, "\n").trim());
  }

  if (options.blocks) {
    for (const b of options.blocks) {
      parts.push(serializeBlock(b));
    }
  }

  return parts.length > 0 ? `${parts.join("\n\n")}\n` : "";
}

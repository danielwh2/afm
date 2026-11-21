import type {
  SerializeBlockOptions,
  SerializeDocumentOptions,
} from "./types.js";

const BARE_VALUE_SAFE_RE = /^[^\s"\\]+$/;

/**
 * Computes the minimum safe colon-fence length (>= minColons) so that no line
 * in `body` starting with colons can accidentally close the outer AFM block.
 */
export function minSafeColons(body: string, minColons = 3): number {
  let maxFound = 0;
  let pos = 0;
  const len = body.length;

  while (pos < len) {
    if (body.charCodeAt(pos) === 58) {
      let c = 0;
      while (pos + c < len && body.charCodeAt(pos + c) === 58) c++;
      if (c > maxFound) maxFound = c;
    }
    const nl = body.indexOf("\n", pos);
    if (nl === -1) break;
    pos = nl + 1;
  }

  return Math.max(minColons, maxFound + 1);
}

function formatAttrValue(val: string): string {
  if (val.length > 0 && BARE_VALUE_SAFE_RE.test(val)) {
    return val;
  }
  const escaped = val.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/**
 * Serializes a single AFM block with automatic fence-length escaping so
 * untrusted or nested `:::` content can never break out of the block.
 */
export function serializeBlock(options: SerializeBlockOptions): string {
  const { type, attrs, body, minColons = 3 } = options;
  const cleanBody = body.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  const fence = ":".repeat(minSafeColons(cleanBody, minColons));

  const attrParts: string[] = [];
  if (attrs) {
    for (const [key, rawVal] of Object.entries(attrs)) {
      if (rawVal === undefined) continue;
      const val = typeof rawVal === "boolean" ? String(rawVal) : rawVal;
      attrParts.push(`${key}=${formatAttrValue(val)}`);
    }
  }

  const header =
    attrParts.length > 0 ? `${fence}${type} ${attrParts.join(" ")}` : `${fence}${type}`;
  return cleanBody.length > 0 ? `${header}\n${cleanBody}\n${fence}` : `${header}\n${fence}`;
}

/**
 * Appends a fence-safe AFM block to an existing document string without
 * modifying any existing lines (append- and merge-safe for agent memory/logs).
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

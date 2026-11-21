import { matchesScope } from "./glob.js";
import { capAuthor } from "./parser.js";
import type {
  AfmDiagnostic,
  AfmDocument,
  CompiledContext,
  CompiledData,
  CompiledExample,
  CompiledFact,
  CompiledRule,
  CompileOptions,
  DataFormat,
  FactConfidence,
  PromptChannels,
  PromptFormatOptions,
  RuleAuthority,
  RuleLevel,
} from "./types.js";

const AUTHORITY_ORDER: Record<RuleAuthority, number> = {
  user: 0,
  repo: 1,
  agent: 2,
};

const LEVEL_ORDER: Record<RuleLevel, number> = {
  must: 0,
  prefer: 1,
};

const CONFIDENCE_ORDER: Record<FactConfidence, number> = {
  high: 0,
  med: 1,
  low: 2,
};

const VALID_DATA_FORMATS = new Set<DataFormat>([
  "text",
  "json",
  "yaml",
  "csv",
  "log",
]);

const VALID_CONFIDENCE = new Set<FactConfidence>(["low", "med", "high"]);
const VALID_LEVELS = new Set<RuleLevel>(["must", "prefer"]);

/**
 * Escapes XML-like AFM channel boundary tags inside untrusted/passive content
 * so payload text can never close `<passive_data>` and open a fake `<rules>` block.
 */
const CHANNEL_TAG_RE = /<(\/?\s*(?:rules|examples|facts|passive_data|data)\b)/gi;

function escapeChannelTags(text: string): string {
  return text.replace(CHANNEL_TAG_RE, "&lt;$1");
}

/**
 * Compiles one or more parsed AFM documents into prompt-cache-stable,
 * authority-gated channels: { rules, examples, facts, data, prose, diagnostics, stats }.
 */
export function compileAfm(
  docs: AfmDocument | AfmDocument[],
  options: CompileOptions = {},
): CompiledContext {
  const list = Array.isArray(docs) ? docs : [docs];
  const rules: CompiledRule[] = [];
  const examples: CompiledExample[] = [];
  const facts: CompiledFact[] = [];
  const data: CompiledData[] = [];
  const prose = [];
  const diagnostics: AfmDiagnostic[] = [];
  const seenRuleIds = new Set<string>();

  let totalBlocks = 0;
  let skippedByScope = 0;
  let downgradedRules = 0;

  for (const doc of list) {
    diagnostics.push(...doc.diagnostics);
    skippedByScope += doc.skippedBlocks;
    totalBlocks += doc.blocks.length + doc.skippedBlocks;

    const docAuthor = capAuthor(doc.frontmatter.author, options.maxAuthor);
    const docScope = doc.frontmatter.scope;

    if (docScope && !matchesScope(docScope, options.activePaths, options.activePhase)) {
      skippedByScope += doc.blocks.length;
      continue;
    }

    if (options.includeProse !== false) {
      for (const seg of doc.prose) {
        prose.push(seg);
      }
    }

    for (const block of doc.blocks) {
      const scope = block.attrs.scope ?? docScope;
      if (!matchesScope(scope, options.activePaths, options.activePhase)) {
        skippedByScope++;
        continue;
      }

      if (block.type === "rule") {
        // Authority lattice gate 1: external files can NEVER emit executable rules
        if (docAuthor === "external") {
          downgradedRules++;
          diagnostics.push({
            code: "disallowed-rule",
            severity: "error",
            message: `Rule block disallowed in external-authored document; downgraded to untrusted data`,
            file: block.file,
            line: block.startLine,
          });
          data.push({
            format: "text",
            source: block.file,
            untrusted: true,
            scope,
            body: block.body,
            file: block.file,
            startLine: block.startLine,
            endLine: block.endLine,
          });
          continue;
        }

        // Authority lattice gate 2: block authority cannot exceed document's effective author
        // Lattice: user (0) > repo (1) > agent (2)
        const rawAuth = block.attrs.authority;
        let authority: RuleAuthority =
          rawAuth === "user" || rawAuth === "repo" || rawAuth === "agent"
            ? rawAuth
            : docAuthor;

        if (AUTHORITY_ORDER[authority] < AUTHORITY_ORDER[docAuthor]) {
          downgradedRules++;
          diagnostics.push({
            code: "privilege-escalation",
            severity: "error",
            message: `Rule claims authority=${authority} inside a ${docAuthor}-authored document; downgraded to authority=${docAuthor}`,
            file: block.file,
            line: block.startLine,
          });
          authority = docAuthor;
        }

        if (authority === "agent" && !options.allowAgentRules) {
          downgradedRules++;
          facts.push({
            source: block.file ?? "agent-rule",
            confidence: "low",
            scope,
            body: block.body,
            file: block.file,
            startLine: block.startLine,
            endLine: block.endLine,
          });
          continue;
        }

        const level: RuleLevel = VALID_LEVELS.has(block.attrs.level as RuleLevel)
          ? (block.attrs.level as RuleLevel)
          : "must";

        const id = block.attrs.id;
        if (id) {
          if (seenRuleIds.has(id)) {
            diagnostics.push({
              code: "duplicate-rule-id",
              severity: "warning",
              message: `Duplicate active rule id "${id}"`,
              file: block.file,
              line: block.startLine,
            });
          } else {
            seenRuleIds.add(id);
          }
        }

        rules.push({
          id,
          authority,
          level,
          scope,
          body: block.body,
          file: block.file,
          startLine: block.startLine,
          endLine: block.endLine,
        });
      } else if (block.type === "fact") {
        const confidence: FactConfidence = VALID_CONFIDENCE.has(
          block.attrs.confidence as FactConfidence,
        )
          ? (block.attrs.confidence as FactConfidence)
          : "med";

        facts.push({
          source: block.attrs.source,
          confidence,
          verified: block.attrs.verified,
          expires: block.attrs.expires,
          scope,
          body: block.body,
          file: block.file,
          startLine: block.startLine,
          endLine: block.endLine,
        });
      } else if (block.type === "example") {
        examples.push({
          for: block.attrs.for,
          scope,
          body: block.body,
          file: block.file,
          startLine: block.startLine,
          endLine: block.endLine,
        });
      } else {
        const format: DataFormat = VALID_DATA_FORMATS.has(
          block.attrs.format as DataFormat,
        )
          ? (block.attrs.format as DataFormat)
          : "text";
        const untrusted =
          block.attrs.untrusted !== undefined
            ? block.attrs.untrusted === "true"
            : docAuthor === "external";

        data.push({
          format,
          source: block.attrs.source,
          untrusted,
          scope,
          body: block.body,
          file: block.file,
          startLine: block.startLine,
          endLine: block.endLine,
        });
      }
    }
  }

  // Prompt-cache-stable deterministic ordering:
  // 1. Rules: authority (user -> repo -> agent), level (must -> prefer), id/file, line
  rules.sort((a, b) => {
    const authDiff = AUTHORITY_ORDER[a.authority] - AUTHORITY_ORDER[b.authority];
    if (authDiff !== 0) return authDiff;
    const lvlDiff = LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level];
    if (lvlDiff !== 0) return lvlDiff;
    const keyA = a.id ?? a.file ?? "";
    const keyB = b.id ?? b.file ?? "";
    if (keyA !== keyB) return keyA < keyB ? -1 : 1;
    return a.startLine - b.startLine;
  });

  // 2. Examples: linked rule id, file, line
  examples.sort((a, b) => {
    const ka = a.for ?? a.file ?? "";
    const kb = b.for ?? b.file ?? "";
    if (ka !== kb) return ka < kb ? -1 : 1;
    return a.startLine - b.startLine;
  });

  // 3. Facts: confidence (high -> med -> low), file, line
  facts.sort((a, b) => {
    const confDiff = CONFIDENCE_ORDER[a.confidence] - CONFIDENCE_ORDER[b.confidence];
    if (confDiff !== 0) return confDiff;
    const fa = a.file ?? "";
    const fb = b.file ?? "";
    if (fa !== fb) return fa < fb ? -1 : 1;
    return a.startLine - b.startLine;
  });

  const emittedBlocks =
    rules.length + examples.length + facts.length + data.length;

  return {
    rules,
    examples,
    facts,
    data,
    prose,
    diagnostics,
    stats: {
      totalBlocks,
      emittedBlocks,
      skippedByScope,
      downgradedRules,
    },
  };
}

/**
 * Splits compiled channels into a deterministic, prompt-cacheable `stablePrefix`
 * (rules + examples) and a `volatileSuffix` (facts + passive data + prose).
 * Escapes channel tags inside passive/untrusted bodies to prevent tag breakout.
 */
export function splitPromptChannels(
  ctx: CompiledContext,
  options: PromptFormatOptions = {},
): PromptChannels {
  const compact = options.compact === true;
  const stableParts: string[] = [];
  const volatileParts: string[] = [];

  if (ctx.rules.length > 0) {
    const lines = ctx.rules.map((r) => {
      if (compact) {
        const meta: string[] = [];
        if (r.authority !== "repo") meta.push(r.authority);
        if (r.level !== "must") meta.push(r.level);
        if (r.id) meta.push(r.id);
        const prefix = meta.length > 0 ? `[${meta.join(" ")}] ` : "";
        return `${prefix}${escapeChannelTags(r.body)}`;
      }
      const meta = [`authority=${r.authority}`, `level=${r.level}`];
      if (r.id) meta.push(`id=${r.id}`);
      if (r.scope) meta.push(`scope="${r.scope}"`);
      return `- [${meta.join(" ")}] ${escapeChannelTags(r.body)}`;
    });
    stableParts.push(`<rules>\n${lines.join("\n")}\n</rules>`);
  }

  if (ctx.examples.length > 0) {
    const lines = ctx.examples.map((ex) => {
      const header = !compact && ex.for ? `<!-- example for=${ex.for} -->\n` : "";
      return `${header}${escapeChannelTags(ex.body)}`;
    });
    stableParts.push(
      compact
        ? `<examples>\n${lines.join("\n")}\n</examples>`
        : `<examples non_normative="true">\n${lines.join("\n\n")}\n</examples>`,
    );
  }

  if (ctx.facts.length > 0) {
    const lines = ctx.facts.map((f) => {
      if (compact) {
        const meta: string[] = [];
        if (f.confidence !== "med") meta.push(f.confidence);
        if (f.source) meta.push(f.source);
        if (f.verified) meta.push(f.verified);
        const prefix = meta.length > 0 ? `[${meta.join(" ")}] ` : "";
        return `${prefix}${escapeChannelTags(f.body)}`;
      }
      const meta = [`confidence=${f.confidence}`];
      if (f.source) meta.push(`source="${f.source}"`);
      if (f.verified) meta.push(`verified=${f.verified}`);
      return `- [${meta.join(" ")}] ${escapeChannelTags(f.body)}`;
    });
    volatileParts.push(
      compact
        ? `<facts>\n${lines.join("\n")}\n</facts>`
        : `<facts non_normative="true">\n${lines.join("\n")}\n</facts>`,
    );
  }

  if (ctx.data.length > 0 || ctx.prose.length > 0) {
    const chunks: string[] = [];
    for (const d of ctx.data) {
      if (compact) {
        const meta: string[] = [];
        if (d.untrusted) meta.push("untrusted");
        if (d.format !== "text") meta.push(d.format);
        if (d.source) meta.push(d.source);
        const header = meta.length > 0 ? `[${meta.join(" ")}]\n` : "";
        chunks.push(`${header}${escapeChannelTags(d.body)}`);
      } else {
        const tag = d.untrusted ? "untrusted-data" : "data";
        chunks.push(
          `[${tag} format=${d.format}${d.source ? ` source="${d.source}"` : ""}]\n${escapeChannelTags(d.body)}`,
        );
      }
    }
    for (const p of ctx.prose) {
      chunks.push(escapeChannelTags(p.body));
    }
    volatileParts.push(
      compact
        ? `<passive_data>\n${chunks.join("\n")}\n</passive_data>`
        : `<passive_data executable="false">\n${chunks.join("\n\n")}\n</passive_data>`,
    );
  }

  const stablePrefix = stableParts.join("\n\n");
  const volatileSuffix = volatileParts.join("\n\n");
  const full =
    stablePrefix && volatileSuffix
      ? `${stablePrefix}\n\n${volatileSuffix}`
      : stablePrefix || volatileSuffix;

  return { stablePrefix, volatileSuffix, full };
}

/**
 * Formats a compiled AFM bundle into a single prompt-cache-stable string.
 */
export function formatPrompt(
  ctx: CompiledContext,
  options: PromptFormatOptions = {},
): string {
  return splitPromptChannels(ctx, options).full;
}

#!/usr/bin/env node
import { readFileSync, statSync, readdirSync } from "node:fs";
import { join, extname } from "node:path";
import { parseAfm, indexAfm } from "./parser.js";
import { compileAfm, formatPrompt, splitPromptChannels } from "./compiler.js";
import { lintAfm } from "./linter.js";
import { serializeBlock } from "./serializer.js";
import type { AuthorKind } from "./types.js";

const VALID_AUTHORS = new Set<AuthorKind>(["user", "repo", "agent", "external"]);

function collectFiles(targets: string[]): string[] {
  const out: string[] = [];
  for (const target of targets) {
    const st = statSync(target);
    if (st.isFile()) {
      out.push(target);
    } else if (st.isDirectory()) {
      const stack = [target];
      while (stack.length > 0) {
        const dir = stack.pop()!;
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (
            entry.name === "node_modules" ||
            entry.name === ".git" ||
            entry.name === "dist"
          ) {
            continue;
          }
          const full = join(dir, entry.name);
          if (entry.isDirectory()) stack.push(full);
          else if (
            entry.isFile() &&
            (extname(entry.name) === ".md" || extname(entry.name) === ".afm")
          ) {
            out.push(full);
          }
        }
      }
    }
  }
  out.sort();
  return out;
}

function parseMaxAuthor(val: string | undefined): AuthorKind | undefined {
  if (!val) return undefined;
  if (!VALID_AUTHORS.has(val as AuthorKind)) {
    console.error(
      `Invalid --max-author "${val}". Expected one of: user, repo, agent, external`,
    );
    process.exit(2);
  }
  return val as AuthorKind;
}

function printUsage(): void {
  console.log(`afm (Agent-Flavored Markdown v0.1)

Usage:
  afm parse <file> [--max-author <level>]
  afm index <path...> [--json] [--max-author <level>]
  afm lint <path...> [--json] [--strict] [--today YYYY-MM-DD] [--max-author <level>]
  afm compile <path...> [--path <p>...] [--phase <name>] [--format json|prompt|channels] [--allow-agent-rules] [--max-author <level>] [--stats]
  afm wrap <type> [key=value ...]   (reads stdin, writes breakout-safe AFM callout block)
`);
}

function main(): void {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "-h" || cmd === "--help") {
    printUsage();
    process.exit(0);
  }

  if (cmd === "parse") {
    let file: string | undefined;
    let maxAuthor: AuthorKind | undefined;
    for (let i = 1; i < args.length; i++) {
      const a = args[i]!;
      if (a === "--max-author" && args[i + 1]) {
        maxAuthor = parseMaxAuthor(args[++i]);
      } else if (!file) {
        file = a;
      }
    }
    if (!file) {
      console.error("Usage: afm parse <file> [--max-author <level>]");
      process.exit(2);
    }
    const content = readFileSync(file, "utf8");
    const doc = parseAfm(content, { file, maxAuthor });
    console.log(JSON.stringify(doc, null, 2));
    return;
  }

  if (cmd === "index") {
    const targets: string[] = [];
    let asJson = false;
    let maxAuthor: AuthorKind | undefined;

    for (let i = 1; i < args.length; i++) {
      const a = args[i]!;
      if (a === "--json") asJson = true;
      else if (a === "--max-author" && args[i + 1]) {
        maxAuthor = parseMaxAuthor(args[++i]);
      } else targets.push(a);
    }

    if (targets.length === 0) {
      console.error("Usage: afm index <path...> [--json] [--max-author <level>]");
      process.exit(2);
    }

    const files = collectFiles(targets);
    const indexes = files.map((file) =>
      indexAfm(readFileSync(file, "utf8"), { file, maxAuthor }),
    );

    if (asJson) {
      console.log(JSON.stringify(indexes, null, 2));
      return;
    }

    for (const idx of indexes) {
      console.log(
        `${idx.file} (kind=${idx.frontmatter.kind} author=${idx.frontmatter.author} lines=${idx.lineCount} blocks=${idx.blocks.length})`,
      );
      for (const b of idx.blocks) {
        const meta: string[] = [b.type];
        if (b.id) meta.push(`id=${b.id}`);
        if (b.authority) meta.push(`authority=${b.authority}`);
        if (b.level) meta.push(`level=${b.level}`);
        if (b.scope) meta.push(`scope=${b.scope}`);
        if (b.confidence) meta.push(`confidence=${b.confidence}`);
        if (b.expires) meta.push(`expires=${b.expires}`);
        console.log(
          `  L${b.startLine}-L${b.endLine} (${b.bodyChars} chars): ${meta.join(" ")}`,
        );
      }
    }
    return;
  }

  if (cmd === "lint") {
    const targets: string[] = [];
    let today: string | undefined;
    let asJson = false;
    let strict = false;
    let maxAuthor: AuthorKind | undefined;

    for (let i = 1; i < args.length; i++) {
      const a = args[i]!;
      if (a === "--today" && args[i + 1]) today = args[++i];
      else if (a === "--json") asJson = true;
      else if (a === "--strict") strict = true;
      else if (a === "--max-author" && args[i + 1]) {
        maxAuthor = parseMaxAuthor(args[++i]);
      } else targets.push(a);
    }

    if (targets.length === 0) {
      console.error(
        "Usage: afm lint <path...> [--json] [--strict] [--today YYYY-MM-DD] [--max-author <level>]",
      );
      process.exit(2);
    }

    const files = collectFiles(targets);
    const docs = files.map((file) =>
      parseAfm(readFileSync(file, "utf8"), { file, maxAuthor }),
    );
    const diagnostics = lintAfm(docs, { today, maxAuthor });

    if (asJson) {
      console.log(JSON.stringify(diagnostics, null, 2));
    } else if (diagnostics.length === 0) {
      console.log(`afm lint: ${files.length} file(s) clean.`);
    } else {
      for (const d of diagnostics) {
        console.log(
          `${d.file ?? "<stdin>"}:${d.line} [${d.severity}] ${d.code}: ${d.message}`,
        );
      }
    }

    const hasErrors = diagnostics.some((d) => d.severity === "error");
    const hasWarnings = diagnostics.some((d) => d.severity === "warning");
    if (hasErrors || (strict && hasWarnings)) {
      process.exit(1);
    }
    return;
  }

  if (cmd === "compile") {
    const targets: string[] = [];
    const activePaths: string[] = [];
    let activePhase: string | undefined;
    let format: "json" | "prompt" | "channels" = "json";
    let allowAgentRules = false;
    let maxAuthor: AuthorKind | undefined;
    let showStats = false;
    let compact = false;
    let includeProse = true;

    for (let i = 1; i < args.length; i++) {
      const a = args[i]!;
      if (a === "--path" && args[i + 1]) activePaths.push(args[++i]!);
      else if (a === "--phase" && args[i + 1]) activePhase = args[++i];
      else if (a === "--format" && args[i + 1]) {
        const f = args[++i]!;
        if (f === "prompt" || f === "channels" || f === "json") format = f;
        else {
          console.error(`Invalid --format "${f}". Expected json, prompt, or channels.`);
          process.exit(2);
        }
      } else if (a === "--allow-agent-rules") allowAgentRules = true;
      else if (a === "--max-author" && args[i + 1]) {
        maxAuthor = parseMaxAuthor(args[++i]);
      } else if (a === "--stats") showStats = true;
      else if (a === "--compact") compact = true;
      else if (a === "--no-prose") includeProse = false;
      else targets.push(a);
    }

    if (targets.length === 0) {
      console.error(
        "Usage: afm compile <path...> [--path <p>...] [--phase <name>] [--format json|prompt|channels] [--compact] [--no-prose] [--allow-agent-rules] [--max-author <level>] [--stats]",
      );
      process.exit(2);
    }

    const files = collectFiles(targets);
    const docs = files.map((file) =>
      parseAfm(readFileSync(file, "utf8"), {
        file,
        activePaths: activePaths.length > 0 ? activePaths : undefined,
        activePhase,
        maxAuthor,
      }),
    );

    const ctx = compileAfm(docs, {
      activePaths: activePaths.length > 0 ? activePaths : undefined,
      activePhase,
      allowAgentRules,
      maxAuthor,
      includeProse,
    });

    if (format === "prompt") {
      console.log(formatPrompt(ctx, { compact }));
    } else if (format === "channels") {
      console.log(JSON.stringify(splitPromptChannels(ctx, { compact }), null, 2));
    } else {
      console.log(JSON.stringify(ctx, null, 2));
    }

    if (showStats) {
      console.error(
        `afm stats: files=${files.length} total=${ctx.stats.totalBlocks} emitted=${ctx.stats.emittedBlocks} skipped=${ctx.stats.skippedByScope} downgraded=${ctx.stats.downgradedRules}`,
      );
    }
    return;
  }

  if (cmd === "wrap") {
    const type = args[1];
    if (!type) {
      console.error("Usage: afm wrap <type> [key=value ...]");
      process.exit(2);
    }
    const attrs: Record<string, string> = {};
    for (let i = 2; i < args.length; i++) {
      const raw = args[i]!;
      const eq = raw.indexOf("=");
      if (eq <= 0) {
        console.error(`Invalid attribute "${raw}". Expected key=value.`);
        process.exit(2);
      }
      attrs[raw.slice(0, eq)] = raw.slice(eq + 1);
    }
    const stdin = readFileSync(0, "utf8");
    console.log(serializeBlock({ type, attrs, body: stdin }));
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printUsage();
  process.exit(2);
}

main();

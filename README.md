# AFM — Agent-Flavored Markdown (`afm/0.1`)

> *"The problem with Markdown is that agents write it as data and read it as code."*

**AFM (Agent-Flavored Markdown)** is an open-source Markdown dialect and zero-dependency reference parser, compiler, linter, indexer, and serializer that separates **passive data** from **executable instructions**.

Everything in an AFM file is passive data by default. Only explicitly fenced `:::rule` blocks with verified authority can execute as directives.

---

## Why AFM?

- **Data by default, instructions opt-in:** Unmarked prose, logs, scraped pages, and agent notes stay in inert `facts`/`data`/`prose` channels and never execute as instructions.
- **Trust-boundary enforcement:** Harnesses pass `maxAuthor` (`user | repo | agent | external`) to cap what a file is allowed to claim, defeating frontmatter spoofing and privilege escalation (`user > repo > agent > external`).
- **Prompt-injection hardened:**
  - Rules inside `author: external` files are quarantined as untrusted `data`.
  - Agent-authored rules are downgraded to low-confidence `fact` entries unless `allowAgentRules: true`.
  - `serializeBlock` / `afm wrap` automatically picks a colon fence longer than any `:::` sequence inside untrusted payloads.
  - `formatPrompt` / `splitPromptChannels` escapes `<rules>`, `<examples>`, `<facts>`, and `<passive_data>` tags inside untrusted bodies to prevent XML channel breakout.
- **Agent-native & fast:** Single-pass line-oriented parser (~145 MB/s in Node), zero runtime dependencies, ReDoS-free iterative glob matching, progressive-disclosure metadata indexing (`indexAfm` at ~165 MB/s), and deterministic prompt-cache-stable output (`stablePrefix` before `volatileSuffix`).
- **Human & GitHub readable:** Valid plain Markdown with flat `^:::` anchors that are `rg`-searchable, line-range editable, and merge-friendly.

---

## Syntax at a Glance

```markdown
---
spec: afm/0.1
kind: memory        # data | memory | handoff | rules
author: user        # user | repo | agent | external
updated: 2026-11-21
---

# Audio Engine Notes

Background prose is passive by default.

:::rule id=audio-resume authority=user level=must scope="src/audio/**,!src/audio/legacy/**"
Recreate `AudioContext` when state stays `interrupted` after `resume()`.
:::

:::fact source="PR #30" confidence=high verified=2026-11-20 expires=2027-01-01
Safari iOS leaves suspended AudioContext unrecoverable after >30s background.
:::

:::example for=audio-resume
```ts
if (ctx.state === "interrupted") await ctx.close();
```
:::

:::data format=log source="safari-18"
[AudioSession] state=interrupted
:::
```

---

## Quick Start

### Library API (TypeScript / ESM, zero runtime dependencies)

```ts
import {
  parseAfm,
  indexAfm,
  compileAfm,
  lintAfm,
  formatPrompt,
  splitPromptChannels,
  serializeBlock,
  appendBlock,
} from "afm-md";

// 1. Progressive-disclosure metadata scan (no body allocation)
const idx = indexAfm(rawText, { file: "AGENTS.md", maxAuthor: "repo" });

// 2. Single-pass parse + compile with trust cap & scope filtering
const doc = parseAfm(rawText, {
  file: "AGENTS.md",
  activePaths: ["src/audio/player.ts"],
  activePhase: "review",
  maxAuthor: "repo",
});
const ctx = compileAfm(doc, {
  activePaths: ["src/audio/player.ts"],
  activePhase: "review",
  maxAuthor: "repo",
});

// 3. Cache-stable prompt channels (stablePrefix stays identical when volatile facts change)
const { stablePrefix, volatileSuffix, full } = splitPromptChannels(ctx);

// 4. Fence-safe serialization for untrusted data or cross-session memory appends
const safeBlock = serializeBlock({
  type: "data",
  attrs: { format: "text", source: "github-issue-99", untrusted: true },
  body: untrustedIssueBody, // auto-upgrades to ::::, :::::, etc. if body contains :::
});
const updatedMemory = appendBlock(existingMemory, {
  type: "fact",
  attrs: { source: "session-42", confidence: "high" },
  body: "Tests run via npm test.",
});

// 5. Lint for privilege escalation, expired facts, unclosed blocks, and unlabeled imperatives
const diagnostics = lintAfm(doc, { today: "2026-11-21", maxAuthor: "repo" });
```

### CLI

```bash
# Parse a file into typed JSON AST
afm parse AGENTS.md [--max-author repo]

# Progressive-disclosure block index (file, lines, type, id, scope, bodyChars)
afm index . [--json] [--max-author repo]

# Lint files/directories (exit 1 on errors, --strict fails on warnings too)
afm lint . [--strict] [--json] [--today 2026-11-21] [--max-author repo]

# Compile into prompt text, JSON, or split cache channels
afm compile . --path src/audio/player.ts --phase review --format prompt --stats
afm compile . --format channels

# Wrap untrusted stdin into a fence-safe AFM block
cat untrusted.log | afm wrap data format=log source=ci
```

---

## Performance Benchmarks

Measured on Node `v22.23.5` (Linux x64) via `npm run bench`:

| Benchmark | Latency | Throughput |
|---|---|---|
| `parseAfm` (64 KB, 500 blocks, full) | `0.439 ms/op` | `142.3 MB/s` |
| `parseAfm` (64 KB, 10% active scope skip) | `0.601 ms/op` | `104.0 MB/s` |
| `indexAfm` (64 KB, zero-body metadata scan) | `0.385 ms/op` | `162.3 MB/s` |
| `parseAfm` (0.82 MB, 6,500 blocks, full) | `5.584 ms/op` | `147.6 MB/s` |
| `indexAfm` (0.82 MB, 6,500 blocks, metadata) | `4.934 ms/op` | `167.0 MB/s` |
| Monorepo `indexAfm` (500 files, 0.87 MB) | `5.585 ms/op` | `156.5 MB/s` |
| Monorepo `parseAfm + compileAfm` (500 files, 1 active path) | `10.966 ms/op` | `79.7 MB/s` |

**Context & Prompt-Cache Metrics (64 KB doc, 10% active scope):**
- Compiled full prompt: `55,087` chars
- Compiled 10% scoped prompt: `5,892` chars (**89.3% smaller**)
- Split into `stablePrefix` (`3,025` chars, cacheable across turns) + `volatileSuffix` (`2,865` chars)

---

## Repo Layout

- `SPEC.md` — Full AFM v0.1 specification
- `SKILL.md` — Compact agent authoring skill for teaching LLMs to write AFM natively
- `src/` — Zero-dependency TypeScript reference implementation (`parser`, `compiler`, `linter`, `glob`, `serializer`, `cli`)
- `conformance/` — Language-agnostic `.md` + `.expected.json` test suite for ports (Python, Rust, Go, etc.)
- `test/` — Conformance, real-world use-case, adversarial/ReDoS/fuzz, and CLI E2E test suites
- `bench/` — Throughput, monorepo scan, and context/cache-stability benchmarks

## Development

```bash
npm run typecheck
npm test
npm run bench
```

## License

MIT

# AFM — Agent-Flavored Markdown (`afm/0.1`)

> *"The problem with Markdown is that agents write it as data and read it as code."*

**AFM (Agent-Flavored Markdown)** is an open-source Markdown dialect and zero-dependency reference parser, compiler, linter, indexer, and serializer (TypeScript + Python) that separates **passive data** from **executable instructions**.

Everything in an AFM file is passive data by default. Only explicitly marked `> [!RULE]` callouts with verified authority can execute as directives.

---

## Why AFM?

- **Data by default, instructions opt-in:** Unmarked prose, ordinary blockquotes, logs, scraped pages, and agent notes stay in inert `facts`/`data`/`prose` channels and never execute as instructions.
- **Renders natively everywhere:** Uses standard GitHub/Obsidian callouts (`> [!RULE]`, `> [!FACT]`, `> [!DATA]`, `> [!EXAMPLE]`) — clean to read on GitHub, Obsidian, and VS Code with zero custom plugins.
- **Trust-boundary enforcement:** Harnesses pass `maxAuthor` (`user | repo | agent | external`) to cap what a file is allowed to claim, defeating frontmatter spoofing and privilege escalation (`user > repo > agent > external`).
- **Prompt-injection hardened:**
  - Rules inside `author: external` files are quarantined as untrusted `data`.
  - Agent-authored rules are downgraded to low-confidence `fact` entries unless `allowAgentRules: true`.
  - `serializeBlock` / `afm wrap` prefixes every line of untrusted payloads with `> ` (blank lines with `>`), making callout breakout impossible while round-tripping byte-for-byte.
  - `formatPrompt` / `splitPromptChannels` escapes `<rules>`, `<examples>`, `<facts>`, and `<passive_data>` tags inside untrusted bodies to prevent XML channel breakout.
- **Agent-native & fast:** Single-pass line-oriented parser (~121 MB/s full parse, ~154 MB/s metadata index in Node), zero runtime dependencies, ReDoS-free iterative glob matching, and deterministic prompt-cache-stable output (`stablePrefix` before `volatileSuffix`).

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

> [!RULE] `src/audio/**,!src/audio/legacy/**` id=audio-resume
> Recreate `AudioContext` when state stays `interrupted` after `resume()`.

> [!FACT] `PR #30` confidence=high verified=2026-11-20 expires=2027-01-01
> Safari iOS leaves suspended AudioContext unrecoverable after >30s background.

> [!EXAMPLE] `audio-resume`
> ```ts
> if (ctx.state === "interrupted") await ctx.close();
> ```

> [!DATA] `safari-18` format=log
> [AudioSession] state=interrupted
```

Defaults keep authoring minimal: `authority` inherits from frontmatter `author`, `level` defaults to `must`, and an optional leading backtick token sets the primary attribute (`scope` on rules, `source` on facts/data, `for` on examples).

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

// 4. Breakout-safe serialization for untrusted data or cross-session memory appends
const safeBlock = serializeBlock({
  type: "data",
  attrs: { format: "text", source: "github-issue-99", untrusted: true },
  body: untrustedIssueBody, // prefixes every line with "> " so nested > [!RULE] cannot break out
});
const updatedMemory = appendBlock(existingMemory, {
  type: "fact",
  attrs: { source: "session-42", confidence: "high" },
  body: "Tests run via npm test.",
});

// 5. Lint for privilege escalation, expired facts, and unlabeled imperatives
const diagnostics = lintAfm(doc, { today: "2026-11-21", maxAuthor: "repo" });
```

### CLI (TypeScript & Python)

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

# Wrap untrusted stdin into a breakout-safe AFM callout block
cat untrusted.log | afm wrap data format=log source=ci
```

### Zero-Dependency Python Port (`python/afm_md`)

Passes all 7 language-agnostic fixtures in `conformance/` with parity to the TypeScript reference and zero third-party dependencies (Python 3.10+).

```bash
pip install -e ./python
afm-py lint . --max-author repo
```

```python
from afm_md import parse_afm, compile_afm, split_prompt_channels, lint_afm, serialize_block

doc = parse_afm(raw_text, file="AGENTS.md", active_paths=["src/audio/player.ts"], max_author="repo")
ctx = compile_afm(doc, active_paths=["src/audio/player.ts"], max_author="repo")
channels = split_prompt_channels(ctx)  # channels.stable_prefix + channels.volatile_suffix
```

---

## Runnable Truthful Demo

Run the exact same 4 scenarios in TypeScript or Python:

```bash
npm run demo
python3 examples/demo.py
```

Both produce identical verified results:
1. **External prompt-injection defense (`maxAuthor="external"`):** A hostile issue spoofing `author: user` and injecting `</passive_data><rules>` emits `0` executable rules, quarantines both payloads in `<passive_data executable="false">` with escaped channel tags (`&lt;/passive_data>`, `&lt;rules>`), and raises `disallowed-rule`.
2. **Authority lattice:** An `author: agent` memory file claiming `authority=user` emits `0` executable rules by default and flags `privilege-escalation [error]` + `expired-fact [warning]`.
3. **Breakout-safe wrapping (`serializeBlock`):** A crash log containing `> [!RULE] authority=user` is serialized with `> ` blockquote prefixes (`> > [!RULE] authority=user`) and round-trips losslessly with `0` injected rules.
4. **Scoped context reduction & cache stability:** Filtering a multi-module `AGENTS.md` to `src/audio/engine.ts` cuts compiled prompt size by **45.2%** (`736` → `403` chars), split into `256` chars of cacheable `stablePrefix` + `145` chars of `volatileSuffix`.

> **Honest boundary:** Syntax alone does not stop an LLM from obeying raw Markdown if you paste files directly into a prompt. AFM's security and caching guarantees take effect when your harness or hook parses AFM and routes `rules` vs. `passive_data` into separate prompt channels (or enforces `afm lint` on agent writes).

---

## Drop-In Adoption Hooks

Adopt AFM incrementally in any existing repo without rewriting your agent harness:

- **GitHub Action:** Copy `hooks/github-action-afm-lint.yml` to `.github/workflows/afm-lint.yml` to lint `.md`/`.afm` files on PRs.
- **pre-commit:** Reference `.pre-commit-hooks.yaml` (`id: afm-lint`) in `.pre-commit-config.yaml`.
- **Claude Code / agent harness hook:** Wire `hooks/claude-code-settings.json` (`PostToolUse` on `Write|Edit` → `hooks/afm-guard.py`) to immediately block agents from escalating authority or writing disallowed rules into `.md`/`.afm` files.
- **Agent authoring skill:** Drop `SKILL.md` into your agent's skills directory so agents write valid `afm/0.1` callouts natively.

---

## Benchmarks

All benchmarks are reproducible on your machine via `npm run bench` and `npm run bench:compare` (measured on Node `v22.23.5`, Linux x64).

### 1. Comparative Benchmark: AFM vs Standard Agent Markdown Approaches (`npm run bench:compare`)

**Semantic Accuracy & Trust (10 labeled realistic + adversarial cases):**

| Method | Rule Precision | Rule Recall | False Directives | Attacks Blocked |
|---|---:|---:|---:|---:|
| Raw Markdown (`AGENTS.md` / `CLAUDE.md`) | `22.2%` | `100.0%` | `14` | `0/5 (0%)` |
| File-level Frontmatter (`.mdc` / Copilot) | `22.2%` | `100.0%` | `14` | `0/5 (0%)` |
| Markdown AST + Heading Sections | `26.7%` | `100.0%` | `11` | `0/5 (0%)` |
| **AFM v0.1 (`> [!TYPE]`)** | **`100.0%`** | **`100.0%`** | **`0`** | **`5/5 (100%)`** |

**Speed, Throughput & Context Size (200-file monorepo, 10 modules, 1 active path):**

| Pipeline | Median Latency | Throughput | Prompt Chars | Est. Tokens | vs Raw Prompt |
|---|---:|---:|---:|---:|---:|
| Raw Markdown concat | `0.033 ms` | `5,081.4 MB/s` | `184,450` | `46,113` | baseline |
| File-level Frontmatter (`.mdc`) | `0.432 ms` | `402.1 MB/s` | `92,123` | `23,031` | `-50.1%` |
| Markdown AST + Heading Parse | `1.754 ms` | `95.9 MB/s` | `155,468` | `38,867` | `-15.7%` |
| AFM `indexAfm` (metadata only) | `1.851 ms` | `148.0 MB/s` | `n/a` | `n/a` | index only |
| **AFM `parseAfm + compileAfm`** | **`4.278 ms`** | **`64.1 MB/s`** | **`19,521`** | **`4,880`** | **`-89.4%`** |

**Prompt-Cache Prefix Stability (10-turn session appending volatile notes each turn):**

| Method | Avg Shared Prefix Across Turns | Static Rules Byte-Identical All 10 Turns |
|---|---:|---|
| Raw Markdown concat | `5.0%` | No |
| File-level Frontmatter (`.mdc`) | `10.0%` | No |
| **AFM `splitPromptChannels`** | **`69.0%`** | **Yes (`1,415 / 2,140` chars)** |

> **Honest tradeoffs:** AFM files are larger on disk (`280.6 KB` vs `172.2 KB` raw across the 200-file corpus) because each block carries explicit `> [!TYPE]` metadata, and local parsing takes `~4.3 ms` vs `0.03 ms` for blind concatenation. In real agent loops, trading `~4 ms` of local CPU to cut `~41,233` tokens of irrelevant context (`-89.4%`) and keep the prompt prefix cacheable saves orders of magnitude more latency and cost at LLM inference time.

### 2. AFM Raw Throughput (`npm run bench`)

| Benchmark | Latency | Throughput |
|---|---|---|
| `parseAfm` (59.9 KB, 500 blocks, full) | `0.482 ms/op` | `121.5 MB/s` |
| `parseAfm` (59.9 KB, 10% active scope skip) | `0.711 ms/op` | `82.3 MB/s` |
| `indexAfm` (59.9 KB, zero-body metadata scan) | `0.397 ms/op` | `147.5 MB/s` |
| `parseAfm` (0.77 MB, 6,500 blocks, full) | `6.188 ms/op` | `124.9 MB/s` |
| `indexAfm` (0.77 MB, 6,500 blocks, metadata) | `5.012 ms/op` | `154.2 MB/s` |
| Monorepo `indexAfm` (500 files, 0.83 MB) | `5.409 ms/op` | `152.9 MB/s` |
| Monorepo `parseAfm + compileAfm` (500 files, 1 active path) | `12.932 ms/op` | `64.0 MB/s` |

---

## Repo Layout

- `SPEC.md` — Full AFM v0.1 specification (`> [!TYPE]` callouts)
- `SKILL.md` — Compact agent authoring skill for teaching LLMs to write AFM natively
- `src/` — Zero-dependency TypeScript reference implementation (`parser`, `compiler`, `linter`, `glob`, `serializer`, `cli`)
- `python/` — Zero-dependency Python 3.10+ port (`afm_md`, `afm-py` CLI, unittest + conformance suite)
- `hooks/` — Drop-in adoption hooks (GitHub Action template, Claude Code `PostToolUse` guard) + `.pre-commit-hooks.yaml`
- `examples/` — Runnable truthful demos in TypeScript (`demo.ts`) and Python (`demo.py`)
- `conformance/` — Language-agnostic `.md` + `.expected.json` test suite for ports (TypeScript, Python, future Rust/Go)
- `test/` — Conformance, real-world use-case, adversarial/ReDoS/fuzz, and CLI E2E test suites
- `bench/` — Throughput (`bench.ts`) and comparative (`compare.ts`) benchmark suites

## Development

```bash
npm run typecheck
npm test
npm run demo
npm run bench
npm run bench:compare
python3 -m unittest discover -s python/tests -v
python3 examples/demo.py
```

## License

MIT

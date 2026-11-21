# AFM: Agent-Flavored Markdown

> *"The problem with Markdown is that agents write it as data and read it as code."*

When an AI agent writes a note, scrapes a GitHub issue, or logs a debugging observation into a `.md` file, the next agent that reads that file cannot tell the difference between background context and a standing instruction. Everything looks like a directive.

**AFM (`afm/0.1`)** is a lightweight, open-source Markdown dialect and zero-dependency reference toolkit (TypeScript and Python) built to fix that boundary. It flips the default: **everything in a Markdown file is passive data unless explicitly marked as a rule with verified authority.**

## How it works

AFM uses standard GitHub and Obsidian callouts (`> [!RULE]`, `> [!FACT]`, `> [!DATA]`, `> [!EXAMPLE]`). Because callouts already render cleanly on GitHub, Obsidian, and VS Code, AFM files stay readable for humans with zero plugins while giving agent harnesses a deterministic structure to parse.

```mermaid
flowchart LR
    A[".md / .afm file<br/>Frontmatter + Callouts + Prose"] --> B["parseAfm / indexAfm<br/>Single-pass + O(1) scope skip"]
    B --> C["compileAfm<br/>Authority lattice &amp; trust cap"]
    C --> D["stablePrefix (cacheable)<br/>&lt;rules&gt; + &lt;examples&gt;"]
    C --> E["volatileSuffix (dynamic)<br/>&lt;facts&gt; + &lt;passive_data&gt;"]
```

A harness passes a `maxAuthor` trust boundary (`user > repo > agent > external`) and the active file paths. Out-of-scope files are skipped right after frontmatter, rules from external sources are quarantined as untrusted data, and XML channel tags inside untrusted text are escaped automatically.

## What it looks like

Defaults stay out of your way. `authority` inherits from frontmatter `author`, `level` defaults to `must`, and an optional backtick token sets the primary attribute (`scope` on rules, `source` on facts and data, `for` on examples).

```markdown
---
spec: afm/0.1
kind: rules
author: repo
scope: src/audio/**
---

# Audio Engine Notes

Ordinary prose and regular blockquotes stay passive by default.

> [!RULE]
> Recreate `AudioContext` when state stays `interrupted` after `resume()`.
> Never hand-edit files under `src/audio/generated/**`.

> [!FACT] `PR #30` confidence=high expires=2027-01-01
> Safari iOS leaves suspended AudioContext unrecoverable after >30s background.

> [!EXAMPLE] `audio-resume`
> ```ts
> if (ctx.state === "interrupted") await ctx.close();
> ```

> [!DATA] `safari-18` format=log
> [AudioSession] state=interrupted
```

When rendered on GitHub, those callouts appear as clean boxed sections, and ordinary Markdown keeps working untouched.

## Why it matters in practice

We benchmarked AFM against raw Markdown dumps (`AGENTS.md` / `CLAUDE.md`), file-level frontmatter (`.mdc`), and full Markdown AST section parsing on a 200-file monorepo plus 10 labeled trust and injection cases (`npm run bench:compare`, Node v22.23.5 on Linux x64).

### Trust and accuracy

| Approach | Rule Precision | Rule Recall | False Directives | Attacks Blocked |
|---|---:|---:|---:|---:|
| Raw Markdown (`AGENTS.md`) | `22.2%` | `100.0%` | `14` | `0/5` |
| File Frontmatter (`.mdc`) | `22.2%` | `100.0%` | `14` | `0/5` |
| Markdown AST + Headings | `26.7%` | `100.0%` | `11` | `0/5` |
| **AFM v0.1 (`> [!TYPE]`)** | **`100.0%`** | **`100.0%`** | **`0`** | **`5/5`** |

### Context size, disk overhead, and speed

| Pipeline | Median Latency | Est. Prompt Tokens | vs Raw Prompt |
|---|---:|---:|---:|
| Raw Markdown concat | `0.015 ms` | `46,113` | baseline |
| File Frontmatter (`.mdc`) | `0.566 ms` | `23,031` | `-50.1%` |
| Markdown AST + Headings | `1.710 ms` | `38,867` | `-15.7%` |
| **AFM idiomatic (`--compact`)** | **`2.054 ms`** | **`2,801`** | **`-93.9%`** |
| **AFM idiomatic (`--compact --no-prose`)** | **`1.966 ms`** | **`2,107`** | **`-95.4%`** |

On disk, idiomatic module-scoped AFM files add just **`+1.6%`** over raw Markdown (`87.5 KB` vs `86.1 KB`, smaller than `.mdc` at `+3.3%`). Across a 10-turn session appending volatile notes each turn, `splitPromptChannels` keeps **`69.0%`** of the prompt prefix cacheable (compared to `5.0%` raw and `10.0%` `.mdc`), with static rules byte-identical across every turn.

> **An honest note on boundaries:** Syntax alone does not stop an LLM from obeying raw Markdown if you paste files directly into a prompt. AFM's safety and caching gains kick in when your harness compiles AFM into separate prompt channels or enforces `afm lint` on agent writes.

## Try it in 30 seconds

Run the exact same 4-scenario demo (prompt injection defense, authority lattice, breakout-safe wrapping, and scoped compilation) in TypeScript or Python:

```bash
npm run demo
python3 examples/demo.py
```

### TypeScript API (zero runtime dependencies)

```ts
import { parseAfm, compileAfm, splitPromptChannels, lintAfm } from "afm-md";

const doc = parseAfm(rawText, {
  file: "AGENTS.md",
  activePaths: ["src/audio/player.ts"],
  maxAuthor: "repo",
});
const ctx = compileAfm(doc, { activePaths: ["src/audio/player.ts"], maxAuthor: "repo" });
const { stablePrefix, volatileSuffix } = splitPromptChannels(ctx, { compact: true });
const diagnostics = lintAfm(doc, { today: "2026-11-21", maxAuthor: "repo" });
```

### Python API (zero runtime dependencies, Python 3.10+)

```python
from afm_md import parse_afm, compile_afm, split_prompt_channels

doc = parse_afm(raw_text, file="AGENTS.md", active_paths=["src/audio/player.py"], max_author="repo")
ctx = compile_afm(doc, active_paths=["src/audio/player.py"], max_author="repo")
channels = split_prompt_channels(ctx, compact=True)
```

### CLI

```bash
afm index . --max-author repo
afm lint . --strict --max-author repo
afm compile . --path src/audio/player.ts --format prompt --compact --no-prose
cat untrusted.log | afm wrap data format=log source=ci
```

## Drop-in adoption

You can adopt AFM gradually without rewriting your harness:

| Integration | Where it lives | What it does |
|---|---|---|
| Agent authoring skill | `SKILL.md` | Teaches agents to write valid `afm/0.1` callouts in 15 lines |
| GitHub Action | `hooks/github-action-afm-lint.yml` | Lints `.md` and `.afm` files on every PR |
| Pre-commit hook | `.pre-commit-hooks.yaml` | Catches privilege escalation and expired facts locally |
| Claude Code guard | `hooks/claude-code-settings.json` + `hooks/afm-guard.py` | Blocks unsafe agent writes immediately via `PostToolUse` |

## Explore the repo

| Path | Contents |
|---|---|
| `SPEC.md` | Full AFM v0.1 specification |
| `src/` | Zero-dependency TypeScript parser, compiler, linter, serializer, and CLI |
| `python/` | Zero-dependency Python 3.10+ port (`afm_md` + `afm-py`) |
| `conformance/` | Language-agnostic `.md` + `.expected.json` test suite for any port |
| `examples/` & `bench/` | Runnable demos and comparative benchmark suites |

## License

MIT

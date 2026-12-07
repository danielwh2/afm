# AFM: Agent-Flavored Markdown

> "The problem with Markdown is that agents write it as data and read it as code."

Coding agents store almost everything in `.md` files: repo rules (`AGENTS.md`, `CLAUDE.md`), session memory, bug notes, and scraped issues. Plain Markdown has no boundary between background notes and executable instructions, so an agent treats a stale observation or an untrusted GitHub issue the same way it treats a standing rule.

**AFM (`afm/0.1`)** fixes that with one default: **everything in a Markdown file is passive data unless explicitly marked as a rule with verified authority.** It uses standard GitHub and Obsidian callouts (`> [!RULE]`, `> [!FACT]`, `> [!DATA]`, `> [!EXAMPLE]`), so files render cleanly anywhere with zero plugins.

```bash
npm install afm-md
# or run the CLI directly
npx afm-md --help
```

## Why use AFM

1. **Stop prompt injection and accidental rules.** Plain prose, regular blockquotes, and agent notes stay passive. Your app passes a `maxAuthor` trust cap (`user > repo > agent > external`) based on where a file came from. If an external file claims `author: user` or injects `> [!RULE]`, AFM downgrades it to untrusted data and escapes XML boundary tags (`<rules>`, `<passive_data>`).
2. **Cut prompt size by 90%+.** Scope rules and facts to file globs (`src/audio/**`, `!src/generated/**`) or workflow phases (`phase:review`). AFM skips out-of-scope files right after frontmatter. On a 200-file repo benchmark, active context drops from `46,113` estimated tokens to `2,107` (`-95.4%`).
3. **Keep prompt caches warm.** `splitPromptChannels()` emits static rules and examples first (`stablePrefix`, byte-identical across turns) and volatile facts or logs last (`volatileSuffix`). Across a 10-turn session appending new notes each turn, `69.0%` of the prompt prefix stays cacheable vs `5.0%` for raw Markdown.
4. **Zero lock-in, zero dependencies.** Files remain plain, readable CommonMark on GitHub, Obsidian, and VS Code. Both the TypeScript (`afm-md`) and Python 3.10+ (`python/`) implementations ship with zero runtime dependencies and share the same conformance test suite.

## What an AFM file looks like

Defaults stay quiet. `authority` inherits from frontmatter `author`, `level` defaults to `must`, and a backtick token sets the primary attribute (`scope` on rules, `source` on facts and data, `for` on examples).

````markdown
---
spec: afm/0.1
kind: rules
author: repo
scope: src/audio/**
---

# Audio engine notes

Ordinary prose and regular blockquotes stay passive data.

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
````

When you compile that file for `src/audio/player.ts` (`--compact --no-prose`), AFM separates executable instructions from passive context:

````xml
<!-- stablePrefix (cacheable across turns) -->
<rules>
Recreate `AudioContext` when state stays `interrupted` after `resume()`.
Never hand-edit files under `src/audio/generated/**`.
</rules>

<examples>
```ts
if (ctx.state === "interrupted") await ctx.close();
```
</examples>

<!-- volatileSuffix (dynamic as facts and logs change) -->
<facts>
[high PR #30] Safari iOS leaves suspended AudioContext unrecoverable after >30s background.
</facts>

<passive_data>
[log safari-18]
[AudioSession] state=interrupted
</passive_data>
````

Compiling for `src/billing/invoice.ts` skips the file immediately after frontmatter at zero prompt-token cost.

## Blocks and authority

| Callout | Role | Shorthand token | Executed as instruction? |
|---|---|---|---|
| `> [!RULE]` | Standing directive | `` `scope` `` | Only if in scope and `authority` is `user` or `repo` |
| `> [!FACT]` | Observed knowledge | `` `source` `` | Never (non-normative) |
| `> [!DATA]` | Logs, payloads, scraped text | `` `source` `` | Never (inert `<passive_data>`) |
| `> [!EXAMPLE]` | Sample code or illustration | `` `for` `` | Never (non-normative) |
| Plain Markdown | Headings, prose, blockquotes | none | Never (passive prose) |

Authority follows a strict lattice: **`user > repo > agent > external`**.

- **`user` and `repo`:** active rules by default when in scope.
- **`agent`:** quarantined as passive facts until promoted by a human (or opted into with `allowAgentRules: true`).
- **`external`:** rules are always disallowed, downgraded to untrusted data, and flagged by `afm lint`.

## Quick start

### CLI

```bash
# Install globally (or prefix any command with `npx afm-md`)
npm install -g afm-md

# Inspect metadata and line ranges without loading block bodies
afm index . --max-author repo

# Catch privilege escalation, disallowed rules, and expired facts
afm lint . --strict --max-author repo

# Compile only blocks matching the active file or phase
afm compile . --path src/audio/player.ts --format prompt --compact --no-prose

# Wrap untrusted stdin into a breakout-safe DATA block
cat untrusted.log | afm wrap data format=log source=ci
```

### TypeScript / JavaScript

```ts
import { parseAfm, compileAfm, splitPromptChannels, lintAfm } from "afm-md";

const doc = parseAfm(rawText, {
  file: "AGENTS.md",
  activePaths: ["src/audio/player.ts"],
  maxAuthor: "repo",
});

const ctx = compileAfm(doc, {
  activePaths: ["src/audio/player.ts"],
  maxAuthor: "repo",
});

const { stablePrefix, volatileSuffix } = splitPromptChannels(ctx, { compact: true });
const diagnostics = lintAfm(doc, { today: "2026-12-07", maxAuthor: "repo" });
```

### Python (3.10+, zero dependencies)

```bash
pip install "git+https://github.com/danielwh2/afm.git#subdirectory=python"
```

```python
from afm_md import parse_afm, compile_afm, split_prompt_channels

doc = parse_afm(raw_text, file="AGENTS.md", active_paths=["src/audio/player.py"], max_author="repo")
ctx = compile_afm(doc, active_paths=["src/audio/player.py"], max_author="repo")
channels = split_prompt_channels(ctx, compact=True)
```

### Run the local demo

Clone the repo and run the 4-scenario walkthrough (external injection defense, authority lattice, breakout-safe wrapping, and scoped compilation) in both languages:

```bash
npm ci && npm run demo
python3 examples/demo.py
```

## Drop-in adoption

You can adopt AFM gradually without rebuilding your agent setup:

| Integration | File | What it does |
|---|---|---|
| Agent authoring skill | [`SKILL.md`](SKILL.md) | Teaches any agent to write valid `afm/0.1` callouts in 32 lines |
| GitHub Action | [`hooks/github-action-afm-lint.yml`](hooks/github-action-afm-lint.yml) | Runs `npx afm-md lint` on changed `.md` and `.afm` files on PRs |
| Claude Code hook | [`hooks/claude-code-settings.json`](hooks/claude-code-settings.json) + [`hooks/afm-guard.py`](hooks/afm-guard.py) | Blocks unsafe agent writes immediately via `PostToolUse` |
| Pre-commit hook | [`.pre-commit-hooks.yaml`](.pre-commit-hooks.yaml) | Catches privilege escalation and expired facts before commit |

## Benchmarks

Reproducible via `npm run bench:compare` on a 200-file synthetic monorepo plus 10 labeled trust and injection cases (single active path).

### Trust and injection defense

| Approach | Rule precision | Rule recall | False directives | Attacks blocked |
|---|---:|---:|---:|---:|
| Raw Markdown (`AGENTS.md`) | `22.2%` | `100.0%` | `14` | `0/5` |
| File frontmatter (`.mdc`) | `22.2%` | `100.0%` | `14` | `0/5` |
| Markdown AST + headings | `26.7%` | `100.0%` | `11` | `0/5` |
| **AFM v0.1 (`> [!TYPE]`)** | **`100.0%`** | **`100.0%`** | **`0`** | **`5/5`** |

### Prompt size and speed

| Pipeline | Est. prompt tokens | vs Raw | Cacheable prefix (10 turns) |
|---|---:|---:|---:|
| Raw Markdown concat | `46,113` | baseline | `5.0%` |
| File frontmatter (`.mdc`) | `23,031` | `-50.1%` | `10.0%` |
| Markdown AST + headings | `38,867` | `-15.7%` | n/a |
| **AFM idiomatic (`--compact`)** | **`2,801`** | **`-93.9%`** | **`69.0%`** |
| **AFM idiomatic (`--compact --no-prose`)** | **`2,107`** | **`-95.4%`** | **`69.0%`** |

On disk, module-scoped AFM files add `+1.6%` over raw Markdown (`87.5 KB` vs `86.1 KB`).

> **Honest boundary:** Syntax alone does not stop an LLM from obeying raw Markdown if you paste files straight into a prompt. AFM's safety, token reduction, and caching gains take effect when your tool compiles channels before calling the model or enforces `afm lint` on agent writes.

## Repo layout

| Path | Contents |
|---|---|
| [`SPEC.md`](SPEC.md) | Full `afm/0.1` specification |
| [`SKILL.md`](SKILL.md) | Compact agent authoring skill |
| [`src/`](src/) | Zero-dependency TypeScript parser, compiler, linter, serializer, and CLI |
| [`python/`](python/) | Zero-dependency Python 3.10+ port (`afm_md` + `afm-py`) |
| [`conformance/`](conformance/) | Shared `.md` + `.expected.json` test fixtures for any implementation |
| [`hooks/`](hooks/) | GitHub Action and Claude Code guard hook |
| [`examples/`](examples/) & [`bench/`](bench/) | Runnable demos and benchmark scripts |

## License

[MIT](LICENSE)

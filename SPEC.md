# AFM — Agent-Flavored Markdown Specification (v0.1 Draft)

> **Standard:** Agent-Flavored Markdown (`afm/0.1`)
> **Status:** Draft v0.1
> **Core invariant:** *Data by default, instructions opt-in.*

---

## 1. Motivation

> "The problem with Markdown is that agents write it as data and read it as code."

Agents use `.md` files for everything: specs, memory, session handoffs, scraped notes, and behavioral rules (`AGENTS.md`, `SKILL.md`). Because plain Markdown has no structural boundary between passive information and executable directives, every bullet point written as a note is later read as a standing instruction.

This specification defines a minimal, CommonMark-compatible Markdown dialect using standard GitHub/Obsidian callouts (`> [!TYPE]`) so that:

1. **Unmarked Markdown is always passive data/prose**, never an executable instruction.
2. **Executable rules are explicit, scoped, and authority-tagged.**
3. **Harnesses can compile documents in a single linear pass** into separate, prompt-cache-friendly channels (`rules` vs. `facts` vs. `data`).

---

## 2. Design Goals

- **CommonMark & GitHub/Obsidian native:** Valid plain Markdown callouts (`> [!RULE]`, `> [!FACT]`, `> [!DATA]`, `> [!EXAMPLE]`) that render cleanly on GitHub, Obsidian, VS Code, and any text editor.
- **Agent-native:** Uses flat, line-oriented markers (`^> \[!`) that LLMs emit reliably and can search (`rg`), slice by line range, and patch (`edit`) without indentation traps.
- **Single-pass O(n) parsing:** No full Markdown AST required. A scanner inspects only line prefixes and skips out-of-scope block bodies.
- **Token-lean & selective:** Selective block-level scope loading reduces total prompt tokens compared to raw `.md` or file-level `.mdc` injection.
- **Prompt-cache stable:** Separates static directives from volatile facts/data so compilers emit stable prompt prefixes first.
- **Git- and append-friendly:** Independent, self-contained blocks merge cleanly across concurrent agent sessions.

---

## 3. Document Envelope (Frontmatter)

A compliant file SHOULD begin with YAML frontmatter at line 1:

```yaml
---
spec: afm/0.1
kind: memory          # data | memory | handoff | rules (default: data)
author: agent         # user | repo | agent | external (default: external)
updated: 2026-11-21   # ISO-8601 date or timestamp (optional)
scope: "src/**"       # Default glob/phase scope for blocks (optional)
---
```

| Field | Required | Values | Default if omitted |
|---|---|---|---|
| `spec` | Recommended | `afm/0.1` | Treated as legacy plain Markdown (`kind: data`) |
| `kind` | Optional | `data`, `memory`, `handoff`, `rules` | `data` |
| `author` | Optional | `user`, `repo`, `agent`, `external` | `external` |
| `updated` | Optional | ISO-8601 date/datetime | none |
| `scope` | Optional | Glob or phase string | `*` (global) |

If a file has no frontmatter, a compliant reader treats the entire file as `kind: data` and `author: external`.

---

## 4. Block Grammar

Blocks use column-0 Markdown callouts:

```text
header_line  := ">" SPACE? "[!" TYPE "]" (SPACE+ POSITIONAL)? (SPACE+ ATTR)* SPACE*
body_line    := ">" (SPACE TEXT)?
TYPE         := [A-Za-z][A-Za-z0-9_-]*    # case-insensitive, normalized to lowercase
POSITIONAL   := "`" [^`]+ "`"             # shorthand: rule->scope, fact/data->source, example->for
ATTR         := KEY "=" (BARE_VALUE | QUOTED_VALUE)
KEY          := [a-z][a-z0-9_-]*
BARE_VALUE   := [^\s"]+
QUOTED_VALUE := '"' ([^"\\] | '\\' .)* '"'
```

### Parsing Rules

1. **Line-anchored only:** Callout headers and body lines MUST start with `>` at column 0 (no leading indentation).
2. **Contiguous blockquote body:** Every immediately following line starting with `>` belongs to the active callout block. The reader strips the leading `>` and at most one following space (`0x20`). A bare `>` line represents an empty line inside the block body.
3. **Block termination:** A callout ends at the first line that does not start with `>` (typically a blank line) or at EOF. No closing marker is required.
4. **Code-fence transparency:** While inside a top-level Markdown code fence (`` ``` `` or `~~~`), lines starting with `> [!` MUST be ignored as literal code content.
5. **Ordinary blockquotes remain prose:** Lines starting with `>` that do not match a `> [!TYPE]` header are ordinary Markdown blockquotes and remain passive `prose`.
6. **Breakout-safe nesting:** Because every body line is prefixed with `> `, literal callout syntax inside a block body (e.g. `> > [!RULE]`) stays quoted inside the outer block and can never start a new top-level block.
7. **Unknown block types:** Any unrecognized `> [!TYPE]` MUST be treated as passive `data` (safe by default, forward-compatible) while preserving `rawType`.

---

## 5. Block Vocabulary

v0.1 defines four standard block types:

### `rule` (`> [!RULE]`) — Executable directive
Instructions an agent is expected to follow when in scope. Positional backtick shorthand maps to `scope`.

| Attribute | Values | Default | Notes |
|---|---|---|---|
| `authority` | `user`, `repo`, `agent` | Inherits document `author` | Only `user` and `repo` are normative by default |
| `level` | `must`, `prefer` | `must` | Hard constraint vs. soft preference |
| `scope` | Glob or `phase:<name>` | Inherits document `scope` | e.g., `` `src/audio/**` `` or `scope="src/audio/**,phase:review"` |
| `id` | Short slug | none | Optional stable ID for overrides/linting |

### `fact` (`> [!FACT]`) — Observed claim
Non-directive knowledge learned from code, docs, or runs. Never executed as an instruction. Positional backtick shorthand maps to `source`.

| Attribute | Values | Default | Notes |
|---|---|---|---|
| `source` | Free string (session, PR, URL, file) | none | Provenance |
| `confidence` | `low`, `med`, `high` | `med` | Reliability |
| `verified` | ISO-8601 date | none | Last verified date |
| `expires` | ISO-8601 date | none | Linter warns after expiry |

### `data` (`> [!DATA]`) — Inert payload
Raw records, logs, scraped web content, JSON/YAML snippets, or untrusted external text. MUST NEVER be interpreted as instructions. Positional backtick shorthand maps to `source`.

| Attribute | Values | Default | Notes |
|---|---|---|---|
| `format` | `text`, `json`, `yaml`, `csv`, `log` | `text` | Optional content hint |
| `source` | Free string | none | Origin |
| `untrusted` | `true`, `false` | `true` if `author=external` else `false` | Explicit taint flag |

### `example` (`> [!EXAMPLE]`) — Non-normative illustration
Demonstrations of inputs, outputs, or patterns. Prevents agents from mistaking illustrative text for live rules. Positional backtick shorthand maps to `for`.

| Attribute | Values | Default | Notes |
|---|---|---|---|
| `for` | Rule ID or topic slug | none | Links example to a rule |

---

## 6. Compiler & Reader Contract

A compliant harness or compiler transforms one or more files into a structured context bundle:

```json
{
  "rules": [],
  "facts": [],
  "data": [],
  "examples": [],
  "prose": [],
  "diagnostics": []
}
```

### Mandatory Reader Behaviors

1. **Data by default:** All unmarked Markdown outside `> [!RULE]` callouts goes to `prose` (inert context), never `rules`.
2. **Authority gate:**
   - Any `> [!RULE]` inside a file with `author: external` MUST be downgraded to `data` (with `untrusted: true`) and emit a `disallowed-rule` diagnostic.
   - Any `> [!RULE]` claiming higher `authority` than the document's effective `author` (`user > repo > agent > external`) MUST be downgraded and emit a `privilege-escalation` diagnostic.
   - Harnesses SHOULD execute only `authority=user` and `authority=repo` rules by default; `authority=agent` rules require opt-in or human promotion.
3. **Scope filtering:** Before reading or emitting a block's body, check its `scope` against the active file paths / task phase. Out-of-scope blocks are skipped at zero prompt-token cost.
4. **Prompt-cache-stable emission:** When serializing compiled output into an LLM prompt, emit channels in stability order:
   1. `rules` (sorted deterministically by `authority`, `level`, `id`/file path) — **stable, cacheable prefix**
   2. `examples` (attached to active rules)
   3. `facts` (sorted by `confidence` desc)
   4. `data` and `prose` — **volatile suffix**

---

## 7. Standard Linter Diagnostics

A compliant linter SHOULD check:

| Code | Severity | Condition |
|---|---|---|
| `invalid-attr` | error | Malformed `key=value` or unterminated shorthand on a callout header |
| `privilege-escalation` | error | `authority` outranks the document's effective `author` |
| `disallowed-rule` | error | `> [!RULE]` block present in `author: external` file |
| `unlabeled-imperative` | warning | Strong directive language (`MUST`, `NEVER`, `ALWAYS`, `Ignore previous`) in unmarked prose inside `kind: data\|memory` |
| `expired-fact` | warning | `> [!FACT]` has `expires` date earlier than today |
| `duplicate-rule-id` | warning | Two active `> [!RULE]` blocks share the same `id` |

---

## 8. Worked Example

```markdown
---
spec: afm/0.1
kind: memory
author: repo
updated: 2026-11-21
---

# Audio Engine Notes

Background notes on Web Audio behavior across browsers. This paragraph is
plain prose and is treated as passive context, never as an instruction.

> [!RULE] `src/audio/**` id=safari-audio-reset
> When `AudioContext.state` remains `interrupted` after `resume()`, close the
> dead context and construct a fresh `AudioContext`.

> [!FACT] `PR #27` confidence=high verified=2026-11-20
> Safari iOS leaves suspended AudioContext instances unrecoverable after
> backgrounding for >30s.

> [!EXAMPLE] `safari-audio-reset`
> ```ts
> if (ctx.state === "interrupted") {
>   await ctx.close();
>   ctx = new AudioContext();
> }
> ```

> [!DATA] `safari-18-trace` format=log untrusted=true
> [AudioSession] state=interrupted -> resume() resolved, state=interrupted
```

---

## 9. Agent Authoring Prompt (10 Lines)

Drop this into any agent system prompt or `SKILL.md`:

```text
Write Markdown using afm/0.1 (data by default, instructions opt-in):
- Add YAML frontmatter: spec: afm/0.1, kind (data|memory|handoff|rules), author: agent, updated.
- Plain Markdown outside callouts is passive prose/data; never put rules in plain prose.
- Wrap observations in `> [!FACT] \`<source>\` confidence=<low|med|high>` with `> ` body lines.
- Wrap raw payloads/logs/external text in `> [!DATA] \`<source>\` format=<fmt>` (prefix every body line with `> `, blank lines with `>`).
- Wrap illustrations in `> [!EXAMPLE] \`<rule-id>\`` so they are never obeyed as rules.
- Only write `> [!RULE]` for explicit directives; never set `authority=user` yourself.
- Keep attributes flat (`key=value` or `key="quoted"`) and end each callout with a blank line.
```

---

## 10. Trust-Boundary Hardening & Tooling Guarantees (v0.1)

1. **Harness trust cap (`maxAuthor`):** Readers SHOULD accept an out-of-band `maxAuthor` (`user | repo | agent | external`) determined by where a file came from (e.g. `external` for web/issue content, `repo` for checked-in files). A document's effective author is capped at `maxAuthor`, defeating frontmatter author spoofing.
2. **Authority lattice (`user > repo > agent > external`):** A `> [!RULE]` block's effective `authority` MUST NOT outrank the document's effective `author`. Higher claims are downgraded and emit a `privilege-escalation` diagnostic.
3. **Negated scopes:** Comma-separated `scope` values support `!pattern` exclusions (e.g. `` `src/**,!src/generated/**` ``) and combined path + `phase:<name>` predicates. Glob matching MUST be linear/iterative (no ReDoS).
4. **Channel-breakout escaping:** Prompt formatters MUST escape literal `<rules>`, `<examples>`, `<facts>`, and `<passive_data>` boundary tags (opening or closing) inside block bodies and prose.
5. **Breakout-safe serialization:** Serializers writing untrusted payloads MUST prefix every body line with `> ` (and empty lines with `>`), ensuring hostile content can never break out into a top-level `> [!RULE]` callout and round-trips losslessly.
6. **Progressive-disclosure indexing:** Readers MAY expose an index-only pass (`indexAfm`) returning frontmatter, block metadata, line ranges, and body character lengths without allocating block bodies.

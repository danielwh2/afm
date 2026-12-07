# afm-md (Python)

Zero-dependency Python 3.10+ implementation of **AFM (Agent-Flavored Markdown, `afm/0.1`)**.

Everything in a Markdown file stays passive data unless marked as a rule (`> [!RULE]`) with verified authority (`user > repo > agent > external`).

## Install

Install directly from GitHub (or from a local clone of this repo):

```bash
pip install "git+https://github.com/danielwh2/afm.git#subdirectory=python"
# or from a local checkout
pip install ./python
```

## Quick start

```python
from afm_md import parse_afm, compile_afm, split_prompt_channels

doc = parse_afm(markdown_text, max_author="repo")
ctx = compile_afm(doc, active_paths=["src/audio/player.ts"], include_prose=False)
channels = split_prompt_channels(ctx, compact=True)
# channels.stable_prefix -> cacheable rules + examples
# channels.volatile_suffix -> dynamic facts + passive data
```

## CLI

```bash
afm-py index . --max-author repo
afm-py lint . --strict --max-author repo
afm-py compile . --path src/audio/player.ts --format prompt --compact --no-prose
```

Full specification, benchmarks, TypeScript package, and hooks: [github.com/danielwh2/afm](https://github.com/danielwh2/afm).

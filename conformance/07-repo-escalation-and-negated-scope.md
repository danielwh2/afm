---
spec: afm/0.1
kind: rules
author: repo
updated: 2026-11-21
---

> [!RULE] id=spoofed-user authority=user level=must
> A repo file cannot claim user authority.

> [!RULE] `src/**,!src/audio/**` id=excluded-audio authority=repo level=must
> Applies to src except audio.

> [!RULE] `src/audio/**,src/synth/**` id=matched-audio authority=repo level=prefer
> Applies to audio and synth.

---
spec: afm/0.1
kind: rules
author: repo
updated: 2026-11-21
---

:::rule id=spoofed-user authority=user level=must
A repo file cannot claim user authority.
:::

:::rule id=excluded-audio authority=repo level=must scope="src/**,!src/audio/**"
Applies to src except audio.
:::

:::rule id=matched-audio authority=repo level=prefer scope="src/audio/**,src/synth/**"
Applies to audio and synth.
:::

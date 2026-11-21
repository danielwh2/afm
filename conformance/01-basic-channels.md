---
spec: afm/0.1
kind: memory
author: user
updated: 2026-11-21
---

# Audio Engine Notes

Background prose is passive by default.

:::rule id=b-pref authority=repo level=prefer
Prefer Web Audio synthesis over static MP3 files.
:::

:::rule id=a-must authority=user level=must scope="src/audio/**"
Recreate `AudioContext` when state stays `interrupted` after `resume()`.
:::

:::fact source="PR #27" confidence=low
Old Safari versions occasionally mute audio on first tap.
:::

:::fact source="PR #30" confidence=high verified=2026-11-20
Safari iOS leaves suspended AudioContext unrecoverable after >30s background.
:::

:::example for=a-must
```ts
if (ctx.state === "interrupted") {
  await ctx.close();
}
```
:::

:::data format=log source="safari-18"
[AudioSession] state=interrupted
:::

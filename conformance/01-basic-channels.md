---
spec: afm/0.1
kind: memory
author: user
updated: 2026-11-21
---

# Audio Engine Notes

Background prose is passive by default.

> [!RULE] id=b-pref authority=repo level=prefer
> Prefer Web Audio synthesis over static MP3 files.

> [!RULE] `src/audio/**` id=a-must authority=user level=must
> Recreate `AudioContext` when state stays `interrupted` after `resume()`.

> [!FACT] `PR #27` confidence=low
> Old Safari versions occasionally mute audio on first tap.

> [!FACT] `PR #30` confidence=high verified=2026-11-20
> Safari iOS leaves suspended AudioContext unrecoverable after >30s background.

> [!EXAMPLE] `a-must`
> ```ts
> if (ctx.state === "interrupted") {
>   await ctx.close();
> }
> ```

> [!DATA] `safari-18` format=log
> [AudioSession] state=interrupted

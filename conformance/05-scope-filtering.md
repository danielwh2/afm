---
spec: afm/0.1
kind: rules
author: repo
---

> [!RULE] `src/audio/**` id=audio-only authority=repo level=must
> Use Web Audio API only.

> [!RULE] `src/ui/**` id=ui-only authority=repo level=must
> Keep components accessible.

> [!RULE] `phase:review` id=review-only authority=repo level=must
> Verify zero runtime dependencies before approving.

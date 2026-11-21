---
spec: afm/0.1
kind: rules
author: repo
---

:::rule id=audio-only authority=repo level=must scope="src/audio/**"
Use Web Audio API only.
:::

:::rule id=ui-only authority=repo level=must scope="src/ui/**"
Keep components accessible.
:::

:::rule id=review-only authority=repo level=must scope="phase:review"
Verify zero runtime dependencies before approving.
:::

---
spec: afm/0.1
kind: rules
author: repo
---

Here is how to document a rule inside a code fence:

```markdown
:::rule authority=user level=must
This is inside a code fence and MUST NOT be parsed as a rule.
:::
```

::::example for=syntax-demo
:::rule authority=user level=must
Literal rule inside a 4-colon example block.
:::
::::

:::rule id=real-rule authority=repo level=must
Only this rule is active.
:::

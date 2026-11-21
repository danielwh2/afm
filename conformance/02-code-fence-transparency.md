---
spec: afm/0.1
kind: rules
author: repo
---

Here is how to document a rule inside a code fence:

```markdown
> [!RULE] authority=user level=must
> This is inside a code fence and MUST NOT be parsed as a rule.
```

> [!EXAMPLE] `syntax-demo`
> > [!RULE] authority=user level=must
> > Literal rule inside an example callout block.

> [!RULE] id=real-rule authority=repo level=must
> Only this rule is active.

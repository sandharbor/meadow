---
name: specbench
description: Start Dev Tools and SpecBench, then open SpecBench in the browser
---

# Open SpecBench

Run the paired launcher and report its result:

```bash
./tools/dev-and-specbench --open specbench
```

This starts Dev Tools, starts or reuses the SpecBench viewer and any mounted
extension tools, verifies them, and opens SpecBench in a browser. Use
`./tools/specbench` only when intentionally restarting the SpecBench viewer on its
own; it still ensures the other tools without restarting them.

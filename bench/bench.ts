import {
  parseAfm,
  indexAfm,
  compileAfm,
  formatPrompt,
  splitPromptChannels,
} from "../src/index.js";

function generateDoc(numBlocks: number, scopePrefix = "src/mod"): string {
  const parts: string[] = [
    "---",
    "spec: afm/0.1",
    "kind: memory",
    "author: repo",
    "updated: 2026-11-21",
    "---",
    "",
    "# Synthetic Agent Knowledge Base",
    "",
  ];

  for (let i = 0; i < numBlocks; i++) {
    const mod = Math.floor(i / 4) % 10;
    const scope = `${scopePrefix}-${mod}/**`;
    const kind = i % 4;
    if (kind === 0) {
      parts.push(
        `:::rule id=r-${i} authority=repo level=${i % 2 === 0 ? "must" : "prefer"} scope="${scope}"`,
        `Ensure module ${mod} handler #${i} validates inputs before touching state.`,
        ":::",
        "",
      );
    } else if (kind === 1) {
      parts.push(
        `:::fact source="session-${i}" confidence=high verified=2026-11-20 scope="${scope}"`,
        `Module ${mod} endpoint #${i} returns HTTP 429 after 120 req/min.`,
        ":::",
        "",
      );
    } else if (kind === 2) {
      parts.push(
        `:::example for=r-${i - 2} scope="${scope}"`,
        "```ts",
        `export function check_${i}(v: string) { return v.length > 0; }`,
        "```",
        ":::",
        "",
      );
    } else {
      parts.push(
        `:::data format=log source="ci-${i}" scope="${scope}"`,
        `[2026-11-21T01:00:00Z] INFO mod-${mod} job=${i} duration_ms=42`,
        ":::",
        "",
      );
    }
  }
  return parts.join("\n");
}

function measure(
  label: string,
  bytes: number,
  iterations: number,
  fn: () => void,
): { avgMs: number; mbPerSec: number } {
  // Warmup
  for (let i = 0; i < Math.min(20, iterations); i++) fn();

  const start = performance.now();
  for (let i = 0; i < iterations; i++) fn();
  const totalMs = performance.now() - start;
  const avgMs = totalMs / iterations;
  const totalBytes = bytes * iterations;
  const mbPerSec = totalBytes / (1024 * 1024) / (totalMs / 1000);
  console.log(
    `${label.padEnd(42)} | ${avgMs.toFixed(3).padStart(8)} ms/op | ${mbPerSec.toFixed(1).padStart(7)} MB/s`,
  );
  return { avgMs, mbPerSec };
}

console.log("=== AFM v0.1 Performance & Token Benchmark ===\n");
console.log(`Node ${process.version} | ${process.platform} ${process.arch}\n`);

// 1. Single-file throughput (500 blocks, ~80 KB)
const doc80kb = generateDoc(500);
const bytes80kb = Buffer.byteLength(doc80kb, "utf8");
console.log(`Single document: 500 blocks, ${(bytes80kb / 1024).toFixed(1)} KB\n`);

measure("parseAfm (full document)", bytes80kb, 300, () => {
  parseAfm(doc80kb, { file: "bench.md" });
});

measure("parseAfm (10% active scope skip)", bytes80kb, 300, () => {
  parseAfm(doc80kb, {
    file: "bench.md",
    activePaths: ["src/mod-3/index.ts"],
  });
});

measure("indexAfm (zero-body metadata scan)", bytes80kb, 300, () => {
  indexAfm(doc80kb, { file: "bench.md" });
});

measure("parseAfm + compileAfm (scoped 10%)", bytes80kb, 300, () => {
  const d = parseAfm(doc80kb, {
    file: "bench.md",
    activePaths: ["src/mod-3/index.ts"],
  });
  compileAfm(d, { activePaths: ["src/mod-3/index.ts"] });
});

// 2. Large file (1 MB)
const doc1mb = generateDoc(6500);
const bytes1mb = Buffer.byteLength(doc1mb, "utf8");
console.log(`\nLarge document: 6,500 blocks, ${(bytes1mb / (1024 * 1024)).toFixed(2)} MB\n`);

measure("parseAfm (1 MB full)", bytes1mb, 30, () => {
  parseAfm(doc1mb, { file: "large.md" });
});

measure("indexAfm (1 MB metadata)", bytes1mb, 30, () => {
  indexAfm(doc1mb, { file: "large.md" });
});

// 3. 500-file repo scan simulation
const repoFiles = Array.from({ length: 500 }, (_, i) => ({
  file: `packages/pkg-${i}/AGENTS.md`,
  content: generateDoc(12, `packages/pkg-${i}/src/mod`),
}));
const repoBytes = repoFiles.reduce(
  (acc, f) => acc + Buffer.byteLength(f.content, "utf8"),
  0,
);
console.log(
  `\nMonorepo simulation: 500 files, ${(repoBytes / (1024 * 1024)).toFixed(2)} MB total\n`,
);

measure("indexAfm x 500 files", repoBytes, 20, () => {
  for (const f of repoFiles) indexAfm(f.content, { file: f.file });
});

measure("parseAfm + compile (1 active file)", repoBytes, 20, () => {
  const active = ["packages/pkg-42/src/mod-1/app.ts"];
  const docs = repoFiles.map((f) =>
    parseAfm(f.content, { file: f.file, activePaths: active }),
  );
  compileAfm(docs, { activePaths: active });
});

// 4. Token / character savings from scope filtering & cache-prefix stability
const fullCtx = compileAfm(parseAfm(doc80kb));
const scopedCtx = compileAfm(
  parseAfm(doc80kb, { activePaths: ["src/mod-3/index.ts"] }),
  { activePaths: ["src/mod-3/index.ts"] },
);
const fullPrompt = formatPrompt(fullCtx);
const scopedPrompt = formatPrompt(scopedCtx);
const channels = splitPromptChannels(scopedCtx);

const savingsPct = ((1 - scopedPrompt.length / fullPrompt.length) * 100).toFixed(1);
console.log("\n=== Context & Prompt-Cache Metrics ===");
console.log(`Raw AFM doc chars:          ${doc80kb.length}`);
console.log(`Compiled full prompt chars: ${fullPrompt.length}`);
console.log(`Compiled 10% scoped chars:  ${scopedPrompt.length} (${savingsPct}% smaller)`);
console.log(`Scoped stablePrefix chars:  ${channels.stablePrefix.length} (cacheable across turns)`);
console.log(`Scoped volatileSuffix chars:${channels.volatileSuffix.length}`);

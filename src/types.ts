export type DocumentKind = "data" | "memory" | "handoff" | "rules";
export type AuthorKind = "user" | "repo" | "agent" | "external";
export type BlockType = "rule" | "fact" | "data" | "example";
export type RuleAuthority = "user" | "repo" | "agent";
export type RuleLevel = "must" | "prefer";
export type FactConfidence = "low" | "med" | "high";
export type DataFormat = "text" | "json" | "yaml" | "csv" | "log";
export type DiagnosticSeverity = "error" | "warning";

export type DiagnosticCode =
  | "invalid-attr"
  | "privilege-escalation"
  | "disallowed-rule"
  | "unlabeled-imperative"
  | "expired-fact"
  | "duplicate-rule-id";

export interface AfmFrontmatter {
  spec?: string;
  kind: DocumentKind;
  author: AuthorKind;
  updated?: string;
  scope?: string;
  hasFrontmatter: boolean;
  extra?: Record<string, string>;
}

export interface AfmDiagnostic {
  code: DiagnosticCode;
  severity: DiagnosticSeverity;
  message: string;
  file?: string;
  line: number;
}

export interface AfmRawBlock {
  type: BlockType;
  rawType: string;
  attrs: Record<string, string>;
  body: string;
  startLine: number;
  endLine: number;
  file?: string;
}

export interface AfmProseSegment {
  body: string;
  startLine: number;
  endLine: number;
  file?: string;
}

export interface AfmDocument {
  file?: string;
  frontmatter: AfmFrontmatter;
  blocks: AfmRawBlock[];
  prose: AfmProseSegment[];
  diagnostics: AfmDiagnostic[];
  /** Number of blocks skipped during fast-path scope scanning. */
  skippedBlocks: number;
}

export interface AfmIndexBlock {
  type: BlockType;
  rawType: string;
  id?: string;
  authority?: string;
  level?: string;
  scope?: string;
  source?: string;
  confidence?: string;
  expires?: string;
  for?: string;
  startLine: number;
  endLine: number;
  bodyChars: number;
}

export interface AfmIndex {
  file?: string;
  frontmatter: AfmFrontmatter;
  blocks: AfmIndexBlock[];
  lineCount: number;
  byteLength: number;
}

export interface CompiledRule {
  id?: string;
  authority: RuleAuthority;
  level: RuleLevel;
  scope?: string;
  body: string;
  file?: string;
  startLine: number;
  endLine: number;
}

export interface CompiledFact {
  source?: string;
  confidence: FactConfidence;
  verified?: string;
  expires?: string;
  scope?: string;
  body: string;
  file?: string;
  startLine: number;
  endLine: number;
}

export interface CompiledData {
  format: DataFormat;
  source?: string;
  untrusted: boolean;
  scope?: string;
  body: string;
  file?: string;
  startLine: number;
  endLine: number;
}

export interface CompiledExample {
  for?: string;
  scope?: string;
  body: string;
  file?: string;
  startLine: number;
  endLine: number;
}

export interface CompileStats {
  totalBlocks: number;
  emittedBlocks: number;
  skippedByScope: number;
  downgradedRules: number;
}

export interface CompiledContext {
  rules: CompiledRule[];
  examples: CompiledExample[];
  facts: CompiledFact[];
  data: CompiledData[];
  prose: AfmProseSegment[];
  diagnostics: AfmDiagnostic[];
  stats: CompileStats;
}

export interface PromptChannels {
  /** Deterministic, prompt-cacheable prefix (rules + linked examples). */
  stablePrefix: string;
  /** Volatile suffix (facts + passive data + prose). */
  volatileSuffix: string;
  /** Combined prompt string (stablePrefix + volatileSuffix). */
  full: string;
}

export interface ParseOptions {
  file?: string;
  /** Optional active file paths for fast-path scope skipping during scan. */
  activePaths?: string[];
  /** Optional active task phase (e.g. "review") for fast-path scope skipping. */
  activePhase?: string;
  /**
   * Trust boundary cap for the document's author.
   * Example: pass maxAuthor="external" for scraped web pages or GitHub issues,
   * or maxAuthor="repo" for files from a git repository, so untrusted files
   * cannot spoof `author: user` in YAML frontmatter.
   */
  maxAuthor?: AuthorKind;
}

export interface CompileOptions {
  /** Active file paths in the current task; blocks with non-matching glob scopes are skipped. */
  activePaths?: string[];
  /** Active task phase (e.g. "review"); matches scope="phase:review". */
  activePhase?: string;
  /** Include agent-authored rules in active rules (default: false; only user/repo execute). */
  allowAgentRules?: boolean;
  /** Override current date (YYYY-MM-DD) for deterministic expiry checks. */
  today?: string;
  /** Trust boundary cap applied to every compiled document's author. */
  maxAuthor?: AuthorKind;
  /** Include passive unmarked prose segments in compiled output (default: true). */
  includeProse?: boolean;
}

export interface PromptFormatOptions {
  /** Omit default/redundant attributes (e.g. level=must, authority=repo, scope) to minimize prompt tokens. */
  compact?: boolean;
}

export interface LintOptions {
  /** Override current ISO date (YYYY-MM-DD) for deterministic expiry checks. */
  today?: string;
  /** Trust boundary cap applied during linting. */
  maxAuthor?: AuthorKind;
}

export interface SerializeBlockOptions {
  type: BlockType | string;
  attrs?: Record<string, string | boolean | undefined>;
  body: string;
}

export interface SerializeDocumentOptions {
  frontmatter?: Partial<Omit<AfmFrontmatter, "hasFrontmatter">>;
  prose?: string;
  blocks?: SerializeBlockOptions[];
}

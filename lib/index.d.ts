// Type declarations for the CommonJS public entry point in lib/index.js.
// Keep this file in sync with module.exports there; test/types.test.js fails
// when a runtime export has no declaration.

export type NoiseCategory = 'build' | 'large' | 'lockfile' | 'log';

/**
 * The categories a strength filters on: the noise categories, plus `binary`
 * from strength 4 on. A binary file is never noise (its bytes are weighed by
 * the binary term alone), so `binary` is not a `NoiseCategory`.
 */
export type LevelCategory = NoiseCategory | 'binary';

export type BlockedCategory = LevelCategory | 'review' | 'other';

export type LevelNumber = 1 | 2 | 3 | 4 | 5;

export type LevelKey = 'off' | 'light' | 'balanced' | 'strong' | 'strict';

export type DimensionId = 'noise' | 'binary' | 'actionable';

export interface TokenEstimate {
  min: number;
  max: number;
}

export interface ScanOptions {
  maxFiles?: number;
  maxBytes?: number;
  rules?: Iterable<string> | null;
  level?: number | null;
  /** How long one git call may take, in milliseconds (default 30000). */
  gitTimeoutMs?: number;
}

export interface ScanLevelsOptions extends ScanOptions {
  levels?: number[];
}

export interface ClassificationLabel {
  label: string;
  reason: string;
}

export interface Classification {
  noise?: ClassificationLabel;
  review?: ClassificationLabel;
  suggestion: string | null;
}

export interface CategoryWeight {
  id: NoiseCategory;
  label: string;
  weight: number;
}

export interface ScoreNoiseInput {
  reason: string;
  bytes: number;
}

export interface ScoreBreakdown {
  id: NoiseCategory;
  label: string;
  weight: number;
  bytes: number;
  share: number;
  lost: number;
}

export interface ScoreNoiseResult {
  score: number;
  lost: number;
  breakdown: ScoreBreakdown[];
}

export interface ContextScoreInput {
  files?: number;
  bytes?: number;
  largestBytes?: number;
  binaryBytes?: number;
  noise?: ScoreNoiseInput[];
  actionableRules?: string[];
}

export interface Dimension {
  id: DimensionId;
  label: string;
  weight: number;
  hint: string;
}

export interface CategoryShare {
  id: string;
  label: string;
  bytes: number;
  share: number;
}

export interface DimensionScore {
  id: DimensionId;
  label: string;
  hint: string;
  weight: number;
  lost: number;
  points: number;
  share: number;
  bytes: number;
  detail: CategoryShare[] | null;
}

export interface SizeInfo {
  files: number;
  bytes: number;
  largestBytes: number;
  largestPercent: number;
}

export interface ContextScoreResult {
  score: number;
  lost: number;
  breakdown: DimensionScore[];
  size: SizeInfo;
}

export interface Level {
  level: LevelNumber;
  key: LevelKey;
  label: string;
  maxBytes: number;
  /** Since the binary category: strength 4 and 5 also list 'binary'. Strength 3 is unchanged. */
  categories: LevelCategory[];
  note: string;
}

export interface TopNoiseEntry {
  path: string;
  bytes: number;
  reason: string;
}

export interface ReviewEntry {
  path: string;
  reason: string;
}

/** What one `suggestedAiignore` rule does at the current strength. `matchedFiles` splits into the files blocked today (`blockedFiles`, of which `blockedByStrength` are held back even with no rules) and the files writing the rule would hold back (`newlyBlockedFiles`). */
export interface SuggestionEffect {
  rule: string;
  matchedFiles: number;
  blockedFiles: number;
  blockedByStrength: number;
  newlyBlockedFiles: number;
  newlyBlockedBytes: number;
}

export interface BlockedDetail {
  path: string;
  bytes: number;
  reason: string | null;
  category: BlockedCategory;
  rule: string | null;
  matchedRule: string | null;
  blockedBy: 'rule' | 'level';
  source: 'rule' | 'level';
  level: number | null;
  levelLabel: string | null;
  levelReason?: 'size' | 'category';
  limitBytes?: number;
}

export interface BlockedGroup {
  path: string;
  bytes: number;
  reason: string | null;
  rule: string | null;
  rules: string[];
  category: BlockedCategory | 'mixed';
  categories: BlockedCategory[];
  level: number | null;
  levelLabel: string | null;
  blockedBy: 'rule' | 'level' | 'mixed';
  source: 'rule' | 'level' | 'mixed';
  files: BlockedDetail[];
}

export interface Report {
  repo: string;
  scannedFiles: number;
  scannedBytes: number;
  /** `null` for an empty directory. Since 0.9.0 it describes the repository's own content; size is not scored. */
  healthScore: number | null;
  status: string;
  noisePercent: number;
  usefulPercent: number;
  topNoise: TopNoiseEntry[];
  scoreBreakdown: DimensionScore[];
  scoreLost: number;
  effectiveScore: number | null;
  effectiveScoreWithoutRules: number | null;
  rulesChangeTheScore: boolean;
  suggestedRulesChangeTheScore: boolean;
  suggestedRulesPoints: number;
  actionableRules: string[];
  effectiveBreakdown: DimensionScore[];
  effectiveLost: number;
  blockedBytes: number;
  blockedFiles: number;
  allowedBytes: number;
  allowedFiles: number;
  largestBytes: number;
  binaryBytes: number;
  size: SizeInfo;
  largeFiles: { files: number; bytes: number };
  unknownOutput: { files: number; bytes: number };
  /** Since 0.9.3, reported and never scored: the `.svg` / `.eps` files over `overBytes` that reach the model at this strength and under these rules. `files` is the count of `list`, which is largest first. */
  textImagePayloads: {
    overBytes: number;
    files: number;
    bytes: number;
    list: Array<{ path: string; bytes: number }>;
  };
  gitMetadata: boolean;
  blocked: BlockedGroup[];
  blockedDetails: BlockedDetail[];
  blockedReasons: BlockedDetail[];
  review: ReviewEntry[];
  suggestedAiignore: string[];
  /** One entry per `suggestedAiignore` rule, in the same order; `newlyBlockedFiles` counts the distinct files the suggested rules would hold back. */
  suggestionEffects: { rules: SuggestionEffect[]; newlyBlockedFiles: number };
  tokenEstimate: {
    noise: TokenEstimate;
    useful: TokenEstimate;
  };
  truncated?: boolean;
}

export interface BlockDecision {
  source: 'aiignore' | 'strength';
  rule: string;
  description: string;
}

export interface FoundPathExplanation {
  found: true;
  path: string;
  absolutePath: string;
  size: number;
  truncated: boolean;
  verdict: 'blocked' | 'not blocked';
  blocked: boolean;
  /** 'binary' where the strength lists that category and the file is binary by extension; null for a binary file at strength 3 and below. */
  category: LevelCategory | null;
  reason: string | null;
  /** `binary` since 0.9.1: counted in the binary payloads term, not as context noise. `text-image` since 0.9.3: an `.svg` / `.eps` over 64 KB, in no term. */
  kind: 'noise' | 'review' | 'binary' | 'text-image' | 'ordinary';
  /** Since 0.9.1: whether the extension marks the file as binary. */
  binary: boolean;
  /** Since 0.9.3: set when `kind` is `text-image`, null otherwise. `heldBackFromLevel` is the lowest strength whose size limit holds the file back, null when none does. */
  textImage: {
    extension: string;
    overBytes: number;
    heldBackFromLevel: LevelNumber | null;
    heldBackFromLabel: string | null;
  } | null;
  rule: BlockDecision | null;
  scoreImpact: {
    healthScore: number | null;
    effectiveScore: number | null;
    effectiveScoreIfAllowed: number;
    points: number;
    /** Since 0.9.1: the score that reaches the model if a rule held this one file back. */
    effectiveScoreIfHeldBack: number | null;
    /** Since 0.9.1: how much holding it back would change; 0 for anything but a binary file that reaches the model. */
    heldBackPoints: number;
  };
  tokenEstimate: TokenEstimate;
}

export interface MissingPathExplanation {
  found: false;
  path: string;
  root: string;
  scannedFiles: number;
  truncated: boolean;
}

export type PathExplanation = FoundPathExplanation | MissingPathExplanation;

export interface AiignorePlan {
  added: string[];
  created: boolean;
  /**
   * Since 0.9.1, when `paths` is given: the suggestions not written, each with
   * why — `covered` (a rule already in the file holds back every file it
   * matches) or `released` (a `!` line lets one of them through on purpose).
   */
  withheld: Array<[rule: string, why: 'covered' | 'released']>;
}

export interface WriteAiignoreOptions {
  dryRun?: boolean;
  /**
   * Since 0.9.1: every scanned path, relative to the scanned root. With it a
   * suggestion the existing rules already cover is not appended; without it
   * only an identical line is skipped.
   */
  paths?: Iterable<string>;
}

export interface WriteAiignoreResult extends AiignorePlan {
  path: string;
  written: boolean;
  dryRun: boolean;
}

export function scanRepository(root: string, options?: ScanOptions): Report;

export function buildReport(root: string, options?: ScanOptions): Report;

export function scanLevels(
  root: string,
  options?: ScanLevelsOptions
): Array<{ level: number; report: Report }>;

export function classifyPath(
  relativePath: string,
  size?: number,
  evidence?: object | null
): Classification;

/** The evidence the scan would collect for one path: `{ dir, git, generated, binary }`, or `null` outside a build directory. */
export function evidenceForPath(root: string, relativePath: string, size?: number): object | null;

export function explainPath(
  root: string,
  targetPath?: string | null,
  options?: ScanOptions
): PathExplanation;

export function estimateTokens(bytes: number): TokenEstimate;

export function isSecretLikeFile(basename: string): boolean;

export function isTemplateFile(basename: string): boolean;

export function isDeploymentScript(basename: string): boolean;

export function isDocumentationPath(relativePath: string): boolean;

/** Languages an interpreter runs straight from the file; a deployment name with one of these is a deployment script. */
export const SCRIPT_EXTENSIONS: Set<string>;

/** Whether a file is hand-written code by its extension, for the name heuristics. */
export function isHandWrittenCode(basename: string): boolean;

export const HAND_WRITTEN_EXTENSIONS: Set<string>;

export const DOCUMENTATION_EXTENSIONS: Set<string>;

export function formatBytes(bytes: number): string;

export function statusFor(
  breakdown: Array<{ id: string; lost: number }>,
  size?: { files?: number; bytes?: number }
): string;

export function scoreNoise(noise: ScoreNoiseInput[], totalBytes: number): ScoreNoiseResult;

export function noiseCategory(reason: string): NoiseCategory;

export const CATEGORY_WEIGHTS: CategoryWeight[];

export const LOCKFILES: Set<string>;

export const LEVELS: Level[];

/** Since the binary category: 'binary', the category strength 4 and 5 hold binary files back under. */
export const BINARY_CATEGORY: 'binary';

export const DEFAULT_LEVEL: number;

export function levelFor(level: number): Level;

export function levelBlocksCategory(level: Level, category: LevelCategory): boolean;

export function contextScore(input?: ContextScoreInput): ContextScoreResult;

export const DIMENSIONS: Dimension[];

export function isBinaryPath(filePath: string): boolean;

export const POLICY_FILE: string;

export function readPolicy(cwd: string): LevelNumber;

export function writePolicy(cwd: string, level: number): Level;

export function writeAiignore(
  aiignorePath: string,
  suggested: Iterable<string>,
  options?: WriteAiignoreOptions
): WriteAiignoreResult;

export function planAiignore(input: {
  existing: string | null;
  suggested: Iterable<string>;
}): AiignorePlan;

export function matchesAiignore(
  rules: Iterable<string> | null | undefined,
  relativePath: string
): string | undefined;

export function parseRules(text: string): Set<string>;
